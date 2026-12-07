<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('meta_test_order_confirmations', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id')->index();
            $table->unsignedBigInteger('api_key_id')->nullable()->index();
            $table->unsignedBigInteger('phone_number_id')->index();
            $table->string('token', 32)->unique();
            $table->string('order_ref')->index();
            $table->string('customer_phone', 32)->index();
            $table->unsignedBigInteger('message_id')->nullable();
            $table->string('meta_message_id')->nullable();
            $table->json('summary')->nullable();
            $table->string('status', 20)->default('pending')->index(); // pending|confirmed|cancelled|failed
            $table->string('reply_text')->nullable();
            $table->timestamp('responded_at')->nullable();
            $table->string('callback_url')->nullable();
            $table->string('callback_secret', 64);
            $table->unsignedSmallInteger('callback_attempts')->default(0);
            $table->string('callback_status')->nullable();
            $table->timestamp('callback_sent_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('meta_test_order_confirmations');
    }
};
