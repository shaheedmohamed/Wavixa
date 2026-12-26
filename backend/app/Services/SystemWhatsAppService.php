<?php

namespace App\Services;

use App\Models\SystemSetting;
use App\Models\WhatsAppMessage;
use App\Models\WhatsAppSession;
use App\Models\User;
use App\Jobs\SendWhatsAppMessageJob;
use Illuminate\Support\Facades\Log;

class SystemWhatsAppService
{
    /**
     * Send a system WhatsApp message using the admin's connected device.
     */
    public static function sendMessage(string $to, string $text): bool
    {
        try {
            $senderPhone = self::configuredSenderPhone();
            if (!$senderPhone) {
                Log::error('SystemWhatsAppService: no system sender number configured');
                return false;
            }

            $sessions = self::senderSessions($senderPhone);

            if ($sessions->isEmpty()) {
                Log::error("SystemWhatsAppService: sender {$senderPhone} is not connected, refusing to send from another device");
                return false;
            }

            // Try each session row for that number until one succeeds
            foreach ($sessions as $session) {
                if (self::sendFromSession($session, $to, $text)) {
                    return true;
                }

                Log::warning("SystemWhatsAppService: session {$session->id} ({$senderPhone}) could not send to {$to}");
            }

            Log::error("SystemWhatsAppService: sender {$senderPhone} failed to send to {$to}");
            return false;
        } catch (\Exception $e) {
            Log::error("SystemWhatsAppService Error: " . $e->getMessage());
            return false;
        }
    }

    /**
     * Whether the admin device can actually send right now. Callers use this to
     * fail fast before doing work they would have to undo, such as creating a
     * user account that can never receive its verification code.
     */
    public static function isAvailable(): bool
    {
        if (SystemMetaWhatsAppService::isAnyOtpChannelReady()) {
            return true;
        }

        if (!self::legacyFallbackEnabled()) {
            return false;
        }

        $senderPhone = self::configuredSenderPhone();

        return $senderPhone !== null && self::senderSessions($senderPhone)->isNotEmpty();
    }

    /**
     * Connected sessions for the sender number, most recently active first.
     *
     * Matching on the number rather than only the stored session IDs keeps
     * sending alive after a re-pair, which creates a brand new session row whose
     * ID is absent from `system_whatsapp_session_ids`.
     */
    private static function senderSessions(string $senderPhone)
    {
        return WhatsAppSession::where('status', 'connected')
            ->orderBy('last_activity_at', 'desc')
            ->get()
            ->filter(fn ($session) => self::normalizePhone($session->phone_number) === $senderPhone)
            ->values();
    }

    /**
     * The only number system messages may be sent from. Configured explicitly via
     * the `system_whatsapp_phone_number` setting, otherwise derived from the
     * devices the admin marked as system senders.
     */
    private static function configuredSenderPhone(): ?string
    {
        $systemIds = SystemSetting::get('system_whatsapp_session_ids', []);
        if (!is_array($systemIds)) {
            $systemIds = [];
        }

        $legacyId = SystemSetting::get('system_whatsapp_session_id');
        if ($legacyId && !in_array($legacyId, $systemIds)) {
            $systemIds[] = $legacyId;
        }

        return self::senderPhone($systemIds);
    }

    /**
     * Resolve the sender number from the setting, falling back to the devices the
     * admin marked as system senders.
     */
    private static function senderPhone(array $systemIds): ?string
    {
        $configured = self::normalizePhone(SystemSetting::get('system_whatsapp_phone_number'));
        if ($configured !== '') {
            return $configured;
        }

        if (empty($systemIds)) {
            return null;
        }

        $phone = WhatsAppSession::whereIn('id', $systemIds)
            ->whereNotNull('phone_number')
            ->where('phone_number', '!=', '')
            ->orderBy('last_activity_at', 'desc')
            ->value('phone_number');

        return self::normalizePhone($phone) ?: null;
    }

    /**
     * Reduce a number to bare digits in international form so that stored values
     * like "+20 103 564 9873", "01035649873" and "201035649873" all match.
     */
    private static function normalizePhone(?string $phone): string
    {
        return PhoneNormalizer::digits($phone);
    }

    /**
     * Send a message using a specific connected session.
     */
    private static function sendFromSession(WhatsAppSession $session, string $to, string $text): bool
    {
        Log::info("sendFromSession debug to={$to} text=" . ($text ?: '[EMPTY]'));
        $message = WhatsAppMessage::create([
            'user_id' => $session->user_id,
            'session_id' => $session->id,
            'from' => $session->phone_number,
            'to' => $to,
            'message' => $text,
            'message_type' => 'text',
            'direction' => 'outgoing',
            'status' => WhatsAppMessage::STATUS_PENDING,
        ]);

        Log::info('created message:', $message->toArray());

        try {
            dispatch_sync(new SendWhatsAppMessageJob($message->id, true));
            return true;
        } catch (\Throwable $e) {
            $message->update([
                'status' => WhatsAppMessage::STATUS_FAILED,
                'error_message' => $e->getMessage(),
                'failed_at' => now(),
            ]);
            Log::warning("SystemWhatsAppService session {$session->id} failed: " . $e->getMessage());
            return false;
        }
    }

    /**
     * Send OTP to a user, preferring the official Meta authentication template.
     */
    public static function sendOTP(string $phone, string $code): bool
    {
        if (SystemMetaWhatsAppService::sendOTP($phone, $code)) {
            return true;
        }

        if (!self::legacyFallbackEnabled()) {
            return false;
        }

        $text = "كود التحقق الخاص بك في Wavixa هو: {$code}\nلا تشارك هذا الكود مع أحد.";
        return self::sendMessage($phone, $text);
    }

    /**
     * Notify a user that their Meta message wallet is empty.
     */
    public static function sendBalanceDepleted(User $user): bool
    {
        if (SystemMetaWhatsAppService::sendBalanceDepleted($user)) {
            return true;
        }

        if (!self::legacyFallbackEnabled() || empty($user->phone_number)) {
            return false;
        }

        $rechargeUrl = config('app.url') . '/subscription';
        $message = "عزيزي المستخدم،\nرصيد رسائلك في Wavixa قد نفذ.\nيرجى شحن رصيد للاستمرار في الإرسال.\n🔗 رابط الشحن: {$rechargeUrl}";

        return self::sendMessage($user->phone_number, $message);
    }

    /**
     * Notify a user that one of their linked WhatsApp devices disconnected.
     */
    public static function sendDeviceDisconnected(User $user, string $devicePhone): bool
    {
        if (SystemMetaWhatsAppService::sendDeviceDisconnected($user, $devicePhone)) {
            return true;
        }

        if (!self::legacyFallbackEnabled() || empty($user->phone_number)) {
            return false;
        }

        return self::sendMessage(
            $user->phone_number,
            "🔌 تنبيه انقطاع الاتصال\n\nجهازك {$devicePhone} انقطع عن WhatsApp.\n\nلإعادة الربط، افتح لوحة التحكم وامسح رمز الـ QR مرة أخرى.\n\nشكراً لاستخدامك Wavixa."
        );
    }

    /**
     * Send a security/fraud alert to the operations recipient.
     */
    public static function sendSecurityAlert(string $to, string $eventType, string $summary, string $legacyText): bool
    {
        if (SystemMetaWhatsAppService::sendSecurityAlert($to, $eventType, $summary)) {
            return true;
        }

        return self::legacyFallbackEnabled() && self::sendMessage($to, $legacyText);
    }

    /**
     * Send a message-delivery failure alert to the operations recipient.
     */
    public static function sendDeliveryFailureAlert(string $to, string $messageId, string $targetPhone, string $reason, string $legacyText): bool
    {
        if (SystemMetaWhatsAppService::sendDeliveryFailureAlert($to, $messageId, $targetPhone, $reason)) {
            return true;
        }

        return self::legacyFallbackEnabled() && self::sendMessage($to, $legacyText);
    }

    /**
     * Send an operational incident alert to the operations recipient.
     */
    public static function sendSystemIncidentAlert(string $to, string $incidentType, string $summary, string $legacyText): bool
    {
        if (SystemMetaWhatsAppService::sendSystemIncidentAlert($to, $incidentType, $summary)) {
            return true;
        }

        return self::legacyFallbackEnabled() && self::sendMessage($to, $legacyText);
    }

    private static function legacyFallbackEnabled(): bool
    {
        return (bool) config('meta.system_legacy_fallback', true);
    }
}
