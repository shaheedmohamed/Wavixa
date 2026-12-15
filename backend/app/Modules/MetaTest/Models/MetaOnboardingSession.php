<?php

namespace App\Modules\MetaTest\Models;

use App\Models\ApiKey;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class MetaOnboardingSession extends Model
{
    protected $table = 'meta_onboarding_sessions';

    public const STATUS_PENDING = 'pending';
    public const STATUS_COMPLETED = 'completed';
    public const STATUS_EXPIRED = 'expired';
    public const STATUS_CANCELLED = 'cancelled';
    public const STATUS_FAILED = 'failed';

    protected $fillable = [
        'user_id',
        'api_key_id',
        'token',
        'status',
        'label',
        'meta_phone_number_id',
        'waba_id',
        'phone_number_id',
        'display_number',
        'error_message',
        'completed_at',
        'expires_at',
    ];

    protected $casts = [
        'completed_at' => 'datetime',
        'expires_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function apiKey(): BelongsTo
    {
        return $this->belongsTo(ApiKey::class);
    }

    public function phoneNumber(): BelongsTo
    {
        return $this->belongsTo(MetaTestPhoneNumber::class, 'meta_phone_number_id');
    }

    public function isUsable(): bool
    {
        if ($this->status !== self::STATUS_PENDING) {
            return false;
        }

        if ($this->expires_at && $this->expires_at->isPast()) {
            $this->update(['status' => self::STATUS_EXPIRED]);
            return false;
        }

        return true;
    }
}
