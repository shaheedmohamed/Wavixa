<template>
  <div class="space-y-5">
    <!-- Page head -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
      <div>
        <h3 class="text-xl font-bold text-gray-900 flex items-center gap-2">
          🤖 البياع — بوت المبيعات
          <span
            class="text-[11px] font-bold px-2.5 py-1 rounded-full"
            :class="settings?.is_enabled ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-gray-100 text-gray-500 border border-gray-200'"
          >{{ settings?.is_enabled ? 'شغال' : 'متوقف' }}</span>
          <span
            v-if="settings?.phone"
            class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200"
            dir="ltr"
          >📱 {{ settings.phone.display_name || settings.phone.phone_number }}</span>
        </h3>
        <p class="text-gray-500 text-xs mt-1">إعدادات البوت، المحادثات، الأوردرات، الكتالوج والمعرفة — كل مكونات النظام</p>
      </div>
      <button
        @click="toggleEnabled"
        :disabled="!hasPlatformAccess || savingSettings"
        class="px-4 py-2 rounded-xl text-xs font-bold transition-all self-start"
        :class="settings?.is_enabled
          ? 'bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100'
          : 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm'"
      >{{ settings?.is_enabled ? '⏸ إيقاف البوت' : '▶ تشغيل البوت' }}</button>
    </div>

    <!-- Tabs -->
    <div class="flex gap-1 overflow-x-auto bg-gray-50 rounded-xl p-1 border border-gray-100">
      <button
        v-for="tab in tabs" :key="tab.id"
        @click="selectTab(tab.id)"
        class="px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all"
        :class="activeTab === tab.id ? 'bg-white text-indigo-700 shadow-sm border border-gray-100' : 'text-gray-500 hover:text-gray-800'"
      >{{ tab.label }}</button>
    </div>

    <div v-if="toast" class="px-4 py-2.5 rounded-xl text-xs font-bold" :class="toast.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-600 border border-rose-200'">{{ toast.text }}</div>

    <!-- ============ TAB: Overview + Settings ============ -->
    <div v-if="activeTab === 'overview'" class="space-y-5">
      <!-- Stat cards -->
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div v-for="card in statCards" :key="card.label" class="bg-gray-50 rounded-xl border border-gray-100 p-4">
          <div class="text-2xl font-black text-gray-900">{{ card.value }}</div>
          <div class="text-[11px] font-bold text-gray-500 mt-1">{{ card.label }}</div>
        </div>
      </div>

      <!-- Settings form -->
      <div v-if="settings" class="bg-gray-50 rounded-xl border border-gray-100 p-5 space-y-4">
        <h4 class="text-sm font-bold text-gray-800">⚙️ الإعدادات</h4>
        <div class="grid md:grid-cols-2 gap-4">
          <label class="block md:col-span-2">
            <span class="text-[11px] font-bold text-gray-500 block mb-1">رقم الواتساب اللي البوت يشتغل عليه (من المسجّلين في ميتا)</span>
            <select v-model="settingsForm.phone_number_id" class="w-full rounded-lg border-gray-200 text-sm">
              <option :value="null">— غير محدد (البوت مش هيرد على أي رقم) —</option>
              <option v-for="p in phoneNumbers" :key="p.id" :value="p.id">
                {{ p.display_name ? p.display_name + ' — ' : '' }}{{ p.phone_number }}{{ p.is_active ? '' : ' (غير مفعّل)' }}
              </option>
            </select>
          </label>
          <label class="block">
            <span class="text-[11px] font-bold text-gray-500 block mb-1">موديل الذكاء الاصطناعي</span>
            <select v-model="settingsForm.ai_model" class="w-full rounded-lg border-gray-200 text-sm" dir="ltr">
              <option v-for="m in modelChoices" :key="m" :value="m">{{ m }}</option>
            </select>
          </label>
          <label class="block">
            <span class="text-[11px] font-bold text-gray-500 block mb-1">دقائق الإيقاف لما العميل يقول «يوقف»</span>
            <input v-model.number="settingsForm.human_pause_minutes" type="number" min="1" max="1440" class="w-full rounded-lg border-gray-200 text-sm">
          </label>
          <label class="block">
            <span class="text-[11px] font-bold text-gray-500 block mb-1">عدد رسائل السياق</span>
            <input v-model.number="settingsForm.context_limit" type="number" min="4" max="100" class="w-full rounded-lg border-gray-200 text-sm">
          </label>
          <label class="flex items-center gap-2 pt-5">
            <input v-model="settingsForm.upsell_enabled" type="checkbox" class="rounded border-gray-300 text-indigo-600">
            <span class="text-xs font-bold text-gray-600">رسالة الـupsell بعد تأكيد الأوردر</span>
          </label>
        </div>
        <label class="block">
          <span class="text-[11px] font-bold text-gray-500 block mb-1">أرقام مستثناة من الحماية (guard_exempt_phones — رقم في كل سطر)</span>
          <textarea v-model="guardPhonesText" rows="2" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr" placeholder="201035649873"></textarea>
        </label>
        <label class="block">
          <span class="text-[11px] font-bold text-gray-500 block mb-1">الحقول المطلوبة للأوردر (comma-separated)</span>
          <input v-model="requiredFieldsText" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr" placeholder="name,phone,address">
        </label>
        <label class="block">
          <span class="text-[11px] font-bold text-gray-500 block mb-1">شخصية البوت (persona)</span>
          <textarea v-model="settingsForm.persona" rows="3" class="w-full rounded-lg border-gray-200 text-sm"></textarea>
        </label>

        <details class="bg-white rounded-lg border border-gray-100 p-3">
          <summary class="text-xs font-bold text-gray-600 cursor-pointer">🔌 إعدادات المتجر (suqlive)</summary>
          <div class="grid md:grid-cols-2 gap-3 mt-3">
            <label class="block md:col-span-2">
              <span class="text-[11px] font-bold text-gray-500 block mb-1">Store base URL</span>
              <input v-model="settingsForm.store_base_url" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr">
            </label>
            <label class="block">
              <span class="text-[11px] font-bold text-gray-500 block mb-1">Products path</span>
              <input v-model="settingsForm.store_products_path" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr">
            </label>
            <label class="block">
              <span class="text-[11px] font-bold text-gray-500 block mb-1">Order path</span>
              <input v-model="settingsForm.store_order_path" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr">
            </label>
            <label class="block">
              <span class="text-[11px] font-bold text-gray-500 block mb-1">Quote path</span>
              <input v-model="settingsForm.store_quote_path" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr">
            </label>
            <label class="block">
              <span class="text-[11px] font-bold text-gray-500 block mb-1">API key</span>
              <input v-model="settingsForm.store_api_key" type="password" class="w-full rounded-lg border-gray-200 text-sm font-mono" dir="ltr">
            </label>
          </div>
        </details>

        <button @click="saveSettings" :disabled="!hasPlatformAccess || savingSettings" class="px-5 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 disabled:opacity-50">
          {{ savingSettings ? '...' : 'حفظ الإعدادات' }}
        </button>
      </div>
    </div>

    <!-- ============ TAB: Conversations ============ -->
    <div v-else-if="activeTab === 'conversations'" class="overflow-x-auto">
      <table class="w-full text-xs">
        <thead>
          <tr class="text-gray-400 border-b border-gray-100">
            <th class="text-right py-2 font-bold">العميل</th>
            <th class="text-right py-2 font-bold">الحالة</th>
            <th class="text-right py-2 font-bold">البوت</th>
            <th class="text-right py-2 font-bold">أوردرات</th>
            <th class="text-right py-2 font-bold">آخر رسالة</th>
            <th class="py-2"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in conversations" :key="c.id" class="border-b border-gray-50 hover:bg-gray-50/60">
            <td class="py-2.5">
              <div class="font-bold text-gray-800">{{ c.contact_name || '—' }}</div>
              <div class="text-gray-400 font-mono text-[10px]" dir="ltr">{{ c.contact_phone || c.contact_jid }}</div>
            </td>
            <td><span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-600">{{ stateLabel(c.state) }}</span></td>
            <td>
              <span v-if="c.paused" class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600">⏸ متوقف{{ c.paused_by === 'owner' ? ' (بالنقط)' : '' }}</span>
              <span v-else class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-600">شغال</span>
            </td>
            <td class="font-bold">{{ c.orders_count }}</td>
            <td class="text-gray-400 text-[10px]">{{ fmtDate(c.last_message_at) }}</td>
            <td class="text-left whitespace-nowrap">
              <button @click="openConvMessages(c)" class="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-[10px] font-bold text-gray-600 ml-1">💬</button>
              <button v-if="hasPlatformAccess && !c.paused" @click="pauseConv(c)" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-[10px] font-bold text-rose-600">إيقاف</button>
              <button v-else-if="hasPlatformAccess" @click="resumeConv(c)" class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[10px] font-bold text-emerald-600">تشغيل</button>
            </td>
          </tr>
          <tr v-if="!conversations.length"><td colspan="6" class="py-8 text-center text-gray-400">مفيش محادثات لسه</td></tr>
        </tbody>
      </table>
    </div>

    <!-- ============ TAB: Orders ============ -->
    <div v-else-if="activeTab === 'orders'" class="overflow-x-auto">
      <table class="w-full text-xs">
        <thead>
          <tr class="text-gray-400 border-b border-gray-100">
            <th class="text-right py-2 font-bold">#</th>
            <th class="text-right py-2 font-bold">العميل</th>
            <th class="text-right py-2 font-bold">المنتجات</th>
            <th class="text-right py-2 font-bold">الإجمالي</th>
            <th class="text-right py-2 font-bold">الحالة</th>
            <th class="text-right py-2 font-bold">أوردر المتجر</th>
            <th class="text-right py-2 font-bold">التاريخ</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="o in orders" :key="o.id" class="border-b border-gray-50 hover:bg-gray-50/60">
            <td class="py-2.5 font-mono text-gray-400">{{ o.id }}</td>
            <td>
              <div class="font-bold text-gray-800">{{ o.customer_name || '—' }}</div>
              <div class="text-gray-400 font-mono text-[10px]" dir="ltr">{{ o.customer_phone }}</div>
            </td>
            <td class="max-w-[220px]">
              <div v-for="(it, i) in (o.items || [])" :key="i" class="truncate text-gray-600">• {{ it.name }} ×{{ it.qty }}</div>
            </td>
            <td class="font-bold whitespace-nowrap">{{ o.total }} {{ o.currency || 'جنيه' }}</td>
            <td><span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="orderStatusClass(o.status)">{{ orderStatusLabel(o.status) }}</span></td>
            <td class="font-mono text-[10px] text-gray-400">{{ o.store_order_id || '—' }}</td>
            <td class="text-gray-400 text-[10px]">{{ fmtDate(o.created_at) }}</td>
          </tr>
          <tr v-if="!orders.length"><td colspan="7" class="py-8 text-center text-gray-400">مفيش أوردرات لسه</td></tr>
        </tbody>
      </table>
    </div>

    <!-- ============ TAB: API order confirmations ============ -->
    <div v-else-if="activeTab === 'confirmations'" class="overflow-x-auto">
      <p class="text-[11px] text-gray-400 mb-3">بطاقات «تأكيد الطلب» المبعوتة من الـAPI الخارجي (سوق لايف) — بتتحدث لما العميل يدوس ✅ أو ❌</p>
      <table class="w-full text-xs">
        <thead>
          <tr class="text-gray-400 border-b border-gray-100">
            <th class="text-right py-2 font-bold">الطلب</th>
            <th class="text-right py-2 font-bold">العميل</th>
            <th class="text-right py-2 font-bold">الإجمالي</th>
            <th class="text-right py-2 font-bold">الحالة</th>
            <th class="text-right py-2 font-bold">رد العميل</th>
            <th class="text-right py-2 font-bold">callback</th>
            <th class="text-right py-2 font-bold">التاريخ</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in confirmations" :key="c.id" class="border-b border-gray-50 hover:bg-gray-50/60">
            <td class="py-2.5 font-bold text-gray-800">#{{ c.order_ref }}</td>
            <td class="font-mono text-[10px] text-gray-500" dir="ltr">{{ c.customer_phone }}</td>
            <td class="font-bold">{{ c.summary?.total ?? '—' }}</td>
            <td><span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="confStatusClass(c.status)">{{ confStatusLabel(c.status) }}</span></td>
            <td class="text-[10px] text-gray-500">{{ c.reply_text || '—' }}<br><span class="text-gray-300">{{ fmtDate(c.responded_at) }}</span></td>
            <td class="font-mono text-[10px]" :class="c.callback_status === '200' ? 'text-emerald-600' : 'text-gray-400'">{{ c.callback_status || '—' }}</td>
            <td class="text-gray-400 text-[10px]">{{ fmtDate(c.created_at) }}</td>
          </tr>
          <tr v-if="!confirmations.length"><td colspan="7" class="py-8 text-center text-gray-400">مفيش بطاقات لسه</td></tr>
        </tbody>
      </table>
    </div>

    <!-- ============ TAB: Catalog ============ -->
    <div v-else-if="activeTab === 'products'" class="space-y-3">
      <div class="flex items-center justify-between">
        <p class="text-[11px] text-gray-400">مرآة الكتالوج المحلية — بتتزامن تلقائيًا كل 15 دقيقة{{ stats.catalog_synced_at ? ` (آخر مزامنة ${fmtDate(stats.catalog_synced_at)})` : '' }}</p>
        <button @click="syncCatalog" :disabled="!hasPlatformAccess || syncing" class="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 disabled:opacity-50">
          {{ syncing ? 'بيزامن...' : '🔄 مزامنة دلوقتي' }}
        </button>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead>
            <tr class="text-gray-400 border-b border-gray-100">
              <th class="text-right py-2 font-bold">المنتج</th>
              <th class="text-right py-2 font-bold">السعر</th>
              <th class="text-right py-2 font-bold">المخزون</th>
              <th class="text-right py-2 font-bold">رسوم الشحن</th>
              <th class="text-right py-2 font-bold">عروض</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in products" :key="p.id" class="border-b border-gray-50 hover:bg-gray-50/60">
              <td class="py-2.5">
                <div class="flex items-center gap-2">
                  <img v-if="p.image" :src="p.image" class="w-9 h-9 rounded-lg object-cover bg-gray-100" loading="lazy">
                  <div>
                    <div class="font-bold text-gray-800">{{ p.name }}</div>
                    <div class="text-gray-400 text-[10px]">{{ p.category || '' }}</div>
                  </div>
                </div>
              </td>
              <td class="font-bold whitespace-nowrap">{{ p.price }} جنيه<span v-if="p.old_price" class="text-gray-300 line-through font-normal mr-1">{{ p.old_price }}</span></td>
              <td :class="p.stock > 0 ? 'text-emerald-600' : 'text-rose-500'" class="font-bold">{{ p.stock > 0 ? p.stock : 'خلص' }}</td>
              <td>{{ p.shipping_fee }} جنيه</td>
              <td><span v-if="p.offers && p.offers.length" class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-600 text-[10px] font-bold">{{ p.offers.length }} عرض</span><span v-else class="text-gray-300">—</span></td>
            </tr>
            <tr v-if="!products.length"><td colspan="5" class="py-8 text-center text-gray-400">الكتالوج فاضي — اعمل مزامنة</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ============ TAB: Knowledge ============ -->
    <div v-else-if="activeTab === 'knowledge'" class="space-y-3">
      <div class="flex items-center justify-between">
        <p class="text-[11px] text-gray-400">قاعدة المعرفة — اللي البوت اتعلمه أو اتعلّمه (بتحقن في البرومبت)</p>
        <button v-if="hasPlatformAccess" @click="showKnowledgeForm = true" class="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700">+ إضافة معلومة</button>
      </div>

      <div v-if="showKnowledgeForm" class="bg-indigo-50/50 border border-indigo-100 rounded-xl p-4 space-y-3">
        <div class="grid md:grid-cols-2 gap-3">
          <input v-model="knowledgeForm.title" placeholder="العنوان" class="rounded-lg border-gray-200 text-sm">
          <select v-model="knowledgeForm.kind" class="rounded-lg border-gray-200 text-sm">
            <option value="fact">fact</option><option value="faq">faq</option>
            <option value="policy">policy</option><option value="tactic">tactic</option><option value="product">product</option>
          </select>
        </div>
        <textarea v-model="knowledgeForm.content" rows="3" placeholder="المعلومة كاملة..." class="w-full rounded-lg border-gray-200 text-sm"></textarea>
        <div class="flex gap-2">
          <button @click="saveKnowledge" :disabled="!hasPlatformAccess" class="px-4 py-2 bg-indigo-600 text-white rounded-lg text-xs font-bold">حفظ</button>
          <button @click="showKnowledgeForm = false; editingKnowledge = null" class="px-4 py-2 bg-gray-100 text-gray-600 rounded-lg text-xs font-bold">إلغاء</button>
        </div>
      </div>

      <div v-for="k in knowledge" :key="k.id" class="bg-gray-50 rounded-xl border border-gray-100 p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="flex-1">
            <div class="flex items-center gap-2">
              <span class="font-bold text-gray-800 text-sm">{{ k.title }}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-600">{{ k.kind }}</span>
              <span v-if="k.source" class="text-[10px] text-gray-300">{{ k.source }}</span>
            </div>
            <p class="text-xs text-gray-600 mt-1 whitespace-pre-wrap">{{ k.content }}</p>
          </div>
          <div class="flex gap-1.5 shrink-0">
            <button v-if="hasPlatformAccess" @click="toggleKnowledge(k)" class="px-2.5 py-1.5 rounded-lg text-[10px] font-bold" :class="k.is_enabled ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-100 text-gray-400'">{{ k.is_enabled ? 'مفعّلة' : 'معطّلة' }}</button>
            <button v-if="hasPlatformAccess" @click="editKnowledge(k)" class="px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 text-[10px] font-bold">تعديل</button>
            <button v-if="hasPlatformAccess" @click="deleteKnowledge(k)" class="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-500 text-[10px] font-bold">حذف</button>
          </div>
        </div>
      </div>
      <div v-if="!knowledge.length" class="py-8 text-center text-gray-400 text-xs">مفيش معلومات لسه</div>
    </div>

    <!-- ============ TAB: Coach ============ -->
    <div v-else-if="activeTab === 'coach'" class="space-y-2">
      <p class="text-[11px] text-gray-400 mb-2">رسايل تدريب المالك للبوت (الكوتش) — للعرض</p>
      <div v-for="m in coach" :key="m.id" class="flex" :class="m.role === 'user' ? 'justify-end' : 'justify-start'">
        <div class="max-w-[75%] rounded-2xl px-4 py-2.5 text-xs" :class="m.role === 'user' ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700'">
          {{ m.content }}
          <div class="text-[9px] opacity-60 mt-1">{{ fmtDate(m.created_at) }}<span v-if="m.learned"> · اتعلم منها</span></div>
        </div>
      </div>
      <div v-if="!coach.length" class="py-8 text-center text-gray-400 text-xs">مفيش رسايل كوتش لسه</div>
    </div>

    <!-- ============ TAB: Logs ============ -->
    <div v-else-if="activeTab === 'logs'" class="space-y-3">
      <select v-model="logFilter" @change="loadLogs" class="rounded-lg border-gray-200 text-xs">
        <option value="">كل الأحداث</option>
        <option v-for="e in logEvents" :key="e" :value="e">{{ e }}</option>
      </select>
      <div class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead>
            <tr class="text-gray-400 border-b border-gray-100">
              <th class="text-right py-2 font-bold">الوقت</th>
              <th class="text-right py-2 font-bold">الحدث</th>
              <th class="text-right py-2 font-bold">التفاصيل</th>
              <th class="text-right py-2 font-bold">الموديل</th>
              <th class="text-right py-2 font-bold">توكنز</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in logs" :key="l.id" class="border-b border-gray-50">
              <td class="py-2 text-gray-400 text-[10px] whitespace-nowrap">{{ fmtDate(l.created_at) }}</td>
              <td><span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="logEventClass(l.event)">{{ l.event }}</span></td>
              <td class="max-w-[420px] truncate text-gray-600">{{ l.detail }}</td>
              <td class="font-mono text-[10px] text-gray-400">{{ l.ai_model ? l.ai_model.split('/').pop() : '—' }}</td>
              <td class="font-mono text-[10px] text-gray-400">{{ l.tokens_in || l.tokens_out ? `${l.tokens_in || 0}/${l.tokens_out || 0}` : '—' }}</td>
            </tr>
            <tr v-if="!logs.length"><td colspan="5" class="py-8 text-center text-gray-400">فاضي</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ======== Conversation messages modal ======== -->
    <div v-if="convModal" class="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" @click.self="convModal = null">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col">
        <div class="p-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <div class="font-bold text-sm">{{ convModal.contact_name || convModal.contact_phone }}</div>
            <div class="text-[10px] text-gray-400 font-mono" dir="ltr">{{ convModal.contact_phone }}</div>
          </div>
          <button @click="convModal = null" class="w-8 h-8 rounded-lg bg-gray-100 text-gray-500 font-bold">✕</button>
        </div>
        <div class="flex-1 overflow-y-auto p-4 space-y-2 bg-gray-50/50">
          <div v-for="m in convMessages" :key="m.id" class="flex" :class="m.direction === 'outgoing' ? 'justify-end' : 'justify-start'">
            <div class="max-w-[80%] rounded-2xl px-3.5 py-2 text-xs whitespace-pre-wrap" :class="m.direction === 'outgoing' ? 'bg-emerald-600 text-white' : 'bg-white border border-gray-100 text-gray-700'">
              <span v-if="m.type !== 'text'" class="opacity-70 text-[10px]">[{{ m.type }}] </span>{{ m.body }}
              <div class="text-[9px] opacity-60 mt-1">{{ fmtDate(m.created_at) }} · {{ m.status }}</div>
            </div>
          </div>
          <div v-if="!convMessages.length" class="py-8 text-center text-gray-400 text-xs">جاري التحميل...</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { usePlatformAccess } from '@/composables/usePlatformAccess';
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import metaTest from '@/services/metaTest';

const route = useRoute();
const router = useRouter();
const validTabs = ['overview', 'conversations', 'orders', 'confirmations', 'products', 'knowledge', 'coach', 'logs'];
const { hasPlatformAccess, loadPlatformAccess } = usePlatformAccess();
const activeTab = ref(validTabs.includes(route.params.tab) ? route.params.tab : 'overview');
const selectTab = (id) => router.replace(`/meta/seller-bot/${id}`);
const tabs = [
  { id: 'overview', label: '📊 نظرة عامة' },
  { id: 'conversations', label: '💬 المحادثات' },
  { id: 'orders', label: '🧾 الأوردرات' },
  { id: 'confirmations', label: '✅ بطاقات التأكيد' },
  { id: 'products', label: '📦 الكتالوج' },
  { id: 'knowledge', label: '🧠 المعرفة' },
  { id: 'coach', label: '🎓 الكوتش' },
  { id: 'logs', label: '📜 اللوجز' },
];

const settings = ref(null);
const phoneNumbers = ref([]);
const stats = ref({});
const settingsForm = ref({});
const guardPhonesText = ref('');
const requiredFieldsText = ref('');
const savingSettings = ref(false);
const syncing = ref(false);
const toast = ref(null);

const conversations = ref([]);
const orders = ref([]);
const confirmations = ref([]);
const products = ref([]);
const knowledge = ref([]);
const coach = ref([]);
const logs = ref([]);
const logFilter = ref('');
const logEvents = ['ai_reply', 'error', 'handoff', 'handoff_needed', 'quote', 'quote_gov_ask', 'buttons_sent', 'order_confirmed', 'order_cancel_tap', 'rate_limited', 'window_closed', 'skipped', 'phone_invalid', 'phone_missing', 'upsell_pick', 'send_suppressed', 'ad_click'];

const convModal = ref(null);
const convMessages = ref([]);
const showKnowledgeForm = ref(false);
const editingKnowledge = ref(null);
const knowledgeForm = ref({ title: '', content: '', kind: 'fact' });

const modelChoices = [
  'deepseek/deepseek-chat-v3-0324',
  'google/gemini-3.8-flash',
  'openai/gpt-4.1-mini',
  'anthropic/claude-sonnet-4.5',
  'nvidia/nemotron-3.5-lightning:free',
];

const statCards = computed(() => [
  { label: 'محادثة', value: stats.value.conversations ?? '—' },
  { label: 'متوقفة مؤقتًا', value: stats.value.paused_conversations ?? '—' },
  { label: 'ردود النهارده', value: stats.value.replies_today ?? '—' },
  { label: 'توكنز النهارده', value: (stats.value.tokens_today ?? 0).toLocaleString() },
  { label: 'أوردر (مؤكد)', value: `${stats.value.orders ?? 0} (${stats.value.orders_confirmed ?? 0})` },
  { label: 'منتجات الكتالوج', value: stats.value.products ?? '—' },
  { label: 'معلومة بالمعرفة', value: stats.value.knowledge ?? '—' },
  { label: 'بطاقة بانتظار رد', value: stats.value.confirmations_pending ?? '—' },
]);

let toastTimer = null;
const showToast = (text, ok = true) => {
  toast.value = { text, ok };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), 4000);
};

const fmtDate = (d) => (d ? new Date(d).toLocaleString('ar-EG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

const stateLabel = (s) => ({ idle: 'خامل', collecting: 'بيجمع بيانات', awaiting_confirmation: 'بانتظار تأكيد', negotiating: 'تفاوض', confirmed: 'مؤكد' }[s] || s || '—');
const orderStatusLabel = (s) => ({ pending: 'قيد الانتظار', confirmed: 'مؤكد', submitted: 'اتبعت للمتجر', cancelled: 'ملغي', submit_failed: 'فشل الإرسال' }[s] || s);
const orderStatusClass = (s) => ({
  confirmed: 'bg-emerald-50 text-emerald-600', submitted: 'bg-blue-50 text-blue-600',
  cancelled: 'bg-rose-50 text-rose-500', submit_failed: 'bg-rose-50 text-rose-600',
}[s] || 'bg-amber-50 text-amber-600');
const confStatusLabel = (s) => ({ pending: 'في الانتظار', confirmed: 'مؤكد ✅', cancelled: 'ملغي ❌', failed: 'فشل الإرسال' }[s] || s);
const confStatusClass = (s) => ({
  confirmed: 'bg-emerald-50 text-emerald-600', cancelled: 'bg-rose-50 text-rose-500', failed: 'bg-rose-100 text-rose-700',
}[s] || 'bg-amber-50 text-amber-600');
const logEventClass = (e) => ({
  error: 'bg-rose-50 text-rose-600', ai_reply: 'bg-emerald-50 text-emerald-600',
  handoff: 'bg-amber-50 text-amber-600', order_confirmed: 'bg-emerald-100 text-emerald-700',
}[e] || 'bg-gray-100 text-gray-500');

const loadOverview = async () => {
  const res = await metaTest.sellerBotOverview();
  settings.value = res.data?.settings || null;
  phoneNumbers.value = res.data?.phone_numbers || [];
  stats.value = res.data?.stats || {};
  if (settings.value) {
    settingsForm.value = { ...settings.value };
    guardPhonesText.value = (settings.value.guard_exempt_phones || []).join('\n');
    requiredFieldsText.value = (settings.value.required_fields || []).join(', ');
  }
};

const loadTabData = async () => {
  try {
    if (activeTab.value === 'conversations') conversations.value = (await metaTest.sellerBotConversations()).data?.data || [];
    else if (activeTab.value === 'orders') orders.value = (await metaTest.sellerBotOrders()).data?.data || [];
    else if (activeTab.value === 'confirmations') confirmations.value = (await metaTest.sellerBotOrderConfirmations()).data?.data || [];
    else if (activeTab.value === 'products') products.value = (await metaTest.sellerBotProducts()).data?.data || [];
    else if (activeTab.value === 'knowledge') knowledge.value = (await metaTest.sellerBotKnowledge()).data?.data || [];
    else if (activeTab.value === 'coach') coach.value = (await metaTest.sellerBotCoach()).data?.data || [];
    else if (activeTab.value === 'logs') await loadLogs();
  } catch (e) { /* silent — tab shows empty */ }
};

const loadLogs = async () => {
  const params = logFilter.value ? { event: logFilter.value } : {};
  logs.value = (await metaTest.sellerBotLogs(params)).data?.data || [];
};

const toggleEnabled = async () => {
  if (!hasPlatformAccess.value) return;
  if (!settings.value) return;
  savingSettings.value = true;
  try {
    const res = await metaTest.sellerBotUpdateSettings({ is_enabled: !settings.value.is_enabled });
    settings.value = res.data?.settings;
    settingsForm.value = { ...settings.value };
    showToast(settings.value.is_enabled ? 'البوت اشتغل ✅' : 'البوت اتوقف ⏸');
  } catch (e) { showToast('فشل التحديث', false); }
  savingSettings.value = false;
};

const saveSettings = async () => {
  if (!hasPlatformAccess.value) return;
  savingSettings.value = true;
  try {
    const payload = { ...settingsForm.value };
    payload.guard_exempt_phones = guardPhonesText.value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    payload.required_fields = requiredFieldsText.value.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await metaTest.sellerBotUpdateSettings(payload);
    settings.value = res.data?.settings;
    showToast('الإعدادات اتحفظت ✅');
  } catch (e) { showToast('فشل الحفظ: ' + (e.response?.data?.message || e.message), false); }
  savingSettings.value = false;
};

const pauseConv = async (c) => {
  if (!hasPlatformAccess.value) return; await metaTest.sellerBotPauseConversation(c.id); c.paused = true; c.paused_by = 'dashboard'; showToast('البوت اتوقف في الشات ده'); };
const resumeConv = async (c) => {
  if (!hasPlatformAccess.value) return; await metaTest.sellerBotResumeConversation(c.id); c.paused = false; c.paused_by = null; showToast('البوت رجع يشتغل ✅'); };

const openConvMessages = async (c) => {
  convModal.value = c;
  convMessages.value = [];
  convMessages.value = (await metaTest.sellerBotConversationMessages(c.id)).data || [];
};

const syncCatalog = async () => {
  if (!hasPlatformAccess.value) return;
  syncing.value = true;
  try {
    const res = await metaTest.sellerBotSyncProducts();
    showToast('المزامنة خلصت ✅ ' + (res.output?.split('\n').pop() || ''));
    products.value = (await metaTest.sellerBotProducts()).data?.data || [];
    await loadOverview();
  } catch (e) { showToast('فشلت المزامنة', false); }
  syncing.value = false;
};

const saveKnowledge = async () => {
  if (!hasPlatformAccess.value) return;
  try {
    if (editingKnowledge.value) {
      await metaTest.sellerBotUpdateKnowledge(editingKnowledge.value.id, knowledgeForm.value);
    } else {
      await metaTest.sellerBotStoreKnowledge(knowledgeForm.value);
    }
    showKnowledgeForm.value = false;
    editingKnowledge.value = null;
    knowledgeForm.value = { title: '', content: '', kind: 'fact' };
    knowledge.value = (await metaTest.sellerBotKnowledge()).data?.data || [];
    showToast('اتحفظت ✅');
  } catch (e) { showToast('فشل الحفظ', false); }
};

const editKnowledge = (k) => {
  editingKnowledge.value = k;
  knowledgeForm.value = { title: k.title, content: k.content, kind: k.kind };
  showKnowledgeForm.value = true;
};

const toggleKnowledge = async (k) => {
  if (!hasPlatformAccess.value) return;
  await metaTest.sellerBotUpdateKnowledge(k.id, { is_enabled: !k.is_enabled });
  k.is_enabled = !k.is_enabled;
};

const deleteKnowledge = async (k) => {
  if (!hasPlatformAccess.value) return;
  if (!confirm(`تحذف «${k.title}»؟`)) return;
  await metaTest.sellerBotDeleteKnowledge(k.id);
  knowledge.value = knowledge.value.filter((x) => x.id !== k.id);
};

onMounted(async () => {
  loadPlatformAccess();
  await loadOverview();
  await loadTabData();
});

// lazy-load tab data on switch (sidebar links land on /meta/seller-bot/:tab)
watch(() => route.params.tab, (t) => {
  if (validTabs.includes(t)) activeTab.value = t;
});
watch(activeTab, loadTabData);
</script>
