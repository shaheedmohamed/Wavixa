<?php

namespace App\Jobs;

use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Models\SellerBotConversation;
use App\Modules\MetaTest\Models\SellerBotOrder;
use App\Modules\MetaTest\Models\SellerBotSetting;
use App\Modules\MetaTest\Services\SellerBot\SellerBotService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Post-confirmation upsell — dispatched a few seconds after confirmOrder so
 * the confirmation text lands first, then a "people also add…" pitch with
 * quick-pick buttons. All gates live here AND in sendUpsell so the job is
 * safe to dispatch unconditionally.
 */
class ProcessSellerBotUpsellJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;
    public int $backoff = 10;

    public function __construct(
        public int $orderId,
    ) {
    }

    public function handle(SellerBotService $bot): void
    {
        $order = SellerBotOrder::find($this->orderId);
        if (!$order || $order->upsell_sent_at) {
            return;
        }
        // A failed store push means the order never really happened — pitching
        // add-ons on top of a broken order is worse than silence.
        if ($order->status === SellerBotOrder::STATUS_SUBMIT_FAILED) {
            return;
        }

        $session = $order->phone_number_id ? MetaTestPhoneNumber::find($order->phone_number_id) : null;
        $conversation = $order->conversation_id ? SellerBotConversation::find($order->conversation_id) : null;
        if (!$session || !$conversation) {
            return;
        }

        $settings = SellerBotSetting::where('phone_number_id', $session->id)
            ->where('is_enabled', true)
            ->first();
        if (!$settings) {
            return;
        }

        // A human reply after the confirmation mutes the bot — the upsell
        // would talk over the negotiation.
        if ($conversation->ai_disabled_until && $conversation->ai_disabled_until->isFuture()) {
            return;
        }

        try {
            $bot->sendUpsell($settings, $session, $conversation, $conversation, $order);
        } catch (Throwable $e) {
            Log::error("SellerBot upsell failed for order {$order->id}: " . $e->getMessage());
            throw $e;
        }
    }
}
