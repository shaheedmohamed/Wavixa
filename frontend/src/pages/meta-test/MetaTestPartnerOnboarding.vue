<template>
  <div class="space-y-6" :dir="isRTL ? 'rtl' : 'ltr'">

    <!-- Explainer -->
    <div class="rounded-2xl border border-emerald-100 bg-gradient-to-l from-emerald-50/70 to-white p-5">
      <div class="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 class="text-base font-black text-gray-900 flex items-center gap-2 flex-wrap">
            {{ isRTL ? 'ربط أرقام العملاء على Meta الرسمي' : 'Client number onboarding on official Meta' }}
            <span class="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-black">Official ✓</span>
            <a href="/partner-api-docs" target="_blank"
              class="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black transition-all">
              📖 {{ isRTL ? 'توثيق API ربط العملاء' : 'Client Onboarding API Docs' }} ↗
            </a>
          </h3>
          <p class="text-xs text-gray-500 font-bold mt-1 leading-relaxed">
            {{ isRTL
              ? 'أنشئ مفتاح API للشراكة، اطلب رابط ربط لكل عميل، العميل يفتحه ويسجّل رقمه عبر Meta Embedded Signup الرسمي — والرقم يظهر في حسابك وتتحكم فيه من الـ API.'
              : 'Create a partner API key, mint a connect link per client, the client opens it and registers their number through official Meta Embedded Signup — the number lands on your account and you control it via the API.' }}
          </p>
        </div>
      </div>
      <div class="mt-4 grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <div v-for="(s, i) in steps" :key="i" class="bg-white rounded-xl border border-emerald-100/80 p-3 flex items-start gap-2.5">
          <span class="w-6 h-6 shrink-0 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-[11px] font-black">{{ i + 1 }}</span>
          <div>
            <p class="text-xs font-black text-gray-800">{{ s.t }}</p>
            <p class="text-[10px] font-bold text-gray-400 mt-0.5 leading-relaxed">{{ s.d }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Create partner key -->
    <div class="rounded-2xl border border-gray-100 p-5">
      <h4 class="text-sm font-black text-gray-900 mb-3">{{ isRTL ? 'إنشاء مفتاح شراكة جديد' : 'Create a new partner key' }}</h4>
      <form @submit.prevent="createKey" class="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
        <div class="md:col-span-2">
          <label class="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">{{ isRTL ? 'اسم المفتاح' : 'Key name' }}</label>
          <input v-model="form.name" required maxlength="80" :placeholder="isRTL ? 'مثال: شراكة منصة X' : 'e.g. Platform X partnership'"
            class="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-2.5 text-sm font-bold focus:bg-white focus:border-emerald-300 outline-none transition-all" />
        </div>
        <div>
          <label class="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">{{ isRTL ? 'أقصى عدد أرقام' : 'Max numbers' }}</label>
          <input v-model.number="form.limit" type="number" min="1" max="500" required
            class="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-2.5 text-sm font-bold focus:bg-white focus:border-emerald-300 outline-none transition-all" />
        </div>
        <button type="submit" :disabled="!hasPlatformAccess || creating"
          class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black transition-all disabled:opacity-50">
          {{ creating ? '…' : (isRTL ? 'إنشاء المفتاح' : 'Create key') }}
        </button>
      </form>
      <p v-if="formError" class="mt-2 text-xs font-bold text-red-500">{{ formError }}</p>

      <!-- Newly created key (shown once) -->
      <div v-if="createdKey" class="mt-4 rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <p class="text-xs font-black text-emerald-800">{{ isRTL ? '✓ المفتاح اتعمل — انسخه دلوقتي، مش هيظهر تاني' : '✓ Key created — copy it now, it will not be shown again' }}</p>
          <button @click="copy(createdKey, 'key')"
            :class="['px-3 py-1 rounded-lg text-[10px] font-black transition-all', copied === 'key' ? 'bg-emerald-800 text-white' : 'bg-emerald-600 text-white hover:bg-emerald-700']">
            {{ copied === 'key' ? (isRTL ? '✓ تم النسخ' : '✓ Copied') : (isRTL ? 'نسخ المفتاح' : 'Copy key') }}
          </button>
        </div>
        <code dir="ltr" class="block bg-white border border-emerald-100 rounded-lg px-3 py-2 text-[11px] font-mono text-gray-700 break-all select-all">{{ createdKey }}</code>
        <pre dir="ltr" class="bg-gray-900 text-emerald-300 rounded-lg p-3 text-[10px] leading-relaxed overflow-x-auto">{{ curlSnippet }}</pre>
      </div>
    </div>

    <!-- Partner keys -->
    <div class="rounded-2xl border border-gray-100 p-5">
      <h4 class="text-sm font-black text-gray-900 mb-3">{{ isRTL ? 'مفاتيح الشراكة' : 'Partner keys' }} <span class="text-gray-400">({{ partnerKeys.length }})</span></h4>
      <div v-if="loading" class="py-6 text-center text-xs font-bold text-gray-400">…</div>
      <div v-else-if="!partnerKeys.length" class="py-6 text-center text-xs font-bold text-gray-400">{{ isRTL ? 'لسه مفيش مفاتيح شراكة — أنشئ واحد فوق.' : 'No partner keys yet — create one above.' }}</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead>
            <tr class="text-gray-400 font-black border-b border-gray-100">
              <th class="text-start py-2 pe-3">{{ isRTL ? 'المفتاح' : 'Key' }}</th>
              <th class="text-start py-2 pe-3">{{ isRTL ? 'الحد' : 'Limit' }}</th>
              <th class="text-start py-2 pe-3">{{ isRTL ? 'الحالة' : 'Status' }}</th>
              <th class="text-start py-2 pe-3">{{ isRTL ? 'آخر استخدام' : 'Last used' }}</th>
              <th class="text-end py-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="k in partnerKeys" :key="k.id" class="border-b border-gray-50">
              <td class="py-2.5 pe-3">
                <p class="font-black text-gray-800">{{ k.name }}</p>
                <p class="font-mono text-[10px] text-gray-400" dir="ltr">{{ k.prefix }}…</p>
              </td>
              <td class="py-2.5 pe-3 font-bold">{{ sessionsOf(k.id) }} / {{ k.meta_onboarding_limit }}</td>
              <td class="py-2.5 pe-3">
                <span :class="['px-2 py-0.5 rounded-full text-[9px] font-black', k.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500']">
                  {{ k.is_active ? (isRTL ? 'نشط' : 'Active') : (isRTL ? 'موقوف' : 'Off') }}
                </span>
              </td>
              <td class="py-2.5 pe-3 text-gray-400 font-bold">{{ k.last_used_at ? new Date(k.last_used_at).toLocaleDateString() : '—' }}</td>
              <td class="py-2.5 text-end">
                <span v-if="clientsOf(k.id) > 0"
                  class="px-2.5 py-1 rounded-lg bg-gray-100 text-gray-400 text-[10px] font-black cursor-not-allowed"
                  :title="isRTL ? 'عليه عملاء مسجلين — ميتمسحش، عطّله من صفحة المفاتيح' : 'Has registered clients — cannot delete, deactivate it instead'">
                  🔒 {{ isRTL ? clientsOf(k.id) + ' عميل' : clientsOf(k.id) + ' clients' }}
                </span>
                <button v-else @click="askDelete(k)"
                  :disabled="!hasPlatformAccess"
                  :class="['px-2.5 py-1 rounded-lg text-[10px] font-black transition-all',
                    confirmDeleteId === k.id ? 'bg-red-600 text-white' : 'bg-red-50 text-red-500 hover:bg-red-100']">
                  {{ confirmDeleteId === k.id ? (isRTL ? 'تأكيد المسح؟' : 'Confirm?') : (isRTL ? 'مسح' : 'Delete') }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Onboarding sessions -->
    <div class="rounded-2xl border border-gray-100 p-5">
      <div class="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <h4 class="text-sm font-black text-gray-900">{{ isRTL ? 'جلسات ربط العملاء' : 'Client onboarding sessions' }} <span class="text-gray-400">({{ sessions.length }})</span></h4>
        <div class="flex items-center gap-2">
          <button @click="syncSpends" :disabled="!hasPlatformAccess || syncing"
            class="px-3 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-[10px] font-black hover:bg-emerald-100 disabled:opacity-50">
            {{ syncing ? '…' : (isRTL ? 'تحديث الصرف من Meta' : 'Sync spend from Meta') }}
          </button>
          <button @click="loadAll" class="text-[10px] font-black text-emerald-700 hover:underline">{{ isRTL ? 'تحديث' : 'Refresh' }}</button>
        </div>
      </div>
      <div v-if="loading" class="py-6 text-center text-xs font-bold text-gray-400">…</div>
      <div v-else-if="!sessions.length" class="py-6 text-center text-xs font-bold text-gray-400">{{ isRTL ? 'مفيش جلسات لسه — الشريك بيبدأها عبر الـ API.' : 'No sessions yet — partners start them via the API.' }}</div>
      <div v-else class="space-y-2">
        <div v-for="s in sessions" :key="s.id" class="flex items-center justify-between gap-3 rounded-xl border border-gray-100 px-4 py-3 flex-wrap">
          <div class="min-w-0">
            <p class="text-xs font-black text-gray-800 truncate">{{ s.label || s.business_name || (isRTL ? 'عميل بدون اسم' : 'Unnamed client') }}</p>
            <p class="text-[10px] font-bold text-gray-400" dir="ltr">{{ s.key_name }} · {{ new Date(s.created_at).toLocaleString() }}</p>
            <p v-if="s.display_number" class="text-[11px] font-black text-emerald-600 mt-0.5" dir="ltr">+{{ s.display_number }}</p>
            <p v-if="s.business_name && s.label" class="text-[10px] font-bold text-gray-400 truncate">{{ s.business_name }}</p>
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <!-- Exact Meta month-to-date spend -->
            <div v-if="s.spend" class="text-end">
              <p class="text-[9px] font-black text-gray-400 uppercase tracking-widest">{{ isRTL ? 'صرف الشهر (Meta)' : 'Month spend (Meta)' }}</p>
              <p class="text-sm font-black text-gray-900" dir="ltr">${{ s.spend.month_to_date.toFixed(4) }} <span class="text-[9px] text-gray-400">{{ s.spend.currency }}</span></p>
              <p v-if="s.spend.local_estimate > 0" class="text-[9px] font-bold text-gray-400" dir="ltr">~${{ s.spend.local_estimate.toFixed(4) }} {{ isRTL ? 'تقدير محلي' : 'local est.' }}</p>
            </div>
            <span :class="['px-2.5 py-1 rounded-full text-[10px] font-black', statusClass(s.status)]">{{ statusLabel(s.status) }}</span>
            <button v-if="s.status === 'pending' && s.onboarding_url" @click="copy(s.onboarding_url, 'link-' + s.id)"
              :class="['px-3 py-1 rounded-lg text-[10px] font-black transition-all', copied === 'link-' + s.id ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100']">
              {{ copied === 'link-' + s.id ? (isRTL ? '✓ تم النسخ' : '✓ Copied') : (isRTL ? 'نسخ اللينك' : 'Copy link') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Partner quick-start -->
    <div class="rounded-2xl border border-gray-100 p-5">
      <h4 class="text-sm font-black text-gray-900 mb-2">{{ isRTL ? 'الربط للمطورين — 3 استدعاءات' : 'Developer quick-start — 3 calls' }}</h4>
      <pre dir="ltr" class="bg-gray-900 text-emerald-300 rounded-xl p-4 text-[11px] leading-relaxed overflow-x-auto">{{ docsSnippet }}</pre>
      <p class="mt-2 text-[10px] font-bold text-gray-400">
        {{ isRTL ? 'التوثيق الكامل لربط العملاء (شاركه مع مطوريهم):' : 'Full client-onboarding docs (share with their developers):' }}
        <a href="/partner-api-docs" target="_blank" class="text-emerald-700 font-black">wavixa.net/partner-api-docs</a>
        · {{ isRTL ? 'وتوثيق الإرسال العام في' : 'general sending docs at' }} <a href="/api-docs" class="text-indigo-600 font-black">/api-docs</a>
      </p>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import api from '@/services/api';
import { isRTL } from '@/i18n';
import { usePlatformAccess } from '@/composables/usePlatformAccess';

const { hasPlatformAccess, loadPlatformAccess } = usePlatformAccess();
const loading = ref(false);
const syncing = ref(false);
const creating = ref(false);
const formError = ref(null);
const keys = ref([]);
const sessions = ref([]);
const createdKey = ref(null);
const form = ref({ name: '', limit: 3 });

const partnerKeys = computed(() => keys.value.filter(k => k.allow_meta_onboarding));

const steps = computed(() => isRTL.value ? [
  { t: 'مفتاح شراكة', d: 'مفتاح API بصلاحية meta.onboard وحد أقصى للأرقام' },
  { t: 'رابط ربط لكل عميل', d: 'POST /onboarding-sessions → onboarding_url' },
  { t: 'العميل يسجّل على Meta', d: 'يفتح اللينك، يسجل برسمي، والرقم يظهر في حسابك' },
] : [
  { t: 'Partner key', d: 'API key with meta.onboard scope + number cap' },
  { t: 'Connect link per client', d: 'POST /onboarding-sessions → onboarding_url' },
  { t: 'Client signs up on Meta', d: 'Opens the link, registers officially, number lands on your account' },
]);

const base = computed(() => `${location.origin}/api`);

const curlSnippet = computed(() => `curl -X POST ${base.value}/public/meta/onboarding-sessions \\
  -H "X-API-Key: ${createdKey.value}" -H "Content-Type: application/json" \\
  -d '{"label":"My client name"}'`);

const docsSnippet = computed(() => `# 1) mint a client connect link
curl -X POST ${base.value}/public/meta/onboarding-sessions \\
  -H "X-API-Key: wav_YOUR_KEY" -H "Content-Type: application/json" \\
  -d '{"label":"Client store"}'
# → onboarding_url (send to your client) + status_url

# 2) client opens onboarding_url → official Meta Embedded Signup

# 3) poll until status = completed → display_number + meta_phone_number_id
curl ${base.value}/public/meta/onboarding-sessions/{id} \\
  -H "X-API-Key: wav_YOUR_KEY"

# then send on the client's number right away:
curl -X POST ${base.value}/public/meta/send-template \\
  -H "X-API-Key: wav_YOUR_KEY" -H "Content-Type: application/json" \\
  -d '{"to":"20…","template":"your_approved_template","phone_number_id":"<client phone>"}'`);

const statusClass = (s) => ({
  pending: 'bg-amber-50 text-amber-700',
  completed: 'bg-emerald-50 text-emerald-700',
  expired: 'bg-gray-100 text-gray-500',
  cancelled: 'bg-gray-100 text-gray-500',
  failed: 'bg-red-50 text-red-600',
}[s] || 'bg-gray-100 text-gray-500');

const statusLabel = (s) => ({
  pending: isRTL.value ? 'في الانتظار' : 'Pending',
  completed: isRTL.value ? 'تم الربط' : 'Connected',
  expired: isRTL.value ? 'منتهي' : 'Expired',
  cancelled: isRTL.value ? 'ملغي' : 'Cancelled',
  failed: isRTL.value ? 'فشل' : 'Failed',
}[s] || s);

const sessionsOf = (keyId) => sessions.value.filter(s => s.key_prefix && keys.value.find(k => k.id === keyId)?.prefix === s.key_prefix).length;
const clientsOf = (keyId) => sessions.value.filter(s => s.status === 'completed' && s.key_prefix && keys.value.find(k => k.id === keyId)?.prefix === s.key_prefix).length;

async function loadAll() {
  loading.value = true;
  try {
    const [k, s] = await Promise.all([
      api.get('/api-keys?per_page=100'),
      api.get('/meta-test/partner-onboarding/sessions'),
    ]);
    // /api-keys returns a paginator — rows live under data.data
    keys.value = k.data?.data ?? (Array.isArray(k.data) ? k.data : []);
    sessions.value = s.data || [];
  } finally {
    loading.value = false;
  }
}

const confirmDeleteId = ref(null);
let confirmTimer = null;

async function askDelete(k) {
  if (!hasPlatformAccess.value) return;
  if (confirmDeleteId.value === k.id) {
    confirmDeleteId.value = null;
    try {
      await api.delete(`/api-keys/${k.id}`);
      await loadAll();
    } catch (e) {
      formError.value = e?.data?.message || (isRTL.value ? 'فشل مسح المفتاح' : 'Delete failed');
    }
    return;
  }
  confirmDeleteId.value = k.id;
  clearTimeout(confirmTimer);
  confirmTimer = setTimeout(() => { confirmDeleteId.value = null; }, 3000);
}

async function syncSpends() {
  if (!hasPlatformAccess.value) return;
  syncing.value = true;
  try {
    await api.post('/meta-test/partner-onboarding/sync-spends');
    await loadAll();
  } finally {
    syncing.value = false;
  }
}

async function createKey() {
  if (!hasPlatformAccess.value) return;
  creating.value = true;
  formError.value = null;
  try {
    const res = await api.post('/api-keys', {
      name: form.value.name,
      allow_meta_onboarding: true,
      meta_onboarding_limit: form.value.limit,
      permissions: ['meta.onboard', 'meta.read', 'meta.send', 'meta.campaigns', 'meta.order_confirmation'],
    });
    createdKey.value = res.data?.key || res.data?.api_key || null;
    form.value.name = '';
    await loadAll();
  } catch (e) {
    formError.value = e?.data?.message || (isRTL.value ? 'فشل إنشاء المفتاح' : 'Key creation failed');
  } finally {
    creating.value = false;
  }
}

const copied = ref(null);
let copyTimer = null;

async function copy(text, id) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // clipboard API can be blocked — fallback textarea execCommand
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  if (ok) {
    copied.value = id;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copied.value = null; }, 2000);
  }
}

onMounted(() => { loadPlatformAccess(); loadAll(); });
</script>
