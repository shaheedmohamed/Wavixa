<?php

namespace App\Modules\MetaTest\Services;

use App\Modules\MetaTest\Exceptions\MetaTestApiException;
use App\Modules\MetaTest\Models\MetaTestWaba;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Admin-side billing visibility for customer WABAs:
 * - whether Meta reports a payment method attached (primary_funding_id),
 *   or a partner credit line (extendedcredits edge)
 * - monthly spend synced from Meta's pricing_analytics
 * - attaching the platform's shared line of credit to a customer WABA
 *   (requires META_CREDIT_LINE_ID + META_SYSTEM_USER_TOKEN once the
 *   account holds a WHATSAPP_BUSINESS credit line)
 */
class WabaBillingService
{
    /**
     * Refresh the payment-method state of one WABA using the customer's
     * own stored access token. Never throws — failures land as 'unknown'.
     */
    public function syncPaymentStatus(MetaTestWaba $waba): array
    {
        $waba->loadMissing('connection');
        $token = $waba->connection?->access_token;

        if (empty($token)) {
            $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_UNKNOWN, 'no_token');

            return ['success' => false, 'status' => MetaTestWaba::PAYMENT_UNKNOWN, 'error' => 'No access token stored for this WABA.'];
        }

        $client = new MetaTestGraphClient($waba->user_id);

        try {
            $data = $client->get("/{$waba->meta_waba_id}", [
                'fields' => 'primary_funding_id,currency,business_verification_status,name',
            ], $token);

            $status = !empty($data['primary_funding_id'])
                ? MetaTestWaba::PAYMENT_ATTACHED
                : MetaTestWaba::PAYMENT_NONE;
            $detail = $status === MetaTestWaba::PAYMENT_ATTACHED ? 'payment_method' : null;

            // A shared partner credit line outranks a plain card — it's the
            // funding source Meta actually bills for this WABA.
            try {
                $credits = $client->get("/{$waba->meta_waba_id}/extendedcredits", [], $token);
                if (!empty($credits['data'][0]['id'])) {
                    $status = MetaTestWaba::PAYMENT_CREDIT_LINE;
                    $detail = 'line:' . $credits['data'][0]['id'];
                }
            } catch (\Throwable $e) {
                // Older tokens may lack extended-credit visibility — keep the
                // card signal; the line check stays best-effort.
            }

            // Free freshness: keep name/currency in step with Meta's copy.
            $extra = [];
            if (!empty($data['name'])) {
                $extra['name'] = $data['name'];
            }
            if (!empty($data['currency'])) {
                $extra['currency'] = $data['currency'];
            }
            if (!empty($extra)) {
                $waba->fill($extra)->save();
            }

            $this->storePaymentStatus($waba, $status, $detail);

            return ['success' => true, 'status' => $status, 'detail' => $detail];
        } catch (\Throwable $e) {
            // primary_funding_id is gated to Business Solution Providers —
            // plain Tech-Provider apps get code 10 here. Fall back to the
            // per-phone health_status check, which customer tokens can read.
            Log::debug("WabaBilling: funding probe failed for waba {$waba->id}, trying health_status: {$e->getMessage()}");

            $health = $this->syncPaymentViaHealth($waba, $token);
            if ($health !== null) {
                return $health;
            }

            $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_UNKNOWN, 'sync_error');

            return ['success' => false, 'status' => MetaTestWaba::PAYMENT_UNKNOWN, 'error' => $e->getMessage()];
        }
    }

    /**
     * Detect payment state without BSP access: read health_status on the
     * WABA's phone numbers and inspect the WABA entity. Error 141006 is
     * Meta's payment-method failure; AVAILABLE implies working funding.
     * Returns null when no signal could be obtained (no phones, dead token).
     */
    protected function syncPaymentViaHealth(MetaTestWaba $waba, string $token): ?array
    {
        $waba->loadMissing('phoneNumbers');
        if ($waba->phoneNumbers->isEmpty()) {
            $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_UNKNOWN, 'no_phone_numbers');

            return ['success' => false, 'status' => MetaTestWaba::PAYMENT_UNKNOWN, 'error' => 'No phone numbers on this WABA to check.'];
        }

        $client = new MetaTestGraphClient($waba->user_id);
        $wabaStates = [];
        $callFailures = 0;

        foreach ($waba->phoneNumbers as $phone) {
            try {
                $data = $client->get("/{$phone->meta_phone_number_id}", ['fields' => 'health_status'], $token);
            } catch (\Throwable $e) {
                $callFailures++; // dead token / no access on this number — try the next
                continue;
            }

            foreach ($data['health_status']['entities'] ?? [] as $entity) {
                if (($entity['entity_type'] ?? null) === 'WABA' && ($entity['id'] ?? null) === $waba->meta_waba_id) {
                    $wabaStates[] = $entity;
                }
            }
        }

        if (empty($wabaStates)) {
            // Every health call failed → the stored customer token is dead
            // or lost access; that's actionable info, not a generic error.
            if ($callFailures > 0) {
                $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_UNKNOWN, 'token_invalid');
                return ['success' => false, 'status' => MetaTestWaba::PAYMENT_UNKNOWN, 'error' => 'Stored access token cannot read this WABA — customer needs to reconnect.'];
            }
            return null;
        }

        $paymentError = collect($wabaStates)->first(
            fn ($e) => collect($e['errors'] ?? [])->contains(fn ($err) => (int) ($err['error_code'] ?? 0) === 141006)
        );
        if ($paymentError) {
            $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_NONE, 'health:141006');
            return ['success' => true, 'status' => MetaTestWaba::PAYMENT_NONE, 'detail' => 'health:141006'];
        }

        $allAvailable = collect($wabaStates)->every(fn ($e) => ($e['can_send_message'] ?? null) === 'AVAILABLE');
        if ($allAvailable) {
            $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_ATTACHED, 'health:available');
            return ['success' => true, 'status' => MetaTestWaba::PAYMENT_ATTACHED, 'detail' => 'health:available'];
        }

        // WABA blocked for a non-payment reason (verification, policy, ...).
        $codes = collect($wabaStates)
            ->flatMap(fn ($e) => collect($e['errors'] ?? [])->pluck('error_code'))
            ->filter()->unique()->implode(',');

        $this->storePaymentStatus($waba, MetaTestWaba::PAYMENT_UNKNOWN, 'health:blocked:' . ($codes ?: 'other'));

        return ['success' => true, 'status' => MetaTestWaba::PAYMENT_UNKNOWN, 'detail' => $codes];
    }

    /**
     * Pull the current billing month's actual spend from Meta's
     * pricing_analytics field and store it on the WABA row.
     */
    public function syncSpend(MetaTestWaba $waba): array
    {
        $waba->loadMissing('connection');
        $token = $waba->connection?->access_token;

        if (empty($token)) {
            return ['success' => false, 'error' => 'No access token stored for this WABA.'];
        }

        $waba->ensureCurrentPeriod();

        $client = new MetaTestGraphClient($waba->user_id);
        $start = Carbon::now('UTC')->startOfMonth()->getTimestamp();
        $end = Carbon::now('UTC')->getTimestamp();
        $fields = "pricing_analytics.start({$start}).end({$end}).granularity(DAILY)";

        try {
            $data = $client->get("/{$waba->meta_waba_id}", ['fields' => $fields], $token);

            $points = $data['pricing_analytics']['data'][0]['data_points']
                ?? $data['pricing_analytics']['data_points']
                ?? [];

            $cost = 0.0;
            foreach ((array) $points as $point) {
                if (!is_array($point)) {
                    continue;
                }
                if (isset($point['cost']) && is_numeric($point['cost'])) {
                    $cost += (float) $point['cost'];
                } elseif (($point['metric_type'] ?? null) === 'cost' && isset($point['value']) && is_numeric($point['value'])) {
                    $cost += (float) $point['value'];
                }
            }

            $waba->forceFill([
                'period_spend_amount' => round($cost, 4),
                'period_spend_currency' => $waba->currency ?: 'USD',
                'period_spend_synced_at' => now(),
            ])->save();
            $waba->refreshLimitHitFlag();

            return ['success' => true, 'spend' => $cost, 'currency' => $waba->period_spend_currency];
        } catch (\Throwable $e) {
            Log::warning("WabaBilling: spend sync failed for waba {$waba->id}: {$e->getMessage()}");

            return ['success' => false, 'error' => $e->getMessage()];
        }
    }

    /**
     * Per-category usage for an arbitrary UTC window, read live from
     * Meta's pricing_analytics (the same feed syncSpend uses for the
     * monthly total — granularity stays DAILY, MONTHLY rejects
     * month-to-date windows). Powers the public /api/public/meta/usage
     * endpoint; callers decide the fallback when it can't reach Meta.
     */
    public function usageBreakdown(MetaTestWaba $waba, Carbon $from, Carbon $to): array
    {
        $waba->loadMissing('connection');
        $token = $waba->connection?->access_token;

        if (empty($token)) {
            return ['success' => false, 'error' => 'No access token stored for this WABA.'];
        }

        $client = new MetaTestGraphClient($waba->user_id);
        $start = $from->copy()->utc()->startOfDay()->getTimestamp();
        // Future ends are meaningless to Meta — clamp to now for
        // current-month windows that run past today.
        $end = min(
            $to->copy()->utc()->endOfDay()->getTimestamp(),
            Carbon::now('UTC')->getTimestamp()
        );
        // dimensions() is required — without it Meta returns one
        // dimensionless total volume per day and no per-category rows.
        $fields = "pricing_analytics.start({$start}).end({$end}).granularity(DAILY)"
            . ".dimensions(['pricing_category','pricing_type'])";

        try {
            $data = $client->get("/{$waba->meta_waba_id}", ['fields' => $fields], $token);

            $entries = $data['pricing_analytics']['data'] ?? [];
            if (empty($entries) && !empty($data['pricing_analytics']['data_points'])) {
                $entries = [$data['pricing_analytics']];
            }

            $buckets = [];
            $hasCost = false;
            foreach ((array) $entries as $entry) {
                foreach ((array) ($entry['data_points'] ?? []) as $point) {
                    if (!is_array($point)) {
                        continue;
                    }

                    $cat = strtolower((string) ($point['pricing_category']
                        ?? $point['conversation_category']
                        ?? $point['category']
                        ?? 'other'));
                    $bucket = &$buckets[$cat];
                    $bucket ??= ['name' => $cat, 'count' => 0, 'cost_usd' => 0.0];

                    if (isset($point['volume']) && is_numeric($point['volume'])) {
                        $bucket['count'] += (int) $point['volume'];
                    } elseif (($point['metric_type'] ?? null) === 'volume' && is_numeric($point['value'] ?? null)) {
                        $bucket['count'] += (int) $point['value'];
                    }

                    $cost = $this->pointCost($point);
                    if ($cost !== null) {
                        $bucket['cost_usd'] += $cost;
                        $hasCost = true;
                    }
                }
            }

            foreach ($buckets as &$b) {
                $b['cost_usd'] = round($b['cost_usd'], 4);
            }
            usort($buckets, fn ($a, $b) => $b['cost_usd'] <=> $a['cost_usd'] ?: $b['count'] <=> $a['count']);

            return [
                'success' => true,
                // Meta omits "cost" entirely on some accounts (Tech Provider
                // tier) — has_cost tells the caller it needs the local
                // rate-card estimate instead.
                'has_cost' => $hasCost,
                'currency' => $waba->period_spend_currency ?: $waba->currency ?: 'USD',
                'total_usd' => round(array_sum(array_column($buckets, 'cost_usd')), 4),
                'categories' => array_values($buckets),
            ];
        } catch (\Throwable $e) {
            Log::warning("WabaBilling: usage breakdown failed for waba {$waba->id}: {$e->getMessage()}");

            return ['success' => false, 'error' => $e->getMessage()];
        }
    }

    /**
     * Normalize one pricing_analytics data point's cost — Meta returns it
     * either flat ("cost": 0.52) or as an amount object.
     */
    private function pointCost(array $point): ?float
    {
        $cost = $point['cost'] ?? null;
        if (is_numeric($cost)) {
            return (float) $cost;
        }
        if (is_array($cost) && is_numeric($cost['amount'] ?? null)) {
            return (float) $cost['amount'];
        }
        if (($point['metric_type'] ?? null) === 'cost' && is_numeric($point['value'] ?? null)) {
            return (float) $point['value'];
        }

        return null;
    }

    /**
     * Attach the platform's shared line of credit to a customer WABA.
     * Only available once the business is granted a WHATSAPP_BUSINESS
     * extended credit line (META_CREDIT_LINE_ID) and a system-user token
     * with business_management (META_SYSTEM_USER_TOKEN).
     */
    public function attachCreditLine(MetaTestWaba $waba): array
    {
        $creditLineId = config('meta.credit_line_id');
        $token = config('meta.system_user_token') ?: config('meta.access_token');

        if (empty($creditLineId)) {
            throw new MetaTestApiException('No shared credit line configured (META_CREDIT_LINE_ID).', 422);
        }
        if (empty($token)) {
            throw new MetaTestApiException('No system-user token configured (META_SYSTEM_USER_TOKEN).', 422);
        }

        $client = new MetaTestGraphClient($waba->user_id);
        $result = $client->post("/{$creditLineId}/whatsapp_credit_sharing_and_attach", [
            'waba_id' => $waba->meta_waba_id,
            'waba_currency' => $waba->currency ?: 'USD',
        ], $token);

        $this->storePaymentStatus(
            $waba,
            MetaTestWaba::PAYMENT_CREDIT_LINE,
            'allocation:' . ($result['allocation_config_id'] ?? 'attached')
        );

        return $result;
    }

    public function creditLineConfigured(): bool
    {
        return !empty(config('meta.credit_line_id'));
    }

    /**
     * Nightly/hourly refresh of every WABA's billing fields.
     */
    public function syncAll(): array
    {
        $summary = ['wabas' => 0, 'payment_ok' => 0, 'spend_ok' => 0, 'errors' => 0];

        MetaTestWaba::with('connection')->chunkById(50, function ($wabas) use (&$summary) {
            foreach ($wabas as $waba) {
                $summary['wabas']++;
                if ($this->syncPaymentStatus($waba)['success']) {
                    $summary['payment_ok']++;
                } else {
                    $summary['errors']++;
                }
                if ($this->syncSpend($waba)['success']) {
                    $summary['spend_ok']++;
                }
            }
        });

        return $summary;
    }

    protected function storePaymentStatus(MetaTestWaba $waba, string $status, ?string $detail): void
    {
        $waba->forceFill([
            'payment_status' => $status,
            'payment_method_detail' => $detail,
            'payment_checked_at' => now(),
        ])->save();
    }
}
