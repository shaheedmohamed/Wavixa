<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->unsignedInteger('meta_numbers_limit')->default(1)->after('sessions_limit');
            $table->boolean('telegram_enabled')->default(false)->after('meta_numbers_limit');
        });

        Schema::table('subscriptions', function (Blueprint $table) {
            $table->unsignedInteger('meta_numbers_limit')->default(1)->after('sessions_limit');
            $table->boolean('telegram_enabled')->default(false)->after('meta_numbers_limit');
        });
    }

    public function down(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->dropColumn(['meta_numbers_limit', 'telegram_enabled']);
        });

        Schema::table('subscriptions', function (Blueprint $table) {
            $table->dropColumn(['meta_numbers_limit', 'telegram_enabled']);
        });
    }
};
