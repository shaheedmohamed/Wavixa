<?php

namespace App\Modules\MetaTest\Services;

use App\Modules\MetaTest\Models\MetaSignupAttempt;
use Illuminate\Support\Arr;

class MetaSignupAttemptTracker
{
    public function start(int $userId, string $flow, ?int $onboardingSessionId = null, array $context = []): MetaSignupAttempt
    {
        return MetaSignupAttempt::create([
            'user_id' => $userId,
            'meta_onboarding_session_id' => $onboardingSessionId,
            'flow' => $flow,
            'status' => MetaSignupAttempt::STATUS_STARTED,
            'context' => $this->sanitizeContext($context),
            'started_at' => now(),
        ]);
    }

    public function callbackReceived(
        int $userId,
        ?int $attemptId,
        string $flow,
        ?int $onboardingSessionId = null,
        array $attributes = []
    ): MetaSignupAttempt {
        $attempt = null;

        if ($attemptId) {
            $attempt = MetaSignupAttempt::where('id', $attemptId)
                ->where('user_id', $userId)
                ->where('flow', $flow)
                ->when(
                    $onboardingSessionId !== null,
                    fn ($query) => $query->where('meta_onboarding_session_id', $onboardingSessionId),
                    fn ($query) => $query->whereNull('meta_onboarding_session_id')
                )
                ->first();
        }

        $payload = $this->payload($attributes);
        $payload['status'] = MetaSignupAttempt::STATUS_CALLBACK_RECEIVED;

        if ($attempt && !$attempt->isTerminal()) {
            $context = Arr::pull($payload, 'context', []);
            $attempt->fill($payload);
            if (is_array($context)) {
                $attempt->context = $this->mergeContext($attempt->context, $context);
            }
            $attempt->save();

            return $attempt;
        }

        return MetaSignupAttempt::create(array_merge($payload, [
            'user_id' => $userId,
            'meta_onboarding_session_id' => $onboardingSessionId,
            'flow' => $flow,
            'started_at' => now(),
        ]));
    }

    public function clientEvent(
        int $userId,
        ?int $attemptId,
        string $flow,
        string $status,
        ?int $onboardingSessionId = null,
        array $attributes = []
    ): MetaSignupAttempt {
        $attempt = null;

        if ($attemptId) {
            $attempt = MetaSignupAttempt::where('id', $attemptId)
                ->where('user_id', $userId)
                ->where('flow', $flow)
                ->when(
                    $onboardingSessionId !== null,
                    fn ($query) => $query->where('meta_onboarding_session_id', $onboardingSessionId),
                    fn ($query) => $query->whereNull('meta_onboarding_session_id')
                )
                ->first();
        }

        if ($attempt && $attempt->isTerminal()) {
            return $attempt;
        }

        if ($attempt) {
            return $this->finish($attempt, $status, $attributes);
        }

        $payload = $this->payload($attributes);

        return MetaSignupAttempt::create(array_merge($payload, [
            'user_id' => $userId,
            'meta_onboarding_session_id' => $onboardingSessionId,
            'flow' => $flow,
            'status' => $status,
            'started_at' => now(),
            'finished_at' => now(),
        ]));
    }

    public function finish(MetaSignupAttempt $attempt, string $status, array $attributes = []): MetaSignupAttempt
    {
        if ($attempt->isTerminal()) {
            return $attempt;
        }

        $payload = $this->payload($attributes);
        $context = Arr::pull($payload, 'context', null);

        $attempt->fill(array_merge($payload, [
            'status' => $status,
            'started_at' => $attempt->started_at ?: now(),
            'finished_at' => now(),
        ]));

        if ($context !== null) {
            $attempt->context = $this->mergeContext($attempt->context, $context);
        }

        $attempt->save();

        return $attempt;
    }

    protected function payload(array $attributes): array
    {
        $payload = [];

        foreach (['event', 'onboarding_type', 'waba_id', 'phone_number_id', 'error_message'] as $key) {
            if (array_key_exists($key, $attributes)) {
                $payload[$key] = $attributes[$key];
            }
        }

        if (array_key_exists('context', $attributes) && is_array($attributes['context'])) {
            $payload['context'] = $this->sanitizeContext($attributes['context']);
        }

        return $payload;
    }

    protected function mergeContext($existing, array $incoming): array
    {
        return array_merge(is_array($existing) ? $existing : [], $this->sanitizeContext($incoming));
    }

    protected function sanitizeContext(array $context, int $depth = 0): array
    {
        if ($depth > 4) {
            return [];
        }

        $blocked = ['code', 'access_token', 'token', 'secret', 'password', 'authorization', 'app_secret'];
        $clean = [];

        foreach ($context as $key => $value) {
            $key = (string) $key;
            $lower = strtolower($key);
            foreach ($blocked as $needle) {
                if (str_contains($lower, $needle)) {
                    continue 2;
                }
            }

            if (is_array($value)) {
                $clean[$key] = $this->sanitizeContext($value, $depth + 1);
            } elseif (is_scalar($value) || $value === null) {
                $clean[$key] = is_string($value) && strlen($value) > 500 ? substr($value, 0, 500) : $value;
            }
        }

        return $clean;
    }
}
