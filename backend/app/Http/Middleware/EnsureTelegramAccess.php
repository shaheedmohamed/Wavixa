<?php

namespace App\Http\Middleware;

use App\Services\SubscriptionService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureTelegramAccess
{
    public function handle(Request $request, Closure $next): Response
    {
        if (in_array($request->method(), ['GET', 'HEAD', 'OPTIONS'], true)) {
            return $next($request);
        }

        $user = $request->user();
        if (!$user || !app(SubscriptionService::class)->allowsTelegram($user)) {
            return response()->json([
                'success' => false,
                'message' => 'Telegram is available on the Meta Business plan. Please upgrade your subscription.',
                'required_plan' => 'meta-business',
            ], 403);
        }

        return $next($request);
    }
}
