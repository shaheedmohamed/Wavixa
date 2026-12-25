<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class ApiKey extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'whatsapp_session_id',
        'meta_phone_number_id',
        'allow_remote_pairing',
        'remote_pairing_limit',
        'allow_meta_onboarding',
        'meta_onboarding_limit',
        'name',
        'key',
        'prefix',
        'permissions',
        'last_used_at',
        'requests_count',
        'is_active',
        'expires_at',
        'webhook_url',
        'webhook_secret',
        'webhook_events',
        'allowed_ips',
        'rate_limit',
        'expiry_warning_sent_at',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'last_used_at' => 'datetime',
        'expires_at' => 'datetime',
        'expiry_warning_sent_at' => 'datetime',
        'requests_count' => 'integer',
        'permissions' => 'array',
        'allow_meta_onboarding' => 'boolean',
        'meta_onboarding_limit' => 'integer',
        'webhook_events' => 'array',
        'allowed_ips' => 'array',
        'rate_limit' => 'integer',
    ];

    protected $hidden = [
        'key',
        'webhook_secret',
    ];

    /**
     * Webhook event types a key can subscribe to.
     */
    public const WEBHOOK_EVENTS = [
        'message.received',
        'message.status',
    ];

    /**
     * Scope catalogue exposed to the dashboard. A key's `permissions` column
     * stores any subset of these; NULL/empty means unrestricted (legacy keys).
     */
    public const SCOPE_CATALOG = [
        'meta.read' => 'Read Meta numbers, templates, messages & usage',
        'meta.send' => 'Send Meta WhatsApp messages & templates',
        'meta.campaigns' => 'Create Meta bulk campaigns',
        'meta.order_confirmation' => 'Send & track order-confirmation cards',
        'meta.onboard' => 'Create Meta onboarding sessions for clients (partners)',
        'seller_bot' => 'Seller-bot dashboard access',
        'telegram' => 'Telegram messaging access',
        'messenger' => 'Messenger messaging access',
        'send_messages' => 'Legacy: send on any channel',
        'read_message_status' => 'Legacy: read message status',
        'read_sessions' => 'Legacy: read sessions',
        'read_balance' => 'Legacy: read balance/usage',
        'use_webhooks' => 'Legacy: webhook features',
        '*' => 'Full access',
    ];

    /**
     * Capability → acceptable permission tokens. The grants are deliberately
     * generous: live keys predate enforcement (e.g. `meta.send` alone must keep
     * reading templates/usage, legacy `send_messages` must keep sending).
     */
    private const SCOPE_GRANTS = [
        'meta.read' => ['meta.read', 'meta.send', 'meta.order_confirmation', 'meta.campaigns', 'meta.*', '*', 'send_messages', 'read_message_status', 'read_sessions', 'read_balance'],
        'meta.send' => ['meta.send', 'meta.*', '*', 'send_messages'],
        'meta.campaigns' => ['meta.campaigns', 'meta.send', 'meta.*', '*', 'send_messages'],
        'meta.order_confirmation' => ['meta.order_confirmation', 'meta.send', 'meta.*', '*', 'send_messages'],
        'meta.onboard' => ['meta.onboard', 'meta.*', '*'],
        'seller_bot.read' => ['seller_bot', 'meta.read', 'meta.send', 'meta.order_confirmation', 'meta.campaigns', 'meta.*', '*', 'send_messages', 'read_message_status', 'read_sessions', 'read_balance'],
        'seller_bot.write' => ['seller_bot', 'meta.send', 'meta.*', '*', 'send_messages'],
        'telegram.read' => ['telegram', 'meta.read', 'meta.send', 'meta.*', '*', 'send_messages', 'read_message_status', 'read_balance'],
        'telegram.write' => ['telegram', 'meta.send', 'meta.*', '*', 'send_messages'],
        'messenger.read' => ['messenger', 'meta.read', 'meta.send', 'meta.*', '*', 'send_messages', 'read_message_status', 'read_balance'],
        'messenger.write' => ['messenger', 'meta.send', 'meta.*', '*', 'send_messages'],
        'legacy.read' => ['send_messages', 'read_message_status', 'read_sessions', 'read_balance', 'use_webhooks', '*'],
        'legacy.send' => ['send_messages', '*'],
    ];

    /**
     * A NULL/empty permissions list keeps legacy unrestricted behaviour.
     * Otherwise at least one grant token must be present.
     */
    public function hasScope(string $capability): bool
    {
        $permissions = $this->permissions;

        if (empty($permissions) || !is_array($permissions)) {
            return true;
        }

        $accepted = self::SCOPE_GRANTS[$capability] ?? ['*'];

        return count(array_intersect($permissions, $accepted)) > 0;
    }

    /**
     * Empty allowed_ips = open. Otherwise exact-IP or CIDR match.
     */
    public function allowsIp(?string $ip): bool
    {
        $allowed = $this->allowed_ips;

        if (empty($allowed) || !is_array($allowed)) {
            return true;
        }

        if (!$ip) {
            return false;
        }

        return \Symfony\Component\HttpFoundation\IpUtils::checkIp($ip, $allowed);
    }

    /**
     * Empty webhook_events = subscribed to everything.
     */
    public function wantsEvent(string $event): bool
    {
        $events = $this->webhook_events;

        if (empty($events) || !is_array($events)) {
            return true;
        }

        return in_array($event, $events, true);
    }

    public function webhookDeliveries(): HasMany
    {
        return $this->hasMany(ApiKeyWebhookDelivery::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
    public function whatsappSession(): BelongsTo
    {
        return $this->belongsTo(WhatsAppSession::class);
    }

    public function metaPhoneNumber(): BelongsTo
    {
        return $this->belongsTo(\App\Modules\MetaTest\Models\MetaTestPhoneNumber::class, 'meta_phone_number_id');
    }

    public function logs(): HasMany
    {
        return $this->hasMany(ApiLog::class);
    }

    public function pairedSessions(): HasMany
    {
        return $this->hasMany(WhatsAppSession::class, 'api_key_id');
    }

    /**
     * Generate a new secure API key
     */
    public static function generateKey(): string
    {
        return 'wav_' . Str::random(48);
    }

    /**
     * Generate key prefix for display
     */
    public static function generatePrefix(string $key): string
    {
        return substr($key, 0, 12);
    }

    /**
     * Check if the API key is active and not expired
     */
    public function isUsable(): bool
    {
        if (!$this->is_active) {
            return false;
        }

        if ($this->expires_at && $this->expires_at->isPast()) {
            return false;
        }

        return true;
    }

    /**
     * Increment usage count and update last used timestamp
     */
    public function markUsed(): void
    {
        $this->increment('requests_count');
        $this->update(['last_used_at' => now()]);
    }
}
