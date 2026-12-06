<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * «البياع» seller bot — ported from the CRM onto the official Meta Cloud
     * API path. The bot binds to a meta_test_phone_numbers row (not a
     * whatsapp_sessions row) and each contact thread is keyed by its wa_id
     * digits on seller_bot_conversations (Meta has no conversation table).
     */
    public function up(): void
    {
        Schema::create('seller_bot_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->foreignId('phone_number_id')->constrained('meta_test_phone_numbers')->onDelete('cascade');
            $table->boolean('is_enabled')->default(false);
            $table->string('ai_model')->nullable();
            $table->text('persona')->nullable();
            // SuqLive (متجر تريندات) read-only API wiring.
            $table->string('store_base_url')->nullable();
            $table->string('store_api_key')->nullable();
            $table->string('store_slug')->default('trendat');
            $table->string('store_products_path')->default('/api/bot/products');
            $table->string('store_order_path')->nullable();
            $table->string('store_quote_path')->nullable();
            $table->string('store_auth_mode')->default('bearer');
            $table->string('currency')->default('جنيه');
            $table->json('required_fields')->nullable();
            $table->unsignedSmallInteger('context_limit')->default(12);
            $table->unsignedSmallInteger('human_pause_minutes')->default(15);
            $table->json('guard_exempt_phones')->nullable();
            $table->boolean('upsell_enabled')->default(false);
            $table->timestamps();

            $table->unique(['user_id', 'phone_number_id']);
            $table->index('is_enabled');
        });

        Schema::create('seller_bot_knowledge', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->string('kind')->default('fact');
            $table->string('title');
            $table->text('content');
            $table->boolean('is_enabled')->default(true);
            $table->string('source')->default('manual');
            $table->timestamps();

            $table->index(['user_id', 'is_enabled']);
        });

        // Sales-funnel state machine per (Meta phone, contact wa_id) — also
        // carries the contact fields + ai_disabled_until that lived on
        // whatsapp_conversations in the CRM version.
        Schema::create('seller_bot_conversations', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->foreignId('phone_number_id')->constrained('meta_test_phone_numbers')->onDelete('cascade');
            $table->string('contact_jid');
            $table->string('contact_phone')->nullable();
            $table->string('contact_name')->nullable();
            $table->timestamp('ai_disabled_until')->nullable();
            $table->string('state')->default('idle');
            $table->json('collected')->nullable();
            $table->json('last_products')->nullable();
            $table->json('memory')->nullable();
            $table->unsignedBigInteger('last_incoming_id')->nullable();
            $table->unsignedBigInteger('active_order_id')->nullable();
            $table->boolean('text_fallback')->default(false);
            $table->timestamp('last_message_at')->nullable();
            $table->timestamps();

            $table->unique(['phone_number_id', 'contact_jid'], 'seller_bot_conv_unique');
            $table->index('state');
        });

        Schema::create('seller_bot_orders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->foreignId('phone_number_id')->constrained('meta_test_phone_numbers')->onDelete('cascade');
            $table->unsignedBigInteger('conversation_id')->nullable();
            $table->string('customer_jid');
            $table->string('customer_phone')->nullable();
            $table->string('customer_name')->nullable();
            $table->text('address')->nullable();
            $table->text('notes')->nullable();
            $table->json('items')->nullable();
            $table->decimal('total', 10, 2)->nullable();
            $table->string('currency')->default('جنيه');
            $table->string('status')->default('pending_confirmation');
            $table->string('store_order_id')->nullable();
            $table->json('store_response')->nullable();
            $table->string('cancel_reason')->nullable();
            $table->unsignedBigInteger('confirm_message_id')->nullable();
            $table->timestamp('confirmed_at')->nullable();
            $table->timestamp('upsell_sent_at')->nullable();
            $table->timestamp('cancelled_at')->nullable();
            $table->timestamps();

            $table->index(['phone_number_id', 'status']);
            $table->index('conversation_id');
        });

        Schema::create('seller_bot_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->foreignId('phone_number_id')->nullable()->constrained('meta_test_phone_numbers')->onDelete('set null');
            $table->unsignedBigInteger('conversation_id')->nullable();
            $table->unsignedBigInteger('incoming_message_id')->nullable();
            $table->string('event');
            $table->text('detail')->nullable();
            $table->string('ai_model')->nullable();
            $table->unsignedInteger('tokens_in')->nullable();
            $table->unsignedInteger('tokens_out')->nullable();
            $table->timestamps();

            $table->index(['phone_number_id', 'created_at']);
        });

        Schema::create('seller_bot_coach_messages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->string('role');
            $table->text('content');
            $table->json('learned')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
        });

        // Local mirror of the store catalog — the store's strict `q` search
        // misses colloquial product names, so the bot token-matches this copy.
        Schema::create('seller_bot_products', function (Blueprint $table) {
            $table->id();
            $table->foreignId('seller_bot_setting_id')->constrained('seller_bot_settings')->cascadeOnDelete();
            $table->string('product_id', 64);
            $table->string('name', 500);
            $table->string('name_search', 500)->nullable();
            $table->decimal('price', 12, 2)->nullable();
            $table->decimal('old_price', 12, 2)->nullable();
            $table->integer('stock')->nullable();
            $table->decimal('shipping_fee', 12, 2)->nullable();
            $table->text('description')->nullable();
            $table->string('image', 1000)->nullable();
            $table->string('url', 1000)->nullable();
            $table->string('landing_url', 1000)->nullable();
            $table->string('category', 255)->nullable();
            $table->json('offers')->nullable();
            $table->timestamp('synced_at')->nullable();
            $table->timestamps();

            $table->unique(['seller_bot_setting_id', 'product_id'], 'sbp_setting_product_unique');
            $table->index('seller_bot_setting_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('seller_bot_products');
        Schema::dropIfExists('seller_bot_coach_messages');
        Schema::dropIfExists('seller_bot_logs');
        Schema::dropIfExists('seller_bot_orders');
        Schema::dropIfExists('seller_bot_conversations');
        Schema::dropIfExists('seller_bot_knowledge');
        Schema::dropIfExists('seller_bot_settings');
    }
};
