<?php

namespace App\Services;

use App\Models\User;
use App\Modules\MetaTest\Models\MetaTestMessage;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Models\MetaTestTemplate;
use App\Modules\MetaTest\Services\MetaTestGraphClient;
use Illuminate\Support\Facades\Log;

/**
 * Send platform-owned WhatsApp messages through the official Meta Cloud API.
 *
 * These sends are paid by Wavixa, not by the customer's message wallet, so
 * they deliberately bypass MetaTestMessagingService's per-user billing path.
 */
class SystemMetaWhatsAppService
{
    public static function isOtpReady(): bool
    {
        return self::templateReady((string) config('meta.system_templates.otp', 'wavixa_otp_verify'));
    }

    public static function sendOTP(string $phone, string $code): bool
    {
        $code = preg_replace('/\D/', '', $code);

        return self::sendTemplate(
            $phone,
            (string) config('meta.system_templates.otp', 'wavixa_otp_verify'),
            [
                [
                    'type' => 'body',
                    'parameters' => [
                        ['type' => 'text', 'text' => $code],
                    ],
                ],
                [
                    'type' => 'button',
                    'sub_type' => 'url',
                    'index' => 0,
                    'parameters' => [
                        ['type' => 'text', 'text' => $code],
                    ],
                ],
            ]
        );
    }

    public static function sendBalanceDepleted(User $user): bool
    {
        return self::sendTemplate(
            (string) $user->phone_number,
            (string) config('meta.system_templates.balance_depleted', 'wavixa_balance_depleted'),
            [self::bodyComponent([$user->name ?: 'عميلنا'])]
        );
    }

    public static function sendDeviceDisconnected(User $user, string $devicePhone): bool
    {
        return self::sendDeviceDisconnectedNotice(
            (string) $user->phone_number,
            $user->name ?: 'عميلنا',
            $devicePhone
        );
    }

    public static function sendDeviceDisconnectedNotice(string $recipientPhone, string $recipientName, string $devicePhone): bool
    {
        return self::sendTemplate(
            $recipientPhone,
            (string) config('meta.system_templates.device_disconnected', 'wavixa_device_disconnected'),
            [self::bodyComponent([$recipientName, $devicePhone])]
        );
    }

    public static function sendSecurityAlert(string $recipientPhone, string $eventType, string $summary): bool
    {
        return self::sendTemplate(
            $recipientPhone,
            (string) config('meta.system_templates.security_notice', 'wavixa_security_notice_u'),
            [self::bodyComponent([$eventType, $summary])]
        );
    }

    public static function sendDeliveryFailureAlert(string $recipientPhone, string $messageId, string $targetPhone, string $reason): bool
    {
        return self::sendTemplate(
            $recipientPhone,
            (string) config('meta.system_templates.delivery_failure_notice', 'wavixa_delivery_failure_notice_u'),
            [self::bodyComponent([$messageId, $targetPhone, $reason])]
        );
    }

    public static function sendSystemIncidentAlert(string $recipientPhone, string $incidentType, string $summary): bool
    {
        return self::sendTemplate(
            $recipientPhone,
            (string) config('meta.system_templates.system_incident_notice', 'wavixa_system_incident_notice_u'),
            [self::bodyComponent([$incidentType, $summary])]
        );
    }

    public static function systemPhoneNumber(): ?MetaTestPhoneNumber
    {
        return self::systemPhone();
    }

    public static function templateReady(string $templateName): bool
    {
        $phone = self::systemPhone();
        if (!$phone || empty(config('meta.system_user_token'))) {
            return false;
        }

        $template = self::template($templateName, (int) $phone->waba_id);

        return $template?->status === MetaTestTemplate::STATUS_APPROVED;
    }

    protected static function sendTemplate(string $to, string $templateName, array $components = []): bool
    {
        $phone = self::systemPhone();
        $token = config('meta.system_user_token');

        if (!$phone) {
            Log::warning('SystemMetaWhatsAppService: official system phone is not connected');
            return false;
        }

        if (!$token) {
            Log::warning('SystemMetaWhatsAppService: META_SYSTEM_USER_TOKEN is missing');
            return false;
        }

        $template = self::template($templateName, (int) $phone->waba_id);
        if (!$template) {
            Log::warning("SystemMetaWhatsAppService: template {$templateName} is missing on WABA {$phone->waba_id}");
            return false;
        }

        if ($template->status !== MetaTestTemplate::STATUS_APPROVED) {
            Log::info("SystemMetaWhatsAppService: template {$templateName} is {$template->status}, not APPROVED");
            return false;
        }

        $toDigits = PhoneNormalizer::digits($to);
        if ($toDigits === '') {
            Log::warning('SystemMetaWhatsAppService: recipient phone is empty or invalid');
            return false;
        }

        try {
            $phone->waba?->assertCanSend();

            $payload = [
                'messaging_product' => 'whatsapp',
                'recipient_type' => 'individual',
                'to' => $toDigits,
                'type' => 'template',
                'template' => [
                    'name' => $template->name,
                    'language' => [
                        'code' => $template->language,
                    ],
                ],
            ];

            if (!empty($components)) {
                $payload['template']['components'] = $components;
            }

            $client = new MetaTestGraphClient((int) $phone->user_id);
            $result = $client->post("/{$phone->meta_phone_number_id}/messages", $payload, $token);

            MetaTestMessage::create([
                'user_id' => $phone->user_id,
                'phone_number_id' => $phone->id,
                'meta_message_id' => $result['messages'][0]['id'] ?? null,
                'direction' => MetaTestMessage::DIRECTION_OUTGOING,
                'from_phone' => $phone->phone_number,
                'to_phone' => $toDigits,
                'body' => 'system-template: ' . $template->name,
                'message_type' => 'template',
                'raw_payload' => $result,
                'status' => MetaTestMessage::STATUS_SENT,
                'sent_at' => now(),
            ]);

            return true;
        } catch (\Throwable $e) {
            try {
                MetaTestMessage::create([
                    'user_id' => $phone->user_id,
                    'phone_number_id' => $phone->id,
                    'direction' => MetaTestMessage::DIRECTION_OUTGOING,
                    'from_phone' => $phone->phone_number,
                    'to_phone' => $toDigits,
                    'body' => 'system-template: ' . $template->name,
                    'message_type' => 'template',
                    'raw_payload' => ['system_error' => mb_substr($e->getMessage(), 0, 500)],
                    'status' => MetaTestMessage::STATUS_FAILED,
                    'error_message' => mb_substr($e->getMessage(), 0, 1000),
                    'failed_at' => now(),
                ]);
            } catch (\Throwable $loggingException) {
                Log::debug('SystemMetaWhatsAppService: failed message log write failed: ' . $loggingException->getMessage());
            }

            Log::warning('SystemMetaWhatsAppService: official send failed: ' . $e->getMessage());
            return false;
        }
    }

    protected static function template(string $name, int $wabaId): ?MetaTestTemplate
    {
        return MetaTestTemplate::where('waba_id', $wabaId)
            ->where('name', $name)
            ->orderByDesc('id')
            ->first();
    }

    protected static function systemPhone(): ?MetaTestPhoneNumber
    {
        $configured = (string) config('meta.system_sender_phone', '201035649873');
        $digits = PhoneNormalizer::digits($configured);

        if ($digits === '') {
            return null;
        }

        return MetaTestPhoneNumber::with('waba')
            ->where('is_active', true)
            ->where('status', 'CONNECTED')
            ->orderByDesc('id')
            ->get()
            ->first(fn ($phone) => PhoneNormalizer::digits($phone->phone_number) === $digits);
    }

    protected static function bodyComponent(array $values): array
    {
        return [
            'type' => 'body',
            'parameters' => array_map(
                fn ($value) => ['type' => 'text', 'text' => self::cleanParameter((string) $value)],
                $values
            ),
        ];
    }

    protected static function cleanParameter(string $value, int $maxLength = 900): string
    {
        $value = preg_replace('/[\r\n\t]+/u', ' ', $value) ?? $value;
        $value = preg_replace('/\s{2,}/u', ' ', $value) ?? $value;

        return mb_substr(trim($value), 0, $maxLength);
    }
}
