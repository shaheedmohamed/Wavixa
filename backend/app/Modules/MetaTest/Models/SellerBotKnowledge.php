<?php

namespace App\Modules\MetaTest\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SellerBotKnowledge extends Model
{
    protected $table = 'seller_bot_knowledge';

    protected $fillable = [
        'user_id',
        'phone_number_id',
        'kind',
        'title',
        'content',
        'is_enabled',
        'source',
    ];

    protected $casts = [
        'is_enabled' => 'boolean',
    ];

    public const KINDS = ['fact', 'faq', 'policy', 'tactic', 'product'];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
