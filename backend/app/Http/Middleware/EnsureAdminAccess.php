<?php

namespace App\Http\Middleware;

use App\Services\FraudDetectionService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureAdminAccess
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user() ?? $request->attributes->get('api_key_user');

        if (!$user || !$user->is_admin) {
            FraudDetectionService::report('unofficial_whatsapp_access_denied', 'high', 'Non-admin user attempted to access the admin-only unofficial WhatsApp system', [
                'endpoint' => $request->path(),
                'user_id' => $user?->id,
            ]);

            return response()->json([
                'success' => false,
                'message' => 'Forbidden. Admin access required.',
            ], 403);
        }

        return $next($request);
    }
}
