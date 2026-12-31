<?php

namespace App\Modules\MetaTest\Controllers;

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
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;

/**
 * «البياع» seller bot dashboard API — settings, conversations, orders,
 * catalog mirror, knowledge base, coach log and event logs, all scoped to
 * the authenticated user.
 */
class MetaTestSellerBotController extends Controller
{
    /**
     * Which bot this request targets. «كل أكونت ليه بوت بياع لوحده» — one
     * user can run several stores, each bound to its own Meta phone number.
     * Explicit settings_id / phone_number_id params win (must belong to the
     * user); otherwise the account's primary bot (enabled first).
     */
    private function resolveSetting(Request $request, int $userId): ?SellerBotSetting
    {
        $query = SellerBotSetting::where('user_id', $userId);

        if ($id = $request->input('settings_id')) {
            return $query->whereKey($id)->first();
        }
        if ($phoneId = $request->input('phone_number_id')) {
            return $query->where('phone_number_id', $phoneId)->first();
        }
        return $query->orderByDesc('is_enabled')->orderByDesc('id')->first();
    }

    /**
     * The Meta phone a settings write should bind to: explicit param, the
     * resolved bot's phone, else the user's newest active number.
     */
    private function resolveTargetPhone(Request $request, int $userId): ?MetaTestPhoneNumber
    {
        $q = MetaTestPhoneNumber::where('user_id', $userId);
        if ($phoneId = $request->input('phone_number_id')) {
            return $q->whereKey($phoneId)->first();
        }
        if ($settings = $this->resolveSetting($request, $userId)) {
            return $settings->phone;
        }
        return (clone $q)->where('is_active', true)->orderByDesc('id')->first()
            ?? $q->orderByDesc('id')->first();
    }

    private function settings(int $userId): ?SellerBotSetting
    {
        return SellerBotSetting::where('user_id', $userId)
            ->orderByDesc('is_enabled')
            ->orderByDesc('id')
            ->first();
    }

    /**
     * Settings row + headline stats for the overview cards.
     */
    public function overview(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $settings = $this->resolveSetting($request, $userId);
        $phoneId = $settings?->phone_number_id;

        $convs = SellerBotConversation::where('user_id', $userId)->where('phone_number_id', $phoneId);
        $logs = SellerBotLog::where('user_id', $userId)->where('phone_number_id', $phoneId);
        $orders = SellerBotOrder::where('user_id', $userId)->where('phone_number_id', $phoneId);

        $stats = [
            'conversations' => (clone $convs)->count(),
            'paused_conversations' => (clone $convs)
                ->whereNotNull('ai_disabled_until')->where('ai_disabled_until', '>', now())->count(),
            'replies_today' => (clone $logs)
                ->where('event', 'ai_reply')->whereDate('created_at', today())->count(),
            'tokens_today' => (int) (clone $logs)
                ->whereDate('created_at', today())
                ->selectRaw('COALESCE(SUM(tokens_in),0)+COALESCE(SUM(tokens_out),0) as s')->value('s'),
            'orders' => (clone $orders)->count(),
            'orders_confirmed' => (clone $orders)->where('status', 'confirmed')->count(),
            'products' => $settings ? SellerBotProduct::where('seller_bot_setting_id', $settings->id)->count() : 0,
            'catalog_synced_at' => $settings
                ? SellerBotProduct::where('seller_bot_setting_id', $settings->id)->max('synced_at') : null,
            'knowledge' => SellerBotKnowledge::where('user_id', $userId)->where('phone_number_id', $phoneId)->count(),
            'confirmations_pending' => MetaTestOrderConfirmation::where('user_id', $userId)
                ->where('phone_number_id', $phoneId)->where('status', 'pending')->count(),
        ];

        // Registered Meta numbers this user can bind the bot to — the webhook
        // resolves incoming messages to meta_test_phone_numbers.id, and
        // dispatchSellerBot only fires when it equals settings.phone_number_id.
        $phoneNumbers = MetaTestPhoneNumber::where('user_id', $userId)
            ->orderByDesc('is_active')
            ->orderBy('phone_number')
            ->get(['id', 'phone_number', 'display_name', 'is_active', 'meta_phone_number_id'])
            ->map(fn ($p) => [
                'id' => $p->id,
                'phone_number' => $p->phone_number,
                'display_name' => $p->display_name,
                'is_active' => (bool) $p->is_active,
                'meta_phone_number_id' => $p->meta_phone_number_id,
            ]);

        // Every bot this account owns — the multi-store switcher feeds off it.
        $bots = SellerBotSetting::where('user_id', $userId)->with('phone')->get()
            ->map(fn ($s) => [
                'id' => $s->id,
                'phone_number_id' => $s->phone_number_id,
                'is_enabled' => (bool) $s->is_enabled,
                'bot_mode' => $s->bot_mode ?: 'store',
                'store_name' => $s->store_name,
                'store_slug' => $s->store_slug,
                'phone' => $s->phone ? [
                    'id' => $s->phone->id,
                    'phone_number' => $s->phone->phone_number,
                    'display_name' => $s->phone->display_name,
                    'is_active' => (bool) $s->phone->is_active,
                ] : null,
            ])->values();

        return response()->json([
            'success' => true,
            'data' => [
                'settings' => $settings ? $this->serializeSettings($settings) : null,
                'phone_numbers' => $phoneNumbers,
                'bots' => $bots,
                'stats' => $stats,
            ],
        ]);
    }

    /**
     * Update mutable bot settings (enable, model, pauses, guards, persona…).
     * Store connection fields are shown but only updated when sent non-empty.
     * Resolves the target bot like overview(); creates the settings row when
     * the account has a phone but no bot bound yet (first store onboarding).
     */
    public function updateSettings(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $settings = $this->resolveSetting($request, $userId);
        if (!$settings) {
            $phone = $this->resolveTargetPhone($request, $userId);
            if (!$phone) {
                return response()->json(['success' => false, 'message' => 'No Meta phone number on this account.'], 422);
            }
            $settings = new SellerBotSetting(['user_id' => $userId, 'phone_number_id' => $phone->id]);
        }

        $data = $request->validate([
            'is_enabled' => 'sometimes|boolean',
            'bot_mode' => 'sometimes|nullable|string|in:store,platform',
            'phone_number_id' => [
                'sometimes',
                'nullable',
                'integer',
                \Illuminate\Validation\Rule::exists('meta_test_phone_numbers', 'id')
                    ->where('user_id', $userId),
            ],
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
            'store_products_path' => 'sometimes|nullable|string|max:255',
            'store_order_path' => 'sometimes|nullable|string|max:255',
            'store_quote_path' => 'sometimes|nullable|string|max:255',
        ]);

        $settings->fill($data)->save();

        return response()->json([
            'success' => true,
            'data' => ['settings' => $this->serializeSettings($settings->fresh())],
        ]);
    }

    private function serializeSettings(SellerBotSetting $s): array
    {
        $phone = $s->phone_number_id
            ? MetaTestPhoneNumber::select('id', 'phone_number', 'display_name', 'is_active')->find($s->phone_number_id)
            : null;

        return [
            'id' => $s->id,
            'phone_number_id' => $s->phone_number_id,
            'phone' => $phone ? [
                'id' => $phone->id,
                'phone_number' => $phone->phone_number,
                'display_name' => $phone->display_name,
                'is_active' => (bool) $phone->is_active,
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
            'store_auth_mode' => $s->store_auth_mode,
            'store_products_path' => $s->store_products_path,
            'store_order_path' => $s->store_order_path,
            'store_quote_path' => $s->store_quote_path,
            'created_at' => $s->created_at,
            'updated_at' => $s->updated_at,
        ];
    }

    /**
     * Bot conversations with pause state + order count.
     */
    public function conversations(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $rows = SellerBotConversation::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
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

    /**
     * Find one of the caller's bot conversations — keeps {id} params honest
     * when the account runs several bots (contact jids repeat across phones).
     */
    private function findConversation(Request $request, int $id): ?SellerBotConversation
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        return SellerBotConversation::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->find($id);
    }

    private function convNotFound(): JsonResponse
    {
        return response()->json(['success' => false, 'message' => 'Conversation not found.'], 404);
    }

    public function pauseConversation(Request $request, int $id): JsonResponse
    {
        $conv = $this->findConversation($request, $id);
        if (!$conv) {
            return $this->convNotFound();
        }
        $memory = $conv->memory ?? [];
        $memory['paused_by'] = 'dashboard';
        $conv->update([
            'ai_disabled_until' => now()->addYear(),
            'memory' => $memory,
        ]);

        return response()->json(['success' => true]);
    }

    public function resumeConversation(Request $request, int $id): JsonResponse
    {
        $conv = $this->findConversation($request, $id);
        if (!$conv) {
            return $this->convNotFound();
        }
        $memory = $conv->memory ?? [];
        unset($memory['paused_by']);
        $conv->update([
            'ai_disabled_until' => null,
            'memory' => $memory,
        ]);

        return response()->json(['success' => true]);
    }

    /**
     * Recent incoming/outgoing message rows for one bot conversation's
     * contact (from the shared meta_test_messages inbox).
     */
    public function conversationMessages(Request $request, int $id): JsonResponse
    {
        $conv = $this->findConversation($request, $id);
        if (!$conv) {
            return $this->convNotFound();
        }
        $digits = preg_replace('/\D/', '', (string) ($conv->contact_phone ?? $conv->contact_jid));

        $messages = MetaTestMessage::where('user_id', $request->user()->id)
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

    /**
     * Orders the bot drafted/confirmed/cancelled.
     */
    public function orders(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $rows = SellerBotOrder::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->orderByDesc('id')
            ->paginate(30);

        $rows->getCollection()->transform(fn ($o) => [
            'id' => $o->id,
            'customer_name' => $o->customer_name,
            'customer_phone' => $o->customer_phone,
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
     * Local catalog mirror.
     */
    public function products(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $rows = $settings
            ? SellerBotProduct::where('seller_bot_setting_id', $settings->id)
                ->orderBy('name')->paginate(50)
            : [];

        return response()->json(['success' => true, 'data' => $rows]);
    }

    /**
     * Run the catalog sync artisan command for this user's settings row.
     */
    public function syncProducts(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        if (!$settings) {
            return response()->json(['success' => false, 'message' => 'No settings row.'], 404);
        }

        Artisan::call('seller-bot:sync-catalog', ['--settings' => $settings->id]);
        $out = trim(Artisan::output());

        return response()->json(['success' => true, 'output' => mb_substr($out, 0, 2000)]);
    }

    /**
     * Knowledge base CRUD (what the bot learned / was taught).
     */
    public function knowledge(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $rows = SellerBotKnowledge::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->orderByDesc('id')->paginate(50);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function storeKnowledge(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $data = $request->validate([
            'title' => 'required|string|max:255',
            'content' => 'required|string|max:5000',
            'kind' => 'sometimes|string|in:fact,faq,policy,tactic,product',
        ]);

        $row = SellerBotKnowledge::create($data + [
            'user_id' => $request->user()->id,
            'phone_number_id' => $settings?->phone_number_id,
            'is_enabled' => true,
            'source' => 'dashboard',
        ]);

        return response()->json(['success' => true, 'data' => $row], 201);
    }

    public function updateKnowledge(Request $request, int $id): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $row = SellerBotKnowledge::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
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
        $settings = $this->resolveSetting($request, $request->user()->id);
        $row = SellerBotKnowledge::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->find($id);
        if (!$row) {
            return response()->json(['success' => false, 'message' => 'Knowledge entry not found.'], 404);
        }
        $row->delete();

        return response()->json(['success' => true]);
    }

    /**
     * Bot event log (ai_reply, quote, buttons_sent, error…) with filters.
     */
    public function logs(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $q = SellerBotLog::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->orderByDesc('id');
        if ($request->filled('event')) {
            $q->where('event', $request->input('event'));
        }
        if ($request->filled('conversation_id')) {
            $q->where('conversation_id', $request->input('conversation_id'));
        }

        return response()->json(['success' => true, 'data' => $q->paginate(50)]);
    }

    /**
     * Coach chat history (messages the owner taught the bot on CRM side).
     */
    public function coach(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $rows = SellerBotCoachMessage::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->orderByDesc('id')->paginate(50);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    /**
     * API order-confirmation cards (suqlive tap tracking).
     */
    public function orderConfirmations(Request $request): JsonResponse
    {
        $settings = $this->resolveSetting($request, $request->user()->id);
        $rows = MetaTestOrderConfirmation::where('user_id', $request->user()->id)
            ->where('phone_number_id', $settings?->phone_number_id)
            ->orderByDesc('id')->paginate(30);

        $rows->getCollection()->transform(fn ($c) => [
            'id' => $c->id,
            'order_ref' => $c->order_ref,
            'customer_phone' => $c->customer_phone,
            'summary' => $c->summary,
            'status' => $c->status,
            'reply_text' => $c->reply_text,
            'responded_at' => $c->responded_at,
            'callback_url' => $c->callback_url,
            'callback_status' => $c->callback_status,
            'created_at' => $c->created_at,
        ]);

        return response()->json(['success' => true, 'data' => $rows]);
    }
}
