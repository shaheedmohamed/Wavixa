<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('meta_test_events', function (Blueprint $table) {
            $table->string('dedupe_key')->nullable()->index()->after('meta_message_id');
        });
    }

    public function down(): void
    {
        Schema::table('meta_test_events', function (Blueprint $table) {
            $table->dropIndex(['dedupe_key']);
            $table->dropColumn('dedupe_key');
        });
    }
};
