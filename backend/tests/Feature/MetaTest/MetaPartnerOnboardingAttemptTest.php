<?php

namespace Tests\Feature\MetaTest;

use App\Models\ApiKey;
use App\Models\User;
use App\Modules\MetaTest\Models\MetaOnboardingSession;
use App\Modules\MetaTest\Models\MetaSignupAttempt;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class MetaPartnerOnboardingAttemptTest extends TestCase
{
    use RefreshDatabase;

    private function createSession(): MetaOnboardingSession
    {
        $user = User::factory()->create();
        $apiKey = ApiKey::create([
            'user_id' => $user->id,
            'name' => 'Partner key',
            'key' => hash('sha256', 'test-key-' . Str::random(8)),
            'prefix' => 'wavixa_test',
            'is_active' => true,
        ]);

        return MetaOnboardingSession::create([
            'user_id' => $user->id,
            'api_key_id' => $apiKey->id,
            'token' => (string) Str::uuid(),
            'status' => MetaOnboardingSession::STATUS_PENDING,
            'label' => 'Client onboarding',
            'expires_at' => now()->addHour(),
        ]);
    }

    public function test_public_attempt_start_and_cancel_are_recorded_for_partner_user(): void
    {
        config()->set('meta.enabled', true);
        $session = $this->createSession();

        $start = $this->postJson("/api/public/meta-onboard/{$session->token}/attempts/start")
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.status', MetaSignupAttempt::STATUS_STARTED);

        $attemptId = $start->json('data.id');

        $this->postJson("/api/public/meta-onboard/{$session->token}/attempts/event", [
            'attempt_id' => $attemptId,
            'status' => 'cancelled',
            'error_message' => 'cancelled',
        ])->assertOk()->assertJsonPath('data.status', MetaSignupAttempt::STATUS_CANCELLED);

        $this->assertDatabaseHas('meta_signup_attempts', [
            'id' => $attemptId,
            'user_id' => $session->user_id,
            'meta_onboarding_session_id' => $session->id,
            'flow' => MetaSignupAttempt::FLOW_PARTNER_HOSTED,
            'status' => MetaSignupAttempt::STATUS_CANCELLED,
        ]);
    }

    public function test_public_completion_failure_marks_attempt_and_session_failed(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', 'app-id');
        config()->set('meta.app_secret', 'app-secret');
        Http::fake(function () {
            return Http::response(['error' => ['message' => 'bad code', 'code' => 100]], 400);
        });

        $session = $this->createSession();
        $start = $this->postJson("/api/public/meta-onboard/{$session->token}/attempts/start");
        $attemptId = $start->json('data.id');

        $this->postJson("/api/public/meta-onboard/{$session->token}/complete", [
            'code' => 'bad-code',
            'attempt_id' => $attemptId,
        ])->assertStatus(502);

        $this->assertDatabaseHas('meta_signup_attempts', [
            'id' => $attemptId,
            'user_id' => $session->user_id,
            'meta_onboarding_session_id' => $session->id,
            'status' => MetaSignupAttempt::STATUS_FAILED,
        ]);
        $this->assertDatabaseHas('meta_onboarding_sessions', [
            'id' => $session->id,
            'status' => MetaOnboardingSession::STATUS_FAILED,
        ]);
    }
}
