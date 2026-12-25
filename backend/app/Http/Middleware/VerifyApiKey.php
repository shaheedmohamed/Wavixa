<?php

namespace App\Http\Middleware;

use App\Models\ApiKey;
use App\Models\ApiLog;
use App\Services\FraudDetectionService;
use App\Services\SubscriptionService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class VerifyApiKey
{
    /**
     * Handle an incoming request.
     *
     * @param  \Closure(\Illuminate\Http\Request): (\Symfony\Component\HttpFoundation\Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $apiKey = $this->extractApiKey($request);

        if (!$apiKey) {
            $this->logRequest($request, null, 401, 0, 0, 0, 'API key missing');
            FraudDetectionService::report('api_key_missing', 'high', 'API key request without valid X-API-Key or Authorization header', [
                'endpoint' => $request->path(),
            ]);
            return response()->json([
                'success' => false,
                'message' => 'API key is required',
            ], 401);
        }

        $keyRecord = ApiKey::where('key', $apiKey)->first();

        if (!$keyRecord) {
            $this->logRequest($request, null, 401, 0, 0, 0, 'Invalid API key');
            FraudDetectionService::report('api_key_invalid', 'high', 'Request used an unrecognized API key', [
                'endpoint' => $request->path(),
                'api_key_prefix' => substr($apiKey, 0, 8) . '***',
            ]);
            return response()->json([
                'success' => false,
                'message' => 'Invalid API key',
            ], 401);
        }

        if (!$keyRecord->isUsable()) {
            $this->logRequest($request, $keyRecord, 403, 0, 0, 0, 'API key is inactive or expired');
            FraudDetectionService::report('api_key_inactive', 'medium', 'Request used an inactive or expired API key', [
                'endpoint' => $request->path(),
                'api_key_id' => $keyRecord->id,
            ]);
            return response()->json([
                'success' => false,
                'message' => 'API key is inactive or expired',
            ], 403);
        }

        // Per-key IP whitelist (exact IPs or CIDR ranges)
        if (!$keyRecord->allowsIp($request->ip())) {
            $this->logRequest($request, $keyRecord, 403, 0, 0, 0, 'IP not allowed');
            FraudDetectionService::report('api_key_ip_blocked', 'high', 'API key used from a non-whitelisted IP', [
                'endpoint' => $request->path(),
                'api_key_id' => $keyRecord->id,
                'ip' => $request->ip(),
            ]);
            return response()->json([
                'success' => false,
                'message' => 'This API key is not allowed from your IP address',
            ], 403);
        }

        // Scope enforcement — NULL/empty permissions keeps legacy full access
        $capability = $this->requiredCapability($request);
        if ($capability && !$keyRecord->hasScope($capability)) {
            $this->logRequest($request, $keyRecord, 403, 0, 0, 0, 'Missing scope: ' . $capability);
            return response()->json([
                'success' => false,
                'message' => 'This API key does not have the required permission',
                'required_scope' => $capability,
            ], 403);
        }

        // Attach API key and user to request
        $request->attributes->set('api_key', $keyRecord);
        $request->attributes->set('api_key_user', $keyRecord->user);

        if (!$request->isMethod('GET') && !$request->isMethod('HEAD') && $this->isOfficialPlatformWritePath($request)) {
            $subscriptions = app(SubscriptionService::class);
            $keyUser = $keyRecord->user;
            if (!$keyUser || !$subscriptions->hasPlatformAccess($keyUser)) {
                $this->logRequest($request, $keyRecord, 403, 0, 0, 0, 'Active subscription required');
                return response()->json([
                    'success' => false,
                    'message' => 'This operation requires an active Wavixa subscription. Please choose a plan to continue.',
                    'upgrade_url' => '/subscription',
                ], 403);
            }

            if (preg_match('#^api/public/telegram(/|$)#', $request->path()) && !$subscriptions->allowsTelegram($keyUser)) {
                $this->logRequest($request, $keyRecord, 403, 0, 0, 0, 'Telegram plan required');
                return response()->json([
                    'success' => false,
                    'message' => 'Telegram is available on the Meta Business plan. Please upgrade your subscription.',
                    'required_plan' => 'meta-business',
                ], 403);
            }
        }

        if ($this->isUnofficialWhatsAppPath($request) && !$keyRecord->user?->is_admin) {
            $this->logRequest($request, $keyRecord, 403, 0, 0, 0, 'Admin-only legacy WhatsApp API');
            FraudDetectionService::report('unofficial_whatsapp_api_key_denied', 'high', 'Customer API key attempted to use the admin-only unofficial WhatsApp API', [
                'endpoint' => $request->path(),
                'api_key_id' => $keyRecord->id,
                'user_id' => $keyRecord->user_id,
            ]);

            return response()->json([
                'success' => false,
                'message' => 'This legacy WhatsApp API is restricted to platform administrators.',
            ], 403);
        }

        $keyRecord->markUsed();

        $start = microtime(true);
        $requestSize = strlen($request->getContent());

        $response = $next($request);

        $duration = (int) ((microtime(true) - $start) * 1000);
        $responseSize = strlen($response->getContent());

        // Log the request
        $this->logRequest($request, $keyRecord, $response->getStatusCode(), $duration, $requestSize, $responseSize, 'Success');

        return $response;
    }

    private function isUnofficialWhatsAppPath(Request $request): bool
    {
        return preg_match('#^api/public/(whatsapp|n8n)(/|$)#', $request->path()) === 1;
    }

    private function isOfficialPlatformWritePath(Request $request): bool
    {
        return preg_match('#^api/public/(meta|seller-bot|telegram|messenger)(/|$)#', $request->path()) === 1;
    }

    /**
     * Map a /public/* route to the capability it requires. NULL means the
     * endpoint accepts any valid key. Grant aliases live on ApiKey::hasScope —
     * the map here only decides what each route family ASKS for.
     */
    private function requiredCapability(Request $request): ?string
    {
        $path = $request->path();

        if (str_starts_with($path, 'api/public/meta/')) {
            $sub = substr($path, strlen('api/public/meta/'));

            // Partner onboarding endpoints need the dedicated scope on every
            // method — a partner key should not also need meta.read/send.
            if (str_starts_with($sub, 'onboarding-sessions')) {
                return 'meta.onboard';
            }

            if ($request->isMethod('GET')) {
                return 'meta.read';
            }

            return match (true) {
                str_starts_with($sub, 'send-bulk') => 'meta.campaigns',
                str_starts_with($sub, 'send-order-confirmation') => 'meta.order_confirmation',
                default => 'meta.send',
            };
        }

        if (str_starts_with($path, 'api/public/seller-bot/')) {
            return $request->isMethod('GET') ? 'seller_bot.read' : 'seller_bot.write';
        }

        if (preg_match('#^api/public/telegram(/|$)#', $path)) {
            return $request->isMethod('GET') ? 'telegram.read' : 'telegram.write';
        }

        if (preg_match('#^api/public/messenger(/|$)#', $path)) {
            return $request->isMethod('GET') ? 'messenger.read' : 'messenger.write';
        }

        if (preg_match('#^api/public/(whatsapp|n8n)(/|$)#', $path)) {
            return $request->isMethod('GET') ? 'legacy.read' : 'legacy.send';
        }

        return null;
    }

    /**
     * Extract API key from request header only.
     *
     * Query-string API keys are intentionally disallowed because they are
     * leaked to server logs, browser history, and referrer headers.
     */
    private function extractApiKey(Request $request): ?string
    {
        // Header: X-API-Key or Authorization: Bearer <key>
        $header = $request->header('X-API-Key');
        if ($header) {
            return $header;
        }

        $authHeader = $request->header('Authorization');
        if ($authHeader && str_starts_with($authHeader, 'Bearer ')) {
            return substr($authHeader, 7);
        }

        return null;
    }

    /**
     * Log API request
     */
    private function logRequest(Request $request, ?ApiKey $apiKey, int $statusCode, int $duration, int $requestSize, int $responseSize, string $message): void
    {
        try {
            ApiLog::create([
                'api_key_id' => $apiKey?->id,
                'user_id' => $apiKey?->user_id,
                'method' => $request->method(),
                'endpoint' => $request->path(),
                'ip_address' => $request->ip(),
                'user_agent' => $request->userAgent(),
                'status_code' => $statusCode,
                'duration_ms' => $duration,
                'request_size' => $requestSize,
                'response_size' => $responseSize,
                'country' => $request->header('CF-IPCountry'), // Cloudflare header if available
                'response_message' => $message,
                'request_data' => $request->except(['password', 'key', 'api_key', 'token', 'secret', 'otp', 'code', 'gateway_response', 'raw', 'authorization', 'x-api-key']),
                'created_at' => now(),
            ]);
        } catch (\Exception $e) {
            \Log::error('Failed to log API request: ' . $e->getMessage());
        }
    }
}
