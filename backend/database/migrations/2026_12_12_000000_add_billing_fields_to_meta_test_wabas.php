<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Admin-visible billing state for each WABA: whether Meta reports a payment
 * method attached (primary_funding_id), the synced monthly spend, an instant
 * local billable-message counter, and owner-configured send limits.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('meta_test_wabas', function (Blueprint $table) {
            $table->string('payment_status', 20)->nullable()->after('status');
            $table->string('payment_method_detail', 60)->nullable()->after('payment_status');
            $table->timestamp('payment_checked_at')->nullable()->after('payment_method_detail');

            $table->string('billing_period', 7)->nullable()->after('payment_checked_at');
            $table->unsignedInteger('period_billable_messages')->default(0)->after('billing_period');
            $table->decimal('period_spend_estimate', 12, 4)->default(0)->after('period_billable_messages');
            $table->decimal('period_spend_amount', 12, 4)->default(0)->after('period_spend_estimate');
            $table->string('period_spend_currency', 8)->nullable()->after('period_spend_amount');
            $table->timestamp('period_spend_synced_at')->nullable()->after('period_spend_currency');

            $table->decimal('spend_limit_amount', 12, 4)->nullable()->after('period_spend_synced_at');
            $table->unsignedInteger('spend_limit_messages')->nullable()->after('spend_limit_amount');
            $table->timestamp('limit_hit_at')->nullable()->after('spend_limit_messages');
        });
    }

    public function down(): void
    {
        Schema::table('meta_test_wabas', function (Blueprint $table) {
            $table->dropColumn([
                'payment_status',
                'payment_method_detail',
                'payment_checked_at',
                'billing_period',
                'period_billable_messages',
                'period_spend_estimate',
                'period_spend_amount',
                'period_spend_currency',
                'period_spend_synced_at',
                'spend_limit_amount',
                'spend_limit_messages',
                'limit_hit_at',
            ]);
        });
    }
};
