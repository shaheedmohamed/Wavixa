<?php

namespace App\Modules\MetaTest\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\MetaTest\Models\MetaTestApiLog;
use App\Modules\MetaTest\Models\MetaTestConnection;
use App\Modules\MetaTest\Models\MetaTestEvent;
use App\Modules\MetaTest\Models\MetaTestPhoneNumber;
use App\Modules\MetaTest\Models\MetaTestMessage;
use App\Modules\MetaTest\Services\MetaTestGraphClient;
use App\Modules\MetaTest\Services\MetaTestSetupService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;

class MetaTestDashboardController extends Controller
{
    public function index(): JsonResponse
    {
        $setupService = new MetaTestSetupService();
        $setup = $setupService->checklist();

        $connection = MetaTestConnection::where('user_id', Auth::id())
            ->withCount('wabas')
            ->withCount('phoneNumbers')
            ->first();

        $phoneCount = MetaTestPhoneNumber::where('user_id', Auth::id())->where('is_active', true)->count();
        $wabaCount = $connection?->wabas_count ?? 0;
        $totalPhoneCount = $connection?->phone_numbers_count ?? 0;

        $lastLog = MetaTestApiLog::where('user_id', Auth::id())
            ->orWhereNull('user_id')
            ->orderByDesc('created_at')
            ->first();

        $lastError = MetaTestApiLog::failed()
            ->where(function ($q) {
                $q->where('user_id', Auth::id())->orWhereNull('user_id');
            })
            ->orderByDesc('created_at')
            ->first();

        $lastEvent = MetaTestEvent::where('user_id', Auth::id())
            ->orWhereNull('user_id')
            ->orderByDesc('created_at')
            ->first();

        $accessTokenStatus = $this->getAccessTokenStatus($setup);

        return response()->json([
            'success' => true,
            'data' => [
                'app_id' => config('meta.app_id'),
                'api_version' => config('meta.api_version'),
                'graph_url' => config('meta.graph_url'),
                'feature_enabled' => config('meta.enabled'),
                'connection_status' => $connection?->status ?? 'none',
                'onboarding_type' => $connection?->onboarding_type,
                'webhook_subscribed' => !empty($connection?->webhook_subscribed_at),
                'access_token_status' => $accessTokenStatus,
                'webhook_status' => config('meta.webhook_verify_token') ? 'configured' : 'missing',
                'webhook_url' => url(config('meta.webhook_path')),
                'redirect_uri' => config('meta.redirect_uri'),
                'setup_status' => $setup['all_configured'] ? 'configured' : 'incomplete',
                'requires_action' => $setup['requires_action'],
                'waba_count' => $wabaCount,
                'phone_number_count' => $phoneCount,
                'total_phone_numbers' => $totalPhoneCount,
                'last_api_request' => $lastLog ? [
                    'method' => $lastLog->method,
                    'endpoint' => $lastLog->endpoint,
                    'status' => $lastLog->http_status,
                    'success' => $lastLog->success,
                    'created_at' => $lastLog->created_at,
                ] : null,
                'last_api_response' => $lastLog ? [
                    'response_payload' => $lastLog->response_payload,
                    'meta_error_message' => $lastLog->meta_error_message,
                ] : null,
                'last_error' => $lastError ? [
                    'endpoint' => $lastError->endpoint,
                    'http_status' => $lastError->http_status,
                    'meta_error_message' => $lastError->meta_error_message,
                    'created_at' => $lastError->created_at,
                ] : null,
                'last_event' => $lastEvent ? [
                    'event_type' => $lastEvent->event_type,
                    'status' => $lastEvent->status,
                    'created_at' => $lastEvent->created_at,
                ] : null,
            ],
        ]);
    }

    public function overview(): JsonResponse
    {
        $userId = Auth::id();

        $data = Cache::remember("meta_dashboard_overview:{$userId}", 30, function () use ($userId) {
            $messages = fn () => MetaTestMessage::where('user_id', $userId);

            $totalMessages = $messages()->count();
            $delivered = $messages()->where('status', MetaTestMessage::STATUS_DELIVERED)->count();
            $read = $messages()->whereIn('status', [MetaTestMessage::STATUS_READ, 'played'])->count();
            $newContacts = $messages()
                ->where('direction', MetaTestMessage::DIRECTION_INCOMING)
                ->whereDate('created_at', today())
                ->whereNotNull('from_phone')
                ->distinct()
                ->count('from_phone');

            $performanceLabels = [];
            $performanceSent = [];
            $performanceDelivered = [];
            $performanceRead = [];
            $performanceReplied = [];

            for ($i = 6; $i >= 0; $i--) {
                $date = now()->subDays($i)->startOfDay();
                $endOfDay = $date->copy()->endOfDay();
                $performanceLabels[] = $date->format('M d');

                $performanceSent[] = $messages()
                    ->where('direction', MetaTestMessage::DIRECTION_OUTGOING)
                    ->whereBetween('created_at', [$date, $endOfDay])
                    ->count();

                $performanceDelivered[] = $messages()
                    ->whereNotNull('delivered_at')
                    ->whereBetween('delivered_at', [$date, $endOfDay])
                    ->count();

                $performanceRead[] = $messages()
                    ->whereNotNull('read_at')
                    ->whereBetween('read_at', [$date, $endOfDay])
                    ->count();

                $performanceReplied[] = $messages()
                    ->where('direction', MetaTestMessage::DIRECTION_INCOMING)
                    ->whereBetween('created_at', [$date, $endOfDay])
                    ->count();
            }

            $numbers = MetaTestPhoneNumber::where('user_id', $userId)
                ->where('is_active', true)
                ->select(['id', 'phone_number', 'status', 'display_name'])
                ->get()
                ->map(function ($item) use ($userId) {
                    $phoneMessages = fn () => MetaTestMessage::where('user_id', $userId)
                        ->where('phone_number_id', $item->id)
                        ->where('direction', MetaTestMessage::DIRECTION_OUTGOING);

                    return [
                        'id' => $item->id,
                        'number' => $item->phone_number,
                        'status' => strtolower($item->status ?: 'disconnected'),
                        'label' => $item->display_name ?: 'WhatsApp Official',
                        'sent' => $phoneMessages()->where('status', MetaTestMessage::STATUS_SENT)->count(),
                        'delivered' => $phoneMessages()->where('status', MetaTestMessage::STATUS_DELIVERED)->count(),
                        'read' => $phoneMessages()->whereIn('status', [MetaTestMessage::STATUS_READ, 'played'])->count(),
                    ];
                });

            $messagesByType = $messages()
                ->selectRaw('COALESCE(message_type, "text") as type, COUNT(*) as count')
                ->groupBy('type')
                ->pluck('count', 'type')
                ->toArray();

            $typeLabels = ['text', 'image', 'video', 'document', 'audio', 'template', 'other'];
            $messagesByTypeFinal = [];
            foreach ($typeLabels as $label) {
                if ($label === 'other') {
                    $otherCount = 0;
                    foreach ($messagesByType as $type => $count) {
                        if (!in_array($type, ['text', 'image', 'video', 'document', 'audio', 'template'], true)) {
                            $otherCount += $count;
                        }
                    }
                    $messagesByTypeFinal[] = ['label' => 'Other', 'value' => $otherCount];
                } else {
                    $messagesByTypeFinal[] = ['label' => ucfirst($label), 'value' => (int) ($messagesByType[$label] ?? 0)];
                }
            }

            $recentActivity = $messages()
                ->select(['id', 'direction', 'to_phone', 'from_phone', 'body', 'status', 'created_at'])
                ->latest()
                ->limit(5)
                ->get()
                ->map(function ($item) {
                    $title = $item->direction === MetaTestMessage::DIRECTION_INCOMING
                        ? 'رسالة واردة'
                        : ($item->status === MetaTestMessage::STATUS_FAILED ? 'فشل إرسال رسالة' : 'تم إرسال رسالة');

                    return [
                        'id' => $item->id,
                        'type' => 'message',
                        'title' => $title,
                        'description' => $item->direction === MetaTestMessage::DIRECTION_INCOMING
                            ? ($item->from_phone ?: 'غير معروف')
                            : ($item->to_phone ?: 'غير معروف'),
                        'created_at' => $item->created_at,
                    ];
                });

            $heatmap = [];
            for ($day = 0; $day < 7; $day++) {
                for ($hour = 0; $hour < 24; $hour += 4) {
                    $count = $messages()
                        ->whereRaw('DAYOFWEEK(created_at) = ?', [$day + 1])
                        ->whereRaw('HOUR(created_at) BETWEEN ? AND ?', [$hour, $hour + 3])
                        ->count();
                    $heatmap[] = ['day' => $day, 'hour' => $hour, 'value' => $count];
                }
            }

            return [
                'totalMessages' => $totalMessages,
                'delivered' => $delivered,
                'read' => $read,
                'newContacts' => $newContacts,
                'performance' => [
                    'labels' => $performanceLabels,
                    'sent' => $performanceSent,
                    'delivered' => $performanceDelivered,
                    'read' => $performanceRead,
                    'replied' => $performanceReplied,
                ],
                'numbers' => $numbers,
                'messagesByType' => $messagesByTypeFinal,
                'recentActivity' => $recentActivity,
                'heatmap' => $heatmap,
            ];
        });

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    protected function getAccessTokenStatus(array $setup): array
    {
        $tokenItem = collect($setup['items'])
            ->first(fn ($i) => $i['name'] === 'Access Token Valid');

        $accessToken = config('meta.access_token');

        return [
            'status' => $tokenItem['status'] ?? 'unknown',
            'message' => $tokenItem['message'] ?? 'Not checked',
            'masked' => $this->mask($accessToken),
            'details' => $tokenItem['details'] ?? null,
        ];
    }

    protected function mask(?string $value): ?string
    {
        if (empty($value)) {
            return null;
        }

        $len = strlen($value);

        return substr($value, 0, 4) . str_repeat('*', max(0, $len - 8)) . substr($value, -4);
    }
}
