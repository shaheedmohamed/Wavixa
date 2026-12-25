import { computed, ref } from 'vue';
import api from '@/services/api';
import auth from '@/services/auth';

const subscription = ref(null);
const loading = ref(false);
const loaded = ref(false);
const loadError = ref(null);
let pendingLoad = null;

async function loadPlatformAccess(force = false) {
  if (loading.value && pendingLoad) return pendingLoad;
  if (loaded.value && !force) return subscription.value;

  loading.value = true;
  loadError.value = null;
  pendingLoad = (async () => {
    try {
      const response = await api.get('/subscription');
      if (response?.success && response.data) {
        subscription.value = response.data;
      } else {
        subscription.value = null;
      }
      loaded.value = true;
      return subscription.value;
    } catch (err) {
      loadError.value = err;
      loaded.value = true;
      subscription.value = null;
      return null;
    } finally {
      loading.value = false;
      pendingLoad = null;
    }
  })();

  return pendingLoad;
}

export function usePlatformAccess() {
  const isAdmin = computed(() => auth.getUser()?.is_admin === true);
  const hasPlatformAccess = computed(() => isAdmin.value || subscription.value?.platform_access === true);
  const telegramEnabled = computed(() => isAdmin.value || subscription.value?.telegram_enabled === true);
  const metaNumberLimit = computed(() => subscription.value?.meta_numbers_limit ?? subscription.value?.plan?.meta_numbers_limit ?? 1);
  const messageBalance = computed(() => Number(subscription.value?.message_balance ?? subscription.value?.messages_remaining ?? 0));
  const planSlug = computed(() => subscription.value?.plan?.slug || (isAdmin.value ? 'admin' : 'free'));

  return {
    subscription,
    loading,
    loaded,
    loadError,
    isAdmin,
    hasPlatformAccess,
    telegramEnabled,
    metaNumberLimit,
    messageBalance,
    planSlug,
    loadPlatformAccess,
    refreshPlatformAccess: () => loadPlatformAccess(true),
  };
}
