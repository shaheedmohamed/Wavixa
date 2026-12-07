<?php

namespace App\Jobs;

use App\Modules\MetaTest\Models\MetaTestOrderConfirmation;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Push an order-confirmation result (confirmed|cancelled) to the external
 * store's callback_url. Signed: X-Wavixa-Signature = HMAC-SHA256 of the raw
 * JSON body with the per-confirmation callback_secret returned at send time.
 */
class SendMetaTestOrderConfirmationCallbackJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 4;
    public int $timeout = 30;

    public function __construct(
        public int $confirmationId,
    ) {
    }

    public function backoff(): array
    {
        return [10, 60, 300];
    }

    public function handle(): void
    {
        $confirmation = MetaTestOrderConfirmation::find($this->confirmationId);
        if (!$confirmation || !$confirmation->callback_url) {
            return;
        }
        if ($confirmation->status === MetaTestOrderConfirmation::STATUS_PENDING) {
            return;
        }

        $payload = [
            'event' => 'order.confirmation',
            'order_ref' => $confirmation->order_ref,
            'status' => $confirmation->status,
            'customer_phone' => $confirmation->customer_phone,
            'reply_text' => $confirmation->reply_text,
            'responded_at' => $confirmation->responded_at?->toIso8601String(),
        ];
        $body = json_encode($payload, JSON_UNESCAPED_UNICODE);
        $signature = hash_hmac('sha256', $body, (string) $confirmation->callback_secret);

        $confirmation->increment('callback_attempts');

        try {
            $response = Http::timeout(15)
                ->withHeaders(['X-Wavixa-Signature' => $signature])
                ->withBody($body, 'application/json')
                ->post($confirmation->callback_url);

            $confirmation->update([
                'callback_status' => (string) $response->status(),
                'callback_sent_at' => now(),
            ]);

            if (!$response->successful()) {
                throw new \RuntimeException("callback HTTP {$response->status()}");
            }
        } catch (\Throwable $e) {
            $confirmation->update(['callback_status' => 'error:' . mb_substr($e->getMessage(), 0, 80)]);
            throw $e;
        }
    }
}
