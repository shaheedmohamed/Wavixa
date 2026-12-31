<template>
  <AdminLayout>
    <div class="max-w-[1500px] mx-auto space-y-5" dir="rtl">
      <div v-if="loading" class="text-center py-20 text-slate-500 text-sm">
        <div class="animate-spin rounded-full h-10 w-10 border-2 border-emerald-500/20 border-t-emerald-600 mx-auto mb-4"></div>
        <p class="font-bold text-slate-500">جاري تحميل بيانات المستخدم...</p>
      </div>

      <template v-else-if="user">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200/60">
          <div class="flex items-start gap-3 min-w-0">
            <button
              @click="$router.push('/admin/users')"
              class="w-10 h-10 shrink-0 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
              title="العودة إلى المستخدمين"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 12H4m0 0l6-6m-6 6l6 6"/></svg>
            </button>
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-14 h-14 shrink-0 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center font-black text-xl shadow-sm overflow-hidden">
                <img v-if="user.avatar" :src="user.avatar" :alt="user.name" class="w-full h-full object-cover" />
                <span v-else>{{ userInitial }}</span>
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h1 class="text-2xl font-black text-slate-900 tracking-tight truncate">{{ user.name }}</h1>
                  <span class="px-2.5 py-1 rounded-lg text-[10px] font-black border" :class="getStatusClass(user.status)">
                    {{ getStatusText(user.status) }}
                  </span>
                  <span v-if="user.is_admin" class="px-2.5 py-1 rounded-lg text-[10px] font-black bg-purple-50 text-purple-700 border border-purple-200/70">
                    مدير
                  </span>
                  <span class="px-2.5 py-1 rounded-lg text-[10px] font-black border" :class="metaBadgeClass(meta.state)">
                    {{ metaStateText(meta.state) }}
                  </span>
                </div>
                <div class="flex items-center gap-2 flex-wrap text-xs text-slate-500 mt-1">
                  <span dir="ltr">{{ user.email }}</span>
                  <span class="text-slate-300">•</span>
                  <span dir="ltr" class="font-mono">{{ user.phone_number || 'بدون هاتف' }}</span>
                  <span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold border" :class="user.phone_verified ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-red-50 text-red-600 border-red-200/60'">
                    {{ user.phone_verified ? 'هاتف متحقق' : 'هاتف غير متحقق' }}
                  </span>
                  <span class="text-slate-300">•</span>
                  <span>عضو منذ {{ formatDate(user.created_at) }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              @click="loadUser"
              class="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-sm text-xs font-bold text-slate-700 transition-colors cursor-pointer"
            >
              <svg class="w-4 h-4" :class="{ 'animate-spin': loading }" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
              تحديث
            </button>
            <router-link
              to="/admin/users"
              class="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200/70 rounded-xl text-xs font-bold text-slate-700 transition-colors"
            >
              كل المستخدمين
            </router-link>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[11px] font-bold text-slate-400">رصيد الرسائل</p>
                <p class="text-2xl font-black text-slate-900 mt-1">{{ formatNumber(user.messages_balance || 0) }}</p>
                <p class="text-[10px] text-slate-400 mt-1">رسالة متبقية</p>
              </div>
              <span class="w-10 h-10 shrink-0 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 10h8M8 14h5m-8 6l3-3h9a3 3 0 003-3V6a3 3 0 00-3-3H7a3 3 0 00-3 3v8a3 3 0 003 3"/></svg>
              </span>
            </div>
          </div>

          <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[11px] font-bold text-slate-400">الرسائل المرسلة</p>
                <p class="text-2xl font-black text-slate-900 mt-1">{{ formatNumber(stats.total_messages_sent || 0) }}</p>
                <p class="text-[10px] text-slate-400 mt-1">{{ formatNumber(stats.total_messages_failed || 0) }} فشل</p>
              </div>
              <span class="w-10 h-10 shrink-0 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>
              </span>
            </div>
          </div>

          <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[11px] font-bold text-slate-400">الجلسات النشطة</p>
                <p class="text-2xl font-black text-slate-900 mt-1">{{ formatNumber(stats.active_sessions_count || 0) }}</p>
                <p class="text-[10px] text-slate-400 mt-1">{{ formatNumber(user.whatsapp_sessions_count || 0) }} إجمالي</p>
              </div>
              <span class="w-10 h-10 shrink-0 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h2.28a2 2 0 011.95 1.56l.58 2.9a2 2 0 01-1.12 2.26l-1.2.6a15.9 15.9 0 006.6 6.6l.6-1.2a2 2 0 012.26-1.12l2.9.58A2 2 0 0121 16.72V19a2 2 0 01-2 2h-1C9.72 21 3 14.28 3 6V5z"/></svg>
              </span>
            </div>
          </div>

          <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[11px] font-bold text-slate-400">استدعاءات API</p>
                <p class="text-2xl font-black text-slate-900 mt-1">{{ formatNumber(stats.total_api_calls || 0) }}</p>
                <p class="text-[10px] text-slate-400 mt-1">{{ formatNumber(user.api_keys_count || 0) }} مفتاح API</p>
              </div>
              <span class="w-10 h-10 shrink-0 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.74 5.74L9 19H7v2H4v-3l7.26-7.26A6 6 0 0121 9z"/></svg>
              </span>
            </div>
          </div>

          <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[11px] font-bold text-slate-400">إجمالي المدفوعات</p>
                <p class="text-2xl font-black text-slate-900 mt-1">{{ formatCurrency(stats.total_spent || 0) }}</p>
                <p class="text-[10px] text-slate-400 mt-1">{{ formatNumber(stats.total_transactions || 0) }} عملية</p>
              </div>
              <span class="w-10 h-10 shrink-0 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M7 15h4m-6 4h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>
              </span>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
          <div class="xl:col-span-8 space-y-4 sm:space-y-5">
            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <div>
                  <h3 class="text-sm font-black text-slate-900">بيانات الحساب</h3>
                  <p class="text-[11px] text-slate-400 mt-0.5">المعلومات الأساسية ومعلومات التواصل والنشاط</p>
                </div>
                <button
                  @click="editUser"
                  class="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/60 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  تعديل البيانات
                </button>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                <div>
                  <p class="text-[11px] font-bold text-slate-400 mb-1">الاسم</p>
                  <p class="text-sm font-bold text-slate-900">{{ user.name || '-' }}</p>
                </div>
                <div>
                  <p class="text-[11px] font-bold text-slate-400 mb-1">البريد الإلكتروني</p>
                  <div class="flex items-center gap-2 flex-wrap">
                    <p class="text-sm text-slate-900 break-all" dir="ltr">{{ user.email || '-' }}</p>
                    <span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold border" :class="user.email_verified_at ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-slate-50 text-slate-500 border-slate-200/60'">
                      {{ user.email_verified_at ? 'موثق' : 'غير موثق' }}
                    </span>
                  </div>
                </div>
                <div>
                  <p class="text-[11px] font-bold text-slate-400 mb-1">رقم الهاتف</p>
                  <div class="flex items-center gap-2 flex-wrap">
                    <p class="text-sm text-slate-900 font-mono" dir="ltr">{{ user.phone_number || '-' }}</p>
                    <span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold border" :class="user.phone_verified ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-red-50 text-red-600 border-red-200/60'">
                      {{ user.phone_verified ? 'متحقق' : 'غير متحقق' }}
                    </span>
                  </div>
                </div>
                <div>
                  <p class="text-[11px] font-bold text-slate-400 mb-1">الموقع</p>
                  <p class="text-sm text-slate-900">{{ [user.city, user.country].filter(Boolean).join('، ') || '-' }}</p>
                </div>
                <div>
                  <p class="text-[11px] font-bold text-slate-400 mb-1">اللغة والمنطقة الزمنية</p>
                  <p class="text-sm text-slate-900">{{ [user.language, user.timezone].filter(Boolean).join(' · ') || '-' }}</p>
                </div>
                <div>
                  <p class="text-[11px] font-bold text-slate-400 mb-1">تاريخ التسجيل</p>
                  <p class="text-sm text-slate-900">{{ formatDateTime(user.created_at) }}</p>
                </div>
              </div>

              <div class="mt-5 pt-4 border-t border-slate-100">
                <p class="text-[11px] font-black text-slate-400 mb-3">النشاط والدخول</p>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                  <div>
                    <p class="text-[11px] font-bold text-slate-400 mb-1">آخر نشاط</p>
                    <p class="text-sm text-slate-900">{{ user.last_activity_at ? formatTimeAgo(user.last_activity_at) : 'لا يوجد نشاط مسجل' }}</p>
                  </div>
                  <div>
                    <p class="text-[11px] font-bold text-slate-400 mb-1">آخر تسجيل دخول</p>
                    <p class="text-sm text-slate-900">{{ user.last_login_at ? formatTimeAgo(user.last_login_at) : 'لا يوجد تسجيل دخول مسجل' }}</p>
                  </div>
                  <div>
                    <p class="text-[11px] font-bold text-slate-400 mb-1">آخر IP</p>
                    <p class="text-sm text-slate-900 font-mono" dir="ltr">{{ user.last_ip || '-' }}</p>
                  </div>
                  <div>
                    <p class="text-[11px] font-bold text-slate-400 mb-1">الجهاز</p>
                    <p class="text-sm text-slate-900">{{ user.last_device || '-' }}</p>
                  </div>
                  <div>
                    <p class="text-[11px] font-bold text-slate-400 mb-1">المتصفح</p>
                    <p class="text-sm text-slate-900">{{ user.last_browser || '-' }}</p>
                  </div>
                  <div>
                    <p class="text-[11px] font-bold text-slate-400 mb-1">نظام التشغيل</p>
                    <p class="text-sm text-slate-900">{{ user.last_os || '-' }}</p>
                  </div>
                </div>
              </div>
            </section>

            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <div class="flex items-center gap-2 flex-wrap">
                  <h3 class="text-sm font-black text-slate-900">ربط Meta الرسمي</h3>
                  <span class="px-2.5 py-1 rounded-lg text-[10px] font-black border" :class="metaBadgeClass(meta.state)">
                    {{ metaStateText(meta.state) }}
                  </span>
                </div>
                <span v-if="meta.source" class="text-[10px] font-bold text-slate-400">{{ metaSourceText(meta.source) }}</span>
              </div>

              <div class="flex flex-col sm:flex-row sm:items-start gap-3 rounded-2xl border p-4" :class="metaCardClass(meta.state)">
                <span class="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center border" :class="metaIconClass(meta.state)">
                  <svg v-if="meta.state === 'registered'" class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>
                  <svg v-else-if="meta.state === 'attempted'" class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                  <svg v-else class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 5.636l-12.728 12.728m0-12.728l12.728 12.728"/></svg>
                </span>
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-black text-slate-900">{{ metaHeadline(meta.state) }}</p>
                  <p class="text-[11px] text-slate-500 mt-1">{{ metaDescription(meta.state) }}</p>

                  <div v-if="meta.state === 'registered'" class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">اسم النشاط</p>
                      <p class="text-xs font-bold text-slate-800 mt-1">{{ meta.business_name || '-' }}</p>
                    </div>
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">حسابات WABA</p>
                      <p class="text-xs font-bold text-slate-800 mt-1">{{ formatNumber(meta.waba_count || 0) }}</p>
                    </div>
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">الأرقام</p>
                      <p class="text-xs font-bold text-slate-800 mt-1">{{ formatNumber(meta.phone_count || 0) }}</p>
                    </div>
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">حالة الاتصال</p>
                      <p class="text-xs font-bold mt-1" :class="meta.is_connected ? 'text-emerald-700' : 'text-amber-700'">{{ connectionStatusText(meta.connection_status) }}</p>
                    </div>
                  </div>

                  <div v-else-if="meta.state === 'attempted'" class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">آخر محاولة</p>
                      <p class="text-xs font-bold text-amber-700 mt-1">{{ metaAttemptText(meta.last_attempt_status) }}</p>
                    </div>
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">التوقيت</p>
                      <p class="text-xs font-bold text-slate-800 mt-1">{{ formatTimeAgo(meta.last_attempt_at) }}</p>
                    </div>
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">عدد المحاولات</p>
                      <p class="text-xs font-bold text-slate-800 mt-1">{{ formatNumber(meta.attempt_count || 0) }}</p>
                    </div>
                    <div>
                      <p class="text-[10px] font-bold text-slate-400">المصدر</p>
                      <p class="text-xs font-bold text-slate-800 mt-1">{{ metaSourceText(meta.source) }}</p>
                    </div>
                  </div>

                  <div v-if="meta.last_error" class="mt-3 p-3 rounded-xl bg-red-50 border border-red-100 text-[11px] text-red-600 break-words">
                    آخر خطأ: {{ meta.last_error }}
                  </div>
                </div>
              </div>

              <div v-if="meta.phone_numbers && meta.phone_numbers.length" class="mt-4">
                <p class="text-[11px] font-black text-slate-400 mb-2">أرقام Meta المرتبطة</p>
                <div class="space-y-2">
                  <div v-for="phone in meta.phone_numbers" :key="phone.phone_number + (phone.status || '')" class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <div class="min-w-0">
                      <p class="text-sm font-bold text-slate-900 font-mono" dir="ltr">{{ phone.phone_number }}</p>
                      <p class="text-[10px] text-slate-400 mt-0.5">{{ phone.display_name || 'رقم Meta' }}</p>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                      <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border" :class="phone.is_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-slate-100 text-slate-500 border-slate-200/60'">
                        {{ phone.is_active ? 'نشط' : 'غير نشط' }}
                      </span>
                      <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border bg-white text-slate-600 border-slate-200/60">
                        {{ connectionStatusText(phone.status) }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <div>
                  <h3 class="text-sm font-black text-slate-900">الاشتراك الحالي</h3>
                  <p class="text-[11px] text-slate-400 mt-0.5">الباقة والحدود والاستخدام</p>
                </div>
                <button
                  @click="changeSubscription"
                  class="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200/60 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  تغيير الاشتراك
                </button>
              </div>

              <template v-if="activeSubscription">
                <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <p class="text-lg font-black text-slate-900">{{ activeSubscription.plan?.name || 'باقة' }}</p>
                      <span class="px-2.5 py-1 rounded-lg text-[10px] font-black border" :class="subscriptionStatusClass(activeSubscription.status)">
                        {{ subscriptionStatusText(activeSubscription.status) }}
                      </span>
                      <span v-if="activeSubscription.plan?.is_free" class="px-2 py-0.5 rounded-md text-[9px] font-bold bg-sky-50 text-sky-700 border border-sky-200/60">مجانية</span>
                    </div>
                    <p v-if="activeSubscription.plan?.description" class="text-xs text-slate-500 mt-2 max-w-2xl leading-6">{{ activeSubscription.plan.description }}</p>
                  </div>
                  <div class="text-right shrink-0">
                    <p class="text-xl font-black text-slate-900">{{ formatCurrency(activeSubscription.plan?.price || 0) }}</p>
                    <p class="text-[10px] text-slate-400 mt-1">{{ intervalText(activeSubscription.plan?.interval) }}</p>
                  </div>
                </div>

                <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
                  <div class="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p class="text-[10px] font-bold text-slate-400">رسائل الباقة</p>
                    <p class="text-sm font-black text-slate-900 mt-1">{{ formatNumber(activeSubscription.messages_limit || 0) }}</p>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p class="text-[10px] font-bold text-slate-400">المستخدم</p>
                    <p class="text-sm font-black text-slate-900 mt-1">{{ formatNumber(activeSubscription.messages_used || 0) }}</p>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p class="text-[10px] font-bold text-slate-400">المتبقي</p>
                    <p class="text-sm font-black text-emerald-700 mt-1">{{ formatNumber(activeSubscription.messages_remaining || 0) }}</p>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p class="text-[10px] font-bold text-slate-400">حد أرقام Meta</p>
                    <p class="text-sm font-black text-slate-900 mt-1">{{ formatNumber(activeSubscription.meta_numbers_limit ?? activeSubscription.plan?.meta_numbers_limit ?? 1) }}</p>
                  </div>
                </div>

                <div v-if="Number(activeSubscription.messages_limit || 0) > 0" class="mt-4">
                  <div class="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-1.5">
                    <span>استخدام الرسائل</span>
                    <span>{{ formatNumber(activeSubscription.messages_used || 0) }} / {{ formatNumber(activeSubscription.messages_limit) }}</span>
                  </div>
                  <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div class="h-full rounded-full bg-emerald-500 transition-all" :style="{ width: subscriptionUsagePercent + '%' }"></div>
                  </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100">
                  <div>
                    <p class="text-[10px] font-bold text-slate-400 mb-1">تاريخ البدء</p>
                    <p class="text-xs font-bold text-slate-800">{{ formatDate(activeSubscription.starts_at) }}</p>
                  </div>
                  <div>
                    <p class="text-[10px] font-bold text-slate-400 mb-1">تاريخ الانتهاء</p>
                    <p class="text-xs font-bold text-slate-800">{{ activeSubscription.ends_at ? formatDate(activeSubscription.ends_at) : 'غير محدد' }}</p>
                  </div>
                  <div>
                    <p class="text-[10px] font-bold text-slate-400 mb-1">الأيام المتبقية</p>
                    <p class="text-xs font-bold text-slate-800">{{ daysRemainingText(activeSubscription.ends_at) }}</p>
                  </div>
                  <div>
                    <p class="text-[10px] font-bold text-slate-400 mb-1">Telegram</p>
                    <p class="text-xs font-black" :class="(activeSubscription.telegram_enabled ?? activeSubscription.plan?.telegram_enabled) ? 'text-emerald-700' : 'text-slate-400'">
                      {{ (activeSubscription.telegram_enabled ?? activeSubscription.plan?.telegram_enabled) ? 'متاح' : 'مغلق' }}
                    </p>
                  </div>
                </div>

                <div v-if="activeSubscription.plan?.features && activeSubscription.plan.features.length" class="mt-4 pt-4 border-t border-slate-100">
                  <p class="text-[11px] font-black text-slate-400 mb-2">مميزات الباقة</p>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <div v-for="feature in activeSubscription.plan.features" :key="feature" class="flex items-start gap-2 text-[11px] text-slate-600">
                      <span class="w-4 h-4 mt-0.5 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                        <svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>
                      </span>
                      <span>{{ feature }}</span>
                    </div>
                  </div>
                </div>

                <div v-if="user.subscriptions && user.subscriptions.length > 1" class="mt-5 pt-4 border-t border-slate-100">
                  <p class="text-[11px] font-black text-slate-400 mb-2">سجل الاشتراكات</p>
                  <div class="space-y-2">
                    <div v-for="subscription in user.subscriptions" :key="subscription.id" class="p-3 rounded-xl bg-slate-50 border border-slate-100">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-bold text-slate-800">{{ subscription.plan?.name || 'باقة' }}</p>
                        <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border" :class="subscriptionStatusClass(subscription.status)">
                          {{ subscriptionStatusText(subscription.status) }}
                        </span>
                      </div>
                      <p class="text-[10px] text-slate-400 mt-1">{{ formatDate(subscription.starts_at) }} <span v-if="subscription.ends_at">— {{ formatDate(subscription.ends_at) }}</span></p>
                    </div>
                  </div>
                </div>
              </template>

              <div v-else class="text-center py-8 text-slate-400 text-xs">
                <p>لا يوجد اشتراك نشط حالياً</p>
                <button @click="changeSubscription" class="mt-3 px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/60 rounded-xl text-xs font-bold transition-colors cursor-pointer">
                  تعيين اشتراك
                </button>
              </div>
            </section>

            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <div>
                  <h3 class="text-sm font-black text-slate-900">آخر المدفوعات</h3>
                  <p class="text-[11px] text-slate-400 mt-0.5">آخر 10 عمليات مالية</p>
                </div>
                <span class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-200/70">
                  {{ formatNumber(stats.total_transactions || 0) }} عملية
                </span>
              </div>

              <div v-if="user.transactions && user.transactions.length" class="space-y-2.5">
                <div v-for="transaction in user.transactions" :key="transaction.id" class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <p class="text-sm font-bold text-slate-900">{{ transactionTypeText(transaction.type) }}</p>
                      <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border" :class="transactionStatusClass(transaction.status)">
                        {{ transactionStatusText(transaction.status) }}
                      </span>
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1">{{ transactionDescription(transaction) }}</p>
                    <p class="text-[10px] text-slate-400 mt-1">{{ formatDateTime(transaction.created_at) }}</p>
                  </div>
                  <p class="text-base font-black text-slate-900 shrink-0">{{ formatCurrency(transaction.amount) }}</p>
                </div>
              </div>
              <div v-else class="text-center py-8 text-slate-400 text-xs">
                لا توجد مدفوعات
              </div>
            </section>
          </div>

          <div class="xl:col-span-4 space-y-4 sm:space-y-5">
            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <h3 class="text-sm font-black text-slate-900 mb-4 pb-3 border-b border-slate-100">الإجراءات</h3>
              <div class="space-y-2">
                <button
                  @click="adjustBalance"
                  class="w-full px-4 py-2.5 bg-cyan-50 hover:bg-cyan-100 text-cyan-700 border border-cyan-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                >
                  تعديل رصيد الرسائل
                </button>
                <button
                  @click="changeSubscription"
                  class="w-full px-4 py-2.5 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                >
                  تغيير الاشتراك
                </button>
                <button
                  @click="loginAsUser"
                  class="w-full px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                >
                  تسجيل الدخول كمستخدم
                </button>
              </div>

              <div class="mt-4 pt-4 border-t border-slate-100">
                <p class="text-[11px] font-black text-slate-400 mb-2">إدارة حالة الحساب</p>
                <div class="space-y-2">
                  <button
                    v-if="user.status === 'active'"
                    @click="suspendUser"
                    class="w-full px-4 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                  >
                    إيقاف مؤقت
                  </button>
                  <button
                    v-if="user.status !== 'banned'"
                    @click="banUser"
                    class="w-full px-4 py-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                  >
                    حظر المستخدم
                  </button>
                  <button
                    v-if="user.status !== 'active'"
                    @click="reactivateUser"
                    class="w-full px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                  >
                    تفعيل الحساب
                  </button>
                  <button
                    @click="deleteUser"
                    class="w-full px-4 py-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200/60 rounded-xl text-xs font-bold transition-colors text-right cursor-pointer"
                  >
                    حذف الحساب
                  </button>
                </div>
              </div>
            </section>

            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <h3 class="text-sm font-black text-slate-900">جلسات WhatsApp</h3>
                <span class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-200/70">
                  {{ formatNumber(user.whatsapp_sessions_count || 0) }}
                </span>
              </div>
              <div v-if="user.whatsapp_sessions && user.whatsapp_sessions.length" class="space-y-2.5">
                <div v-for="session in user.whatsapp_sessions" :key="session.id" class="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <div class="flex items-center justify-between gap-2">
                    <p class="text-sm font-bold text-slate-900 font-mono" dir="ltr">{{ session.phone_number || 'غير معروف' }}</p>
                    <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border" :class="sessionStatusClass(session.status)">
                      {{ sessionStatusText(session.status) }}
                    </span>
                  </div>
                  <p class="text-[10px] text-slate-400 mt-1">آخر نشاط {{ formatTimeAgo(session.last_activity_at || session.created_at) }}</p>
                </div>
              </div>
              <div v-else class="text-center py-6 text-slate-400 text-xs">
                لا توجد جلسات
              </div>
            </section>

            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <h3 class="text-sm font-black text-slate-900">مفاتيح API</h3>
                <span class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-200/70">
                  {{ formatNumber(user.api_keys_count || 0) }}
                </span>
              </div>
              <div v-if="user.api_keys && user.api_keys.length" class="space-y-2.5">
                <div v-for="apiKey in user.api_keys" :key="apiKey.id" class="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <div class="flex items-center justify-between gap-2">
                    <p class="text-sm font-bold text-slate-900 truncate">{{ apiKey.name }}</p>
                    <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border shrink-0" :class="apiKey.is_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-slate-100 text-slate-500 border-slate-200/60'">
                      {{ apiKey.is_active ? 'نشط' : 'معطل' }}
                    </span>
                  </div>
                  <p class="text-[10px] text-slate-500 font-mono mt-1" dir="ltr">{{ apiKey.prefix }}...</p>
                  <p class="text-[10px] text-slate-400 mt-1">{{ formatNumber(apiKey.requests_count || 0) }} طلب · {{ apiKey.last_used_at ? 'آخر استخدام ' + formatTimeAgo(apiKey.last_used_at) : 'لم يستخدم بعد' }}</p>
                </div>
              </div>
              <div v-else class="text-center py-6 text-slate-400 text-xs">
                لا توجد مفاتيح API
              </div>
            </section>

            <section class="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
              <h3 class="text-sm font-black text-slate-900 mb-4 pb-3 border-b border-slate-100">الأجهزة وسجل الدخول</h3>

              <template v-if="(user.devices && user.devices.length) || (user.login_histories && user.login_histories.length)">
                <div v-if="user.devices && user.devices.length">
                  <p class="text-[11px] font-black text-slate-400 mb-2">الأجهزة</p>
                  <div class="space-y-2">
                    <div v-for="device in user.devices" :key="device.id" class="p-3 bg-slate-50 rounded-xl border border-slate-100">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-bold text-slate-800">{{ device.name || device.device_type || 'جهاز' }}</p>
                        <span v-if="device.is_current" class="px-2 py-0.5 rounded-md text-[9px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200/60">الحالي</span>
                      </div>
                      <p class="text-[10px] text-slate-400 mt-1">{{ [device.browser, device.os, device.ip_address].filter(Boolean).join(' · ') || '-' }}</p>
                      <p class="text-[10px] text-slate-400 mt-0.5">آخر نشاط {{ formatTimeAgo(device.last_active_at || device.created_at) }}</p>
                    </div>
                  </div>
                </div>

                <div v-if="user.login_histories && user.login_histories.length" :class="user.devices && user.devices.length ? 'mt-4 pt-4 border-t border-slate-100' : ''">
                  <p class="text-[11px] font-black text-slate-400 mb-2">سجل الدخول</p>
                  <div class="space-y-2">
                    <div v-for="login in user.login_histories" :key="login.id" class="p-3 bg-slate-50 rounded-xl border border-slate-100">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-bold text-slate-800 font-mono" dir="ltr">{{ login.ip_address || '-' }}</p>
                        <span class="px-2 py-0.5 rounded-md text-[9px] font-bold border" :class="login.success ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-red-50 text-red-700 border-red-200/60'">
                          {{ login.success ? 'نجح' : 'فشل' }}
                        </span>
                      </div>
                      <p class="text-[10px] text-slate-400 mt-1 break-words">{{ [login.device_name, login.browser, login.os].filter(Boolean).join(' · ') || login.user_agent || '-' }}</p>
                      <p class="text-[10px] text-slate-400 mt-0.5">{{ formatDateTime(login.login_at || login.created_at) }}</p>
                    </div>
                  </div>
                </div>
              </template>
              <div v-else class="text-center py-6 text-slate-400 text-xs">
                لا توجد أجهزة أو سجلات دخول
              </div>
            </section>
          </div>
        </div>
      </template>

      <div v-else class="text-center py-20 text-slate-400">
        <div class="w-16 h-16 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-4 text-2xl font-black">!</div>
        <p class="text-lg font-bold text-slate-700">تعذر العثور على المستخدم</p>
        <p class="text-xs text-slate-400 mt-1">{{ loadError || 'قد يكون الحساب محذوفًا أو الرابط غير صحيح' }}</p>
        <button @click="$router.push('/admin/users')" class="mt-4 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer">
          العودة إلى المستخدمين
        </button>
      </div>

      <div v-if="user && showBalanceModal" class="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4" @click.self="showBalanceModal = false">
        <div class="bg-white border border-slate-100 rounded-2xl p-6 w-full max-w-md shadow-2xl" dir="rtl">
          <h3 class="text-lg font-black text-slate-900 mb-4 pb-3 border-b border-slate-100">تعديل رصيد الرسائل</h3>
          <p class="text-sm text-slate-500 mb-4">
            المستخدم: <span class="font-bold text-slate-800">{{ user?.name }}</span><br>
            الرصيد الحالي: <span class="text-emerald-600 font-black">{{ formatNumber(user?.messages_balance || 0) }}</span> رسالة
          </p>
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">الكمية (استخدم السالب للخصم)</label>
              <input v-model.number="balanceForm.amount" type="number" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">السبب</label>
              <input v-model="balanceForm.reason" type="text" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all" />
            </div>
          </div>
          <div class="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-100">
            <button @click="showBalanceModal = false" class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
              إلغاء
            </button>
            <button @click="saveBalance" :disabled="savingBalance" class="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer">
              {{ savingBalance ? 'جاري الحفظ...' : 'حفظ' }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="user && showPlanModal" class="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4" @click.self="showPlanModal = false">
        <div class="bg-white border border-slate-100 rounded-2xl p-6 w-full max-w-md shadow-2xl" dir="rtl">
          <h3 class="text-lg font-black text-slate-900 mb-4 pb-3 border-b border-slate-100">تغيير الاشتراك</h3>
          <p class="text-sm text-slate-500 mb-4">المستخدم: <span class="font-bold text-slate-800">{{ user?.name }}</span></p>
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">الباقة</label>
              <select v-model="planForm.plan_id" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all">
                <option value="">اختر باقة</option>
                <option v-for="plan in plans" :key="plan.id" :value="plan.id">{{ plan.name }} - {{ formatCurrency(plan.price) }}</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">الحالة</label>
              <select v-model="planForm.status" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all">
                <option value="active">نشط</option>
                <option value="pending">معلق</option>
                <option value="suspended">موقوف</option>
                <option value="cancelled">ملغي</option>
              </select>
            </div>
          </div>
          <div class="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-100">
            <button @click="showPlanModal = false" class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
              إلغاء
            </button>
            <button @click="savePlan" :disabled="savingPlan" class="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer">
              {{ savingPlan ? 'جاري الحفظ...' : 'حفظ' }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="user && showEditModal" class="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4" @click.self="showEditModal = false">
        <div class="bg-white border border-slate-100 rounded-2xl p-6 w-full max-w-md shadow-2xl" dir="rtl">
          <h3 class="text-lg font-black text-slate-900 mb-4 pb-3 border-b border-slate-100">تعديل بيانات المستخدم</h3>
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">الاسم</label>
              <input v-model="editForm.name" type="text" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">البريد الإلكتروني</label>
              <input v-model="editForm.email" type="email" dir="ltr" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">رقم الهاتف</label>
              <input v-model="editForm.phone_number" type="text" dir="ltr" class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all" />
            </div>
            <label class="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input v-model="editForm.is_admin" type="checkbox" class="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500" />
              حساب مدير
            </label>
            <p v-if="editError" class="text-[11px] text-red-600 bg-red-50 border border-red-100 rounded-xl p-3">{{ editError }}</p>
          </div>
          <div class="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-100">
            <button @click="showEditModal = false" class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
              إلغاء
            </button>
            <button @click="saveUser" :disabled="savingUser" class="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer">
              {{ savingUser ? 'جاري الحفظ...' : 'حفظ' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </AdminLayout>
</template>

<script>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import admin from '@/services/admin';
import AdminLayout from '@/layouts/AdminLayout.vue';

const emptyMeta = () => ({
  state: 'not_attempted',
  registered: false,
  attempted: false,
  incomplete: false,
  is_connected: false,
  connection_status: null,
  onboarding_type: null,
  signup_event: null,
  connected_at: null,
  waba_count: 0,
  business_name: null,
  phone_count: 0,
  active_phone_count: 0,
  partner_phone_count: 0,
  phone_numbers: [],
  attempt_count: 0,
  last_attempt_at: null,
  last_attempt_status: null,
  last_error: null,
  partner_sessions_total: 0,
  partner_sessions_completed: 0,
  partner_sessions_pending: 0,
  source: null,
});

export default {
  name: 'AdminUserDetail',
  components: { AdminLayout },
  setup() {
    const route = useRoute();
    const router = useRouter();
    const loading = ref(true);
    const loadError = ref('');
    const user = ref(null);
    const stats = ref({});
    const meta = ref(emptyMeta());

    const showBalanceModal = ref(false);
    const balanceForm = ref({ amount: 0, reason: '' });
    const savingBalance = ref(false);

    const showPlanModal = ref(false);
    const plans = ref([]);
    const planForm = ref({ plan_id: '', status: 'active' });
    const savingPlan = ref(false);

    const showEditModal = ref(false);
    const editForm = ref({ name: '', email: '', phone_number: '', is_admin: false });
    const savingUser = ref(false);
    const editError = ref('');

    const userInitial = computed(() => {
      const name = (user.value?.name || 'U').trim();
      return name.charAt(0).toUpperCase();
    });

    const activeSubscription = computed(() => user.value?.active_subscription || null);

    const subscriptionUsagePercent = computed(() => {
      const limit = Number(activeSubscription.value?.messages_limit || 0);
      const used = Number(activeSubscription.value?.messages_used || 0);
      if (limit <= 0) return 0;
      return Math.min(100, Math.round((used / limit) * 100));
    });

    const loadUser = async () => {
      loading.value = true;
      loadError.value = '';
      try {
        const response = await admin.getUser(route.params.id);
        if (response.success) {
          meta.value = response.data.meta_official || response.data.user?.meta_official || emptyMeta();
          user.value = response.data.user;
          stats.value = response.data.stats || {};
        } else {
          loadError.value = response.message || 'تعذر تحميل بيانات المستخدم';
        }
      } catch (error) {
        loadError.value = error?.data?.message || 'تعذر تحميل بيانات المستخدم';
        console.error('Error loading user:', error);
      } finally {
        loading.value = false;
      }
    };

    const editUser = () => {
      editError.value = '';
      editForm.value = {
        name: user.value?.name || '',
        email: user.value?.email || '',
        phone_number: user.value?.phone_number || '',
        is_admin: !!user.value?.is_admin,
      };
      showEditModal.value = true;
    };

    const saveUser = async () => {
      savingUser.value = true;
      editError.value = '';
      try {
        const response = await admin.updateUser(user.value.id, editForm.value);
        if (response.success) {
          showEditModal.value = false;
          await loadUser();
        } else {
          editError.value = response.message || 'تعذر حفظ البيانات';
        }
      } catch (error) {
        const errors = error?.data?.errors;
        editError.value = errors
          ? Object.values(errors).flat().join(' ')
          : (error?.data?.message || 'تعذر حفظ البيانات');
        console.error('Error updating user:', error);
      } finally {
        savingUser.value = false;
      }
    };

    const changeSubscription = async () => {
      try {
        const response = await admin.getPlans();
        if (response.success) {
          plans.value = response.data || [];
          planForm.value = {
            plan_id: user.value?.active_subscription?.plan?.id || '',
            status: 'active',
          };
          showPlanModal.value = true;
        } else {
          alert(response.message || 'فشل تحميل الباقات');
        }
      } catch (error) {
        console.error('Error loading plans:', error);
        alert('حدث خطأ أثناء تحميل الباقات');
      }
    };

    const savePlan = async () => {
      if (!planForm.value.plan_id) {
        alert('اختر باقة أولاً');
        return;
      }
      savingPlan.value = true;
      try {
        const response = await admin.changeUserPlan(user.value.id, {
          plan_id: planForm.value.plan_id,
          status: planForm.value.status,
        });
        if (response.success) {
          showPlanModal.value = false;
          await loadUser();
        } else {
          alert(response.message || 'حدث خطأ أثناء تغيير الباقة');
        }
      } catch (error) {
        console.error('Error changing plan:', error);
        alert(error?.data?.message || 'حدث خطأ أثناء تغيير الباقة');
      } finally {
        savingPlan.value = false;
      }
    };

    const adjustBalance = () => {
      balanceForm.value = { amount: 0, reason: '' };
      showBalanceModal.value = true;
    };

    const saveBalance = async () => {
      savingBalance.value = true;
      try {
        const response = await admin.adjustUserBalance(user.value.id, {
          amount: balanceForm.value.amount,
          reason: balanceForm.value.reason,
        });
        if (response.success) {
          showBalanceModal.value = false;
          await loadUser();
        } else {
          alert(response.message || 'حدث خطأ أثناء تعديل الرصيد');
        }
      } catch (error) {
        console.error('Error adjusting balance:', error);
        alert(error?.data?.message || 'حدث خطأ أثناء تعديل الرصيد');
      } finally {
        savingBalance.value = false;
      }
    };

    const loginAsUser = async () => {
      if (!confirm('هل أنت متأكد من تسجيل الدخول كهذا المستخدم؟')) return;
      try {
        const response = await admin.loginAsUser(user.value.id);
        if (response.success) {
          alert('تم تسجيل الدخول بنجاح');
        }
      } catch (error) {
        console.error('Error logging in as user:', error);
        alert('حدث خطأ أثناء تسجيل الدخول');
      }
    };

    const suspendUser = async () => {
      if (!confirm('هل أنت متأكد من إيقاف هذا المستخدم مؤقتاً؟')) return;
      try {
        const response = await admin.suspendUser(user.value.id);
        if (response.success) await loadUser();
      } catch (error) {
        console.error('Error suspending user:', error);
        alert('حدث خطأ أثناء إيقاف المستخدم');
      }
    };

    const banUser = async () => {
      if (!confirm('هل أنت متأكد من حظر هذا المستخدم نهائياً؟')) return;
      try {
        const response = await admin.banUser(user.value.id);
        if (response.success) await loadUser();
      } catch (error) {
        console.error('Error banning user:', error);
        alert('حدث خطأ أثناء حظر المستخدم');
      }
    };

    const reactivateUser = async () => {
      if (!confirm('هل أنت متأكد من تفعيل هذا المستخدم؟')) return;
      try {
        const response = await admin.reactivateUser(user.value.id);
        if (response.success) await loadUser();
      } catch (error) {
        console.error('Error reactivating user:', error);
        alert('حدث خطأ أثناء تفعيل المستخدم');
      }
    };

    const deleteUser = async () => {
      if (!confirm('هل أنت متأكد من حذف هذا المستخدم نهائياً؟ هذا الإجراء لا يمكن التراجع عنه!')) return;
      try {
        const response = await admin.deleteUser(user.value.id);
        if (response.success) router.push('/admin/users');
      } catch (error) {
        console.error('Error deleting user:', error);
        alert('حدث خطأ أثناء حذف المستخدم');
      }
    };

    const getStatusClass = (status) => {
      const classes = {
        active: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
        suspended: 'bg-amber-50 text-amber-700 border-amber-200/70',
        banned: 'bg-red-50 text-red-700 border-red-200/70',
      };
      return classes[status] || 'bg-slate-100 text-slate-600 border-slate-200/70';
    };

    const getStatusText = (status) => {
      const texts = { active: 'نشط', suspended: 'موقوف', banned: 'محظور' };
      return texts[status] || status || '-';
    };

    const subscriptionStatusClass = (status) => {
      const classes = {
        active: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
        pending: 'bg-amber-50 text-amber-700 border-amber-200/70',
        suspended: 'bg-amber-50 text-amber-700 border-amber-200/70',
        cancelled: 'bg-slate-100 text-slate-600 border-slate-200/70',
        expired: 'bg-slate-100 text-slate-500 border-slate-200/70',
      };
      return classes[status] || classes.cancelled;
    };

    const subscriptionStatusText = (status) => {
      const texts = {
        active: 'نشط',
        pending: 'معلق',
        suspended: 'موقوف',
        cancelled: 'ملغي',
        expired: 'منتهي',
      };
      return texts[status] || status || '-';
    };

    const transactionTypeText = (type) => {
      const texts = {
        subscription: 'اشتراك',
        renewal: 'تجديد',
        upgrade: 'ترقية',
        topup: 'شحن رصيد',
        refund: 'استرداد',
      };
      return texts[type] || type || 'عملية';
    };

    const transactionStatusClass = (status) => {
      const classes = {
        completed: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
        pending: 'bg-amber-50 text-amber-700 border-amber-200/70',
        failed: 'bg-red-50 text-red-700 border-red-200/70',
        refunded: 'bg-sky-50 text-sky-700 border-sky-200/70',
      };
      return classes[status] || classes.pending;
    };

    const transactionStatusText = (status) => {
      const texts = {
        completed: 'مكتمل',
        pending: 'معلق',
        failed: 'فشل',
        refunded: 'مسترد',
      };
      return texts[status] || status || '-';
    };

    const transactionDescription = (transaction) => {
      if (transaction.description === 'Free plan subscription') return 'اشتراك الباقة المجانية';
      return transaction.description || 'عملية مالية';
    };

    const sessionStatusClass = (status) => {
      const normalized = String(status || '').toLowerCase();
      if (normalized === 'connected' || normalized === 'ready') return 'bg-emerald-50 text-emerald-700 border-emerald-200/70';
      if (['connecting', 'authenticating', 'pending', 'reconnecting'].includes(normalized)) return 'bg-amber-50 text-amber-700 border-amber-200/70';
      return 'bg-slate-100 text-slate-500 border-slate-200/70';
    };

    const sessionStatusText = (status) => {
      const normalized = String(status || '').toLowerCase();
      const texts = {
        connected: 'متصل',
        ready: 'متصل',
        disconnected: 'مفصول',
        connecting: 'جاري الاتصال',
        authenticating: 'جاري التحقق',
        reconnecting: 'إعادة الاتصال',
        pending: 'معلق',
        failed: 'فشل',
      };
      return texts[normalized] || status || 'غير معروف';
    };

    const metaStateText = (state) => {
      const texts = { registered: 'مسجل في ميتا', attempted: 'حاول ولم يكمل', not_attempted: 'لم يحاول' };
      return texts[state] || 'لم يحاول';
    };

    const metaBadgeClass = (state) => {
      const classes = {
        registered: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
        attempted: 'bg-amber-50 text-amber-700 border-amber-200/70',
        not_attempted: 'bg-slate-50 text-slate-500 border-slate-200/70',
      };
      return classes[state] || classes.not_attempted;
    };

    const metaIconClass = (state) => {
      const classes = {
        registered: 'bg-emerald-50 text-emerald-600 border-emerald-100',
        attempted: 'bg-amber-50 text-amber-600 border-amber-100',
        not_attempted: 'bg-slate-50 text-slate-400 border-slate-100',
      };
      return classes[state] || classes.not_attempted;
    };

    const metaCardClass = (state) => {
      const classes = {
        registered: 'border-emerald-200/70 bg-emerald-50/40',
        attempted: 'border-amber-200/70 bg-amber-50/40',
        not_attempted: 'border-slate-200/80 bg-slate-50/60',
      };
      return classes[state] || classes.not_attempted;
    };

    const metaHeadline = (state) => {
      const texts = {
        registered: 'مسجل في Meta الرسمي',
        attempted: 'حاول الربط لكن لم يكتمل',
        not_attempted: 'لم يحاول الربط الرسمي',
      };
      return texts[state] || texts.not_attempted;
    };

    const metaDescription = (state) => {
      const texts = {
        registered: 'يوجد رقم WhatsApp رسمي مرتبط بحساب Meta الخاص بالمستخدم.',
        attempted: 'توجد محاولة أو جلسة ربط مسجلة، لكن لا يوجد رقم Meta مكتمل.',
        not_attempted: 'لا توجد محاولة ربط رسمي مسجلة لهذا المستخدم.',
      };
      return texts[state] || texts.not_attempted;
    };

    const metaAttemptText = (status) => {
      const texts = {
        started: 'بدأ الربط ولم ينتهِ',
        callback_received: 'وصل رد ميتا ولم يكتمل',
        connected: 'اكتمل التفويض',
        pending_meta: 'اكتمل لدى ميتا وبانتظار التفويض',
        failed: 'فشلت آخر محاولة',
        cancelled: 'ألغى نافذة ميتا',
        denied: 'رفض صلاحيات ميتا',
        disconnected: 'فصل الاتصال',
        expired: 'انتهت صلاحية رابط الربط',
        completed: 'اكتمل ربط الشريك',
        pending: 'محاولة غير مكتملة',
      };
      return texts[status] || 'حاول التسجيل ولم يكمل';
    };

    const metaSourceText = (source) => {
      const texts = { direct: 'ربط مباشر', partner: 'عبر شريك', both: 'مباشر + شريك' };
      return texts[source] || source || '-';
    };

    const connectionStatusText = (status) => {
      const normalized = String(status || '').toLowerCase();
      const texts = { connected: 'متصل', pending: 'معلق', disconnected: 'مفصول', failed: 'فشل' };
      return texts[normalized] || status || 'غير معروف';
    };

    const intervalText = (interval) => {
      const texts = { one_time: 'دفعة واحدة', monthly: 'شهري', yearly: 'سنوي' };
      return texts[interval] || interval || '-';
    };

    const daysRemainingText = (endsAt) => {
      if (!endsAt) return 'غير محدد';
      const end = new Date(endsAt);
      if (Number.isNaN(end.getTime())) return 'غير محدد';
      const days = Math.ceil((end.getTime() - Date.now()) / 86400000);
      if (days < 0) return 'انتهى';
      if (days === 0) return 'ينتهي اليوم';
      return `${formatNumber(days)} يوم`;
    };

    const formatNumber = (value) => {
      const number = Number(value || 0);
      return new Intl.NumberFormat('ar-EG-u-nu-latn').format(Number.isFinite(number) ? number : 0);
    };

    const formatCurrency = (amount) => {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
      }).format(Number(amount || 0));
    };

    const formatDate = (date) => {
      if (!date) return '-';
      const parsed = new Date(date);
      if (Number.isNaN(parsed.getTime())) return '-';
      return parsed.toLocaleDateString('ar-EG-u-nu-latn', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    };

    const formatDateTime = (date) => {
      if (!date) return '-';
      const parsed = new Date(date);
      if (Number.isNaN(parsed.getTime())) return '-';
      return parsed.toLocaleString('ar-EG-u-nu-latn', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    };

    const formatTimeAgo = (date) => {
      if (!date) return '-';
      const past = new Date(date);
      if (Number.isNaN(past.getTime())) return '-';
      const diffInSeconds = Math.floor((Date.now() - past.getTime()) / 1000);
      if (diffInSeconds < 0) return formatDateTime(date);
      if (diffInSeconds < 60) return 'منذ لحظات';
      if (diffInSeconds < 3600) return `منذ ${Math.floor(diffInSeconds / 60)} دقيقة`;
      if (diffInSeconds < 86400) return `منذ ${Math.floor(diffInSeconds / 3600)} ساعة`;
      if (diffInSeconds < 604800) return `منذ ${Math.floor(diffInSeconds / 86400)} يوم`;
      return formatDate(date);
    };

    onMounted(loadUser);

    return {
      loading,
      loadError,
      user,
      stats,
      meta,
      userInitial,
      activeSubscription,
      subscriptionUsagePercent,
      showBalanceModal,
      balanceForm,
      savingBalance,
      showPlanModal,
      plans,
      planForm,
      savingPlan,
      showEditModal,
      editForm,
      savingUser,
      editError,
      loadUser,
      editUser,
      saveUser,
      changeSubscription,
      savePlan,
      adjustBalance,
      saveBalance,
      loginAsUser,
      suspendUser,
      banUser,
      reactivateUser,
      deleteUser,
      getStatusClass,
      getStatusText,
      subscriptionStatusClass,
      subscriptionStatusText,
      transactionTypeText,
      transactionStatusClass,
      transactionStatusText,
      transactionDescription,
      sessionStatusClass,
      sessionStatusText,
      metaStateText,
      metaBadgeClass,
      metaIconClass,
      metaCardClass,
      metaHeadline,
      metaDescription,
      metaAttemptText,
      metaSourceText,
      connectionStatusText,
      intervalText,
      daysRemainingText,
      formatNumber,
      formatCurrency,
      formatDate,
      formatDateTime,
      formatTimeAgo,
    };
  },
};
</script>
