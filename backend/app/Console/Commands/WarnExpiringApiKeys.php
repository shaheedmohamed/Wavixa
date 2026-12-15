<?php

namespace App\Console\Commands;

use App\Models\ApiKey;
use App\Services\EmailService;
use Illuminate\Console\Command;

/**
 * Emails each user once when an API key is 3 days from expiring.
 * `expiry_warning_sent_at` makes the run idempotent.
 */
class WarnExpiringApiKeys extends Command
{
    protected $signature = 'api-keys:warn-expiring {--days=3}';
    protected $description = 'Warn users by email about API keys that expire soon';

    public function handle(): int
    {
        $days = (int) $this->option('days');
        $email = resolve(EmailService::class);
        $sent = 0;

        ApiKey::where('is_active', true)
            ->whereNotNull('expires_at')
            ->whereNull('expiry_warning_sent_at')
            ->whereBetween('expires_at', [now(), now()->addDays($days)])
            ->with('user')
            ->chunkById(100, function ($keys) use ($email, $days, &$sent) {
                foreach ($keys as $key) {
                    if (!$key->user) {
                        continue;
                    }
                    $daysLeft = max(1, (int) now()->diffInDays($key->expires_at));
                    $result = $email->sendApiKeyExpiringSoon($key->user, $key, $daysLeft);
                    $key->update(['expiry_warning_sent_at' => now()]);
                    $sent += ($result['success'] ?? false) ? 1 : 0;
                }
            });

        $this->info("Sent {$sent} expiry warning(s).");

        return self::SUCCESS;
    }
}
