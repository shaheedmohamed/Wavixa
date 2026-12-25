<template>
  <DashboardLayout>
    <div class="min-h-[calc(100vh-4rem)] -m-4 sm:-m-6 lg:-m-8 bg-slate-50 p-4 sm:p-6 lg:p-8" :dir="isRTL ? 'rtl' : 'ltr'">
      <div class="max-w-7xl mx-auto space-y-8">
        <section class="text-center pt-2">
          <div class="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700 mb-4">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            {{ isRTL ? 'اشتراكات منصة Wavixa' : 'Wavixa platform subscriptions' }}
          </div>
          <h1 class="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight mb-3">
            {{ isRTL ? 'اختر باقة تشغيل WhatsApp الرسمي' : 'Choose your official WhatsApp plan' }}
          </h1>
          <p class="max-w-2xl mx-auto text-sm sm:text-base font-semibold leading-7 text-slate-500">
            {{ isRTL
              ? 'الاشتراك يفتح تشغيل المنصة وعدد أرقام Meta المسموح بها. تكلفة رسائل WhatsApp من Meta منفصلة تماماً ويتم شحنها كرصيد مستقل.'
              : 'Your subscription unlocks platform operations and Meta number limits. Meta message costs are separate and recharged as an independent balance.' }}
          </p>
        </section>

        <div v-if="loading" class="flex justify-center py-16">
          <div class="w-11 h-11 rounded-full border-4 border-slate-200 border-t-emerald-500 animate-spin"></div>
        </div>

        <div v-else-if="error" class="max-w-xl mx-auto rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
          <p class="text-sm font-bold text-red-700">{{ error }}</p>
          <button @click="loadSubscription" class="mt-3 text-xs font-black text-red-600 underline">{{ isRTL ? 'إعادة المحاولة' : 'Retry' }}</button>
        </div>

        <template v-else>
          <section class="grid gap-4 lg:grid-cols-3">
            <div class="lg:col-span-2 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
              <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-100">
                <div>
                  <p class="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1">{{ isRTL ? 'الباقة الحالية' : 'Current plan' }}</p>
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-2xl font-black text-slate-900">{{ subscription?.plan?.name || 'Free' }}</h2>
                    <span class="rounded-full border px-2.5 py-1 text-[10px] font-black uppercase" :class="statusBadgeClass">
                      {{ subscription?.status || 'active' }}
                    </span>
                  </div>
                </div>
                <div v-if="subscription?.ends_at" class="text-xs font-bold text-slate-500">
                  {{ isRTL ? 'ينتهي في' : 'Ends on' }}: {{ formatDate(subscription.ends_at) }}
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
                <div class="rounded-2xl bg-slate-50 border border-slate-100 p-4">
                  <p class="text-[10px] font-black uppercase text-slate-400 mb-1">{{ isRTL ? 'أرقام Meta' : 'Meta numbers' }}</p>
                  <p class="text-xl font-black text-slate-900">{{ subscription?.meta_numbers_limit || 1 }}</p>
                </div>
                <div class="rounded-2xl bg-slate-50 border border-slate-100 p-4">
                  <p class="text-[10px] font-black uppercase text-slate-400 mb-1">Telegram</p>
                  <p class="text-xl font-black" :class="subscription?.telegram_enabled ? 'text-emerald-600' : 'text-slate-400'">
                    {{ subscription?.telegram_enabled ? (isRTL ? 'متاح' : 'Enabled') : (isRTL ? 'مغلق' : 'Locked') }}
                  </p>
                </div>
                <div class="rounded-2xl bg-slate-50 border border-slate-100 p-4">
                  <p class="text-[10px] font-black uppercase text-slate-400 mb-1">{{ isRTL ? 'تشغيل المنصة' : 'Platform access' }}</p>
                  <p class="text-xl font-black" :class="subscription?.platform_access ? 'text-emerald-600' : 'text-amber-600'">
                    {{ subscription?.platform_access ? (isRTL ? 'مفتوح' : 'Active') : (isRTL ? 'يتطلب اشتراكاً' : 'Requires plan') }}
                  </p>
                </div>
              </div>
            </div>

            <div class="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-5 sm:p-6 shadow-sm">
              <p class="text-[11px] font-black uppercase tracking-wider text-emerald-700 mb-1">{{ isRTL ? 'رصيد رسائل Meta' : 'Meta message balance' }}</p>
              <p class="text-3xl font-black text-emerald-700 mb-2">{{ formatNumber(subscription?.message_balance ?? subscription?.messages_remaining) }}</p>
              <p class="text-xs font-bold leading-6 text-emerald-800/80">
                {{ isRTL
                  ? 'هذا الرصيد مستقل عن الاشتراك ويُستهلك حسب تكلفة الرسائل. شحن الرصيد يتم منفصلاً بعد حساب التكلفة.'
                  : 'This balance is independent from your subscription and is consumed by message usage. Recharging is handled separately after cost calculation.' }}
              </p>
              <router-link
                to="/message-calculator"
                class="mt-4 inline-flex w-full items-center justify-center rounded-2xl bg-emerald-600 px-4 py-3 text-xs font-black text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-700 active:scale-[0.98]"
              >
                {{ isRTL ? 'احسب تكلفة الرسائل واطلب الشحن' : 'Calculate message cost and request recharge' }}
              </router-link>
            </div>
          </section>

          <section id="plans" data-tour="subscription-plans" class="space-y-5">
            <div class="text-center">
              <h2 class="text-2xl font-black text-slate-900">{{ isRTL ? 'الباقات المتاحة' : 'Available plans' }}</h2>
              <p class="text-sm font-semibold text-slate-500 mt-2">
                {{ isRTL ? 'كل الأسعار التالية لاشتراك المنصة فقط ولا تشمل تكلفة رسائل Meta.' : 'All prices below are for the platform subscription only and do not include Meta message costs.' }}
              </p>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              <article
                v-for="plan in plans"
                :key="plan.slug"
                class="relative rounded-3xl border bg-white p-5 shadow-sm flex flex-col transition-all"
                :class="plan.is_popular ? 'border-emerald-300 ring-2 ring-emerald-100' : 'border-slate-200'"
              >
                <div v-if="plan.is_popular" class="absolute -top-3 right-4 rounded-full bg-emerald-600 px-3 py-1 text-[10px] font-black text-white shadow">
                  {{ isRTL ? 'الأكثر اختياراً' : 'Popular' }}
                </div>

                <div class="flex items-center gap-2 mb-3">
                  <span v-if="plan.is_free" class="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-black text-slate-600">{{ isRTL ? 'مجاني' : 'Free' }}</span>
                  <span v-if="isCurrentPlan(plan)" class="rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-black text-emerald-700">{{ isRTL ? 'باقتك الحالية' : 'Current' }}</span>
                </div>

                <h3 class="text-xl font-black text-slate-900">{{ localizedPlanName(plan) }}</h3>
                <p class="mt-1 min-h-10 text-xs font-semibold leading-5 text-slate-500">{{ localizedPlanDescription(plan) }}</p>

                <div class="mt-4 mb-4 flex items-baseline gap-1.5">
                  <span class="text-4xl font-black text-slate-900">{{ formatPrice(plan.price) }}</span>
                  <span v-if="Number(plan.price) > 0" class="text-sm font-bold text-slate-400">{{ isRTL ? '/ شهرياً' : '/ month' }}</span>
                </div>

                <div class="rounded-2xl border border-slate-100 bg-slate-50 p-3 mb-4">
                  <p class="text-sm font-black text-emerald-700">
                    {{ plan.meta_numbers_limit }} {{ isRTL ? 'أرقام Meta إجمالاً' : 'total Meta numbers' }}
                  </p>
                  <p class="text-[11px] font-bold text-slate-500 mt-1">
                    Telegram: {{ plan.telegram_enabled ? (isRTL ? 'متاح' : 'included') : (isRTL ? 'غير متاح' : 'not included') }}
                  </p>
                </div>

                <ul class="space-y-2.5 mb-5">
                  <li v-for="feature in localizedFeatures(plan)" :key="feature" class="flex items-start gap-2 text-xs font-bold leading-5 text-slate-600">
                    <span class="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                      <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" /></svg>
                    </span>
                    <span>{{ feature }}</span>
                  </li>
                </ul>

                <div class="mt-auto">
                  <div v-if="plan.is_free" class="w-full rounded-2xl border border-slate-200 bg-slate-50 py-3 text-center text-sm font-black text-slate-500">
                    {{ isRTL ? 'تسجيل تلقائي لكل حساب جديد' : 'Automatic for every new account' }}
                  </div>
                  <div v-else-if="selectedPlanSlug === plan.slug" class="space-y-3">
                    <PayPalButton :plan="plan" @success="handlePaymentSuccess" @error="handlePaymentError" />
                    <button @click="selectedPlanSlug = null" class="w-full text-center text-[11px] font-black text-slate-400 hover:text-red-500">
                      {{ isRTL ? 'إلغاء' : 'Cancel' }}
                    </button>
                  </div>
                  <button
                    v-else
                    @click="selectedPlanSlug = plan.slug"
                    class="w-full rounded-2xl py-3.5 text-sm font-black transition-all active:scale-[0.98]"
                    :class="plan.is_popular ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20 hover:bg-emerald-700' : 'bg-slate-900 text-white hover:bg-slate-800'"
                  >
                    {{ isCurrentPlan(plan) ? (isRTL ? 'تجديد الباقة' : 'Renew plan') : (isRTL ? 'اشترك الآن' : 'Subscribe now') }}
                  </button>
                </div>
              </article>
            </div>
          </section>

          <section class="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6">
            <h2 class="text-xl font-black text-slate-900 mb-4">{{ isRTL ? 'مقارنة سريعة' : 'Quick comparison' }}</h2>
            <div class="overflow-x-auto">
              <table class="w-full min-w-[620px] text-sm" :class="isRTL ? 'text-right' : 'text-left'">
                <thead>
                  <tr class="border-b border-slate-100 text-xs font-black text-slate-400">
                    <th class="py-3 px-3">{{ isRTL ? 'الميزة' : 'Feature' }}</th>
                    <th v-for="plan in plans" :key="plan.slug" class="py-3 px-3 text-center">{{ localizedPlanName(plan) }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 font-bold text-slate-700">
                  <tr>
                    <td class="py-3 px-3">{{ isRTL ? 'أرقام Meta المسموحة' : 'Allowed Meta numbers' }}</td>
                    <td v-for="plan in plans" :key="plan.slug" class="py-3 px-3 text-center">{{ plan.meta_numbers_limit }}</td>
                  </tr>
                  <tr>
                    <td class="py-3 px-3">Telegram</td>
                    <td v-for="plan in plans" :key="plan.slug" class="py-3 px-3 text-center">{{ plan.telegram_enabled ? (isRTL ? 'متاح' : 'Yes') : '—' }}</td>
                  </tr>
                  <tr>
                    <td class="py-3 px-3">{{ isRTL ? 'تشغيل العمليات' : 'Operations enabled' }}</td>
                    <td v-for="plan in plans" :key="plan.slug" class="py-3 px-3 text-center">{{ plan.is_free ? (isRTL ? 'بعد الاشتراك' : 'After upgrade') : (isRTL ? 'متاح' : 'Yes') }}</td>
                  </tr>
                  <tr>
                    <td class="py-3 px-3">{{ isRTL ? 'تكلفة رسائل Meta' : 'Meta message cost' }}</td>
                    <td v-for="plan in plans" :key="plan.slug" class="py-3 px-3 text-center">{{ isRTL ? 'منفصلة' : 'Separate' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6">
            <h2 class="text-xl font-black text-slate-900 mb-4">{{ isRTL ? 'أسئلة مهمة' : 'Important questions' }}</h2>
            <div class="grid gap-3 md:grid-cols-2">
              <div v-for="item in faqList" :key="item.q" class="rounded-2xl bg-slate-50 border border-slate-100 p-4">
                <h3 class="text-sm font-black text-slate-900 mb-2">{{ item.q }}</h3>
                <p class="text-xs font-semibold leading-6 text-slate-500">{{ item.a }}</p>
              </div>
            </div>
          </section>

          <section class="rounded-3xl border border-slate-200 bg-white overflow-hidden">
            <div class="p-5 border-b border-slate-100">
              <h2 class="text-xl font-black text-slate-900">{{ isRTL ? 'سجل الفواتير والمدفوعات' : 'Billing history' }}</h2>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full min-w-[620px] text-sm" :class="isRTL ? 'text-right' : 'text-left'">
                <thead>
                  <tr class="bg-slate-50 text-xs font-black text-slate-400 border-b border-slate-100">
                    <th class="px-5 py-3">{{ isRTL ? 'التاريخ' : 'Date' }}</th>
                    <th class="px-5 py-3">{{ isRTL ? 'النوع' : 'Type' }}</th>
                    <th class="px-5 py-3">{{ isRTL ? 'الباقة' : 'Plan' }}</th>
                    <th class="px-5 py-3">{{ isRTL ? 'الحالة' : 'Status' }}</th>
                    <th class="px-5 py-3 text-end">{{ isRTL ? 'المبلغ' : 'Amount' }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 font-semibold text-slate-600">
                  <tr v-if="transactions.length === 0">
                    <td colspan="5" class="px-5 py-10 text-center text-slate-400">{{ isRTL ? 'لا توجد معاملات بعد' : 'No transactions yet' }}</td>
                  </tr>
                  <tr v-for="transaction in transactions" :key="transaction.id" class="hover:bg-slate-50">
                    <td class="px-5 py-3">{{ formatDate(transaction.created_at) }}</td>
                    <td class="px-5 py-3 capitalize">{{ transaction.type }}</td>
                    <td class="px-5 py-3 text-emerald-700">{{ transaction.plan?.name || '-' }}</td>
                    <td class="px-5 py-3">{{ transaction.status }}</td>
                    <td class="px-5 py-3 text-end font-black text-slate-900">{{ formatPrice(transaction.amount) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>
      </div>
    </div>
  </DashboardLayout>
</template>

<script>
import { ref, computed, onMounted } from 'vue';
import api from '@/services/api';
import { isRTL } from '@/i18n';
import PayPalButton from '@/components/PayPalButton.vue';
import DashboardLayout from '@/layouts/DashboardLayout.vue';

export default {
  name: 'Subscription',
  components: { DashboardLayout, PayPalButton },
  setup() {
    const subscription = ref({});
    const plans = ref([]);
    const transactions = ref([]);
    const loading = ref(true);
    const error = ref('');
    const selectedPlanSlug = ref(null);

    const statusBadgeClass = computed(() => {
      const status = subscription.value?.status;
      if (status === 'active') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      if (status === 'cancelled') return 'bg-red-50 text-red-700 border-red-200';
      return 'bg-amber-50 text-amber-700 border-amber-200';
    });

    const faqList = computed(() => isRTL.value ? [
      { q: 'هل سعر الباقة يشمل رسائل WhatsApp؟', a: 'لا. سعر الباقة مقابل تشغيل المنصة وحدود الأرقام فقط. رسوم رسائل Meta منفصلة وتُشحن كرصيد مستقل.' },
      { q: 'ماذا يحصل عليه الحساب المجاني؟', a: 'يمكنه ربط رقم Meta رسمي واحد وتصفح المنصة، لكن العمليات الفعلية تتطلب الاشتراك في إحدى الباقات.' },
      { q: 'هل الرقم المجاني يحسب ضمن حد الباقة؟', a: 'نعم. باقة 20$ تسمح برقمين إجمالاً، وباقة 25$ بثلاثة أرقام، وباقة 35$ بخمسة أرقام.' },
      { q: 'متى يتم فتح Telegram؟', a: 'Telegram متاح فقط مع باقة Meta Business بسعر 35$ شهرياً.' },
    ] : [
      { q: 'Does the plan price include WhatsApp messages?', a: 'No. The plan pays for platform access and number limits only. Meta messaging fees are separate and recharged as an independent balance.' },
      { q: 'What does the free account include?', a: 'It can connect one official Meta number and browse the platform, but real operations require a paid subscription.' },
      { q: 'Does the free number count toward the plan limit?', a: 'Yes. The $20 plan allows 2 total numbers, $25 allows 3, and $35 allows 5.' },
      { q: 'When is Telegram enabled?', a: 'Telegram is available only with the $35/month Meta Business plan.' },
    ]);

    const loadSubscription = async () => {
      try {
        loading.value = true;
        error.value = '';
        const [subRes, plansRes, txRes] = await Promise.all([
          api.get('/subscription'),
          api.get('/plans'),
          api.get('/billing/transactions'),
        ]);

        if (subRes.success) subscription.value = subRes.data;
        if (plansRes.success) plans.value = (plansRes.data || []).sort((a, b) => Number(a.price) - Number(b.price));
        if (txRes.success) transactions.value = txRes.data?.data || [];
        if (!subRes.success) error.value = subRes.message || (isRTL.value ? 'فشل تحميل الاشتراك' : 'Failed to load subscription');
      } catch (err) {
        error.value = err.data?.message || (isRTL.value ? 'فشل تحميل البيانات' : 'Failed to load data');
      } finally {
        loading.value = false;
      }
    };

    const isCurrentPlan = (plan) => subscription.value?.plan?.slug === plan.slug;

    const localizedPlanName = (plan) => {
      if (!isRTL.value) return plan.name;
      return {
        free: 'الحساب المجاني',
        'meta-basic': 'الباقة الأساسية',
        'meta-growth': 'الباقة المتقدمة',
        'meta-business': 'باقة الأعمال',
      }[plan.slug] || plan.name;
    };

    const localizedPlanDescription = (plan) => {
      const ar = {
        free: 'ربط رقم Meta واحد مع تصفح المنصة قبل الاشتراك.',
        'meta-basic': 'تشغيل المنصة مع رقمين إجمالاً على WhatsApp الرسمي.',
        'meta-growth': 'تشغيل المنصة مع ثلاثة أرقام إجمالاً على WhatsApp الرسمي.',
        'meta-business': 'تشغيل خمسة أرقام WhatsApp رسمية مع فتح Telegram.',
      };
      const en = {
        free: 'Connect one Meta number and browse the platform before upgrading.',
        'meta-basic': 'Run the platform with 2 total official WhatsApp numbers.',
        'meta-growth': 'Run the platform with 3 total official WhatsApp numbers.',
        'meta-business': 'Run 5 official WhatsApp numbers with Telegram enabled.',
      };
      return (isRTL.value ? ar : en)[plan.slug] || plan.description;
    };

    const localizedFeatures = (plan) => {
      const ar = {
        free: ['رقم Meta واحد', 'تصفح كل الصفحات', 'العمليات مقفلة حتى الاشتراك', 'رسائل Meta منفصلة'],
        'meta-basic': ['رقمان إجمالاً', 'تشغيل الرسائل والحملات', 'API والقوالب والمحادثات', 'رسائل Meta منفصلة'],
        'meta-growth': ['3 أرقام إجمالاً', 'كل مميزات الباقة الأساسية', 'مناسب للفرق الصغيرة', 'رسائل Meta منفصلة'],
        'meta-business': ['5 أرقام إجمالاً', 'فتح Telegram', 'كل مميزات المنصة', 'رسائل Meta منفصلة'],
      };
      const en = {
        free: ['1 Meta number', 'Browse all pages', 'Operations locked until upgrade', 'Meta messages billed separately'],
        'meta-basic': ['2 total numbers', 'Messages and campaigns', 'API, templates and chats', 'Meta messages billed separately'],
        'meta-growth': ['3 total numbers', 'Everything in Basic', 'For growing teams', 'Meta messages billed separately'],
        'meta-business': ['5 total numbers', 'Telegram enabled', 'Full platform access', 'Meta messages billed separately'],
      };
      return (isRTL.value ? ar : en)[plan.slug] || plan.features || [];
    };

    const formatNumber = (value) => Number(value || 0).toLocaleString();
    const formatPrice = (price) => Number(price || 0) <= 0 ? (isRTL.value ? 'مجاناً' : 'Free') : `$${Number(price).toLocaleString()}`;
    const formatDate = (date) => date ? new Date(date).toLocaleDateString(isRTL.value ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '-';

    const handlePaymentSuccess = async () => {
      selectedPlanSlug.value = null;
      await loadSubscription();
      alert(isRTL.value ? 'تم تفعيل الاشتراك بنجاح.' : 'Subscription activated successfully.');
    };

    const handlePaymentError = (err) => {
      error.value = err?.data?.message || err?.message || (isRTL.value ? 'فشلت عملية الدفع' : 'Payment failed');
    };

    onMounted(loadSubscription);

    return {
      subscription,
      plans,
      transactions,
      loading,
      error,
      selectedPlanSlug,
      statusBadgeClass,
      faqList,
      loadSubscription,
      isCurrentPlan,
      localizedPlanName,
      localizedPlanDescription,
      localizedFeatures,
      formatNumber,
      formatPrice,
      formatDate,
      handlePaymentSuccess,
      handlePaymentError,
      isRTL,
    };
  },
};
</script>
