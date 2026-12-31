<?php

namespace App\Modules\MetaTest\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class MetaSignupAttempt extends Model
{
    protected $table = 'meta_signup_attempts';

    public const FLOW_EMBEDDED_SIGNUP = 'embedded_signup';
    public const FLOW_OAUTH_REDIRECT = 'oauth_redirect';
    public const FLOW_PARTNER_HOSTED = 'partner_hosted';

    public const STATUS_STARTED = 'started';
    public const STATUS_CALLBACK_RECEIVED = 'callback_received';
    public const STATUS_CONNECTED = 'connected';
    public const STATUS_PENDING_META = 'pending_meta';
    public const STATUS_FAILED = 'failed';
    public const STATUS_CANCELLED = 'cancelled';
    public const STATUS_DENIED = 'denied';

    protected $fillable = [
        'user_id',
        'meta_onboarding_session_id',
        'flow',
        'status',
        'event',
        'onboarding_type',
        'waba_id',
        'phone_number_id',
        'error_message',
        'context',
        'started_at',
        'finished_at',
    ];

    protected $casts = [
        'context' => 'array',
        'started_at' => 'datetime',
        'finished_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function onboardingSession(): BelongsTo
    {
        return $this->belongsTo(MetaOnboardingSession::class, 'meta_onboarding_session_id');
    }

    public function isTerminal(): bool
    {
        return in_array($this->status, [
            self::STATUS_CONNECTED,
            self::STATUS_PENDING_META,
            self::STATUS_FAILED,
            self::STATUS_CANCELLED,
            self::STATUS_DENIED,
        ], true);
    }
}
