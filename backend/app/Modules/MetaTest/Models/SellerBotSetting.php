<?php

namespace App\Modules\MetaTest\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SellerBotSetting extends Model
{
    public const MODE_STORE = 'store';
    public const MODE_PLATFORM = 'platform';

    protected $table = 'seller_bot_settings';

    protected $fillable = [
        'user_id',
        'phone_number_id',
        'is_enabled',
        'bot_mode',
        'ai_model',
        'persona',
        'store_base_url',
        'store_api_key',
        'store_slug',
        'store_name',
        'store_products_path',
        'store_order_path',
        'store_quote_path',
        'store_auth_mode',
        'currency',
        'required_fields',
        'context_limit',
        'human_pause_minutes',
        'guard_exempt_phones',
        'owner_notify_phone',
        'upsell_enabled',
    ];

    protected $casts = [
        'is_enabled' => 'boolean',
        'upsell_enabled' => 'boolean',
        'required_fields' => 'array',
        'context_limit' => 'integer',
        'guard_exempt_phones' => 'array',
    ];

    protected $hidden = [
        'store_api_key',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function phone(): BelongsTo
    {
        return $this->belongsTo(MetaTestPhoneNumber::class, 'phone_number_id');
    }

    /** Fields the bot must collect before it may ask for order confirmation. */
    public function requiredFields(): array
    {
        $fields = $this->required_fields;
        return is_array($fields) && count($fields) ? $fields : ['name', 'address'];
    }
}
