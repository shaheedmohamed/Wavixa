<?php

namespace Tests\Feature\MetaTest;

use App\Models\User;
use App\Modules\MetaTest\Models\MetaSignupAttempt;
use App\Modules\MetaTest\Services\MetaTestConnectionManager;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class MetaTestOAuthTest extends TestCase
{
    use RefreshDatabase;

    public function test_oauth_callback_requires_code(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', 'app-id');
        config()->set('meta.app_secret', 'app-secret');
        config()->set('meta.redirect_uri', 'https://wavixa.net/api/meta-test/callback');

        $user = User::factory()->create();
        $state = (new MetaTestConnectionManager($user->id))->getAuthUrl($user->id)['state'];

        $this->get('/api/meta-test/callback?state=' . urlencode($state))
            ->assertRedirect('/meta/connect?status=error&message=missing_code');
    }

    public function test_oauth_callback_exchanges_code_and_redirects(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', 'app-id');
        config()->set('meta.app_secret', 'app-secret');
        config()->set('meta.redirect_uri', 'https://wavixa.net/api/meta-test/callback');

        $graphUrl = config('meta.graph_url');

        Http::fake(function ($request) use ($graphUrl) {
            if (str_contains($request->url(), '/oauth/access_token')) {
                if (str_contains($request->url(), 'fb_exchange_token')) {
                    return Http::response(['access_token' => 'long-lived', 'expires_in' => 5184000], 200);
                }

                return Http::response(['access_token' => 'short-lived', 'expires_in' => 3600], 200);
            }

            if (str_contains($request->url(), '/me')) {
                return Http::response(['id' => 'meta-user-123', 'name' => 'Test User'], 200);
            }

            if (str_contains($request->url(), '/meta-user-123/assigned_whatsapp_business_accounts')) {
                return Http::response(['data' => [['id' => 'waba-test-123', 'name' => 'Test WABA', 'status' => 'ACTIVE']]], 200);
            }

            if (str_contains($request->url(), '/waba-test-123/phone_numbers') || str_contains($request->url(), '/waba-test-123/message_templates')) {
                return Http::response(['data' => []], 200);
            }

            return Http::response(['data' => []], 200);
        });

        $user = User::factory()->create();
        $state = (new MetaTestConnectionManager($user->id))->getAuthUrl($user->id)['state'];

        $this->get('/api/meta-test/callback?code=test-code&state=' . urlencode($state))
            ->assertRedirectContains('status=connected');

        $this->assertDatabaseHas('meta_test_connections', [
            'user_id' => $user->id,
            'status' => 'connected',
        ]);
    }

    public function test_unauthenticated_user_cannot_access_dashboard(): void
    {
        config()->set('meta.enabled', true);

        $this->getJson('/api/meta-test/dashboard')->assertUnauthorized();
    }

    public function test_authenticated_user_can_access_dashboard_when_enabled(): void
    {
        config()->set('meta.enabled', true);

        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->getJson('/api/meta-test/dashboard')
            ->assertOk()
            ->assertJsonPath('success', true);
    }
    public function test_start_connect_creates_attempt_and_embeds_it_in_state(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', 'app-id');
        config()->set('meta.app_secret', 'app-secret');
        config()->set('meta.redirect_uri', 'https://wavixa.net/api/meta-test/callback');

        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')
            ->postJson('/api/meta-test/connect/start')
            ->assertOk()
            ->assertJsonPath('success', true);

        $attemptId = $response->json('data.attempt_id');
        $state = json_decode(Crypt::decryptString($response->json('data.state')), true);

        $this->assertNotEmpty($attemptId);
        $this->assertSame($user->id, $state['user_id']);
        $this->assertSame((int) $attemptId, (int) $state['attempt_id']);
        $this->assertDatabaseHas('meta_signup_attempts', [
            'id' => $attemptId,
            'user_id' => $user->id,
            'flow' => MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
            'status' => MetaSignupAttempt::STATUS_STARTED,
        ]);
    }

    public function test_start_connect_marks_attempt_failed_when_url_generation_fails(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', null);
        config()->set('meta.app_secret', null);

        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/meta-test/connect/start')
            ->assertStatus(500)
            ->assertJsonPath('success', false);

        $this->assertDatabaseHas('meta_signup_attempts', [
            'user_id' => $user->id,
            'flow' => MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
            'status' => MetaSignupAttempt::STATUS_FAILED,
        ]);
    }

    public function test_oauth_denied_callback_marks_attempt_denied(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', 'app-id');
        config()->set('meta.app_secret', 'app-secret');
        config()->set('meta.redirect_uri', 'https://wavixa.net/api/meta-test/callback');

        $user = User::factory()->create();
        $start = $this->actingAs($user, 'sanctum')->postJson('/api/meta-test/connect/start');
        $state = $start->json('data.state');
        $attemptId = $start->json('data.attempt_id');

        $this->get('/api/meta-test/callback?error=access_denied&error_reason=user_denied&state=' . urlencode($state))
            ->assertRedirectContains('status=denied');

        $this->assertDatabaseHas('meta_signup_attempts', [
            'id' => $attemptId,
            'user_id' => $user->id,
            'status' => MetaSignupAttempt::STATUS_DENIED,
        ]);
    }

    public function test_oauth_callback_rejects_tampered_state(): void
    {
        config()->set('meta.enabled', true);
        config()->set('meta.app_id', 'app-id');
        config()->set('meta.app_secret', 'app-secret');
        config()->set('meta.redirect_uri', 'https://wavixa.net/api/meta-test/callback');

        $user = User::factory()->create();
        $state = (new MetaTestConnectionManager($user->id))->getAuthUrl($user->id)['state'];
        $tamperedState = substr($state, 0, -1) . ($state[strlen($state) - 1] === 'a' ? 'b' : 'a');

        $this->get('/api/meta-test/callback?error=access_denied&state=' . urlencode($tamperedState))
            ->assertRedirect('/meta/connect?status=error&message=invalid_state');

        $this->assertDatabaseMissing('meta_signup_attempts', [
            'user_id' => $user->id,
            'flow' => MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
        ]);
    }
}
