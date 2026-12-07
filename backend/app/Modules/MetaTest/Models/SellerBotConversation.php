<?php

namespace App\Modules\MetaTest\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Bot state + contact thread for one customer on one Meta phone number.
 * `contact_jid` holds the customer's wa_id digits (e.g. "201098503107") —
 * Meta has no conversation entity, so this row doubles as the thread peer:
 * it also carries ai_disabled_until (human takeover) which lived on
 * whatsapp_conversations in the CRM version.
 */
class SellerBotConversation extends Model
{
    protected $table = 'seller_bot_conversations';

    public const STATE_IDLE = 'idle';
    public const STATE_COLLECTING = 'collecting';
    public const STATE_AWAITING_CONFIRMATION = 'awaiting_confirmation';
    public const STATE_NEGOTIATING = 'negotiating';
    public const STATE_CONFIRMED = 'confirmed';

    protected $fillable = [
        'user_id',
        'phone_number_id',
        'contact_jid',
        'contact_phone',
        'contact_name',
        'ai_disabled_until',
        'state',
        'collected',
        'last_products',
        'memory',
        'last_incoming_id',
        'active_order_id',
        'text_fallback',
        'last_message_at',
    ];

    protected $casts = [
        'collected' => 'array',
        'last_products' => 'array',
        'memory' => 'array',
        'text_fallback' => 'boolean',
        'ai_disabled_until' => 'datetime',
        'last_message_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function phone(): BelongsTo
    {
        return $this->belongsTo(MetaTestPhoneNumber::class, 'phone_number_id');
    }

    public function activeOrder(): BelongsTo
    {
        return $this->belongsTo(SellerBotOrder::class, 'active_order_id');
    }

    public function orders(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(SellerBotOrder::class, 'conversation_id');
    }
}
