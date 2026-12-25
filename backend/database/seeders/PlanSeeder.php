<?php

namespace Database\Seeders;

use App\Models\Plan;
use Illuminate\Database\Seeder;

class PlanSeeder extends Seeder
{
    /**
     * Run the database seeds.
     */
    public function run(): void
    {
        $plans = [
            [
                'name' => 'Free',
                'slug' => 'free',
                'messages_limit' => 0,
                'sessions_limit' => 0,
                'meta_numbers_limit' => 1,
                'telegram_enabled' => false,
                'price' => 0.00,
                'currency' => 'USD',
                'interval' => Plan::INTERVAL_ONE_TIME,
                'is_active' => true,
                'is_free' => true,
                'is_popular' => false,
                'sort_order' => 1,
                'description' => 'حساب مجاني لتجربة المنصة وربط رقم WhatsApp رسمي واحد عبر Meta.',
                'features' => [
                    'ربط رقم WhatsApp رسمي واحد عبر Meta',
                    'تصفح صفحات المنصة والمميزات',
                    'تشغيل العمليات الفعلية بعد الاشتراك',
                    'أسعار رسائل Meta منفصلة عن الاشتراك',
                ],
            ],
            [
                'name' => 'Meta Basic',
                'slug' => 'meta-basic',
                'messages_limit' => 0,
                'sessions_limit' => 0,
                'meta_numbers_limit' => 2,
                'telegram_enabled' => false,
                'price' => 20.00,
                'currency' => 'USD',
                'interval' => Plan::INTERVAL_MONTH,
                'is_active' => true,
                'is_free' => false,
                'is_popular' => false,
                'sort_order' => 2,
                'description' => 'اشتراك المنصة الأساسي لتشغيل رقمين على WhatsApp الرسمي.',
                'features' => [
                    'ربط رقمين إجمالاً عبر Meta الرسمي',
                    'تشغيل رسائل وحملات WhatsApp الرسمية',
                    'استخدام API والقوالب والمحادثات',
                    'تكلفة رسائل Meta منفصلة عن الاشتراك',
                ],
            ],
            [
                'name' => 'Meta Growth',
                'slug' => 'meta-growth',
                'messages_limit' => 0,
                'sessions_limit' => 0,
                'meta_numbers_limit' => 3,
                'telegram_enabled' => false,
                'price' => 25.00,
                'currency' => 'USD',
                'interval' => Plan::INTERVAL_MONTH,
                'is_active' => true,
                'is_free' => false,
                'is_popular' => true,
                'sort_order' => 3,
                'description' => 'اشتراك المنصة المتقدم لتشغيل ثلاثة أرقام على WhatsApp الرسمي.',
                'features' => [
                    'ربط 3 أرقام إجمالاً عبر Meta الرسمي',
                    'تشغيل رسائل وحملات WhatsApp الرسمية',
                    'استخدام API والقوالب والمحادثات',
                    'تكلفة رسائل Meta منفصلة عن الاشتراك',
                ],
            ],
            [
                'name' => 'Meta Business',
                'slug' => 'meta-business',
                'messages_limit' => 0,
                'sessions_limit' => 0,
                'meta_numbers_limit' => 5,
                'telegram_enabled' => true,
                'price' => 35.00,
                'currency' => 'USD',
                'interval' => Plan::INTERVAL_MONTH,
                'is_active' => true,
                'is_free' => false,
                'is_popular' => false,
                'sort_order' => 4,
                'description' => 'اشتراك المنصة الكامل لتشغيل خمسة أرقام WhatsApp رسمية مع Telegram.',
                'features' => [
                    'ربط 5 أرقام إجمالاً عبر Meta الرسمي',
                    'تشغيل رسائل وحملات WhatsApp الرسمية',
                    'فتح استخدام Telegram داخل المنصة',
                    'استخدام API والقوالب والمحادثات',
                    'تكلفة رسائل Meta منفصلة عن الاشتراك',
                ],
            ],
        ];

        foreach (['starter', 'starter-yearly', 'pro', 'pro-yearly', 'business', 'business-yearly', 'partners', 'partners-yearly', 'basic'] as $legacySlug) {
            Plan::where('slug', $legacySlug)->update([
                'is_active' => false,
                'is_popular' => false,
            ]);
        }

        foreach ($plans as $plan) {
            Plan::updateOrCreate(
                ['slug' => $plan['slug']],
                $plan
            );
        }
    }
}
