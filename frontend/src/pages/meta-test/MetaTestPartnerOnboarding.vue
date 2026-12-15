<template>
  <div class="max-w-3xl mx-auto py-10 px-4">
    <div class="bg-white border border-gray-100 rounded-3xl p-8 text-center shadow-2xs">
      <div class="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-2xl font-black mb-4">✓</div>
      <h2 class="text-xl font-black text-gray-900 mb-2">{{ isRTL ? 'منصة الشركاء — Meta الرسمي' : 'Partner Platform — Official Meta' }}</h2>
      <p class="text-sm text-gray-500 font-bold leading-relaxed">
        {{ isRTL
          ? 'نظام ربط الشركاء بأرقام عملائهم على واتساب الرسمي عبر API — قيد التفعيل حالياً.'
          : 'Partner API onboarding for official WhatsApp numbers — being enabled right now.' }}
      </p>
    </div>
  </div>
</template>

<script setup>
import { isRTL } from '@/i18n';
</script>
