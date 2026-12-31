<?php

namespace App\Http\Middleware;

use App\Services\SubscriptionService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsurePlatformAccess
{
    private const META_CONNECTION_WRITE_PATTERNS = [
        '#^api/meta-test/connect/start$#',
        '#^api/meta-test/signup-attempts/(start|event)$#',
        '#^api/meta-test/disconnect$#',
        '#^api/meta-test/accounts/sync$#',
        '#^api/meta-test/embedded-signup/callback$#',
        '#^api/meta-test/phone-numbers$#',
        '#^api/meta-test/phone-numbers/sync$#',
        '#^api/meta-test/phone-numbers/[^/]+/(send-code|verify|register)$#',
        '#^api/meta-test/phone-numbers/[^/]+$#',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        $path = ltrim($request->path(), '/');

        // Read-only endpoints stay browsable on the free plan, but OAuth
        // connection starts are real operations even though Meta implements
        // them as GET requests.
        $getOperationalPaths = [
            'api/messenger/auth',
        ];

        if (in_array($request->method(), ['GET', 'HEAD', 'OPTIONS'], true) && !in_array($path, $getOperationalPaths, true)) {
            return $next($request);
        }

        foreach (self::META_CONNECTION_WRITE_PATTERNS as $pattern) {
            if (preg_match($pattern, $path)) {
                return $next($request);
            }
        }

        $user = $request->user() ?: $request->attributes->get('api_key_user');
        if (!$user || !app(SubscriptionService::class)->hasPlatformAccess($user)) {
            return response()->json([
                'success' => false,
                'message' => 'This operation requires an active Wavixa subscription. Please choose a plan to continue.',
                'upgrade_url' => '/subscription',
            ], 403);
        }

        return $next($request);
    }
}
