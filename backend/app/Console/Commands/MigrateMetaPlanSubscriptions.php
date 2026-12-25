<?php

namespace App\Console\Commands;

use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use App\Services\SubscriptionService;
use Illuminate\Console\Command;

class MigrateMetaPlanSubscriptions extends Command
{
    protected $signature = 'subscriptions:migrate-meta-plans {--apply : Apply the migration instead of only reporting it}';
    protected $description = 'Move legacy message credits to user wallets and map valid legacy subscriptions to the Meta plans';

    public function handle(SubscriptionService $subscriptions): int
    {
        $apply = (bool) $this->option('apply');
        $legacySlugs = ['starter', 'starter-yearly', 'pro', 'pro-yearly', 'business', 'business-yearly', 'partners', 'partners-yearly', 'basic'];
        $recurringLegacy = ['business', 'business-yearly', 'partners', 'partners-yearly'];
        $target = Plan::where('slug', 'meta-business')->first();

        if (!$target) {
            $this->error('meta-business plan does not exist. Run PlanSeeder first.');
            return self::FAILURE;
        }

        $summary = [
            'users' => 0,
            'expired_rows' => 0,
            'wallets_credited' => 0,
            'credits_moved' => 0,
            'subscriptions_mapped' => 0,
            'legacy_expired' => 0,
            'users_synced' => 0,
        ];

        foreach (User::orderBy('id')->cursor() as $user) {
            $summary['users']++;
            $now = now();

            $expiredRows = Subscription::where('user_id', $user->id)
                ->where('status', Subscription::STATUS_ACTIVE)
                ->whereNotNull('ends_at')
                ->where('ends_at', '<=', $now)
                ->get();

            $summary['expired_rows'] += $expiredRows->count();
            if ($apply) {
                foreach ($expiredRows as $row) {
                    $row->update(['status' => Subscription::STATUS_EXPIRED]);
                }
            }

            $valid = Subscription::with('plan')
                ->where('user_id', $user->id)
                ->where('status', Subscription::STATUS_ACTIVE)
                ->where('starts_at', '<=', $now)
                ->where(function ($q) use ($now) {
                    $q->whereNull('ends_at')->orWhere('ends_at', '>', $now);
                })
                ->get();

            $creditSources = $valid->filter(function ($subscription) use ($legacySlugs) {
                if ((int) $subscription->messages_remaining <= 0) {
                    return false;
                }
                if (!empty($subscription->metadata['wallet_migrated_at'])) {
                    return false;
                }
                return (bool) ($subscription->plan?->is_free) || in_array($subscription->plan?->slug, $legacySlugs, true);
            })->values();

            $credit = (int) ($creditSources->max('messages_remaining') ?? 0);
            if ($credit > 0) {
                $summary['wallets_credited']++;
                $summary['credits_moved'] += $credit;

                if ($apply) {
                    $user->increment('messages_balance', $credit);
                    foreach ($creditSources as $source) {
                        $metadata = $source->metadata ?? [];
                        $metadata['wallet_migrated_at'] = now()->toIso8601String();
                        $metadata['wallet_migrated_amount'] = $credit;
                        $source->update(['metadata' => $metadata]);
                    }
                }
            }

            foreach ($valid as $subscription) {
                $slug = $subscription->plan?->slug;
                if (!in_array($slug, $legacySlugs, true)) {
                    continue;
                }

                if (in_array($slug, $recurringLegacy, true) && $subscription->ends_at && $subscription->ends_at > $now) {
                    $summary['subscriptions_mapped']++;
                    if ($apply) {
                        $subscription->update([
                            'plan_id' => $target->id,
                            'meta_numbers_limit' => $target->meta_numbers_limit,
                            'telegram_enabled' => $target->telegram_enabled,
                            'messages_limit' => 0,
                            'messages_remaining' => 0,
                        ]);
                    }
                } else {
                    $summary['legacy_expired']++;
                    if ($apply) {
                        $subscription->update([
                            'status' => Subscription::STATUS_EXPIRED,
                            'ends_at' => $now,
                            'messages_remaining' => 0,
                        ]);
                    }
                }
            }

            if ($apply) {
                Subscription::where('user_id', $user->id)
                    ->where('status', Subscription::STATUS_ACTIVE)
                    ->update([
                        'messages_limit' => 0,
                        'messages_remaining' => 0,
                    ]);

                $active = $subscriptions->getOrCreateActiveSubscription($user->fresh());
                $user->update([
                    'subscription_plan' => $active->plan?->slug ?? 'free',
                    'subscription_status' => $active->status,
                ]);
                $summary['users_synced']++;
            }
        }

        $this->info(($apply ? 'Applied' : 'Dry run') . ': ' . json_encode($summary, JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }
}
