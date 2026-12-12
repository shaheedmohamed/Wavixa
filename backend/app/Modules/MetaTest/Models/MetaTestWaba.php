<?php

namespace App\Modules\MetaTest\Models;

use App\Models\User;
use App\Modules\MetaTest\Exceptions\MetaTestApiException;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

class MetaTestWaba extends Model
{
    use HasFactory;

    public const PAYMENT_ATTACHED = 'attached';
    public const PAYMENT_NONE = 'none';
    public const PAYMENT_CREDIT_LINE = 'credit_line';
    public const PAYMENT_UNKNOWN = 'unknown';

    protected $table = 'meta_test_wabas';

    protected $fillable = [
        'user_id',
        'connection_id',
        'meta_waba_id',
        'name',
        'timezone',
        'currency',
        'status',
        'raw_data',
        'payment_status',
        'payment_method_detail',
        'payment_checked_at',
        'billing_period',
        'period_billable_messages',
        'period_spend_estimate',
        'period_spend_amount',
        'period_spend_currency',
        'period_spend_synced_at',
        'spend_limit_amount',
        'spend_limit_messages',
        'limit_hit_at',
    ];

    protected $casts = [
        'raw_data' => 'array',
        'payment_checked_at' => 'datetime',
        'period_billable_messages' => 'integer',
        'period_spend_estimate' => 'decimal:4',
        'period_spend_amount' => 'decimal:4',
        'period_spend_synced_at' => 'datetime',
        'spend_limit_amount' => 'decimal:4',
        'spend_limit_messages' => 'integer',
        'limit_hit_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function connection(): BelongsTo
    {
        return $this->belongsTo(MetaTestConnection::class, 'connection_id');
    }

    public function phoneNumbers(): HasMany
    {
        return $this->hasMany(MetaTestPhoneNumber::class, 'waba_id');
    }

    public function templates(): HasMany
    {
        return $this->hasMany(MetaTestTemplate::class, 'waba_id');
    }

    /**
     * Meta bills monthly; counters reset when the (UTC) month rolls over.
     */
    public static function currentBillingPeriod(): string
    {
        return Carbon::now('UTC')->format('Y-m');
    }

    /**
     * Reset the per-month counters when the stored period is stale.
     * Called lazily before every read/write of the counters.
     */
    public function ensureCurrentPeriod(): void
    {
        $period = static::currentBillingPeriod();

        if ($this->billing_period !== $period) {
            $this->forceFill([
                'billing_period' => $period,
                'period_billable_messages' => 0,
                'period_spend_estimate' => 0,
                'period_spend_amount' => 0,
                'limit_hit_at' => null,
            ])->save();
        }
    }

    /**
     * Instant local signal: a status webhook marked this message billable.
     * Also accumulates an estimated USD spend using config('meta.pricing_rates')
     * so the money limit can trip between pricing_analytics syncs.
     */
    public function recordBillableMessage(?string $category = null): void
    {
        $this->ensureCurrentPeriod();
        $this->increment('period_billable_messages');

        $rate = 0.0;
        if ($category) {
            $key = str_replace('-', '_', strtolower($category));
            $rate = (float) (config("meta.pricing_rates.{$key}") ?? 0);
        }
        if ($rate > 0) {
            $this->increment('period_spend_estimate', $rate);
        }
    }

    /**
     * Best available spend figure: Meta's synced amount once it lands, the
     * local per-message estimate in the meantime.
     */
    public function effectiveSpend(): float
    {
        return max((float) $this->period_spend_amount, (float) $this->period_spend_estimate);
    }

    /**
     * Hard stop used by the admin credit-limit feature: when either
     * configured limit is reached, every billable send is rejected.
     */
    public function isSpendBlocked(): bool
    {
        $this->ensureCurrentPeriod();

        if ($this->spend_limit_amount !== null
            && $this->effectiveSpend() >= (float) $this->spend_limit_amount) {
            return true;
        }

        if ($this->spend_limit_messages !== null
            && (int) $this->period_billable_messages >= (int) $this->spend_limit_messages) {
            return true;
        }

        return false;
    }

    /**
     * Throw when the spend limit tripped; stamps limit_hit_at once so the
     * admin page can show when the block started.
     */
    public function assertCanSend(): void
    {
        if (!$this->isSpendBlocked()) {
            return;
        }

        if ($this->limit_hit_at === null) {
            $this->forceFill(['limit_hit_at' => now()])->save();
        }

        throw new MetaTestApiException(
            'Sending is blocked: this WhatsApp Business Account reached its configured spend limit.',
            402
        );
    }

    /**
     * Clear the tripped flag once the admin lifts/raises the limits.
     */
    public function refreshLimitHitFlag(): void
    {
        if (!$this->isSpendBlocked() && $this->limit_hit_at !== null) {
            $this->forceFill(['limit_hit_at' => null])->save();
        }
    }
}
