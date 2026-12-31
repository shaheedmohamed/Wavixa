<?php

namespace App\Services;

use App\Models\MetaWhatsAppConnection;
use App\Models\MetaWhatsAppPhoneNumber;
use App\Models\MetaWhatsAppWaba;
use App\Models\User;
use App\Modules\MetaTest\Models\MetaOnboardingSession;
use App\Modules\MetaTest\Models\MetaSignupAttempt;
use App\Modules\MetaTest\Models\MetaTestConnection;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Models\MetaTestWaba;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class MetaOfficialStatusService
{
    public function applyStatusFilter(Builder $query, string $status): void
    {
        $registered = $this->registeredExistsSql();
        $attempted = $this->attemptEvidenceExistsSql();

        match ($status) {
            'registered' => $query->whereRaw($registered),
            'attempted' => $query->whereRaw($attempted)->whereRaw("NOT {$registered}"),
            'not_attempted' => $query->whereRaw("NOT {$registered}")->whereRaw("NOT {$attempted}"),
            default => null,
        };
    }

    public function summaryCounts(): array
    {
        $registered = $this->registeredExistsSql();
        $attempted = $this->attemptEvidenceExistsSql();

        $total = User::count();
        $registeredCount = User::whereRaw($registered)->count();
        $attemptedCount = User::whereRaw($attempted)->whereRaw("NOT {$registered}")->count();

        return [
            'total' => $total,
            'registered' => $registeredCount,
            'attempted' => $attemptedCount,
            'not_attempted' => max(0, $total - $registeredCount - $attemptedCount),
        ];
    }

    public function statesForUsers(array $userIds): array
    {
        $userIds = array_values(array_unique(array_filter(array_map('intval', $userIds))));
        if (empty($userIds)) {
            return [];
        }

        $connections = MetaTestConnection::select([
                'id', 'user_id', 'status', 'onboarding_type', 'signup_event', 'waba_id',
                'business_name', 'error_message', 'created_at', 'updated_at',
            ])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('updated_at')
            ->get()
            ->groupBy('user_id');

        $legacyConnections = MetaWhatsAppConnection::select([
                'id', 'user_id', 'status', 'waba_id', 'business_portfolio_name', 'error_message', 'created_at', 'updated_at',
            ])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('updated_at')
            ->get()
            ->groupBy('user_id');

        $wabas = MetaTestWaba::select(['id', 'user_id', 'connection_id', 'name', 'status', 'created_at'])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $legacyWabas = MetaWhatsAppWaba::select(['id', 'user_id', 'connection_id', 'name', 'status', 'created_at'])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $phones = MetaTestPhoneNumber::select([
                'id', 'user_id', 'waba_id', 'api_key_id', 'phone_number', 'display_name', 'status',
                'is_active', 'platform_type', 'account_mode', 'created_at',
            ])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('is_active')
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $legacyPhones = MetaWhatsAppPhoneNumber::select([
                'id', 'user_id', 'waba_id', 'phone_number', 'display_name', 'status', 'is_active', 'created_at',
            ])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('is_active')
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $attempts = MetaSignupAttempt::select([
                'id', 'user_id', 'meta_onboarding_session_id', 'flow', 'status', 'error_message', 'created_at',
            ])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $partnerSessions = MetaOnboardingSession::select([
                'id', 'user_id', 'status', 'error_message', 'completed_at', 'created_at', 'updated_at',
            ])
            ->whereIn('user_id', $userIds)
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $oauthLogs = DB::table('meta_test_api_logs')
            ->select(['id', 'user_id', 'success', 'meta_error_message', 'created_at'])
            ->whereIn('user_id', $userIds)
            ->where('endpoint', 'like', '%/oauth/access_token%')
            ->orderByDesc('id')
            ->get()
            ->groupBy('user_id');

        $states = [];

        foreach ($userIds as $userId) {
            $userConnections = $connections->get($userId, collect());
            $userLegacyConnections = $legacyConnections->get($userId, collect());
            $userWabas = $wabas->get($userId, collect());
            $userLegacyWabas = $legacyWabas->get($userId, collect());
            $userPhones = $phones->get($userId, collect());
            $userLegacyPhones = $legacyPhones->get($userId, collect());
            $userAttempts = $attempts->get($userId, collect());
            $userPartnerSessions = $partnerSessions->get($userId, collect());
            $userOauthLogs = $oauthLogs->get($userId, collect());

            $connection = $userConnections->firstWhere('status', MetaTestConnection::STATUS_CONNECTED)
                ?: $userConnections->first();
            $legacyConnection = $userLegacyConnections->firstWhere('status', MetaWhatsAppConnection::STATUS_CONNECTED)
                ?: $userLegacyConnections->first();

            $phoneCount = $userPhones->count() + $userLegacyPhones->count();
            $activePhoneCount = $userPhones->where('is_active', true)->count() + $userLegacyPhones->where('is_active', true)->count();
            $registered = $phoneCount > 0;
            $connected = $userConnections->contains('status', MetaTestConnection::STATUS_CONNECTED)
                || $userLegacyConnections->contains('status', MetaWhatsAppConnection::STATUS_CONNECTED);

            $partnerEvidence = $userPartnerSessions->whereIn('status', [
                MetaOnboardingSession::STATUS_COMPLETED,
                MetaOnboardingSession::STATUS_FAILED,
            ]);

            $hasEvidence = $userConnections->isNotEmpty()
                || $userLegacyConnections->isNotEmpty()
                || $userAttempts->isNotEmpty()
                || $partnerEvidence->isNotEmpty()
                || $userOauthLogs->isNotEmpty();

            $state = $registered ? 'registered' : ($hasEvidence ? 'attempted' : 'not_attempted');
            $lastAttempt = $this->lastAttempt($userAttempts, $userConnections, $userLegacyConnections, $partnerEvidence, $userOauthLogs);
            $displayPhones = $userPhones->concat($userLegacyPhones)->take(3)->map(fn ($phone) => [
                'phone_number' => $phone->phone_number,
                'display_name' => $phone->display_name,
                'status' => $phone->status,
                'is_active' => (bool) $phone->is_active,
            ])->values();

            $partnerPhoneCount = $userPhones->whereNotNull('api_key_id')->count();
            $directAttempt = $userAttempts->whereIn('flow', [
                MetaSignupAttempt::FLOW_EMBEDDED_SIGNUP,
                MetaSignupAttempt::FLOW_OAUTH_REDIRECT,
            ])->isNotEmpty() || $userConnections->isNotEmpty() || $userLegacyConnections->isNotEmpty() || $userOauthLogs->isNotEmpty();
            $partnerAttempt = $userAttempts->where('flow', MetaSignupAttempt::FLOW_PARTNER_HOSTED)->isNotEmpty()
                || $partnerEvidence->isNotEmpty()
                || $partnerPhoneCount > 0;

            $states[$userId] = [
                'state' => $state,
                'registered' => $registered,
                'attempted' => $registered || $hasEvidence,
                'incomplete' => !$registered && $connected,
                'is_connected' => $connected,
                'connection_status' => $connection?->status ?: $legacyConnection?->status,
                'onboarding_type' => $connection?->onboarding_type,
                'signup_event' => $connection?->signup_event,
                'connected_at' => $connection?->updated_at ?: $legacyConnection?->updated_at,
                'waba_count' => $userWabas->count() + $userLegacyWabas->count(),
                'business_name' => $connection?->business_name ?: ($userWabas->first()?->name ?: ($legacyConnection?->business_portfolio_name ?: $userLegacyWabas->first()?->name)),
                'phone_count' => $phoneCount,
                'active_phone_count' => $activePhoneCount,
                'partner_phone_count' => $partnerPhoneCount,
                'phone_numbers' => $displayPhones,
                'attempt_count' => $userAttempts->count(),
                'last_attempt_at' => $lastAttempt['at'],
                'last_attempt_status' => $lastAttempt['status'],
                'last_error' => $lastAttempt['error'] ?: $connection?->error_message ?: $legacyConnection?->error_message,
                'partner_sessions_total' => $userPartnerSessions->count(),
                'partner_sessions_completed' => $userPartnerSessions->where('status', MetaOnboardingSession::STATUS_COMPLETED)->count(),
                'partner_sessions_pending' => $userPartnerSessions->where('status', MetaOnboardingSession::STATUS_PENDING)->count(),
                'source' => match (true) {
                    $directAttempt && $partnerAttempt => 'both',
                    $partnerAttempt => 'partner',
                    $directAttempt => 'direct',
                    default => null,
                },
            ];
        }

        return $states;
    }

    protected function lastAttempt($attempts, $connections, $legacyConnections, $partnerEvidence, $oauthLogs): array
    {
        $candidates = [];

        if ($attempts->isNotEmpty()) {
            $attempt = $attempts->first();
            $candidates[] = [
                'timestamp' => $this->timestamp($attempt->created_at),
                'at' => $attempt->created_at,
                'status' => $attempt->status,
                'error' => $attempt->error_message,
            ];
        }

        foreach ($connections as $connection) {
            $candidates[] = [
                'timestamp' => $this->timestamp($connection->created_at),
                'at' => $connection->created_at,
                'status' => $connection->status === MetaTestConnection::STATUS_PENDING ? MetaSignupAttempt::STATUS_PENDING_META : $connection->status,
                'error' => $connection->error_message,
            ];
        }

        foreach ($legacyConnections as $connection) {
            $candidates[] = [
                'timestamp' => $this->timestamp($connection->created_at),
                'at' => $connection->created_at,
                'status' => $connection->status,
                'error' => $connection->error_message,
            ];
        }

        foreach ($partnerEvidence as $session) {
            $candidates[] = [
                'timestamp' => $this->timestamp($session->completed_at ?: $session->updated_at ?: $session->created_at),
                'at' => $session->completed_at ?: $session->updated_at ?: $session->created_at,
                'status' => $session->status === MetaOnboardingSession::STATUS_COMPLETED ? MetaSignupAttempt::STATUS_CONNECTED : MetaSignupAttempt::STATUS_FAILED,
                'error' => $session->error_message,
            ];
        }

        foreach ($oauthLogs as $log) {
            $candidates[] = [
                'timestamp' => $this->timestamp($log->created_at),
                'at' => $log->created_at,
                'status' => $log->success ? MetaSignupAttempt::STATUS_CALLBACK_RECEIVED : MetaSignupAttempt::STATUS_FAILED,
                'error' => $log->meta_error_message,
            ];
        }

        usort($candidates, fn ($a, $b) => $b['timestamp'] <=> $a['timestamp']);
        $latest = $candidates[0] ?? ['at' => null, 'status' => null, 'error' => null];

        if (is_string($latest['error'])) {
            $latest['error'] = Str::limit($latest['error'], 220);
        }

        return $latest;
    }

    protected function timestamp($value): int
    {
        if (!$value) {
            return 0;
        }

        if ($value instanceof \Carbon\CarbonInterface) {
            return $value->getTimestamp();
        }

        return strtotime((string) $value) ?: 0;
    }

    protected function registeredExistsSql(): string
    {
        return "(
            EXISTS (SELECT 1 FROM meta_test_phone_numbers mtp WHERE mtp.user_id = users.id)
            OR EXISTS (SELECT 1 FROM meta_whatsapp_phone_numbers mwp WHERE mwp.user_id = users.id)
        )";
    }

    protected function attemptEvidenceExistsSql(): string
    {
        return "(
            EXISTS (SELECT 1 FROM meta_test_connections mtc WHERE mtc.user_id = users.id)
            OR EXISTS (SELECT 1 FROM meta_whatsapp_connections mwc WHERE mwc.user_id = users.id)
            OR EXISTS (SELECT 1 FROM meta_signup_attempts msa WHERE msa.user_id = users.id)
            OR EXISTS (
                SELECT 1 FROM meta_onboarding_sessions mos
                WHERE mos.user_id = users.id AND mos.status IN ('completed', 'failed')
            )
            OR EXISTS (
                SELECT 1 FROM meta_test_api_logs mtal
                WHERE mtal.user_id = users.id AND mtal.endpoint LIKE '%/oauth/access_token%'
            )
        )";
    }
}
