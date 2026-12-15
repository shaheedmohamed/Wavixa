<?php

namespace App\Modules\MetaTest\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\MetaTest\Models\MetaOnboardingSession;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class MetaTestPartnerController extends Controller
{
    /**
     * The dashboard mirror of the public onboarding endpoints: every
     * onboarding session owned by this user, across all their keys.
     */
    public function sessions(): JsonResponse
    {
        $sessions = MetaOnboardingSession::where('user_id', Auth::id())
            ->with('apiKey:id,name,prefix')
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->map(function (MetaOnboardingSession $s) {
                $s->isUsable(); // lazily flips pending→expired
                return [
                    'id' => $s->id,
                    'status' => $s->status,
                    'label' => $s->label,
                    'onboarding_url' => $s->status === MetaOnboardingSession::STATUS_PENDING
                        ? url("/onboard/meta/{$s->token}") : null,
                    'waba_id' => $s->waba_id,
                    'meta_phone_number_id' => $s->phone_number_id,
                    'display_number' => $s->display_number,
                    'key_name' => $s->apiKey?->name,
                    'key_prefix' => $s->apiKey?->prefix,
                    'expires_at' => $s->expires_at,
                    'completed_at' => $s->completed_at,
                    'created_at' => $s->created_at,
                ];
            });

        return response()->json(['success' => true, 'data' => $sessions]);
    }
}
