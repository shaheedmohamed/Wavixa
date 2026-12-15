<?php

namespace App\Jobs;

use App\Models\ApiKeyWebhookDelivery;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * POSTs one signed webhook event to a key's webhook_url.
 * Retries with backoff (1m, 5m, 30m, 2h) by re-dispatching itself; after
 * 5 failed attempts the delivery is marked failed.
 */
class DeliverApiKeyWebhookJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    private const MAX_ATTEMPTS = 5;
    private const BACKOFF_SECONDS = [60, 300, 1800, 7200];

    public $tries = 1;
    public $timeout = 30;

    public function __construct(private int $deliveryId)
    {
    }

    public function handle(): void
    {
        $delivery = ApiKeyWebhookDelivery::with('apiKey')->find($this->deliveryId);

        if (!$delivery || !$delivery->apiKey || !$delivery->apiKey->webhook_url) {
            return;
        }

        if ($delivery->status === ApiKeyWebhookDelivery::STATUS_SENT) {
            return;
        }

        $key = $delivery->apiKey;
        $body = json_encode($delivery->payload, JSON_UNESCAPED_UNICODE);
        $secret = $key->webhook_secret ?: $key->key;

        try {
            $response = Http::timeout(10)
                ->withHeaders([
                    'Content-Type' => 'application/json',
                    'User-Agent' => 'Wavixa-Webhooks/1.0',
                    'X-Wavixa-Event' => $delivery->event,
                    'X-Wavixa-Delivery' => (string) $delivery->id,
                    'X-Wavixa-Signature' => 'sha256=' . hash_hmac('sha256', $body, $secret),
                ])
                ->withBody($body, 'application/json')
                ->post($key->webhook_url);

            if ($response->successful()) {
                $delivery->update([
                    'status' => ApiKeyWebhookDelivery::STATUS_SENT,
                    'attempts' => $delivery->attempts + 1,
                    'response_code' => $response->status(),
                    'error' => null,
                    'delivered_at' => now(),
                ]);

                return;
            }

            $this->failAttempt($delivery, 'HTTP ' . $response->status(), $response->status());
        } catch (\Throwable $e) {
            $this->failAttempt($delivery, mb_substr($e->getMessage(), 0, 500), null);
        }
    }

    private function failAttempt(ApiKeyWebhookDelivery $delivery, string $error, ?int $code): void
    {
        $attempts = $delivery->attempts + 1;

        if ($attempts >= self::MAX_ATTEMPTS) {
            $delivery->update([
                'status' => ApiKeyWebhookDelivery::STATUS_FAILED,
                'attempts' => $attempts,
                'response_code' => $code,
                'error' => $error,
                'next_retry_at' => null,
            ]);

            Log::warning('API key webhook delivery failed permanently', [
                'delivery_id' => $delivery->id,
                'api_key_id' => $delivery->api_key_id,
                'event' => $delivery->event,
                'error' => $error,
            ]);

            return;
        }

        $delay = self::BACKOFF_SECONDS[$attempts - 1] ?? 7200;

        $delivery->update([
            'attempts' => $attempts,
            'response_code' => $code,
            'error' => $error,
            'next_retry_at' => now()->addSeconds($delay),
        ]);

        self::dispatch($delivery->id)->delay(now()->addSeconds($delay));
    }
}
