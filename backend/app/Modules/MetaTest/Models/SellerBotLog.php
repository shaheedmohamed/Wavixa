<?php

namespace App\Modules\MetaTest\Models;

use Illuminate\Database\Eloquent\Model;

class SellerBotLog extends Model
{
    protected $table = 'seller_bot_logs';

    protected $fillable = [
        'user_id',
        'phone_number_id',
        'conversation_id',
        'incoming_message_id',
        'event',
        'detail',
        'ai_model',
        'tokens_in',
        'tokens_out',
    ];
}
