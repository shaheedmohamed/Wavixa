<template>
  <div class="min-h-screen flex items-center justify-center p-4" :dir="isRTL ? 'rtl' : 'ltr'">
    <div class="w-full max-w-md">

      <!-- Loading -->
      <div v-if="state === 'loading'" class="bg-white rounded-3xl border border-gray-100 shadow-2xs p-10 text-center">
        <div class="w-10 h-10 mx-auto border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
        <p class="mt-4 text-sm font-bold text-gray-400">{{ isRTL ? 'جاري تجهيز رابط الربط…' : 'Preparing your connect link…' }}</p>
      </div>

      <!-- Ready -->
      <div v-else-if="state === 'ready'" class="bg-white rounded-3xl border border-gray-100 shadow-2xs overflow-hidden">
        <div class="bg-gradient-to-l from-emerald-600 to-emerald-500 p-6 text-center text-white">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-white/15 flex items-center justify-center mb-3">
            <svg class="w-8 h-8" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
          </div>
          <h1 class="text-lg font-black">{{ isRTL ? 'ربط رقمك على واتساب الرسمي' : 'Connect your number to official WhatsApp' }}</h1>
          <p class="text-xs text-emerald-100 font-bold mt-1">Wavixa · Meta Business Platform ✓</p>
        </div>
        <div class="p-6 space-y-5">
          <p v-if="session.label" class="text-center text-sm font-black text-gray-800">{{ session.label }}</p>
          <ol class="space-y-2.5 text-[13px] font-bold text-gray-600">
            <li class="flex items-start gap-2.5"><span class="w-5 h-5 shrink-0 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] font-black">1</span>{{ isRTL ? 'اضغط الزر — هتفتح نافذة تسجيل Meta الرسمية' : 'Tap the button — the official Meta signup window opens' }}</li>
            <li class="flex items-start gap-2.5"><span class="w-5 h-5 shrink-0 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] font-black">2</span>{{ isRTL ? 'سجّل بحساب فيسبوك شركتك واختار/أنشئ حساب الأعمال (WABA)' : 'Sign in with your business Facebook and pick/create your WABA' }}</li>
            <li class="flex items-start gap-2.5"><span class="w-5 h-5 shrink-0 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] font-black">3</span>{{ isRTL ? 'أدخل رقمك وأكّد بكود SMS أو مكالمة' : 'Enter your number and confirm via SMS or call code' }}</li>
          </ol>
          <button @click="startSignup" :disabled="working"
            class="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm transition-all disabled:opacity-50 flex items-center justify-center gap-2">
            <span v-if="working" class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
            {{ working ? (isRTL ? 'جاري الاتصال بـ Meta…' : 'Contacting Meta…') : (isRTL ? 'الربط عبر Meta الرسمي ✓' : 'Connect via official Meta ✓') }}
          </button>
          <p v-if="error" class="text-center text-xs font-bold text-red-500">{{ error }}</p>
          <p class="text-center text-[10px] text-gray-400 font-bold">
            {{ isRTL ? 'ربط آمن رسمي — حسابك يفضل ملكك، والشريك يديره عبر API' : 'Official secure connect — your account stays yours, your partner manages it via API' }}
          </p>
        </div>
      </div>

      <!-- Done -->
      <div v-else-if="state === 'done'" class="bg-white rounded-3xl border border-gray-100 shadow-2xs p-10 text-center">
        <div class="w-16 h-16 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-3xl font-black mb-4">✓</div>
        <h2 class="text-lg font-black text-gray-900">{{ isRTL ? 'تم الربط بنجاح' : 'Connected successfully' }}</h2>
        <p v-if="result?.display_number" class="mt-2 text-2xl font-black text-emerald-600 tracking-wide" dir="ltr">+{{ result.display_number }}</p>
        <p class="mt-3 text-sm font-bold text-gray-500">{{ isRTL ? 'رقمك بقى متصل على واتساب الرسمي — ممكن تقفل الصفحة دي دلوقتي.' : 'Your number is live on official WhatsApp — you can close this page.' }}</p>
      </div>

      <!-- Dead states -->
      <div v-else class="bg-white rounded-3xl border border-gray-100 shadow-2xs p-10 text-center">
        <div class="w-14 h-14 mx-auto rounded-full bg-gray-100 text-gray-400 flex items-center justify-center text-2xl font-black mb-4">!</div>
        <h2 class="text-lg font-black text-gray-900">{{ deadTitle }}</h2>
        <p class="mt-2 text-sm font-bold text-gray-400">{{ deadBody }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import api from '@/services/api';
import { isRTL } from '@/i18n';
import { openMetaEmbeddedSignup } from '@/services/metaEmbeddedSignup';

const route = useRoute();
const token = route.params.token;

const state = ref('loading'); // loading|ready|done|invalid|expired|cancelled|used
const session = ref({});
const result = ref(null);
const working = ref(false);
const error = ref(null);

const deadTitle = computed(() => ({
  invalid: isRTL.value ? 'الرابط غير صحيح' : 'Invalid link',
  expired: isRTL.value ? 'انتهت صلاحية الرابط' : 'Link expired',
  cancelled: isRTL.value ? 'الرابط ملغي' : 'Link cancelled',
  used: isRTL.value ? 'الرابط مستخدم بالفعل' : 'Link already used',
}[state.value] || ''));

const deadBody = computed(() => ({
  invalid: isRTL.value ? 'اتأكد من الرابط أو اطلب رابط جديد من مزوّد الخدمة.' : 'Check the link or ask your provider for a new one.',
  expired: isRTL.value ? 'اطلب رابط ربط جديد من مزوّد الخدمة.' : 'Ask your provider for a fresh connect link.',
  cancelled: isRTL.value ? 'رابط الربط ده اتلغى — اطلب واحد جديد.' : 'This connect link was cancelled — request a new one.',
  used: isRTL.value ? 'رقمك اتربط بالفعل — لو محتاج مساعدة كلم مزوّد الخدمة.' : 'Your number is already connected — contact your provider if needed.',
}[state.value] || ''));

onMounted(async () => {
  try {
    const res = await api.get(`/public/meta-onboard/${token}`);
    session.value = res.data || {};
    state.value = session.value.embedded_signup_available ? 'ready' : 'invalid';
    if (!session.value.embedded_signup_available) {
      error.value = null;
    }
  } catch (e) {
    const st = e?.data?.status;
    state.value = st === 'completed' ? 'used' : (st === 'cancelled' ? 'cancelled' : (st === 'expired' ? 'expired' : 'invalid'));
  }
});

async function startSignup() {
  error.value = null;
  working.value = true;

  const attemptPromise = api.post(`/public/meta-onboard/${token}/attempts/start`, {})
    .then((res) => res.data?.id || null)
    .catch(() => null);

  let result2;
  try {
    result2 = await openMetaEmbeddedSignup({
      appId: session.value.app_id,
      apiVersion: session.value.api_version,
      configId: session.value.config_id,
      featureType: session.value.feature_type,
      sessionInfoVersion: session.value.session_info_version,
    });
  } catch (e) {
    working.value = false;
    const attemptId = await attemptPromise;
    api.post(`/public/meta-onboard/${token}/attempts/event`, {
      attempt_id: attemptId,
      status: e.code === 'cancelled' ? 'cancelled' : 'failed',
      error_message: e.code || 'meta_signup_aborted',
      context: { error_code: e.code || 'unknown', events_count: e.events?.length || 0 },
    }).catch(() => {});

    if (e.code !== 'cancelled' && e.code !== 'popup_blocked') {
      error.value = isRTL.value ? 'تعذّر فتح تسجيل Meta — حاول تاني.' : 'Could not open Meta signup — please retry.';
    }
    return;
  }

  const attemptId = await attemptPromise;

  try {
    const res = await api.post(`/public/meta-onboard/${token}/complete`, {
      code: result2.code,
      attempt_id: attemptId,
      waba_id: result2.sessionInfo?.waba_id || null,
      phone_number_id: result2.sessionInfo?.phone_number_id || null,
      event: result2.event || null,
      session_info: result2.sessionInfo || null,
    });
    result.value = res.data;
    state.value = 'done';
  } catch (e) {
    api.post(`/public/meta-onboard/${token}/attempts/event`, {
      attempt_id: attemptId,
      status: 'failed',
      error_message: e?.data?.message || 'callback_network_error',
    }).catch(() => {});
    error.value = e?.data?.message || (isRTL.value ? 'فشل إتمام الربط — حاول تاني.' : 'Connect failed — please retry.');
  } finally {
    working.value = false;
  }
}
</script>
