<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('whatsapp_conversations', function (Blueprint $table) {
            // Peer online state pushed via <presence> stanzas (engine webhook).
            if (!Schema::hasColumn('whatsapp_conversations', 'presence')) {
                $table->string('presence', 20)->nullable();
            }
            if (!Schema::hasColumn('whatsapp_conversations', 'last_seen_at')) {
                $table->timestamp('last_seen_at')->nullable();
            }
        });
    }

    public function down(): void
    {
        Schema::table('whatsapp_conversations', function (Blueprint $table) {
            $table->dropColumn(['presence', 'last_seen_at']);
        });
    }
};
