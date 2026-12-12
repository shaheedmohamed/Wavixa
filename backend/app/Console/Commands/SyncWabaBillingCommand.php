<?php

namespace App\Console\Commands;

use App\Modules\MetaTest\Services\WabaBillingService;
use Illuminate\Console\Command;

class SyncWabaBillingCommand extends Command
{
    protected $signature = 'meta-test:sync-waba-billing';
    protected $description = 'Refresh payment-method state and monthly spend for every onboarded WABA';

    public function handle(WabaBillingService $billing): int
    {
        if (!config('meta.enabled')) {
            $this->error('Meta Test module is disabled.');
            return self::FAILURE;
        }

        $summary = $billing->syncAll();

        $this->info(sprintf(
            'Synced %d WABAs — payment status ok: %d, spend ok: %d, errors: %d',
            $summary['wabas'],
            $summary['payment_ok'],
            $summary['spend_ok'],
            $summary['errors']
        ));

        return self::SUCCESS;
    }
}
