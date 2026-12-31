<?php

namespace App\Http\Controllers\PublicApi;

use App\Http\Controllers\Controller;
use App\Models\ApiKey;
use App\Modules\MetaTest\Models\MetaOnboardingSession;
use App\Modules\MetaTest\Models\MetaSignupAttempt;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Services\MetaSignupAttemptTracker;
use App\Modules\MetaTest\Services\MetaTestConnectionManager;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Partner onboarding for official Meta WhatsApp — the Cloud-API mirror of
 * engine remote pairing. A partner key mints hosted Embedded-Signup links;
 * the partner's customer completes Meta's own signup on our hosted page and
 * the resulting WABA/phone lands under the partner's account, tagged with
 * the key that onboarded it.
 *
 * Keyed endpoints (VerifyApiKey + meta.onboard scope):
 *   POST   /api/public/meta/onboarding-sessions
 *   GET    /api/public/meta/onboarding-sessions
 *   GET    /api/public/meta/onboarding-sessions/{id}
 *   DELETE /api/public/meta/onboarding-sessions/{id}
 *
 * Public token endpoints (the token IS the credential — uuid, throttled):
 *   GET    /api/public/meta-onboard/{token}
 *   POST   /api/public/meta-onboard/{token}/complete
 */
class PublicMetaOnboardingController extends Controller
{
    private function apiKey(Request $request): ?ApiKey
    {
        return $request->attributes->get('api_key');
    }

    // ------------------------------------------------------------------
    // Keyed endpoints
    // ------------------------------------------------------------------

    /**
     * Create an onboarding session. Returns the hosted signup URL the
     * partner hands (or embeds) to their customer.
     */
    public function createSession(Request $request): JsonResponse
    {
        $apiKey = $this->apiKey($request);

        if (!$apiKey?->allow_meta_onboarding) {
            return response()->json([
                'success' => false,
                'message' => 'Meta partner onboarding is not enabled for this API key.',
            ], 403);
        }

        $request->validate([
            'label' => 'nullable|string|max:120',
            'expires_in_hours' => 'nullable|integer|min:1|max:720',
        ]);

        $active = MetaOnboardingSession::where('api_key_id', $apiKey->id)
            ->whereIn('status', [MetaOnboardingSession::STATUS_PENDING, MetaOnboardingSession::STATUS_COMPLETED])
            ->count();

        if ($active >= ($apiKey->meta_onboarding_limit ?: 3)) {
            return response()->json([
                'success' => false,
                'message' => 'Meta onboarding limit reached for this API key.',
                'limit' => $apiKey->meta_onboarding_limit,
                'active' => $active,
            ], 429);
        }

        $session = MetaOnboardingSession::create([
            'user_id' => $apiKey->user_id,
            'api_key_id' => $apiKey->id,
            'token' => (string) Str::uuid(),
            'status' => MetaOnboardingSession::STATUS_PENDING,
            'label' => $request->input('label'),
            'expires_at' => now()->addHours((int) $request->input('expires_in_hours', 72)),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Onboarding session created. Send the onboarding URL to your client.',
            'data' => [
                'session_id' => $session->id,
                'token' => $session->token,
                'onboarding_url' => url("/onboard/meta/{$session->token}"),
                'status_url' => url("/api/public/meta/onboarding-sessions/{$session->id}"),
                'expires_at' => $session->expires_at,
            ],
        ]);
    }

    /**
     * List this key's onboarding sessions (newest first).
     */
    public function listSessions(Request $request): JsonResponse
    {
        $apiKey = $this->apiKey($request);

        $sessions = MetaOnboardingSession::where('api_key_id', $apiKey->id)
            ->with('phoneNumber.waba')
            ->orderByDesc('id')
            ->limit(100)
            ->get()
            ->map(fn (MetaOnboardingSession $s) => $this->serializeSession($s));

        return response()->json(['success' => true, 'data' => $sessions]);
    }

    /**
     * Poll a session — the partner's status_url. Returns the onboarded
     * phone details once the client finishes Meta's signup.
     */
    public function sessionStatus(Request $request, int $id): JsonResponse
    {
        $apiKey = $this->apiKey($request);

        $session = MetaOnboardingSession::where('id', $id)
            ->where('api_key_id', $apiKey->id)
            ->first();

        if (!$session) {
            return response()->json(['success' => false, 'message' => 'Onboarding session not found.'], 404);
        }

        $session->isUsable(); // lazily flips pending→expired

        return response()->json(['success' => true, 'data' => $this->serializeSession($session->fresh())]);
    }

    /**
     * Cancel a pending session. Completed sessions are immutable — the
     * onboarded number stays on the partner's account.
     */
    public function cancelSession(Request $request, int $id): JsonResponse
    {
        $apiKey = $this->apiKey($request);

        $session = MetaOnboardingSession::where('id', $id)
            ->where('api_key_id', $apiKey->id)
            ->first();

        if (!$session) {
            return response()->json(['success' => false, 'message' => 'Onboarding session not found.'], 404);
        }

        if ($session->status !== MetaOnboardingSession::STATUS_PENDING) {
            return response()->json([
                'success' => false,
                'message' => 'Only pending sessions can be cancelled.',
                'status' => $session->status,
            ], 422);
        }

        $session->update(['status' => MetaOnboardingSession::STATUS_CANCELLED]);

        return response()->json(['success' => true, 'message' => 'Onboarding session cancelled.']);
    }

    // ------------------------------------------------------------------
    // Public token endpoints — hosted page calls these; no API key, the
    // uuid token is the credential. Throttled at the route layer.
    // ------------------------------------------------------------------

    /**
     * Config + session info for the hosted /onboard/meta/{token} page.
     */
    public function onboardConfig(string $token): JsonResponse
    {
        $session = $this->findUsableSession($token);
        if ($session instanceof JsonResponse) {
            return $session;
        }

        return response()->json([
            'success' => true,
            'data' => [
                'status' => $session->status,
                'label' => $session->label,
                'expires_at' => $session->expires_at,
                'app_id' => config('meta.app_id'),
                'config_id' => config('meta.login_config_id'),
                'api_version' => config('meta.api_version'),
                'feature_type' => config('meta.embedded_signup_feature'),
                'session_info_version' => config('meta.session_info_version'),
                'embedded_signup_available' => !empty(config('meta.app_id')) && !empty(config('meta.login_config_id')),
            ],
        ]);
    }

    public function startAttempt(string $token): JsonResponse
    {
        $session = $this->findUsableSession($token);
        if ($session instanceof JsonResponse) {
            return $session;
        }

        $attempt = app(MetaSignupAttemptTracker::class)->start(
            $session->user_id,
            MetaSignupAttempt::FLOW_PARTNER_HOSTED,
            $session->id,
            ['label' => $session->label]
        );

        return response()->json([
            'success' => true,
            'data' => [
                'id' => $attempt->id,
                'status' => $attempt->status,
                'started_at' => $attempt->started_at,
            ],
        ]);
    }

    public function recordAttemptEvent(Request $request, string $token): JsonResponse
    {
        $session = $this->findUsableSession($token);
        if ($session instanceof JsonResponse) {
            return $session;
        }

        $data = $request->validate([
            'attempt_id' => 'nullable|integer|min:1',
            'status' => 'required|string|in:cancelled,failed',
            'event' => 'nullable|string|max:64',
            'error_message' => 'nullable|string|max:1000',
            'context' => 'nullable|array',
        ]);

        $attempt = app(MetaSignupAttemptTracker::class)->clientEvent(
            $session->user_id,
            $data['attempt_id'] ?? null,
            MetaSignupAttempt::FLOW_PARTNER_HOSTED,
            $data['status'],
            $session->id,
            [
                'event' => $data['event'] ?? null,
                'error_message' => $data['error_message'] ?? null,
                'context' => $data['context'] ?? [],
            ]
        );

        return response()->json([
            'success' => true,
            'data' => [
                'id' => $attempt->id,
                'status' => $attempt->status,
            ],
        ]);
    }

    /**
     * The hosted page posts Meta's Embedded-Signup result here. We run the
     * same exchange as the in-dashboard callback, under the PARTNER's user
     * account, then tag the resulting phone row with the onboarding key.
     */
    public function onboardComplete(Request $request, string $token): JsonResponse
    {
        $session = $this->findUsableSession($token);
        if ($session instanceof JsonResponse) {
            return $session;
        }

        $data = $request->validate([
            'code' => 'required|string|max:4096',
            'attempt_id' => 'nullable|integer|min:1',
            'waba_id' => 'nullable|string|max:64',
            'phone_number_id' => 'nullable|string|max:64',
            'event' => 'nullable|string|max:64',
            'session_info' => 'nullable|array',
        ]);

        $manager = new MetaTestConnectionManager($session->user_id);
        $tracker = app(MetaSignupAttemptTracker::class);
        $attempt = $tracker->callbackReceived(
            $session->user_id,
            $data['attempt_id'] ?? null,
            MetaSignupAttempt::FLOW_PARTNER_HOSTED,
            $session->id,
            [
                'event' => $data['event'] ?? null,
                'onboarding_type' => MetaTestConnectionManager::mapOnboardingType($data['event'] ?? null),
                'waba_id' => $data['waba_id'] ?? null,
                'phone_number_id' => $data['phone_number_id'] ?? null,
                'context' => ['session_info' => $data['session_info'] ?? null],
            ]
        );

        try {
            $connection = $manager->handleEmbeddedSignupCallback(
                $session->user_id,
                $data['code'],
                $data['waba_id'] ?? null,
                $data['phone_number_id'] ?? null,
                $data['event'] ?? null,
                $data['session_info'] ?? null
            );
        } catch (\Throwable $e) {
            Log::error('meta partner_onboard_failed', [
                'session_id' => $session->id,
                'user_id' => $session->user_id,
                'error' => $e->getMessage(),
            ]);
            $tracker->finish($attempt, MetaSignupAttempt::STATUS_FAILED, ['error_message' => $e->getMessage()]);
            $session->update(['status' => MetaOnboardingSession::STATUS_FAILED, 'error_message' => $e->getMessage()]);

            return response()->json([
                'success' => false,
                'message' => 'Meta connection failed. Please try again or contact support.',
            ], 502);
        }

        // Tag every phone the callback just created under this connection's
        // WABAs with the key that onboarded it — then record the primary one.
        $metaPhoneId = $data['phone_number_id'] ?? ($data['session_info']['phone_number_id'] ?? null);
        $phones = MetaTestPhoneNumber::where('user_id', $session->user_id)
            ->whereIn('waba_id', $connection->wabas->pluck('id'))
            ->get();

        $primary = $metaPhoneId
            ? $phones->firstWhere('meta_phone_number_id', $metaPhoneId)
            : $phones->sortByDesc('id')->first();
        $primary = $primary ?: $phones->sortByDesc('id')->first();

        foreach ($phones->whereNull('api_key_id') as $phone) {
            $phone->update(['api_key_id' => $session->api_key_id]);
        }

        $tracker->finish($attempt, MetaSignupAttempt::STATUS_CONNECTED, [
            'event' => $data['event'] ?? null,
            'onboarding_type' => $connection->onboarding_type,
            'waba_id' => $data['waba_id'] ?? ($data['session_info']['waba_id'] ?? null),
            'phone_number_id' => $primary?->meta_phone_number_id,
        ]);

        $session->update([
            'status' => MetaOnboardingSession::STATUS_COMPLETED,
            'meta_phone_number_id' => $primary?->id,
            'waba_id' => $data['waba_id'] ?? ($data['session_info']['waba_id'] ?? null),
            'phone_number_id' => $primary?->meta_phone_number_id,
            'display_number' => $primary?->phone_number,
            'completed_at' => now(),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'WhatsApp Business number connected successfully.',
            'data' => $this->serializeSession($session->fresh()),
        ]);
    }

    // ------------------------------------------------------------------

    private function findUsableSession(string $token): MetaOnboardingSession|JsonResponse
    {
        $session = MetaOnboardingSession::where('token', $token)->first();

        if (!$session) {
            return response()->json(['success' => false, 'message' => 'Onboarding link is invalid.'], 404);
        }

        if ($session->status === MetaOnboardingSession::STATUS_COMPLETED) {
            return response()->json(['success' => false, 'message' => 'This onboarding link was already used.', 'status' => 'completed'], 410);
        }

        if ($session->status === MetaOnboardingSession::STATUS_CANCELLED) {
            return response()->json(['success' => false, 'message' => 'This onboarding link was cancelled.', 'status' => 'cancelled'], 410);
        }

        if (!$session->isUsable()) {
            return response()->json(['success' => false, 'message' => 'This onboarding link has expired.', 'status' => 'expired'], 410);
        }

        return $session;
    }

    private function serializeSession(MetaOnboardingSession $s): array
    {
        $s->loadMissing('phoneNumber.waba');
        $waba = $s->phoneNumber?->waba;

        return [
            'session_id' => $s->id,
            'token' => $s->token,
            'status' => $s->status,
            'label' => $s->label,
            'onboarding_url' => $s->status === MetaOnboardingSession::STATUS_PENDING ? url("/onboard/meta/{$s->token}") : null,
            'waba_id' => $s->waba_id,
            'meta_phone_number_id' => $s->phone_number_id,
            'display_number' => $s->display_number,
            'business_name' => $waba?->name,
            // Exact month-to-date spend from Meta's pricing_analytics feed
            // (synced hourly by meta-test:sync-waba-billing).
            'spend' => $waba ? [
                'month_to_date' => (float) $waba->period_spend_amount,
                'currency' => $waba->period_spend_currency ?: 'USD',
                'local_estimate' => (float) $waba->period_spend_estimate,
                'synced_at' => $waba->period_spend_synced_at,
            ] : null,
            'error_message' => $s->error_message,
            'expires_at' => $s->expires_at,
            'completed_at' => $s->completed_at,
            'created_at' => $s->created_at,
        ];
    }
}
