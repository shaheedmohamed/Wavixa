<template>
  <DashboardLayout>
    <div class="space-y-6 animate-in fade-in duration-500">
      <!-- Hero -->
      <section class="relative overflow-hidden rounded-3xl border border-emerald-100 bg-gradient-to-br from-emerald-600 via-teal-600 to-slate-900 p-5 sm:p-8 text-white shadow-lg shadow-emerald-900/10">
        <div class="absolute -top-20 -end-20 h-56 w-56 rounded-full bg-white/10 blur-2xl"></div>
        <div class="absolute -bottom-24 -start-24 h-64 w-64 rounded-full bg-emerald-300/20 blur-3xl"></div>
        <div class="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div class="max-w-3xl">
            <div class="mb-4 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-black backdrop-blur">
              <Calculator class="h-3.5 w-3.5" />
              {{ t('calculator.badge') }}
            </div>
            <h1 class="text-2xl sm:text-4xl font-black tracking-tight">{{ t('calculator.title') }}</h1>
            <p class="mt-3 max-w-2xl text-sm sm:text-base font-semibold leading-7 text-emerald-50/90">
              {{ t('calculator.subtitle') }}
            </p>
          </div>
          <div class="grid grid-cols-3 gap-2 text-center sm:min-w-[360px]">
            <div class="rounded-2xl border border-white/15 bg-white/10 px-3 py-3 backdrop-blur">
              <p class="text-[10px] font-black uppercase tracking-wide text-emerald-100">{{ t('calculator.effective_label') }}</p>
              <p class="mt-1 text-sm font-black">2026-10-01</p>
            </div>
            <div class="rounded-2xl border border-white/15 bg-white/10 px-3 py-3 backdrop-blur">
              <p class="text-[10px] font-black uppercase tracking-wide text-emerald-100">{{ t('calculator.currency_label') }}</p>
              <p class="mt-1 text-sm font-black">USD</p>
            </div>
            <div class="rounded-2xl border border-white/15 bg-white/10 px-3 py-3 backdrop-blur">
              <p class="text-[10px] font-black uppercase tracking-wide text-emerald-100">Meta</p>
              <p class="mt-1 text-sm font-black">{{ t('calculator.per_delivered') }}</p>
            </div>
          </div>
        </div>
      </section>

      <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_390px] items-start">
        <div class="space-y-6 min-w-0">
          <!-- Market + sender numbers -->
          <section class="rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
            <div class="grid gap-4 md:grid-cols-2">
              <label class="block">
                <span class="mb-2 block text-xs font-black text-slate-700">{{ t('calculator.market') }}</span>
                <select v-model="selectedMarketKey" class="input-field">
                  <option v-for="market in META_MARKETS" :key="market.key" :value="market.key">
                    {{ marketDisplayName(market) }}
                  </option>
                </select>
                <span class="mt-2 block text-[11px] font-semibold leading-5 text-slate-400">
                  {{ t('calculator.market_help') }}
                </span>
              </label>

              <label class="block">
                <span class="mb-2 block text-xs font-black text-slate-700">{{ t('calculator.sender_numbers') }}</span>
                <input
                  v-model.number="senderNumbersInput"
                  @input="senderTouched = true"
                  type="number"
                  min="1"
                  max="20"
                  step="1"
                  inputmode="numeric"
                  class="input-field"
                />
                <span class="mt-2 block text-[11px] font-semibold leading-5 text-slate-400">
                  {{ t('calculator.sender_numbers_help') }}
                </span>
              </label>
            </div>
          </section>

          <!-- Quantities -->
          <section class="rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
            <div class="mb-5 flex flex-col gap-1">
              <h2 class="text-lg font-black text-slate-900">{{ t('calculator.monthly_quantities') }}</h2>
              <p class="text-xs font-semibold text-slate-500">{{ t('calculator.monthly_quantities_help') }}</p>
            </div>

            <div class="space-y-4">
              <article
                v-for="row in calculationRows"
                :key="row.key"
                class="rounded-2xl border p-4 transition-colors"
                :class="row.quantity > 0 ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/40'"
              >
                <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_170px] sm:items-center">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <h3 class="text-sm font-black text-slate-900">{{ t(`calculator.${row.translationKey}`) }}</h3>
                      <span v-if="row.volumeTiered && row.savings > 0" class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-700">
                        {{ t('calculator.volume_tiered') }}
                      </span>
                      <span v-if="row.freeQuantity > 0" class="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-black text-sky-700">
                        {{ t('calculator.service_free_applied') }}
                      </span>
                      <span v-if="row.unavailable" class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-700">
                        {{ t('calculator.not_available') }}
                      </span>
                    </div>
                    <p class="mt-1 text-xs font-semibold leading-5 text-slate-500">{{ t(`calculator.${row.translationKey}_desc`) }}</p>
                    <p v-if="row.unavailable" class="mt-2 text-[11px] font-bold leading-5 text-amber-700">
                      {{ t('calculator.auth_intl_unavailable') }}
                    </p>
                  </div>

                  <label class="block">
                    <span class="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-400">{{ t('calculator.messages_per_month') }}</span>
                    <input
                      v-model.number="quantities[row.key]"
                      :disabled="row.unavailable"
                      type="number"
                      min="0"
                      step="1"
                      inputmode="numeric"
                      placeholder="0"
                      class="input-field text-center disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </label>
                </div>

                <div v-if="!row.unavailable" class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div class="rounded-xl bg-white/80 border border-slate-200/70 p-3">
                    <p class="text-[10px] font-black uppercase text-slate-400">{{ t('calculator.list_rate') }}</p>
                    <p class="mt-1 text-xs font-black text-slate-800" dir="ltr">{{ formatMoney(row.listRate) }} {{ t('calculator.per_message') }}</p>
                  </div>
                  <div class="rounded-xl bg-white/80 border border-slate-200/70 p-3">
                    <p class="text-[10px] font-black uppercase text-slate-400">{{ t('calculator.chargeable_messages') }}</p>
                    <p class="mt-1 text-xs font-black text-slate-800">{{ formatInteger(row.chargeableQuantity) }}</p>
                    <p v-if="row.freeQuantity" class="text-[10px] font-bold text-sky-600">{{ formatInteger(row.freeQuantity) }} {{ t('calculator.free_messages') }}</p>
                  </div>
                  <div class="rounded-xl bg-white/80 border border-slate-200/70 p-3">
                    <p class="text-[10px] font-black uppercase text-slate-400">{{ t('calculator.effective_rate') }}</p>
                    <p class="mt-1 text-xs font-black text-slate-800" dir="ltr">{{ row.quantity ? formatMoney(row.effectiveRate) : '—' }}</p>
                  </div>
                  <div class="rounded-xl bg-emerald-600 border border-emerald-600 p-3 text-white">
                    <p class="text-[10px] font-black uppercase text-emerald-100">{{ t('calculator.estimated_cost') }}</p>
                    <p class="mt-1 text-sm font-black" dir="ltr">{{ formatMoney(row.cost) }}</p>
                  </div>
                </div>
              </article>
            </div>
          </section>

          <!-- Notes -->
          <section class="rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
            <div class="mb-4 flex items-center gap-2">
              <Info class="h-5 w-5 text-emerald-600" />
              <h2 class="text-lg font-black text-slate-900">{{ t('calculator.important_notes') }}</h2>
            </div>
            <ul class="space-y-3 text-xs sm:text-sm font-semibold leading-6 text-slate-600">
              <li class="flex gap-2"><CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /><span>{{ t('calculator.note_delivered') }}</span></li>
              <li class="flex gap-2"><CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /><span>{{ t('calculator.note_tiers') }}</span></li>
              <li class="flex gap-2"><CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /><span>{{ t('calculator.note_service') }}</span></li>
              <li class="flex gap-2"><CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /><span>{{ t('calculator.note_free_entry') }}</span></li>
              <li class="flex gap-2"><CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /><span>{{ t('calculator.note_estimate') }}</span></li>
            </ul>
            <p class="mt-5 rounded-2xl bg-slate-50 border border-slate-100 px-4 py-3 text-[11px] font-bold leading-5 text-slate-500">
              {{ t('calculator.rate_card_source') }}
            </p>
          </section>
        </div>

        <!-- Sticky summary -->
        <aside class="xl:sticky xl:top-6 rounded-3xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div class="bg-slate-950 px-5 py-5 text-white">
            <div class="flex items-center justify-between gap-3">
              <div>
                <p class="text-[11px] font-black uppercase tracking-wider text-slate-400">{{ t('calculator.summary') }}</p>
                <h2 class="mt-1 text-xl font-black">{{ t('calculator.monthly_estimate') }}</h2>
              </div>
              <span class="rounded-full border border-white/10 bg-white/10 px-2.5 py-1 text-[10px] font-black text-emerald-200">
                {{ t('calculator.estimate_only') }}
              </span>
            </div>
            <p class="mt-4 text-4xl font-black tracking-tight" dir="ltr">{{ formatMoney(totalCost) }}</p>
          </div>

          <div class="p-5 space-y-5">
            <div class="grid grid-cols-2 gap-2">
              <div class="rounded-2xl bg-slate-50 border border-slate-100 p-3">
                <p class="text-[10px] font-black uppercase text-slate-400">{{ t('calculator.total_messages') }}</p>
                <p class="mt-1 text-lg font-black text-slate-900">{{ formatInteger(totalQuantity) }}</p>
              </div>
              <div class="rounded-2xl bg-slate-50 border border-slate-100 p-3">
                <p class="text-[10px] font-black uppercase text-slate-400">{{ t('calculator.chargeable_total') }}</p>
                <p class="mt-1 text-lg font-black text-slate-900">{{ formatInteger(totalChargeableQuantity) }}</p>
              </div>
            </div>

            <div v-if="hasEstimate" class="space-y-2.5">
              <h3 class="text-xs font-black uppercase tracking-wide text-slate-400">{{ t('calculator.breakdown') }}</h3>
              <div v-for="row in positiveRows" :key="row.key" class="flex items-center justify-between gap-3 text-xs font-bold text-slate-600">
                <span class="min-w-0 truncate">{{ t(`calculator.${row.translationKey}`) }} · {{ formatInteger(row.quantity) }}</span>
                <span class="shrink-0 text-slate-900" dir="ltr">{{ formatMoney(row.cost) }}</span>
              </div>
            </div>

            <div v-else class="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs font-bold leading-6 text-slate-500">
              {{ t('calculator.empty_summary') }}
            </div>

            <div class="space-y-2 border-t border-slate-100 pt-4 text-xs font-bold text-slate-600">
              <div class="flex items-center justify-between gap-3">
                <span>{{ t('calculator.list_total') }}</span>
                <span dir="ltr">{{ formatMoney(totalListCost) }}</span>
              </div>
              <div class="flex items-center justify-between gap-3 text-emerald-700">
                <span>{{ t('calculator.volume_savings') }}</span>
                <span dir="ltr">{{ formatMoney(totalSavings) }}</span>
              </div>
              <div class="flex items-center justify-between gap-3 text-sky-700">
                <span>{{ t('calculator.service_free_total') }}</span>
                <span>{{ formatInteger(totalFreeQuantity) }}</span>
              </div>
            </div>

            <div class="space-y-2.5">
              <a
                v-if="hasEstimate"
                :href="whatsappRechargeUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-700 active:scale-[0.98]"
              >
                <MessageCircle class="h-4 w-4" />
                {{ t('calculator.request_recharge') }}
              </a>
              <button
                v-else
                type="button"
                disabled
                class="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-2xl bg-slate-100 px-4 py-3.5 text-sm font-black text-slate-400"
              >
                <MessageCircle class="h-4 w-4" />
                {{ t('calculator.request_recharge') }}
              </button>

              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  @click="copySummary"
                  :disabled="!hasEstimate"
                  class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-black text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
                >
                  <Copy class="h-3.5 w-3.5" />
                  {{ copied ? t('calculator.copied') : t('calculator.copy_summary') }}
                </button>
                <button
                  type="button"
                  @click="resetCalculator"
                  class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-black text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <RotateCcw class="h-3.5 w-3.5" />
                  {{ t('calculator.reset') }}
                </button>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </DashboardLayout>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { Calculator, CheckCircle2, Copy, Info, MessageCircle, RotateCcw } from 'lucide-vue-next';
import DashboardLayout from '@/layouts/DashboardLayout.vue';
import auth from '@/services/auth';
import { usePlatformAccess } from '@/composables/usePlatformAccess';
import { isRTL, locale, t } from '@/i18n';
import { META_MARKETS, META_RATE_CARD } from '@/data/metaPricing';
import { COMPANY_WHATSAPP_NUMBER } from '@/config/company';
import { calculateTieredCost, positiveInteger } from '@/utils/metaPricing';

const arabicMarketNames = {
  argentina: 'الأرجنتين',
  bangladesh: 'بنغلاديش',
  brazil: 'البرازيل',
  chile: 'تشيلي',
  colombia: 'كولومبيا',
  egypt: 'مصر',
  france: 'فرنسا',
  germany: 'ألمانيا',
  hong_kong: 'هونج كونج',
  hungary: 'المجر',
  india: 'الهند',
  indonesia: 'إندونيسيا',
  iraq: 'العراق',
  israel: 'إسرائيل',
  italy: 'إيطاليا',
  kazakhstan: 'كازاخستان',
  kuwait: 'الكويت',
  malaysia: 'ماليزيا',
  mexico: 'المكسيك',
  morocco: 'المغرب',
  netherlands: 'هولندا',
  nepal: 'نيبال',
  nigeria: 'نيجيريا',
  oman: 'عمان',
  pakistan: 'باكستان',
  peru: 'بيرو',
  poland: 'بولندا',
  qatar: 'قطر',
  romania: 'رومانيا',
  russia: 'روسيا',
  saudi_arabia: 'السعودية',
  singapore: 'سنغافورة',
  south_africa: 'جنوب أفريقيا',
  spain: 'إسبانيا',
  sri_lanka: 'سريلانكا',
  turkey: 'تركيا',
  ukraine: 'أوكرانيا',
  united_arab_emirates: 'الإمارات',
  united_kingdom: 'المملكة المتحدة',
  north_america: 'أمريكا الشمالية',
  rest_of_africa: 'باقي أفريقيا',
  rest_of_asia_pacific: 'باقي آسيا والمحيط الهادئ',
  rest_of_central_eastern_europe: 'باقي وسط وشرق أوروبا',
  rest_of_latin_america: 'باقي أمريكا اللاتينية',
  rest_of_middle_east: 'باقي الشرق الأوسط',
  rest_of_western_europe: 'باقي غرب أوروبا',
  other: 'أخرى',
};

const whatsappArabicLabels = {
  marketing: 'تسويقية',
  utility: 'خدمية/معاملات',
  authentication: 'توثيق',
  authenticationInternational: 'توثيق دولي',
  service: 'خدمة/ردود',
};

const categories = [
  { key: 'marketing', translationKey: 'marketing', volumeTiered: false },
  { key: 'utility', translationKey: 'utility', volumeTiered: true },
  { key: 'authentication', translationKey: 'authentication', volumeTiered: true },
  { key: 'authenticationInternational', translationKey: 'authentication_international', volumeTiered: true },
  { key: 'service', translationKey: 'service', volumeTiered: false, service: true },
];

const quantities = reactive({
  marketing: 0,
  utility: 0,
  authentication: 0,
  authenticationInternational: 0,
  service: 0,
});

const selectedMarketKey = ref('egypt');
const senderNumbersInput = ref(1);
const senderTouched = ref(false);
const copied = ref(false);
const { loadPlatformAccess } = usePlatformAccess();

const selectedMarket = computed(() => META_MARKETS.find((market) => market.key === selectedMarketKey.value) || META_MARKETS[0]);
const senderNumbers = computed(() => Math.min(20, Math.max(1, positiveInteger(senderNumbersInput.value) || 1)));

const calculationRows = computed(() => categories.map((category) => {
  const quantity = positiveInteger(quantities[category.key]);
  const market = selectedMarket.value;
  const listRate = market?.rates?.[category.key];
  const unavailable = listRate === null || listRate === undefined;

  if (unavailable) {
    return {
      ...category,
      quantity,
      unavailable: true,
      listRate: 0,
      chargeableQuantity: 0,
      freeQuantity: 0,
      effectiveRate: 0,
      cost: 0,
      baselineCost: 0,
      savings: 0,
    };
  }

  let chargeableQuantity = quantity;
  let freeQuantity = 0;
  let cost = 0;
  let baselineCost = quantity * listRate;
  let savings = 0;
  let tierResult = null;

  if (category.service) {
    const freeAllowance = META_RATE_CARD.serviceFreeMessagesPerNumber * senderNumbers.value;
    freeQuantity = Math.min(quantity, freeAllowance);
    chargeableQuantity = Math.max(0, quantity - freeQuantity);
    cost = chargeableQuantity * listRate;
    baselineCost = cost;
  } else if (category.volumeTiered) {
    tierResult = calculateTieredCost(quantity, market?.tiers?.[category.key] || []);
    cost = tierResult.cost;
    baselineCost = tierResult.listCost;
    savings = tierResult.savings;
  } else {
    cost = quantity * listRate;
  }

  return {
    ...category,
    quantity,
    unavailable: false,
    listRate,
    chargeableQuantity,
    freeQuantity,
    effectiveRate: quantity ? cost / quantity : listRate,
    cost,
    baselineCost,
    savings,
    tierResult,
  };
}));

const positiveRows = computed(() => calculationRows.value.filter((row) => row.quantity > 0 && !row.unavailable));
const totalQuantity = computed(() => calculationRows.value.reduce((sum, row) => sum + row.quantity, 0));
const totalChargeableQuantity = computed(() => calculationRows.value.reduce((sum, row) => sum + row.chargeableQuantity, 0));
const totalFreeQuantity = computed(() => calculationRows.value.reduce((sum, row) => sum + row.freeQuantity, 0));
const totalCost = computed(() => calculationRows.value.reduce((sum, row) => sum + row.cost, 0));
const totalListCost = computed(() => calculationRows.value.reduce((sum, row) => sum + row.baselineCost, 0));
const totalSavings = computed(() => Math.max(0, totalListCost.value - totalCost.value));
const hasEstimate = computed(() => totalQuantity.value > 0);

const marketDisplayName = (market) => {
  if (!isRTL.value) return market.name;
  return arabicMarketNames[market.key] || market.name;
};

const formatInteger = (value) => new Intl.NumberFormat(locale.value === 'ar' ? 'ar-EG' : 'en-US', {
  maximumFractionDigits: 0,
}).format(value || 0);

const formatMoney = (value) => new Intl.NumberFormat(locale.value === 'ar' ? 'ar-EG' : 'en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
}).format(value || 0);

const plainUsd = (value) => {
  let formatted = (Math.round((value || 0) * 10000) / 10000).toFixed(4);
  formatted = formatted.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `$${formatted}`;
};

const rechargeMessage = computed(() => {
  const user = auth.getUser();
  const lines = [
    'مرحباً، أريد شحن رصيد رسائل Meta لحسابي في Wavixa.',
    `الحساب: ${user?.email || user?.name || 'غير محدد'}`,
    `السوق: ${selectedMarket.value.name}`,
    `عدد أرقام الإرسال: ${senderNumbers.value}`,
    '',
    'التفصيل الشهري المطلوب:',
  ];

  positiveRows.value.forEach((row) => {
    lines.push(`- ${whatsappArabicLabels[row.key]}: ${row.quantity.toLocaleString('en-US')} رسالة ≈ ${plainUsd(row.cost)}`);
  });

  lines.push('');
  lines.push(`إجمالي الرسائل: ${totalQuantity.value.toLocaleString('en-US')}`);
  if (totalFreeQuantity.value > 0) {
    lines.push(`رسائل خدمة مجانية ضمن الحد الشهري: ${totalFreeQuantity.value.toLocaleString('en-US')}`);
  }
  if (totalSavings.value > 0) {
    lines.push(`وفورات شرائح الحجم التقديرية: ${plainUsd(totalSavings.value)}`);
  }
  lines.push(`إجمالي تكلفة Meta التقديرية: ${plainUsd(totalCost.value)}`);
  lines.push('أرجو تأكيد قيمة الشحن النهائية وطريقة الدفع.');

  return lines.join('\n');
});

const whatsappRechargeUrl = computed(() => `https://wa.me/${COMPANY_WHATSAPP_NUMBER}?text=${encodeURIComponent(rechargeMessage.value)}`);

const copySummary = async () => {
  if (!hasEstimate.value) return;
  try {
    await navigator.clipboard.writeText(rechargeMessage.value);
  } catch (error) {
    const textarea = document.createElement('textarea');
    textarea.value = rechargeMessage.value;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
  }
  copied.value = true;
  window.setTimeout(() => { copied.value = false; }, 1800);
};

const resetCalculator = () => {
  Object.keys(quantities).forEach((key) => { quantities[key] = 0; });
  copied.value = false;
};

watch(selectedMarketKey, () => {
  if (!selectedMarket.value?.rates?.authenticationInternational) {
    quantities.authenticationInternational = 0;
  }
});

onMounted(async () => {
  const subscription = await loadPlatformAccess();
  if (!senderTouched.value) {
    senderNumbersInput.value = Math.min(20, Math.max(1, positiveInteger(subscription?.meta_numbers_limit) || 1));
  }
});
</script>

<style scoped>
.input-field {
  @apply w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-900 outline-none transition-all placeholder:text-slate-300 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10;
}
</style>
