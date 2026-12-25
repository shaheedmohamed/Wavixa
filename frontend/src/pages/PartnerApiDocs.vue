<template>
  <div class="min-h-screen bg-slate-50" :dir="isRTL ? 'rtl' : 'ltr'">
    <!-- Top bar -->
    <div class="bg-white border-b border-slate-200 sticky top-0 z-20">
      <div class="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-2.5">
          <span class="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-sm">W</span>
          <div>
            <p class="text-sm font-black text-slate-900 leading-tight">Wavixa Partner API</p>
            <p class="text-[10px] font-bold text-slate-400 leading-tight">{{ isRTL ? 'ربط عملائك على واتساب الرسمي' : 'Onboard your clients to official WhatsApp' }}</p>
          </div>
        </div>
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-600 text-white text-[10px] font-black">Meta Official ✓</span>
      </div>
    </div>

    <div class="max-w-5xl mx-auto px-4 py-8 space-y-10">

      <!-- Hero + auth -->
      <section class="space-y-4">
        <h1 class="text-2xl font-black text-slate-900">{{ isRTL ? 'ربط أرقام عملائك على واتساب الأعمال الرسمي' : 'Onboard client numbers to official WhatsApp Business' }}</h1>
        <p class="text-sm text-slate-500 font-bold leading-relaxed max-w-3xl">
          {{ isRTL
            ? 'مفتاح واحد يخليك تنشئ روابط ربط مستضافة لعملائك — العميل يكمل التسجيل الرسمي على Meta (فيسبوك + تحقق الرقم)، والرقم يسقط في حسابك وتتحكم فيه عبر باقي الـ API.'
            : 'One key lets you mint hosted onboarding links for your clients — the client completes official Meta signup (Facebook + number verification), and the number lands on your account, controlled through the rest of the API.' }}
        </p>

        <div class="grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <div v-for="(s, i) in flowSteps" :key="i" class="bg-white rounded-xl border border-slate-200 p-3.5">
            <span class="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-[11px] font-black mb-2">{{ i + 1 }}</span>
            <p class="text-xs font-black text-slate-800">{{ s.t }}</p>
            <p class="text-[10px] font-bold text-slate-400 mt-1 leading-relaxed">{{ s.d }}</p>
          </div>
        </div>

        <!-- Key input -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div class="flex items-center justify-between gap-3 flex-wrap">
            <h3 class="text-sm font-black text-slate-900">{{ isRTL ? 'مفتاح الـ API بتاعك' : 'Your API key' }}</h3>
            <span class="text-[10px] font-bold text-slate-400">{{ isRTL ? 'يُنشأ من /meta/partner-onboarding بصلاحية meta.onboard' : 'Created at /meta/partner-onboarding with meta.onboard scope' }}</span>
          </div>
          <input v-model="apiKey" dir="ltr" placeholder="wav_…"
            class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:bg-white focus:border-emerald-300 outline-none transition-all" />
          <p class="text-[10px] font-bold text-slate-400">{{ isRTL ? 'يُمرر في هيدر كل طلب:' : 'Sent as a header on every request:' }} <code dir="ltr" class="bg-slate-100 px-1.5 py-0.5 rounded">X-API-Key: wav_…</code> {{ isRTL ? 'أو' : 'or' }} <code dir="ltr" class="bg-slate-100 px-1.5 py-0.5 rounded">Authorization: Bearer wav_…</code></p>
        </div>
      </section>

      <!-- Endpoints -->
      <section class="space-y-6">
        <h2 class="text-lg font-black text-slate-900 border-b border-slate-200 pb-3">{{ isRTL ? 'الـ Endpoints' : 'Endpoints' }}</h2>
        <div v-for="ep in endpoints" :key="ep.id" :id="ep.id" class="scroll-mt-24">
          <EndpointCard :endpoint="ep" :api-key="apiKey" :base-url="baseUrl" />
        </div>
      </section>

      <!-- Status lifecycle -->
      <section class="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <h3 class="text-sm font-black text-slate-900">{{ isRTL ? 'دورة حياة الجلسة' : 'Session lifecycle' }}</h3>
        <div class="flex items-center gap-2 flex-wrap text-[10px] font-black" dir="ltr">
          <span class="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200">pending</span>
          <span class="text-slate-300">→</span>
          <span class="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">completed</span>
          <span class="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-500">expired</span>
          <span class="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-500">cancelled</span>
          <span class="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 border border-red-200">failed</span>
        </div>
        <p class="text-xs font-bold text-slate-500 leading-relaxed">{{ isRTL ? 'pending = العميل لسه مخلصش — completed = الرقم اتسجّل (display_number + meta_phone_number_id في الرد) — expired/cancelled/failed = حالات نهائية. روابط pending بتعيش 72 ساعة افتراضياً (expires_in_hours لحد 720).' : 'pending = client hasn\'t finished — completed = number registered (display_number + meta_phone_number_id in the response) — expired/cancelled/failed are terminal. Pending links live 72h by default (expires_in_hours, up to 720).' }}</p>
      </section>

      <!-- Spend + numbers usage -->
      <section class="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <h3 class="text-sm font-black text-slate-900">{{ isRTL ? 'فوترة العملاء وصرف كل رقم' : 'Client billing & per-number spend' }}</h3>
        <p class="text-xs font-bold text-slate-500 leading-relaxed">
          {{ isRTL
            ? 'كل جلسة completed بترجع spend — صرف الشهر الحالي الفعلي من تغذية pricing_analytics بتاعة Meta (بتتزامن كل ساعة). استخدمها لتحاسب عملائك على استهلاكهم الحقيقي. أرقام العملاء تظهر كمان في GET /public/meta/numbers وتبعت منهم مباشرة بـ phone_number_id.'
            : 'Every completed session returns spend — the client\'s real current-month spend from Meta\'s pricing_analytics feed (synced hourly). Use it to bill clients on actual consumption. Client numbers also appear in GET /public/meta/numbers and accept sends via phone_number_id.' }}
        </p>
        <pre dir="ltr" class="bg-slate-950 text-emerald-300 rounded-xl p-4 text-[11px] leading-relaxed overflow-x-auto">{{ spendSample }}</pre>
      </section>

      <!-- Code samples -->
      <section class="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <h3 class="text-sm font-black text-slate-900">{{ isRTL ? 'أمثلة تكامل كاملة' : 'Full integration samples' }}</h3>
        <div class="flex gap-1.5 flex-wrap">
          <button v-for="tab in ['curl', 'php', 'node']" :key="tab" @click="codeTab = tab"
            :class="['px-4 py-1.5 rounded-lg text-[11px] font-black transition-all', codeTab === tab ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200']">
            {{ tab.toUpperCase() }}
          </button>
        </div>
        <pre dir="ltr" class="bg-slate-950 text-emerald-300 rounded-xl p-4 text-[11px] leading-relaxed overflow-x-auto whitespace-pre">{{ codeSamples[codeTab] }}</pre>
      </section>

      <!-- Errors -->
      <section class="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <h3 class="text-sm font-black text-slate-900">{{ isRTL ? 'أكواد الخطأ' : 'Error codes' }}</h3>
        <table class="w-full text-xs">
          <thead><tr class="text-slate-400 font-black border-b border-slate-100">
            <th class="text-start py-2 pe-3">HTTP</th><th class="text-start py-2 pe-3">{{ isRTL ? 'متى بيحصل' : 'When' }}</th><th class="text-start py-2">{{ isRTL ? 'الحل' : 'Fix' }}</th>
          </tr></thead>
          <tbody class="font-bold text-slate-600">
            <tr class="border-b border-slate-50"><td class="py-2 pe-3 font-mono">401</td><td class="py-2 pe-3">{{ isRTL ? 'مفتاح ناقص أو غلط' : 'Missing/invalid key' }}</td><td class="py-2">{{ isRTL ? 'تأكد من هيدر X-API-Key' : 'Check the X-API-Key header' }}</td></tr>
            <tr class="border-b border-slate-50"><td class="py-2 pe-3 font-mono">403</td><td class="py-2 pe-3">{{ isRTL ? 'الصلاحية أو التفعيل ناقص' : 'Scope or flag missing' }}</td><td class="py-2"><code dir="ltr">required_scope: meta.onboard</code> {{ isRTL ? 'أو فعّل allow_meta_onboarding على المفتاح' : 'or enable allow_meta_onboarding on the key' }}</td></tr>
            <tr class="border-b border-slate-50"><td class="py-2 pe-3 font-mono">404</td><td class="py-2 pe-3">{{ isRTL ? 'جلسة/توكن غير موجود' : 'Session/token not found' }}</td><td class="py-2">{{ isRTL ? 'تأكد من الـ id أو التوكن' : 'Check the id or token' }}</td></tr>
            <tr class="border-b border-slate-50"><td class="py-2 pe-3 font-mono">410</td><td class="py-2 pe-3">{{ isRTL ? 'لينك مستخدم/ملغي/منتهي' : 'Link used/cancelled/expired' }}</td><td class="py-2">{{ isRTL ? 'اطلب جلسة جديدة' : 'Mint a new session' }}</td></tr>
            <tr class="border-b border-slate-50"><td class="py-2 pe-3 font-mono">429</td><td class="py-2 pe-3">{{ isRTL ? 'وصلت حد الأرقام أو rate limit' : 'Onboarding/rate limit hit' }}</td><td class="py-2">{{ isRTL ? 'ارفع meta_onboarding_limit على المفتاح' : 'Raise meta_onboarding_limit on the key' }}</td></tr>
            <tr><td class="py-2 pe-3 font-mono">502</td><td class="py-2 pe-3">{{ isRTL ? 'فشل تبادل كود Meta' : 'Meta code exchange failed' }}</td><td class="py-2">{{ isRTL ? 'العميل يعيد التسجيل من اللينك' : 'Client retries signup on the link' }}</td></tr>
          </tbody>
        </table>
      </section>

      <!-- Webhooks note -->
      <section class="bg-emerald-50/70 rounded-2xl border border-emerald-100 p-6 space-y-2">
        <h3 class="text-sm font-black text-emerald-900">{{ isRTL ? '🔔 أحداث لحظية على سيرفرك' : '🔔 Real-time events to your server' }}</h3>
        <p class="text-xs font-bold text-emerald-800 leading-relaxed">
          {{ isRTL
            ? 'لو مفتاحك عليه webhook_url، أحداث كل أرقام العملاء اللي سجّلتهم (رسايل واردة + حالات تسليم) هتوصلك موقّعة HMAC-SHA256 تلقائياً — نفس نظام /api-docs قسم Webhooks. مفيش polling لازم.'
            : 'Set webhook_url on your key and every event on numbers you onboarded (inbound messages + delivery statuses) arrives HMAC-SHA256-signed automatically — same system as /api-docs §Webhooks. No polling needed.' }}
        </p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { isRTL } from '@/i18n';
import EndpointCard from '@/components/docs/EndpointCard.vue';

const apiKey = ref(localStorage.getItem('partner_api_key') || '');
watch(apiKey, v => localStorage.setItem('partner_api_key', v));

const baseUrl = computed(() => `${location.origin}/api`);
const codeTab = ref('curl');

const metaHeaders = [
  { name: 'X-API-Key', value: 'wav_…', required: true },
  { name: 'Content-Type', value: 'application/json', required: true },
];

const flowSteps = computed(() => isRTL.value ? [
  { t: 'مفتاح شراكة', d: 'من /meta/partner-onboarding — صلاحية meta.onboard + حد أرقام' },
  { t: 'جلسة ربط', d: 'POST /onboarding-sessions → onboarding_url للعميل' },
  { t: 'العميل يسجّل على Meta', d: 'لوجين فيسبوك + WABA + تحقق الرقم بـ SMS' },
  { t: 'الرقم في حسابك', d: 'poll الـ status → completed → ابعت بـ send-template' },
] : [
  { t: 'Partner key', d: 'From /meta/partner-onboarding — meta.onboard scope + number cap' },
  { t: 'Onboarding session', d: 'POST /onboarding-sessions → onboarding_url for the client' },
  { t: 'Client signs up on Meta', d: 'Facebook login + WABA + SMS number verification' },
  { t: 'Number on your account', d: 'Poll status → completed → send via send-template' },
]);

const endpoints = computed(() => [
  {
    id: 'partner-create',
    title_ar: 'إنشاء جلسة ربط (لينك العميل)',
    title_en: 'Create Onboarding Session',
    method: 'POST',
    url: '/public/meta/onboarding-sessions',
    badge_ar: 'ربط العملاء',
    badge_en: 'Client onboarding',
    description_ar: 'ينشئ رابط ربط مستضاف — ابعته لعميلك. العميل يفتحه ويكمّل تسجيل Meta الرسمي. يتطلب meta.onboard.',
    description_en: 'Mints a hosted onboarding link — send it to your client. They open it and complete official Meta signup. Requires meta.onboard.',
    headers: metaHeaders,
    parameters: [
      { name: 'label', type: 'string', required: false, description_ar: 'اسم العميل', description_en: 'Client label', placeholder: 'متجر العميل' },
      { name: 'expires_in_hours', type: 'integer', required: false, description_ar: 'عمر اللينك بالساعات (افتراضي 72)', description_en: 'Link lifetime hours (default 72)', placeholder: '72' },
    ],
    requestExample: { label: 'Client store' },
    responseExample: { success: true, data: { session_id: 12, token: 'uuid…', onboarding_url: 'https://wavixa.net/onboard/meta/uuid…', status_url: '…/onboarding-sessions/12', expires_at: '2026-12-18T01:34Z' } },
    errors: [
      { status: 403, message_ar: 'meta.onboard ناقصة أو الشراكة غير مفعّلة', message_en: 'Missing meta.onboard or onboarding disabled' },
      { status: 429, message_ar: 'وصلت حد المفتاح', message_en: 'Key onboarding limit reached' },
    ],
  },
  {
    id: 'partner-list',
    title_ar: 'كل جلسات المفتاح',
    title_en: 'List Sessions',
    method: 'GET',
    url: '/public/meta/onboarding-sessions',
    badge_ar: 'ربط العملاء',
    badge_en: 'Client onboarding',
    description_ar: 'يعيد آخر 100 جلسة ربط على المفتاح — الحالة، الرقم المسجّل، وصرف الشهر الفعلي لكل عميل (spend.month_to_date).',
    description_en: 'Returns the key\'s last 100 sessions — status, registered number, and each client\'s real month-to-date spend (spend.month_to_date).',
    headers: metaHeaders,
    parameters: [],
    requestExample: {},
    responseExample: { success: true, data: [{ session_id: 12, status: 'completed', display_number: '2010XXXXXXX', spend: { month_to_date: 3.2145, currency: 'USD' } }] },
    errors: [],
  },
  {
    id: 'partner-status',
    title_ar: 'حالة جلسة معينة (poll)',
    title_en: 'Session Status (poll)',
    method: 'GET',
    url: '/public/meta/onboarding-sessions/{id}',
    badge_ar: 'ربط العملاء',
    badge_en: 'Client onboarding',
    description_ar: 'poll حتى status = completed — ترجع display_number + meta_phone_number_id + waba_id + spend.',
    description_en: 'Poll until status = completed — returns display_number + meta_phone_number_id + waba_id + spend.',
    headers: metaHeaders,
    parameters: [],
    requestExample: {},
    responseExample: { success: true, data: { session_id: 12, status: 'completed', display_number: '2010XXXXXXX', meta_phone_number_id: '1042…', waba_id: '8823…', completed_at: '2026-12-15T02:10Z' } },
    errors: [{ status: 404, message_ar: 'الجلسة ليست لمفتاحك', message_en: 'Session not found for this key' }],
  },
  {
    id: 'partner-cancel',
    title_ar: 'إلغاء جلسة pending',
    title_en: 'Cancel Session',
    method: 'DELETE',
    url: '/public/meta/onboarding-sessions/{id}',
    badge_ar: 'ربط العملاء',
    badge_en: 'Client onboarding',
    description_ar: 'يعطّل لينك لم يُستخدم. الجلسات المكتملة لا تُلغى.',
    description_en: 'Kills an unused link. Completed sessions cannot be cancelled.',
    headers: metaHeaders,
    parameters: [],
    requestExample: {},
    responseExample: { success: true, message: 'Onboarding session cancelled.' },
    errors: [{ status: 422, message_ar: 'ليست pending', message_en: 'Not pending' }],
  },
  {
    id: 'partner-send',
    title_ar: 'الإرسال من رقم العميل',
    title_en: 'Send on a Client Number',
    method: 'POST',
    url: '/public/meta/send-template',
    badge_ar: 'إرسال',
    badge_en: 'Send',
    description_ar: 'بعد completed، مرّر meta_phone_number_id الخاص بالعميل في phone_number_id — نفس مفتاح الشراكة بيشتغل. التوثيق الكامل للإرسال في /api-docs قسم 5.',
    description_en: 'After completed, pass the client\'s meta_phone_number_id as phone_number_id — the same partner key works. Full sending docs in /api-docs §5.',
    headers: metaHeaders,
    parameters: [
      { name: 'to', type: 'string', required: true, description_ar: 'رقم المستلم بكود الدولة', description_en: 'Recipient with country code', placeholder: '201012345678' },
      { name: 'template', type: 'string', required: true, description_ar: 'اسم/معرف قالب معتمد على WABA العميل', description_en: 'Approved template on the client WABA', placeholder: 'your_approved_template' },
      { name: 'phone_number_id', type: 'string', required: true, description_ar: 'meta_phone_number_id للعميل', description_en: 'Client meta_phone_number_id', placeholder: '1042…' },
    ],
    requestExample: { to: '201012345678', template: 'your_approved_template', phone_number_id: '1042…' },
    responseExample: { success: true, data: { id: 1201, meta_message_id: 'wamid.HBgM…', status: 'sent' } },
    errors: [{ status: 403, message_ar: 'المفتاح يحتاج meta.send', message_en: 'Key needs meta.send' }],
  },
]);

const spendSample = computed(() => `// inside every completed session object:
"spend": {
  "month_to_date": 3.2145,      // real cost from Meta pricing_analytics
  "currency": "USD",
  "local_estimate": 3.1980,     // Wavixa-side estimate (msgs x rate)
  "synced_at": "2026-12-15T02:00:00Z"
}`);

const codeSamples = computed(() => ({
  curl: `# 1) mint a client onboarding link
curl -X POST ${baseUrl.value}/public/meta/onboarding-sessions \\
  -H "X-API-Key: $WAVIXA_KEY" -H "Content-Type: application/json" \\
  -d '{"label":"Client store","expires_in_hours":168}'
# → data.onboarding_url  (send to your client)
# → data.session_id      (poll this)

# 2) client opens the URL → official Meta Embedded Signup
#    (Facebook login → pick/create WABA → register number via SMS)

# 3) poll the session until completed
curl ${baseUrl.value}/public/meta/onboarding-sessions/12 \\
  -H "X-API-Key: $WAVIXA_KEY"
# → status:"completed", display_number, meta_phone_number_id, spend

# 4) send on the client's number
curl -X POST ${baseUrl.value}/public/meta/send-template \\
  -H "X-API-Key: $WAVIXA_KEY" -H "Content-Type: application/json" \\
  -d '{"to":"2010XXXXXXX","template":"your_approved_template","phone_number_id":"1042…"}'`,

  php: `<?php
$key = 'wav_…';
$api = 'https://wavixa.net/api';

// 1) mint the link
$ch = curl_init("$api/public/meta/onboarding-sessions");
curl_setopt_array($ch, [
    CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ["X-API-Key: $key", 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS => json_encode(['label' => 'Client store']),
]);
$session = json_decode(curl_exec($ch), true)['data'];
// → send $session['onboarding_url'] to your client

// 2) client completes official Meta signup on that URL

// 3) poll
$ch = curl_init("$api/public/meta/onboarding-sessions/{$session['session_id']}");
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ["X-API-Key: $key"],
]);
$status = json_decode(curl_exec($ch), true)['data'];
if ($status['status'] === 'completed') {
    $clientPhoneId = $status['meta_phone_number_id'];
    // 4) send from the client number
    $ch = curl_init("$api/public/meta/send-template");
    curl_setopt_array($ch, [
        CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => ["X-API-Key: $key", 'Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode([
            'to' => '2010XXXXXXX',
            'template' => 'your_approved_template',
            'phone_number_id' => $clientPhoneId,
        ]),
    ]);
    print_r(json_decode(curl_exec($ch), true));
}`,

  node: `const KEY = 'wav_…';
const API = 'https://wavixa.net/api';
const h = { 'X-API-Key': KEY, 'Content-Type': 'application/json' };

// 1) mint the link
const { data: s } = await fetch(\\\`\\\${API}/public/meta/onboarding-sessions\\\`, {
  method: 'POST', headers: h,
  body: JSON.stringify({ label: 'Client store' }),
}).then(r => r.json());
// → send s.onboarding_url to your client

// 2) client completes official Meta signup on that URL

// 3) poll until completed
const { data: st } = await fetch(
  \\\`\\\${API}/public/meta/onboarding-sessions/\\\${s.session_id}\\\`,
  { headers: h }).then(r => r.json());

if (st.status === 'completed') {
  // 4) send from the client number
  await fetch(\\\`\\\${API}/public/meta/send-template\\\`, {
    method: 'POST', headers: h,
    body: JSON.stringify({
      to: '2010XXXXXXX',
      template: 'your_approved_template',
      phone_number_id: st.meta_phone_number_id,
    }),
  });
}`,
}));
</script>
