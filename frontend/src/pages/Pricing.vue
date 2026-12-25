<script setup>
import { ref, onMounted, computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Check, ArrowRight, ArrowLeft, ShieldCheck, MessageCircle } from 'lucide-vue-next';
import api from '@/services/api';
import logo from '@/assets/logo.png';
import { isRTL, locale } from '@/i18n';

const plans = ref([]);
const loading = ref(true);

const fallbackPlans = [
  { name: 'Free', slug: 'free', price: '0.00', meta_numbers_limit: 1, telegram_enabled: false, is_free: true, is_popular: false },
  { name: 'Meta Basic', slug: 'meta-basic', price: '20.00', meta_numbers_limit: 2, telegram_enabled: false, is_free: false, is_popular: false },
  { name: 'Meta Growth', slug: 'meta-growth', price: '25.00', meta_numbers_limit: 3, telegram_enabled: false, is_free: false, is_popular: true },
  { name: 'Meta Business', slug: 'meta-business', price: '35.00', meta_numbers_limit: 5, telegram_enabled: true, is_free: false, is_popular: false },
];

onMounted(async () => {
  try {
    const response = await api.get('/plans');
    plans.value = response?.success && response.data?.length ? response.data : fallbackPlans;
  } catch (e) {
    plans.value = fallbackPlans;
  } finally {
    loading.value = false;
  }
});

const sortedPlans = computed(() => [...plans.value].sort((a, b) => Number(a.price) - Number(b.price)));

const planName = (plan) => {
  if (locale.value !== 'ar') return plan.name;
  return {
    free: 'الحساب المجاني',
    'meta-basic': 'الباقة الأساسية',
    'meta-growth': 'الباقة المتقدمة',
    'meta-business': 'باقة الأعمال',
  }[plan.slug] || plan.name;
};

const planDescription = (plan) => {
  const ar = {
    free: 'ربط رقم Meta رسمي واحد وتصفح المنصة قبل الاشتراك.',
    'meta-basic': 'تشغيل المنصة مع رقمين إجمالاً على WhatsApp الرسمي.',
    'meta-growth': 'تشغيل المنصة مع ثلاثة أرقام إجمالاً على WhatsApp الرسمي.',
    'meta-business': 'تشغيل خمسة أرقام WhatsApp رسمية مع Telegram.',
  };
  const en = {
    free: 'Connect one official Meta number and browse the platform before upgrading.',
    'meta-basic': 'Run the platform with 2 total official WhatsApp numbers.',
    'meta-growth': 'Run the platform with 3 total official WhatsApp numbers.',
    'meta-business': 'Run 5 official WhatsApp numbers with Telegram enabled.',
  };
  return (locale.value === 'ar' ? ar : en)[plan.slug] || plan.description || '';
};

const planFeatures = (plan) => {
  const ar = {
    free: ['رقم Meta واحد', 'تصفح صفحات المنصة', 'العمليات تتطلب الاشتراك', 'رسائل Meta منفصلة'],
    'meta-basic': ['رقمان إجمالاً', 'تشغيل الرسائل والحملات', 'API والقوالب والمحادثات', 'رسائل Meta منفصلة'],
    'meta-growth': ['3 أرقام إجمالاً', 'كل مميزات الباقة الأساسية', 'مناسب للفرق النامية', 'رسائل Meta منفصلة'],
    'meta-business': ['5 أرقام إجمالاً', 'فتح Telegram', 'كل مميزات المنصة', 'رسائل Meta منفصلة'],
  };
  const en = {
    free: ['1 Meta number', 'Browse platform pages', 'Operations require a plan', 'Meta messages billed separately'],
    'meta-basic': ['2 total numbers', 'Messages and campaigns', 'API, templates and chats', 'Meta messages billed separately'],
    'meta-growth': ['3 total numbers', 'Everything in Basic', 'For growing teams', 'Meta messages billed separately'],
    'meta-business': ['5 total numbers', 'Telegram enabled', 'Full platform access', 'Meta messages billed separately'],
  };
  return (locale.value === 'ar' ? ar : en)[plan.slug] || plan.features || [];
};

const priceLabel = (price) => Number(price) <= 0 ? (locale.value === 'ar' ? 'مجاناً' : 'Free') : `$${Number(price).toLocaleString()}`;
</script>

<template>
  <div class="min-h-screen bg-[#070b14] text-slate-100 overflow-x-hidden" :dir="isRTL ? 'rtl' : 'ltr'">
    <header class="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur sticky top-0 z-20">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        <RouterLink to="/" class="flex items-center gap-2">
          <img :src="logo" alt="Wavixa" class="h-7 w-auto" />
          <span class="font-black text-white">WAVIXA</span>
        </RouterLink>
        <RouterLink to="/" class="flex items-center gap-1 text-xs font-bold text-slate-300 hover:text-emerald-400">
          <component :is="isRTL ? ArrowRight : ArrowLeft" class="w-4 h-4" />
          {{ locale === 'ar' ? 'الرئيسية' : 'Home' }}
        </RouterLink>
      </div>
    </header>

    <main class="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
      <section class="text-center max-w-3xl mx-auto mb-10">
        <div class="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-black text-emerald-400 mb-4">
          <ShieldCheck class="w-3.5 h-3.5" />
          {{ locale === 'ar' ? 'WhatsApp الرسمي عبر Meta' : 'Official WhatsApp through Meta' }}
        </div>
        <h1 class="text-3xl sm:text-5xl font-black text-white tracking-tight mb-4">
          {{ locale === 'ar' ? 'باقات واضحة لتشغيل منصة Wavixa' : 'Simple plans for running Wavixa' }}
        </h1>
        <p class="text-sm sm:text-base font-semibold leading-7 text-slate-400">
          {{ locale === 'ar'
            ? 'ابدأ مجاناً واربط رقم Meta واحداً. عند الاشتراك تفتح العمليات وحدود الأرقام المناسبة. تكلفة رسائل WhatsApp من Meta منفصلة تماماً عن اشتراك المنصة.'
            : 'Start free with one Meta number. Paid plans unlock operations and higher number limits. Meta message costs are fully separate from the platform subscription.' }}
        </p>
      </section>

      <div v-if="loading" class="flex justify-center py-16">
        <div class="w-10 h-10 rounded-full border-4 border-slate-800 border-t-emerald-500 animate-spin"></div>
      </div>

      <section v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-10">
        <article
          v-for="plan in sortedPlans"
          :key="plan.slug"
          class="relative rounded-3xl border bg-slate-900/80 p-5 flex flex-col"
          :class="plan.is_popular ? 'border-emerald-500/50 shadow-xl shadow-emerald-500/10' : 'border-slate-800'"
        >
          <div v-if="plan.is_popular" class="absolute -top-3 right-4 rounded-full bg-emerald-500 px-3 py-1 text-[10px] font-black text-slate-950">
            {{ locale === 'ar' ? 'الأكثر اختياراً' : 'Popular' }}
          </div>

          <h2 class="text-xl font-black text-white mb-2">{{ planName(plan) }}</h2>
          <p class="min-h-12 text-xs font-semibold leading-6 text-slate-400 mb-5">{{ planDescription(plan) }}</p>

          <div class="flex items-baseline gap-2 mb-5">
            <span class="text-4xl font-black text-white">{{ priceLabel(plan.price) }}</span>
            <span v-if="Number(plan.price) > 0" class="text-sm font-bold text-slate-500">{{ locale === 'ar' ? '/ شهرياً' : '/ month' }}</span>
          </div>

          <div class="rounded-2xl border border-slate-800 bg-slate-950/70 p-3 mb-5">
            <p class="text-sm font-black text-emerald-400">{{ plan.meta_numbers_limit }} {{ locale === 'ar' ? 'أرقام Meta إجمالاً' : 'total Meta numbers' }}</p>
            <p class="text-[11px] font-bold text-slate-500 mt-1">Telegram: {{ plan.telegram_enabled ? (locale === 'ar' ? 'متاح' : 'Included') : '—' }}</p>
          </div>

          <ul class="space-y-2.5 mb-6">
            <li v-for="feature in planFeatures(plan)" :key="feature" class="flex items-start gap-2 text-xs font-bold leading-5 text-slate-300">
              <Check class="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
              <span>{{ feature }}</span>
            </li>
          </ul>

          <RouterLink
            to="/register"
            class="mt-auto rounded-2xl py-3 text-center text-sm font-black transition-all active:scale-[0.98]"
            :class="plan.is_popular ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400' : 'bg-slate-800 text-white hover:bg-slate-700 border border-slate-700'"
          >
            {{ plan.is_free ? (locale === 'ar' ? 'ابدأ مجاناً' : 'Start free') : (locale === 'ar' ? 'ابدأ ثم اشترك' : 'Start then subscribe') }}
          </RouterLink>
        </article>
      </section>

      <section class="grid gap-4 lg:grid-cols-2">
        <div class="rounded-3xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 class="text-lg font-black text-white mb-3">{{ locale === 'ar' ? 'فصل واضح بين الاشتراك والرسائل' : 'Clear separation between subscription and messages' }}</h2>
          <div class="space-y-3 text-sm font-semibold leading-7 text-slate-400">
            <p>{{ locale === 'ar' ? 'اشتراك المنصة يحدد عدد أرقام Meta والمميزات المتاحة مثل Telegram.' : 'The platform subscription controls Meta number limits and features such as Telegram.' }}</p>
            <p>{{ locale === 'ar' ? 'رسوم رسائل WhatsApp تحسبها Meta حسب نوع الرسالة والبلد، ويتم شحنها كرصيد مستقل داخل Wavixa.' : 'WhatsApp message fees are set by Meta by message type and country, and are recharged as an independent Wavixa balance.' }}</p>
          </div>
        </div>
        <div class="rounded-3xl border border-emerald-500/25 bg-emerald-500/10 p-5">
          <div class="flex items-start gap-3">
            <div class="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <MessageCircle class="w-5 h-5" />
            </div>
            <div>
              <h2 class="text-lg font-black text-white mb-2">{{ locale === 'ar' ? 'ابدأ بالتسجيل المجاني' : 'Start with free registration' }}</h2>
              <p class="text-sm font-semibold leading-7 text-emerald-100/80">
                {{ locale === 'ar' ? 'كل حساب جديد يستطيع ربط رقم WhatsApp رسمي واحد عبر Meta مجاناً، ثم الترقية عند الحاجة لتشغيل العمليات أو إضافة أرقام.' : 'Every new account can connect one official Meta WhatsApp number free, then upgrade when it needs operations or additional numbers.' }}
              </p>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>
