<?php

namespace App\Http\Controllers\PublicApi;

use App\Http\Controllers\Controller;
use App\Modules\MetaTest\Models\MetaTestMessage;
use App\Modules\MetaTest\Models\MetaTestOrderConfirmation;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Models\SellerBotCoachMessage;
use App\Modules\MetaTest\Models\SellerBotConversation;
use App\Modules\MetaTest\Models\SellerBotKnowledge;
use App\Modules\MetaTest\Models\SellerBotLog;
use App\Modules\MetaTest\Models\SellerBotOrder;
use App\Modules\MetaTest\Models\SellerBotProduct;
use App\Modules\MetaTest\Models\SellerBotSetting;
use App\Modules\MetaTest\Services\SellerBot\SellerBotService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Validation\Rule;

/**
 * «البياع» seller bot — public (X-API-Key) read/write surface so store
 * platforms (SuqLive vendor dashboards) can embed the bot's pages.
 *
 * Isolation model — «كل أكونت ليه بوت بياع لوحده»:
 *   Every bot is a seller_bot_settings row bound to ONE Meta phone number.
 *   The API key's meta_phone_number_id selects that phone, so each store's
 *   key sees ONLY its own bot (conversations, orders, catalog, knowledge,
 *   logs). A bound key never falls back to another bot — when its phone has
 *   no settings row yet the bot is simply "not configured" (settings GET
 *   returns null + PUT creates it), never a sibling store's data.
 */
class PublicSellerBotController extends Controller
{
    public function __construct(private SellerBotService $bot)
    {
    }

    private function user(Request $request)
    {
        return $request->attributes->get('api_key_user');
    }

    private function apiKey(Request $request)
    {
        return $request->attributes->get('api_key');
    }

    /**
     * Resolve [MetaTestPhoneNumber|null, SellerBotSetting|null] for the key.
     * Priority: ?settings_id → ?phone_number_id (local id or Meta's) →
     * key-bound phone → the account's primary bot (unbound keys only).
     */
    private function resolveBot(Request $request): array
    {
        $userId = $this->user($request)->id;
        $apiKey = $this->apiKey($request);

        if ($settingsId = $request->input('settings_id')) {
            $settings = SellerBotSetting::where('user_id', $userId)->find($settingsId);
            return [$settings?->phone, $settings];
        }

        $phone = null;
        if ($ref = $request->input('phone_number_id')) {
            $phone = MetaTestPhoneNumber::where('user_id', $userId)->where('id', $ref)->first()
                ?? MetaTestPhoneNumber::where('user_id', $userId)->where('meta_phone_number_id', $ref)->first();
        } elseif ($apiKey?->meta_phone_number_id) {
            $phone = MetaTestPhoneNumber::where('user_id', $userId)->find($apiKey->meta_phone_number_id);
        }

        if ($phone) {
            $settings = SellerBotSetting::where('user_id', $userId)
                ->where('phone_number_id', $phone->id)
                ->first();
            return [$phone, $settings];
        }

        // Unbound key: serve the account's primary bot (enabled first). When
        // the key IS bound we already returned above — a bound key must never
        // slide sideways into another store's bot.
        $settings = SellerBotSetting::where('user_id', $userId)
            ->orderByDesc('is_enabled')
            ->orderByDesc('id')
            ->first();

        return [$settings?->phone, $settings];
    }

    private function notConfigured(): JsonResponse
    {
        return response()->json([
            'success' => false,
            'message' => 'No seller bot is bound to this API key/phone number yet.',
        ], 404);
    }

    private function serializeSettings(SellerBotSetting $s): array
    {
        return [
            'id' => $s->id,
            'phone_number_id' => $s->phone_number_id,
            'phone' => $s->phone ? [
                'id' => $s->phone->id,
                'phone_number' => $s->phone->phone_number,
                'display_name' => $s->phone->display_name,
                'meta_phone_number_id' => $s->phone->meta_phone_number_id,
                'is_active' => (bool) $s->phone->is_active,
            ] : null,
            'is_enabled' => (bool) $s->is_enabled,
            'bot_mode' => $s->bot_mode ?: 'store',
            'ai_model' => $s->ai_model,
            'persona' => $s->persona,
            'human_pause_minutes' => $s->human_pause_minutes,
            'context_limit' => $s->context_limit,
            'upsell_enabled' => (bool) $s->upsell_enabled,
            'guard_exempt_phones' => $s->guard_exempt_phones ?? [],
            'owner_notify_phone' => $s->owner_notify_phone,
            'required_fields' => $s->required_fields ?? [],
            'store_base_url' => $s->store_base_url,
            'store_api_key' => $s->store_api_key,
            'store_slug' => $s->store_slug,
            'store_name' => $s->store_name,
            'store_products_path' => $s->store_products_path,
            'store_order_path' => $s->store_order_path,
            'store_quote_path' => $s->store_quote_path,
            'updated_at' => $s->updated_at,
        ];
    }

    private function serializePhone(MetaTestPhoneNumber $p): array
    {
        return [
            'id' => $p->id,
            'phone_number' => $p->phone_number,
            'display_name' => $p->display_name,
            'meta_phone_number_id' => $p->meta_phone_number_id,
            'is_active' => (bool) $p->is_active,
        ];
    }

    // ------------------------------------------------------------------
    // Overview / Settings
    // ------------------------------------------------------------------

    /**
     * Headline cards for the bot page: stats scoped to this key's bot plus
     * the settings row and the numbers it could be bound to.
     */
    public function overview(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        $userId = $this->user($request)->id;
        $phoneId = $settings?->phone_number_id;

        $convs = SellerBotConversation::where('user_id', $userId)->where('phone_number_id', $phoneId);
        $orders = SellerBotOrder::where('user_id', $userId)->where('phone_number_id', $phoneId);
        $logs = SellerBotLog::where('user_id', $userId)->where('phone_number_id', $phoneId);

        $stats = [
            'conversations' => (clone $convs)->count(),
            'paused_conversations' => (clone $convs)
                ->whereNotNull('ai_disabled_until')->where('ai_disabled_until', '>', now())->count(),
            'active_conversations' => (clone $convs)
                ->whereIn('state', [SellerBotConversation::STATE_COLLECTING, SellerBotConversation::STATE_AWAITING_CONFIRMATION])
                ->count(),
            'orders' => (clone $orders)->count(),
            'orders_confirmed' => (clone $orders)->where('status', SellerBotOrder::STATUS_CONFIRMED)->count(),
            'orders_today' => (clone $orders)->whereDate('created_at', today())->count(),
            'replies_today' => (clone $logs)->where('event', 'ai_reply')->whereDate('created_at', today())->count(),
            'products' => $settings ? SellerBotProduct::where('seller_bot_setting_id', $settings->id)->count() : 0,
            'catalog_synced_at' => $settings
                ? SellerBotProduct::where('seller_bot_setting_id', $settings->id)->max('synced_at') : null,
            'knowledge' => SellerBotKnowledge::where('user_id', $userId)->where('phone_number_id', $phoneId)->count(),
            'confirmations_pending' => MetaTestOrderConfirmation::where('user_id', $userId)
                ->where('api_key_id', $this->apiKey($request)?->id)->where('status', 'pending')->count(),
        ];

        return response()->json([
            'success' => true,
            'data' => [
                'settings' => $settings ? $this->serializeSettings($settings->load('phone')) : null,
                'bound_phone' => $phone ? $this->serializePhone($phone) : null,
                'key_phone_number_id' => $this->apiKey($request)?->meta_phone_number_id,
                'bots' => SellerBotSetting::where('user_id', $userId)->with('phone')->get()
                    ->map(fn ($s) => [
                        'id' => $s->id,
                        'phone_number_id' => $s->phone_number_id,
                        'is_enabled' => (bool) $s->is_enabled,
                        'bot_mode' => $s->bot_mode ?: 'store',
                        'store_name' => $s->store_name,
                        'store_slug' => $s->store_slug,
                        'phone' => $s->phone ? $this->serializePhone($s->phone) : null,
                    ])->values(),
                'stats' => $stats,
            ],
        ]);
    }

    /**
     * Current bot config for this key. settings is null while the bound
     * phone has no bot yet — PUT creates it.
     */
    public function showSettings(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);

        return response()->json([
            'success' => true,
            'data' => [
                'settings' => $settings ? $this->serializeSettings($settings->load('phone')) : null,
                'bound_phone' => $phone ? $this->serializePhone($phone) : null,
            ],
        ]);
    }

    /**
     * Update (or first-create) the bot bound to this key's phone.
     * `is_enabled` toggles the live bot on WhatsApp.
     */
    public function updateSettings(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        $user = $this->user($request);

        if (!$settings) {
            if (!$phone) {
                return response()->json([
                    'success' => false,
                    'message' => 'No WhatsApp number resolves from this API key — bind meta_phone_number_id to it or pass phone_number_id.',
                ], 422);
            }
            $settings = new SellerBotSetting([
                'user_id' => $user->id,
                'phone_number_id' => $phone->id,
                'store_name' => $phone->display_name,
            ]);
        }

        $data = $request->validate([
            'is_enabled' => 'sometimes|boolean',
            'bot_mode' => 'sometimes|nullable|string|in:store,platform',
            'ai_model' => 'sometimes|nullable|string|max:120',
            'persona' => 'sometimes|nullable|string|max:2000',
            'human_pause_minutes' => 'sometimes|integer|min:1|max:1440',
            'context_limit' => 'sometimes|integer|min:4|max:100',
            'upsell_enabled' => 'sometimes|boolean',
            'guard_exempt_phones' => 'sometimes|nullable|array',
            'guard_exempt_phones.*' => 'string|max:32',
            'owner_notify_phone' => 'sometimes|nullable|string|max:32',
            'required_fields' => 'sometimes|nullable|array',
            'required_fields.*' => 'string|max:40',
            'store_base_url' => 'sometimes|nullable|url|max:255',
            'store_api_key' => 'sometimes|nullable|string|max:255',
            'store_slug' => 'sometimes|nullable|string|max:120',
            'store_name' => 'sometimes|nullable|string|max:190',
            'store_auth_mode' => 'sometimes|nullable|string|in:bearer,none',
            'store_products_path' => 'sometimes|nullable|string|max:255',
            'store_order_path' => 'sometimes|nullable|string|max:255',
            'store_quote_path' => 'sometimes|nullable|string|max:255',
            'phone_number_id' => [
                'sometimes',
                'nullable',
                'integer',
                Rule::exists('meta_test_phone_numbers', 'id')->where('user_id', $user->id),
            ],
        ]);

        $settings->fill($data)->save();

        return response()->json([
            'success' => true,
            'data' => ['settings' => $this->serializeSettings($settings->fresh(['phone']))],
        ]);
    }

    // ------------------------------------------------------------------
    // Conversations
    // ------------------------------------------------------------------

    public function conversations(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $rows = SellerBotConversation::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->withCount('orders')
            ->orderByDesc('last_message_at')
            ->paginate(30);

        $rows->getCollection()->transform(fn ($c) => [
            'id' => $c->id,
            'contact_name' => $c->contact_name,
            'contact_phone' => $c->contact_phone,
            'contact_jid' => $c->contact_jid,
            'state' => $c->state,
            'paused' => $c->ai_disabled_until && $c->ai_disabled_until->isFuture(),
            'paused_by' => $c->memory['paused_by'] ?? null,
            'ai_disabled_until' => $c->ai_disabled_until,
            'orders_count' => $c->orders_count,
            'last_message_at' => $c->last_message_at,
            'created_at' => $c->created_at,
        ]);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    private function findConversation(Request $request, SellerBotSetting $settings, int $id): ?SellerBotConversation
    {
        return SellerBotConversation::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->find($id);
    }

    private function convNotFound(): JsonResponse
    {
        return response()->json(['success' => false, 'message' => 'Conversation not found.'], 404);
    }

    public function conversationMessages(Request $request, int $id): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }
        $conv = $this->findConversation($request, $settings, $id);
        if (!$conv) {
            return $this->convNotFound();
        }
        $digits = preg_replace('/\D/', '', (string) ($conv->contact_phone ?? $conv->contact_jid));

        $messages = MetaTestMessage::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $conv->phone_number_id)
            ->where(function ($q) use ($digits) {
                $q->where('from_phone', 'like', "%{$digits}")
                    ->orWhere('to_phone', 'like', "%{$digits}");
            })
            ->orderByDesc('id')
            ->limit(80)
            ->get()
            ->reverse()
            ->values()
            ->map(fn ($m) => [
                'id' => $m->id,
                'direction' => $m->direction,
                'type' => $m->message_type,
                'body' => $m->body,
                'status' => $m->status,
                'created_at' => $m->created_at,
            ]);

        return response()->json(['success' => true, 'data' => $messages]);
    }

    public function pauseConversation(Request $request, int $id): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }
        $conv = $this->findConversation($request, $settings, $id);
        if (!$conv) {
            return $this->convNotFound();
        }
        $memory = $conv->memory ?? [];
        $memory['paused_by'] = 'api';
        $conv->update([
            'ai_disabled_until' => now()->addYear(),
            'memory' => $memory,
        ]);

        return response()->json(['success' => true, 'data' => ['paused' => true]]);
    }

    public function resumeConversation(Request $request, int $id): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }
        $conv = $this->findConversation($request, $settings, $id);
        if (!$conv) {
            return $this->convNotFound();
        }
        $memory = $conv->memory ?? [];
        unset($memory['paused_by']);
        $conv->update([
            'ai_disabled_until' => null,
            'memory' => $memory,
        ]);

        return response()->json(['success' => true, 'data' => ['paused' => false]]);
    }

    // ------------------------------------------------------------------
    // Orders / Confirmations
    // ------------------------------------------------------------------

    public function orders(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $q = SellerBotOrder::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->orderByDesc('id');
        if ($request->filled('status')) {
            $q->where('status', $request->input('status'));
        }

        $rows = $q->paginate(30);
        $rows->getCollection()->transform(fn ($o) => [
            'id' => $o->id,
            'customer_name' => $o->customer_name,
            'customer_phone' => $o->customer_phone,
            'address' => $o->address,
            'notes' => $o->notes,
            'items' => $o->items,
            'total' => $o->total,
            'currency' => $o->currency,
            'status' => $o->status,
            'store_order_id' => $o->store_order_id,
            'cancel_reason' => $o->cancel_reason,
            'confirmed_at' => $o->confirmed_at,
            'created_at' => $o->created_at,
        ]);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    /**
     * API order-confirmation cards sent through THIS key (apiord_* taps).
     * Scoped by api_key_id, not just the phone — another key on the same
     * number never sees this integration's cards.
     */
    public function orderConfirmations(Request $request): JsonResponse
    {
        $userId = $this->user($request)->id;

        $q = MetaTestOrderConfirmation::where('user_id', $userId)
            ->where('api_key_id', $this->apiKey($request)?->id)
            ->orderByDesc('id');
        if ($request->filled('status')) {
            $q->where('status', $request->input('status'));
        }
        if ($phone = $this->resolveBot($request)[0]) {
            $q->where('phone_number_id', $phone->id);
        }

        $rows = $q->paginate(30);
        $rows->getCollection()->transform(fn ($c) => [
            'id' => $c->id,
            'order_ref' => $c->order_ref,
            'customer_phone' => $c->customer_phone,
            'summary' => $c->summary,
            'status' => $c->status,
            'reply_text' => $c->reply_text,
            'responded_at' => $c->responded_at,
            'callback_status' => $c->callback_status,
            'created_at' => $c->created_at,
        ]);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    // ------------------------------------------------------------------
    // Catalog mirror
    // ------------------------------------------------------------------

    public function products(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $q = SellerBotProduct::where('seller_bot_setting_id', $settings->id)->orderBy('name');
        if ($request->filled('q')) {
            $q->where('name', 'like', '%' . $request->input('q') . '%');
        }

        return response()->json(['success' => true, 'data' => $q->paginate(50)]);
    }

    /**
     * Force-pull the store catalog into the local mirror (same artisan the
     * dashboard runs; otherwise it syncs itself on the scheduler).
     */
    public function syncProducts(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        Artisan::call('seller-bot:sync-catalog', ['--settings' => $settings->id]);
        $out = trim(Artisan::output());

        return response()->json(['success' => true, 'output' => mb_substr($out, 0, 2000)]);
    }

    // ------------------------------------------------------------------
    // Knowledge base (what the bot knows — teach it per store)
    // ------------------------------------------------------------------

    public function knowledge(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $rows = SellerBotKnowledge::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->orderByDesc('id')
            ->paginate(50);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function storeKnowledge(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $data = $request->validate([
            'title' => 'required|string|max:255',
            'content' => 'required|string|max:5000',
            'kind' => 'sometimes|string|in:fact,faq,policy,tactic,product',
        ]);

        $row = SellerBotKnowledge::create($data + [
            'user_id' => $this->user($request)->id,
            'phone_number_id' => $settings->phone_number_id,
            'is_enabled' => true,
            'source' => 'api',
        ]);

        return response()->json(['success' => true, 'data' => $row], 201);
    }

    public function updateKnowledge(Request $request, int $id): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $row = SellerBotKnowledge::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->find($id);
        if (!$row) {
            return response()->json(['success' => false, 'message' => 'Knowledge entry not found.'], 404);
        }
        $row->update($request->validate([
            'title' => 'sometimes|string|max:255',
            'content' => 'sometimes|string|max:5000',
            'kind' => 'sometimes|string|in:fact,faq,policy,tactic,product',
            'is_enabled' => 'sometimes|boolean',
        ]));

        return response()->json(['success' => true, 'data' => $row]);
    }

    public function destroyKnowledge(Request $request, int $id): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $row = SellerBotKnowledge::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->find($id);
        if (!$row) {
            return response()->json(['success' => false, 'message' => 'Knowledge entry not found.'], 404);
        }
        $row->delete();

        return response()->json(['success' => true]);
    }

    // ------------------------------------------------------------------
    // Coach — chat with the bot to teach it (writes into its knowledge)
    // ------------------------------------------------------------------

    public function coach(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $rows = SellerBotCoachMessage::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->orderByDesc('id')
            ->paginate(50);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    /**
     * Send the bot a teaching message as the store owner — its reply can
     * carry learned facts that land in the knowledge base automatically.
     */
    public function coachSend(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $data = $request->validate(['message' => 'required|string|max:4000']);
        $result = $this->bot->coach($this->user($request), $data['message'], $settings);

        return response()->json(['success' => true, 'data' => $result]);
    }

    // ------------------------------------------------------------------
    // Event log
    // ------------------------------------------------------------------

    public function logs(Request $request): JsonResponse
    {
        [$phone, $settings] = $this->resolveBot($request);
        if (!$settings) {
            return $this->notConfigured();
        }

        $q = SellerBotLog::where('user_id', $this->user($request)->id)
            ->where('phone_number_id', $settings->phone_number_id)
            ->orderByDesc('id');
        if ($request->filled('event')) {
            $q->where('event', $request->input('event'));
        }
        if ($request->filled('conversation_id')) {
            $q->where('conversation_id', $request->input('conversation_id'));
        }

        return response()->json(['success' => true, 'data' => $q->paginate(50)]);
    }
}
