<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Modules\MetaTest\Models\MetaTestMessage;
use App\Modules\MetaTest\Models\MetaTestWaba;
use App\Modules\MetaTest\Services\WabaBillingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Cross-account view of every Meta WABA onboarded through the platform:
 * who owns it, whether Meta reports a payment method, monthly spend, and
 * the owner-configured send limits / shared credit-line attach.
 */
class AdminMetaWabasController extends Controller
{
    public function __construct(protected WabaBillingService $billing)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $query = MetaTestWaba::query()
            ->with(['user:id,name,email', 'phoneNumbers', 'connection:id,status'])
            ->orderByDesc('id');

        if ($search = trim((string) $request->input('search', ''))) {
            $digits = preg_replace('/\D+/', '', $search);
            $query->where(function ($q) use ($search, $digits) {
                $q->where('name', 'like', "%{$search}%")
                    ->orWhere('meta_waba_id', 'like', "%{$search}%")
                    ->orWhereHas('user', function ($u) use ($search) {
                        $u->where('name', 'like', "%{$search}%")
                            ->orWhere('email', 'like', "%{$search}%");
                    });
                if ($digits !== '') {
                    $q->orWhereHas('phoneNumbers', fn ($p) => $p->where('phone_number', 'like', "%{$digits}%"));
                }
            });
        }

        if ($payment = $request->input('payment')) {
            if ($payment === 'unchecked') {
                $query->whereNull('payment_status');
            } else {
                $query->where('payment_status', $payment);
            }
        }

        $blockedScope = function ($q) {
            $q->where(function ($inner) {
                $inner->whereNotNull('spend_limit_amount')
                    ->whereRaw('GREATEST(period_spend_amount, period_spend_estimate) >= spend_limit_amount');
                $inner->orWhere(function ($q2) {
                    $q2->whereNotNull('spend_limit_messages')
                        ->whereColumn('period_billable_messages', '>=', 'spend_limit_messages');
                });
            })->where('billing_period', MetaTestWaba::currentBillingPeriod());
        };

        if ($request->boolean('blocked')) {
            $query->where($blockedScope);
        }

        $wabas = $query->paginate((int) $request->input('per_page', 15));

        // One grouped query for this month's outgoing volume per WABA
        // instead of a count query per row.
        $monthStart = Carbon::now('UTC')->startOfMonth();
        $wabaIds = $wabas->getCollection()->pluck('id');
        $phoneToWaba = $wabas->getCollection()
            ->flatMap(fn ($w) => $w->phoneNumbers->map(fn ($p) => [$p->id => $w->id]));
        $monthlyOutgoing = MetaTestMessage::whereIn('phone_number_id', $phoneToWaba->keys())
            ->where('direction', MetaTestMessage::DIRECTION_OUTGOING)
            ->where('created_at', '>=', $monthStart)
            ->selectRaw('phone_number_id, COUNT(*) as c')
            ->groupBy('phone_number_id')
            ->pluck('c', 'phone_number_id');

        $perWabaOutgoing = [];
        foreach ($monthlyOutgoing as $phoneId => $count) {
            $wId = $phoneToWaba[$phoneId] ?? null;
            if ($wId) {
                $perWabaOutgoing[$wId] = ($perWabaOutgoing[$wId] ?? 0) + $count;
            }
        }

        $wabas->getCollection()->transform(function (MetaTestWaba $waba) use ($perWabaOutgoing) {
            $waba->setAttribute('is_blocked', $waba->isSpendBlocked());
            $waba->setAttribute('effective_spend', $waba->effectiveSpend());
            $waba->setAttribute('month_outgoing', $perWabaOutgoing[$waba->id] ?? 0);
            $waba->makeHidden(['raw_data']);
            $waba->connection?->makeHidden(['access_token']);
            return $waba;
        });

        return response()->json([
            'success' => true,
            'data' => $wabas,
            'meta' => [
                'credit_line_configured' => $this->billing->creditLineConfigured(),
                'billing_hub_url' => 'https://business.facebook.com/billing_hub',
                'billing_period' => MetaTestWaba::currentBillingPeriod(),
                'stats' => [
                    'total' => MetaTestWaba::count(),
                    'no_payment' => MetaTestWaba::where('payment_status', MetaTestWaba::PAYMENT_NONE)->count(),
                    'credit_line' => MetaTestWaba::where('payment_status', MetaTestWaba::PAYMENT_CREDIT_LINE)->count(),
                    'blocked' => MetaTestWaba::where($blockedScope)->count(),
                    'total_spend' => (float) MetaTestWaba::where('billing_period', MetaTestWaba::currentBillingPeriod())
                        ->selectRaw('COALESCE(SUM(GREATEST(period_spend_amount, period_spend_estimate)),0) as s')
                        ->value('s'),
                ],
            ],
        ]);
    }

    /**
     * Re-pull payment status + monthly spend from Meta for one WABA.
     */
    public function sync(int $id): JsonResponse
    {
        $waba = MetaTestWaba::findOrFail($id);

        $payment = $this->billing->syncPaymentStatus($waba);
        $spend = $this->billing->syncSpend($waba);

        return response()->json([
            'success' => true,
            'data' => [
                'payment' => $payment,
                'spend' => $spend,
                'waba' => $waba->fresh(['phoneNumbers']),
            ],
        ]);
    }

    /**
     * Refresh billing fields for every onboarded WABA (rate: ~2 Graph
     * calls per WABA — fine at current volumes).
     */
    public function syncAll(): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $this->billing->syncAll(),
        ]);
    }

    /**
     * Set or clear the monthly send limits. Hitting either limit blocks
     * every billable send on the WABA until the period rolls over or the
     * limit is raised/removed.
     */
    public function updateLimit(int $id, Request $request): JsonResponse
    {
        $waba = MetaTestWaba::findOrFail($id);

        $data = $request->validate([
            'spend_limit_amount' => 'nullable|numeric|min:0.0001|max:999999',
            'spend_limit_messages' => 'nullable|integer|min:1|max:100000000',
        ]);

        $waba->fill([
            'spend_limit_amount' => $data['spend_limit_amount'] ?? null,
            'spend_limit_messages' => $data['spend_limit_messages'] ?? null,
        ])->save();
        $waba->refreshLimitHitFlag();

        return response()->json([
            'success' => true,
            'data' => [
                'waba' => $waba->fresh(),
                'is_blocked' => $waba->isSpendBlocked(),
            ],
        ]);
    }

    /**
     * Attach the platform's shared WhatsApp credit line to this WABA.
     * Requires META_CREDIT_LINE_ID + META_SYSTEM_USER_TOKEN in .env once
     * the business holds a WHATSAPP_BUSINESS extended credit line.
     */
    public function attachCredit(int $id): JsonResponse
    {
        $waba = MetaTestWaba::findOrFail($id);

        try {
            $result = $this->billing->attachCreditLine($waba);
        } catch (\Throwable $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getCode() >= 400 && $e->getCode() < 600 ? $e->getCode() : 502);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'result' => $result,
                'waba' => $waba->fresh(),
            ],
        ]);
    }
}
