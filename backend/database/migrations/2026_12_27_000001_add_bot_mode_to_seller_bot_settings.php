<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Seller-bot operating mode. `store` is the original product/COD sales
     * flow; `platform` is the Wavixa service-sales flow (no catalog, no COD
     * order card, strict plan/knowledge grounding).
     */
    public function up(): void
    {
        Schema::table('seller_bot_settings', function (Blueprint $table) {
            $table->string('bot_mode', 40)->default('store')->after('is_enabled')->index();
        });
    }

    public function down(): void
    {
        Schema::table('seller_bot_settings', function (Blueprint $table) {
            $table->dropIndex(['bot_mode']);
            $table->dropColumn('bot_mode');
        });
    }
};
