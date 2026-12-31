<?php

namespace Tests\Feature\Admin;

use App\Models\User;
use App\Modules\MetaTest\Models\MetaSignupAttempt;
use App\Modules\MetaTest\Models\MetaTestConnection;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Models\MetaTestWaba;
use App\Modules\MetaTest\Services\MetaSignupAttemptTracker;
use App\Services\MetaOfficialStatusService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MetaOfficialStatusTest extends TestCase
{
    use RefreshDatabase;

    private function createRegisteredUser(): User
    {
        $user = User::factory()->create();
        $connection = MetaTestConnection::create([
            'user_id' => $user->id,
            'status' => MetaTestConnection::STATUS_CONNECTED,
            'access_token' => 'token',
        ]);
        $waba = MetaTestWaba::create([
            'user_id' => $user->id,
            'connection_id' => $connection->id,
            'meta_waba_id' => 'waba-registered',
            'name' => 'Registered WABA',
        ]);
        MetaTestPhoneNumber::create([
            'user_id' => $user->id,
            'waba_id' => $waba->id,
            'meta_phone_number_id' => 'phone-registered',
            'phone_number' => '+201012345678',
            'status' => 'CONNECTED',
            'is_active' => true,
        ]);

        return $user;
    }

    private function createCancelledAttemptUser(): User
    {
        $user = User::factory()->create();
        $tracker = new MetaSignupAttemptTracker();
        $attempt = $tracker->start($user->id, MetaSignupAttempt::FLOW_EMBEDDED_SIGNUP);
        $tracker->finish($attempt, MetaSignupAttempt::STATUS_CANCELLED, ['error_message' => 'cancelled']);

        return $user;
    }

    public function test_status_service_distinguishes_registered_attempted_and_never_attempted(): void
    {
        $registered = $this->createRegisteredUser();
        $attempted = $this->createCancelledAttemptUser();
        $never = User::factory()->create();

        $states = app(MetaOfficialStatusService::class)->statesForUsers([
            $registered->id,
            $attempted->id,
            $never->id,
        ]);

        $this->assertSame('registered', $states[$registered->id]['state']);
        $this->assertTrue($states[$registered->id]['registered']);
        $this->assertSame(1, $states[$registered->id]['phone_count']);
        $this->assertSame('+201012345678', $states[$registered->id]['phone_numbers'][0]['phone_number']);

        $this->assertSame('attempted', $states[$attempted->id]['state']);
        $this->assertTrue($states[$attempted->id]['attempted']);
        $this->assertFalse($states[$attempted->id]['registered']);
        $this->assertSame(MetaSignupAttempt::STATUS_CANCELLED, $states[$attempted->id]['last_attempt_status']);

        $this->assertSame('not_attempted', $states[$never->id]['state']);
        $this->assertFalse($states[$never->id]['attempted']);
        $this->assertFalse($states[$never->id]['registered']);
    }

    public function test_admin_users_response_contains_meta_status_and_supports_filtering(): void
    {
        $admin = User::factory()->create(['is_admin' => true]);
        $registered = $this->createRegisteredUser();
        $attempted = $this->createCancelledAttemptUser();
        $never = User::factory()->create();

        $response = $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/users?per_page=50')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('meta_stats.registered', 1)
            ->assertJsonPath('meta_stats.attempted', 1);

        $rows = collect($response->json('data.data'))->keyBy('id');
        $this->assertSame('registered', data_get($rows[$registered->id], 'meta_official.state'));
        $this->assertSame('attempted', data_get($rows[$attempted->id], 'meta_official.state'));
        $this->assertSame('not_attempted', data_get($rows[$never->id], 'meta_official.state'));

        $registeredOnly = $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/users?per_page=50&meta_status=registered')
            ->assertOk();
        $registeredIds = collect($registeredOnly->json('data.data'))->pluck('id');
        $this->assertTrue($registeredIds->contains($registered->id));
        $this->assertFalse($registeredIds->contains($attempted->id));
        $this->assertFalse($registeredIds->contains($never->id));

        $attemptedOnly = $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/users?per_page=50&meta_status=attempted')
            ->assertOk();
        $attemptedIds = collect($attemptedOnly->json('data.data'))->pluck('id');
        $this->assertTrue($attemptedIds->contains($attempted->id));
        $this->assertFalse($attemptedIds->contains($registered->id));
    }

    public function test_admin_user_detail_includes_meta_status_and_summary_stats(): void
    {
        $admin = User::factory()->create(['is_admin' => true]);
        $registered = $this->createRegisteredUser();

        $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/users/' . $registered->id)
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.user.id', $registered->id)
            ->assertJsonPath('data.meta_official.state', 'registered')
            ->assertJsonPath('data.meta_official.phone_count', 1)
            ->assertJsonStructure([
                'data' => [
                    'user' => [
                        'id', 'name', 'email', 'status', 'messages_balance',
                        'active_subscription', 'subscriptions', 'transactions',
                        'whatsapp_sessions', 'api_keys', 'login_histories', 'devices',
                    ],
                    'stats' => [
                        'total_messages_sent', 'total_messages_failed', 'total_spent',
                        'active_sessions_count', 'total_api_calls',
                        'total_transactions', 'total_subscriptions',
                    ],
                    'meta_official' => ['state', 'registered', 'attempted', 'phone_numbers'],
                ],
            ]);
    }
}
