<template>
  <div class="min-h-screen bg-[#F8FAFC] text-slate-800 flex flex-col font-sans selection:bg-indigo-500/20 selection:text-indigo-900" :dir="isRTL ? 'rtl' : 'ltr'">
    
    <!-- Top Global Header -->
    <header class="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <!-- Logo & Title -->
        <div class="flex items-center gap-3">
          <router-link to="/" class="flex items-center gap-2.5 group">
            <div class="p-1.5 rounded-xl bg-slate-50 border border-slate-100 group-hover:border-indigo-100 transition-colors">
              <img :src="logo" alt="Wavixa" class="h-6 sm:h-7 w-auto object-contain" />
            </div>
            <div class="flex items-center gap-1.5">
              <span class="text-base sm:text-lg font-black tracking-tight text-slate-900">Wavixa</span>
              <span class="text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100 uppercase">API Docs</span>
            </div>
          </router-link>

          <span class="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-100">
            <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>{{ isRTL ? 'REST API v1.0 جاهز للعمل' : 'REST API v1.0 Operational' }}</span>
          </span>
        </div>

        <!-- Right Side Nav Actions -->
        <div class="flex items-center gap-2 sm:gap-3">
          <!-- Fast Search Bar -->
          <div class="relative hidden sm:block w-48 md:w-64">
            <input
              v-model="searchQuery"
              type="text"
              :placeholder="isRTL ? 'ابحث عن endpoint أو ميزة...' : 'Search endpoints or features...'"
              class="w-full py-1.5 bg-slate-100/80 border border-slate-200/80 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500 transition-all"
              :class="isRTL ? 'pl-3 pr-9' : 'pr-3 pl-9'"
            />
            <svg class="w-4 h-4 text-slate-400 absolute top-2.5" :class="isRTL ? 'right-3' : 'left-3'" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>

          <!-- Language Switcher -->
          <LanguageSwitcher class="scale-90" />

          <!-- Auth / Navigation Buttons -->
          <template v-if="isAuthenticated">
            <router-link
              to="/dashboard"
              class="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5"
            >
              <span>{{ isRTL ? 'لوحة التحكم' : 'Dashboard' }}</span>
              <svg class="w-3.5 h-3.5" :class="isRTL ? 'rotate-180' : ''" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
            </router-link>
            <router-link
              to="/api-keys"
              class="hidden sm:inline-flex px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-extrabold transition-all shadow-xs"
            >
              {{ isRTL ? 'مفاتيح API' : 'My API Keys' }}
            </router-link>
          </template>
          <template v-else>
            <router-link
              to="/login"
              class="px-3.5 py-2 text-slate-600 hover:text-slate-900 text-xs font-bold transition-colors"
            >
              {{ isRTL ? 'تسجيل الدخول' : 'Log In' }}
            </router-link>
            <router-link
              to="/register"
              class="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-indigo-100"
            >
              {{ isRTL ? 'إنشاء حساب مجاناً' : 'Get Started Free' }}
            </router-link>
          </template>
        </div>
      </div>
    </header>

    <!-- Main Container -->
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full flex-1">
      
      <!-- Top Hero Banner -->
      <div class="bg-gradient-to-br from-indigo-900 via-indigo-950 to-slate-950 text-white rounded-3xl p-6 sm:p-10 shadow-xl relative overflow-hidden mb-10 border border-indigo-800/40">
        <div class="absolute -top-24 -right-24 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>
        <div class="absolute -bottom-24 -left-24 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none"></div>
        
        <div class="relative z-10 max-w-3xl">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-indigo-300 text-xs font-extrabold border border-white/10 mb-4 backdrop-blur-xs">
            <span>{{ isRTL ? '⚡ الدليل الشامل للربط البرمجي' : '⚡ Complete API Integration Guide' }}</span>
            <span>•</span>
            <span>{{ isRTL ? 'بسيط، سريع، وموثوق' : 'Simple, Fast & Reliable' }}</span>
          </div>

          <h1 class="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-tight mb-4">
            <template v-if="isRTL">
              اربط الواتساب بموقعك أو نظامك <span class="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-teal-300">في دقيقتين فقط!</span>
            </template>
            <template v-else>
              Integrate WhatsApp into your App or SaaS <span class="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-teal-300">in Minutes!</span>
            </template>
          </h1>

          <p class="text-slate-300 text-sm sm:text-base font-medium leading-relaxed mb-6">
            <template v-if="isRTL">
              منصة Wavixa توفر لك واجهة برمجية (REST API) لإرسال واستقبال رسائل WhatsApp الرسمية عبر Meta Cloud API، بما في ذلك القوالب المعتمدة، الحملات، تأكيدات الطلبات، وتتبع حالات التسليم.
            </template>
            <template v-else>
              Wavixa provides a developer-friendly REST API for official WhatsApp messaging through Meta Cloud API, including approved templates, campaigns, order confirmations, and delivery tracking.
            </template>
          </p>

          <!-- Quick Metrics Bar -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10">
            <div class="bg-white/5 rounded-2xl p-3 border border-white/5">
              <span class="block text-[11px] text-slate-400 font-bold">Base URL</span>
              <span class="block text-xs font-mono font-bold text-emerald-400 mt-0.5 truncate" dir="ltr">{{ baseUrl }}</span>
            </div>
            <div class="bg-white/5 rounded-2xl p-3 border border-white/5">
              <span class="block text-[11px] text-slate-400 font-bold">{{ isRTL ? 'صيغة البيانات' : 'Format' }}</span>
              <span class="block text-xs font-mono font-bold text-indigo-300 mt-0.5" dir="ltr">JSON (REST)</span>
            </div>
            <div class="bg-white/5 rounded-2xl p-3 border border-white/5">
              <span class="block text-[11px] text-slate-400 font-bold">{{ isRTL ? 'المصادقة' : 'Authentication' }}</span>
              <span class="block text-xs font-mono font-bold text-amber-300 mt-0.5" dir="ltr">X-API-Key Header</span>
            </div>
            <div class="bg-white/5 rounded-2xl p-3 border border-white/5">
              <span class="block text-[11px] text-slate-400 font-bold">{{ isRTL ? 'سرعة الإرسال' : 'Delivery Speed' }}</span>
              <span class="block text-xs font-bold text-white mt-0.5">{{ isRTL ? 'فوري & طوابير ذكية' : 'Instant & Smart Queue' }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Live Sandbox Key Injector Box -->
      <div class="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-sm mb-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div class="flex items-start gap-3.5">
          <div class="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0 text-lg">
            🔑
          </div>
          <div>
            <h3 class="text-sm font-black text-slate-900">
              {{ isRTL ? 'مفتاح الـ API الخاص بك للتجربة التفاعلية' : 'Interactive Sandbox API Key' }}
            </h3>
            <p class="text-xs text-slate-500 font-medium mt-0.5">
              {{ isRTL ? 'ضع مفتاحك هنا وسيتم تحديث جميع الأكواد البرمجية بالأسفل فوراً لنسخها وتشغيلها بضغطة زر.' : 'Paste your API key here to automatically inject it into all code snippets across this documentation.' }}
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 w-full md:w-auto">
          <div class="relative flex-1 md:w-80">
            <input
              v-model="apiKey"
              type="text"
              :placeholder="isRTL ? 'الصق مفتاحك: wav_live_...' : 'Paste your key: wav_live_...'"
              class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition-all"
              dir="ltr"
            />
          </div>
          <button
            v-if="apiKey"
            @click="apiKey = ''"
            class="p-2.5 text-slate-400 hover:text-slate-600 bg-slate-100 rounded-xl transition-colors cursor-pointer"
            :title="isRTL ? 'مسح' : 'Clear'"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
      </div>

      <!-- 3-Step Super Simple Getting Started Guide -->
      <div id="quickstart" class="mb-14 scroll-mt-24">
        <div class="flex items-center gap-2 mb-2">
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-100">
            {{ isRTL ? 'ابدأ الآن' : 'Quick Start' }}
          </span>
          <h2 class="text-xl sm:text-2xl font-black text-slate-900">
            {{ isRTL ? 'كيف تبدأ الربط في 3 خطوات بسيطة؟' : 'Get Connected in 3 Easy Steps' }}
          </h2>
        </div>
        <p class="text-xs sm:text-sm text-slate-500 font-medium mb-6">
          {{ isRTL ? 'لا داعي للتعقيد! اتبع هذه الخطوات الثلاث لتجعل نظامك يرسل رسائل واتساب خلال دقائق معدودة:' : 'Follow these 3 straightforward steps to start sending WhatsApp messages from your application:' }}
        </p>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
          <!-- Step 1 -->
          <div class="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs relative flex flex-col justify-between hover:border-indigo-200 transition-colors">
            <div>
              <div class="w-8 h-8 rounded-xl bg-indigo-600 text-white font-black text-xs flex items-center justify-center mb-4 shadow-sm shadow-indigo-200">
                1
              </div>
              <h3 class="text-base font-black text-slate-900 mb-2">
                {{ isRTL ? 'احصل على مفتاح API' : 'Get your API Key' }}
              </h3>
              <p class="text-xs text-slate-500 font-medium leading-relaxed mb-4">
                <template v-if="isRTL">
                  سجل حسابك وادخل على صفحة <router-link to="/api-keys" class="text-indigo-600 font-bold underline">مفاتيح API</router-link> ثم اضغط "إنشاء مفتاح جديد".
                </template>
                <template v-else>
                  Create an account, navigate to <router-link to="/api-keys" class="text-indigo-600 font-bold underline">API Keys</router-link>, and generate a new secret key.
                </template>
              </p>
            </div>
            <div class="bg-slate-50 border border-slate-100 rounded-2xl p-3 text-[11px] font-mono text-slate-600 flex items-center justify-between" dir="ltr">
              <span>X-API-Key: wav_live_xxx</span>
              <span class="text-emerald-600 font-bold">{{ isRTL ? 'جاهز' : 'Ready' }}</span>
            </div>
          </div>

          <!-- Step 2 -->
          <div class="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs relative flex flex-col justify-between hover:border-indigo-200 transition-colors">
            <div>
              <div class="w-8 h-8 rounded-xl bg-indigo-600 text-white font-black text-xs flex items-center justify-center mb-4 shadow-sm shadow-indigo-200">
                2
              </div>
              <h3 class="text-base font-black text-slate-900 mb-2">
                {{ isRTL ? 'اربط رقم WhatsApp الرسمي' : 'Connect Official WhatsApp' }}
              </h3>
              <p class="text-xs text-slate-500 font-medium leading-relaxed mb-4">
                <template v-if="isRTL">
                  من صفحة <router-link to="/meta/connect" class="text-indigo-600 font-bold underline">ربط Meta</router-link> أكمل Embedded Signup الرسمي وسجل رقم WhatsApp Business الخاص بك.
                </template>
                <template v-else>
                  Open the <router-link to="/meta/connect" class="text-indigo-600 font-bold underline">Meta Connect</router-link> page, complete official Embedded Signup, and register your WhatsApp Business number.
                </template>
              </p>
            </div>
            <div class="bg-emerald-50 border border-emerald-100 rounded-2xl p-3 text-[11px] font-bold text-emerald-800 flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
              <span>{{ isRTL ? 'حالة Meta: متصل (CONNECTED)' : 'Meta Status: CONNECTED' }}</span>
            </div>
          </div>

          <!-- Step 3 -->
          <div class="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs relative flex flex-col justify-between hover:border-indigo-200 transition-colors">
            <div>
              <div class="w-8 h-8 rounded-xl bg-indigo-600 text-white font-black text-xs flex items-center justify-center mb-4 shadow-sm shadow-indigo-200">
                3
              </div>
              <h3 class="text-base font-black text-slate-900 mb-2">
                {{ isRTL ? 'أرسل أول رسالة برمجياً' : 'Send Your First Message' }}
              </h3>
              <p class="text-xs text-slate-500 font-medium leading-relaxed mb-4">
                <template v-if="isRTL">
                  استدعِ مسار <code class="text-indigo-600 font-mono font-bold">/public/meta/send-template</code> ومرر رقم المستلم واسم القالب المعتمد ومتغيراته. مبروك!
                </template>
                <template v-else>
                  Make a POST request to <code class="text-indigo-600 font-mono font-bold">/public/meta/send-template</code> with the recipient, approved template name, and variables. That's it!
                </template>
              </p>
            </div>
            <div class="bg-indigo-50 border border-indigo-100 rounded-2xl p-3 text-[11px] font-bold text-indigo-800 flex items-center justify-between">
              <span>{{ isRTL ? 'الاستجابة: 200 OK' : 'Response: 200 OK' }}</span>
              <span class="text-xs">🚀 {{ isRTL ? 'تم الإرسال' : 'Delivered' }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Layout with Sticky Sidebar & Endpoint Sections -->
      <div class="flex flex-col lg:flex-row gap-8 items-start">
        
        <!-- Sidebar Navigation -->
        <aside class="w-full lg:w-72 bg-white rounded-3xl border border-slate-200/80 p-5 shadow-xs lg:sticky lg:top-20 shrink-0">
          <h3 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-3 px-2">
            {{ isRTL ? 'فهرس التوثيق السريع' : 'API Table of Contents' }}
          </h3>
          
          <nav class="space-y-1 text-xs">
            <template v-for="cat in categories" :key="cat.id">
              <div class="pt-3 pb-1 px-2 font-black text-slate-900 flex items-center gap-2">
                <span>{{ cat.icon }}</span>
                <span>{{ isRTL ? cat.title_ar : cat.title_en }}</span>
              </div>
              
              <a
                v-for="item in cat.items"
                :key="item.id"
                :href="`#${item.id}`"
                @click.prevent="scrollTo(item.id)"
                :class="[
                  'block px-3 py-2 rounded-xl font-bold transition-all truncate cursor-pointer',
                  activeSection === item.id
                    ? 'bg-indigo-50 text-indigo-700 font-black'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
                ]"
              >
                {{ isRTL ? item.title_ar : item.title_en }}
              </a>
            </template>
          </nav>

          <div class="mt-6 pt-5 border-t border-slate-100">
            <a
              href="#sdks"
              @click.prevent="scrollTo('sdks')"
              class="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-slate-900 text-white font-black text-xs hover:bg-slate-800 transition-colors justify-center text-center"
            >
              <span>💻 {{ isRTL ? 'أكواد جاهزة (PHP / Node / Python)' : 'Code Examples (PHP / JS / Python)' }}</span>
            </a>
          </div>
        </aside>

        <!-- Main Content Area -->
        <main class="flex-1 min-w-0 space-y-12">
          
          <!-- Category 1: Status & Diagnostics -->
          <section id="status-group" class="space-y-6">
            <div class="border-b border-slate-200/80 pb-3">
              <div class="flex items-center gap-2">
                <span class="text-xl">⚡</span>
                <h2 class="text-xl font-black text-slate-900">
                  {{ isRTL ? '1. فحص الاتصال وحالة الحساب' : '1. Status & Health Diagnostics' }}
                </h2>
              </div>
              <p class="text-xs text-slate-500 font-medium mt-1">
                {{ isRTL ? 'تأكد من صلاحية المفتاح، حالة اتصال جهازك بالإنترنت، وحالة طابور الرسائل.' : 'Validate your API key credentials, check WhatsApp device connectivity, and monitor queue status.' }}
              </p>
            </div>

            <div v-for="ep in statusEndpoints.filter(ep => isAdmin || ep.id === 'check-api-key')" :key="ep.id" :id="ep.id" class="scroll-mt-24">
              <EndpointCard :endpoint="ep" :api-key="apiKey" :base-url="baseUrl" />
            </div>
          </section>

          <!-- Category 2: Sending Messages -->
          <section v-if="isAdmin" id="messages-group" class="space-y-6">
            <div class="border-b border-slate-200/80 pb-3">
              <div class="flex items-center gap-2">
                <span class="text-xl">💬</span>
                <h2 class="text-xl font-black text-slate-900">
                  {{ isRTL ? '2. إرسال مختلف أنواع الرسائل والوسائط' : '2. Sending Messages & Media' }}
                </h2>
              </div>
              <p class="text-xs text-slate-500 font-medium mt-1">
                {{ isRTL ? 'إرسال نصوص، صور، ملفات PDF، فيديوهات، رسائل صوتية، بطاقات جهات اتصال ومواقع جغرافية.' : 'Send text messages, images, PDF documents, videos, voice notes, location coordinates, and contact cards.' }}
              </p>
            </div>

            <div v-for="ep in messagingEndpoints" :key="ep.id" :id="ep.id" class="scroll-mt-24">
              <EndpointCard :endpoint="ep" :api-key="apiKey" :base-url="baseUrl" />
            </div>
          </section>

          <!-- Category 3: OTP Verification -->
          <section v-if="isAdmin" id="otp-group" class="space-y-6">
            <div class="border-b border-slate-200/80 pb-3">
              <div class="flex items-center gap-2">
                <span class="text-xl">🔢</span>
                <h2 class="text-xl font-black text-slate-900">
                  {{ isRTL ? '3. رموز التحقق والـ OTP' : '3. OTP & Passwordless Verification' }}
                </h2>
              </div>
              <p class="text-xs text-slate-500 font-medium mt-1">
                {{ isRTL ? 'نظام متكامل لتوليد رموز OTP وتأكيد عمليات التسجيل وتسجيل الدخول واسترجاع كلمة المرور للعملاء.' : 'Built-in OTP generation, expiry management, and verification for secure user onboarding and 2FA.' }}
              </p>
            </div>

            <div v-for="ep in otpEndpoints" :key="ep.id" :id="ep.id" class="scroll-mt-24">
              <EndpointCard :endpoint="ep" :api-key="apiKey" :base-url="baseUrl" />
            </div>
          </section>

          <!-- Category 4: Remote Device Pairing -->
          <section v-if="isAdmin" id="pairing-group" class="space-y-6">
            <div class="border-b border-slate-200/80 pb-3">
              <div class="flex items-center gap-2">
                <span class="text-xl">📲</span>
                <h2 class="text-xl font-black text-slate-900">
                  {{ isRTL ? '4. ربط الأجهزة عن بُعد (Remote Pairing QR)' : '4. Remote Device Pairing (QR Code for SaaS)' }}
                </h2>
              </div>
              <p class="text-xs text-slate-500 font-medium mt-1">
                {{ isRTL ? 'خاصية حصرية لمنصات الـ SaaS والشركات: اعرض QR Code داخل موقعك أو لوحة التحكم الخاصة بك ليمسحه عميلك ويربط هاتفه مباشرة!' : 'White-label QR pairing: render dynamic WhatsApp QR codes inside your SaaS portal or mobile app so users can link their devices directly.' }}
              </p>
            </div>

            <!-- Remote Pairing Tutorial Card -->
            <div class="bg-gradient-to-br from-indigo-50 to-white rounded-3xl border border-indigo-100 p-6 shadow-xs">
              <h3 class="text-sm font-black text-indigo-950 mb-3 flex items-center gap-2">
                <span>💡 {{ isRTL ? 'كيف يعمل الـ Remote Pairing في موقعك الخارجي؟' : 'How does Remote Pairing work in your SaaS?' }}</span>
              </h3>
              <ol class="space-y-2.5 text-xs text-slate-600 font-medium list-decimal list-inside pr-2 leading-relaxed">
                <template v-if="isRTL">
                  <li>من لوحة التحكم في صفحة مفاتيح API، تأكد من تفعيل خيار <strong class="text-indigo-700">السماح بربط الأجهزة عن بُعد (Allow Remote Pairing)</strong>.</li>
                  <li>يقوم خادمك باستدعاء مسار <code class="text-indigo-600 font-mono font-bold">POST /public/whatsapp/pairing-sessions</code>.</li>
                  <li>يُرجع لك النظام كود QR (نصي أو صورة)، تقوم بعرضه في صفحة موقعك للمستخدم ليمسحه من تطبيق الواتساب.</li>
                  <li>يقوم خادمك بعمل polling عبر <code class="text-indigo-600 font-mono font-bold">GET /public/whatsapp/pairing-sessions/{id}</code> لمعرفة متى أصبح متصلاً.</li>
                  <li>بمجرد الاتصال، يرجع لك <code class="text-indigo-600 font-mono font-bold">session_token</code> ورقم الهاتف، ويمكنك فوراً استخدامهما لإرسال الرسائل عبر تمرير معامل <code class="font-mono text-indigo-700">device</code>.</li>
                </template>
                <template v-else>
                  <li>From your Wavixa dashboard under API Keys, ensure <strong class="text-indigo-700">Allow Remote Pairing</strong> is enabled.</li>
                  <li>Your backend calls <code class="text-indigo-600 font-mono font-bold">POST /public/whatsapp/pairing-sessions</code>.</li>
                  <li>Render the returned QR code on your custom dashboard for the user to scan with WhatsApp.</li>
                  <li>Poll <code class="text-indigo-600 font-mono font-bold">GET /public/whatsapp/pairing-sessions/{id}</code> until the status changes to <strong class="text-emerald-600 font-bold">connected</strong>.</li>
                  <li>Use the returned <code class="text-indigo-600 font-mono font-bold">session_token</code> as the <code class="font-mono text-indigo-700">device</code> parameter in all messaging endpoints.</li>
                </template>
              </ol>
            </div>

            <div v-for="ep in pairingEndpoints" :key="ep.id" :id="ep.id" class="scroll-mt-24">
              <EndpointCard :endpoint="ep" :api-key="apiKey" :base-url="baseUrl" />
            </div>
          </section>

          <!-- Category 5: Official WhatsApp (Meta Cloud API) -->
          <section id="meta-group" class="space-y-6">
            <div class="border-b border-slate-200/80 pb-3">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xl">✅</span>
                <h2 class="text-xl font-black text-slate-900">
                  {{ isRTL ? '5. واتساب الرسمي — Meta Cloud API' : '5. Official WhatsApp — Meta Cloud API' }}
                </h2>
                <button
                  @click="downloadPostman"
                  class="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white text-[11px] font-black rounded-lg transition-all"
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0 0l-4-4m4 4l4-4" /></svg>
                  {{ isRTL ? 'تحميل Postman Collection' : 'Download Postman Collection' }}
                </button>
              </div>
              <p class="text-xs text-slate-500 font-medium mt-1">
                {{ isRTL
                  ? 'واجهة الواتساب الرسمية من ميتا — إرسال قوالب، حملات، وبطاقات تأكيد الطلبات. أنشئ مفتاحاً من /meta/connect واربطه برقم معين؛ المفتاح المربوط لا يشوف ولا يرسل إلا من رقمه. كل الردود JSON بصيغة { success, data, message }.'
                  : 'Meta\'s official WhatsApp interface — templates, bulk campaigns, and order-confirmation cards. Create a key at /meta/connect and bind it to a number; a bound key can only see and send from its own number. All responses are JSON shaped { success, data, message }.' }}
              </p>
            </div>

            <div v-for="ep in metaEndpoints" :key="ep.id" :id="ep.id" class="scroll-mt-24">
              <EndpointCard :endpoint="ep" :api-key="apiKey" :base-url="baseUrl" />
            </div>

            <!-- Outbound webhooks -->
            <div id="meta-webhooks" class="scroll-mt-24 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-xs space-y-5">
              <div class="flex items-center gap-2">
                <span class="text-xl">🔔</span>
                <h3 class="text-lg font-black text-slate-900">
                  {{ isRTL ? 'استقبال الأحداث لحظياً على سيرفرك' : 'Receive Real-Time Events on Your Server' }}
                </h3>
              </div>
              <p class="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                {{ isRTL
                  ? 'اضبط webhook_url على المفتاح (من /meta/connect أو /api-keys) وسنرسل لك POST موقّع بـ HMAC-SHA256 عند وصول رسالة أو تغيّر حالة التسليم. المفتاح المربوط برقم يستقبل أحداث رقمه فقط. أعد المحاولة حتى 5 مرات بفواصل متصاعدة (1د، 5د، 30د، 2س).'
                  : 'Set webhook_url on the key (from /meta/connect or /api-keys) and we will POST HMAC-SHA256-signed events for incoming messages and delivery status changes. A number-bound key only receives its own number\'s events. Retried up to 5 times with backoff (1m, 5m, 30m, 2h).' }}
              </p>

              <div class="grid md:grid-cols-2 gap-4">
                <div>
                  <h4 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-2">{{ isRTL ? 'الترويسات المرسلة' : 'Sent Headers' }}</h4>
                  <div class="bg-slate-950 rounded-2xl p-4 text-left" dir="ltr">
                    <pre class="text-xs font-mono text-emerald-400 leading-relaxed overflow-x-auto">X-Wavixa-Event: message.status
X-Wavixa-Delivery: 581
X-Wavixa-Signature: sha256=&lt;hmac&gt;
Content-Type: application/json</pre>
                  </div>
                </div>
                <div>
                  <h4 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-2">{{ isRTL ? 'الأحداث' : 'Events' }}</h4>
                  <div class="space-y-2 text-xs">
                    <div class="flex items-center gap-2 text-slate-700">
                      <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">message.received</code>
                      <span>{{ isRTL ? 'رسالة واردة من عميل' : 'Incoming customer message' }}</span>
                    </div>
                    <div class="flex items-center gap-2 text-slate-700">
                      <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">message.status</code>
                      <span>{{ isRTL ? 'تغيّر حالة التسليم (sent/delivered/read/failed)' : 'Delivery status change (sent/delivered/read/failed)' }}</span>
                    </div>
                    <div class="flex items-center gap-2 text-slate-700">
                      <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">webhook.test</code>
                      <span>{{ isRTL ? 'اختبار من لوحة التحكم' : 'Dashboard test ping' }}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h4 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-2">{{ isRTL ? 'شكل الحمولة (Payload)' : 'Payload Shape' }}</h4>
                <div class="bg-slate-950 rounded-2xl p-4 text-left" dir="ltr">
                  <pre class="text-xs font-mono text-emerald-400 leading-relaxed overflow-x-auto">{
  "id": "evt_9f2ka...",
  "event": "message.received",
  "created_at": "2026-12-15T10:22:00+00:00",
  "data": {
    "message_id": 4521,
    "wamid": "wamid.HBgM...",
    "from": "201012345678",
    "from_name": "Ahmed",
    "to": "+20 10 98503107",
    "phone_number_id": 65,
    "type": "text",
    "body": "السلام عليكم"
  }
}</pre>
                </div>
              </div>

              <div class="grid md:grid-cols-2 gap-4">
                <div>
                  <h4 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-2">{{ isRTL ? 'التحقق من التوقيع — PHP' : 'Verify the Signature — PHP' }}</h4>
                  <div class="bg-slate-950 rounded-2xl p-4 text-left" dir="ltr">
                    <pre class="text-[11px] font-mono text-sky-300 leading-relaxed overflow-x-auto">$body = file_get_contents('php://input');
$sig = $_SERVER['HTTP_X_WAVIXA_SIGNATURE'] ?? '';
$expected = 'sha256=' . hash_hmac('sha256', $body, $webhookSecret);
if (!hash_equals($expected, $sig)) {
    http_response_code(401); exit;
}</pre>
                  </div>
                </div>
                <div>
                  <h4 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-2">{{ isRTL ? 'التحقق من التوقيع — Node.js' : 'Verify the Signature — Node.js' }}</h4>
                  <div class="bg-slate-950 rounded-2xl p-4 text-left" dir="ltr">
                    <pre class="text-[11px] font-mono text-sky-300 leading-relaxed overflow-x-auto">const crypto = require('crypto');
const sig = req.headers['x-wavixa-signature'] || '';
const expected = 'sha256=' + crypto
  .createHmac('sha256', webhookSecret)
  .update(rawBody).digest('hex');
if (!crypto.timingSafeEqual(
      Buffer.from(expected), Buffer.from(sig)))
  return res.sendStatus(401);</pre>
                  </div>
                </div>
              </div>
              <p class="text-[11px] text-slate-400 font-bold">
                {{ isRTL ? 'السر (webhook_secret) يظهر مرة واحدة عند إنشاء/تعديل المفتاح — احفظه. رد على الطلب بـ 200 خلال 10 ثوانٍ وإلا نعدّه فشلاً ونحاول مجدداً.' : 'The webhook_secret is shown once on create/update — store it. Answer 200 within 10s or the delivery counts as failed and retries.' }}
              </p>
            </div>
          </section>

          <!-- Category 6: Scheduling & Delayed Messaging -->
          <section v-if="isAdmin" id="scheduling-section" class="scroll-mt-24 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-xs">
            <div class="flex items-center gap-2 mb-3">
              <span class="text-xl">⏱️</span>
              <h2 class="text-xl font-black text-slate-900">
                {{ isRTL ? '6. جدولة وتأخير إرسال الرسائل' : '6. Message Scheduling & Delays' }}
              </h2>
            </div>
            <p class="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed mb-6">
              {{ isRTL ? 'جميع مسارات الإرسال تدعم الجدولة المباشرة دون الحاجة لبرمجة Cron Jobs في موقعك. يكفي تمرير أحد المعاملين التاليين:' : 'All message sending endpoints support automated scheduling without external cron jobs. Simply pass either parameter:' }}
            </p>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              <div class="bg-slate-50 border border-slate-100 rounded-2xl p-4">
                <div class="flex items-center justify-between mb-2">
                  <span class="font-mono text-xs font-bold text-indigo-600" dir="ltr">scheduled_at</span>
                  <span class="text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded font-bold">ISO 8601 Date</span>
                </div>
                <p class="text-xs text-slate-600 mb-2">
                  {{ isRTL ? 'لتحديد وقت وتاريخ محدد في المستقبل للإرسال.' : 'Specify an exact future timestamp for message delivery.' }}
                </p>
                <div class="bg-slate-900 rounded-xl p-3 text-[11px] font-mono text-emerald-400" dir="ltr">
                  "scheduled_at": "2026-10-15T14:30:00Z"
                </div>
              </div>

              <div class="bg-slate-50 border border-slate-100 rounded-2xl p-4">
                <div class="flex items-center justify-between mb-2">
                  <span class="font-mono text-xs font-bold text-indigo-600" dir="ltr">delay_minutes</span>
                  <span class="text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded font-bold">{{ isRTL ? 'Integer (دقائق)' : 'Integer (minutes)' }}</span>
                </div>
                <p class="text-xs text-slate-600 mb-2">
                  {{ isRTL ? 'لتأخير إرسال الرسالة بعد عدد محدد من الدقائق (مثلاً بعد 60 دقيقة من الشراء).' : 'Delay sending by a specified number of minutes (e.g., 60 minutes after checkout).' }}
                </p>
                <div class="bg-slate-900 rounded-xl p-3 text-[11px] font-mono text-emerald-400" dir="ltr">
                  "delay_minutes": 60
                </div>
              </div>
            </div>
          </section>

          <!-- Category 6: Webhooks & Event Handling -->
          <section v-if="isAdmin" id="webhooks-section" class="scroll-mt-24 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-xs">
            <div class="flex items-center gap-2 mb-3">
              <span class="text-xl">🔔</span>
              <h2 class="text-xl font-black text-slate-900">
                {{ isRTL ? '7. خطافات الويب (Webhooks)' : '7. Real-Time Webhooks' }}
              </h2>
            </div>
            <p class="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed mb-6">
              {{ isRTL ? 'استقبل إشعارات فورية على خادمك عند حدوث أحداث على حسابك، مثل: استلام رسالة جديدة، تأكيد تسليم رسالة، أو انفصال جهاز.' : 'Receive instant HTTP POST callbacks on your server when messages are delivered, read, failed, or when devices connect or disconnect.' }}
            </p>

            <div class="space-y-4">
              <div class="bg-slate-50 border border-slate-100 rounded-2xl p-4">
                <h4 class="text-xs font-black text-slate-900 mb-2">
                  {{ isRTL ? 'الأحداث المدعومة (Events):' : 'Supported Events:' }}
                </h4>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div class="flex items-center gap-2 text-slate-700">
                    <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">message.sent</code>
                    <span>{{ isRTL ? 'تم إرسال الرسالة من الهاتف' : 'Message dispatched from device' }}</span>
                  </div>
                  <div class="flex items-center gap-2 text-slate-700">
                    <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">message.delivered</code>
                    <span>{{ isRTL ? 'تم تسليم الرسالة للعميل (صحين)' : 'Delivered to recipient' }}</span>
                  </div>
                  <div class="flex items-center gap-2 text-slate-700">
                    <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">message.failed</code>
                    <span>{{ isRTL ? 'فشل الإرسال (رقم خطأ أو غير مسجل)' : 'Delivery failed' }}</span>
                  </div>
                  <div class="flex items-center gap-2 text-slate-700">
                    <code class="font-mono text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded" dir="ltr">device.disconnected</code>
                    <span>{{ isRTL ? 'انفصال جلسة الواتساب' : 'Device disconnected' }}</span>
                  </div>
                </div>
              </div>

              <div>
                <h4 class="text-xs font-black text-slate-400 uppercase tracking-wider mb-2">
                  {{ isRTL ? 'شكل البيانات المرسلة لخادمك (Webhook Payload Example)' : 'Webhook Payload Example' }}
                </h4>
                <div class="bg-slate-950 rounded-2xl p-4 text-left" dir="ltr">
                  <pre class="text-xs font-mono text-emerald-400 leading-relaxed overflow-x-auto">{
  "event": "message.delivered",
  "timestamp": "2026-09-08T12:00:00Z",
  "data": {
    "message_id": 1248,
    "to": "+201012345678",
    "status": "delivered"
  }
}</pre>
                </div>
              </div>
            </div>
          </section>

          <!-- Category 7: Full SDK & Integration Guides -->
          <section id="sdks" class="scroll-mt-24 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-xs">
            <div class="flex items-center gap-2 mb-3">
              <span class="text-xl">💻</span>
              <h2 class="text-xl font-black text-slate-900">
                {{ isRTL ? '8. أمثلة كاملة بلغات البرمجة (Ready Code Snippets)' : '8. Ready Code SDKs & Examples' }}
              </h2>
            </div>
            <p class="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed mb-6">
              {{ isRTL ? 'انسخ الكود بالكامل مباشرة وضعه في مشروعك (Laravel, Node.js, Python) لبدء الإرسال فوراً:' : 'Copy and paste complete production-ready code examples directly into your application:' }}
            </p>

            <div class="space-y-6">
              <!-- Laravel / PHP Example -->
              <div class="border border-slate-200 rounded-2xl overflow-hidden">
                <div class="bg-slate-100 px-5 py-3 flex items-center justify-between border-b border-slate-200">
                  <span class="text-xs font-black text-slate-800">🐘 PHP / Laravel (Http Client)</span>
                  <span class="text-[10px] font-mono text-slate-500">PHP 8+</span>
                </div>
                <div class="bg-slate-950 p-5 text-left" dir="ltr">
                  <pre class="text-xs font-mono text-indigo-300 leading-relaxed overflow-x-auto">use Illuminate\Support\Facades\Http;

$response = Http::withHeaders([
    'X-API-Key' => '{{ apiKey || "YOUR_API_KEY" }}',
    'Accept' => 'application/json',
])->post('{{ baseUrl }}/public/meta/send-template', [
    'to' => '201012345678',
    'template' => 'order_confirm',
    'variables' => ['أحمد', '95412'],
]);

if ($response->successful()) {
    $result = $response->json();
    // Message Queued & Dispatched Successfully!
}</pre>
                </div>
              </div>

              <!-- Node.js / Express Example -->
              <div class="border border-slate-200 rounded-2xl overflow-hidden">
                <div class="bg-slate-100 px-5 py-3 flex items-center justify-between border-b border-slate-200">
                  <span class="text-xs font-black text-slate-800">⚡ Node.js / TypeScript (Axios / Fetch)</span>
                  <span class="text-[10px] font-mono text-slate-500">Node 18+</span>
                </div>
                <div class="bg-slate-950 p-5 text-left" dir="ltr">
                  <pre class="text-xs font-mono text-emerald-300 leading-relaxed overflow-x-auto">import axios from 'axios';

async function sendWhatsApp(to, message) {
  try {
    const res = await axios.post('{{ baseUrl }}/public/meta/send-template', {
      to: to,
      template: 'order_confirm',
      variables: [message]
    }, {
      headers: {
        'X-API-Key': '{{ apiKey || "YOUR_API_KEY" }}',
        'Content-Type': 'application/json'
      }
    });

    console.log('Sent:', res.data);
    return res.data;
  } catch (err) {
    console.error('Error:', err.response?.data || err.message);
  }
}</pre>
                </div>
              </div>

              <!-- Python Example -->
              <div class="border border-slate-200 rounded-2xl overflow-hidden">
                <div class="bg-slate-100 px-5 py-3 flex items-center justify-between border-b border-slate-200">
                  <span class="text-xs font-black text-slate-800">🐍 Python (Requests)</span>
                  <span class="text-[10px] font-mono text-slate-500">Python 3.8+</span>
                </div>
                <div class="bg-slate-950 p-5 text-left" dir="ltr">
                  <pre class="text-xs font-mono text-yellow-300 leading-relaxed overflow-x-auto">import requests

url = "{{ baseUrl }}/public/meta/send-template"
headers = {
    "X-API-Key": "{{ apiKey || "YOUR_API_KEY" }}",
    "Content-Type": "application/json",
    "Accept": "application/json"
}
payload = {
    "to": "201012345678",
    "template": "order_confirm",
    "variables": ["أحمد", "95412"]
}

response = requests.post(url, headers=headers, json=payload)
print(response.json())</pre>
                </div>
              </div>
            </div>
          </section>

          <!-- Category 8: Error Codes & Troubleshooting -->
          <section id="troubleshooting" class="scroll-mt-24 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-xs">
            <div class="flex items-center gap-2 mb-3">
              <span class="text-xl">⚠️</span>
              <h2 class="text-xl font-black text-slate-900">
                {{ isRTL ? '9. رموز الأخطاء والحلول السريعة' : '9. HTTP Status Codes & Troubleshooting' }}
              </h2>
            </div>
            <p class="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed mb-6">
              {{ isRTL ? 'جميع الأخطاء مصحوبة برسائل واضحة وكود HTTP قياسي لتسهيل معالجتها برمجياً:' : 'All API errors return standardized HTTP status codes with detailed JSON error messages:' }}
            </p>

            <div class="overflow-x-auto border border-slate-100 rounded-2xl">
              <table class="w-full text-xs" :class="isRTL ? 'text-right' : 'text-left'">
                <thead class="bg-slate-50/70 border-b border-slate-100">
                  <tr>
                    <th class="px-5 py-3.5 font-bold text-slate-500">{{ isRTL ? 'رمز HTTP' : 'HTTP Code' }}</th>
                    <th class="px-5 py-3.5 font-bold text-slate-500">{{ isRTL ? 'المعنى' : 'Meaning' }}</th>
                    <th class="px-5 py-3.5 font-bold text-slate-500">{{ isRTL ? 'السبب وطريقة الحل' : 'Cause & Resolution' }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 font-medium text-slate-700">
                  <tr class="hover:bg-slate-50/50">
                    <td class="px-5 py-4 font-mono font-bold text-rose-600" dir="ltr">401 Unauthorized</td>
                    <td class="px-5 py-4 font-bold">{{ isRTL ? 'مفتاح API غير صالح' : 'Invalid API Key' }}</td>
                    <td class="px-5 py-4 text-slate-500">{{ isRTL ? 'تأكد من تمرير X-API-Key صحيح وأن المفتاح مفعل في لوحة التحكم.' : 'Ensure you pass a valid active X-API-Key header generated from your dashboard.' }}</td>
                  </tr>
                  <tr class="hover:bg-slate-50/50">
                    <td class="px-5 py-4 font-mono font-bold text-amber-600" dir="ltr">400 Bad Request</td>
                    <td class="px-5 py-4 font-bold">{{ isRTL ? 'الواتساب غير متصل' : 'WhatsApp Disconnected' }}</td>
                    <td class="px-5 py-4 text-slate-500">{{ isRTL ? 'رقم WhatsApp الرسمي غير متصل حالياً، ادخل إلى صفحة ربط Meta وتحقق من حالة الرقم والحساب.' : 'No active official WhatsApp number was found. Open Meta Connect and verify the number and account status.' }}</td>
                  </tr>
                  <tr class="hover:bg-slate-50/50">
                    <td class="px-5 py-4 font-mono font-bold text-amber-600" dir="ltr">403 Forbidden</td>
                    <td class="px-5 py-4 font-bold">{{ isRTL ? 'الاشتراك أو الرصيد' : 'Subscription or Balance' }}</td>
                    <td class="px-5 py-4 text-slate-500">{{ isRTL ? 'إما أن العملية تتطلب اشتراكاً نشطاً، أو أن رصيد رسائل Meta في المحفظة غير كافٍ. راجع صفحة الاشتراك أو اطلب شحن الرصيد.' : 'Either the operation requires an active subscription, or your Meta message wallet balance is insufficient. Review the subscription page or request a balance recharge.' }}</td>
                  </tr>
                  <tr class="hover:bg-slate-50/50">
                    <td class="px-5 py-4 font-mono font-bold text-sky-600" dir="ltr">422 Unprocessable</td>
                    <td class="px-5 py-4 font-bold">{{ isRTL ? 'معاملات ناقصة أو غير صحيحة' : 'Validation Error' }}</td>
                    <td class="px-5 py-4 text-slate-500">{{ isRTL ? 'تأكد من إرسال رقم الهاتف بصيغة دولية صحيحة (مثل +201012345678) ونص الرسالة.' : 'Invalid parameters provided. Ensure the phone number includes the international country code.' }}</td>
                  </tr>
                  <tr class="hover:bg-slate-50/50">
                    <td class="px-5 py-4 font-mono font-bold text-purple-600" dir="ltr">429 Rate Limited</td>
                    <td class="px-5 py-4 font-bold">{{ isRTL ? 'تجاوز الحد المسموح في الدقيقة' : 'Rate Limit Exceeded' }}</td>
                    <td class="px-5 py-4 text-slate-500">{{ isRTL ? 'تم إرسال عدد طلبات أعلى من المعدل المسموح في الدقيقة، انتظر لحظات وأعد الإرسال.' : 'Too many requests sent in a short window. Throttle requests or implement queuing.' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

        </main>
      </div>

    </div>

    <!-- Footer -->
    <footer class="bg-white border-t border-slate-200/80 py-8 mt-20 text-center text-xs text-slate-500">
      <div class="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div class="flex items-center gap-2">
          <img :src="logo" alt="Wavixa" class="h-5 w-auto" />
          <span class="font-bold text-slate-700">Wavixa API Integration Platform</span>
        </div>
        <div class="flex items-center gap-6 font-medium">
          <router-link to="/pricing" class="hover:text-slate-900 transition-colors">{{ isRTL ? 'الأسعار والباقات' : 'Pricing' }}</router-link>
          <router-link to="/login" class="hover:text-slate-900 transition-colors">{{ isRTL ? 'تسجيل الدخول' : 'Log In' }}</router-link>
          <router-link to="/register" class="hover:text-slate-900 transition-colors">{{ isRTL ? 'إنشاء حساب' : 'Register' }}</router-link>
        </div>
      </div>
    </footer>

  </div>
</template>

<script>
import { ref, computed, onMounted } from 'vue';
import auth from '@/services/auth';
import logo from '@/assets/logo.png';
import EndpointCard from '@/components/docs/EndpointCard.vue';
import LanguageSwitcher from '@/components/LanguageSwitcher.vue';
import { isRTL } from '@/i18n';

export default {
  name: 'ApiDocs',
  components: {
    EndpointCard,
    LanguageSwitcher,
  },
  setup() {
    const isAuthenticated = ref(auth.isAuthenticated());
    const isAdmin = computed(() => auth.getUser()?.is_admin === true);
    const apiKey = ref('');
    const searchQuery = ref('');
    const activeSection = ref('quickstart');

    const origin = window.location.origin || 'https://wavixa.net';
    const baseUrl = `${origin}/api`;

    const scrollTo = (id) => {
      activeSection.value = id;
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };

    const allCategories = [
      {
        id: 'cat-status',
        title_ar: 'الفحص والتشخيص',
        title_en: 'Status & Health',
        icon: '⚡',
        items: [
          { id: 'check-api-key', title_ar: 'فحص صلاحية المفتاح والرصيد', title_en: 'Validate API Key & Account Balance' },
          { id: 'check-whatsapp-status', title_ar: 'فحص حالة جهاز الواتساب', title_en: 'Check WhatsApp Connection Status' },
          { id: 'check-queue-status', title_ar: 'فحص طابور الرسائل', title_en: 'Check Message Queue Status' },
        ],
      },
      {
        id: 'cat-messages',
        title_ar: 'إرسال الرسائل',
        title_en: 'Messaging & Media',
        icon: '💬',
        items: [
          { id: 'send-text-message', title_ar: 'إرسال رسالة نصية', title_en: 'Send Text Message' },
          { id: 'get-message-status', title_ar: 'الاستعلام عن حالة رسالة بالـ ID', title_en: 'Get Message Status by ID' },
          { id: 'send-image-message', title_ar: 'إرسال صورة (Image)', title_en: 'Send Image' },
          { id: 'send-file-message', title_ar: 'إرسال ملف/مستند (Document)', title_en: 'Send Document (PDF)' },
          { id: 'send-video-message', title_ar: 'إرسال مقطع فيديو (Video)', title_en: 'Send Video' },
          { id: 'send-voice-message', title_ar: 'إرسال رسالة صوتية (Voice)', title_en: 'Send Voice Message' },
          { id: 'send-location-message', title_ar: 'إرسال موقع جغرافي (Location)', title_en: 'Send Location' },
          { id: 'send-contact-message', title_ar: 'إرسال جهة اتصال (Contact)', title_en: 'Send Contact Card' },
        ],
      },
      {
        id: 'cat-otp',
        title_ar: 'رموز التحقق OTP',
        title_en: 'OTP Verification',
        icon: '🔢',
        items: [
          { id: 'send-otp-code', title_ar: 'توليد وإرسال رمز OTP', title_en: 'Send OTP Code' },
          { id: 'verify-otp-code', title_ar: 'التحقق من صحة OTP', title_en: 'Verify OTP Code' },
        ],
      },
      {
        id: 'cat-pairing',
        title_ar: 'ربط الأجهزة عن بُعد',
        title_en: 'Remote Device Pairing',
        icon: '📲',
        items: [
          { id: 'create-pairing-session', title_ar: 'إنشاء جلسة QR Pairing', title_en: 'Create Pairing Session' },
          { id: 'get-pairing-status', title_ar: 'جلب حالة الـ QR والاتصال', title_en: 'Check Pairing Status' },
          { id: 'delete-pairing-session', title_ar: 'حذف/فصل جلسة الـ QR', title_en: 'Delete Pairing Session' },
        ],
      },
      {
        id: 'cat-meta',
        title_ar: 'واتساب الرسمي (Meta Cloud API)',
        title_en: 'Official WhatsApp (Meta Cloud API)',
        icon: '✅',
        items: [
          { id: 'meta-numbers', title_ar: 'الأرقام المتصلة', title_en: 'List Connected Numbers' },
          { id: 'meta-templates', title_ar: 'القوالب المعتمدة', title_en: 'List Templates' },
          { id: 'meta-usage', title_ar: 'تقرير الاستهلاك والفواتير', title_en: 'Usage & Billing Report' },
          { id: 'meta-send-message', title_ar: 'إرسال رسالة نصية', title_en: 'Send Text Message' },
          { id: 'meta-send-template', title_ar: 'إرسال قالب معتمد', title_en: 'Send Template Message' },
          { id: 'meta-send-bulk', title_ar: 'حملة إرسال جماعي', title_en: 'Bulk Campaign Send' },
          { id: 'meta-send-order-confirmation', title_ar: 'بطاقة تأكيد طلب', title_en: 'Order Confirmation Card' },
          { id: 'meta-order-status', title_ar: 'حالة تأكيد الطلب', title_en: 'Order Confirmation Status' },
          { id: 'meta-campaign-status', title_ar: 'حالة الحملة', title_en: 'Campaign Status' },
          { id: 'meta-message-status', title_ar: 'حالة الرسالة', title_en: 'Message Status' },
          { id: 'meta-webhooks', title_ar: 'استقبال الأحداث (Webhooks)', title_en: 'Inbound Event Webhooks' },
          { id: 'meta-partner-create', title_ar: 'ربط العملاء: إنشاء رابط', title_en: 'Client Onboarding Link' },
          { id: 'meta-partner-status', title_ar: 'ربط العملاء: متابعة الجلسة', title_en: 'Client Onboarding Status' },
          { id: 'meta-partner-cancel', title_ar: 'ربط العملاء: إلغاء رابط', title_en: 'Cancel Client Link' },
        ],
      },
    ];

    const categories = computed(() => isAdmin.value
      ? allCategories
      : allCategories.filter((cat) => cat.id === 'cat-meta'));

    // Status Endpoints
    const statusEndpoints = [
      {
        id: 'check-api-key',
        title_ar: 'التحقق من صحة مفتاح API والرصيد',
        title_en: 'Validate API Key & Account Info',
        method: 'GET',
        url: '/public/status',
        badge_ar: 'تشخيص',
        badge_en: 'Diagnostic',
        description_ar: 'استخدم هذا المسار للتأكد من أن مفتاح API يعمل بصورة صحيحة وجلب معلومات الحساب.',
        description_en: 'Verify your API key is valid and retrieve account details, remaining balance, and usage statistics.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Accept', value: 'application/json', required: true },
        ],
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          message: 'API key is valid',
          data: {
            user: {
              id: 42,
              name: 'John Doe',
              email: 'john@example.com',
            },
            key_name: 'Production Server Key',
            requests_count: 1420,
            last_used_at: '2026-09-08T10:15:00Z',
          },
        },
        errors: [
          { status: 401, message_ar: 'مفتاح API غير صالح أو غير موجود', message_en: 'Invalid or missing API key' },
        ],
      },
      {
        id: 'check-whatsapp-status',
        title_ar: 'فحص حالة اتصال جهاز WhatsApp',
        title_en: 'Check WhatsApp Device Connection',
        method: 'GET',
        url: '/public/whatsapp/status',
        badge_ar: 'اتصال',
        badge_en: 'Connection',
        description_ar: 'فحص ما إذا كان هاتف الواتساب متصلاً وجاهزاً لإرسال الرسائل.',
        description_en: 'Verify if your linked WhatsApp device is currently online and ready to dispatch messages.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Accept', value: 'application/json', required: true },
        ],
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: {
            whatsapp_status: 'connected',
            phone_number: '+201012345678',
            connected_at: '2026-09-08T08:00:00Z',
          },
        },
        errors: [
          { status: 401, message_ar: 'مفتاح API غير صالح', message_en: 'Invalid API key' },
        ],
      },
      {
        id: 'check-queue-status',
        title_ar: 'فحص حالة طابور الرسائل (Queue Status)',
        title_en: 'Check Message Queue Status',
        method: 'GET',
        url: '/public/whatsapp/queue-status',
        badge_ar: 'طوابير',
        badge_en: 'Queue',
        description_ar: 'استعلم عن عدد الرسائل في قائمة الانتظار، الرسائل المجدولة، والرسائل المعالجة.',
        description_en: 'Retrieve real-time metrics on pending, processing, and scheduled messages in your queue.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Accept', value: 'application/json', required: true },
        ],
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: {
            pending: 3,
            processing: 1,
            scheduled: 12,
            failed_today: 0,
          },
        },
        errors: [
          { status: 401, message_ar: 'مفتاح API غير صالح', message_en: 'Invalid API key' },
        ],
      },
    ];

    // Messaging Endpoints
    const messagingEndpoints = [
      {
        id: 'send-text-message',
        title_ar: 'إرسال رسالة نصية (Text Message)',
        title_en: 'Send Text Message',
        method: 'POST',
        url: '/public/whatsapp/send-message',
        badge_ar: 'الأساسي والأكثر استخداماً',
        badge_en: 'Primary Endpoint',
        description_ar: 'إرسال رسالة نصية عادية مع دعم الإيموجي والتنسيقات والروابط والجدولة.',
        description_en: 'Send standard text messages with emoji support, formatting, dynamic link tracking, and scheduling capabilities.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم مسبوقاً بكود الدولة (مثال: +201012345678)', description_en: 'Recipient phone number with country code (e.g. +201012345678)', placeholder: '+201012345678' },
          { name: 'message', type: 'string', required: true, description_ar: 'نص الرسالة المراد إرسالها للعميل', description_en: 'The text content to be delivered', placeholder: 'Hello from Wavixa!' },
          { name: 'device', type: 'string', required: false, description_ar: 'معرف الجلسة session_token أو رقم الهاتف لاختيار جهاز معين (اختياري)', description_en: 'Optional session_token or sender phone number to route through a specific device' },
          { name: 'scheduled_at', type: 'string', required: false, description_ar: 'تاريخ الإرسال المستقبلي بتنسيق ISO 8601 (اختياري)', description_en: 'Future UTC timestamp in ISO 8601 format' },
          { name: 'delay_minutes', type: 'integer', required: false, description_ar: 'تأخير الإرسال بعد عدد دقائق معين (اختياري)', description_en: 'Delay sending by N minutes' },
        ],
        requestExample: {
          to: '+201012345678',
          message: 'Hello! Your order #95412 has been confirmed successfully 🚀',
        },
        responseExample: {
          success: true,
          message: 'Message queued successfully',
          data: {
            message_id: 8492,
            to: '+201012345678',
            status: 'queued',
            queued_at: '2026-09-08T12:00:00Z',
          },
        },
        errors: [
          { status: 400, message_ar: 'WhatsApp غير متصل حالياً', message_en: 'WhatsApp device is not connected' },
          { status: 403, message_ar: 'نفاد رصيد الرسائل المتبقي في باقتك', message_en: 'No remaining message credits' },
          { status: 422, message_ar: 'رقم الهاتف أو نص الرسالة غير مدخل', message_en: 'Missing required parameters (to or message)' },
        ],
        note_ar: 'يمكنك إرسال رسائل متعددة وسيقوم النظام بتنظيمها في طابور إرسال ذكي. هذه الواجهة legacy ومتاحة لمديري المنصة فقط.',
        note_en: 'Messages are automatically queued and paced with smart delivery. This legacy interface is available to platform administrators only.',
      },
      {
        id: 'get-message-status',
        title_ar: 'الاستعلام عن حالة إرسال الرسالة (Message Status by ID)',
        title_en: 'Get Message Delivery Status by ID',
        method: 'GET',
        url: '/public/whatsapp/message-status/8492',
        badge_ar: 'استعلام وتتبع',
        badge_en: 'Tracking & Status',
        description_ar: 'استعلم برمجياً عن حالة أي رسالة أرسلتها بواسطة message_id لمعرفة هل هي queued، sent، delivered، أو failed.',
        description_en: 'Query the delivery status of any sent message using its message_id to determine if it is queued, sent, delivered, or failed.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Accept', value: 'application/json', required: true },
        ],
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: {
            message_id: 8492,
            status: 'sent',
            to: '+201012345678',
            from: '+201035649873',
            message_type: 'text',
            message: 'Hello! Your order #95412 has been confirmed successfully 🚀',
            error_message: null,
            sent_at: '2026-09-08T00:30:02Z',
            delivered_at: '2026-09-08T00:30:05Z',
            failed_at: null,
          },
        },
        errors: [
          { status: 404, message_ar: 'الرسالة غير موجودة أو تخص حساباً آخر', message_en: 'Message not found' },
        ],
        note_ar: 'تتغير الحالة إلى sent خلال 1 إلى 3 ثوانٍ من الإرسال. كما يمكنك أيضاً استخدام Webhooks لاستقبال إشعار فوري message.sent عند الإرسال.',
        note_en: 'Status updates to sent within 1 to 3 seconds. Alternatively, configure webhooks to receive instant callbacks on message.sent.',
      },
      {
        id: 'send-image-message',
        title_ar: 'إرسال صورة (Image Message)',
        title_en: 'Send Image Message',
        method: 'POST',
        url: '/public/whatsapp/send-image',
        badge_ar: 'وسائط',
        badge_en: 'Media',
        description_ar: 'إرسال صورة (PNG, JPG, WEBP) عبر رابط URL مباشر مع نص توضيحي (Caption).',
        description_en: 'Send images (PNG, JPG, WEBP) via a direct public URL with an optional caption.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم بكود الدولة', description_en: 'Recipient phone number with country code', placeholder: '+201012345678' },
          { name: 'image_url', type: 'string', required: true, description_ar: 'رابط مباشر للصورة المراد إرسالها', description_en: 'Direct publicly accessible image URL', placeholder: 'https://example.com/invoice.jpg' },
          { name: 'caption', type: 'string', required: false, description_ar: 'النص التوضيحي المصاحب للصورة', description_en: 'Optional caption accompanying the image' },
          { name: 'device', type: 'string', required: false, description_ar: 'معرف الجهاز المراد الإرسال منه (اختياري)', description_en: 'Optional device identifier' },
        ],
        requestExample: {
          to: '+201012345678',
          image_url: 'https://images.unsplash.com/photo-1579546929518-9e396f3cc809?w=800',
          caption: 'Check out our special deal for today! 🎉',
        },
        responseExample: {
          success: true,
          message: 'Image queued successfully',
          data: {
            message_id: 8493,
            message_type: 'image',
            status: 'queued',
          },
        },
        errors: [
          { status: 400, message_ar: 'فشل تحميل الصورة أو الواتساب غير متصل', message_en: 'Failed to download image or WhatsApp disconnected' },
        ],
      },
      {
        id: 'send-file-message',
        title_ar: 'إرسال ملف ومستند (PDF / Document)',
        title_en: 'Send Document (PDF / Office / ZIP)',
        method: 'POST',
        url: '/public/whatsapp/send-file',
        badge_ar: 'مستندات',
        badge_en: 'Documents',
        description_ar: 'إرسال ملفات PDF، فواتير إلكترونية، مستندات Word، Excel، أو ZIP للعميل مباشرة.',
        description_en: 'Send PDF invoices, contracts, Word documents, Excel spreadsheets, or ZIP archives directly.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم بكود الدولة', description_en: 'Recipient phone number', placeholder: '+201012345678' },
          { name: 'file_url', type: 'string', required: true, description_ar: 'رابط مباشر للملف المرفق', description_en: 'Direct URL to download the document', placeholder: 'https://example.com/invoice.pdf' },
          { name: 'filename', type: 'string', required: false, description_ar: 'اسم الملف الذي سيظهر للعميل (مثال: invoice_9012.pdf)', description_en: 'Filename shown on WhatsApp (e.g. invoice_9012.pdf)' },
          { name: 'caption', type: 'string', required: false, description_ar: 'نص إضافي مع الملف', description_en: 'Optional caption text' },
        ],
        requestExample: {
          to: '+201012345678',
          file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
          filename: 'Invoice_9012.pdf',
          caption: 'Please find your invoice attached.',
        },
        responseExample: {
          success: true,
          message: 'Document queued successfully',
          data: {
            message_id: 8494,
            message_type: 'document',
            status: 'queued',
          },
        },
        errors: [
          { status: 400, message_ar: 'الملف غير صالح أو تعذر الوصول للرابط', message_en: 'Invalid document or inaccessible URL' },
        ],
      },
      {
        id: 'send-video-message',
        title_ar: 'إرسال مقطع فيديو (Video Message)',
        title_en: 'Send Video Message',
        method: 'POST',
        url: '/public/whatsapp/send-video',
        badge_ar: 'فيديو',
        badge_en: 'Video',
        description_ar: 'إرسال مقطع فيديو بصيغة MP4 مع كابشن توضيحي.',
        description_en: 'Send MP4 video clips with optional caption text.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم', description_en: 'Recipient phone number', placeholder: '+201012345678' },
          { name: 'video_url', type: 'string', required: true, description_ar: 'رابط ملف الفيديو المباشر (MP4)', description_en: 'Direct MP4 video URL', placeholder: 'https://example.com/demo.mp4' },
          { name: 'caption', type: 'string', required: false, description_ar: 'النص التوضيحي للفيديو', description_en: 'Optional video caption' },
        ],
        requestExample: {
          to: '+201012345678',
          video_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
          caption: 'Watch the quick product tutorial 🎥',
        },
        responseExample: {
          success: true,
          data: { message_id: 8495, message_type: 'video', status: 'queued' },
        },
        errors: [{ status: 400, message_ar: 'فشل إرسال الفيديو', message_en: 'Failed to send video' }],
      },
      {
        id: 'send-voice-message',
        title_ar: 'إرسال رسالة صوتية (Voice / Audio)',
        title_en: 'Send Voice Note (PTT / Audio)',
        method: 'POST',
        url: '/public/whatsapp/send-voice',
        badge_ar: 'صوت',
        badge_en: 'Audio',
        description_ar: 'إرسال ملف صوتي يتم تشغيله كرسالة صوتية (PTT) على الواتساب.',
        description_en: 'Send an audio file that plays as a native Push-to-Talk (PTT) voice note.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم', description_en: 'Recipient phone number', placeholder: '+201012345678' },
          { name: 'audio_url', type: 'string', required: true, description_ar: 'رابط ملف الصوت (MP3, OGG, WAV)', description_en: 'Direct audio URL (MP3, OGG, WAV)', placeholder: 'https://example.com/greeting.mp3' },
        ],
        requestExample: {
          to: '+201012345678',
          audio_url: 'https://example.com/audio/greeting.mp3',
        },
        responseExample: {
          success: true,
          data: { message_id: 8496, message_type: 'voice', status: 'queued' },
        },
        errors: [{ status: 400, message_ar: 'فشل إرسال الصوت', message_en: 'Failed to send audio' }],
      },
      {
        id: 'send-location-message',
        title_ar: 'إرسال موقع جغرافي (Location Message)',
        title_en: 'Send GPS Location Pin',
        method: 'POST',
        url: '/public/whatsapp/send-location',
        badge_ar: 'موقع',
        badge_en: 'Location',
        description_ar: 'إرسال موقع على خريطة GPS يفتح مباشرة في Google Maps أو WhatsApp.',
        description_en: 'Send an interactive map location pin that opens directly in Google Maps.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم', description_en: 'Recipient phone number', placeholder: '+201012345678' },
          { name: 'latitude', type: 'number', required: true, description_ar: 'خط العرض (مثال: 30.0444)', description_en: 'Latitude coordinate (e.g. 30.0444)', placeholder: '30.0444' },
          { name: 'longitude', type: 'number', required: true, description_ar: 'خط الطول (مثال: 31.2357)', description_en: 'Longitude coordinate (e.g. 31.2357)', placeholder: '31.2357' },
          { name: 'name', type: 'string', required: false, description_ar: 'اسم المكان (مثال: المقر الرئيسي لشركة Wavixa)', description_en: 'Location venue name' },
          { name: 'address', type: 'string', required: false, description_ar: 'العنوان التفصيلي', description_en: 'Detailed address string' },
        ],
        requestExample: {
          to: '+201012345678',
          latitude: 30.0444,
          longitude: 31.2357,
          name: 'Wavixa HQ',
          address: 'Downtown, Cairo, Egypt',
        },
        responseExample: {
          success: true,
          data: { message_id: 8497, message_type: 'location', status: 'queued' },
        },
        errors: [{ status: 400, message_ar: 'إحداثيات غير صحيحة', message_en: 'Invalid coordinates' }],
      },
      {
        id: 'send-contact-message',
        title_ar: 'إرسال جهة اتصال (Contact Card)',
        title_en: 'Send Contact Card (vCard)',
        method: 'POST',
        url: '/public/whatsapp/send-contact',
        badge_ar: 'جهات اتصال',
        badge_en: 'Contacts',
        description_ar: 'إرسال بطاقة جهة اتصال يمكن للعميل حفظها في هاتفه بضغطة واحدة.',
        description_en: 'Send contact cards that recipients can save to their address book with one tap.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم', description_en: 'Recipient phone number', placeholder: '+201012345678' },
          { name: 'contact_name', type: 'string', required: true, description_ar: 'اسم جهة الاتصال', description_en: 'Contact display name' },
          { name: 'contact_phone', type: 'string', required: true, description_ar: 'رقم الهاتف لجهة الاتصال', description_en: 'Contact phone number' },
        ],
        requestExample: {
          to: '+201012345678',
          contact_name: 'Wavixa Support Team',
          contact_phone: '+201035649873',
        },
        responseExample: {
          success: true,
          data: { message_id: 8498, message_type: 'contact', status: 'queued' },
        },
        errors: [{ status: 400, message_ar: 'فشل إرسال جهة الاتصال', message_en: 'Failed to send contact card' }],
      },
    ];

    // OTP Endpoints
    const otpEndpoints = [
      {
        id: 'send-otp-code',
        title_ar: 'توليد وإرسال رمز التحقق (Send OTP)',
        title_en: 'Generate & Send OTP Verification Code',
        method: 'POST',
        url: '/public/whatsapp/send-otp',
        badge_ar: 'أمان وتحقق',
        badge_en: 'Security & 2FA',
        description_ar: 'توليد كود OTP سري وإرساله للمستخدم مع تحديد مدة الصلاحية بالدقائق وتخصيص نص الرسالة.',
        description_en: 'Generate a secure OTP, customize the message template, and set TTL expiry in minutes.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم هاتف المستلم بكود الدولة', description_en: 'Recipient phone number with country code', placeholder: '+201012345678' },
          { name: 'code', type: 'string', required: false, description_ar: 'كود مخصص ترغب بإرساله (إذا ترك فارغاً سيتم توليد كود عشوائي تلقائياً من 6 أرقام)', description_en: 'Custom code (random 6-digit generated automatically if omitted)' },
          { name: 'expiry_minutes', type: 'integer', required: false, description_ar: 'مدة صلاحية الكود بالدقائق (الافتراضي: 10 دقائق)', description_en: 'Code validity lifetime in minutes (default: 10)' },
          { name: 'template', type: 'string', required: false, description_ar: 'قالب الرسالة مع استخدام المتغير {code} (مثال: كود تفعيل حسابك هو {code})', description_en: 'Custom message template with {code} placeholder' },
        ],
        requestExample: {
          to: '+201012345678',
          expiry_minutes: 5,
          template: 'Your verification code is: {code}. Valid for 5 minutes. Do not share it.',
        },
        responseExample: {
          success: true,
          message: 'OTP sent successfully',
          data: {
            to: '+201012345678',
            expires_at: '2026-09-08T12:05:00Z',
          },
        },
        errors: [
          { status: 400, message_ar: 'فشل إرسال OTP أو الواتساب غير متصل', message_en: 'Failed to send OTP or WhatsApp offline' },
        ],
      },
      {
        id: 'verify-otp-code',
        title_ar: 'التحقق من صحة كود OTP (Verify OTP)',
        title_en: 'Verify OTP Code',
        method: 'POST',
        url: '/public/whatsapp/verify-otp',
        badge_ar: 'تحقق',
        badge_en: 'Verification',
        description_ar: 'فحص الكود الذي أدخله المستخدم والتأكد من مطابقته وصلاحيته الزمنية.',
        description_en: 'Validate the code entered by the user against the database and check its validity window.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم الهاتف المراد التحقق منه', description_en: 'Phone number to verify', placeholder: '+201012345678' },
          { name: 'code', type: 'string', required: true, description_ar: 'الكود المكون من 6 أرقام الذي أدخله المستخدم', description_en: 'The code provided by the user', placeholder: '482910' },
        ],
        requestExample: {
          to: '+201012345678',
          code: '482910',
        },
        responseExample: {
          success: true,
          message: 'OTP verified successfully',
          data: {
            verified: true,
            verified_at: '2026-09-08T12:02:15Z',
          },
        },
        errors: [
          { status: 400, message_ar: 'كود غير صحيح أو منتهي الصلاحية', message_en: 'Invalid or expired OTP code' },
        ],
      },
    ];

    // Remote Pairing Endpoints
    const pairingEndpoints = [
      {
        id: 'create-pairing-session',
        title_ar: 'إنشاء جلسة ربط عن بُعد (Create Remote Pairing Session)',
        title_en: 'Create Remote Pairing Session',
        method: 'POST',
        url: '/public/whatsapp/pairing-sessions',
        badge_ar: 'SaaS & Integrations',
        badge_en: 'SaaS & Integrations',
        description_ar: 'إنشاء جلسة جديدة لتوليد QR Code يمكن عرضه في موقع خارجي ليقوم العميل بمسحه من هاتفه.',
        description_en: 'Initiate a new QR pairing session to render WhatsApp QR codes inside your external platform.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'device_name', type: 'string', required: false, description_ar: 'اسم وصفي للجهاز (مثال: جهاز المتجر)', description_en: 'Friendly label for the device', placeholder: 'My Store WhatsApp' },
        ],
        requestExample: {
          device_name: 'Store WhatsApp Device',
        },
        responseExample: {
          success: true,
          message: 'Pairing session initialized',
          data: {
            session_id: 104,
            status: 'pending',
            qr: '2@XJkK3a...==,Wv9K...',
            pairing_code: '4892-1049',
            status_url: 'https://wavixa.net/api/public/whatsapp/pairing-sessions/104',
          },
        },
        errors: [
          { status: 403, message_ar: 'مفتاح API غير مفعل عليه Remote Pairing أو تم بلوغ الحد الأقصى للأجهزة', message_en: 'Remote pairing not permitted for this API key or session limit reached' },
        ],
      },
      {
        id: 'get-pairing-status',
        title_ar: 'جلب حالة جلسة الربط والـ QR Code',
        title_en: 'Poll Pairing Status & QR Code',
        method: 'GET',
        url: '/public/whatsapp/pairing-sessions/{id}',
        badge_ar: 'Polling',
        badge_en: 'Polling',
        description_ar: 'استعلام دوري (Polling) لجلب كود الـ QR المتجدد أو معرفة هل قام العميل بمسح الكود وتوصيل هاتفه.',
        description_en: 'Poll the status to fetch updated QR codes or verify when the user completes the connection.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Accept', value: 'application/json', required: true },
        ],
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: {
            session_id: 104,
            status: 'connected',
            phone_number: '+201035649873',
            session_token: 'sess_live_99fa821cba7',
            connected_at: '2026-09-08T12:04:30Z',
          },
        },
        errors: [
          { status: 404, message_ar: 'الجلسة غير موجودة أو انتهت', message_en: 'Pairing session not found or expired' },
        ],
      },
      {
        id: 'delete-pairing-session',
        title_ar: 'حذف أو فصل جلسة الربط (Disconnect Pairing)',
        title_en: 'Disconnect & Delete Pairing Session',
        method: 'DELETE',
        url: '/public/whatsapp/pairing-sessions/{id}',
        badge_ar: 'إدارة',
        badge_en: 'Manage',
        description_ar: 'فصل جلسة الواتساب المتصلة وحذف بياناتها بأمان.',
        description_en: 'Gracefully disconnect and delete the paired WhatsApp session.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Accept', value: 'application/json', required: true },
        ],
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          message: 'Pairing session deleted successfully',
        },
        errors: [
          { status: 404, message_ar: 'الجلسة غير موجودة', message_en: 'Session not found' },
        ],
      },
    ];

    // ===== Official WhatsApp Cloud API (Meta) =====
    // Scoped keys: a key bound to a phone number only sees that number's data
    // and can only send from it. The `phone_number_id` param below is the local
    // row id OR Meta's numeric id — bound keys ignore it entirely.
    const metaHeaders = [
      { name: 'X-API-Key', value: 'wav_live_...', required: true },
      { name: 'Accept', value: 'application/json', required: true },
    ];

    const metaEndpoints = [
      {
        id: 'meta-numbers',
        title_ar: 'قائمة أرقام واتساب الرسمية المتصلة',
        title_en: 'List Connected Meta Numbers',
        method: 'GET',
        url: '/public/meta/numbers',
        badge_ar: 'أرقام',
        badge_en: 'Numbers',
        description_ar: 'يعيد كل أرقام الواتساب الرسمية (Meta Cloud API) المتصلة بحسابك. لو المفتاح مربوط برقم معين، هيعيد الرقم ده بس.',
        description_en: 'Returns every official WhatsApp (Meta Cloud API) number connected to your account. A key bound to a number only returns that number.',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: [
            { id: 65, meta_phone_number_id: '1528374727019057', phone_number: '+20 10 98503107', display_name: 'SuqLive Store', status: 'CONNECTED', waba_id: 69 },
          ],
        },
        errors: [],
        note_ar: 'استخدم id أو meta_phone_number_id في خانة phone_number_id عند الإرسال — أو اربط المفتاح بالرقم من لوحة التحكم.',
        note_en: 'Use id or meta_phone_number_id as phone_number_id when sending — or bind the key to a number on the dashboard.',
      },
      {
        id: 'meta-templates',
        title_ar: 'قائمة قوالب الرسائل المعتمدة من ميتا',
        title_en: 'List Approved Message Templates',
        method: 'GET',
        url: '/public/meta/templates',
        badge_ar: 'قوالب',
        badge_en: 'Templates',
        description_ar: 'يعيد قوالب الرسائل المتزامنة من حساب واتساب للأعمال (WABA) — الاسم، الحالة، التصنيف واللغة. القوالب المعتمدة (APPROVED) هي الوحيدة القابلة للإرسال خارج نافذة 24 ساعة.',
        description_en: 'Returns message templates synced from your WhatsApp Business Account — name, status, category and language. Only APPROVED templates can be sent outside the 24-hour window.',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: [
            { id: 59, name: 'order_confirm', category: 'UTILITY', language: 'ar', status: 'APPROVED', waba_id: 70 },
          ],
        },
        errors: [],
      },
      {
        id: 'meta-usage',
        title_ar: 'تقرير استهلاك الرسائل والفوترة',
        title_en: 'Messaging Usage & Billing Report',
        method: 'GET',
        url: '/public/meta/usage',
        badge_ar: 'فوترة',
        badge_en: 'Billing',
        description_ar: 'إحصائيات استهلاك المحادثات من ميتا (عدد المحادثات لكل تصنيف تسعير) مع تقدير التكلفة محلياً. يفيد في متابعة الفواتير وحدود الإنفاق.',
        description_en: 'Conversation consumption stats from Meta (volumes per pricing category) paired with a local cost estimate — for billing and spend-limit monitoring.',
        headers: metaHeaders,
        parameters: [
          { name: 'from', type: 'string', required: false, description_ar: 'بداية الفترة (Y-m-d). الافتراضي: بداية الشهر الحالي', description_en: 'Period start (Y-m-d). Default: current month start', placeholder: '2026-12-01' },
          { name: 'to', type: 'string', required: false, description_ar: 'نهاية الفترة (Y-m-d)', description_en: 'Period end (Y-m-d)', placeholder: '2026-12-31' },
          { name: 'phone_number_id', type: 'string', required: false, description_ar: 'رقم محلي أو Meta id لتحديد رقم معين (المفتاح المربوط يتجاهله)', description_en: 'Local id or Meta id to pick a number (ignored on bound keys)' },
        ],
        requestExample: {},
        responseExample: {
          success: true,
          data: {
            period: { from: '2026-12-01', to: '2026-12-14' },
            conversations: { SERVICE: 1240, UTILITY: 310, MARKETING: 0, AUTHENTICATION: 0 },
            estimated_cost: { amount: 12.44, currency: 'USD', source: 'estimate' },
          },
        },
        errors: [],
      },
      {
        id: 'meta-send-message',
        title_ar: 'إرسال رسالة نصية (واتساب رسمي)',
        title_en: 'Send Text Message (official)',
        method: 'POST',
        url: '/public/meta/send-message',
        badge_ar: 'إرسال',
        badge_en: 'Send',
        description_ar: 'يرسل رسالة نصية حرة عبر WhatsApp Cloud API. تعمل فقط داخل نافذة خدمة العملاء (24 ساعة من آخر رسالة من العميل) — خارجها استخدم send-template أو مرّر template كبديل تلقائي.',
        description_en: 'Sends a free-form text via the WhatsApp Cloud API. Works only inside the 24h customer-service window — outside it use send-template, or pass template as an automatic fallback.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم العميل بكود الدولة بدون +', description_en: 'Recipient number with country code, no +', placeholder: '201012345678' },
          { name: 'message', type: 'string', required: true, description_ar: 'نص الرسالة (حتى 4096 حرف)', description_en: 'Message body (up to 4096 chars)', placeholder: 'مرحباً! طلبك في الطريق' },
          { name: 'phone_number_id', type: 'string', required: false, description_ar: 'معرف الرقم المرسل — اختياري، المفتاح المربوط يفرض رقمه', description_en: 'Sender number id — optional; bound keys force their number' },
          { name: 'template', type: 'string', required: false, description_ar: 'اسم/معرف قالب معتمد يُرسل تلقائياً لو نافذة الـ24 ساعة مغلقة', description_en: 'Approved template sent automatically when the 24h window is closed' },
        ],
        requestExample: { to: '201012345678', message: 'مرحباً! تم شحن طلبك رقم 95412 🚚' },
        responseExample: {
          success: true,
          data: { id: 1201, meta_message_id: 'wamid.HBgM...', status: 'sent', to: '201012345678' },
        },
        errors: [
          { status: 402, message_ar: 'تجاوز حد الإنفاق المحدد للـ WABA', message_en: 'WABA spend limit reached' },
          { status: 403, message_ar: 'المفتاح لا يملك صلاحية meta.send', message_en: 'Key lacks the meta.send scope' },
          { status: 422, message_ar: 'نافذة الـ24 ساعة مغلقة ولم يُمرر قالب بديل', message_en: '24h window closed and no template fallback given' },
        ],
        note_ar: 'بعد الإرسال تصل حالات التسليم (sent → delivered → read) على الـ webhook المضبوط على المفتاح فوراً.',
        note_en: 'After sending, delivery statuses (sent → delivered → read) arrive instantly on the webhook configured on the key.',
      },
      {
        id: 'meta-send-template',
        title_ar: 'إرسال قالب معتمد (يشتغل خارج نافذة 24 ساعة)',
        title_en: 'Send Approved Template (works outside 24h window)',
        method: 'POST',
        url: '/public/meta/send-template',
        badge_ar: 'إرسال',
        badge_en: 'Send',
        description_ar: 'يرسل قالب رسائل معتمد من ميتا — الطريقة الوحيدة لمراسلة عميل لم يراسلك منذ أكثر من 24 ساعة.',
        description_en: 'Sends a Meta-approved template — the only way to reach a customer who last messaged you over 24 hours ago.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم العميل بكود الدولة', description_en: 'Recipient number with country code', placeholder: '201012345678' },
          { name: 'template', type: 'string', required: true, description_ar: 'اسم القالب أو المعرف المحلي', description_en: 'Template name or local id', placeholder: 'order_confirm' },
          { name: 'language', type: 'string', required: false, description_ar: 'كود اللغة (ar, en...). الافتراضي لغة القالب', description_en: 'Language code (ar, en...). Defaults to template language' },
          { name: 'variables', type: 'array', required: false, description_ar: 'قيم مختصرة لمتغيرات {{1}}..{{n}} في نص القالب', description_en: 'Shorthand values for body {{1}}..{{n}} variables' },
          { name: 'components', type: 'array', required: false, description_ar: 'بنية components الخام لواجهة ميتا (بديلة عن variables)', description_en: 'Raw WhatsApp components array (alternative to variables)' },
        ],
        requestExample: { to: '201012345678', template: 'order_confirm', variables: ['أحمد', '95412', 'قمصان ×2', '850 جنيه'] },
        responseExample: {
          success: true,
          data: { id: 1205, meta_message_id: 'wamid.HBgM...', status: 'sent', template: 'order_confirm' },
        },
        errors: [
          { status: 404, message_ar: 'القالب غير موجود أو غير معتمد', message_en: 'Template not found or not approved' },
          { status: 422, message_ar: 'بيانات ناقصة أو متغيرات القالب غير مكتملة', message_en: 'Missing data or incomplete template variables' },
        ],
      },
      {
        id: 'meta-send-bulk',
        title_ar: 'حملة إرسال جماعي (حتى 50,000 مستلم)',
        title_en: 'Bulk Campaign (up to 50k recipients)',
        method: 'POST',
        url: '/public/meta/send-bulk',
        badge_ar: 'حملات',
        badge_en: 'Campaigns',
        description_ar: 'ينشئ حملة إرسال جماعي بقالب أو نص، مع تباعد آمن بين الرسائل وحالات تسليم لكل مستلم. يتطلب صلاحية meta.campaigns.',
        description_en: 'Creates a bulk campaign with a template or text, paced delivery, and per-recipient delivery statuses. Requires the meta.campaigns scope.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'name', type: 'string', required: false, description_ar: 'اسم الحملة للتتبع', description_en: 'Campaign name for tracking' },
          { name: 'template', type: 'string', required: false, description_ar: 'قالب معتمد (مطلوب لو لا يوجد text)', description_en: 'Approved template (required unless text given)' },
          { name: 'text', type: 'string', required: false, description_ar: 'نص حر — يعمل فقط لمستلمين داخل نافذة 24 ساعة', description_en: 'Free text — only reaches recipients inside the 24h window' },
          { name: 'delay_seconds', type: 'integer', required: false, description_ar: 'فاصل بين الرسائل (1-120 ثانية)', description_en: 'Gap between sends (1-120s)' },
          { name: 'recipients', type: 'array', required: true, description_ar: 'مصفوفة {phone, name?, variables?, text?} — حتى 50,000', description_en: 'Array of {phone, name?, variables?, text?} — up to 50k' },
        ],
        requestExample: {
          name: 'December offers',
          template: 'promo_generic_u',
          delay_seconds: 5,
          recipients: [
            { phone: '201012345678', name: 'أحمد', variables: ['أحمد'] },
            { phone: '201155566677', name: 'سارة', variables: ['سارة'] },
          ],
        },
        responseExample: {
          success: true,
          data: { campaign_id: 42, queued: 2, status: 'processing' },
        },
        errors: [
          { status: 403, message_ar: 'المفتاح لا يملك صلاحية meta.campaigns', message_en: 'Key lacks the meta.campaigns scope' },
          { status: 422, message_ar: 'لا يوجد template ولا text', message_en: 'Neither template nor text provided' },
        ],
      },
      {
        id: 'meta-send-order-confirmation',
        title_ar: 'بطاقة تأكيد طلب تفاعلية (أزرار تأكيد/إلغاء)',
        title_en: 'Interactive Order-Confirmation Card',
        method: 'POST',
        url: '/public/meta/send-order-confirmation',
        badge_ar: 'متاجر',
        badge_en: 'Stores',
        description_ar: 'يرسل بطاقة تأكيد طلب بأزرار «تأكيد/إلغاء». داخل نافذة 24 ساعة تُرسل كرسالة تفاعلية مجانية؛ خارجها يُستخدم قالب order_confirm المعتمد تلقائياً. إجابة العميل تصل على callback_url بتوقيع HMAC.',
        description_en: 'Sends an order-confirmation card with Confirm/Cancel buttons. Inside the 24h window it goes as a free interactive message; outside it falls back to the approved order_confirm template. The customer answer hits callback_url HMAC-signed.',
        headers: [
          { name: 'X-API-Key', value: 'wav_live_...', required: true },
          { name: 'Content-Type', value: 'application/json', required: true },
        ],
        parameters: [
          { name: 'to', type: 'string', required: true, description_ar: 'رقم العميل', description_en: 'Customer number', placeholder: '201012345678' },
          { name: 'order_ref', type: 'string', required: true, description_ar: 'مرجع الطلب في نظامك (يُستخدم للاستعلام لاحقاً)', description_en: 'Your order reference (used for status polling)', placeholder: 'ORD-95412' },
          { name: 'items', type: 'array', required: true, description_ar: 'أصناف الطلب: {name, qty?, price}', description_en: 'Order items: {name, qty?, price}' },
          { name: 'total', type: 'number', required: true, description_ar: 'إجمالي الطلب', description_en: 'Order total', placeholder: '850' },
          { name: 'customer_name', type: 'string', required: false, description_ar: 'اسم العميل', description_en: 'Customer name' },
          { name: 'callback_url', type: 'string', required: false, description_ar: 'رابط يستقبل إجابة العميل (موقّع بـ HMAC)', description_en: 'URL that receives the customer answer (HMAC-signed)' },
          { name: 'template', type: 'string', required: false, description_ar: 'اسم قالب بديل للنافذة المغلقة (الافتراضي order_confirm)', description_en: 'Fallback template name for closed window (default order_confirm)' },
        ],
        requestExample: {
          to: '201012345678',
          order_ref: 'ORD-95412',
          customer_name: 'أحمد',
          items: [{ name: 'قمصان قطن', qty: 2, price: 350 }],
          total: 850,
          callback_url: 'https://mystore.com/hooks/order-confirm',
        },
        responseExample: {
          success: true,
          data: { ref: 'ORD-95412', message_id: 1210, mode: 'interactive', callback_secret: 'cbsec_...' },
        },
        errors: [
          { status: 403, message_ar: 'المفتاح لا يملك صلاحية meta.order_confirmation', message_en: 'Key lacks the meta.order_confirmation scope' },
        ],
      },
      {
        id: 'meta-order-status',
        title_ar: 'الاستعلام عن حالة تأكيد الطلب',
        title_en: 'Poll Order-Confirmation Status',
        method: 'GET',
        url: '/public/meta/order-confirmation/ORD-95412',
        badge_ar: 'متاجر',
        badge_en: 'Stores',
        description_ar: 'يجلب حالة تأكيد طلب بمرجعه: pending → confirmed/cancelled. مثالي للـ polling لو لم تستخدم callback_url.',
        description_en: 'Fetches an order confirmation status by your reference: pending → confirmed/cancelled. Ideal for polling when no callback_url is set.',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: { ref: 'ORD-95412', status: 'confirmed', answered_at: '2026-12-14T10:22:00Z' },
        },
        errors: [
          { status: 404, message_ar: 'مرجع الطلب غير موجود', message_en: 'Order reference not found' },
        ],
      },
      {
        id: 'meta-campaign-status',
        title_ar: 'الاستعلام عن حالة حملة إرسال',
        title_en: 'Campaign Status & Progress',
        method: 'GET',
        url: '/public/meta/campaigns/42',
        badge_ar: 'حملات',
        badge_en: 'Campaigns',
        description_ar: 'حالة حملة جماعية: عدد المرسل/المسلَّم/المقروء/الفاشل لكل مستلم.',
        description_en: 'Bulk campaign status: sent/delivered/read/failed counts per recipient.',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: { id: 42, status: 'completed', sent: 148, delivered: 141, read: 96, failed: 7 },
        },
        errors: [
          { status: 404, message_ar: 'الحملة غير موجودة', message_en: 'Campaign not found' },
        ],
      },
      {
        id: 'meta-message-status',
        title_ar: 'الاستعلام عن حالة رسالة برقم wamid',
        title_en: 'Message Status by wamid',
        method: 'GET',
        url: '/public/meta/messages/wamid.HBgM...',
        badge_ar: 'تتبع',
        badge_en: 'Tracking',
        description_ar: 'يجلب حالة رسالة مرسلة عبر meta_message_id (wamid) أو المعرف المحلي: sent / delivered / read / failed مع أوقات كل حالة.',
        description_en: 'Fetches a sent message status by meta_message_id (wamid) or local id: sent / delivered / read / failed with timestamps.',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: { id: 1201, wamid: 'wamid.HBgM...', status: 'read', sent_at: '10:20', delivered_at: '10:20', read_at: '10:24' },
        },
        errors: [
          { status: 404, message_ar: 'الرسالة غير موجودة', message_en: 'Message not found' },
        ],
      },
      {
        id: 'meta-partner-create',
        title_ar: 'إنشاء رابط ربط لعميل',
        title_en: 'Create a Client Onboarding Link (partners)',
        method: 'POST',
        url: '/public/meta/onboarding-sessions',
        badge_ar: 'ربط العملاء',
        badge_en: 'Client onboarding',
        description_ar: 'ينشئ جلسة ربط ويعيد onboarding_url — لينك استضافة على wavixa.net يفتحه عميلك ويسجّل رقمه عبر Meta Embedded Signup الرسمي (فيسبوك + تحقق SMS). يتطلب مفتاحاً بصلاحية meta.onboard (فعّلها من صفحة ربط العملاء /meta/partner-onboarding).',
        description_en: 'Creates an onboarding session and returns onboarding_url — a wavixa.net-hosted link your client opens to register their number through official Meta Embedded Signup (Facebook login + SMS verification). Requires a key with the meta.onboard scope (enable it at /meta/partner-onboarding).',
        headers: metaHeaders,
        parameters: [
          { name: 'label', type: 'string', required: false, description_ar: 'اسم العميل للتمييز في لوحتك', description_en: 'Client name for your dashboard', placeholder: 'متجر العميل' },
          { name: 'expires_in_hours', type: 'integer', required: false, description_ar: 'عمر الرابط بالساعات (افتراضي 72، أقصى 720)', description_en: 'Link lifetime in hours (default 72, max 720)', placeholder: '72' },
        ],
        requestExample: { label: 'متجر العميل' },
        responseExample: {
          success: true,
          data: {
            session_id: 12, token: 'b7f0…-uuid',
            onboarding_url: 'https://wavixa.net/onboard/meta/b7f0…-uuid',
            status_url: 'https://wavixa.net/api/public/meta/onboarding-sessions/12',
            expires_at: '2026-12-18T01:34:14Z',
          },
        },
        errors: [
          { status: 403, message_ar: 'المفتاح لا يملك meta.onboard أو غير مفعّل للشراكة', message_en: 'Key lacks meta.onboard / onboarding not enabled' },
          { status: 429, message_ar: 'وصلت حد الأرقام المسموح للمفتاح', message_en: 'Key onboarding limit reached' },
        ],
        note_ar: 'أرقام عملائك تُسجَّل تحت حسابك وتتحكم فيها بنفس المفتاح عبر باقي endpoints هذه الصفحة (send-template مثلاً مع phone_number_id الخاص بالعميل).',
        note_en: 'Client numbers land under your account — the same key controls them through this page\'s endpoints (e.g. send-template with the client\'s phone_number_id).',
      },
      {
        id: 'meta-partner-status',
        title_ar: 'متابعة جلسة ربط (poll حتى التفعيل)',
        title_en: 'Poll an Onboarding Session',
        method: 'GET',
        url: '/public/meta/onboarding-sessions/{id}',
        badge_ar: 'ربط العملاء',
        badge_en: 'Client onboarding',
        description_ar: 'حالة جلسة الربط: pending (العميل لم يكمل) → completed (رقمه اتسجّل — ترجع display_number و meta_phone_number_id). الحالات الأخرى: expired / cancelled / failed. استخدمها كـ status_url من رد الإنشاء.',
        description_en: 'Session status: pending (client not done) → completed (number registered — returns display_number and meta_phone_number_id). Other states: expired / cancelled / failed. Use the status_url returned on create.',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: {
          success: true,
          data: { session_id: 12, status: 'completed', display_number: '2010XXXXXXX', meta_phone_number_id: '1042…', waba_id: '8823…', spend: { month_to_date: 3.2145, currency: 'USD' }, completed_at: '2026-12-15T02:10:00Z' },
        },
        errors: [
          { status: 404, message_ar: 'الجلسة غير موجودة أو ليست لمفتاحك', message_en: 'Session not found for this key' },
        ],
        note_ar: 'GET /public/meta/onboarding-sessions بيعيد كل جلسات المفتاح. DELETE يلغي الجلسات pending فقط.',
        note_en: 'GET /public/meta/onboarding-sessions lists every session on the key. DELETE cancels pending sessions only.',
      },
      {
        id: 'meta-partner-cancel',
        title_ar: 'إلغاء رابط ربط لم يُستخدم',
        title_en: 'Cancel a Pending Session',
        method: 'DELETE',
        url: '/public/meta/onboarding-sessions/{id}',
        badge_ar: 'ربط العملاء',
        badge_en: 'Client onboarding',
        description_ar: 'يلغي جلسة ربط في حالة pending — يعطّل onboarding_url فوراً. الجلسات المكتملة لا تُلغى (الرقم يبقى في حسابك).',
        description_en: 'Cancels a pending session — instantly kills its onboarding_url. Completed sessions cannot be cancelled (the number stays on your account).',
        headers: metaHeaders,
        parameters: [],
        requestExample: {},
        responseExample: { success: true, message: 'Onboarding session cancelled.' },
        errors: [
          { status: 404, message_ar: 'الجلسة غير موجودة', message_en: 'Session not found' },
          { status: 422, message_ar: 'ليست في حالة pending', message_en: 'Session is not pending' },
        ],
      },
    ];

    const downloadPostman = () => {
      const collection = {
        info: {
          name: 'Wavixa — Official WhatsApp (Meta Cloud API)',
          description: 'Import in Postman, then set the wav_api_key variable to your key (Dashboard → Meta → Connect → API Keys).',
          schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
        },
        variable: [{ key: 'base_url', value: baseUrl }, { key: 'wav_api_key', value: 'wav_...' }],
        item: metaEndpoints.map((ep) => {
          const [pathPart, queryPart] = ep.url.split('?');
          return {
            name: ep.title_en,
            request: {
              method: ep.method,
              header: [
                { key: 'X-API-Key', value: '{{wav_api_key}}' },
                { key: 'Accept', value: 'application/json' },
                ...(ep.method === 'POST' ? [{ key: 'Content-Type', value: 'application/json' }] : []),
              ],
              url: {
                raw: `{{base_url}}${ep.url}`,
                host: ['{{base_url}}'],
                path: pathPart.split('/').filter(Boolean),
                ...(queryPart ? { query: queryPart.split('&').map((q) => { const [key, value] = q.split('='); return { key, value }; }) } : {}),
              },
              ...(ep.method === 'POST' && Object.keys(ep.requestExample || {}).length
                ? { body: { mode: 'raw', raw: JSON.stringify(ep.requestExample, null, 2), options: { raw: { language: 'json' } } } }
                : {}),
            },
          };
        }),
      };
      const blob = new Blob([JSON.stringify(collection, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'wavixa-meta-api.postman_collection.json';
      a.click();
      URL.revokeObjectURL(a.href);
    };


    onMounted(() => {
      // Auto prefill API key if user has stored one or query param
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('api_key')) {
        apiKey.value = urlParams.get('api_key');
      }
    });

    return {
      logo,
      isRTL,
      isAuthenticated,
      isAdmin,
      apiKey,
      searchQuery,
      activeSection,
      baseUrl,
      categories,
      statusEndpoints,
      messagingEndpoints,
      otpEndpoints,
      pairingEndpoints,
      metaEndpoints,
      downloadPostman,
      scrollTo,
    };
  },
};
</script>

<style scoped>
html {
  scroll-behavior: smooth;
}
</style>
