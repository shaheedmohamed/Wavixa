<?php

namespace App\Modules\MetaTest\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class MetaTestOrderConfirmation extends Model
{
    public const STATUS_PENDING = 'pending';
    public const STATUS_CONFIRMED = 'confirmed';
    public const STATUS_CANCELLED = 'cancelled';
    public const STATUS_FAILED = 'failed';

    protected $table = 'meta_test_order_confirmations';

    protected $fillable = [
        'user_id',
        'api_key_id',
        'phone_number_id',
        'token',
        'order_ref',
        'customer_phone',
        'message_id',
        'meta_message_id',
        'summary',
        'status',
        'reply_text',
        'responded_at',
        'callback_url',
        'callback_secret',
        'callback_attempts',
        'callback_status',
        'callback_sent_at',
    ];

    protected $casts = [
        'summary' => 'array',
        'responded_at' => 'datetime',
        'callback_sent_at' => 'datetime',
    ];

    protected $hidden = [
        'callback_secret',
    ];

    public function phoneNumber(): BelongsTo
    {
        return $this->belongsTo(MetaTestPhoneNumber::class, 'phone_number_id');
    }
}
