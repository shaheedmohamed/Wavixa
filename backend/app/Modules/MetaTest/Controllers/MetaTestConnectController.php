<?php

namespace App\Modules\MetaTest\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\MetaTest\Models\MetaSignupAttempt;
use App\Modules\MetaTest\Models\MetaTestConnection;
use App\Modules\MetaTest\Services\MetaSignupAttemptTracker;
use App\Modules\MetaTest\Services\MetaTestConnectionManager;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Log;

class MetaTestConnectController extends Controller
{
    public function authUrl(): JsonResponse
    {
        $manager = new MetaTestConnectionManager(Auth::id());

        try {
            $data = $manager->getAuthUrl(Auth::id());

            return response()->json([
                'success' => true,
                'data' => $data,
            ]);
        } catch (\Throwable $e) {
            Log::error('MetaTestConnectController authUrl failed: ' . $e->getMessage());

            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Start the legacy OAuth redirect flow. Unlike the GET auth-url prefetch,
     * this POST is only invoked by an explicit click, so it is a real attempt.
     */
    public function startConnect(MetaSignupAttemptTracker $tracker): JsonResponse
    {
        $manager = new MetaTestConnectionManager(Auth::id());
        $attempt = null;

        try {
            $attempt = $tracker->start(Auth::id(), MetaSignupAttempt::FLOW_OAUTH_REDIRECT);
            $data = $manager->getAuthUrl(Auth::id(), $attempt->id);
            $data['attempt_id'] = $attempt->id;

            return response()->json([
                'success' => true,
                'data' => $data,
            ]);
        } catch (\Throwable $e) {
            if ($attempt) {
                try {
                    $tracker->finish($attempt, MetaSignupAttempt::STATUS_FAILED, [
                        'error_message' => $e->getMessage(),
                    ]);
                } catch (\Throwable $trackingError) {
                    Log::warning('Meta signup attempt could not be finalized after start failure', [
                        'attempt_id' => $attempt->id,
                        'error' => $trackingError->getMessage(),
                    ]);
                }
            }

            Log::error('MetaTestConnectController startConnect failed: ' . $e->getMessage());

            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 500);
        }
    }

    public function startSignupAttempt(Request $request, MetaSignupAttemptTracker $tracker): JsonResponse
    {
        $data = $request->validate([
            'flow' => 'nullable|string|in:embedded_signup,oauth_redirect',
            'context' => 'nullable|array',
        ]);

        $attempt = $tracker->start(
            Auth::id(),
            $data['flow'] ?? MetaSignupAttempt::FLOW_EMBEDDED_SIGNUP,
            null,
            $data['context'] ?? []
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

    public function recordSignupAttemptEvent(Request $request, MetaSignupAttemptTracker $tracker): JsonResponse
    {
        $data = $request->validate([
            'attempt_id' => 'nullable|integer|min:1',
            'flow' => 'nullable|string|in:embedded_signup,oauth_redirect',
            'status' => 'required|string|in:cancelled,failed',
            'event' => 'nullable|string|max:64',
            'error_message' => 'nullable|string|max:1000',
            'context' => 'nullable|array',
        ]);

        $attempt = $tracker->clientEvent(
            Auth::id(),
            $data['attempt_id'] ?? null,
            $data['flow'] ?? MetaSignupAttempt::FLOW_EMBEDDED_SIGNUP,
            $data['status'],
            null,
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
     * Handle the OAuth/Embedded Signup callback from Meta.
     */
    public function callback(Request $request, MetaSignupAttemptTracker $tracker): RedirectResponse
    {
        $code = $request->input('code');
        $state = $request->input('state');
        $error = $request->input('error');
        $errorReason = $request->input('error_reason');
        $wabaId = $request->input('waba_id');
        $phoneNumberId = $request->input('phone_number_id');

        try {
            $stateData = json_decode(
                Crypt::decryptString((string) $state),
                true,
                512,
                JSON_THROW_ON_ERROR
            );
        } catch (\Throwable) {
            return redirect('/meta/connect?status=error&message=invalid_state');
        }

        if (!is_array($stateData) || empty($stateData['user_id'])) {
            return redirect('/meta/connect?status=error&message=invalid_state');
        }

        $userId = isset($stateData['user_id']) ? (int) $stateData['user_id'] : null;
        $attemptId = isset($stateData['attempt_id']) ? (int) $stateData['attempt_id'] : null;

        if ($error) {
            Log::warning('Meta Test OAuth denied', ['error' => $error, 'reason' => $errorReason]);

            if ($userId) {
                $attempt = $tracker->callbackReceived(
                    $userId,
                    $attemptId,
                    MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
                    null,
                    ['waba_id' => $wabaId, 'phone_number_id' => $phoneNumberId]
                );
                $tracker->finish($attempt, MetaSignupAttempt::STATUS_DENIED, [
                    'error_message' => $errorReason ?: $error,
                ]);
            }

            return redirect('/meta/connect?status=denied&message=' . urlencode($error));
        }

        if (!$code) {
            if ($userId) {
                $attempt = $tracker->callbackReceived(
                    $userId,
                    $attemptId,
                    MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
                    null,
                    ['waba_id' => $wabaId, 'phone_number_id' => $phoneNumberId]
                );
                $tracker->finish($attempt, MetaSignupAttempt::STATUS_FAILED, ['error_message' => 'missing_code']);
            }

            return redirect('/meta/connect?status=error&message=missing_code');
        }

        $manager = new MetaTestConnectionManager($userId);
        $attempt = $tracker->callbackReceived(
            $userId,
            $attemptId,
            MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
            null,
            [
                'waba_id' => $wabaId,
                'phone_number_id' => $phoneNumberId,
                'onboarding_type' => MetaTestConnection::ONBOARDING_OAUTH_REDIRECT,
            ]
        );

        try {
            $connection = $manager->handleCallback($userId, $code, $wabaId, $phoneNumberId);
            $tracker->finish($attempt, MetaSignupAttempt::STATUS_CONNECTED, [
                'onboarding_type' => MetaTestConnection::ONBOARDING_OAUTH_REDIRECT,
                'waba_id' => $wabaId,
                'phone_number_id' => $phoneNumberId,
            ]);

            return redirect('/meta/connect?status=connected&waba_count=' . $connection->wabas()->count());
        } catch (\Throwable $e) {
            $tracker->finish($attempt, MetaSignupAttempt::STATUS_FAILED, ['error_message' => $e->getMessage()]);
            Log::error('Meta Test OAuth callback failed: ' . $e->getMessage());

            return redirect('/meta/connect?status=error&message=' . urlencode($e->getMessage()));
        }
    }

    /**
     * Public (authenticated) launch configuration for the JavaScript SDK
     * Embedded Signup flow. The app ID and config ID are not secrets;
     * the app secret never leaves the server.
     */
    public function embeddedSignupConfig(): JsonResponse
    {
        $configId = config('meta.login_config_id');

        return response()->json([
            'success' => true,
            'data' => [
                'app_id' => config('meta.app_id'),
                'config_id' => $configId,
                'api_version' => config('meta.api_version'),
                'feature_type' => config('meta.embedded_signup_feature'),
                'session_info_version' => config('meta.session_info_version'),
                'embedded_signup_available' => !empty(config('meta.app_id')) && !empty($configId),
            ],
        ]);
    }

    /**
     * Handle the JavaScript SDK Embedded Signup completion. The browser sends
     * the exchangeable code plus the session info captured from the
     * WA_EMBEDDED_SIGNUP postMessage events. All Meta calls happen here,
     * server-to-server.
     */
    public function embeddedSignupCallback(Request $request, MetaSignupAttemptTracker $tracker): JsonResponse
    {
        $data = $request->validate([
            'code' => 'nullable|string|max:4096',
            'attempt_id' => 'nullable|integer|min:1',
            'waba_id' => 'nullable|string|max:64',
            'phone_number_id' => 'nullable|string|max:64',
            'event' => 'nullable|string|max:64',
            'session_info' => 'nullable|array',
        ]);

        $manager = new MetaTestConnectionManager(Auth::id());
        $attempt = $tracker->callbackReceived(
            Auth::id(),
            $data['attempt_id'] ?? null,
            MetaSignupAttempt::FLOW_EMBEDDED_SIGNUP,
            null,
            [
                'event' => $data['event'] ?? null,
                'onboarding_type' => MetaTestConnectionManager::mapOnboardingType($data['event'] ?? null),
                'waba_id' => $data['waba_id'] ?? null,
                'phone_number_id' => $data['phone_number_id'] ?? null,
                'context' => ['session_info' => $data['session_info'] ?? null],
            ]
        );

        try {
            if (empty($data['code'])) {
                $wabaId = $data['waba_id'] ?? ($data['session_info']['waba_id'] ?? null);
                if (empty($wabaId)) {
                    $tracker->finish($attempt, MetaSignupAttempt::STATUS_FAILED, [
                        'error_message' => 'Meta did not return an authorization code or WABA id.',
                    ]);

                    return response()->json([
                        'success' => false,
                        'message' => 'Meta did not return an authorization code. Please try connecting again.',
                    ], 422);
                }

                $connection = $manager->recordPendingEmbeddedSignup(
                    Auth::id(),
                    $data['session_info'] ?? null,
                    $wabaId,
                    $data['phone_number_id'] ?? ($data['session_info']['phone_number_id'] ?? null),
                    $data['event'] ?? null
                );

                $tracker->finish($attempt, MetaSignupAttempt::STATUS_PENDING_META, [
                    'event' => $data['event'] ?? null,
                    'onboarding_type' => $connection->onboarding_type,
                    'waba_id' => $wabaId,
                    'phone_number_id' => $data['phone_number_id'] ?? ($data['session_info']['phone_number_id'] ?? null),
                    'error_message' => $connection->error_message,
                ]);

                return response()->json([
                    'success' => true,
                    'data' => [
                        'status' => $connection->status,
                        'pending' => true,
                        'onboarding_type' => $connection->onboarding_type,
                    ],
                ]);
            }

            $connection = $manager->handleEmbeddedSignupCallback(
                Auth::id(),
                $data['code'],
                $data['waba_id'] ?? null,
                $data['phone_number_id'] ?? null,
                $data['event'] ?? null,
                $data['session_info'] ?? null
            );

            $tracker->finish($attempt, MetaSignupAttempt::STATUS_CONNECTED, [
                'event' => $data['event'] ?? null,
                'onboarding_type' => $connection->onboarding_type,
                'waba_id' => $data['waba_id'] ?? null,
                'phone_number_id' => $data['phone_number_id'] ?? null,
            ]);

            return response()->json([
                'success' => true,
                'data' => [
                    'status' => $connection->status,
                    'onboarding_type' => $connection->onboarding_type,
                    'signup_event' => $connection->signup_event,
                    'waba_count' => $connection->wabas->count(),
                    'phone_number_count' => $connection->phoneNumbers->count(),
                    'webhook_subscribed' => !empty($connection->webhook_subscribed_at),
                    'error_message' => $connection->error_message,
                ],
            ]);
        } catch (\Throwable $e) {
            $tracker->finish($attempt, MetaSignupAttempt::STATUS_FAILED, ['error_message' => $e->getMessage()]);

            Log::error('meta connection_failed', [
                'user_id' => Auth::id(),
                'error' => $e->getMessage(),
            ]);

            return response()->json([
                'success' => false,
                'message' => $this->friendlyCallbackError($e),
            ], 502);
        }
    }

    /**
     * Map Meta/API failures to user-safe messages. Raw Meta error details stay
     * in the server logs and meta_test_api_logs only.
     */
    protected function friendlyCallbackError(\Throwable $e): string
    {
        $msg = strtolower($e->getMessage() ?? '');

        return match (true) {
            str_contains($msg, 'code') && (str_contains($msg, 'invalid') || str_contains($msg, 'expired') || str_contains($msg, 'verification'))
                => 'The authorization code is invalid or expired. Please try connecting again.',
            str_contains($msg, 'access token') || str_contains($msg, 'oauth')
                => 'Could not complete authorization with Meta. Please try again.',
            str_contains($msg, 'rate limit') || str_contains($msg, '(#4)') || str_contains($msg, '(#17)')
                => 'Meta rate limit reached. Please wait a moment and try again.',
            str_contains($msg, 'permission') || str_contains($msg, 'scope')
                => 'A required Meta permission was not granted. Please retry and approve all requested permissions.',
            default => 'Meta connection failed. Please try again or contact support.',
        };
    }

    /**
     * Disconnect the current user's Meta Test connection.
     */
    public function disconnect(): JsonResponse
    {
        $connection = MetaTestConnection::where('user_id', Auth::id())->first();

        if ($connection) {
            $connection->update(['status' => MetaTestConnection::STATUS_DISCONNECTED]);
        }

        return response()->json([
            'success' => true,
            'message' => 'Meta Test connection disconnected.',
        ]);
    }
}
