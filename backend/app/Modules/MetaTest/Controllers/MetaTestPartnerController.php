<?php

namespace App\Modules\MetaTest\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\MetaTest\Models\MetaOnboardingSession;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class MetaTestPartnerController extends Controller
{
    /**
     * The dashboard mirror of the public onboarding endpoints: every
     * onboarding session owned by this user, across all their keys.
     */
    public function sessions(): JsonResponse
    {
        $sessions = MetaOnboardingSession::where('user_id', Auth::id())
            ->with(['apiKey:id,name,prefix', 'phoneNumber.waba'])
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->map(function (MetaOnboardingSession $s) {
                $s->isUsable(); // lazily flips pending→expired
                $waba = $s->phoneNumber?->waba;
                return [
                    'id' => $s->id,
                    'status' => $s->status,
                    'label' => $s->label,
                    'onboarding_url' => $s->status === MetaOnboardingSession::STATUS_PENDING
                        ? url("/onboard/meta/{$s->token}") : null,
                    'waba_id' => $s->waba_id,
                    'meta_phone_number_id' => $s->phone_number_id,
                    'display_number' => $s->display_number,
                    'business_name' => $waba?->name,
                    // Exact Meta month-to-date spend (pricing_analytics, hourly sync)
                    'spend' => $waba ? [
                        'month_to_date' => (float) $waba->period_spend_amount,
                        'currency' => $waba->period_spend_currency ?: 'USD',
                        'local_estimate' => (float) $waba->period_spend_estimate,
                        'synced_at' => $waba->period_spend_synced_at,
                    ] : null,
                    'key_name' => $s->apiKey?->name,
                    'key_prefix' => $s->apiKey?->prefix,
                    'expires_at' => $s->expires_at,
                    'completed_at' => $s->completed_at,
                    'created_at' => $s->created_at,
                ];
            });

        return response()->json(['success' => true, 'data' => $sessions]);
    }

    /**
     * Force-refresh spend for every WABA that a client onboarded onto this
     * account — pulls the current billing month live from Meta's
     * pricing_analytics instead of waiting for the hourly sync.
     */
    public function syncSpends(): JsonResponse
    {
        $billing = app(\App\Modules\MetaTest\Services\WabaBillingService::class);

        $wabas = \App\Modules\MetaTest\Models\MetaTestWaba::where('user_id', Auth::id())
            ->whereHas('phoneNumbers', fn ($q) => $q->whereNotNull('api_key_id'))
            ->get();

        $synced = 0;
        $failed = 0;
        foreach ($wabas as $waba) {
            $billing->syncSpend($waba)['success'] ?? false ? $synced++ : $failed++;
        }

        return response()->json([
            'success' => true,
            'data' => ['synced' => $synced, 'failed' => $failed],
        ]);
    }
}
