<template>
  <AdminLayout>
    <div class="max-w-[1500px] mx-auto space-y-5" dir="rtl">
      <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-3 border-b border-slate-200/60">
        <div>
          <h1 class="text-2xl font-black text-slate-900 tracking-tight">إدارة المستخدمين</h1>
          <p class="text-xs sm:text-sm text-slate-500 mt-1">متابعة الحسابات والاشتراكات وربط WhatsApp الرسمي من Meta من مكان واحد</p>
        </div>
        <div class="flex items-center gap-2">
          <button
            @click="loadUsers(pagination.current_page)"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-sm text-xs font-bold text-slate-700 transition-colors cursor-pointer"
          >
            <svg class="w-4 h-4" :class="{ 'animate-spin': loading }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            تحديث
          </button>
          <div class="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-xl shadow-sm text-xs font-bold text-slate-700">
            <span>إجمالي المستخدمين:</span>
            <span class="text-emerald-600 font-black">{{ pagination.total ?? 0 }}</span>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          @click="setMetaFilter('')"
          :class="metaSummaryCardClass('')"
          class="text-right rounded-2xl border p-4 transition-all cursor-pointer bg-white shadow-sm"
        >
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="text-[11px] font-bold text-slate-400">كل المستخدمين</p>
              <p class="text-2xl font-black text-slate-900 mt-1">{{ metaStats.total }}</p>
            </div>
            <span class="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4zm6-4a3 3 0 11-3-3" /></svg>
            </span>
          </div>
        </button>

        <button
          @click="setMetaFilter('registered')"
          :class="metaSummaryCardClass('registered')"
          class="text-right rounded-2xl border p-4 transition-all cursor-pointer bg-white shadow-sm"
        >
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="text-[11px] font-bold text-emerald-600">مسجل في ميتا الرسمي</p>
              <p class="text-2xl font-black text-emerald-700 mt-1">{{ metaStats.registered }}</p>
            </div>
            <span class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M5 13l4 4L19 7" /></svg>
            </span>
          </div>
        </button>

        <button
          @click="setMetaFilter('attempted')"
          :class="metaSummaryCardClass('attempted')"
          class="text-right rounded-2xl border p-4 transition-all cursor-pointer bg-white shadow-sm"
        >
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="text-[11px] font-bold text-amber-600">حاول ولم يكمل</p>
              <p class="text-2xl font-black text-amber-700 mt-1">{{ metaStats.attempted }}</p>
            </div>
            <span class="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            </span>
          </div>
        </button>

        <button
          @click="setMetaFilter('not_attempted')"
          :class="metaSummaryCardClass('not_attempted')"
          class="text-right rounded-2xl border p-4 transition-all cursor-pointer bg-white shadow-sm"
        >
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="text-[11px] font-bold text-slate-500">لم يحاول</p>
              <p class="text-2xl font-black text-slate-700 mt-1">{{ metaStats.not_attempted }}</p>
            </div>
            <span class="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 5.636l-12.728 12.728m0-12.728l12.728 12.728" /></svg>
            </span>
          </div>
        </button>
      </div>

      <div class="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3">
          <div class="xl:col-span-3">
            <label class="block text-[11px] font-bold text-slate-500 mb-1.5">البحث السريع</label>
            <input
              v-model="search"
              @input="debounceSearch"
              type="text"
              placeholder="الاسم، البريد، الهاتف، الدولة..."
              class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
            />
          </div>

          <div class="xl:col-span-2">
            <label class="block text-[11px] font-bold text-slate-500 mb-1.5">ميتا الرسمي</label>
            <select
              v-model="filters.meta_status"
              @change="loadUsers(1)"
              class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
            >
              <option value="">كل الحالات</option>
              <option value="registered">مسجل في ميتا</option>
              <option value="attempted">حاول ولم يكمل</option>
              <option value="not_attempted">لم يحاول</option>
            </select>
          </div>

          <div class="xl:col-span-1">
            <label class="block text-[11px] font-bold text-slate-500 mb-1.5">نوع الحساب</label>
            <select
              v-model="filters.is_admin"
              @change="loadUsers(1)"
              class="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
            >
              <option value="">الكل</option>
              <option value="1">مدير</option>
              <option value="0">عادي</option>
            </select>
          </div>

          <div class="xl:col-span-1">
            <label class="block text-[11px] font-bold text-slate-500 mb-1.5">الحالة</label>
            <select
              v-model="filters.status"
              @change="loadUsers(1)"
              class="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
            >
              <option value="">الكل</option>
              <option value="active">نشط</option>
              <option value="suspended">موقوف</option>
              <option value="banned">محظور</option>
            </select>
          </div>

          <div class="xl:col-span-2">
            <label class="block text-[11px] font-bold text-slate-500 mb-1.5">الاشتراك</label>
            <select
              v-model="filters.has_subscription"
              @change="loadUsers(1)"
              class="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
            >
              <option value="">الكل</option>
              <option value="1">لديه اشتراك مفعل</option>
              <option value="0">بدون اشتراك</option>
            </select>
          </div>

          <div class="xl:col-span-2">
            <label class="block text-[11px] font-bold text-slate-500 mb-1.5">ترتيب حسب</label>
            <div class="flex gap-2">
              <select
                v-model="filters.sort_by"
                @change="loadUsers(1)"
                class="flex-1 px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
              >
                <option value="created_at">تاريخ التسجيل</option>
                <option value="name">الاسم</option>
                <option value="email">البريد الإلكتروني</option>
                <option value="last_activity_at">آخر نشاط</option>
                <option value="messages_balance">رصيد الرسائل</option>
              </select>
              <button
                @click="toggleSortOrder"
                class="px-3 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-xs font-black text-slate-600 transition-colors cursor-pointer"
                :title="filters.sort_order === 'desc' ? 'تنازلي' : 'تصاعدي'"
              >
                {{ filters.sort_order === 'desc' ? '↓' : '↑' }}
              </button>
            </div>
          </div>

          <div class="xl:col-span-1 flex items-end">
            <button
              @click="resetFilters"
              class="w-full px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer border border-slate-200/60"
            >
              إعادة
            </button>
          </div>
        </div>
      </div>

      <div v-if="loading" class="text-center py-16 bg-white rounded-2xl border border-slate-200/80 shadow-sm">
        <div class="animate-spin rounded-full h-10 w-10 border-2 border-emerald-500/20 border-t-emerald-600 mx-auto mb-3"></div>
        <p class="text-sm font-bold text-slate-500">جاري تحميل بيانات المستخدمين...</p>
      </div>

      <div v-else class="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[1180px] text-right">
            <thead>
              <tr class="text-slate-400 text-[11px] font-bold border-b border-slate-100 bg-slate-50/70">
                <th class="px-4 py-3.5">المستخدم</th>
                <th class="px-4 py-3.5">التواصل</th>
                <th class="px-4 py-3.5">الاشتراك والرصيد</th>
                <th class="px-4 py-3.5">WhatsApp/API</th>
                <th class="px-4 py-3.5">ميتا الرسمي</th>
                <th class="px-4 py-3.5">النشاط</th>
                <th class="px-4 py-3.5 text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody class="text-xs divide-y divide-slate-100">
              <tr
                v-for="user in users"
                :key="user.id"
                class="hover:bg-emerald-50/30 transition-colors cursor-pointer align-top"
                @click="viewUser(user.id)"
              >
                <td class="px-4 py-4 min-w-[220px]">
                  <div class="flex items-center gap-3">
                    <div class="w-10 h-10 shrink-0 bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-2xl flex items-center justify-center font-black text-sm shadow-sm">
                      {{ user.name?.charAt(0).toUpperCase() || 'U' }}
                    </div>
                    <div class="min-w-0">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <p class="font-black text-slate-900 truncate max-w-[170px]">{{ user.name }}</p>
                        <span class="text-[10px] text-slate-300 font-mono">#{{ user.id }}</span>
                      </div>
                      <p class="text-[11px] text-slate-400 font-mono truncate max-w-[210px]" dir="ltr">{{ user.email }}</p>
                      <div class="flex items-center gap-1.5 mt-1.5">
                        <span
                          class="px-2 py-0.5 rounded-md text-[10px] font-bold border"
                          :class="getStatusClass(user.status)"
                        >
                          {{ getStatusText(user.status) }}
                        </span>
                        <span
                          v-if="user.is_admin"
                          class="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-purple-50 text-purple-700 border border-purple-200/60"
                        >
                          ADMIN
                        </span>
                      </div>
                    </div>
                  </div>
                </td>

                <td class="px-4 py-4 min-w-[170px]">
                  <div class="font-mono text-slate-700 text-xs" dir="ltr">{{ user.phone_number || '-' }}</div>
                  <div class="flex items-center gap-1.5 mt-1.5">
                    <span
                      v-if="user.phone_verified"
                      class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60"
                      title="تم التحقق من رقم الهاتف"
                    >
                      متحقق
                    </span>
                    <span
                      v-else
                      class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-50 text-red-700 border border-red-200/60 cursor-help"
                      :title="user.phone_verification_error || 'لم يتم التحقق من رقم الهاتف'"
                    >
                      غير متحقق
                    </span>
                  </div>
                  <div class="text-[11px] text-slate-400 mt-1.5">
                    {{ user.city || user.country ? `${user.city ? user.city + '، ' : ''}${user.country || ''}` : 'بدون موقع' }}
                  </div>
                </td>

                <td class="px-4 py-4 min-w-[165px]">
                  <span v-if="user.active_subscription" class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                    {{ user.active_subscription.plan?.name || 'نشط' }}
                  </span>
                  <span v-else class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-200/60">
                    بدون باقة
                  </span>
                  <div class="font-bold text-slate-800 mt-2">
                    <span class="text-emerald-600 font-black">{{ user.messages_balance || 0 }}</span>
                    <span class="text-[10px] text-slate-400 mr-1">رسالة متبقية</span>
                  </div>
                  <div class="text-[10px] text-slate-400 mt-0.5">{{ user.messages_count || 0 }} تم إرسالها</div>
                </td>

                <td class="px-4 py-4 min-w-[130px]">
                  <div class="font-black text-slate-800">{{ user.whatsapp_sessions_count || 0 }} جلسة</div>
                  <div class="text-[11px] text-slate-400 mt-1">{{ user.api_keys_count || 0 }} مفتاح API</div>
                </td>

                <td class="px-4 py-4 min-w-[245px]" :title="metaTooltip(user)">
                  <div class="flex items-start gap-2.5">
                    <span class="w-8 h-8 shrink-0 rounded-xl flex items-center justify-center border" :class="metaIconClass(user.meta_official?.state)">
                      <svg v-if="user.meta_official?.state === 'registered'" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" /></svg>
                      <svg v-else-if="user.meta_official?.state === 'attempted'" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      <svg v-else class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 5.636l-12.728 12.728" /></svg>
                    </span>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="px-2.5 py-1 rounded-lg text-[10px] font-black border" :class="metaBadgeClass(user.meta_official?.state)">
                          {{ metaStateText(user.meta_official?.state) }}
                        </span>
                        <span v-if="user.meta_official?.incomplete" class="px-2 py-0.5 rounded-md text-[9px] font-bold bg-sky-50 text-sky-700 border border-sky-200/60">
                          بدون رقم مكتمل
                        </span>
                      </div>

                      <template v-if="user.meta_official?.state === 'registered'">
                        <div class="font-mono font-bold text-slate-800 mt-1.5 text-[11px]" dir="ltr">
                          {{ user.meta_official.phone_numbers?.[0]?.phone_number || 'رقم مسجل' }}
                        </div>
                        <div class="text-[10px] text-slate-400 mt-0.5">
                          {{ user.meta_official.phone_count || 0 }} رقم · {{ user.meta_official.waba_count || 0 }} WABA
                          <span v-if="user.meta_official.business_name"> · {{ user.meta_official.business_name }}</span>
                        </div>
                        <div v-if="!user.meta_official.is_connected" class="text-[10px] text-amber-600 font-bold mt-0.5">
                          الاتصال الحالي: {{ connectionStatusText(user.meta_official.connection_status) }}
                        </div>
                      </template>

                      <template v-else-if="user.meta_official?.state === 'attempted'">
                        <div class="text-[11px] font-bold text-amber-700 mt-1.5">
                          {{ metaAttemptText(user.meta_official.last_attempt_status) }}
                        </div>
                        <div class="text-[10px] text-slate-400 mt-0.5">
                          <span v-if="user.meta_official.last_attempt_at">{{ formatTimeAgo(user.meta_official.last_attempt_at) }}</span>
                          <span v-if="user.meta_official.attempt_count"> · {{ user.meta_official.attempt_count }} محاولة</span>
                          <span v-if="user.meta_official.source"> · {{ metaSourceText(user.meta_official.source) }}</span>
                        </div>
                        <div v-if="user.meta_official.last_error" class="text-[10px] text-red-500 truncate max-w-[210px] mt-0.5">
                          {{ user.meta_official.last_error }}
                        </div>
                      </template>

                      <template v-else>
                        <div class="text-[11px] text-slate-400 font-bold mt-1.5">لا توجد محاولة مسجلة</div>
                        <div class="text-[10px] text-slate-300 mt-0.5">سيظهر هنا أي ضغط على ربط Meta أو إكمال/إلغاء التسجيل</div>
                      </template>
                    </div>
                  </div>
                </td>

                <td class="px-4 py-4 min-w-[135px] text-slate-500">
                  <div class="font-bold text-slate-700">{{ formatTimeAgo(user.last_activity_at || user.created_at) }}</div>
                  <div class="text-[10px] text-slate-400 mt-1">سجل {{ formatDate(user.created_at) }}</div>
                </td>

                <td class="px-4 py-4 text-center min-w-[230px]" @click.stop>
                  <div class="flex items-center justify-center gap-1.5 flex-wrap">
                    <button
                      @click="viewUser(user.id)"
                      class="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-[11px] font-bold border border-emerald-200/60 transition-colors cursor-pointer"
                    >
                      عرض
                    </button>
                    <button
                      @click="editUser(user)"
                      class="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-[11px] font-bold border border-blue-200/60 transition-colors cursor-pointer"
                    >
                      تعديل
                    </button>
                    <button
                      v-if="user.status === 'active'"
                      @click="suspendUser(user.id)"
                      class="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-lg text-[11px] font-bold border border-amber-200/60 transition-colors cursor-pointer"
                    >
                      إيقاف
                    </button>
                    <button
                      v-else
                      @click="reactivateUser(user.id)"
                      class="px-2.5 py-1.5 bg-green-50 hover:bg-green-100 text-green-700 rounded-lg text-[11px] font-bold border border-green-200/60 transition-colors cursor-pointer"
                    >
                      تفعيل
                    </button>
                    <button
                      @click="deleteUser(user.id)"
                      class="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg text-[11px] font-bold border border-red-200/60 transition-colors cursor-pointer"
                    >
                      حذف
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="users.length === 0" class="text-center py-14 text-slate-400">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-slate-100 text-slate-300 flex items-center justify-center mb-3">
            <svg class="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4z" /></svg>
          </div>
          <p class="text-base font-black text-slate-700">لا يوجد مستخدمون مطابقون</p>
          <p class="text-xs text-slate-400 mt-1">جرب تغيير الفلاتر أو عبارة البحث</p>
        </div>

        <div class="px-5 py-4 border-t border-slate-100 flex flex-col xl:flex-row items-center justify-between gap-4 text-xs">
          <div class="flex items-center gap-3 flex-wrap">
            <div class="text-slate-500 font-medium">
              عرض {{ pagination.from || 0 }} إلى {{ pagination.to || 0 }} من أصل {{ pagination.total || 0 }} مستخدم
            </div>
            <select
              v-model="filters.per_page"
              @change="loadUsers(1)"
              class="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-600 focus:outline-none focus:border-emerald-500"
            >
              <option :value="15">15 / صفحة</option>
              <option :value="25">25 / صفحة</option>
              <option :value="50">50 / صفحة</option>
            </select>
          </div>

          <div v-if="pagination.last_page > 1" class="flex items-center gap-2 flex-wrap justify-center">
            <button
              @click="goToPage(1)"
              :disabled="pagination.current_page === 1"
              class="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg font-bold disabled:opacity-50 transition-colors cursor-pointer"
            >
              الأولى
            </button>
            <button
              @click="prevPage"
              :disabled="pagination.current_page === 1"
              class="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg font-bold disabled:opacity-50 transition-colors cursor-pointer"
            >
              السابق
            </button>

            <div class="flex items-center gap-1">
              <button
                v-for="page in visiblePages"
                :key="page"
                @click="goToPage(page)"
                :class="page === pagination.current_page ? 'bg-emerald-600 text-white font-black border-emerald-600' : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200 font-bold'"
                class="px-3 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer"
              >
                {{ page }}
              </button>
            </div>

            <button
              @click="nextPage"
              :disabled="pagination.current_page === pagination.last_page"
              class="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg font-bold disabled:opacity-50 transition-colors cursor-pointer"
            >
              التالي
            </button>
            <button
              @click="goToPage(pagination.last_page)"
              :disabled="pagination.current_page === pagination.last_page"
              class="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg font-bold disabled:opacity-50 transition-colors cursor-pointer"
            >
              الأخيرة
            </button>
          </div>
        </div>
      </div>

      <div v-if="showEditModal" class="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4" @click.self="showEditModal = false">
        <div class="bg-white border border-slate-100 rounded-2xl p-6 w-full max-w-md shadow-2xl" dir="rtl">
          <h3 class="text-lg font-black text-slate-900 mb-4">تعديل بيانات المستخدم</h3>
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1.5">الاسم</label>
              <input
                v-model="editForm.name"
                type="text"
                class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
              />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1.5">البريد الإلكتروني</label>
              <input
                v-model="editForm.email"
                type="email"
                class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
              />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1.5">رقم الهاتف</label>
              <input
                v-model="editForm.phone_number"
                type="text"
                class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
              />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1.5">الدولة</label>
                <input
                  v-model="editForm.country"
                  type="text"
                  class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
                />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1.5">المدينة</label>
                <input
                  v-model="editForm.city"
                  type="text"
                  class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all"
                />
              </div>
            </div>
            <div class="flex items-center gap-2 pt-2">
              <input
                v-model="editForm.is_admin"
                type="checkbox"
                id="is_admin_edit"
                class="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
              />
              <label for="is_admin_edit" class="text-xs font-bold text-slate-700">منح صلاحيات مدير النظام (Admin)</label>
            </div>
          </div>
          <div class="flex justify-end gap-2.5 mt-6 pt-4 border-t border-slate-100">
            <button
              @click="showEditModal = false"
              class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
            >
              إلغاء
            </button>
            <button
              @click="saveUser"
              class="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
            >
              حفظ التعديلات
            </button>
          </div>
        </div>
      </div>
    </div>
  </AdminLayout>
</template>

<script>
import { ref, onMounted, computed } from 'vue';
import { useRouter } from 'vue-router';
import admin from '@/services/admin';
import AdminLayout from '@/layouts/AdminLayout.vue';

export default {
  name: 'AdminUsers',
  components: { AdminLayout },
  setup() {
    const router = useRouter();
    const loading = ref(true);
    const users = ref([]);
    const search = ref('');
    const filters = ref({
      is_admin: '',
      status: '',
      has_subscription: '',
      meta_status: '',
      sort_by: 'created_at',
      sort_order: 'desc',
      per_page: 15,
    });
    const pagination = ref({
      current_page: 1,
      last_page: 1,
      per_page: 15,
      total: 0,
      from: 0,
      to: 0,
    });
    const metaStats = ref({
      total: 0,
      registered: 0,
      attempted: 0,
      not_attempted: 0,
    });
    const showEditModal = ref(false);
    const editForm = ref({
      id: null,
      name: '',
      email: '',
      phone_number: '',
      country: '',
      city: '',
      is_admin: false,
    });

    let debounceTimer = null;

    const visiblePages = computed(() => {
      const current = pagination.value.current_page;
      const last = pagination.value.last_page;
      const delta = 2;
      const pages = [];

      for (let i = Math.max(1, current - delta); i <= Math.min(last, current + delta); i++) {
        pages.push(i);
      }

      return pages;
    });

    const loadUsers = async (page = 1) => {
      try {
        loading.value = true;
        const params = {
          page,
          search: search.value,
          ...filters.value,
        };

        const response = await admin.getUsers(params);
        if (response.success) {
          users.value = response.data.data;
          pagination.value = {
            current_page: response.data.current_page,
            last_page: response.data.last_page,
            per_page: response.data.per_page,
            total: response.data.total,
            from: response.data.from,
            to: response.data.to,
          };
          if (response.meta_stats) {
            metaStats.value = response.meta_stats;
          }
        }
      } catch (error) {
        console.error('Error loading users:', error);
      } finally {
        loading.value = false;
      }
    };

    const debounceSearch = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        loadUsers(1);
      }, 400);
    };

    const resetFilters = () => {
      search.value = '';
      filters.value = {
        is_admin: '',
        status: '',
        has_subscription: '',
        meta_status: '',
        sort_by: 'created_at',
        sort_order: 'desc',
        per_page: 15,
      };
      loadUsers(1);
    };

    const setMetaFilter = (status) => {
      filters.value.meta_status = status;
      loadUsers(1);
    };

    const metaSummaryCardClass = (status) => {
      const active = filters.value.meta_status === status;
      if (active) {
        return 'border-emerald-400 ring-2 ring-emerald-100';
      }
      return 'border-slate-200/80 hover:border-emerald-200 hover:shadow-sm';
    };

    const toggleSortOrder = () => {
      filters.value.sort_order = filters.value.sort_order === 'desc' ? 'asc' : 'desc';
      loadUsers(1);
    };

    const goToPage = (page) => {
      if (page >= 1 && page <= pagination.value.last_page) {
        loadUsers(page);
      }
    };

    const nextPage = () => {
      if (pagination.value.current_page < pagination.value.last_page) {
        loadUsers(pagination.value.current_page + 1);
      }
    };

    const prevPage = () => {
      if (pagination.value.current_page > 1) {
        loadUsers(pagination.value.current_page - 1);
      }
    };

    const viewUser = (userId) => {
      router.push(`/admin/users/${userId}`);
    };

    const editUser = (user) => {
      editForm.value = {
        id: user.id,
        name: user.name,
        email: user.email,
        phone_number: user.phone_number || '',
        country: user.country || '',
        city: user.city || '',
        is_admin: !!user.is_admin,
      };
      showEditModal.value = true;
    };

    const saveUser = async () => {
      try {
        const response = await admin.updateUser(editForm.value.id, editForm.value);
        if (response.success) {
          showEditModal.value = false;
          loadUsers(pagination.value.current_page);
        }
      } catch (error) {
        console.error('Error updating user:', error);
        alert('حدث خطأ أثناء حفظ التعديلات');
      }
    };

    const suspendUser = async (userId) => {
      if (!confirm('هل أنت متأكد من إيقاف هذا المستخدم؟')) return;
      try {
        const response = await admin.suspendUser(userId);
        if (response.success) loadUsers(pagination.value.current_page);
      } catch (error) {
        console.error('Error suspending user:', error);
      }
    };

    const reactivateUser = async (userId) => {
      try {
        const response = await admin.reactivateUser(userId);
        if (response.success) loadUsers(pagination.value.current_page);
      } catch (error) {
        console.error('Error reactivating user:', error);
      }
    };

    const deleteUser = async (userId) => {
      if (!confirm('تحذير: سيتم حذف المستخدم وكافة بياناته نهائياً. هل أنت متأكد؟')) return;
      try {
        const response = await admin.deleteUser(userId);
        if (response.success) loadUsers(pagination.value.current_page);
      } catch (error) {
        console.error('Error deleting user:', error);
      }
    };

    const getStatusClass = (status) => {
      const classes = {
        active: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
        suspended: 'bg-amber-50 text-amber-700 border-amber-200/70',
        banned: 'bg-red-50 text-red-700 border-red-200/70',
      };
      return classes[status] || 'bg-slate-50 text-slate-600 border-slate-200/70';
    };

    const getStatusText = (status) => {
      const texts = {
        active: 'نشط',
        suspended: 'موقوف',
        banned: 'محظور',
      };
      return texts[status] || status;
    };

    const metaStateText = (state) => {
      const texts = {
        registered: 'مسجل في ميتا',
        attempted: 'حاول ولم يكمل',
        not_attempted: 'لم يحاول',
      };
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
      const texts = {
        direct: 'ربط مباشر',
        partner: 'عبر شريك',
        both: 'مباشر + شريك',
      };
      return texts[source] || source;
    };

    const connectionStatusText = (status) => {
      const texts = {
        connected: 'متصل',
        pending: 'معلق',
        disconnected: 'مفصول',
        failed: 'فشل',
      };
      return texts[status] || 'غير معروف';
    };

    const metaTooltip = (user) => {
      const meta = user.meta_official;
      if (!meta) return '';
      const lines = [`حالة ميتا: ${metaStateText(meta.state)}`];
      if (meta.business_name) lines.push(`النشاط: ${meta.business_name}`);
      if (meta.phone_count) lines.push(`الأرقام: ${meta.phone_count}`);
      if (meta.waba_count) lines.push(`حسابات WABA: ${meta.waba_count}`);
      if (meta.last_attempt_at) lines.push(`آخر محاولة: ${formatDateTime(meta.last_attempt_at)}`);
      if (meta.last_error) lines.push(`آخر خطأ: ${meta.last_error}`);
      return lines.join('\n');
    };

    const formatDate = (date) => {
      if (!date) return '-';
      return new Date(date).toLocaleDateString('ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    };

    const formatDateTime = (date) => {
      if (!date) return '-';
      return new Date(date).toLocaleString('ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    };

    const formatTimeAgo = (date) => {
      if (!date) return '-';
      const now = new Date();
      const past = new Date(date);
      const diffInSeconds = Math.floor((now - past) / 1000);

      if (diffInSeconds < 60) return 'منذ لحظات';
      if (diffInSeconds < 3600) return `منذ ${Math.floor(diffInSeconds / 60)} دقيقة`;
      if (diffInSeconds < 86400) return `منذ ${Math.floor(diffInSeconds / 3600)} ساعة`;
      if (diffInSeconds < 604800) return `منذ ${Math.floor(diffInSeconds / 86400)} يوم`;
      return formatDate(date);
    };

    onMounted(() => {
      loadUsers();
    });

    return {
      loading,
      users,
      search,
      filters,
      pagination,
      metaStats,
      showEditModal,
      editForm,
      visiblePages,
      loadUsers,
      debounceSearch,
      resetFilters,
      setMetaFilter,
      metaSummaryCardClass,
      toggleSortOrder,
      goToPage,
      nextPage,
      prevPage,
      viewUser,
      editUser,
      saveUser,
      suspendUser,
      reactivateUser,
      deleteUser,
      getStatusClass,
      getStatusText,
      metaStateText,
      metaBadgeClass,
      metaIconClass,
      metaAttemptText,
      metaSourceText,
      connectionStatusText,
      metaTooltip,
      formatDate,
      formatDateTime,
      formatTimeAgo,
    };
  },
};
</script>
