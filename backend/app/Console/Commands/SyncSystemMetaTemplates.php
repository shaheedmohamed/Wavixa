<?php

namespace App\Console\Commands;

use App\Modules\MetaTest\Models\MetaTestTemplate;
use App\Modules\MetaTest\Services\MetaTestGraphClient;
use App\Services\SystemMetaWhatsAppService;
use Illuminate\Console\Command;

class SyncSystemMetaTemplates extends Command
{
    protected $signature = 'meta-test:sync-system-templates {--create : Create missing system templates on Meta}';
    protected $description = 'Sync and optionally create Wavixa platform OTP/notification templates on the official system WABA';

    public function handle(): int
    {
        $phone = SystemMetaWhatsAppService::systemPhoneNumber();
        if (!$phone?->waba) {
            $this->error('Official system Meta phone is not connected locally.');
            return self::FAILURE;
        }

        $token = config('meta.system_user_token');
        if (!$token) {
            $this->error('META_SYSTEM_USER_TOKEN is missing.');
            return self::FAILURE;
        }

        $client = new MetaTestGraphClient((int) $phone->user_id);
        $waba = $phone->waba;
        $remoteTemplates = [];

        try {
            $response = $client->get("/{$waba->meta_waba_id}/message_templates", [
                'fields' => 'id,name,language,category,status,components,quality_score',
                'limit' => 100,
            ], $token);
            $remoteTemplates = collect($response['data'] ?? [])->keyBy('name');
            $this->syncLocalTemplates($remoteTemplates->all(), (int) $phone->user_id, (int) $waba->id);
            $this->info("Synced {$remoteTemplates->count()} remote templates into the local database.");
        } catch (\Throwable $e) {
            $this->error('Template sync failed: ' . $e->getMessage());
            return self::FAILURE;
        }

        if (!$this->option('create')) {
            $this->printTemplateTable($remoteTemplates->all());
            return self::SUCCESS;
        }

        $failed = false;
        foreach ($this->definitions() as $definition) {
            $name = $definition['name'];
            if ($remoteTemplates->has($name)) {
                $remote = $remoteTemplates->get($name);
                $this->line("{$name}: already exists remotely ({$remote['status']}).");
                continue;
            }

            try {
                $result = $client->post("/{$waba->meta_waba_id}/message_templates", $definition, $token);
                $this->storeLocalTemplate($definition, $result, (int) $phone->user_id, (int) $waba->id);
                $this->info("{$name}: created remotely, status=" . ($result['status'] ?? 'PENDING'));
            } catch (\Throwable $e) {
                $failed = true;
                $message = $e->getMessage();
                $this->error("{$name}: creation failed — {$message}");

                if ($definition['category'] === 'AUTHENTICATION' && str_contains($message, 'permission')) {
                    $this->warn('Meta is blocking AUTHENTICATION template creation for this WABA. Complete Meta business verification and display-name approval for the Wavixa business, then rerun this command with --create.');
                }
            }
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }

    protected function definitions(): array
    {
        return [
            [
                'name' => 'wavixa_otp_verify',
                'category' => 'AUTHENTICATION',
                'language' => 'ar',
                'components' => [
                    ['type' => 'BODY', 'add_security_recommendation' => true],
                    ['type' => 'FOOTER', 'code_expiration_minutes' => 15],
                    ['type' => 'BUTTONS', 'buttons' => [
                        ['type' => 'OTP', 'otp_type' => 'COPY_CODE', 'text' => 'نسخ الرمز'],
                    ]],
                ],
            ],
            [
                'name' => 'wavixa_balance_depleted',
                'category' => 'UTILITY',
                'language' => 'ar',
                'components' => [
                    [
                        'type' => 'BODY',
                        'text' => "مرحباً {{1}}،\nرصيد رسائل WhatsApp الرسمي في حسابك على Wavixa قد نفد، ولن تتمكن من إرسال رسائل جديدة حتى يتم شحن الرصيد.\nيمكنك طلب الشحن من صفحة الاشتراك: https://wavixa.net/subscription\nإذا كنت قد شحنت الرصيد بالفعل، فتجاهل هذه الرسالة.",
                        'example' => ['body_text' => [['أحمد']]],
                    ],
                    ['type' => 'FOOTER', 'text' => 'Wavixa — إشعارات الحساب'],
                ],
            ],
            [
                'name' => 'wavixa_device_disconnected',
                'category' => 'UTILITY',
                'language' => 'ar',
                'components' => [
                    [
                        'type' => 'BODY',
                        'text' => "مرحباً {{1}}،\nانقطع اتصال رقم WhatsApp المرتبط بحسابك: {{2}}.\nلاستمرار استقبال الرسائل وإرسالها، افتح لوحة تحكم Wavixa وأعد ربط الرقم.\nإذا كان هذا الانقطاع مقصوداً، يمكنك تجاهل هذا الإشعار.",
                        'example' => ['body_text' => [['أحمد', '+20 10 0000 0000']]],
                    ],
                    ['type' => 'FOOTER', 'text' => 'Wavixa — إشعارات الحساب'],
                ],
            ],
            [
                'name' => 'wavixa_security_notice_u',
                'category' => 'UTILITY',
                'language' => 'ar',
                'components' => [
                    [
                        'type' => 'BODY',
                        'text' => "تنبيه أمني لحساب Wavixa.\nنوع الحدث: {{1}}\nملخص الحدث: {{2}}\nتم تسجيل التفاصيل في لوحة تحكم الإدارة ويمكن مراجعتها لاتخاذ الإجراء المناسب.",
                        'example' => ['body_text' => [['محاولة دخول مشتبه بها', 'تم رصد محاولات متكررة من نفس الجهاز خلال فترة قصيرة']]],
                    ],
                    ['type' => 'FOOTER', 'text' => 'Wavixa — تنبيهات الأمان'],
                ],
            ],
            [
                'name' => 'wavixa_delivery_failure_notice_u',
                'category' => 'UTILITY',
                'language' => 'ar',
                'components' => [
                    [
                        'type' => 'BODY',
                        'text' => "تنبيه تعذر تسليم رسالة في Wavixa.\nرقم الرسالة: {{1}}\nالرقم المستهدف: {{2}}\nسبب التعذر: {{3}}\nتم تسجيل التفاصيل في لوحة تحكم الإدارة ويمكن مراجعتها لاستكمال المعالجة.",
                        'example' => ['body_text' => [['1024', '+201000000000', 'انتهت مهلة الاتصال']]],
                    ],
                    ['type' => 'FOOTER', 'text' => 'Wavixa — تنبيهات التسليم'],
                ],
            ],
            [
                'name' => 'wavixa_system_incident_notice_u',
                'category' => 'UTILITY',
                'language' => 'ar',
                'components' => [
                    [
                        'type' => 'BODY',
                        'text' => "تنبيه حادث تشغيلي في منصة Wavixa.\nنوع الحادث: {{1}}\nملخص الحادث: {{2}}\nتم تسجيل التفاصيل في سجلات النظام ولوحة تحكم الإدارة وتحتاج إلى مراجعة فنية.",
                        'example' => ['body_text' => [['خطأ غير متوقع', 'تعذر تنفيذ عملية في النظام']]],
                    ],
                    ['type' => 'FOOTER', 'text' => 'Wavixa — تنبيهات النظام'],
                ],
            ],
        ];
    }

    protected function syncLocalTemplates(array $remoteTemplates, int $userId, int $wabaId): void
    {
        foreach ($remoteTemplates as $template) {
            MetaTestTemplate::updateOrCreate(
                [
                    'user_id' => $userId,
                    'waba_id' => $wabaId,
                    'name' => $template['name'],
                ],
                [
                    'meta_template_id' => $template['id'] ?? null,
                    'category' => $template['category'] ?? 'UTILITY',
                    'language' => $template['language'] ?? 'ar',
                    'status' => $template['status'] ?? MetaTestTemplate::STATUS_PENDING,
                    'components' => $template['components'] ?? null,
                    'raw_data' => $template,
                ]
            );
        }
    }

    protected function storeLocalTemplate(array $definition, array $result, int $userId, int $wabaId): void
    {
        MetaTestTemplate::updateOrCreate(
            [
                'user_id' => $userId,
                'waba_id' => $wabaId,
                'name' => $definition['name'],
            ],
            [
                'meta_template_id' => $result['id'] ?? null,
                'category' => $result['category'] ?? $definition['category'],
                'language' => $definition['language'],
                'status' => $result['status'] ?? MetaTestTemplate::STATUS_PENDING,
                'components' => $definition['components'],
                'raw_data' => $result,
            ]
        );
    }

    protected function printTemplateTable(array $templates): void
    {
        $rows = [];
        foreach ($templates as $template) {
            $rows[] = [
                $template['name'] ?? '',
                $template['category'] ?? '',
                $template['language'] ?? '',
                $template['status'] ?? '',
            ];
        }

        $this->table(['name', 'category', 'language', 'status'], $rows);
    }
}
