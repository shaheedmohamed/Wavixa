<template>
  <div>
    <h2 class="text-2xl font-bold text-gray-900 tracking-tight mb-4">{{ t('meta.connect.title') }}</h2>

    <div v-if="!connected" class="space-y-4">
      <p class="text-sm text-gray-600">{{ t('meta.connect.desc') }}</p>

      <div v-if="accessLoaded && atMetaNumberLimit" class="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs sm:text-sm text-sky-900 font-bold">
        {{ isRTL
          ? `وصلت إلى حد أرقام Meta في خطتك الحالية (${metaNumberLimit}). يمكنك إعادة تخويل الرقم الحالي، لكن إضافة رقم جديد تتطلب ترقية الباقة.`
          : `You reached your current Meta number limit (${metaNumberLimit}). You can re-authorize your existing number, but adding another number requires an upgrade.` }}
        <router-link to="/subscription" class="underline font-black">{{ isRTL ? 'عرض الباقات' : 'View plans' }}</router-link>
      </div>

      <button
        @click="startConnect"
        :disabled="connecting || exchanging"
        class="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-xl shadow-sm text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
      >
        <span v-if="exchanging">{{ t('meta.connect.finishing') }}</span>
        <span v-else-if="connecting">{{ t('meta.connect.connecting') }}</span>
        <span v-else>{{ t('meta.connect.button') }}</span>
      </button>

      <p v-if="!config?.embedded_signup_available" class="text-xs text-amber-600">
        {{ t('meta.connect.legacy_notice') }}
      </p>

      <p v-if="cancelled" class="text-sm text-gray-500">{{ t('meta.connect.cancelled') }}</p>
      <p v-if="error" class="text-red-600 text-sm">{{ error }}</p>
    </div>

    <div v-else class="space-y-4">
      <div class="bg-green-50 border border-green-200 rounded-xl p-4 text-green-800">
        <p class="font-semibold">{{ t('meta.connect.connected') }}</p>
        <p class="text-sm">{{ t('meta.connect.waba_count') }}: {{ connection?.waba_count ?? 0 }}</p>
        <p class="text-sm">
          {{ t('meta.connect.onboarding_type') }}:
          <span class="font-mono">{{ connection?.onboarding_type || 'unknown' }}</span>
          <span v-if="isCoexistence" class="ml-2 inline-block px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded text-xs font-semibold">
            {{ t('meta.connect.coexistence_badge') }}
          </span>
        </p>
        <p class="text-sm" v-if="connection && connection.webhook_subscribed === false">
          <span class="text-amber-700">{{ t('meta.connect.webhook_pending') }}</span>
        </p>
        <p v-if="connection?.error_message" class="text-sm text-amber-700 mt-1">{{ connection.error_message }}</p>
      </div>

      <div class="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
        <h3 class="font-semibold text-gray-900 text-sm">{{ t('meta.connect.test_title') }}</h3>
        <div class="flex flex-wrap gap-2 items-end">
          <div>
            <label class="block text-xs text-gray-500 mb-1">{{ t('meta.connect.test_from') }}</label>
            <select v-model="testForm.phone_number_id" class="border border-gray-300 rounded-lg px-3 py-2 text-sm">
              <option v-for="p in phoneNumbers" :key="p.id" :value="p.id">
                {{ p.phone_number }}<template v-if="p.display_name"> — {{ p.display_name }}</template>
              </option>
            </select>
          </div>
          <div>
            <label class="block text-xs text-gray-500 mb-1">{{ t('meta.connect.test_to') }}</label>
            <input v-model="testForm.to" type="text" placeholder="2010XXXXXXXX"
              class="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div class="flex-1 min-w-[200px]">
            <label class="block text-xs text-gray-500 mb-1">{{ t('meta.connect.test_message') }}</label>
            <input v-model="testForm.message" type="text" :placeholder="t('meta.connect.test_message_ph')"
              class="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <button
            @click="sendTest"
            :disabled="!hasPlatformAccess || sendingTest || !testForm.phone_number_id || !testForm.to || !testForm.message"
            class="px-4 py-2 text-sm font-medium rounded-xl text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50"
          >
            {{ sendingTest ? t('meta.common.sending') : t('meta.connect.test_send') }}
          </button>
        </div>
        <p v-if="testResult" class="text-sm" :class="testResult.ok ? 'text-emerald-700' : 'text-red-600'">
          {{ testResult.text }}
        </p>
      </div>

      <button
        @click="disconnect"
        class="inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-bold rounded-xl text-gray-700 bg-white hover:bg-gray-50"
      >
        {{ t('meta.connect.disconnect') }}
      </button>
    </div>

    <!-- Coexistence: WhatsApp Business app + Cloud API on the same number -->
    <div class="mt-6 bg-emerald-50/60 border border-emerald-200 rounded-2xl p-5 space-y-4">
      <div class="flex items-start justify-between gap-4 flex-wrap">
        <div class="flex items-center gap-3">
          <span class="w-10 h-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center shrink-0">
            <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2z"/></svg>
          </span>
          <div>
            <h3 class="font-bold text-emerald-900 text-sm">{{ t('meta.connect.coex_title') }}</h3>
            <p class="text-xs text-emerald-800/80 mt-0.5 max-w-xl leading-relaxed">{{ t('meta.connect.coex_desc') }}</p>
          </div>
        </div>
        <button
          @click="startConnect"
          :disabled="connecting || exchanging"
          class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 shrink-0"
        >
          {{ t('meta.connect.coex_btn') }}
        </button>
      </div>

      <ol class="text-xs text-emerald-900/80 space-y-1.5 list-decimal list-inside marker:font-bold">
        <li>{{ t('meta.connect.coex_step1') }}</li>
        <li>{{ t('meta.connect.coex_step2') }}</li>
        <li>{{ t('meta.connect.coex_step3') }}</li>
      </ol>

      <div class="text-[11px] text-emerald-800/70 bg-white/60 border border-emerald-100 rounded-lg px-3 py-2">
        {{ t('meta.connect.coex_api_note') }}
        <a
          href="https://business.facebook.com/latest/settings/whatsapp_business_presence"
          target="_blank"
          class="font-bold underline hover:text-emerald-900"
        >{{ t('meta.connect.coex_api_link') }}</a>
      </div>

      <!-- Per-number app link status -->
      <div v-if="phoneNumbers.length" class="flex flex-wrap gap-2">
        <span
          v-for="p in phoneNumbers"
          :key="p.id"
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border"
          :class="p.raw_data?.is_on_biz_app
            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
            : 'bg-white text-slate-500 border-slate-200'"
          dir="ltr"
        >
          <span class="w-1.5 h-1.5 rounded-full" :class="p.raw_data?.is_on_biz_app ? 'bg-emerald-500' : 'bg-slate-300'"></span>
          {{ p.phone_number }}
          <span class="font-normal" dir="auto">— {{ p.raw_data?.is_on_biz_app ? t('meta.connect.coex_linked') : t('meta.connect.coex_not_linked') }}</span>
        </span>
      </div>
    </div>

    <!-- External Platform API Keys -->
    <div v-if="connected" class="mt-6 bg-white border border-gray-200 rounded-2xl p-5 space-y-4">
      <div class="flex items-start justify-between gap-4 flex-wrap">
        <div class="flex items-center gap-3">
          <span class="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z"/></svg>
          </span>
          <div>
            <h3 class="font-bold text-gray-900 text-sm">{{ t('meta.connect.api_keys_title') }}</h3>
            <p class="text-xs text-gray-500 mt-0.5 max-w-xl leading-relaxed">{{ t('meta.connect.api_keys_desc') }}</p>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <router-link to="/api-docs" class="text-xs font-bold text-indigo-600 hover:text-indigo-700 underline">{{ t('meta.connect.api_keys_docs') }}</router-link>
          <router-link to="/api-keys" class="text-xs font-bold text-gray-500 hover:text-gray-700 underline">{{ t('meta.connect.api_keys_manage') }}</router-link>
        </div>
      </div>

      <div class="grid md:grid-cols-[1fr_auto_auto] gap-2 items-end">
        <div class="grid sm:grid-cols-2 gap-2">
          <input
            v-model="keyForm.name"
            type="text"
            :placeholder="t('meta.connect.api_keys_name_ph')"
            class="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
          <select v-model="keyForm.meta_phone_number_id" class="border border-gray-300 rounded-lg px-3 py-2 text-sm">
            <option :value="null">{{ t('meta.connect.api_keys_any_number') }}</option>
            <option v-for="p in phoneNumbers" :key="p.id" :value="p.id">
              {{ p.phone_number }}<template v-if="p.display_name"> — {{ p.display_name }}</template>
            </option>
          </select>
        </div>
        <input
          v-model="keyForm.webhook_url"
          type="url"
          dir="ltr"
          :placeholder="t('meta.connect.api_keys_webhook_ph')"
          class="border border-gray-300 rounded-lg px-3 py-2 text-sm min-w-[220px]"
        />
        <button
          @click="createApiKey"
          :disabled="!hasPlatformAccess || creatingKey || !keyForm.name"
          class="px-4 py-2 text-sm font-medium rounded-xl text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ creatingKey ? t('meta.connect.api_keys_creating') : t('meta.connect.api_keys_create') }}
        </button>
      </div>

      <div v-if="newKeyValue" class="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-2">
        <p class="text-xs font-bold text-indigo-800">{{ t('meta.connect.api_keys_once') }}</p>
        <div class="flex items-center gap-2">
          <code class="flex-1 bg-white border border-indigo-100 rounded-lg px-3 py-2 text-xs font-mono text-gray-800 break-all select-all" dir="ltr">{{ newKeyValue }}</code>
          <button @click="copyText(newKeyValue)" class="px-3 py-2 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 shrink-0">{{ t('meta.connect.api_keys_copy') }}</button>
        </div>
        <div v-if="newKeySecret">
          <p class="text-[10px] font-bold text-indigo-500 uppercase tracking-widest">{{ t('meta.connect.api_keys_secret') }}</p>
          <code class="block bg-white border border-indigo-100 rounded-lg px-3 py-1.5 text-[11px] font-mono text-gray-600 break-all select-all" dir="ltr">{{ newKeySecret }}</code>
        </div>
        <pre class="text-[10px] font-mono text-indigo-900/70 whitespace-pre-wrap break-all" dir="ltr">curl -X POST {{ apiBase }}/public/meta/send-message -H "X-API-Key: {{ newKeyValue }}" -H "Content-Type: application/json" -d '{"to":"2010XXXXXXXX","message":"Hello"}'</pre>
      </div>

      <div class="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
        <div v-for="k in apiKeys" :key="k.id" class="flex items-center gap-3 px-4 py-2.5 bg-white hover:bg-gray-50/60">
          <span class="w-2 h-2 rounded-full shrink-0" :class="k.is_active ? 'bg-emerald-500' : 'bg-gray-300'"></span>
          <div class="min-w-0 flex-1">
            <p class="text-xs font-black text-gray-800 truncate">{{ k.name }}
              <span v-if="!k.is_active" class="text-red-400 font-bold">({{ t('meta.connect.api_keys_inactive') }})</span>
            </p>
            <p class="text-[10px] text-gray-400 font-mono" dir="ltr">{{ k.prefix }}...</p>
          </div>
          <span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md shrink-0" dir="ltr">
            {{ k.meta_phone_number ? k.meta_phone_number.phone_number : t('meta.connect.api_keys_any_number') }}
          </span>
          <span class="text-[10px] font-bold text-gray-400 shrink-0">{{ k.requests_count }} {{ t('meta.connect.api_keys_col_requests') }}</span>
          <button v-if="hasPlatformAccess" @click="toggleApiKey(k)" class="text-[10px] font-bold text-amber-600 hover:text-amber-700 shrink-0">{{ k.is_active ? t('meta.connect.api_keys_revoke') : t('meta.connect.api_keys_enable') }}</button>
          <button v-if="hasPlatformAccess" @click="deleteApiKey(k)" class="text-[10px] font-bold text-red-500 hover:text-red-600 shrink-0">✕</button>
        </div>
        <p v-if="!apiKeys.length" class="text-xs text-gray-400 font-bold text-center py-4">{{ t('meta.connect.api_keys_none') }}</p>
      </div>

      <p class="text-[11px] text-gray-400">{{ t('meta.connect.api_keys_scopes_link') }} — <router-link to="/api-keys" class="text-indigo-600 underline">/api-keys</router-link></p>
    </div>

    <div class="mt-6 text-sm text-gray-500">
      <p>{{ t('meta.dashboard.redirect_uri') }}: {{ data?.redirect_uri || '—' }}</p>
      <p class="mt-1">{{ t('meta.connect.status_url') }}: {{ statusMessage }}</p>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue';
import { useRoute } from 'vue-router';
import metaTest from '@/services/metaTest';
import api from '@/services/api';
import { openMetaEmbeddedSignup } from '@/services/metaEmbeddedSignup';
import { t, isRTL } from '@/i18n';
import { usePlatformAccess } from '@/composables/usePlatformAccess';

const route = useRoute();
const { hasPlatformAccess, metaNumberLimit, isAdmin, loaded: accessLoaded, loadPlatformAccess } = usePlatformAccess();
const loading = ref(true);
const connecting = ref(false);
const exchanging = ref(false);
const cancelled = ref(false);
const error = ref(null);
const data = ref(null);
const config = ref(null);
const connected = ref(false);
const connection = ref(null);
const phoneNumbers = ref([]);
const sendingTest = ref(false);
const testResult = ref(null);
const testForm = ref({ phone_number_id: null, to: '', message: '' });

const apiKeys = ref([]);
const keyForm = ref({ name: '', meta_phone_number_id: null, webhook_url: '' });
const creatingKey = ref(false);
const newKeyValue = ref('');
const newKeySecret = ref('');
const apiBase = `${window.location.origin}/api`;

async function loadApiKeys() {
  try {
    const res = await api.get('/api-keys?per_page=100');
    const rows = res.data?.data || res.data || [];
    apiKeys.value = Array.isArray(rows) ? rows : [];
  } catch { /* list stays empty */ }
}

async function createApiKey() {
  if (!hasPlatformAccess.value) return;

  creatingKey.value = true;
  newKeyValue.value = '';
  newKeySecret.value = '';
  try {
    const payload = { name: keyForm.value.name };
    if (keyForm.value.meta_phone_number_id) payload.meta_phone_number_id = keyForm.value.meta_phone_number_id;
    if (keyForm.value.webhook_url) payload.webhook_url = keyForm.value.webhook_url;
    const res = await api.post('/api-keys', payload);
    if (res.success) {
      newKeyValue.value = res.data.key;
      newKeySecret.value = res.data.webhook_secret || '';
      keyForm.value = { name: '', meta_phone_number_id: keyForm.value.meta_phone_number_id, webhook_url: '' };
      await loadApiKeys();
    }
  } catch (e) {
    error.value = e.data?.message || e.message;
  } finally {
    creatingKey.value = false;
  }
}

async function toggleApiKey(k) {
  if (!hasPlatformAccess.value) return;

  try {
    await api.put(`/api-keys/${k.id}`, { is_active: !k.is_active });
    await loadApiKeys();
  } catch (e) {
    error.value = e.data?.message || e.message;
  }
}

async function deleteApiKey(k) {
  if (!hasPlatformAccess.value) return;
  if (!confirm(t('meta.connect.api_keys_delete_confirm'))) return;
  try {
    await api.delete(`/api-keys/${k.id}`);
    await loadApiKeys();
  } catch (e) {
    error.value = e.data?.message || e.message;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch { /* clipboard unavailable */ }
}

const isCoexistence = computed(() =>
  connection.value?.onboarding_type === 'business_app_onboarding'
);

const atMetaNumberLimit = computed(() =>
  !isAdmin.value && phoneNumbers.value.length >= Number(metaNumberLimit.value || 1)
);

const statusMessage = computed(() => {
  const status = route.query.status;
  if (!status) return '—';
  if (status === 'connected') return t('meta.connect.status_connected');
  if (status === 'denied') return t('meta.connect.status_denied');
  if (status === 'error') return `${t('meta.connect.status_error')} ${route.query.message || 'Unknown'}`;
  return status;
});

onMounted(async () => {
  await Promise.all([loadPlatformAccess(), loadConnectData(), loadEmbeddedConfig(), refreshConnection()]);
  loadApiKeys();
  loading.value = false;
});

async function loadConnectData() {
  try {
    const res = await metaTest.connectUrl();
    data.value = res.data;
  } catch (e) {
    error.value = e.data?.message || e.message;
  }
}

async function loadEmbeddedConfig() {
  try {
    const res = await metaTest.embeddedSignupConfig();
    config.value = res.data;
  } catch {
    config.value = { embedded_signup_available: false };
  }
}

async function refreshConnection() {
  try {
    const [dash, phones] = await Promise.all([
      metaTest.dashboard(),
      metaTest.phoneNumbers().catch(() => ({ data: [] })),
    ]);

    phoneNumbers.value = phones.data || [];
    if (phoneNumbers.value.length && !testForm.value.phone_number_id) {
      testForm.value.phone_number_id = phoneNumbers.value[0].id;
    }

    if (dash.data?.connection_status === 'connected') {
      connected.value = true;
      connection.value = {
        waba_count: dash.data.waba_count,
        onboarding_type: dash.data.onboarding_type,
        webhook_subscribed: dash.data.webhook_subscribed,
        error_message: null,
      };
    }
  } catch {
    // Not connected yet — stay on the connect screen.
  }
}

async function startConnect() {
  error.value = null;
  cancelled.value = false;

  if (config.value?.embedded_signup_available) {
    await startEmbeddedSignup();
    return;
  }

  connecting.value = true;
  try {
    const res = await metaTest.startConnect();
    if (res.success && res.data?.url) {
      window.location.href = res.data.url;
      return;
    }
    error.value = res.message || t('meta.connect.no_url');
  } catch (e) {
    error.value = e.data?.message || e.message || t('meta.connect.no_url');
  } finally {
    connecting.value = false;
  }
}

async function startEmbeddedSignup() {
  connecting.value = true;

  const attemptPromise = metaTest.startSignupAttempt({ flow: 'embedded_signup' })
    .then((res) => res.data?.id || null)
    .catch(() => null);

  let result;
  try {
    result = await openMetaEmbeddedSignup({
      appId: config.value.app_id,
      apiVersion: config.value.api_version,
      configId: config.value.config_id,
      featureType: config.value.feature_type,
      sessionInfoVersion: config.value.session_info_version,
    });
  } catch (e) {
    connecting.value = false;
    const attemptId = await attemptPromise;
    const outcome = e.code === 'cancelled' ? 'cancelled' : 'failed';
    metaTest.recordSignupAttemptEvent({
      attempt_id: attemptId,
      flow: 'embedded_signup',
      status: outcome,
      error_message: e.code || 'meta_signup_aborted',
      context: { error_code: e.code || 'unknown', events_count: e.events?.length || 0 },
    }).catch(() => {});

    if (e.code === 'cancelled' || e.code === 'popup_blocked') {
      cancelled.value = true;
    } else if (e.code === 'sdk_load_failed') {
      error.value = t('meta.connect.err_sdk');
    } else if (e.code === 'meta_flow_error') {
      error.value = t('meta.connect.err_flow');
    } else {
      error.value = t('meta.connect.err_generic');
    }
    return;
  }

  connecting.value = false;
  exchanging.value = true;
  const attemptId = await attemptPromise;

  try {
    const res = await metaTest.embeddedSignupCallback({
      code: result.code,
      attempt_id: attemptId,
      waba_id: result.sessionInfo?.waba_id || null,
      phone_number_id: result.sessionInfo?.phone_number_id || null,
      event: result.event || null,
      session_info: result.sessionInfo || null,
    });

    if (!res.success) {
      error.value = res.message || t('meta.connect.err_generic');
      return;
    }

    if (res.data?.pending) {
      // Meta finished its side but didn't hand back a code — one more click
      // on the connect button completes the exchange.
      error.value = t('meta.connect.err_pending');
      return;
    }

    connection.value = res.data;
    connected.value = res.data.status === 'connected';
    if (!connected.value) {
      error.value = res.data.error_message || t('meta.connect.err_generic');
    }
    await refreshConnection();
  } catch (e) {
    metaTest.recordSignupAttemptEvent({
      attempt_id: attemptId,
      flow: 'embedded_signup',
      status: 'failed',
      error_message: e.data?.message || e.message || 'callback_network_error',
    }).catch(() => {});
    error.value = e.data?.message || t('meta.connect.err_generic');
  } finally {
    exchanging.value = false;
  }
}

async function sendTest() {
  if (!hasPlatformAccess.value) return;

  sendingTest.value = true;
  testResult.value = null;
  try {
    const res = await metaTest.sendMessage({
      phone_number_id: testForm.value.phone_number_id,
      to: testForm.value.to,
      message: testForm.value.message,
    });
    if (res.success && res.data?.meta_message_id) {
      testResult.value = { ok: true, text: `${t('meta.connect.test_ok')} (${res.data.meta_message_id})` };
    } else {
      testResult.value = { ok: false, text: res.message || t('meta.connect.test_fail') };
    }
  } catch (e) {
    testResult.value = { ok: false, text: e.data?.message || e.message };
  } finally {
    sendingTest.value = false;
  }
}

async function disconnect() {
  try {
    await metaTest.disconnect();
    connected.value = false;
    connection.value = null;
  } catch (e) {
    error.value = e.data?.message || e.message;
  }
}
</script>
