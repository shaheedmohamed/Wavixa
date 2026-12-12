<template>
  <AdminLayout>
    <div class="max-w-7xl mx-auto space-y-6" dir="rtl">

      <!-- Header -->
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-2 border-b border-slate-200/60">
        <div>
          <div class="flex items-center gap-2.5">
            <h1 class="text-2xl font-black text-slate-900 tracking-tight">حسابات WhatsApp الرسمية (WABA)</h1>
            <span
              :class="meta.credit_line_configured ? 'bg-violet-50 text-violet-700 border-violet-200/70' : 'bg-slate-50 text-slate-500 border-slate-200/70'"
              class="px-2.5 py-0.5 rounded-full text-xs font-black border flex items-center gap-1.5"
            >
              <span class="w-1.5 h-1.5 rounded-full" :class="meta.credit_line_configured ? 'bg-violet-500' : 'bg-slate-400'"></span>
              {{ meta.credit_line_configured ? 'خط ائتمان مفعّل' : 'خط ائتمان غير مُعدّ' }}
            </span>
          </div>
          <p class="text-xs sm:text-sm text-slate-500 mt-0.5">
            كل حسابات WhatsApp Business المسجلة — وسيلة الدفع عند Meta، استهلاك الشهر، وحدود الإرسال لكل حساب
          </p>
        </div>

        <button
          @click="syncAll"
          :disabled="syncingAll"
          class="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <svg class="w-4 h-4" :class="{ 'animate-spin': syncingAll }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          <span>{{ syncingAll ? 'جاري التحديث...' : 'تحديث بيانات الدفع من Meta' }}</span>
        </button>
      </div>

      <!-- Notice -->
      <div v-if="notice.text" :class="notice.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'"
           class="border rounded-2xl px-4 py-3 text-xs font-bold flex items-center justify-between">
        <span>{{ notice.text }}</span>
        <button @click="notice.text = ''" class="text-lg leading-none px-1 cursor-pointer">×</button>
      </div>

      <!-- KPI cards -->
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <p class="text-xs font-bold text-slate-500 mb-1.5">إجمالي الحسابات</p>
          <p class="text-xl font-black text-slate-900">{{ stats.total }}</p>
        </div>
        <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <p class="text-xs font-bold text-slate-500 mb-1.5">بدون وسيلة دفع</p>
          <p class="text-xl font-black" :class="stats.no_payment > 0 ? 'text-rose-600' : 'text-slate-900'">{{ stats.no_payment }}</p>
        </div>
        <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <p class="text-xs font-bold text-slate-500 mb-1.5">على خط ائتماننا</p>
          <p class="text-xl font-black text-violet-600">{{ stats.credit_line }}</p>
        </div>
        <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <p class="text-xs font-bold text-slate-500 mb-1.5">محظورة بالليميت</p>
          <p class="text-xl font-black" :class="stats.blocked > 0 ? 'text-amber-600' : 'text-slate-900'">{{ stats.blocked }}</p>
        </div>
        <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs col-span-2 sm:col-span-1">
          <p class="text-xs font-bold text-slate-500 mb-1.5">استهلاك الشهر ({{ meta.billing_period }})</p>
          <p class="text-xl font-black text-emerald-600">${{ fmtMoney(stats.total_spend) }}</p>
        </div>
      </div>

      <!-- Filters -->
      <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row gap-3 sm:items-center">
        <div class="flex-1 relative">
          <svg class="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            v-model="filters.search"
            @input="debouncedLoad"
            type="text"
            placeholder="ابحث باسم العميل، الإيميل، WABA ID، أو رقم الهاتف..."
            class="w-full pr-9 pl-3 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
          />
        </div>
        <select
          v-model="filters.payment"
          @change="load(1)"
          class="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 cursor-pointer"
        >
          <option value="">وسيلة الدفع: الكل</option>
          <option value="attached">مربوطة (كارت)</option>
          <option value="credit_line">خط ائتماننا</option>
          <option value="none">بدون وسيلة دفع</option>
          <option value="unknown">غير معروف</option>
          <option value="unchecked">لم تُفحص بعد</option>
        </select>
        <label class="flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none">
          <input type="checkbox" v-model="filters.blocked" @change="load(1)" class="rounded border-slate-300 text-amber-500 focus:ring-amber-400" />
          المحظورة بالليميت فقط
        </label>
      </div>

      <!-- Table -->
      <div class="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead>
              <tr class="bg-slate-50/80 text-slate-500 border-b border-slate-200/70">
                <th class="text-right font-black px-4 py-3">العميل</th>
                <th class="text-right font-black px-4 py-3">حساب WABA</th>
                <th class="text-right font-black px-4 py-3">الأرقام</th>
                <th class="text-right font-black px-4 py-3">وسيلة الدفع</th>
                <th class="text-right font-black px-4 py-3">استهلاك الشهر</th>
                <th class="text-right font-black px-4 py-3">الليميت</th>
                <th class="text-right font-black px-4 py-3">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              <template v-if="loading">
                <tr v-for="i in 3" :key="'sk'+i" class="border-b border-slate-100 animate-pulse">
                  <td colspan="7" class="px-4 py-6"><div class="h-4 bg-slate-100 rounded w-2/3"></div></td>
                </tr>
              </template>

              <tr v-else-if="wabas.length === 0">
                <td colspan="7" class="px-4 py-14 text-center text-slate-400 font-bold">لا توجد حسابات مطابقة</td>
              </tr>

              <tr v-else v-for="w in wabas" :key="w.id" class="border-b border-slate-100 hover:bg-slate-50/60 transition-colors align-top">
                <!-- العميل -->
                <td class="px-4 py-3.5">
                  <router-link v-if="w.user" :to="`/admin/users/${w.user.id}`" class="font-black text-slate-800 hover:text-emerald-700 transition-colors">
                    {{ w.user.name }}
                  </router-link>
                  <div class="text-slate-400 text-[11px] mt-0.5" dir="ltr">{{ w.user?.email }}</div>
                </td>

                <!-- WABA -->
                <td class="px-4 py-3.5">
                  <div class="font-black text-slate-800">{{ w.name || '—' }}</div>
                  <div class="text-slate-400 text-[11px] font-mono mt-0.5" dir="ltr">{{ w.meta_waba_id }}</div>
                  <div class="flex items-center gap-1.5 mt-1">
                    <span class="text-[10px] px-1.5 py-0.5 rounded-md font-black"
                          :class="w.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'">
                      {{ w.status || '—' }}
                    </span>
                    <span v-if="w.is_blocked" class="text-[10px] px-1.5 py-0.5 rounded-md font-black bg-rose-50 text-rose-600">
                      محظور{{ w.limit_hit_at ? ' منذ ' + fmtDate(w.limit_hit_at) : '' }}
                    </span>
                  </div>
                </td>

                <!-- الأرقام -->
                <td class="px-4 py-3.5">
                  <div v-for="p in w.phone_numbers" :key="p.id" class="mb-1.5 last:mb-0">
                    <span class="font-bold text-slate-700">{{ p.display_name || p.phone_number }}</span>
                    <div class="text-slate-400 text-[11px] font-mono" dir="ltr">+{{ p.phone_number }}</div>
                  </div>
                  <span v-if="!w.phone_numbers?.length" class="text-slate-300">—</span>
                </td>

                <!-- وسيلة الدفع -->
                <td class="px-4 py-3.5">
                  <span class="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-black" :class="paymentBadge(w).cls">
                    <span class="w-1.5 h-1.5 rounded-full" :class="paymentBadge(w).dot"></span>
                    {{ paymentBadge(w).label }}
                  </span>
                  <div class="text-slate-400 text-[10px] mt-1">{{ w.payment_checked_at ? 'آخر فحص ' + fmtDate(w.payment_checked_at) : '' }}</div>
                </td>

                <!-- الاستهلاك -->
                <td class="px-4 py-3.5">
                  <div class="font-black text-slate-800">${{ fmtMoney(w.effective_spend) }}</div>
                  <div class="text-slate-400 text-[10px] mt-0.5">
                    {{ w.period_billable_messages || 0 }} رسالة مدفوعة · {{ w.month_outgoing || 0 }} صادرة
                  </div>
                  <div v-if="Number(w.period_spend_amount) > 0 && Number(w.period_spend_estimate) > Number(w.period_spend_amount)"
                       class="text-amber-500 text-[10px] mt-0.5" :title="'مزامنة Meta: $' + fmtMoney(w.period_spend_amount) + ' — المتضمن تقدير محلي'">
                    يشمل تقديرًا محليًا
                  </div>
                </td>

                <!-- الليميت -->
                <td class="px-4 py-3.5">
                  <div v-if="w.spend_limit_amount || w.spend_limit_messages" class="space-y-0.5">
                    <div v-if="w.spend_limit_amount" class="font-bold text-slate-700">${{ fmtMoney(w.spend_limit_amount) }} / شهر</div>
                    <div v-if="w.spend_limit_messages" class="font-bold text-slate-700">{{ w.spend_limit_messages }} رسالة / شهر</div>
                    <div class="w-24 bg-slate-100 rounded-full h-1.5 mt-1 overflow-hidden" v-if="w.spend_limit_amount">
                      <div class="h-1.5 rounded-full transition-all"
                           :class="spendPct(w) >= 100 ? 'bg-rose-500' : spendPct(w) >= 75 ? 'bg-amber-400' : 'bg-emerald-500'"
                           :style="{ width: Math.min(100, spendPct(w)) + '%' }"></div>
                    </div>
                  </div>
                  <button v-else @click="openLimitModal(w)" class="text-slate-400 hover:text-emerald-600 text-[11px] font-black cursor-pointer transition-colors">
                    + تحديد ليميت
                  </button>
                  <button v-if="w.spend_limit_amount || w.spend_limit_messages" @click="openLimitModal(w)" class="block text-[10px] text-slate-400 hover:text-emerald-600 font-bold mt-0.5 cursor-pointer">
                    تعديل
                  </button>
                </td>

                <!-- إجراءات -->
                <td class="px-4 py-3.5">
                  <div class="flex items-center gap-1.5">
                    <button
                      @click="syncRow(w)" :disabled="syncingRow === w.id"
                      title="تحديث حالة الدفع والاستهلاك من Meta"
                      class="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <svg class="w-4 h-4" :class="{ 'animate-spin': syncingRow === w.id }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    </button>
                    <button
                      @click="attachCredit(w)" :disabled="!meta.credit_line_configured || attaching === w.id"
                      :title="meta.credit_line_configured ? 'اربط خط الائتمان بتاعك بالحساب ده — ميتا بتحاسبك انت' : 'يتطلب META_CREDIT_LINE_ID في .env'"
                      class="w-8 h-8 rounded-lg border flex items-center justify-center transition-colors"
                      :class="meta.credit_line_configured ? 'border-violet-200 bg-violet-50 hover:bg-violet-100 text-violet-600 cursor-pointer' : 'border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed'"
                    >
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                      </svg>
                    </button>
                    <a
                      :href="meta.billing_hub_url" target="_blank" rel="noopener"
                      title="Billing Hub على Meta (إضافة كارت يدويًا — يتطلب صلاحية على Business Manager العميل)"
                      class="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 flex items-center justify-center transition-colors"
                    >
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                      </svg>
                    </a>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Pagination -->
        <div v-if="pagination.last_page > 1" class="flex items-center justify-between px-4 py-3 border-t border-slate-100">
          <p class="text-[11px] text-slate-400 font-bold">صفحة {{ pagination.current_page }} من {{ pagination.last_page }} — {{ pagination.total }} حساب</p>
          <div class="flex gap-1.5">
            <button @click="load(pagination.current_page - 1)" :disabled="pagination.current_page <= 1"
                    class="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer">السابق</button>
            <button @click="load(pagination.current_page + 1)" :disabled="pagination.current_page >= pagination.last_page"
                    class="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer">التالي</button>
          </div>
        </div>
      </div>

      <!-- Limit modal -->
      <div v-if="limitModal.show" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4" @click.self="limitModal.show = false">
        <div class="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-black text-slate-900">ليميت الإرسال الشهري</h3>
            <button @click="limitModal.show = false" class="text-slate-400 hover:text-slate-600 text-xl leading-none cursor-pointer">×</button>
          </div>
          <p class="text-[11px] text-slate-500 font-bold">{{ limitModal.waba?.name }} — {{ limitModal.waba?.user?.name }}</p>
          <p class="text-[11px] text-slate-400 leading-relaxed">
            لو أي حد اتوصل، كل رسائل الحساب بتتوقف تلقائيًا لحد بداية الشهر الجاي أو لما ترفع الليميت. القيمة بالدولار (USD) حسب فوترة Meta.
          </p>
          <div class="space-y-3">
            <div>
              <label class="block text-[11px] font-black text-slate-600 mb-1">ليميت الإنفاق (USD / شهر)</label>
              <input v-model="limitModal.amount" type="number" min="0" step="0.01" placeholder="مثال: 50"
                     class="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400" dir="ltr" />
            </div>
            <div>
              <label class="block text-[11px] font-black text-slate-600 mb-1">ليميت الرسائل المدفوعة (رسالة / شهر)</label>
              <input v-model="limitModal.messages" type="number" min="1" step="1" placeholder="مثال: 5000"
                     class="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400" dir="ltr" />
            </div>
          </div>
          <div class="flex gap-2 pt-1">
            <button @click="saveLimit" :disabled="limitModal.saving"
                    class="flex-1 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black transition-colors cursor-pointer disabled:opacity-50">
              {{ limitModal.saving ? 'جاري الحفظ...' : 'حفظ الليميت' }}
            </button>
            <button @click="clearLimit" :disabled="limitModal.saving"
                    class="px-4 py-2 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl text-xs font-black transition-colors cursor-pointer disabled:opacity-50">
              إزالة الليميت
            </button>
          </div>
        </div>
      </div>

    </div>
  </AdminLayout>
</template>

<script>
import { ref, reactive, onMounted } from 'vue';
import AdminLayout from '@/layouts/AdminLayout.vue';
import admin from '@/services/admin';

export default {
  name: 'AdminMetaWabas',
  components: { AdminLayout },
  setup() {
    const loading = ref(false);
    const syncingAll = ref(false);
    const syncingRow = ref(null);
    const attaching = ref(null);

    const wabas = ref([]);
    const meta = reactive({ credit_line_configured: false, billing_hub_url: '', billing_period: '' });
    const stats = reactive({ total: 0, no_payment: 0, credit_line: 0, blocked: 0, total_spend: 0 });
    const pagination = reactive({ current_page: 1, last_page: 1, total: 0 });
    const filters = reactive({ search: '', payment: '', blocked: false });
    const notice = reactive({ text: '', type: 'success' });

    const limitModal = reactive({ show: false, waba: null, amount: '', messages: '', saving: false });

    let debounceTimer = null;
    const debouncedLoad = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => load(1), 350);
    };

    const notify = (text, type = 'success') => {
      notice.text = text;
      notice.type = type;
    };

    const fmtMoney = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    const fmtDate = (v) => v ? new Date(v).toLocaleString('ar-EG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const spendPct = (w) => {
      if (!w.spend_limit_amount) return 0;
      return (Number(w.effective_spend || 0) / Number(w.spend_limit_amount)) * 100;
    };

    const paymentBadge = (w) => ({
      attached: { label: 'وسيلة دفع مربوطة', cls: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
      credit_line: { label: 'خط ائتماننا', cls: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500' },
      none: { label: 'بدون وسيلة دفع', cls: 'bg-rose-50 text-rose-600', dot: 'bg-rose-500' },
      unknown: { label: 'غير معروف', cls: 'bg-slate-100 text-slate-500', dot: 'bg-slate-400' },
    }[w.payment_status] || { label: 'لم تُفحص', cls: 'bg-slate-50 text-slate-400', dot: 'bg-slate-300' });

    const load = async (page = 1) => {
      loading.value = true;
      try {
        const res = await admin.getMetaWabas({
          page,
          search: filters.search || undefined,
          payment: filters.payment || undefined,
          blocked: filters.blocked ? 1 : undefined,
        });
        if (res.success) {
          wabas.value = res.data.data;
          pagination.current_page = res.data.current_page;
          pagination.last_page = res.data.last_page;
          pagination.total = res.data.total;
          Object.assign(meta, res.meta);
          Object.assign(stats, res.meta.stats);
        } else {
          notify(res.message || 'فشل تحميل الحسابات', 'error');
        }
      } catch (e) {
        notify(e.message || 'فشل تحميل الحسابات', 'error');
      } finally {
        loading.value = false;
      }
    };

    const syncAll = async () => {
      syncingAll.value = true;
      try {
        const res = await admin.syncAllMetaWabas();
        if (res.success) {
          notify(`تم التحديث — ${res.data.wabas} حساب، أخطاء: ${res.data.errors}`);
          await load(pagination.current_page);
        } else {
          notify(res.message || 'فشل التحديث', 'error');
        }
      } catch (e) {
        notify(e.message || 'فشل التحديث', 'error');
      } finally {
        syncingAll.value = false;
      }
    };

    const syncRow = async (w) => {
      syncingRow.value = w.id;
      try {
        const res = await admin.syncMetaWaba(w.id);
        if (res.success) {
          Object.assign(w, res.data.waba);
          w.is_blocked = res.data.waba.is_blocked ?? w.is_blocked;
          w.effective_spend = Math.max(Number(w.period_spend_amount || 0), Number(w.period_spend_estimate || 0));
          notify('تم تحديث الحساب من Meta');
        } else {
          notify(res.message || 'فشل التحديث', 'error');
        }
      } catch (e) {
        notify(e.message || 'فشل التحديث', 'error');
      } finally {
        syncingRow.value = null;
      }
    };

    const openLimitModal = (w) => {
      limitModal.waba = w;
      limitModal.amount = w.spend_limit_amount ?? '';
      limitModal.messages = w.spend_limit_messages ?? '';
      limitModal.show = true;
    };

    const saveLimit = async () => {
      limitModal.saving = true;
      try {
        const res = await admin.updateMetaWabaLimit(limitModal.waba.id, {
          spend_limit_amount: limitModal.amount === '' ? null : Number(limitModal.amount),
          spend_limit_messages: limitModal.messages === '' ? null : Number(limitModal.messages),
        });
        if (res.success) {
          Object.assign(limitModal.waba, res.data.waba, { is_blocked: res.data.is_blocked });
          limitModal.waba.effective_spend = Math.max(Number(limitModal.waba.period_spend_amount || 0), Number(limitModal.waba.period_spend_estimate || 0));
          limitModal.show = false;
          notify(res.data.is_blocked ? 'تم الحفظ — الحساب حاليًا محظور بالليميت' : 'تم حفظ الليميت');
        } else {
          notify(res.message || 'فشل حفظ الليميت', 'error');
        }
      } catch (e) {
        notify(e.message || 'فشل حفظ الليميت', 'error');
      } finally {
        limitModal.saving = false;
      }
    };

    const clearLimit = async () => {
      limitModal.amount = '';
      limitModal.messages = '';
      await saveLimit();
    };

    const attachCredit = async (w) => {
      if (!meta.credit_line_configured) return; 
      if (!confirm(`ربط خط الائتمان بتاعك بحساب "${w.name || w.meta_waba_id}"؟\nميتا هتحاسبك انت على استهلاك العميل ده — تأكد إنك حاطط له ليميت.`)) return;
      attaching.value = w.id;
      try {
        const res = await admin.attachMetaWabaCredit(w.id);
        if (res.success) {
          Object.assign(w, res.data.waba);
          notify('تم ربط خط الائتمان بالحساب — ميتا هتحاسبك انت دلوقتي');
        } else {
          notify(res.message || 'فشل ربط خط الائتمان', 'error');
        }
      } catch (e) {
        notify(e.message || 'فشل ربط خط الائتمان', 'error');
      } finally {
        attaching.value = null;
      }
    };

    onMounted(() => load(1));

    return {
      loading, syncingAll, syncingRow, attaching,
      wabas, meta, stats, pagination, filters, notice, limitModal,
      debouncedLoad, load, syncAll, syncRow,
      openLimitModal, saveLimit, clearLimit, attachCredit,
      fmtMoney, fmtDate, spendPct, paymentBadge,
    };
  },
};
</script>
