<?php

namespace App\Services;

use App\Jobs\DeliverApiKeyWebhookJob;
use App\Models\ApiKey;
use App\Models\ApiKeyWebhookDelivery;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Fans Meta WhatsApp events out to per-key outbound webhooks.
 *
 * A key receives an event when ALL of these hold:
 *  - it is usable (active + not expired) and has webhook_url set
 *  - its webhook_events list is empty or contains the event type
 *  - number binding matches: an unbound key (meta_phone_number_id NULL) gets
 *    every event for the user; a bound key only events of its own number.
 */
class ApiKeyWebhookService
{
    /**
     * Create delivery rows + queue jobs for every matching key of the user.
     * Never throws — webhook fan-out must not break the ingest path.
     */
    public static function dispatch(int $userId, string $event, array $data, ?int $metaPhoneNumberId = null): void
    {
        try {
            $keys = ApiKey::where('user_id', $userId)
                ->where('is_active', true)
                ->whereNotNull('webhook_url')
                ->get();

            foreach ($keys as $key) {
                if (!$key->isUsable() || !$key->wantsEvent($event)) {
                    continue;
                }

                if ($key->meta_phone_number_id && (int) $key->meta_phone_number_id !== (int) $metaPhoneNumberId) {
                    continue;
                }

                $delivery = ApiKeyWebhookDelivery::create([
                    'api_key_id' => $key->id,
                    'event' => $event,
                    'payload' => [
                        'id' => 'evt_' . Str::random(16),
                        'event' => $event,
                        'created_at' => now()->toIso8601String(),
                        'data' => $data,
                    ],
                    'status' => ApiKeyWebhookDelivery::STATUS_PENDING,
                ]);

                DeliverApiKeyWebhookJob::dispatch($delivery->id);
            }
        } catch (\Throwable $e) {
            Log::error('ApiKeyWebhookService dispatch failed: ' . $e->getMessage(), [
                'user_id' => $userId,
                'event' => $event,
            ]);
        }
    }
}
