<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Multi-store («كل أكونت ليه بوت بياع لوحده») isolation: knowledge and
     * coach history must belong to a specific bot (Meta phone), not just the
     * user — one user can run several stores on several numbers. store_name
     * gives each bot its own brand name instead of the hardcoded «تريندات».
     */
    public function up(): void
    {
        Schema::table('seller_bot_knowledge', function (Blueprint $table) {
            $table->unsignedBigInteger('phone_number_id')->nullable()->after('user_id')->index();
        });
        Schema::table('seller_bot_coach_messages', function (Blueprint $table) {
            $table->unsignedBigInteger('phone_number_id')->nullable()->after('user_id')->index();
        });
        Schema::table('seller_bot_settings', function (Blueprint $table) {
            $table->string('store_name')->nullable()->after('store_slug');
        });
    }

    public function down(): void
    {
        Schema::table('seller_bot_knowledge', function (Blueprint $table) {
            $table->dropIndex(['phone_number_id']);
            $table->dropColumn('phone_number_id');
        });
        Schema::table('seller_bot_coach_messages', function (Blueprint $table) {
            $table->dropIndex(['phone_number_id']);
            $table->dropColumn('phone_number_id');
        });
        Schema::table('seller_bot_settings', function (Blueprint $table) {
            $table->dropColumn('store_name');
        });
    }
};
