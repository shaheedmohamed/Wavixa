<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('api_keys', function (Blueprint $table) {
            $table->string('webhook_url', 500)->nullable()->after('expires_at');
            $table->string('webhook_secret', 64)->nullable()->after('webhook_url');
            $table->json('webhook_events')->nullable()->after('webhook_secret');
            $table->json('allowed_ips')->nullable()->after('webhook_events');
            $table->unsignedSmallInteger('rate_limit')->nullable()->after('allowed_ips');
            $table->timestamp('expiry_warning_sent_at')->nullable()->after('rate_limit');
        });

        Schema::create('api_key_webhook_deliveries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('api_key_id')->constrained('api_keys')->cascadeOnDelete();
            $table->string('event', 64)->index();
            $table->json('payload');
            $table->string('status', 16)->default('pending')->index();
            $table->unsignedTinyInteger('attempts')->default(0);
            $table->unsignedSmallInteger('response_code')->nullable();
            $table->text('error')->nullable();
            $table->timestamp('next_retry_at')->nullable()->index();
            $table->timestamp('delivered_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('api_key_webhook_deliveries');

        Schema::table('api_keys', function (Blueprint $table) {
            $table->dropColumn([
                'webhook_url',
                'webhook_secret',
                'webhook_events',
                'allowed_ips',
                'rate_limit',
                'expiry_warning_sent_at',
            ]);
        });
    }
};
