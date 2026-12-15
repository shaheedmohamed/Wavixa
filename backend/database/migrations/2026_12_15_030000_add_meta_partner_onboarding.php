<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Partner onboarding: API keys can mint hosted Embedded-Signup links so
     * external partners register their customers' numbers on our official
     * Meta app — the Cloud-API mirror of engine remote pairing.
     */
    public function up(): void
    {
        Schema::table('api_keys', function (Blueprint $table) {
            $table->boolean('allow_meta_onboarding')->default(false)->after('remote_pairing_limit');
            $table->unsignedInteger('meta_onboarding_limit')->default(3)->after('allow_meta_onboarding');
        });

        Schema::table('meta_test_phone_numbers', function (Blueprint $table) {
            $table->foreignId('api_key_id')->nullable()->after('user_id')
                ->constrained('api_keys')->nullOnDelete();
            $table->index('api_key_id');
        });

        Schema::create('meta_onboarding_sessions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->foreignId('api_key_id')->constrained('api_keys')->onDelete('cascade');
            $table->string('token', 64)->unique();
            $table->string('status')->default('pending')->index(); // pending|completed|expired|cancelled|failed
            $table->string('label')->nullable();
            $table->foreignId('meta_phone_number_id')->nullable()
                ->constrained('meta_test_phone_numbers')->nullOnDelete();
            $table->string('waba_id')->nullable();
            $table->string('phone_number_id')->nullable();
            $table->string('display_number')->nullable();
            $table->string('error_message')->nullable();
            $table->timestamp('completed_at')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('meta_onboarding_sessions');
        Schema::table('meta_test_phone_numbers', function (Blueprint $table) {
            $table->dropConstrainedForeignId('api_key_id');
        });
        Schema::table('api_keys', function (Blueprint $table) {
            $table->dropColumn(['allow_meta_onboarding', 'meta_onboarding_limit']);
        });
    }
};
