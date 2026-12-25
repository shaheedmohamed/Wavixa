<?php

namespace App\Http\Controllers;

use App\Models\ApiKey;
use App\Models\ApiLog;
use App\Models\WhatsAppSession;
use App\Services\AuditLogger;
use App\Services\SubscriptionService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class ApiKeysController extends Controller
{
    /**
     * List all API keys for the authenticated user
     */
    public function index(Request $request)
    {
        $query = ApiKey::where('user_id', Auth::id())
            ->with(['whatsappSession', 'metaPhoneNumber'])
            ->withCount('logs');

        // Search by name or prefix
        if ($request->filled('search')) {
            $search = $request->input('search');
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                  ->orWhere('prefix', 'like', "%{$search}%");
            });
        }

        // Filter by status
        if ($request->has('is_active') && $request->input('is_active') !== '') {
            $query->where('is_active', $request->input('is_active'));
        }

        $apiKeys = $query->orderBy('created_at', 'desc')
            ->paginate(min(100, max(1, (int) $request->input('per_page', 10))));

        return response()->json([
            'success' => true,
            'data' => $apiKeys,
        ]);
    }

    private function rejectsLegacyWhatsAppKeyOptions(Request $request): bool
    {
        if (Auth::user()?->is_admin) {
            return false;
        }

        if ($request->filled('whatsapp_session_id') || $request->boolean('allow_remote_pairing')) {
            return true;
        }

        $permissions = $request->input('permissions');
        if (!is_array($permissions)) {
            return false;
        }

        return count(array_intersect($permissions, [
            'send_messages',
            'read_message_status',
            'read_sessions',
            'read_balance',
            'use_webhooks',
        ])) > 0;
    }

    private function legacyWhatsAppKeyOptionsResponse()
    {
        return response()->json([
            'success' => false,
            'message' => 'Legacy WhatsApp key bindings and scopes are restricted to platform administrators.',
        ], 403);
    }

    private function rejectsDisallowedMetaPhoneBinding(Request $request): bool
    {
        if (!$request->filled('meta_phone_number_id')) {
            return false;
        }

        $user = Auth::user();
        if (!$user) {
            return true;
        }

        return !app(SubscriptionService::class)->isMetaPhoneNumberAllowed($user, (int) $request->input('meta_phone_number_id'));
    }

    private function disallowedMetaPhoneBindingResponse()
    {
        return response()->json([
            'success' => false,
            'message' => 'This Meta number exceeds the limit of your current plan. Please upgrade your subscription.',
            'upgrade_url' => '/subscription',
        ], 403);
    }

    /**
     * Create a new API key
     */
    public function store(Request $request)
    {
        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:255',
            'expires_at' => 'nullable|date|after:now',
            'permissions' => 'nullable|array',
            'permissions.*' => 'in:' . implode(',', array_keys(ApiKey::SCOPE_CATALOG)),
            'whatsapp_session_id' => [
                'nullable',
                'integer',
                Rule::exists('whatsapp_sessions', 'id')->where(function ($query) {
                    $query->where('user_id', Auth::id())->where('status', 'connected');
                }),
            ],
            'meta_phone_number_id' => [
                'nullable',
                'integer',
                Rule::exists('meta_test_phone_numbers', 'id')->where(function ($query) {
                    $query->where('user_id', Auth::id())->where('is_active', true);
                }),
            ],
            'allow_remote_pairing' => 'sometimes|boolean',
            'remote_pairing_limit' => 'sometimes|integer|min:1|max:100',
            'allow_meta_onboarding' => 'sometimes|boolean',
            'meta_onboarding_limit' => 'sometimes|integer|min:1|max:500',
            'webhook_url' => 'nullable|url:http,https|max:500',
            'webhook_events' => 'nullable|array',
            'webhook_events.*' => 'in:' . implode(',', ApiKey::WEBHOOK_EVENTS),
            'allowed_ips' => 'nullable|array|max:20',
            'allowed_ips.*' => 'string|max:45',
            'rate_limit' => 'nullable|integer|min:1|max:600',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        if ($this->rejectsLegacyWhatsAppKeyOptions($request)) {
            return $this->legacyWhatsAppKeyOptionsResponse();
        }

        if ($this->rejectsDisallowedMetaPhoneBinding($request)) {
            return $this->disallowedMetaPhoneBindingResponse();
        }

        if ($request->boolean('allow_remote_pairing') && !Auth::user()?->is_admin) {
            return response()->json([
                'success' => false,
                'message' => 'Legacy WhatsApp API pairing is restricted to platform administrators.',
            ], 403);
        }

        $key = ApiKey::generateKey();
        $prefix = ApiKey::generatePrefix($key);

        $webhookUrl = $request->input('webhook_url') ?: null;

        // Bindings are exclusive: Meta number wins if both are sent.
        $metaPhoneId = $request->input('meta_phone_number_id') ?: null;
        $sessionId = $metaPhoneId ? null : $request->input('whatsapp_session_id');

        $apiKey = ApiKey::create([
            'user_id' => Auth::id(),
            'whatsapp_session_id' => $sessionId,
            'meta_phone_number_id' => $metaPhoneId,
            'allow_remote_pairing' => $metaPhoneId ? false : $request->boolean('allow_remote_pairing', false),
            'remote_pairing_limit' => $request->input('remote_pairing_limit', 1),
            'allow_meta_onboarding' => $request->boolean('allow_meta_onboarding', false),
            'meta_onboarding_limit' => $request->input('meta_onboarding_limit', 3),
            'name' => $request->input('name'),
            'key' => $key,
            'prefix' => $prefix,
            'permissions' => $request->input('permissions'),
            'expires_at' => $request->input('expires_at'),
            'webhook_url' => $webhookUrl,
            'webhook_secret' => $webhookUrl ? 'whsec_' . \Illuminate\Support\Str::random(40) : null,
            'webhook_events' => $request->input('webhook_events'),
            'allowed_ips' => $request->input('allowed_ips'),
            'rate_limit' => $request->input('rate_limit'),
        ]);

        AuditLogger::log('api_key_created', 'api_key', $apiKey->id, 'API key created', ['name' => $apiKey->name, 'whatsapp_session_id' => $apiKey->whatsapp_session_id]);

        return response()->json([
            'success' => true,
            'message' => 'API key created successfully',
            'data' => [
                'id' => $apiKey->id,
                'name' => $apiKey->name,
                'prefix' => $apiKey->prefix,
                'key' => $key, // Show full key only once
                'is_active' => $apiKey->is_active,
                'requests_count' => $apiKey->requests_count,
                'last_used_at' => $apiKey->last_used_at,
                'expires_at' => $apiKey->expires_at,
                'created_at' => $apiKey->created_at,
                'whatsapp_session' => $apiKey->whatsappSession,
                'meta_phone_number' => $apiKey->metaPhoneNumber,
                'webhook_url' => $apiKey->webhook_url,
                'webhook_secret' => $apiKey->webhook_secret, // Show once, like the key
            ],
        ], 201);
    }

    /**
     * Regenerate an API key
     */
    public function regenerate($id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        $key = ApiKey::generateKey();
        $prefix = ApiKey::generatePrefix($key);

        $apiKey->update([
            'key' => $key,
            'prefix' => $prefix,
            'requests_count' => 0,
            'last_used_at' => null,
        ]);

        AuditLogger::log('api_key_regenerated', 'api_key', $apiKey->id, 'API key regenerated', ['name' => $apiKey->name]);

        return response()->json([
            'success' => true,
            'message' => 'API key regenerated successfully',
            'data' => [
                'id' => $apiKey->id,
                'name' => $apiKey->name,
                'prefix' => $apiKey->prefix,
                'key' => $key, // Show full key only once
                'is_active' => $apiKey->is_active,
                'requests_count' => $apiKey->requests_count,
                'last_used_at' => $apiKey->last_used_at,
                'expires_at' => $apiKey->expires_at,
                'created_at' => $apiKey->created_at,
                'whatsapp_session' => $apiKey->whatsappSession,
            ],
        ]);
    }

    /**
     * Update API key
     */
    public function update(Request $request, $id)
    {
        $validator = Validator::make($request->all(), [
            'name' => 'sometimes|string|max:255',
            'is_active' => 'sometimes|boolean',
            'expires_at' => 'nullable|date|after:now',
            'permissions' => 'nullable|array',
            'permissions.*' => 'in:' . implode(',', array_keys(ApiKey::SCOPE_CATALOG)),
            'whatsapp_session_id' => [
                'nullable',
                'integer',
                Rule::exists('whatsapp_sessions', 'id')->where(function ($query) {
                    $query->where('user_id', Auth::id())->where('status', 'connected');
                }),
            ],
            'meta_phone_number_id' => [
                'nullable',
                'integer',
                Rule::exists('meta_test_phone_numbers', 'id')->where(function ($query) {
                    $query->where('user_id', Auth::id())->where('is_active', true);
                }),
            ],
            'allow_remote_pairing' => 'sometimes|boolean',
            'remote_pairing_limit' => 'sometimes|integer|min:1|max:100',
            'allow_meta_onboarding' => 'sometimes|boolean',
            'meta_onboarding_limit' => 'sometimes|integer|min:1|max:500',
            'webhook_url' => 'nullable|url:http,https|max:500',
            'webhook_events' => 'nullable|array',
            'webhook_events.*' => 'in:' . implode(',', ApiKey::WEBHOOK_EVENTS),
            'allowed_ips' => 'nullable|array|max:20',
            'allowed_ips.*' => 'string|max:45',
            'rate_limit' => 'nullable|integer|min:1|max:600',
            'rotate_webhook_secret' => 'sometimes|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        if ($this->rejectsLegacyWhatsAppKeyOptions($request)) {
            return $this->legacyWhatsAppKeyOptionsResponse();
        }

        if ($this->rejectsDisallowedMetaPhoneBinding($request)) {
            return $this->disallowedMetaPhoneBindingResponse();
        }

        if ($request->has('allow_remote_pairing') && $request->boolean('allow_remote_pairing') && !Auth::user()?->is_admin) {
            return response()->json([
                'success' => false,
                'message' => 'Legacy WhatsApp API pairing is restricted to platform administrators.',
            ], 403);
        }

        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        $updateData = [];
        if ($request->has('name')) {
            $updateData['name'] = $request->input('name');
        }
        if ($request->has('is_active')) {
            $updateData['is_active'] = $request->input('is_active');
        }
        if ($request->has('expires_at')) {
            $updateData['expires_at'] = $request->input('expires_at');
        }
        // array_key_exists (not has()) so an explicit null can CLEAR a binding —
        // the client always sends both fields on edit.
        $allInput = $request->all();
        if (array_key_exists('whatsapp_session_id', $allInput)) {
            $updateData['whatsapp_session_id'] = $request->input('whatsapp_session_id') ?: null;
        }
        if (array_key_exists('meta_phone_number_id', $allInput)) {
            $updateData['meta_phone_number_id'] = $request->input('meta_phone_number_id') ?: null;
        }
        // Bindings are exclusive — a key binds to an engine device XOR a
        // Meta number (or neither), never both.
        if (!empty($updateData['meta_phone_number_id'])) {
            $updateData['whatsapp_session_id'] = null;
            $updateData['allow_remote_pairing'] = false;
        } elseif (!empty($updateData['whatsapp_session_id'])) {
            $updateData['meta_phone_number_id'] = null;
        }
        if ($request->has('allow_remote_pairing')) {
            $updateData['allow_remote_pairing'] = $request->boolean('allow_remote_pairing');
        }
        if ($request->has('remote_pairing_limit')) {
            $updateData['remote_pairing_limit'] = $request->input('remote_pairing_limit');
        }
        if ($request->has('allow_meta_onboarding')) {
            $updateData['allow_meta_onboarding'] = $request->boolean('allow_meta_onboarding');
        }
        if ($request->has('meta_onboarding_limit')) {
            $updateData['meta_onboarding_limit'] = $request->input('meta_onboarding_limit');
        }
        if ($request->has('permissions')) {
            $updateData['permissions'] = $request->input('permissions');
        }
        if ($request->has('webhook_url')) {
            $updateData['webhook_url'] = $request->input('webhook_url') ?: null;
        }
        if ($request->has('webhook_events')) {
            $updateData['webhook_events'] = $request->input('webhook_events');
        }
        if ($request->has('allowed_ips')) {
            $updateData['allowed_ips'] = $request->input('allowed_ips');
        }
        if ($request->has('rate_limit')) {
            $updateData['rate_limit'] = $request->input('rate_limit');
        }
        if ($request->boolean('rotate_webhook_secret')
            || (isset($updateData['webhook_url']) && $updateData['webhook_url'] && !$apiKey->webhook_secret)) {
            $updateData['webhook_secret'] = 'whsec_' . \Illuminate\Support\Str::random(40);
        }

        $apiKey->update($updateData);

        AuditLogger::log('api_key_updated', 'api_key', $apiKey->id, 'API key updated', $updateData);

        $data = $apiKey->load(['whatsappSession', 'metaPhoneNumber'])->toArray();
        if (isset($updateData['webhook_secret'])) {
            $data['webhook_secret'] = $updateData['webhook_secret']; // Shown once
        }

        return response()->json([
            'success' => true,
            'message' => 'API key updated successfully',
            'data' => $data,
        ]);
    }

    /**
     * Delete an API key
     */
    public function destroy($id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        // A partner key that already onboarded client numbers can NOT be
        // deleted — the clients' numbers are tagged with it. Deactivate
        // instead so the audit trail + onboarded rows stay intact.
        $hasClients = \App\Modules\MetaTest\Models\MetaOnboardingSession::where('api_key_id', $apiKey->id)
                ->where('status', \App\Modules\MetaTest\Models\MetaOnboardingSession::STATUS_COMPLETED)
                ->exists()
            || \App\Modules\MetaTest\Models\MetaTestPhoneNumber::where('api_key_id', $apiKey->id)->exists();

        if ($hasClients) {
            return response()->json([
                'success' => false,
                'message' => 'هذا المفتاح عليه عملاء مسجلين — لا يمكن مسحه. عطّله بدلاً من ذلك.',
            ], 422);
        }

        $apiKey->delete();

        AuditLogger::log('api_key_deleted', 'api_key', $apiKey->id, 'API key deleted', ['name' => $apiKey->name]);

        return response()->json([
            'success' => true,
            'message' => 'API key deleted successfully',
        ]);
    }

    /**
     * Get API key logs
     */
    public function logs(Request $request, $id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        $logs = ApiLog::where('api_key_id', $apiKey->id)
            ->orderBy('created_at', 'desc')
            ->paginate(20);

        return response()->json([
            'success' => true,
            'data' => $logs,
        ]);
    }

    /**
     * Test an API key
     */
    public function test($id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        if (!$apiKey->isUsable()) {
            return response()->json([
                'success' => false,
                'message' => 'API key is inactive or expired',
            ], 400);
        }

        // Update usage stats
        $apiKey->markUsed();

        // Log the test request
        ApiLog::create([
            'api_key_id' => $apiKey->id,
            'user_id' => $apiKey->user_id,
            'method' => 'GET',
            'endpoint' => 'api/api-keys/{id}/test',
            'ip_address' => request()->ip(),
            'user_agent' => request()->userAgent(),
            'status_code' => 200,
            'response_message' => 'Test successful',
            'request_data' => null,
            'created_at' => now(),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'API key is valid',
            'data' => [
                'user' => [
                    'id' => $apiKey->user->id,
                    'name' => $apiKey->user->name,
                    'email' => $apiKey->user->email,
                ],
                'key_name' => $apiKey->name,
                'requests_count' => $apiKey->requests_count,
                'last_used_at' => $apiKey->last_used_at,
                'whatsapp_session' => $apiKey->whatsappSession,
            ],
            'status_code' => 200,
        ]);
    }

    /**
     * Scope + webhook-event catalogues so the dashboard can render the
     * permission picker without hardcoding values.
     */
    public function scopes()
    {
        $scopes = ApiKey::SCOPE_CATALOG;

        if (!Auth::user()?->is_admin) {
            foreach (['send_messages', 'read_message_status', 'read_sessions', 'read_balance', 'use_webhooks'] as $legacyScope) {
                unset($scopes[$legacyScope]);
            }
        }

        return response()->json([
            'success' => true,
            'data' => [
                'scopes' => $scopes,
                'webhook_events' => ApiKey::WEBHOOK_EVENTS,
            ],
        ]);
    }

    /**
     * Per-key usage analytics from api_logs.
     */
    public function usage(Request $request, $id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        $days = min(max((int) $request->input('days', 30), 1), 90);
        $since = now()->subDays($days)->startOfDay();

        $base = ApiLog::where('api_key_id', $apiKey->id)->where('created_at', '>=', $since);

        $perDay = (clone $base)
            ->selectRaw('DATE(created_at) as day, COUNT(*) as total, SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) as errors')
            ->groupBy('day')
            ->orderBy('day')
            ->get();

        $byEndpoint = (clone $base)
            ->selectRaw('endpoint, COUNT(*) as total, AVG(duration_ms) as avg_ms')
            ->groupBy('endpoint')
            ->orderByDesc('total')
            ->limit(15)
            ->get();

        $byStatus = (clone $base)
            ->selectRaw('status_code, COUNT(*) as total')
            ->groupBy('status_code')
            ->orderByDesc('total')
            ->get();

        return response()->json([
            'success' => true,
            'data' => [
                'days' => $days,
                'total_requests' => (clone $base)->count(),
                'total_errors' => (clone $base)->where('status_code', '>=', 400)->count(),
                'avg_duration_ms' => round((float) (clone $base)->avg('duration_ms'), 1),
                'per_day' => $perDay,
                'by_endpoint' => $byEndpoint,
                'by_status' => $byStatus,
                'rate_limit' => $apiKey->rate_limit ?? 60,
            ],
        ]);
    }

    /**
     * Recent outbound webhook deliveries for this key.
     */
    public function webhookDeliveries($id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        $deliveries = $apiKey->webhookDeliveries()
            ->orderBy('created_at', 'desc')
            ->paginate(20);

        return response()->json([
            'success' => true,
            'data' => $deliveries,
        ]);
    }

    /**
     * Queue a signed `webhook.test` delivery so the user can verify their
     * receiver + signature check end-to-end.
     */
    public function testWebhook($id)
    {
        $apiKey = ApiKey::where('id', $id)
            ->where('user_id', Auth::id())
            ->firstOrFail();

        if (!$apiKey->webhook_url) {
            return response()->json([
                'success' => false,
                'message' => 'No webhook URL configured on this key',
            ], 422);
        }

        $delivery = $apiKey->webhookDeliveries()->create([
            'event' => 'webhook.test',
            'payload' => [
                'id' => 'evt_' . \Illuminate\Support\Str::random(16),
                'event' => 'webhook.test',
                'created_at' => now()->toIso8601String(),
                'data' => [
                    'key_id' => $apiKey->id,
                    'key_name' => $apiKey->name,
                    'message' => 'This is a test webhook from Wavixa.',
                ],
            ],
            'status' => \App\Models\ApiKeyWebhookDelivery::STATUS_PENDING,
        ]);

        \App\Jobs\DeliverApiKeyWebhookJob::dispatch($delivery->id);

        return response()->json([
            'success' => true,
            'message' => 'Test webhook queued',
            'data' => ['delivery_id' => $delivery->id],
        ]);
    }
}
