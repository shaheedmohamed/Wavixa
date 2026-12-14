<?php

namespace App\Modules\MetaTest\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SellerBotCoachMessage extends Model
{
    protected $table = 'seller_bot_coach_messages';

    protected $fillable = [
        'user_id',
        'phone_number_id',
        'role',
        'content',
        'learned',
    ];

    protected $casts = [
        'learned' => 'array',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
