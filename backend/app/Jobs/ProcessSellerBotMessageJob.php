<?php

namespace App\Jobs;

use App\Modules\MetaTest\Models\MetaTestMessage;
use App\Modules\MetaTest\Models\SellerBotConversation;
use App\Modules\MetaTest\Models\SellerBotSetting;
use App\Modules\MetaTest\Services\SellerBot\SellerBotService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

class ProcessSellerBotMessageJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;
    public int $backoff = 5;
    public int $timeout = 120;

    public function __construct(
        public int $incomingMessageId,
        public ?array $button = null,
    ) {
    }

    public function handle(SellerBotService $bot): void
    {
        $incoming = MetaTestMessage::find($this->incomingMessageId);
        if (!$incoming || $incoming->direction !== MetaTestMessage::DIRECTION_INCOMING) {
            return;
        }

        $session = $incoming->phoneNumber;
        if (!$session) {
            return;
        }

        $settings = SellerBotSetting::where('phone_number_id', $session->id)
            ->where('is_enabled', true)
            ->first();

        if (!$settings) {
            return;
        }

        $peer = preg_replace('/\D/', '', (string) $incoming->from_phone) ?: (string) $incoming->from_phone;
        if ($peer === '') {
            return;
        }

        // Coexistence echo: a message the business sent FROM the WhatsApp
        // Business app lands here with from == our own number. It is owner
        // traffic, not a customer — scan it for stop/resume commands on the
        // real peer (the `to` field) and never reply to ourselves.
        $ownDigits = preg_replace('/\D/', '', (string) $session->phone_number);
        if ($ownDigits !== '' && $peer === $ownDigits) {
            // Defensive anti-loop: if Meta ever echoes a Cloud-API send back,
            // it is already represented by our outgoing row and must not be
            // mistaken for a human typing in the Business app.
            $echoWamid = trim((string) ($incoming->meta_message_id ?? ($incoming->raw_payload['id'] ?? '')));
            if ($echoWamid !== '' && MetaTestMessage::where('meta_message_id', $echoWamid)
                ->where('direction', MetaTestMessage::DIRECTION_OUTGOING)
                ->exists()) {
                return;
            }
            $this->handleOwnerEcho($session->id, $settings, $incoming);
            return;
        }

        $conversation = SellerBotConversation::firstOrCreate(
            [
                'phone_number_id' => $session->id,
                'contact_jid' => $peer,
            ],
            [
                'user_id' => $settings->user_id,
                'state' => SellerBotConversation::STATE_IDLE,
                'contact_phone' => $peer,
                'contact_name' => $incoming->raw_payload['_profile_name'] ?? null,
                'collected' => [],
                'memory' => [],
            ]
        );

        if (!empty($incoming->raw_payload['_profile_name']) && $conversation->contact_name !== $incoming->raw_payload['_profile_name']) {
            $conversation->update(['contact_name' => $incoming->raw_payload['_profile_name']]);
        }

        // Own-device guard — never sell to ourselves. Other numbers on the
        // same platform run their own auto-replies/greetings; replying makes
        // two bots ping-pong forever and risks WhatsApp spam flags.
        if (SellerBotService::isOwnDevice($session, $conversation, $settings)) {
            return;
        }

        // Staff line — owner_notify_phone only ever RECEIVES handoff pings;
        // if it texts the store the bot must not treat it as a customer.
        if (SellerBotService::isStaffNotifyPhone($settings, $peer)) {
            return;
        }

        // Serialize turns per conversation — two rapid customer messages must
        // not produce two interleaved AI replies (or a double order).
        $lock = Cache::lock('seller_bot_conv_' . $conversation->id, 110);
        if (!$lock->get()) {
            $this->release(8);
            return;
        }

        try {
            // Burst merge: the dispatch delayed this job a few seconds, so
            // every fragment the customer fired in that window is now one
            // batch. The cursor on the bot state makes the burst idempotent —
            // the NEXT queued debounced job for the same burst finds nothing.
            $cursor = (int) ($conversation->last_incoming_id ?? 0);
            $batch = MetaTestMessage::where('phone_number_id', $session->id)
                ->where('direction', MetaTestMessage::DIRECTION_INCOMING)
                ->where('from_phone', $peer)
                ->where('id', '>', $cursor)
                ->where('created_at', '>=', now()->subMinutes(15))
                ->orderBy('id')
                ->get();

            if ($batch->isEmpty()) {
                return;
            }

            // Customer stop/resume commands — scanned on RAW text before the
            // burst-merge rewrite. Owner-initiated pauses cannot be overridden
            // by a customer saying «اشتغل/كمل» (paused_by === 'owner').
            $pausedBy = is_array($conversation->memory) ? ($conversation->memory['paused_by'] ?? null) : null;
            if ($batch->contains(fn ($m) => SellerBotService::isCustomerResumeText((string) $m->body))
                && $conversation->ai_disabled_until
                && $pausedBy !== 'owner') {
                $conversation->update(['ai_disabled_until' => null]);
                $mem = is_array($conversation->memory) ? $conversation->memory : [];
                unset($mem['paused_by']);
                $conversation->update(['memory' => $mem]);
            }
            if ($batch->contains(fn ($m) => SellerBotService::isCustomerStopText((string) $m->body))) {
                $bot->sendOptOutAck($settings, $session, $conversation);
                $mem = is_array($conversation->memory) ? $conversation->memory : [];
                $mem['paused_by'] = 'customer';
                $conversation->update([
                    'ai_disabled_until' => now()->addMinutes((int) ($settings->human_pause_minutes ?? 15)),
                    'last_incoming_id' => $batch->last()->id,
                    'memory' => $mem,
                ]);
                return;
            }

            $anchor = $batch->last();
            // CTWA context usually rides the FIRST burst message — carry it
            // to the anchor so the merged turn still resolves the ad product.
            $anchorPayload = is_array($anchor->raw_payload) ? $anchor->raw_payload : [];
            if (!is_array($anchorPayload['referral'] ?? null) && !is_array($anchorPayload['ad'] ?? null)) {
                $withAd = $batch->first(fn ($m) => is_array($m->raw_payload['referral'] ?? null) || is_array($m->raw_payload['ad'] ?? null));
                if ($withAd) {
                    $src = is_array($withAd->raw_payload) ? $withAd->raw_payload : [];
                    if (is_array($src['referral'] ?? null)) {
                        $anchorPayload['referral'] = $src['referral'];
                    }
                    if (is_array($src['ad'] ?? null)) {
                        $anchorPayload['ad'] = $src['ad'];
                    }
                }
            }
            if (!$this->button) {
                // A late row can still carry a tap — honor the latest one.
                $withButton = $batch->reverse()->first(fn ($m) => $this->extractButton($m) !== null);
                if ($withButton) {
                    $this->button = $this->extractButton($withButton);
                }
            }
            if ($this->button) {
                $anchorPayload['button'] = $this->button;
                // Interactive replies store no body — seed it from the tap
                // title so context rows show what the customer chose.
                if (trim((string) $anchor->body) === '') {
                    $anchor->body = (string) ($this->button['text'] ?? '');
                }
            }
            $anchor->raw_payload = $anchorPayload;

            if ($batch->count() > 1 && !$this->button) {
                $lines = [];
                foreach ($batch as $m) {
                    $txt = trim((string) $m->body);
                    if ($txt === '') {
                        $loc = is_array($m->raw_payload) ? ($m->raw_payload['location'] ?? null) : null;
                        $txt = match ($m->message_type) {
                            'image' => (function () use ($bot, $m) {
                                $t = $bot->describeImageMessage($m);
                                return $t !== null && trim($t) !== ''
                                    ? '[صورة/سكرينشوت — وصف/OCR]: ' . $t
                                    : '[صورة مرسلة]';
                            })(),
                            'video' => '[فيديو مرسل]',
                            'audio', 'voice', 'ptt' => (function () use ($bot, $m) {
                                $t = $bot->transcribeVoiceMessage($m);
                                return $t !== null && trim($t) !== ''
                                    ? '[رسالة صوتية]: ' . $t
                                    : '[رسالة صوتية]';
                            })(),
                            'document' => '[ملف مرسل]',
                            'location' => is_array($loc)
                                ? "[موقع على الخريطة: {$loc['latitude']}, {$loc['longitude']}]"
                                : '[موقع جغرافي]',
                            default => '',
                        };
                    }
                    if ($txt !== '') {
                        $lines[] = (count($lines) + 1) . ') ' . $txt;
                    }
                }
                if (count($lines) > 1) {
                    $anchor->body =
                        "العميل بعت " . count($lines) . " رسايل ورا بعض — دي كلها رسالة واحدة متقطعة، اقرأها كسياق واحد ورد عليها رد واحد شامل:\n"
                        . implode("\n", $lines);
                } elseif (count($lines) === 1 && trim((string) $anchor->body) === '') {
                    // Single meaningful text fragment followed by an empty sticker/media.
                    $textRow = $batch->reverse()->first(fn ($m) => trim((string) $m->body) !== '');
                    if ($textRow) {
                        $anchor->body = trim((string) $textRow->body);
                    }
                }
            }

            $bot->handleIncoming($settings, $session, $conversation, $anchor, $this->button);
            $conversation->update(['last_incoming_id' => $anchor->id]);
        } catch (Throwable $e) {
            Log::error("SellerBot failed for conversation {$conversation->id}: " . $e->getMessage());
            throw $e;
        } finally {
            $lock->release();
        }
    }

    /**
     * Coexistence app echo — the owner texted a customer from the WhatsApp
     * Business app. ANY owner text auto-pauses the bot in that chat (a
     * human typing means a human owns it), re-extending the window on
     * every message — same semantics as the CRM's
     * pauseSellerBotForHumanReply. «..» still parks it indefinitely and
     * «...»/resume-words wake it. Never replies to the echo itself.
     */
    private function handleOwnerEcho(int $phoneNumberId, SellerBotSetting $settings, MetaTestMessage $echo): void
    {
        $to = is_array($echo->raw_payload) ? ($echo->raw_payload['to'] ?? null) : null;
        $peerDigits = preg_replace('/\D/', '', (string) $to);
        if ($peerDigits === '') {
            return;
        }

        // Create the row when missing — a pause typed before the bot's
        // first turn must still stick, or the bot replies anyway.
        $state = SellerBotConversation::firstOrCreate(
            [
                'phone_number_id' => $phoneNumberId,
                'contact_jid' => $peerDigits,
            ],
            [
                'user_id' => $settings->user_id,
                'state' => SellerBotConversation::STATE_IDLE,
                'contact_phone' => $peerDigits,
                'collected' => [],
                'memory' => [],
            ]
        );

        $body = (string) $echo->body;
        $mem = is_array($state->memory) ? $state->memory : [];

        // Stealth markers / explicit commands first — they beat the
        // generic auto-pause below. «..» = indefinite owner lock
        // (customer resume-words can't override it).
        if (SellerBotService::isDotPauseText($body)) {
            $mem['paused_by'] = 'owner';
            $state->update([
                'ai_disabled_until' => now()->addYears(10),
                'memory' => $mem,
            ]);
            return;
        }
        if (SellerBotService::isDotResumeText($body) || SellerBotService::isBotResumeText($body)) {
            unset($mem['paused_by']);
            $state->update(['ai_disabled_until' => null, 'memory' => $mem]);
            return;
        }

        // Platform-service mode (Wavixa's own sales line) must ignore the
        // WhatsApp Business app's automatic greeting — otherwise every CTWA
        // lead gets parked before the bot can answer. But a REAL owner/agent
        // echo is still a human takeover and must pause the bot normally.
        if ((string) ($settings->bot_mode ?? '') === SellerBotSetting::MODE_PLATFORM
            && SellerBotService::isAutomatedBusinessAppGreeting($body)) {
            return;
        }

        // Generic auto-pause: any other owner text (word-stops like «اسكت»
        // land here too — same window now) pauses for human_pause_minutes,
        // re-extending with each message. Never SHORTEN a longer pause
        // already parked («..» 10y lock, a handoff hold, etc.).
        $minutes = (int) ($settings->human_pause_minutes ?? 15);
        if ($minutes <= 0) {
            return;
        }
        $until = now()->addMinutes($minutes);
        $mem['paused_by'] = 'owner';
        $update = ['memory' => $mem];
        if (!$state->ai_disabled_until || $state->ai_disabled_until->lt($until)) {
            $update['ai_disabled_until'] = $until;
        }
        $state->update($update);
    }

    /**
     * Button taps arrive as type=interactive {button_reply|list_reply} or as
     * template type=button {payload,text}. Normalize to {id,text}.
     */
    private function extractButton(MetaTestMessage $m): ?array
    {
        $p = is_array($m->raw_payload) ? $m->raw_payload : [];

        $reply = $p['interactive']['button_reply'] ?? $p['interactive']['list_reply'] ?? null;
        if (is_array($reply) && (($reply['id'] ?? '') !== '' || ($reply['title'] ?? '') !== '')) {
            return ['id' => (string) ($reply['id'] ?? ''), 'text' => (string) ($reply['title'] ?? '')];
        }

        if (($m->message_type === 'button' || isset($p['button'])) && is_array($p['button'] ?? null)) {
            return ['id' => (string) ($p['button']['payload'] ?? ''), 'text' => (string) ($p['button']['text'] ?? '')];
        }

        return null;
    }
}
