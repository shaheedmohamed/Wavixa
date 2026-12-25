<?php

namespace App\Services;

use App\Models\User;
use App\Models\WhatsAppSession;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

class AdminAlertService
{
    /**
     * Send an alert when a WhatsApp message fails to send.
     */
    public function notifyMessageFailed(int $messageId, string $to, string $error): void
    {
        $title = 'فشل إرسال رسالة واتساب';
        $body = "الرسالة #{$messageId} للرقم {$to} فشلت:\n{$error}";
        $this->send($title, $body, 'msg-fail', [
            'message_id' => (string) $messageId,
            'to' => $to,
            'error' => $error,
        ]);
    }

    /**
     * Send an alert when a WhatsApp device drops so the admin can re-pair it
     * before OTP delivery starts failing for real users.
     */
    public function notifySessionDisconnected(int $sessionId, ?string $phone, string $reason): void
    {
        $title = 'انقطاع جهاز واتساب';
        $body = "الجلسة #{$sessionId}" . ($phone ? " ({$phone})" : '') . " انقطعت.\nالسبب: {$reason}";
        $this->send($title, $body, 'session-disconnect', [
            'session_id' => (string) $sessionId,
            'phone' => $phone ?: 'غير معروف',
        ]);
    }

    /**
     * Send an alert for an unhandled exception on the site.
     */
    public function notifyException(Throwable $e): void
    {
        $title = 'خطأ غير متوقع في الموقع';
        $body = $e->getMessage() ?: 'Unknown error';
        $this->send($title, $body, 'exception');
    }

    /**
     * Try to send the alert through the connected admin WhatsApp device.
     */
    protected function send(string $title, string $body, string $type, array $context = []): void
    {
        $number = config('services.whatsapp.admin_number');
        if (!$number) {
            return;
        }

        // Avoid duplicate alerts for the same body within 5 minutes
        $dedupKey = "admin-alert:{$type}:" . md5($body);
        if (!Cache::add($dedupKey, true, 300)) {
            return;
        }

        // Global rate limit: 1 alert per minute
        if (!Cache::add('admin-alert:global', true, 60)) {
            return;
        }

        $to = $this->normalizePhone($number);
        $legacyText = "*{$title}*\n\n{$body}";

        if ($this->sendOfficial($to, $title, $body, $type, $context, $legacyText)) {
            return;
        }

        $session = $this->getAdminSession();
        if (!$session) {
            Log::warning('AdminAlert: no connected WhatsApp session found');
            return;
        }

        $nodeUserId = $session->session_token ?? (string) $session->user_id;

        try {
            $serviceUrl = config('services.whatsapp.url', 'http://127.0.0.1:3002');
            $response = Http::timeout(30)->withHeaders([
                'Authorization' => 'Bearer ' . config('services.whatsapp.api_key'),
            ])->post("{$serviceUrl}/api/whatsapp/send-message", [
                'userId' => $nodeUserId,
                'to' => $to,
                'message' => $legacyText,
            ]);

            if (!$response->successful() || !($response->json()['success'] ?? false)) {
                Log::warning('AdminAlert: send failed', ['response' => $response->body()]);
            }
        } catch (Throwable $e) {
            Log::error('AdminAlert: exception while sending alert', ['error' => $e->getMessage()]);
        }
    }

    /**
     * Try the official platform templates before using the admin-only legacy sender.
     */
    protected function sendOfficial(string $to, string $title, string $body, string $type, array $context, string $legacyText): bool
    {
        try {
            return match ($type) {
                'msg-fail' => SystemWhatsAppService::sendDeliveryFailureAlert(
                    $to,
                    $context['message_id'] ?? 'غير معروف',
                    $context['to'] ?? 'غير معروف',
                    $context['error'] ?? $body,
                    $legacyText
                ),
                'session-disconnect' => SystemMetaWhatsAppService::sendDeviceDisconnectedNotice(
                    $to,
                    'Wavixa Admin',
                    $context['phone'] ?? 'غير معروف'
                ),
                'exception' => SystemWhatsAppService::sendSystemIncidentAlert(
                    $to,
                    $title,
                    $body,
                    $legacyText
                ),
                default => false,
            };
        } catch (Throwable $e) {
            Log::debug('AdminAlert: official template send failed: ' . $e->getMessage());
            return false;
        }
    }

    /**
     * Find a connected WhatsApp session to use for sending the alert.
     */
    protected function getAdminSession(): ?WhatsAppSession
    {
        $admin = User::where('is_admin', true)->first();

        if ($admin) {
            return WhatsAppSession::where('user_id', $admin->id)
                ->where('status', 'connected')
                ->latest('connected_at')
                ->first();
        }

        return WhatsAppSession::where('status', 'connected')
            ->latest('connected_at')
            ->first();
    }

    /**
     * Normalize the target phone number to international format.
     */
    protected function normalizePhone(string $phone): string
    {
        return PhoneNormalizer::normalize($phone);
    }
}
