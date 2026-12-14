<?php

namespace App\Http\Controllers;

use App\Jobs\GenerateAIReplyJob;
use App\Models\WhatsAppAutoReply;
use App\Models\WhatsAppAutoReplyLog;
use App\Models\WhatsAppConversation;
use App\Models\WhatsAppMessage;
use App\Models\WhatsAppSession;
use App\Jobs\SendWhatsAppMessageJob;
use App\Services\UserReputationService;
use App\Services\MetaPixelService;
use App\Services\WebhookDispatcher;
use App\Services\WhatsAppLidResolver;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class WhatsAppWebhookController extends Controller
{
    /**
     * Resolve the session the node service is talking about. The service
     * identifies sessions by session_token, falling back to user_id for
     * legacy sessions created before tokens existed.
     */
    private function resolveSession(string $nodeUserId): ?WhatsAppSession
    {
        $session = WhatsAppSession::where('session_token', $nodeUserId)->first();

        if (!$session && ctype_digit($nodeUserId)) {
            $session = WhatsAppSession::where('user_id', (int) $nodeUserId)
                ->orderByDesc('last_activity_at')
                ->first();
        }

        return $session;
    }

    /**
     * Restrict a whatsapp_messages query to rows belonging to THIS WhatsApp
     * account: every session row ever bound to the account's phone number
     * (a re-paired device gets a new sessions.id while old message rows keep
     * the stale/NULL session_id), but never a sibling ACCOUNT's copy — two
     * of the owner's devices in the same group each receive the stanza and
     * must keep their own row.
     */
    private function scopeToAccount($query, WhatsAppSession $session): void
    {
        $ids = [$session->id];
        if ($session->phone_number) {
            $ids = array_merge($ids, WhatsAppSession::where('user_id', $session->user_id)
                ->where('phone_number', $session->phone_number)
                ->pluck('id')->all());
        }
        $query->where(function ($q) use ($ids) {
            $q->whereIn('session_id', array_values(array_unique($ids)))
              ->orWhereNull('session_id');
        });
    }

    /**
     * Find-or-update an incoming row keyed by WhatsApp account, not by CRM
     * user: a user-wide (user_id, message_id) upsert let the second member
     * device's webhook steal a shared-group row into ITS conversation —
     * the sibling chat kept a last_message preview for a message it no
     * longer held (visible in the list, empty inside).
     */
    private function upsertMessageForAccount(WhatsAppSession $session, string $messageId, array $values): WhatsAppMessage
    {
        $query = WhatsAppMessage::where('user_id', $session->user_id)
            ->where('message_id', $messageId);
        $this->scopeToAccount($query, $session);
        $existing = $query->orderByRaw('session_id = ? DESC', [$session->id])->first();

        if ($existing) {
            $existing->update($values);
            $row = $existing->fresh() ?? $existing;
        } else {
            $row = WhatsAppMessage::create($values + [
                'user_id' => $session->user_id,
                'session_id' => $session->id,
                'message_id' => $messageId,
            ]);
        }

        // Media rows with CDN coords but no stored file (history-sync writes
        // meta only; receive-time engine downloads can fail silently) get a
        // queued heal — delayed so an in-flight message.media patch wins and
        // the job just no-ops. Only recent rows: backfill chunks would
        // otherwise flood the queue, and the sweeper covers them.
        if (($row->timestamp ?? $row->created_at) >= now()->subDay()
            && \App\Jobs\ResolvePendingMediaJob::needsResolve($row)
        ) {
            dispatch(\App\Jobs\ResolvePendingMediaJob::forRow($row->id))
                ->delay(now()->addSeconds(3));
        }

        return $row;
    }

    /**
     * Presence-subscribe to a contact so WhatsApp pushes their typing
     * chatstate stanzas to the engine. Debounced per jid — incoming webhooks
     * fire on every message, the stanza only needs to go out occasionally.
     */
    private function subscribePresence(WhatsAppSession $session, string $jid): void
    {
        try {
            if (!$jid || str_ends_with($jid, '@broadcast') || $session->status !== 'connected') {
                return;
            }
            if (!Cache::add("crm_psub:{$session->id}:{$jid}", 1, 60)) {
                return;
            }
            $token = $session->session_token ?: (string) $session->id;
            Http::withHeaders([
                'Authorization' => 'Bearer ' . config('services.whatsapp.api_key', 'wavixa-local-api-key-2026'),
            ])
                ->timeout(5)
                ->post(rtrim(config('services.whatsapp.url', 'http://127.0.0.1:3005'), '/') . '/internal/presence/subscribe', [
                    'sessionId' => $token,
                    'jids' => [$jid],
                ]);
        } catch (\Throwable $e) {
            Log::debug('presence subscribe failed: ' . $e->getMessage());
        }
    }

    /**
     * Handle a session becoming connected in the node service.
     */
    public function connected(Request $request)
    {
        $data = $request->validate([
            'userId' => 'required|string',
            'phoneNumber' => 'nullable|string',
        ]);

        $session = $this->resolveSession($data['userId']);

        if (!$session) {
            Log::warning("WhatsApp connected webhook: no session for {$data['userId']}");
            return response()->json(['success' => false, 'message' => 'Session not found'], 404);
        }

        $session->update([
            'status' => 'connected',
            'phone_number' => $data['phoneNumber'] ?? $session->phone_number,
            'connected_at' => now(),
            'last_activity_at' => now(),
        ]);

        try {
            MetaPixelService::track(
                'ConnectWhatsApp',
                $session->user,
                [
                    'content_name' => 'WhatsApp Device Connected',
                    'content_type' => 'device',
                    'phone_number' => $session->phone_number,
                ],
                "whatsapp-connected-{$session->id}-" . time(),
                'https://wavixa.net/devices'
            );
        } catch (\Throwable $e) {
            Log::error('MetaPixel ConnectWhatsApp webhook error: ' . $e->getMessage());
        }

        Log::info("WhatsApp session {$session->id} marked connected ({$session->phone_number})");

        try {
            event(new \App\Events\CrmRealtimeEvent($session->user_id, 'device.status', [
                'session_id' => $session->id,
                'phone_number' => $session->phone_number,
                'status' => 'connected',
            ]));
        } catch (\Throwable $e) {
            Log::debug('CRM broadcast (device.status) failed: ' . $e->getMessage());
        }

        return response()->json(['success' => true]);
    }

    /**
     * Handle a session dropping in the node service. Without this the DB keeps
     * a stale "connected" row and system messages (OTP) are routed to a dead device.
     */
    public function disconnected(Request $request)
    {
        $data = $request->validate([
            'userId' => 'required|string',
            'reason' => 'nullable|string',
        ]);

        $session = $this->resolveSession($data['userId']);

        if (!$session) {
            Log::warning("WhatsApp disconnected webhook: no session for {$data['userId']}");
            return response()->json(['success' => false, 'message' => 'Session not found'], 404);
        }

        $session->update([
            'status' => 'disconnected',
            'last_activity_at' => now(),
        ]);

        if ($session->user) {
            UserReputationService::recalculateIfStale($session->user, 0);
        }

        $reason = $data['reason'] ?? 'unknown';
        Log::warning("WhatsApp session {$session->id} marked disconnected (reason: {$reason})");

        try {
            event(new \App\Events\CrmRealtimeEvent($session->user_id, 'device.status', [
                'session_id' => $session->id,
                'phone_number' => $session->phone_number,
                'status' => 'disconnected',
                'reason' => $reason,
            ]));
        } catch (\Throwable $e) {
            Log::debug('CRM broadcast (device.status) failed: ' . $e->getMessage());
        }

        try {
            app(\App\Services\AdminAlertService::class)
                ->notifySessionDisconnected($session->id, $session->phone_number, $reason);
        } catch (\Throwable $e) {
            Log::error('AdminAlert: failed to send disconnect alert: ' . $e->getMessage());
        }

        // Notify the device owner directly if their device disconnected.
        $user = $session->user;
        if ($user && $user->phone_number && $user->phone_number !== $session->phone_number) {
            try {
                \App\Services\SystemWhatsAppService::sendMessage(
                    $user->phone_number,
                    "🔌 تنبيه انقطاع الاتصال\n\nجهازك {$session->phone_number} انقطع عن WhatsApp.\n\nلإعادة الربط، افتح لوحة التحكم وامسح رمز الـ QR مرة أخرى.\n\nشكراً لاستخدامك Wavixa."
                );
            } catch (\Throwable $e) {
                Log::error('UserAlert: failed to send disconnect notification: ' . $e->getMessage());
            }
        }

        return response()->json(['success' => true]);
    }

    /**
     * Handle message sent webhook from WhatsApp service.
     */
    public function messageSent(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required',
                'to' => 'required|string',
                'message' => 'nullable|string',
                'messageType' => 'nullable|string',
                'messageId' => 'required|string',
                'clientMessageId' => 'nullable|string|max:120',
                'mediaUrl' => 'nullable|string',
                'timestamp' => 'nullable',
            ]);

            $session = $this->resolveSession((string) $data['userId']);

            if (!$session) {
                Log::warning("WhatsApp message sent: no session for {$data['userId']}");
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            $userId = $session->user_id;
            $from = $session->phone_number;
            $sessionId = $session->id;

            // Link the send to its CRM conversation — sends originating
            // outside the CRM (API, campaigns) otherwise orphan the row.
            // For 1:1 chats, create the conversation if this is a new contact.
            $toDigits = preg_replace('/\D/', '', $data['to']);
            $toJid = str_contains((string) $data['to'], '@')
                ? $data['to']
                : $toDigits . '@s.whatsapp.net';
            $isGroupDest = str_ends_with((string) $toJid, '@g.us');
            $conversation = WhatsAppConversation::where('session_id', $sessionId)
                ->where(function ($q) use ($data, $toDigits, $toJid) {
                    $q->where('contact_jid', $data['to'])
                      ->orWhere('contact_jid', $toJid)
                      ->orWhere('contact_phone', $toDigits);
                })
                ->first();

            if (!$conversation && $toDigits && !$isGroupDest) {
                $conversation = WhatsAppConversation::create([
                    'session_id' => $sessionId,
                    'user_id' => $userId,
                    'contact_jid' => $toJid,
                    'contact_phone' => $toDigits,
                    'contact_name' => '+' . $toDigits,
                    'last_message' => $data['message'] ?? '',
                    'last_message_type' => $data['messageType'] ?? 'text',
                    'last_message_direction' => 'outgoing',
                    'last_message_at' => now(),
                ]);
            }

            // Find-or-create must be serialized per message_id: the engine fires
            // this webhook at the same moment it answers the caller's send
            // request, so CRM/job writers insert concurrently. Without a lock
            // both sides miss the lookup and the message is stored twice.
            $lockName = 'wa_msg_sent_' . sha1($sessionId . '|' . $data['messageId']);
            $locked = (int) (DB::select('SELECT GET_LOCK(?, 10) AS l', [$lockName])[0]->l ?? 0);

            try {
                // Find the message by messageId or create a new one if it doesn't exist.
                // Account-scoped: a group stanza lives once per member device —
                // a global first() could grab the OTHER device's incoming copy.
                $message = WhatsAppMessage::where('message_id', $data['messageId']);
                $this->scopeToAccount($message, $session);
                $message = $message->first();

                if (!$message) {
                    // Queued/CRM sends create the row before (or right after) the
                    // engine responds, sometimes without the engine message_id
                    // stamped yet. Adopt that in-flight row instead of duplicating.
                    $message = WhatsAppMessage::where('session_id', $sessionId)
                        ->where('direction', 'outgoing')
                        ->where(function ($q) {
                            $q->whereNull('message_id')->orWhere('message_id', '')
                              ->orWhere('message_id', 'like', 'pend_media_%');
                        })
                        ->where(function ($q) use ($data) {
                            $q->where('message', $data['message'] ?? '')
                              ->orWhere(function ($q2) use ($data) {
                                  $t = $data['messageType'] ?? 'text';
                                  if ($t !== 'text') $q2->where('message_type', $t);
                              });
                        })
                        ->where('created_at', '>=', now()->subMinutes(10))
                        ->orderByDesc('id')
                        ->first();
                }

                if ($message) {
                    $rank = ['failed' => 0, 'pending' => 1, 'queued' => 1, 'processing' => 1, 'retrying' => 1, 'sent' => 2, 'delivered' => 3, 'read' => 4];
                    $updateData = [
                        'sent_at' => $message->sent_at ?: now(),
                    ];
                    if (($rank[$message->status] ?? 0) < ($rank[WhatsAppMessage::STATUS_SENT] ?? 2)) {
                        $updateData['status'] = WhatsAppMessage::STATUS_SENT;
                    }
                    if (empty($message->message_id) || str_starts_with((string) $message->message_id, 'pend_media_')) {
                        $updateData['message_id'] = $data['messageId'];
                    }
                    if (empty($message->from) && $from) {
                        $updateData['from'] = $from;
                    }
                    if (empty($message->session_id) && $sessionId) {
                        $updateData['session_id'] = $sessionId;
                    }
                    if (empty($message->message) && !empty($data['message'])) {
                        $updateData['message'] = $data['message'];
                    }
                    if (empty($message->message_type)) {
                        $updateData['message_type'] = $data['messageType'] ?? 'text';
                    }
                    if (empty($message->media_url) && !empty($data['mediaUrl'])) {
                        $updateData['media_url'] = $data['mediaUrl'];
                    }
                    if (empty($message->conversation_id) && $conversation) {
                        $updateData['conversation_id'] = $conversation->id;
                    }
                    $message->update($updateData);
                } else {
                    // Create a new message record if it doesn't exist
                    $message = WhatsAppMessage::create([
                        'user_id' => $userId,
                        'session_id' => $sessionId,
                        'conversation_id' => $conversation?->id,
                        'from' => $from,
                        'to' => $data['to'],
                        'message' => $data['message'] ?? '',
                        'message_type' => $data['messageType'] ?? 'text',
                        'message_id' => $data['messageId'],
                        'media_url' => $data['mediaUrl'] ?? null,
                        'status' => WhatsAppMessage::STATUS_SENT,
                        'direction' => 'outgoing',
                        'sent_at' => now(),
                        'timestamp' => now(),
                    ]);
                }
            } finally {
                if ($locked) {
                    DB::select('SELECT RELEASE_LOCK(?)', [$lockName]);
                }
            }

            // Update auto reply log status if this was an auto reply
            WhatsAppAutoReplyLog::where('outgoing_message_id', $message->id)->update([
                'status' => 'sent',
                'status_reason' => 'تم إرسال الرد التلقائي للعميل بنجاح',
            ]);

            Log::info("WhatsApp message sent: {$data['messageId']}");

            return response()->json([
                'success' => true,
                'message' => 'Message status updated',
            ]);
        } catch (\Exception $e) {
            Log::error("Error processing message sent webhook: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Error processing webhook',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Handle message delivered webhook from WhatsApp service.
     */
    public function messageDelivered(Request $request)
    {
        return $this->updateReceiptStatus($request, WhatsAppMessage::STATUS_DELIVERED);
    }

    /**
     * Handle message read webhook from WhatsApp service.
     */
    public function messageRead(Request $request)
    {
        return $this->updateReceiptStatus($request, WhatsAppMessage::STATUS_READ);
    }

    /**
     * Delivery/read receipts arrive batched from the engine (a reconnect can
     * dump hundreds at once). One query per batch, no status downgrades, and
     * a single broadcast per owner.
     */
    private function updateReceiptStatus(Request $request, string $status)
    {
        try {
            $data = $request->validate([
                'userId' => 'nullable',
                'messageId' => 'required_without:messageIds|nullable|string',
                'messageIds' => 'required_without:messageId|nullable|array|max:200',
                'messageIds.*' => 'string',
                'timestamp' => 'required',
            ]);

            $ids = $data['messageIds'] ?? [$data['messageId']];
            $rank = ['failed' => 0, 'pending' => 1, 'queued' => 1, 'processing' => 1, 'retrying' => 1, 'sent' => 2, 'delivered' => 3, 'read' => 4];
            $tsColumn = $status === WhatsAppMessage::STATUS_READ ? 'read_at' : 'delivered_at';
            $eventName = $status === WhatsAppMessage::STATUS_READ ? 'message.read' : 'message.delivered';

            // Receipts are per-device: a shared-group stanza exists once per
            // member session, and this session's receipt must only advance
            // its own copy. Fall back to the global match when the resolved
            // session turns out to be a sibling device (numeric-id fallback).
            $session = !empty($data['userId']) ? $this->resolveSession((string) $data['userId']) : null;
            $query = WhatsAppMessage::whereIn('message_id', $ids);
            if ($session) {
                $this->scopeToAccount($query, $session);
            }
            $messages = $query->get();
            if ($messages->isEmpty() && $session) {
                $messages = WhatsAppMessage::whereIn('message_id', $ids)->get();
            }

            $extraByUser = []; // cumulative bumps, keyed by owner for broadcast
            foreach ($messages as $message) {
                if (($rank[$message->status] ?? 0) >= ($rank[$status] ?? 0)) {
                    continue; // never downgrade (read → delivered on out-of-order receipts)
                }
                $message->update(['status' => $status, $tsColumn => now()]);
                // sent → read jumps over delivered — backfill the stamp.
                if ($status === WhatsAppMessage::STATUS_READ && !$message->delivered_at) {
                    $message->update(['delivered_at' => now()]);
                }

                // WhatsApp receipts are cumulative: a delivered/read receipt
                // for message N covers every earlier outgoing message in the
                // same 1:1 chat. Groups/broadcasts stay per-id — one
                // participant's ack says nothing about the rest.
                if ($message->conversation_id) {
                    $conv = $message->conversation;
                    $jid = $conv?->contact_jid ?? '';
                    $isGroupChat = str_ends_with($jid, '@g.us')
                        || str_ends_with($jid, '@broadcast')
                        || str_ends_with($jid, '@newsletter');
                    if ($conv && !$isGroupChat) {
                        $lowerStatuses = $status === WhatsAppMessage::STATUS_READ
                            ? [WhatsAppMessage::STATUS_SENT, WhatsAppMessage::STATUS_DELIVERED]
                            : [WhatsAppMessage::STATUS_SENT];
                        $extras = WhatsAppMessage::where('conversation_id', $conv->id)
                            ->where('direction', 'outgoing')
                            ->where('id', '!=', $message->id)
                            ->whereIn('status', $lowerStatuses)
                            ->where(function ($q) use ($message) {
                                $q->where('timestamp', '<=', $message->timestamp ?? $message->created_at)
                                    ->orWhereNull('timestamp');
                            })
                            ->get();
                        if ($extras->isNotEmpty()) {
                            $extraIds = $extras->pluck('id');
                            if ($status === WhatsAppMessage::STATUS_READ) {
                                WhatsAppMessage::whereIn('id', $extraIds)
                                    ->whereNull('delivered_at')
                                    ->update(['delivered_at' => now()]);
                            }
                            WhatsAppMessage::whereIn('id', $extraIds)
                                ->update(['status' => $status, $tsColumn => now()]);
                            $extras->each(function ($m) use ($status) {
                                $m->status = $status;
                            });
                            $extraByUser[$message->user_id] =
                                ($extraByUser[$message->user_id] ?? collect())->merge($extras);
                        }
                    }
                }

                WebhookDispatcher::dispatch($message->user_id, $eventName, [
                    'message_id' => $message->id,
                    'external_message_id' => $message->message_id,
                    'to' => $message->to,
                    'from' => $message->from,
                    'message_type' => $message->message_type,
                    'status' => $message->status,
                    $tsColumn => $message->{$tsColumn},
                ]);
            }

            if ($messages->isNotEmpty() || $extraByUser) {
                $byUser = $messages->groupBy('user_id');
                foreach ($extraByUser as $uid => $extras) {
                    $byUser[$uid] = ($byUser[$uid] ?? collect())->merge($extras);
                }
                $byUser->each(function ($msgs, $userId) use ($status) {
                    try {
                        event(new \App\Events\CrmRealtimeEvent($userId, 'message.status', [
                            'status' => $status,
                            'items' => $msgs->unique('id')->map(fn ($m) => [
                                'message_id' => $m->id,
                                'external_message_id' => $m->message_id,
                                'conversation_id' => $m->conversation_id,
                                'status' => $m->status,
                            ])->values()->all(),
                        ]));
                    } catch (\Throwable $e) {
                        Log::debug('CRM broadcast (message.status) failed: ' . $e->getMessage());
                    }
                });
            }

            return response()->json([
                'success' => true,
                'message' => 'Message status updated',
            ]);
        } catch (\Exception $e) {
            Log::error("Error processing {$status} webhook: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Error processing webhook',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Media that finished downloading after the message row was created —
     * patch media_url and broadcast so the CRM can render it.
     */
    public function messageMedia(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'messageId' => 'required|string',
                'mediaUrl' => 'required|string',
            ]);

            $session = $this->resolveSession($data['userId']);
            $query = WhatsAppMessage::where('message_id', $data['messageId']);
            if ($session) {
                $this->scopeToAccount($query, $session);
            }
            $message = $query->first()
                ?? WhatsAppMessage::where('message_id', $data['messageId'])->first();
            if (!$message) {
                // message.media can outrun the message.received insert when
                // the CDN download resolves fast — park the URL and re-apply
                // it once the row lands instead of losing it.
                dispatch(\App\Jobs\ResolvePendingMediaJob::forMissingMessage(
                    $data['messageId'],
                    $data['mediaUrl'],
                    $session?->id
                ))->delay(now()->addSeconds(5));
                return response()->json(['success' => false, 'message' => 'Message not found'], 404);
            }

            $message->update(['media_url' => $data['mediaUrl']]);

            try {
                event(new \App\Events\CrmRealtimeEvent($message->user_id, 'message.media', [
                    'conversation_id' => $message->conversation_id,
                    'message_id' => $message->id,
                    'media_url' => $data['mediaUrl'],
                ]));
            } catch (\Throwable $e) {
                Log::debug('CRM broadcast (message.media) failed: ' . $e->getMessage());
            }

            return response()->json(['success' => true]);
        } catch (\Exception $e) {
            Log::error("Error processing message media webhook: " . $e->getMessage());
            return response()->json(['success' => false, 'message' => 'Error processing webhook'], 500);
        }
    }

    /**
     * Typing indicators — broadcast to the CRM so agents see "يكتب الآن…".
     */
    public function chatstate(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'from' => 'nullable|string',
                'participant' => 'nullable|string',
                'state' => 'required|string',
            ]);

            $session = $this->resolveSession($data['userId']);
            if (!$session) {
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            // Resolve the conversation this chatstate belongs to so the CRM
            // only shows the indicator on the right thread.
            $chatJid = $data['from'] ?? null;
            if ($chatJid && str_ends_with($chatJid, '@lid')) {
                $chatJid = DB::table('whatsapp_lid_mappings')->where('lid', $chatJid)->value('pn') ?? $chatJid;
            }

            $conversation = $chatJid
                ? WhatsAppConversation::where('session_id', $session->id)
                    ->where('contact_jid', $chatJid)
                    ->first()
                : null;

            try {
                event(new \App\Events\CrmRealtimeEvent($session->user_id, 'typing', [
                    'session_id' => $session->id,
                    'conversation_id' => $conversation?->id,
                    'chat_jid' => $chatJid,
                    'state' => $data['state'],
                ]));
            } catch (\Throwable $e) {
                Log::debug('CRM broadcast (typing) failed: ' . $e->getMessage());
            }

            return response()->json(['success' => true]);
        } catch (\Exception $e) {
            Log::error("Error processing chatstate webhook: " . $e->getMessage());
            return response()->json(['success' => false, 'message' => 'Error processing webhook'], 500);
        }
    }

    /**
     * Peer presence stanzas (available/unavailable) — stored on the
     * conversation so consumers can show online state / last seen.
     */
    public function presence(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'from' => 'required|string',
                'state' => 'required|string|in:available,unavailable',
                'last' => 'nullable|integer',
            ]);

            $session = $this->resolveSession($data['userId']);
            if (!$session) {
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            $chatJid = $data['from'];
            $cands = [$chatJid];
            if (str_ends_with($chatJid, '@lid')) {
                $cands[] = DB::table('whatsapp_lid_mappings')->where('lid', $chatJid)->value('pn') ?? $chatJid;
            } elseif (str_ends_with($chatJid, '@s.whatsapp.net')) {
                $cands[] = DB::table('whatsapp_lid_mappings')->where('pn', $chatJid)->value('lid') ?? $chatJid;
            }

            $conversation = WhatsAppConversation::where('session_id', $session->id)
                ->whereIn('contact_jid', array_values(array_unique($cands)))
                ->first();

            if ($conversation) {
                $conversation->update([
                    'presence' => $data['state'],
                    'last_seen_at' => !empty($data['last'])
                        ? \Carbon\Carbon::createFromTimestamp((int) $data['last'])
                        : now(),
                ]);
            }

            return response()->json(['success' => true]);
        } catch (\Exception $e) {
            Log::error("Error processing presence webhook: " . $e->getMessage());
            return response()->json(['success' => false, 'message' => 'Error processing webhook'], 500);
        }
    }

    /** Push a delivery/read status change to the CRM realtime channel. */
    private function broadcastStatus(WhatsAppMessage $message): void
    {
        try {
            event(new \App\Events\CrmRealtimeEvent($message->user_id, 'message.status', [
                'conversation_id' => $message->conversation_id,
                'message_id' => $message->id,
                'external_message_id' => $message->message_id,
                'status' => $message->status,
            ]));
        } catch (\Throwable $e) {
            Log::debug('CRM broadcast (message.status) failed: ' . $e->getMessage());
        }
    }

    /**
     * Handle QR code generated webhook from WhatsApp service.
     */
    public function qrGenerated(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'qr' => 'required|string',
            ]);

            Log::info("QR code generated for user: {$data['userId']}");

            return response()->json([
                'success' => true,
                'message' => 'QR code received',
            ]);
        } catch (\Exception $e) {
            Log::error("Error processing QR generated webhook: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Error processing webhook',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Handle incoming emoji reaction webhook from WhatsApp engine.
     */
    public function messageReaction(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'targetMessageId' => 'required|string',
                'emoji' => 'nullable|string',
                'senderPhone' => 'nullable|string',
                'senderLid' => 'nullable|string',
                'fromMe' => 'nullable',
            ]);

            $session = $this->resolveSession($data['userId']);
            if (!$session) {
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            // Reactor identity: our own device echoes carry fromMe — store the
            // session's phone so the app recognizes/removes "أنت" reactions.
            // Group member reactions often arrive under a @lid sender instead
            // of the phone; resolve through whatsapp_lid_mappings so `from`
            // stays phone-shaped and matches contact/member lookups.
            $fromMe = filter_var($data['fromMe'] ?? false, FILTER_VALIDATE_BOOLEAN);
            $sender = trim($data['senderPhone'] ?? '');
            $senderLid = trim($data['senderLid'] ?? '');
            if ($fromMe) {
                $sender = $session->phone_number;
            } elseif ($senderLid !== '') {
                $mappedPn = DB::table('whatsapp_lid_mappings')->where('lid', $senderLid)->value('pn');
                if (is_string($mappedPn) && str_ends_with($mappedPn, '@s.whatsapp.net')) {
                    $sender = explode('@', $mappedPn)[0];
                }
            }

            // Prefer this account's copy: shared-group messages exist once per
            // member device and the reaction must land on the matching thread.
            $query = WhatsAppMessage::where(function ($q) use ($data) {
                $q->where('message_id', $data['targetMessageId'])
                  ->orWhere('id', $data['targetMessageId']);
            });
            $this->scopeToAccount($query, $session);
            $message = $query->first()
                ?? WhatsAppMessage::where(function ($q) use ($data) {
                    $q->where('message_id', $data['targetMessageId'])
                      ->orWhere('id', $data['targetMessageId']);
                })
                ->first();

            if ($message) {
                $reactions = is_array($message->reactions) ? $message->reactions : [];
                $emoji = trim($data['emoji'] ?? '');

                // All forms our own reaction may already be stored under —
                // the phone OR any of this account's @lid aliases — so a
                // stale lid-shaped entry gets matched, updated, and folded
                // back to the phone instead of lingering as a ghost "+lid".
                $selfKeys = [$sender];
                if ($fromMe) {
                    $ownLids = DB::table('whatsapp_lid_mappings')
                        ->where('pn', $session->phone_number . '@s.whatsapp.net')
                        ->pluck('lid')
                        ->map(fn($l) => explode('@', (string) $l)[0])
                        ->all();
                    $selfKeys = array_values(array_unique(array_merge($selfKeys, $ownLids)));
                }
                $matchesReactor = fn($r) => in_array($r['from'] ?? '', $selfKeys, true);

                if (empty($emoji)) {
                    $reactions = array_values(array_filter($reactions, fn($r) => !$matchesReactor($r)));
                } else {
                    $found = false;
                    foreach ($reactions as &$r) {
                        if ($matchesReactor($r)) {
                            $r['from'] = $sender;
                            $r['emoji'] = $emoji;
                            $r['timestamp'] = time();
                            $found = true;
                            break;
                        }
                    }
                    unset($r);
                    if (!$found) {
                        $reactions[] = [
                            'emoji' => $emoji,
                            'from' => $sender,
                            'timestamp' => time(),
                        ];
                    }
                }

                $message->update(['reactions' => $reactions]);
            }

            return response()->json(['success' => true]);
        } catch (\Throwable $e) {
            Log::error('WhatsApp message reaction webhook error: ' . $e->getMessage());
            return response()->json(['success' => false, 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Anti-delete: the contact used "delete for everyone". The row stays —
     * we only stamp revoked_at and push a realtime badge so agents can see
     * what was deleted and when.
     */
    public function messageRevoked(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'messageId' => 'required|string',
                'fromMe' => 'nullable|boolean',
            ]);

            $session = $this->resolveSession($data['userId']);
            if (!$session) {
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            // resolveSession returns the user's newest session — the revoked
            // message may live on another device row, so widen the match to
            // any session owned by this user when the strict lookup misses.
            $message = WhatsAppMessage::where('session_id', $session->id)
                ->where('message_id', $data['messageId'])
                ->first()
                ?? WhatsAppMessage::where('user_id', $session->user_id)
                    ->where('message_id', $data['messageId'])
                    ->first();

            if (!$message) {
                return response()->json(['success' => true, 'matched' => false]);
            }

            if (!$message->revoked_at) {
                $message->update(['revoked_at' => now()]);
                try {
                    event(new \App\Events\CrmRealtimeEvent($message->user_id, 'message.revoked', [
                        'message_id' => $message->id,
                        'external_message_id' => $message->message_id,
                        'conversation_id' => $message->conversation_id,
                        'revoked_at' => $message->revoked_at?->toISOString(),
                    ]));
                } catch (\Throwable $e) {
                    Log::debug('CRM broadcast (revoked) failed: ' . $e->getMessage());
                }
            }

            return response()->json(['success' => true, 'matched' => true]);
        } catch (\Throwable $e) {
            Log::error('WhatsApp message revoked webhook error: ' . $e->getMessage());
            return response()->json(['success' => false, 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Bulk-import a WhatsApp history-sync chunk pushed by the engine.
     * Idempotent — conversations and messages are upserted, so repeated or
     * overlapping chunks merge cleanly.
     */
    public function historySync(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'syncType' => 'nullable|integer',
                'chunkOrder' => 'nullable|integer',
                'progress' => 'nullable|integer',
                'pushnames' => 'nullable|array',
                'lidMappings' => 'nullable|array',
                'conversations' => 'nullable|array',
            ]);

            $session = $this->resolveSession($data['userId']);
            if (!$session) {
                Log::warning("WhatsApp history sync: no session for {$data['userId']}");
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            // Persist fresh LID→PN mappings (accepts both the engine's
            // synthesized {lid, pn} shape and the raw proto {lidJid, pnJid}
            // shape), then load the full table so conversations keyed under
            // a LID resolve to their phone number.
            foreach (($data['lidMappings'] ?? []) as $m) {
                $lid = $m['lid'] ?? $m['lidJid'] ?? null;
                $pn = $m['pn'] ?? $m['pnJid'] ?? null;
                if ($lid && $pn) {
                    DB::table('whatsapp_lid_mappings')->updateOrInsert(
                        ['lid' => $lid],
                        ['pn' => $pn, 'updated_at' => now(), 'created_at' => now()]
                    );
                }
            }
            $lidToPn = DB::table('whatsapp_lid_mappings')->pluck('pn', 'lid')->toArray();

            $pushnames = [];
            foreach (($data['pushnames'] ?? []) as $p) {
                if (!empty($p['jid']) && !empty($p['pushname'])) {
                    $pushnames[$p['jid']] = $p['pushname'];
                }
            }

            $imported = 0;
            foreach (($data['conversations'] ?? []) as $conv) {
                $jid = $conv['jid'] ?? null;
                if (
                    !$jid
                    || str_contains($jid, 'broadcast')
                    || str_contains($jid, '@newsletter')
                ) {
                    continue;
                }

                $isGroup = str_contains($jid, '@g.us');
                $phoneJid = $lidToPn[$jid] ?? $jid;
                $phone = preg_replace('/\D/', '', explode('@', $phoneJid)[0]);
                $msgs = array_values(array_filter($conv['messages'] ?? [], fn ($m) => !empty($m['id'])));
                // Chunks stream newest-first — insert in chronological order
                // so row ids track time within each chunk as far as possible.
                usort($msgs, fn ($a, $b) => ($a['timestamp'] ?? 0) <=> ($b['timestamp'] ?? 0));

                $name = $conv['name'] ?? $pushnames[$jid] ?? $pushnames[$phoneJid] ?? null;
                if (!$name && !$isGroup) {
                    foreach (array_reverse($msgs) as $m) {
                        if (!empty($m['pushName']) && empty($m['fromMe'])) {
                            $name = $m['pushName'];
                            break;
                        }
                    }
                }

                $conversation = WhatsAppConversation::firstOrCreate(
                    [
                        'session_id' => $session->id,
                        'contact_jid' => $jid,
                    ],
                    [
                        'user_id' => $session->user_id,
                        'contact_phone' => $phone,
                        'contact_name' => $name ?: ($isGroup ? 'مجموعة' : '+' . $phone),
                        // Must stay null: seeding now() would outrank every real
                        // history timestamp below and leave the chat ordered by
                        // import time instead of its last message.
                        'last_message_at' => null,
                    ]
                );

                // Dedupe PN/LID twins: the same contact can exist as both
                // 2010..@s.whatsapp.net and 4014..@lid — merge the twin rows
                // into this one so one person stays one conversation.
                $lidResolver = app(WhatsAppLidResolver::class);
                if (!empty($conv['lidJid'])) {
                    $lidResolver->mergeLidConversation($session, $conv['lidJid'], $conversation);
                }
                $lidResolver->mergeTwinsFor($session, $conversation->fresh() ?? $conversation);
                // Merges above save() newer twin fields (incl. last_message_at)
                // straight to the row — reload so the timestamp guard below
                // never regresses them with an older chunk value.
                $conversation = $conversation->fresh() ?? $conversation;

                $convUpdates = [];
                if ($name && $conversation->contact_name !== $name) {
                    $convUpdates['contact_name'] = $name;
                }
                // WhatsApp @username travels on the Conversation record — it
                // replaces the bare phone number in the chat list.
                $peerUsername = $conv['username'] ?? null;
                if ($peerUsername && $conversation->contact_username !== $peerUsername) {
                    $convUpdates['contact_username'] = $peerUsername;
                }
                if ($phone && $conversation->contact_phone !== $phone) {
                    $convUpdates['contact_phone'] = $phone;
                }
                if (isset($conv['unreadCount']) && ($conversation->unread_count ?? 0) < (int) $conv['unreadCount']) {
                    $convUpdates['unread_count'] = (int) $conv['unreadCount'];
                }

                $lastMsg = collect($msgs)->sortByDesc('timestamp')->first();
                // Conversation-level fallback travels in milliseconds on some
                // proto versions — normalize to seconds before Carbon sees it.
                $fallbackTs = $conv['lastMsgTimestamp'] ?? null;
                if ($fallbackTs && $fallbackTs > 100000000000) {
                    $fallbackTs = intdiv((int) $fallbackTs, 1000);
                }
                $newestTs = $lastMsg['timestamp'] ?? $fallbackTs;
                if ($newestTs) {
                    $newest = \Carbon\Carbon::createFromTimestamp((int) $newestTs);
                    if (!$conversation->last_message_at || $newest->gt($conversation->last_message_at)) {
                        $convUpdates['last_message_at'] = $newest;
                        if ($lastMsg) {
                            $convUpdates['last_message'] = ($lastMsg['body'] ?? '') ?: '[' . ($lastMsg['type'] ?? 'other') . ']';
                            $convUpdates['last_message_type'] = $lastMsg['type'] ?? 'other';
                            $convUpdates['last_message_direction'] = !empty($lastMsg['fromMe']) ? 'outgoing' : 'incoming';
                        }
                    }
                }
                if ($convUpdates) {
                    $conversation->update($convUpdates);
                }

                // A replayed chunk carries the status the phone saw when it
                // was generated — often older than live receipts already
                // applied. Snapshot stored statuses once per conversation so
                // the import never rewinds read → delivered → sent.
                $statusRank = ['sent' => 1, 'delivered' => 2, 'read' => 3];
                $storedStatuses = tap(
                    WhatsAppMessage::whereIn('message_id', collect($msgs)->pluck('id')->filter()->all()),
                    fn ($q) => $this->scopeToAccount($q, $session)
                )->pluck('status', 'message_id');

                foreach ($msgs as $m) {
                    $fromMe = !empty($m['fromMe']);
                    $type = $m['type'] ?? 'text';
                    if ($type === 'reaction') {
                        continue;
                    }
                    $ts = !empty($m['timestamp'])
                        ? \Carbon\Carbon::createFromTimestamp((int) $m['timestamp'])
                        : now();
                    $sender = $fromMe
                        ? $session->phone_number
                        : preg_replace('/\D/', '', explode('@', $m['participant'] ?? $jid)[0]);

                    $mediaMeta = null;
                    if (!empty($m['media']['mediaKey'])) {
                        $mediaMeta = array_filter([
                            'mediaKey' => $m['media']['mediaKey'] ?? null,
                            'directPath' => $m['media']['directPath'] ?? null,
                            'url' => $m['media']['url'] ?? null,
                            'mimetype' => $m['media']['mimetype'] ?? null,
                            'fileName' => $m['media']['fileName'] ?? null,
                            'type' => $type,
                        ]);
                    }

                    // proto WebMessageInfoStatus: 2=SERVER_ACK, 3=DELIVERY_ACK,
                    // 4=READ, 5=PLAYED — >=4 catches READ+PLAYED; the old >=5
                    // left read messages stuck on gray ✓✓.
                    $importStatus = $fromMe
                        ? (((int) ($m['status'] ?? 2)) >= 4
                            ? WhatsAppMessage::STATUS_READ
                            : (((int) ($m['status'] ?? 2)) >= 3
                                ? WhatsAppMessage::STATUS_DELIVERED
                                : WhatsAppMessage::STATUS_SENT))
                        : WhatsAppMessage::STATUS_DELIVERED;

                    $values = [
                        'user_id' => $session->user_id,
                        'session_id' => $session->id,
                        'conversation_id' => $conversation->id,
                        'from' => $sender,
                        'to' => $fromMe ? ($m['remoteJid'] ? preg_replace('/\D/', '', explode('@', $m['remoteJid'])[0]) : $phone) : $session->phone_number,
                        'sender_name' => ($isGroup && !$fromMe) ? ($m['pushName'] ?? null) : null,
                        'message' => $m['body'] ?? '',
                        'media_meta' => $mediaMeta,
                        'media_mime_type' => $m['media']['mimetype'] ?? null,
                        'media_caption' => $m['media']['caption'] ?? null,
                        'message_type' => $type,
                        'direction' => $fromMe ? 'outgoing' : 'incoming',
                        'reply_to_id' => $m['quotedMessageId'] ?? null,
                        'sent_at' => $ts,
                        'timestamp' => $ts,
                    ];

                    // Status only moves forward — a stale chunk must not
                    // downgrade a row that live receipts already advanced.
                    $stored = $storedStatuses[$m['id']] ?? null;
                    if (!$stored || ($statusRank[$stored] ?? 0) <= ($statusRank[$importStatus] ?? 0)) {
                        $values['status'] = $importStatus;
                        $values['delivered_at'] = $importStatus !== WhatsAppMessage::STATUS_SENT ? $ts : null;
                    }

                    $this->upsertMessageForAccount($session, $m['id'], $values);
                    $imported++;
                }
            }

            $session->update(['last_activity_at' => now()]);

            // Reconcile LID-keyed conversations left unmapped by the chunk:
            // a usync lookup per session (throttled) links each PN contact to
            // its LID twin so duplicates collapse into one conversation.
            if (Cache::add("lid_twin_sync_{$session->id}", 1, 60)) {
                app(WhatsAppLidResolver::class)->resolveSessionTwins($session);
            }

            Log::info(
                "WhatsApp history sync session {$session->id}: " .
                count($data['conversations'] ?? []) . " conversations, {$imported} messages, " .
                count($pushnames) . ' pushnames'
            );

            return response()->json(['success' => true, 'imported' => $imported]);
        } catch (\Throwable $e) {
            Log::error('WhatsApp history sync webhook error: ' . $e->getMessage());
            return response()->json(['success' => false, 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * The owner's WhatsApp address book, decoded by the engine from app-state
     * sync — the names the user actually saved on their phone. Matching
     * conversations are renamed so the saved name wins over pushnames.
     */
    public function contactsSync(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'contacts' => 'required|array|max:2000',
                'contacts.*.jid' => 'required|string|max:80',
                'contacts.*.name' => 'required|string|max:190',
            ]);

            $session = $this->resolveSession($data['userId']);
            if (!$session) {
                Log::warning("WhatsApp contacts sync: no session for {$data['userId']}");
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            $ownerId = $session->user_id;

            // LID-keyed contacts map to a phone number through the lid→pn
            // table filled by history-sync and live traffic.
            $lidJids = collect($data['contacts'])
                ->pluck('jid')
                ->filter(fn ($j) => is_string($j) && str_ends_with($j, '@lid'))
                ->values();
            $lidToPn = $lidJids->isNotEmpty()
                ? DB::table('whatsapp_lid_mappings')->whereIn('lid', $lidJids)->pluck('pn', 'lid')
                : collect();

            $tailToName = [];
            foreach ($data['contacts'] as $c) {
                $name = trim((string) ($c['name'] ?? ''));
                if ($name === '' || mb_strlen($name) > 190) {
                    continue;
                }
                $jid = $c['jid'];
                if (str_ends_with($jid, '@lid')) {
                    $jid = $lidToPn[$jid] ?? null;
                    if (!$jid) {
                        continue;
                    }
                }
                $phone = preg_replace('/\D/', '', explode('@', $jid)[0]);
                if (strlen($phone) < 8) {
                    continue;
                }
                $tailToName[substr($phone, -10)] = $name;
            }

            $renamed = 0;
            $sessionIds = \App\Models\WhatsAppSession::where('user_id', $ownerId)->pluck('id');
            if ($tailToName && $sessionIds->isNotEmpty()) {
                WhatsAppConversation::whereIn('session_id', $sessionIds)
                    ->whereNotNull('contact_phone')
                    ->chunkById(500, function ($convs) use ($tailToName, &$renamed) {
                        foreach ($convs as $conv) {
                            $digits = preg_replace('/\D/', '', (string) $conv->contact_phone);
                            $name = $digits ? ($tailToName[substr($digits, -10)] ?? null) : null;
                            if ($name && $conv->contact_name !== $name) {
                                WhatsAppConversation::where('id', $conv->id)
                                    ->update(['contact_name' => $name]);
                                $renamed++;
                            }
                        }
                    });
            }

            Log::info(
                "WhatsApp contacts sync session {$session->id}: " .
                count($tailToName) . " contacts, {$renamed} conversations renamed"
            );

            return response()->json([
                'success' => true,
                'contacts' => count($tailToName),
                'renamed' => $renamed,
            ]);
        } catch (\Throwable $e) {
            Log::error('WhatsApp contacts sync webhook error: ' . $e->getMessage());
            return response()->json(['success' => false, 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Handle incoming message from WhatsApp service.
     */
    public function messageReceived(Request $request)
    {
        try {
            $data = $request->validate([
                'userId' => 'required|string',
                'from' => 'required|string',
                'senderPhone' => 'nullable|string',
                'senderLid' => 'nullable|string',
                'senderName' => 'nullable|string',
                'fromMe' => 'nullable|boolean',
                'body' => 'nullable|string',
                'type' => 'nullable|string',
                'mediaUrl' => 'nullable|string',
                'mediaMeta' => 'nullable|array',
                'mimeType' => 'nullable|string',
                'messageId' => 'nullable|string',
                'isGroup' => 'nullable|boolean',
                'replyToId' => 'nullable|string',
                'msgTimestamp' => 'nullable|integer',
                'timestamp' => 'nullable',
            ]);

            $session = $this->resolveSession($data['userId']);

            if (!$session) {
                Log::warning("WhatsApp message received: no session for {$data['userId']}");
                return response()->json(['success' => false, 'message' => 'Session not found'], 404);
            }

            $session->update(['last_activity_at' => now()]);

            // Engine resolved a LID chat to its PN jid — persist the mapping
            // so history chunks and future traffic resolve the same way, and
            // merge the LID-keyed conversation into this one if it exists.
            $lidResolver = app(WhatsAppLidResolver::class);
            $senderLidJid = null;
            if (
                !empty($data['senderLid'])
                && str_ends_with($data['senderLid'], '@lid')
                && str_ends_with($data['from'], '@s.whatsapp.net')
            ) {
                $senderLidJid = $data['senderLid'];
                DB::table('whatsapp_lid_mappings')->updateOrInsert(
                    ['lid' => $senderLidJid],
                    ['pn' => $data['from'], 'updated_at' => now(), 'created_at' => now()]
                );
            }

            // Canonicalize a LID sender to its known phone-number JID so the
            // message lands in the contact's single conversation.
            $fromJid = $data['from'];
            if (str_ends_with($fromJid, '@lid')) {
                $knownPn = DB::table('whatsapp_lid_mappings')->where('lid', $fromJid)->value('pn');
                if ($knownPn && str_ends_with($knownPn, '@s.whatsapp.net')) {
                    $fromJid = $knownPn;
                    $senderLidJid = $senderLidJid ?? $data['from'];
                }
            }

            $senderPhone = !empty($data['senderPhone'])
                ? $data['senderPhone']
                : (str_ends_with($fromJid, '@lid')
                    ? null
                    : preg_replace('/@.*$/', '', $fromJid));
            $fromMe = (bool) ($data['fromMe'] ?? false);
            // The stanza's notify attr carries the author's pushname — on
            // fromMe messages (owner replying from the WhatsApp app) that is
            // OUR name and must never become the customer's contact_name.
            $senderName = $fromMe ? null : ($data['senderName'] ?? null);
            $body = $data['body'] ?? '';
            $messageType = $data['type'] ?? 'text';
            $messageId = $data['messageId'] ?? null;
            $isGroup = (bool) ($data['isGroup'] ?? false);
            $contactPhone = $fromMe
                ? preg_replace('/\D/', '', explode('@', $fromJid)[0])
                : ($senderPhone ?: preg_replace('/\D/', '', explode('@', $fromJid)[0]));
            $msgTime = !empty($data['msgTimestamp'])
                ? \Carbon\Carbon::createFromTimestamp((int) $data['msgTimestamp'])
                : now();

            // Resolve or create the conversation for this contact
            $conversation = WhatsAppConversation::firstOrCreate(
                [
                    'session_id' => $session->id,
                    'contact_jid' => $fromJid,
                ],
                [
                    'user_id' => $session->user_id,
                    'contact_phone' => $contactPhone,
                    'contact_name' => $senderName ?: '+' . $contactPhone,
                    'last_message_at' => $msgTime,
                ]
            );

            // Merge PN/LID twin conversations for the same resolved contact
            if ($senderLidJid) {
                $lidResolver->mergeLidConversation($session, $senderLidJid, $conversation);
            }
            $lidResolver->mergeTwinsFor($session, $conversation->fresh() ?? $conversation);

            $convUpdate = [
                'last_message_at' => $msgTime->gt($conversation->last_message_at ?? now()->subSecond())
                    ? $msgTime
                    : ($conversation->last_message_at ?? $msgTime),
                'last_message' => $body ?: ($messageType !== 'text' ? "[{$messageType}]" : ''),
                'last_message_type' => $messageType,
                'last_message_direction' => $fromMe ? 'outgoing' : 'incoming',
            ];
            if (!$fromMe) {
                $convUpdate['unread_count'] = ($conversation->unread_count ?? 0) + 1;
                // A resolved chat that gets a fresh customer reply reopens —
                // the rating stays, the "مكتمل" badge and stale lock clear.
                if ($conversation->resolved_at) {
                    $convUpdate['resolved_at'] = null;
                    $convUpdate['resolved_by'] = null;
                }
            }
            if ($senderName && (!$conversation->contact_name || str_starts_with($conversation->contact_name, '+'))) {
                $convUpdate['contact_name'] = $senderName;
            }
            if ($contactPhone && !$conversation->contact_phone) {
                $convUpdate['contact_phone'] = $contactPhone;
            }
            $conversation->update($convUpdate);

            // WhatsApp only pushes a contact's typing chatstate to devices
            // subscribed to their presence — a sender who just messaged is
            // likely to type next, so subscribe (debounced).
            if (!$fromMe) {
                $this->subscribePresence($session, $fromJid);
            }

            // Save incoming message record if it has a messageId or body
            $incomingMessage = null;
            if ($messageId || !empty($data['mediaUrl'])) {
                $msgValues = [
                    'user_id' => $session->user_id,
                    'session_id' => $session->id,
                    'conversation_id' => $conversation->id,
                    'from' => $fromMe ? $session->phone_number : $senderPhone,
                    'to' => $fromMe ? $contactPhone : $session->phone_number,
                    // Group sender's pushname — the bubble label prefers the
                    // owner's saved contact name, resolved at read time.
                    'sender_name' => ($isGroup && !$fromMe) ? $senderName : null,
                    'message' => $body,
                    'media_mime_type' => $data['mimeType'] ?? null,
                    'message_type' => $messageType,
                    'direction' => $fromMe ? 'outgoing' : 'incoming',
                    // fromMe = sent from the phone app. It reached the server
                    // (single ✓) but not necessarily the device — 'delivered'
                    // here was a phantom ✓✓; real receipts advance it.
                    'status' => $fromMe
                        ? WhatsAppMessage::STATUS_SENT
                        : WhatsAppMessage::STATUS_DELIVERED,
                    'reply_to_id' => $data['replyToId'] ?? null,
                    'sent_at' => $msgTime,
                    'delivered_at' => $fromMe ? null : $msgTime,
                    'timestamp' => $msgTime,
                ];
                if (!empty($data['mediaUrl'])) {
                    $msgValues['media_url'] = $data['mediaUrl'];
                }
                if (!empty($data['mediaMeta']) && is_array($data['mediaMeta'])) {
                    $msgValues['media_meta'] = $data['mediaMeta'];
                }
                // A re-delivered webhook must not rewind a row that delivery/
                // read receipts already advanced.
                if ($messageId && tap(
                        WhatsAppMessage::where('message_id', $messageId)
                            ->whereIn('status', [WhatsAppMessage::STATUS_DELIVERED, WhatsAppMessage::STATUS_READ]),
                        fn ($q) => $this->scopeToAccount($q, $session)
                    )->exists()) {
                    unset($msgValues['status'], $msgValues['delivered_at']);
                }
                $incomingMessage = $this->upsertMessageForAccount(
                    $session,
                    $messageId ?: ('inc_' . uniqid()),
                    $msgValues
                );
            }

            // Push to the CRM realtime channel so every open agent browser
            // sees the new message instantly — no polling wait.
            try {
                event(new \App\Events\CrmRealtimeEvent($session->user_id, 'message.new', [
                    'session_id' => $session->id,
                    'conversation_id' => $conversation->id,
                    'conversation' => $conversation->fresh()?->only([
                        'id', 'session_id', 'contact_jid', 'contact_name', 'contact_phone',
                        'contact_avatar', 'last_message', 'last_message_at',
                        'last_message_direction', 'last_message_type', 'unread_count', 'is_pinned',
                        'assigned_agent_id', 'assigned_at', 'resolved_at', 'resolved_by',
                        'rating', 'rating_note',
                    ]),
                    'message' => $incomingMessage?->toArray(),
                ]));
            } catch (\Throwable $e) {
                Log::debug('CRM broadcast (message.new) failed: ' . $e->getMessage());
            }

            // Dispatch incoming message event for user webhooks
            WebhookDispatcher::dispatch($session->user_id, 'message.received', [
                'session_id' => $session->id,
                'from' => $fromMe ? $session->phone_number : $senderPhone,
                'to' => $fromMe ? $contactPhone : $session->phone_number,
                'message' => $body,
                'message_type' => $messageType,
                'message_id' => $messageId,
                'timestamp' => now()->toIso8601String(),
                'direction' => $fromMe ? 'outgoing' : 'incoming',
            ]);

            // Auto Reply handling:
            // 1. Ignore own messages, group chats, broadcast channels, newsletters, or empty sender
            if ($fromMe || $isGroup || str_contains($data['from'], '@g.us') || str_contains($data['from'], 'broadcast') || str_contains($data['from'], 'newsletter') || empty($senderPhone)) {
                return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'group_or_broadcast']);
            }

            // 2. Check if auto reply is enabled for this session
            $autoReply = WhatsAppAutoReply::where('user_id', $session->user_id)
                ->where('session_id', $session->id)
                ->where('is_enabled', true)
                ->first();

            if (!$autoReply) {
                return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'disabled']);
            }

            // Static mode requires a non-empty static reply text
            if ($autoReply->mode === 'static' && empty(trim($autoReply->reply_message))) {
                WhatsAppAutoReplyLog::create([
                    'user_id' => $session->user_id,
                    'session_id' => $session->id,
                    'conversation_id' => $conversation->id,
                    'incoming_message_id' => $incomingMessage?->id,
                    'sender_phone' => $senderPhone,
                    'sender_name' => $senderName,
                    'incoming_message' => $body,
                    'reply_message' => null,
                    'status' => 'disabled',
                    'status_reason' => 'الرد الثابت غير مفعّل لهذا الجهاز',
                ]);

                return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'disabled_or_empty']);
            }

            // Duplicate / already processed protection
            $dedupKey = "wa_incoming:{$session->id}:{$messageId}";
            if ($messageId && !Cache::add($dedupKey, true, 300)) {
                Log::info("Duplicate incoming message ignored: {$messageId}");
                return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'duplicate']);
            }

            // 3. Prevent rapid loop/flood: don't auto reply to same contact within 30 seconds
            $floodKey = "auto_reply_flood:{$session->id}:{$senderPhone}";
            if ($autoReply->mode !== 'ai' && Cache::has($floodKey)) {
                Log::info("Auto reply suppressed for {$senderPhone} on session {$session->id} (loop/flood prevention)");
                WhatsAppAutoReplyLog::create([
                    'user_id' => $session->user_id,
                    'session_id' => $session->id,
                    'conversation_id' => $conversation->id,
                    'incoming_message_id' => $incomingMessage?->id,
                    'sender_phone' => $senderPhone,
                    'sender_name' => $senderName,
                    'incoming_message' => $body,
                    'reply_message' => $autoReply->reply_message,
                    'status' => 'cooldown',
                    'status_reason' => 'تم تخطي الرد لتكرار الرسائل في فترة قصيرة (Anti-flood)',
                ]);

                return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'flood_cooldown']);
            }

            // 4. "Reply once per conversation" check if enabled
            $onceKey = "auto_reply_once:{$conversation->id}";
            if ($autoReply->reply_once && Cache::has($onceKey)) {
                Log::info("Auto reply suppressed for {$senderPhone} on conversation {$conversation->id} (reply_once active)");
                WhatsAppAutoReplyLog::create([
                    'user_id' => $session->user_id,
                    'session_id' => $session->id,
                    'conversation_id' => $conversation->id,
                    'incoming_message_id' => $incomingMessage?->id,
                    'sender_phone' => $senderPhone,
                    'sender_name' => $senderName,
                    'incoming_message' => $body,
                    'reply_message' => $autoReply->mode === 'ai' ? null : $autoReply->reply_message,
                    'status' => 'reply_once_skipped',
                    'status_reason' => 'تم الرد مسبقاً على هذه المحادثة (رد مرة واحدة)',
                ]);

                return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'reply_once_active']);
            }

            // Target address: use full JID if available
            $targetAddress = $data['from'];

            $delay = (int) ($autoReply->delay_seconds ?? 0);

            if ($autoReply->mode === 'ai') {
                if (!$incomingMessage || !$messageId) {
                    return response()->json(['success' => true, 'auto_replied' => false, 'reason' => 'ai_no_message_id']);
                }

                $log = WhatsAppAutoReplyLog::create([
                    'user_id' => $session->user_id,
                    'session_id' => $session->id,
                    'conversation_id' => $conversation->id,
                    'incoming_message_id' => $incomingMessage->id,
                    'sender_phone' => $senderPhone,
                    'sender_name' => $senderName,
                    'incoming_message' => $body,
                    'reply_message' => null,
                    'status' => 'ai_pending',
                    'status_reason' => 'تم استلام الرسالة وبانتظار معالجة الذكاء الاصطناعي',
                ]);

                $this->setTyping($session, $data['from'], true);
                GenerateAIReplyJob::dispatch($log->id);

                Log::info("AI auto reply queued for {$senderPhone} on session {$session->id}");

                return response()->json([
                    'success' => true,
                    'auto_replied' => true,
                    'mode' => 'ai',
                    'log_id' => $log->id,
                ]);
            }

            // Create queued outgoing static Auto Reply message
            $replyMessage = WhatsAppMessage::create([
                'user_id' => $session->user_id,
                'session_id' => $session->id,
                'conversation_id' => $conversation->id,
                'from' => $session->phone_number,
                'to' => $targetAddress,
                'message' => $autoReply->reply_message,
                'message_type' => 'text',
                'direction' => 'outgoing',
                'status' => WhatsAppMessage::STATUS_QUEUED,
                'queued_at' => now(),
                'timestamp' => now(),
            ]);

            // Create Auto Reply Log record
            WhatsAppAutoReplyLog::create([
                'user_id' => $session->user_id,
                'session_id' => $session->id,
                'conversation_id' => $conversation->id,
                'incoming_message_id' => $incomingMessage?->id,
                'sender_phone' => $senderPhone,
                'sender_name' => $senderName,
                'incoming_message' => $body,
                'reply_message' => $autoReply->reply_message,
                'status' => 'queued',
                'status_reason' => 'تمت جدولة الرد التلقائي بنجاح',
                'outgoing_message_id' => $replyMessage->id,
            ]);

            // Set anti-flood lock (30s) and reply-once lock (30 days)
            Cache::put($floodKey, true, 30);
            if ($autoReply->reply_once) {
                Cache::put($onceKey, true, 86400 * 30);
            }

            // Update auto reply stats
            $autoReply->increment('total_replies_sent');
            $autoReply->update(['last_reply_at' => now()]);

            // Dispatch job with user-configured delay
            if ($delay <= 0) {
                $delay = rand(1, 2);
            }

            SendWhatsAppMessageJob::dispatch($replyMessage->id)->delay(now()->addSeconds($delay));

            Log::info("Auto reply scheduled for {$senderPhone} on session {$session->id} with delay {$delay}s");

            return response()->json([
                'success' => true,
                'auto_replied' => true,
                'mode' => 'static',
                'message_id' => $replyMessage->id,
                'delay' => $delay,
            ]);
        } catch (\Exception $e) {
            Log::error("Error processing message received webhook: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Error processing webhook',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    private function setTyping(?WhatsAppSession $session, string $contactJid, bool $composing): void
    {
        if (!$session) {
            return;
        }

        try {
            $serviceUrl = rtrim(config('services.whatsapp.url', 'http://127.0.0.1:3002'), '/');
            $nodeUserId = $session->nodeUserId();
            $state = $composing ? 'composing' : 'paused';

            Http::timeout(10)
                ->withHeaders([
                    'Authorization' => 'Bearer ' . config('services.whatsapp.api_key'),
                ])
                ->post("{$serviceUrl}/api/whatsapp/send-presence", [
                    'userId' => $nodeUserId,
                    'to' => $contactJid,
                    'state' => $state,
                ]);
        } catch (\Throwable $e) {
            Log::warning("Webhook presence failed for {$contactJid}: " . $e->getMessage());
        }
    }
}
