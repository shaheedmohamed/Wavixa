<template>
  <div
    class="rounded-3xl border border-amber-200/80 bg-gradient-to-br from-amber-50 to-orange-50/60 p-5 sm:p-6 shadow-sm"
    :dir="isRTL ? 'rtl' : 'ltr'"
    role="status"
  >
    <div class="flex flex-col sm:flex-row sm:items-center gap-4">
      <div class="w-12 h-12 rounded-2xl bg-white/80 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0 shadow-xs">
        <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
      </div>
      <div class="flex-1 min-w-0">
        <h3 class="text-sm sm:text-base font-black text-amber-900 mb-1">{{ resolvedTitle }}</h3>
        <p class="text-xs sm:text-sm text-amber-800/90 leading-relaxed font-medium">{{ resolvedDescription }}</p>
      </div>
      <router-link
        to="/subscription"
        class="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-black rounded-2xl transition-all shadow-sm active:scale-95 shrink-0"
      >
        {{ isRTL ? 'عرض الباقات' : 'View plans' }}
        <span aria-hidden="true">{{ isRTL ? '←' : '→' }}</span>
      </router-link>
    </div>
  </div>
</template>

<script>
import { computed } from 'vue';
import { isRTL } from '@/i18n';

export default {
  name: 'SubscriptionLockCard',
  props: {
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    requiresBusiness: { type: Boolean, default: false },
  },
  setup(props) {
    const resolvedTitle = computed(() => {
      if (props.title) return props.title;
      if (props.requiresBusiness) return isRTL.value ? 'Telegram متاح مع باقة الأعمال' : 'Telegram requires Meta Business';
      return isRTL.value ? 'هذه العملية تتطلب اشتراكاً' : 'This operation requires a subscription';
    });

    const resolvedDescription = computed(() => {
      if (props.description) return props.description;
      if (props.requiresBusiness) {
        return isRTL.value
          ? 'يمكنك تصفح الصفحة الآن، لكن ربط Telegram واستخدام عملياته متاح فقط في باقة Meta Business بسعر 35$ شهرياً.'
          : 'You can browse this page, but connecting Telegram and using its operations is available only on the $35/month Meta Business plan.';
      }
      return isRTL.value
        ? 'يمكنك تصفح الصفحة ومعرفة المميزات، لكن تشغيل العمليات الفعلية يتطلب الاشتراك في إحدى باقات Meta. ربط أول رقم Meta يظل متاحاً مجاناً.'
        : 'You can browse this page and explore the features, but running operations requires a Meta plan. Connecting your first Meta number remains free.';
    });

    return { isRTL, resolvedTitle, resolvedDescription };
  },
};
</script>
