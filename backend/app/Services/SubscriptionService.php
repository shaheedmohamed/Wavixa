<?php

namespace App\Services;

use App\Models\Invoice;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Transaction;
use App\Models\User;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use Carbon\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class SubscriptionService
{
    /**
     * Get the user's active subscription or create a free plan subscription.
     */
    public function getOrCreateActiveSubscription(User $user): Subscription
    {
        $subscriptions = Subscription::forUser($user->id)
            ->active()
            ->with('plan')
            ->get();

        $subscription = $subscriptions
            ->filter(fn ($item) => !(bool) ($item->plan?->is_free ?? true))
            ->sortByDesc('starts_at')
            ->first()
            ?? $subscriptions->sortByDesc('starts_at')->first();

        if ($subscription) {
            return $subscription;
        }

        return $this->assignFreePlan($user);
    }

    /**
     * Assign the free plan to a user.
     */
    public function assignFreePlan(User $user): Subscription
    {
        $plan = Plan::where('slug', 'free')->active()->first();

        if (!$plan) {
            $plan = Plan::active()->where('is_free', true)->first();
        }

        if (!$plan) {
            throw new \Exception('No free plan configured.');
        }

        return DB::transaction(function () use ($user, $plan) {
            $subscription = Subscription::create([
                'user_id' => $user->id,
                'plan_id' => $plan->id,
                'status' => Subscription::STATUS_ACTIVE,
                'messages_limit' => $plan->messages_limit,
                'sessions_limit' => $plan->sessions_limit,
                'meta_numbers_limit' => $plan->meta_numbers_limit,
                'telegram_enabled' => $plan->telegram_enabled,
                'messages_used' => 0,
                'messages_remaining' => $plan->messages_limit,
                'starts_at' => now(),
                'ends_at' => null,
                'renews_at' => null,
            ]);

            $transaction = Transaction::create([
                'user_id' => $user->id,
                'subscription_id' => $subscription->id,
                'plan_id' => $plan->id,
                'type' => Transaction::TYPE_SUBSCRIPTION,
                'amount' => 0,
                'currency' => $plan->currency,
                'status' => Transaction::STATUS_COMPLETED,
                'payment_method' => 'free',
                'description' => 'Free plan subscription',
            ]);

            Invoice::create([
                'user_id' => $user->id,
                'subscription_id' => $subscription->id,
                'transaction_id' => $transaction->id,
                'invoice_number' => Invoice::generateNumber(),
                'amount' => 0,
                'currency' => $plan->currency,
                'status' => Invoice::STATUS_PAID,
                'due_date' => now(),
                'paid_at' => now(),
                'items' => [
                    [
                        'description' => $plan->name . ' Plan',
                        'quantity' => 1,
                        'amount' => 0,
                    ],
                ],
                'notes' => 'Free plan subscription invoice',
            ]);

            return $subscription;
        });
    }

    /**
     * Check if the user has an active subscription with remaining messages.
     */
    public function hasRemainingMessages(User $user): bool
    {
        if ($user->is_admin) {
            return true;
        }

        return (int) $user->messages_balance > 0;
    }

    /**
     * Get remaining message count for a user.
     */
    public function getRemainingMessages(User $user): int
    {
        if ($user->is_admin) {
            return max(1, (int) $user->messages_balance);
        }

        return max(0, (int) $user->messages_balance);
    }

    /**
     * Get usage stats for a user.
     */
    public function getUsageStats(User $user): array
    {
        $subscription = $this->getOrCreateActiveSubscription($user);
        $balance = $this->getRemainingMessages($user);

        return [
            'subscription_id' => $subscription->id,
            'plan' => [
                'id' => $subscription->plan->id,
                'name' => $subscription->plan->name,
                'slug' => $subscription->plan->slug,
                'price' => (float) $subscription->plan->price,
                'currency' => $subscription->plan->currency,
                'messages_limit' => 0,
                'meta_numbers_limit' => (int) ($subscription->meta_numbers_limit ?? $subscription->plan->meta_numbers_limit),
                'telegram_enabled' => (bool) ($subscription->telegram_enabled ?? $subscription->plan->telegram_enabled),
            ],
            'status' => $subscription->status,
            'messages_limit' => $balance,
            'sessions_limit' => $subscription->sessions_limit,
            'meta_numbers_limit' => $this->metaNumberLimit($user),
            'telegram_enabled' => $this->allowsTelegram($user),
            'platform_access' => $this->hasPlatformAccess($user),
            'message_balance' => $balance,
            'messages_used' => 0,
            'messages_remaining' => $balance,
            'usage_percentage' => 0,
            'starts_at' => $subscription->starts_at,
            'ends_at' => $subscription->ends_at,
            'days_remaining' => $subscription->days_remaining,
        ];
    }

    /**
     * Consume one message from the user's active subscription.
     * Returns the remaining messages count, or null on failure.
     */
    public function consumeMessage(User $user): ?int
    {
        if ($user->is_admin) {
            return max(1, (int) $user->messages_balance);
        }

        return DB::transaction(function () use ($user) {
            $lockedUser = User::where('id', $user->id)->lockForUpdate()->first();

            if (!$lockedUser || (int) $lockedUser->messages_balance <= 0) {
                return null;
            }

            $lockedUser->decrement('messages_balance');

            return (int) $lockedUser->fresh()->messages_balance;
        });
    }

    /**
     * Refund a message credit when a message fails to send.
     */
    public function refundMessage(User $user): bool
    {
        if ($user->is_admin) {
            return true;
        }

        return DB::transaction(function () use ($user) {
            $lockedUser = User::where('id', $user->id)->lockForUpdate()->first();

            if (!$lockedUser) {
                return false;
            }

            $lockedUser->increment('messages_balance');

            return true;
        });
    }

    public function isOutOfCredits(User $user): bool
    {
        return !$this->hasRemainingMessages($user);
    }

    public function decrementMessages(User $user): ?int
    {
        return $this->consumeMessage($user);
    }

    /**
     * Send a WhatsApp notification when the user's balance is depleted.
     */
    public function sendLowBalanceNotification(User $user): void
    {
        if (empty($user->phone_number)) {
            return;
        }

        if (!Cache::add('meta-low-balance-notified:' . $user->id, true, now()->addHours(24))) {
            return;
        }

        SystemWhatsAppService::sendBalanceDepleted($user);
    }

    public function metaNumberLimit(User $user): int
    {
        if ($user->is_admin) {
            return 999999;
        }

        $subscription = $this->getOrCreateActiveSubscription($user);

        return max(1, (int) ($subscription->meta_numbers_limit ?? $subscription->plan?->meta_numbers_limit ?? 1));
    }

    public function allowsTelegram(User $user): bool
    {
        if ($user->is_admin) {
            return true;
        }

        $subscription = $this->getOrCreateActiveSubscription($user);

        return (bool) ($subscription->telegram_enabled ?? $subscription->plan?->telegram_enabled ?? false);
    }

    public function hasPlatformAccess(User $user): bool
    {
        if ($user->is_admin) {
            return true;
        }

        $subscription = $this->getOrCreateActiveSubscription($user);

        $slug = $subscription->plan?->slug;

        return $subscription->isActive() && in_array($slug, ['meta-basic', 'meta-growth', 'meta-business'], true);
    }

    public function allowedMetaPhoneNumberIds(User $user): array
    {
        if ($user->is_admin) {
            return MetaTestPhoneNumber::where('user_id', $user->id)->pluck('id')->map(fn ($id) => (int) $id)->all();
        }

        return MetaTestPhoneNumber::where('user_id', $user->id)
            ->orderBy('id')
            ->limit($this->metaNumberLimit($user))
            ->pluck('id')
            ->map(fn ($id) => (int) $id)
            ->all();
    }

    public function isMetaPhoneNumberAllowed(User $user, int $phoneNumberId): bool
    {
        if ($user->is_admin) {
            return true;
        }

        return in_array($phoneNumberId, $this->allowedMetaPhoneNumberIds($user), true);
    }

    /**
     * Subscribe a user to a plan (add message credits to active subscription).
     */
    public function subscribeToPlan(User $user, Plan $plan, array $paymentData = []): Subscription
    {
        return DB::transaction(function () use ($user, $plan, $paymentData) {
            $currentSubscriptions = Subscription::forUser($user->id)
                ->active()
                ->with('plan')
                ->get();
            $currentSubscription = $currentSubscriptions
                ->filter(fn ($item) => !(bool) ($item->plan?->is_free ?? true))
                ->sortByDesc('starts_at')
                ->first()
                ?? $currentSubscriptions->sortByDesc('starts_at')->first();

            $isRecurring = in_array($plan->interval, [Plan::INTERVAL_MONTH, Plan::INTERVAL_YEAR], true);

            $nextEndsAt = match ($plan->interval) {
                Plan::INTERVAL_MONTH => now()->addMonth(),
                Plan::INTERVAL_YEAR => now()->addYear(),
                default => null,
            };

            $renewsAt = $nextEndsAt;

            $type = Transaction::TYPE_SUBSCRIPTION;

            if ($currentSubscription) {
                if ($isRecurring && $currentSubscription->plan_id === $plan->id) {
                    // Same recurring plan: extend the period and reset the monthly/yearly quota
                    $baseEndDate = $currentSubscription->ends_at && $currentSubscription->ends_at > now()
                        ? $currentSubscription->ends_at
                        : now();

                    $newEndsAt = $plan->interval === Plan::INTERVAL_YEAR
                        ? $baseEndDate->copy()->addYear()
                        : $baseEndDate->copy()->addMonth();

                    $currentSubscription->update([
                        'plan_id' => $plan->id,
                        'messages_limit' => $plan->messages_limit,
                        'sessions_limit' => $plan->sessions_limit,
                        'meta_numbers_limit' => $plan->meta_numbers_limit,
                        'telegram_enabled' => $plan->telegram_enabled,
                        'messages_used' => 0,
                        'messages_remaining' => $plan->messages_limit,
                        'ends_at' => $newEndsAt,
                        'renews_at' => $newEndsAt,
                    ]);

                    $type = Transaction::TYPE_RENEWAL;
                    $subscription = $currentSubscription;
                } else {
                    if (!(bool) ($currentSubscription->plan?->is_free ?? false)) {
                        $this->expireSubscription($currentSubscription);
                    }

                    $subscription = Subscription::create([
                        'user_id' => $user->id,
                        'plan_id' => $plan->id,
                        'status' => Subscription::STATUS_ACTIVE,
                        'messages_limit' => $plan->messages_limit,
                        'sessions_limit' => $plan->sessions_limit,
                        'meta_numbers_limit' => $plan->meta_numbers_limit,
                        'telegram_enabled' => $plan->telegram_enabled,
                        'messages_used' => 0,
                        'messages_remaining' => $plan->messages_limit,
                        'starts_at' => now(),
                        'ends_at' => $nextEndsAt,
                        'renews_at' => $renewsAt,
                        'payment_method' => $paymentData['payment_method'] ?? 'mock',
                        'transaction_id' => $paymentData['transaction_id'] ?? null,
                    ]);

                    $type = $currentSubscription->plan_id === $plan->id
                        ? Transaction::TYPE_RENEWAL
                        : Transaction::TYPE_UPGRADE;
                }
            } else {
                $subscription = Subscription::create([
                    'user_id' => $user->id,
                    'plan_id' => $plan->id,
                    'status' => Subscription::STATUS_ACTIVE,
                    'messages_limit' => $plan->messages_limit,
                    'sessions_limit' => $plan->sessions_limit,
                    'meta_numbers_limit' => $plan->meta_numbers_limit,
                    'telegram_enabled' => $plan->telegram_enabled,
                    'messages_used' => 0,
                    'messages_remaining' => $plan->messages_limit,
                    'starts_at' => now(),
                    'ends_at' => $nextEndsAt,
                    'renews_at' => $renewsAt,
                    'payment_method' => $paymentData['payment_method'] ?? 'mock',
                    'transaction_id' => $paymentData['transaction_id'] ?? null,
                ]);
            }

            $transaction = $this->createTransaction(
                $user,
                $plan,
                $subscription,
                $type,
                $plan->price,
                $paymentData
            );

            $this->createInvoice($user, $plan, $subscription, $transaction, $plan->price);

            $user->update([
                'subscription_plan' => $plan->slug,
                'subscription_status' => $subscription->status,
            ]);

            return $subscription;
        });
    }

    /**
     * Add message credits to the user's active subscription (same as purchase).
     */
    public function upgrade(User $user, Plan $newPlan, array $paymentData = []): Subscription
    {
        return $this->subscribeToPlan($user, $newPlan, array_merge($paymentData, [
            'type' => Transaction::TYPE_UPGRADE,
        ]));
    }

    /**
     * Add more message credits to the current subscription (same plan).
     */
    public function renew(User $user, Subscription $subscription, array $paymentData = []): Subscription
    {
        $plan = $subscription->plan;

        return $this->subscribeToPlan($user, $plan, array_merge($paymentData, [
            'type' => Transaction::TYPE_RENEWAL,
        ]));
    }

    /**
     * Cancel a subscription (mark as cancelled, credits remain usable).
     */
    public function cancel(User $user, Subscription $subscription): Subscription
    {
        if ($subscription->user_id !== $user->id) {
            throw new \Exception('Unauthorized subscription.');
        }

        $subscription->update([
            'status' => Subscription::STATUS_CANCELLED,
            'cancelled_at' => now(),
        ]);

        $user->update([
            'subscription_status' => Subscription::STATUS_CANCELLED,
        ]);

        return $subscription;
    }

    /**
     * Expire a subscription (used internally when replacing it).
     */
    public function expireSubscription(Subscription $subscription): void
    {
        $subscription->update([
            'status' => Subscription::STATUS_EXPIRED,
            'ends_at' => $subscription->ends_at ? min($subscription->ends_at, now()) : now(),
        ]);
    }

    /**
     * Create a transaction record.
     */
    private function createTransaction(
        User $user,
        Plan $plan,
        Subscription $subscription,
        string $type,
        float $amount,
        array $paymentData = []
    ): Transaction {
        $paymentMethod = $paymentData['payment_method'] ?? 'mock';
        $gatewayTransactionId = $paymentData['gateway_transaction_id'] ?? 'txn_' . Str::random(12);

        $transaction = Transaction::create([
            'user_id' => $user->id,
            'subscription_id' => $subscription->id,
            'plan_id' => $plan->id,
            'type' => $type,
            'amount' => $amount,
            'currency' => $plan->currency,
            'status' => Transaction::STATUS_COMPLETED,
            'payment_method' => $paymentMethod,
            'gateway_transaction_id' => $gatewayTransactionId,
            'gateway_response' => $paymentData['gateway_response'] ?? null,
            'description' => ucfirst($type) . ' to ' . $plan->name,
        ]);

        $subscription->update(['transaction_id' => $gatewayTransactionId]);

        return $transaction;
    }

    /**
     * Create an invoice record.
     */
    private function createInvoice(
        User $user,
        Plan $plan,
        Subscription $subscription,
        Transaction $transaction,
        float $amount
    ): Invoice {
        return Invoice::create([
            'user_id' => $user->id,
            'subscription_id' => $subscription->id,
            'transaction_id' => $transaction->id,
            'invoice_number' => Invoice::generateNumber(),
            'amount' => $amount,
            'currency' => $plan->currency,
            'status' => Invoice::STATUS_PAID,
            'due_date' => $subscription->starts_at,
            'paid_at' => now(),
            'items' => [
                [
                    'description' => $plan->name . ' Plan',
                    'quantity' => 1,
                    'amount' => $amount,
                ],
            ],
            'notes' => 'Invoice for ' . $transaction->description,
        ]);
    }
}
