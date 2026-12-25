<script setup>
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  MessageCircle,
  Smartphone,
  Zap,
  Globe,
  ShieldCheck,
  BarChart3,
  ArrowLeft,
  ArrowRight,
  Menu,
  X,
  Check,
  ChevronDown,
  Clock,
  CreditCard,
  Code2,
  Sparkles,
  TrendingUp,
  Users,
  Send,
  Layers,
  Bot,
  Lock,
  Headphones,
  FileSpreadsheet,
  CheckCheck,
  Building2,
  ShoppingCart,
  Megaphone,
  Radio,
  ExternalLink,
  ChevronRight,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-vue-next';
import logo from '@/assets/logo.png';
import auth from '@/services/auth';
import api from '@/services/api';
import LanguageSwitcher from '@/components/LanguageSwitcher.vue';
import { isRTL, t, locale } from '@/i18n';
import { COMPANY_WHATSAPP_LOCAL_DISPLAY, companyWhatsAppUrl } from '@/config/company';

const router = useRouter();
const isMenuOpen = ref(false);
const isLoggedIn = ref(false);
const scrolled = ref(false);
const plans = ref([]);
const loadingPlans = ref(true);
const expandedFaq = ref(0);
const activeTab = ref('whatsapp');

// Interactive Demo State
const demoMessages = computed(() => {
  if (locale.value === 'ar') {
    return [
      { id: 1, from: 'client', text: 'السلام عليكم، محتاج تفاصيل الاشتراك عندكم', time: '10:42 ص' },
      { id: 2, from: 'bot', text: 'أهلاً بك! 🌟 في Wavixa بنقدملك أسرع بوابة WhatsApp و AI مكانك للرد على عملائك تلقائياً 24/7. تحب تشوف تجربة مجانية؟', time: '10:42 ص' }
    ];
  }
  return [
    { id: 1, from: 'client', text: 'Hi, I need details about your plans and features', time: '10:42 AM' },
    { id: 2, from: 'bot', text: 'Welcome! 🌟 Wavixa offers the fastest WhatsApp Gateway & Smart AI bot to reply to your clients 24/7. Want a free trial?', time: '10:42 AM' }
  ];
});
const activeDemoList = ref([]);
const demoInput = ref('');
const isBotTyping = ref(false);

watch(demoMessages, (msgs) => {
  activeDemoList.value = [...msgs];
}, { immediate: true });

function sendDemoMessage(quickText = null) {
  const text = quickText || demoInput.value.trim();
  if (!text) return;
  
  const now = new Date().toLocaleTimeString(locale.value === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' });
  activeDemoList.value.push({
    id: Date.now(),
    from: 'client',
    text,
    time: now
  });
  
  if (!quickText) demoInput.value = '';
  
  isBotTyping.value = true;
  setTimeout(() => {
    isBotTyping.value = false;
    let reply = locale.value === 'ar'
      ? 'تم استلام طلبك بنجاح! 🚀 تم تحويل بياناتك لنظام الـ CRM وفتح جلسة متابعة تلقائية.'
      : 'Your request has been received successfully! 🚀 Data synced to CRM and automated follow-up started.';

    if (text.toLowerCase().includes('price') || text.toLowerCase().includes('cost') || text.includes('سعر') || text.includes('باقة')) {
      reply = locale.value === 'ar'
        ? 'التسجيل مجاني ويشمل رقم Meta واحداً، والباقات المدفوعة تفتح التشغيل وتزيد حدود الأرقام حتى 5 أرقام مع Telegram 💎'
        : 'Registration is free with one Meta number; paid plans unlock operations and raise limits up to 5 numbers with Telegram 💎';
    } else if (text.toLowerCase().includes('ban') || text.includes('حظر') || text.includes('أمان') || text.includes('meta') || text.includes('ميتا')) {
      reply = locale.value === 'ar'
        ? 'نربط رقمك مباشرة عبر Meta Cloud API الرسمية، فيعمل WhatsApp كقناة أعمال موثوقة ومتوافقة مع سياسات ميتا ويقلل مخاطر الاستخدام غير الرسمي 🛡️'
        : 'We connect your number directly through the official Meta Cloud API, giving you a reliable WhatsApp Business channel aligned with Meta policies and reducing the risks of unofficial usage 🛡️';
    }
    
    activeDemoList.value.push({
      id: Date.now() + 1,
      from: 'bot',
      text: reply,
      time: new Date().toLocaleTimeString(locale.value === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' })
    });
  }, 800);
}

function onScroll() {
  scrolled.value = window.scrollY > 15;
}

function toggleFaq(index) {
  expandedFaq.value = expandedFaq.value === index ? null : index;
}

async function loadPlans() {
  try {
    loadingPlans.value = true;
    const response = await api.get('/plans');
    if (response?.success && Array.isArray(response.data) && response.data.length > 0) {
      plans.value = response.data;
    } else {
      plans.value = fallbackPlans;
    }
  } catch (err) {
    console.warn('Using fallback plans:', err);
    plans.value = fallbackPlans;
  } finally {
    loadingPlans.value = false;
  }
}

const fallbackPlans = [
  { name: 'Free', slug: 'free', price: '0.00', meta_numbers_limit: 1, telegram_enabled: false, is_free: true, is_popular: false },
  { name: 'Meta Basic', slug: 'meta-basic', price: '20.00', meta_numbers_limit: 2, telegram_enabled: false, is_free: false, is_popular: false },
  { name: 'Meta Growth', slug: 'meta-growth', price: '25.00', meta_numbers_limit: 3, telegram_enabled: false, is_free: false, is_popular: true },
  { name: 'Meta Business', slug: 'meta-business', price: '35.00', meta_numbers_limit: 5, telegram_enabled: true, is_free: false, is_popular: false },
];

const pricingPlanName = (plan) => {
  if (locale.value !== 'ar') return plan.name;
  return {
    free: 'الحساب المجاني',
    'meta-basic': 'الباقة الأساسية',
    'meta-growth': 'الباقة المتقدمة',
    'meta-business': 'باقة الأعمال',
  }[plan.slug] || plan.name;
};

const pricingPlanDescription = (plan) => {
  const ar = {
    free: 'ربط رقم Meta رسمي واحد وتصفح المنصة قبل الاشتراك.',
    'meta-basic': 'تشغيل المنصة مع رقمين إجمالاً على WhatsApp الرسمي.',
    'meta-growth': 'تشغيل المنصة مع ثلاثة أرقام إجمالاً على WhatsApp الرسمي.',
    'meta-business': 'تشغيل خمسة أرقام WhatsApp رسمية مع Telegram.',
  };
  const en = {
    free: 'Connect one official Meta number and browse the platform before upgrading.',
    'meta-basic': 'Run the platform with 2 total official WhatsApp numbers.',
    'meta-growth': 'Run the platform with 3 total official WhatsApp numbers.',
    'meta-business': 'Run 5 official WhatsApp numbers with Telegram enabled.',
  };
  return (locale.value === 'ar' ? ar : en)[plan.slug] || plan.description || '';
};

const pricingPlanFeatures = (plan) => {
  const ar = {
    free: ['رقم Meta واحد', 'تصفح صفحات المنصة', 'العمليات تتطلب الاشتراك'],
    'meta-basic': ['رقمان إجمالاً', 'تشغيل الرسائل والحملات', 'API والقوالب والمحادثات'],
    'meta-growth': ['3 أرقام إجمالاً', 'كل مميزات الباقة الأساسية', 'مناسب للفرق النامية'],
    'meta-business': ['5 أرقام إجمالاً', 'فتح Telegram', 'كل مميزات المنصة'],
  };
  const en = {
    free: ['1 Meta number', 'Browse platform pages', 'Operations require a plan'],
    'meta-basic': ['2 total numbers', 'Messages and campaigns', 'API, templates and chats'],
    'meta-growth': ['3 total numbers', 'Everything in Basic', 'For growing teams'],
    'meta-business': ['5 total numbers', 'Telegram enabled', 'Full platform access'],
  };
  return (locale.value === 'ar' ? ar : en)[plan.slug] || plan.features || [];
};

const pricingPriceLabel = (price) => Number(price) <= 0 ? (locale.value === 'ar' ? 'مجاناً' : 'Free') : `$${Number(price).toLocaleString()}`;

const channelsData = computed(() => ({
  whatsapp: {
    title: t('landing.whatsapp_card_title'),
    badge: t('landing.whatsapp_card_badge'),
    desc: t('landing.whatsapp_card_desc'),
    image: 'https://images.unsplash.com/photo-1512428559087-560fa5ceab42?auto=format&fit=crop&w=800&q=80',
    bullets: [
      t('landing.whatsapp_bullet_1'),
      t('landing.whatsapp_bullet_2'),
      t('landing.whatsapp_bullet_3'),
      t('landing.whatsapp_bullet_4')
    ]
  },
  telegram: {
    title: t('landing.telegram_card_title'),
    badge: t('landing.telegram_card_badge'),
    desc: t('landing.telegram_card_desc'),
    image: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&w=800&q=80',
    bullets: [
      t('landing.telegram_bullet_1'),
      t('landing.telegram_bullet_2'),
      t('landing.telegram_bullet_3'),
      t('landing.telegram_bullet_4')
    ]
  },
  messenger: {
    title: t('landing.messenger_card_title'),
    badge: t('landing.messenger_card_badge'),
    desc: t('landing.messenger_card_desc'),
    image: 'https://i.ytimg.com/vi/lT4PYvSMtcQ/hq720.jpg?sqp=-oaymwEhCK4FEIIDSFryq4qpAxMIARUAAAAAGAElAADIQj0AgKJD&rs=AOn4CLBNSy8DaXMi7yoDSJDFLBEoQH2kvw',
    bullets: [
      t('landing.messenger_bullet_1'),
      t('landing.messenger_bullet_2'),
      t('landing.messenger_bullet_3'),
      t('landing.messenger_bullet_4')
    ]
  },
  api: {
    title: t('landing.api_card_title'),
    badge: t('landing.api_card_badge'),
    desc: t('landing.api_card_desc'),
    image: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=800&q=80',
    bullets: [
      t('landing.api_bullet_1'),
      t('landing.api_bullet_2'),
      t('landing.api_bullet_3'),
      t('landing.api_bullet_4')
    ]
  }
}));

onMounted(async () => {
  isLoggedIn.value = auth.isAuthenticated();
  await loadPlans();
  window.addEventListener('scroll', onScroll, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener('scroll', onScroll);
});
</script>

<template>
  <div class="min-h-screen bg-[#070b14] text-slate-100 font-sans selection:bg-emerald-500/25 selection:text-emerald-300 overflow-x-hidden w-full max-w-[100vw]" :dir="isRTL ? 'rtl' : 'ltr'">
    
    <!-- Ultra-Compact Sticky Header -->
    <header
      :class="[
        'fixed top-0 left-0 right-0 z-50 transition-all duration-200 border-b',
        scrolled
          ? 'bg-[#070b14]/95 backdrop-blur-md border-slate-800/80 py-2 shadow-xl shadow-black/40'
          : 'bg-[#070b14]/80 backdrop-blur-xs border-slate-800/40 py-2.5 sm:py-3',
      ]"
    >
      <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div class="flex items-center justify-between">
          
          <!-- Logo & Meta Badge -->
          <div class="flex items-center gap-2.5">
            <router-link to="/" class="flex items-center gap-2 group">
              <div class="w-8 h-8 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center p-1 group-hover:border-emerald-500/50 transition-colors">
                <img :src="logo" alt="Wavixa" class="h-6 w-auto object-contain" />
              </div>
              <div class="flex flex-col">
                <div class="flex items-center gap-1.5">
                  <span class="text-base sm:text-lg font-black tracking-tight text-white leading-none">WAVIXA</span>
                </div>
                <span class="text-[9px] font-bold text-slate-400 leading-tight">{{ t('landing.brand_tagline') }}</span>
              </div>
            </router-link>

            <!-- Meta Partner Pill -->
            <div class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-950/80 border border-emerald-500/30 text-[10px] font-bold text-emerald-400">
              <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>{{ t('landing.meta_partner') }}</span>
            </div>
          </div>

          <!-- Desktop Quick Nav -->
          <nav class="hidden md:flex items-center gap-1 bg-slate-900/60 border border-slate-800/80 rounded-full px-2 py-1">
            <a href="#channels" class="px-3 py-1 text-xs font-bold text-slate-300 hover:text-white rounded-full hover:bg-slate-800/60 transition-colors">{{ t('landing.nav_channels') }}</a>
            <a href="#features" class="px-3 py-1 text-xs font-bold text-slate-300 hover:text-white rounded-full hover:bg-slate-800/60 transition-colors">{{ t('landing.nav_features') }}</a>
            <a href="#interactive-demo" class="px-3 py-1 text-xs font-bold text-slate-300 hover:text-white rounded-full hover:bg-slate-800/60 transition-colors">{{ t('landing.nav_demo') }}</a>
            <a href="#pricing" class="px-3 py-1 text-xs font-bold text-slate-300 hover:text-white rounded-full hover:bg-slate-800/60 transition-colors">{{ t('landing.nav_pricing') }}</a>
            <router-link to="/api-docs" class="px-3 py-1 text-xs font-bold text-slate-300 hover:text-white rounded-full hover:bg-slate-800/60 transition-colors">{{ t('landing.nav_api_docs') }}</router-link>
          </nav>

          <!-- Auth CTA & Language -->
          <div class="flex items-center gap-1.5 sm:gap-2">
            <div class="hidden md:block"><LanguageSwitcher class="scale-90" /></div>
            
            <template v-if="isLoggedIn">
              <router-link 
                to="/dashboard" 
                class="bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 px-3.5 py-1.5 rounded-xl text-xs font-black transition-all shadow-md shadow-emerald-500/20 active:scale-95"
              >
                {{ t('landing.dashboard') }}
              </router-link>
            </template>
            <template v-else>
              <router-link 
                to="/login" 
                class="hidden xs:inline-block text-xs font-bold text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-slate-800/50 transition-colors"
              >
                {{ t('landing.login') }}
              </router-link>
              <router-link 
                to="/register" 
                class="bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 px-3 sm:px-4 py-1.5 rounded-xl text-xs font-black transition-all shadow-md shadow-emerald-500/20 active:scale-95 flex items-center gap-1"
              >
                <span>{{ t('landing.start_free') }}</span>
                <span class="text-[10px] opacity-80">⚡</span>
              </router-link>
            </template>

            <!-- Mobile Menu Toggle -->
            <button class="md:hidden p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors" @click="isMenuOpen = !isMenuOpen" aria-label="Menu">
              <Menu v-if="!isMenuOpen" class="w-5 h-5" />
              <X v-else class="w-5 h-5" />
            </button>
          </div>

        </div>
      </div>

      <!-- Mobile Dropdown -->
      <div v-if="isMenuOpen" class="md:hidden bg-[#0a0f1d] border-b border-slate-800 px-4 py-3 space-y-2 text-xs font-bold animate-fadeIn">
        <a @click="isMenuOpen = false" href="#channels" class="block py-1.5 text-slate-300 hover:text-white">{{ t('landing.nav_channels') }}</a>
        <a @click="isMenuOpen = false" href="#features" class="block py-1.5 text-slate-300 hover:text-white">{{ t('landing.nav_features') }}</a>
        <a @click="isMenuOpen = false" href="#interactive-demo" class="block py-1.5 text-slate-300 hover:text-white">{{ t('landing.nav_demo') }}</a>
        <a @click="isMenuOpen = false" href="#pricing" class="block py-1.5 text-slate-300 hover:text-white">{{ t('landing.nav_pricing') }}</a>
        <router-link @click="isMenuOpen = false" to="/api-docs" class="block py-1.5 text-slate-300 hover:text-white">{{ t('landing.nav_api_docs') }}</router-link>
        <div class="pt-2 border-t border-slate-800/80 flex items-center justify-between">
          <router-link @click="isMenuOpen = false" to="/login" class="text-slate-300 hover:text-white">{{ t('landing.login') }}</router-link>
          <router-link @click="isMenuOpen = false" to="/register" class="bg-emerald-500 text-slate-950 px-3 py-1.5 rounded-lg font-black">{{ t('landing.start_free') }}</router-link>
        </div>
        <div class="pt-2 border-t border-slate-800/80 flex items-center justify-between">
          <span class="text-slate-500 text-[10px] font-bold">{{ isRTL ? 'اللغة' : 'Language' }}</span>
          <LanguageSwitcher />
        </div>
      </div>
    </header>

    <main>
      
      <!-- HERO SECTION: Ultra-Dense & Mobile Optimized -->
      <section class="relative pt-20 pb-8 sm:pt-28 sm:pb-16 overflow-hidden">
        
        <!-- Subtle Ambient Lighting -->
        <div class="absolute inset-0 pointer-events-none">
          <div class="absolute top-10 right-1/2 translate-x-1/2 w-[340px] h-[340px] sm:w-[600px] sm:h-[500px] bg-emerald-500/10 rounded-full blur-[90px] sm:blur-[140px]"></div>
          <div class="absolute top-40 left-10 w-[200px] h-[200px] bg-teal-500/10 rounded-full blur-[80px]"></div>
        </div>

        <div class="relative max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          
          <!-- Top Tag & Trust Pill -->
          <div class="flex flex-wrap items-center justify-center gap-1.5 mb-3 sm:mb-4">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/90 border border-slate-800 text-[11px] font-bold text-slate-300 shadow-2xs">
              <span class="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
              <span class="text-emerald-400 font-black">{{ t('landing.meta_partner') }}</span>
              <span class="text-slate-600">|</span>
              <span class="text-slate-400">WhatsApp Engine</span>
            </div>
          </div>

          <!-- Main Headlines -->
          <div class="text-center max-w-4xl mx-auto">
            <h1 class="text-2xl xs:text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-tight mb-2.5 sm:mb-4">
              {{ t('landing.hero_title_1') }}
              <span class="block mt-1 bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 bg-clip-text text-transparent">
                {{ t('landing.hero_title_2') }}
              </span>
            </h1>

            <p class="text-xs sm:text-base lg:text-lg text-slate-300/90 max-w-2xl mx-auto leading-relaxed mb-4 sm:mb-7 font-medium">
              {{ t('landing.hero_desc') }}
            </p>

            <!-- Compact CTA Row (Single Line) -->
            <div class="flex flex-row items-center justify-center gap-2 sm:gap-3 max-w-lg mx-auto mb-5 sm:mb-8 px-1">
              <router-link 
                to="/register" 
                class="flex-1 min-w-0 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 px-3 sm:px-5 py-2.5 sm:py-3 rounded-xl font-black text-xs sm:text-sm transition-all shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-1.5 sm:gap-2 active:scale-98 whitespace-nowrap truncate"
              >
                <span>{{ t('landing.hero_cta_start') }}</span>
                <ArrowLeft v-if="isRTL" class="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <ArrowRight v-else class="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              </router-link>

              <a 
                href="#interactive-demo" 
                class="flex-1 min-w-0 bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-slate-200 px-3 sm:px-5 py-2.5 sm:py-3 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap truncate"
              >
                <Zap class="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
                <span>{{ t('landing.hero_cta_demo') }}</span>
              </a>
            </div>

            <!-- Compact Metrics Grid: 4 items in single tight view on mobile -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 max-w-3xl mx-auto">
              <div class="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 text-center">
                <div class="text-base sm:text-xl font-black text-emerald-400">{{ t('landing.metric_delivery') }}</div>
                <div class="text-[10px] sm:text-xs text-slate-400 font-semibold">{{ t('landing.metric_delivery_label') }}</div>
              </div>
              <div class="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 text-center">
                <div class="text-base sm:text-xl font-black text-cyan-400">{{ t('landing.metric_ban') }}</div>
                <div class="text-[10px] sm:text-xs text-slate-400 font-semibold">{{ t('landing.metric_ban_label') }}</div>
              </div>
              <div class="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 text-center">
                <div class="text-base sm:text-xl font-black text-amber-400">{{ t('landing.metric_api') }}</div>
                <div class="text-[10px] sm:text-xs text-slate-400 font-semibold">{{ t('landing.metric_api_label') }}</div>
              </div>
              <div class="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 text-center">
                <div class="text-base sm:text-xl font-black text-teal-400">{{ t('landing.metric_support') }}</div>
                <div class="text-[10px] sm:text-xs text-slate-400 font-semibold">{{ t('landing.metric_support_label') }}</div>
              </div>
            </div>

          </div>

        </div>
      </section>

      <!-- TRUST & META ACCREDITATION BAR -->
      <section class="py-4 border-y border-slate-800/80 bg-slate-900/40">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div class="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div class="flex items-center gap-2">
              <div class="w-6 h-6 rounded-md bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <ShieldCheck class="w-4 h-4" />
              </div>
              <span class="font-black text-white">{{ t('landing.trust_certified') }}</span>
            </div>
            
            <div class="flex flex-wrap items-center gap-2 sm:gap-6 text-[11px] font-bold text-slate-400">
              <span class="flex items-center gap-1"><Check class="w-3.5 h-3.5 text-emerald-400" /> {{ t('landing.trust_item_1') }}</span>
              <span class="flex items-center gap-1"><Check class="w-3.5 h-3.5 text-emerald-400" /> {{ t('landing.trust_item_2') }}</span>
              <span class="flex items-center gap-1"><Check class="w-3.5 h-3.5 text-emerald-400" /> {{ t('landing.trust_item_3') }}</span>
              <span class="flex items-center gap-1"><Check class="w-3.5 h-3.5 text-emerald-400" /> {{ t('landing.trust_item_4') }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- MULTI-CHANNEL HUB (Interactive Tabs) -->
      <section id="channels" class="py-8 sm:py-14 relative">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          
          <div class="text-center max-w-2xl mx-auto mb-5 sm:mb-8">
            <div class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-black text-emerald-400 mb-2">
              {{ t('landing.channels_badge') }}
            </div>
            <h2 class="text-xl sm:text-3xl font-black text-white">{{ t('landing.channels_title') }}</h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-1">{{ t('landing.channels_subtitle') }}</p>
          </div>

          <!-- Channel Selector Pills (Compact 4-tab bar) -->
          <div class="flex items-center justify-center gap-1.5 p-1 bg-slate-900/90 border border-slate-800 rounded-2xl max-w-xl mx-auto mb-6">
            <button
              @click="activeTab = 'whatsapp'"
              :class="[
                'flex-1 py-2 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer',
                activeTab === 'whatsapp' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
              ]"
            >
              <MessageCircle class="w-4 h-4" />
              <span>{{ t('landing.tab_whatsapp') }}</span>
            </button>
            <button
              @click="activeTab = 'telegram'"
              :class="[
                'flex-1 py-2 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer',
                activeTab === 'telegram' ? 'bg-sky-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
              ]"
            >
              <Send class="w-4 h-4" />
              <span>{{ t('landing.tab_telegram') }}</span>
            </button>
            <button
              @click="activeTab = 'messenger'"
              :class="[
                'flex-1 py-2 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer',
                activeTab === 'messenger' ? 'bg-blue-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
              ]"
            >
              <Users class="w-4 h-4" />
              <span>{{ t('landing.tab_messenger') }}</span>
            </button>
            <button
              @click="activeTab = 'api'"
              :class="[
                'flex-1 py-2 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer',
                activeTab === 'api' ? 'bg-amber-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
              ]"
            >
              <Code2 class="w-4 h-4" />
              <span>{{ t('landing.tab_api') }}</span>
            </button>
          </div>

          <!-- Active Channel Content Card -->
          <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-7 transition-all">
            <div class="grid md:grid-cols-2 gap-5 sm:gap-8 items-center">
              <div>
                <div class="inline-block px-2.5 py-0.5 rounded-md bg-slate-800 text-emerald-400 text-[10px] font-black uppercase mb-2">
                  {{ channelsData[activeTab].badge }}
                </div>
                <h3 class="text-lg sm:text-2xl font-black text-white mb-2">{{ channelsData[activeTab].title }}</h3>
                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed mb-4 font-medium">{{ channelsData[activeTab].desc }}</p>

                <!-- Bullets -->
                <div class="space-y-2 mb-5">
                  <div v-for="(bullet, bIdx) in channelsData[activeTab].bullets" :key="bIdx" class="flex items-start gap-2 text-xs text-slate-300 font-semibold">
                    <CheckCircle2 class="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{{ bullet }}</span>
                  </div>
                </div>

                <router-link 
                  to="/register" 
                  class="inline-flex items-center gap-1.5 text-xs font-black text-emerald-400 hover:text-emerald-300 underline"
                >
                  <span>{{ t('landing.cta_channel_try') }}</span>
                  <ArrowLeft v-if="isRTL" class="w-3.5 h-3.5" />
                  <ArrowRight v-else class="w-3.5 h-3.5" />
                </router-link>
              </div>

              <!-- Channel Real Business Image -->
              <div class="relative rounded-2xl overflow-hidden border border-slate-800 shadow-xl group">
                <img 
                  :src="channelsData[activeTab].image" 
                  :alt="channelsData[activeTab].title" 
                  class="w-full h-48 sm:h-64 object-cover group-hover:scale-105 transition-transform duration-500"
                />
                <div class="absolute inset-0 bg-gradient-to-t from-[#070b14] via-transparent to-transparent opacity-80"></div>
                <div class="absolute bottom-3 right-3 left-3 flex items-center justify-between text-xs bg-slate-950/80 backdrop-blur-md p-2 rounded-xl border border-white/10">
                  <span class="font-bold text-white text-[11px] truncate">{{ channelsData[activeTab].title }}</span>
                  <span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[9px] font-black">Online Live</span>
                </div>
              </div>
            </div>
          </div>

        </div>
      </section>

      <!-- INTERACTIVE LIVE SIMULATOR (Try it directly on page) -->
      <section id="interactive-demo" class="py-8 sm:py-14 bg-slate-900/50 border-y border-slate-800/80">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          
          <div class="text-center max-w-2xl mx-auto mb-6">
            <div class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-[11px] font-black text-cyan-400 mb-2">
              {{ t('landing.demo_badge') }}
            </div>
            <h2 class="text-xl sm:text-3xl font-black text-white">{{ t('landing.demo_title') }}</h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-1">{{ t('landing.demo_subtitle') }}</p>
          </div>

          <!-- Phone Simulator Box -->
          <div class="max-w-md mx-auto bg-[#0c1322] border-2 border-slate-700/80 rounded-3xl overflow-hidden shadow-2xl">
            <!-- Simulated Phone Header -->
            <div class="bg-[#111a2e] p-3 flex items-center justify-between border-b border-slate-800">
              <div class="flex items-center gap-2.5">
                <div class="w-8 h-8 rounded-full bg-emerald-600 text-slate-950 flex items-center justify-center font-black text-xs">
                  <Bot class="w-4 h-4 text-white" />
                </div>
                <div>
                  <div class="flex items-center gap-1.5">
                    <span class="text-xs font-black text-white">{{ t('landing.demo_bot_name') }}</span>
                    <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                  </div>
                  <span class="text-[10px] text-emerald-400 font-bold">{{ t('landing.demo_bot_status') }}</span>
                </div>
              </div>
              <span class="text-[10px] bg-emerald-950 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-full font-extrabold">AI</span>
            </div>

            <!-- Chat Message Thread -->
            <div class="p-3.5 space-y-3 min-h-[220px] max-h-[280px] overflow-y-auto bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:16px_16px]">
              <div 
                v-for="msg in activeDemoList" 
                :key="msg.id" 
                class="flex flex-col"
                :class="msg.from === 'client' ? 'items-end' : 'items-start'"
              >
                <div 
                  class="max-w-[85%] p-2.5 rounded-2xl text-xs leading-relaxed font-medium shadow-xs"
                  :class="msg.from === 'client' ? 'bg-emerald-600 text-white rounded-br-none' : 'bg-slate-800 text-slate-100 rounded-bl-none border border-slate-700'"
                >
                  {{ msg.text }}
                  <div class="text-[9px] opacity-60 text-left mt-1 flex items-center justify-end gap-1">
                    <span>{{ msg.time }}</span>
                    <CheckCheck v-if="msg.from === 'client'" class="w-3 h-3 text-cyan-300" />
                  </div>
                </div>
              </div>

              <div v-if="isBotTyping" class="flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-700 w-fit text-slate-300 text-[11px] font-bold">
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce"></span>
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:150ms]"></span>
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:300ms]"></span>
                <span class="mr-1">{{ t('landing.demo_typing') }}</span>
              </div>
            </div>

            <!-- Quick Action Chips -->
            <div class="px-3 pt-2 pb-1 bg-[#0f1728] border-t border-slate-800 flex items-center gap-1.5 overflow-x-auto text-[10px]">
              <button @click="sendDemoMessage(t('landing.demo_quick_1'))" class="whitespace-nowrap px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 cursor-pointer">
                💰 {{ t('landing.demo_quick_1') }}
              </button>
              <button @click="sendDemoMessage(t('landing.demo_quick_2'))" class="whitespace-nowrap px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 cursor-pointer">
                🛡️ {{ t('landing.demo_quick_2') }}
              </button>
            </div>

            <!-- Chat Input Box -->
            <div class="p-2.5 bg-[#0f1728] border-t border-slate-800 flex items-center gap-2">
              <input 
                v-model="demoInput" 
                @keydown.enter="sendDemoMessage()"
                type="text" 
                :placeholder="t('landing.demo_input_placeholder')" 
                class="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <button 
                @click="sendDemoMessage()" 
                class="w-8 h-8 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center cursor-pointer transition-transform active:scale-90"
              >
                <Send class="w-4 h-4" />
              </button>
            </div>
          </div>

        </div>
      </section>

      <!-- DENSE FEATURES MATRIX (2 Columns Mobile / 4 Columns Desktop) -->
      <section id="features" class="py-8 sm:py-14">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          
          <div class="text-center max-w-2xl mx-auto mb-6 sm:mb-10">
            <div class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-500/10 border border-teal-500/20 text-[11px] font-black text-teal-400 mb-2">
              {{ t('landing.features_badge') }}
            </div>
            <h2 class="text-xl sm:text-3xl font-black text-white">{{ t('landing.features_title') }}</h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-1">{{ t('landing.features_subtitle') }}</p>
          </div>

          <!-- 8 Compact Dense Cards (2x4 on mobile, 4x2 on desktop) -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4">
            
            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <Smartphone class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_1_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_1_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-cyan-500/10 text-cyan-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <Megaphone class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_2_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_2_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-purple-500/10 text-purple-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <Bot class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_3_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_3_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <ShieldCheck class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_4_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_4_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <Code2 class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_5_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_5_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-teal-500/10 text-teal-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <Zap class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_6_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_6_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-rose-500/10 text-rose-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <FileSpreadsheet class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_7_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_7_desc') }}</p>
            </div>

            <div class="p-3 sm:p-4 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 transition-all group">
              <div class="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
                <BarChart3 class="w-4 h-4" />
              </div>
              <h3 class="text-xs sm:text-sm font-black text-white mb-1">{{ t('landing.feat_8_title') }}</h3>
              <p class="text-[11px] text-slate-400 leading-relaxed font-medium">{{ t('landing.feat_8_desc') }}</p>
            </div>

          </div>

        </div>
      </section>

      <!-- USE CASES / WHO IS IT FOR -->
      <section class="py-8 sm:py-14 bg-slate-900/30 border-y border-slate-800/60">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          
          <div class="text-center max-w-2xl mx-auto mb-6 sm:mb-8">
            <h2 class="text-xl sm:text-3xl font-black text-white">{{ t('landing.use_cases_title') }}</h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-1">{{ t('landing.use_cases_subtitle') }}</p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-5">
            <div class="p-4 rounded-2xl bg-slate-900 border border-slate-800">
              <div class="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center mb-3">
                <ShoppingCart class="w-5 h-5" />
              </div>
              <h3 class="text-sm sm:text-base font-black text-white mb-1.5">{{ t('landing.case_1_title') }}</h3>
              <p class="text-xs text-slate-400 leading-relaxed font-medium">{{ t('landing.case_1_desc') }}</p>
            </div>

            <div class="p-4 rounded-2xl bg-slate-900 border border-slate-800">
              <div class="w-9 h-9 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center mb-3">
                <Building2 class="w-5 h-5" />
              </div>
              <h3 class="text-sm sm:text-base font-black text-white mb-1.5">{{ t('landing.case_2_title') }}</h3>
              <p class="text-xs text-slate-400 leading-relaxed font-medium">{{ t('landing.case_2_desc') }}</p>
            </div>

            <div class="p-4 rounded-2xl bg-slate-900 border border-slate-800">
              <div class="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center mb-3">
                <Code2 class="w-5 h-5" />
              </div>
              <h3 class="text-sm sm:text-base font-black text-white mb-1.5">{{ t('landing.case_3_title') }}</h3>
              <p class="text-xs text-slate-400 leading-relaxed font-medium">{{ t('landing.case_3_desc') }}</p>
            </div>
          </div>

        </div>
      </section>

      <!-- PRICING SECTION -->
      <section id="pricing" class="py-8 sm:py-16">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div class="text-center max-w-2xl mx-auto mb-6 sm:mb-8">
            <div class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-black text-emerald-400 mb-2">
              {{ t('landing.pricing_badge') }}
            </div>
            <h2 class="text-xl sm:text-3xl font-black text-white">{{ t('landing.pricing_title') }}</h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-2 leading-6">
              {{ locale === 'ar' ? 'اشتراك المنصة منفصل تماماً عن تكلفة رسائل Meta. ابدأ مجاناً برقم واحد ثم اختر حد الأرقام المناسب.' : 'Platform subscriptions are fully separate from Meta message costs. Start free with one number, then choose the right number limit.' }}
            </p>
          </div>

          <div v-if="loadingPlans" class="flex justify-center py-10">
            <div class="w-9 h-9 rounded-full border-4 border-slate-800 border-t-emerald-500 animate-spin"></div>
          </div>

          <div v-else class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            <article
              v-for="plan in plans"
              :key="plan.slug"
              class="relative rounded-2xl border bg-slate-900/80 p-4 sm:p-5 flex flex-col"
              :class="plan.is_popular ? 'border-emerald-500/50 shadow-xl shadow-emerald-500/10' : 'border-slate-800'"
            >
              <div v-if="plan.is_popular" class="absolute -top-2.5 right-4 rounded-full bg-emerald-500 px-2.5 py-0.5 text-[9px] font-black text-slate-950">
                {{ locale === 'ar' ? 'الأكثر اختياراً' : 'Popular' }}
              </div>

              <h3 class="text-base sm:text-lg font-black text-white mb-1">{{ pricingPlanName(plan) }}</h3>
              <p class="min-h-10 text-[11px] font-semibold leading-5 text-slate-400 mb-4">{{ pricingPlanDescription(plan) }}</p>

              <div class="flex items-baseline gap-1.5 mb-4">
                <span class="text-3xl font-black text-white">{{ pricingPriceLabel(plan.price) }}</span>
                <span v-if="Number(plan.price) > 0" class="text-[11px] font-bold text-slate-500">{{ locale === 'ar' ? '/ شهرياً' : '/ month' }}</span>
              </div>

              <div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 mb-4">
                <p class="text-xs font-black text-emerald-400">{{ plan.meta_numbers_limit }} {{ locale === 'ar' ? 'أرقام Meta إجمالاً' : 'total Meta numbers' }}</p>
                <p class="text-[10px] font-bold text-slate-500 mt-1">Telegram: {{ plan.telegram_enabled ? (locale === 'ar' ? 'متاح' : 'Included') : '—' }}</p>
              </div>

              <ul class="space-y-2 mb-5">
                <li v-for="feature in pricingPlanFeatures(plan)" :key="feature" class="flex items-start gap-2 text-[11px] font-bold leading-5 text-slate-300">
                  <Check class="w-3.5 h-3.5 shrink-0 text-emerald-400 mt-0.5" />
                  <span>{{ feature }}</span>
                </li>
              </ul>

              <router-link
                to="/register"
                class="mt-auto rounded-xl py-2.5 text-center text-xs font-black transition-all active:scale-[0.98]"
                :class="plan.is_popular ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400' : 'bg-slate-800 text-white hover:bg-slate-700 border border-slate-700'"
              >
                {{ plan.is_free ? (locale === 'ar' ? 'ابدأ مجاناً' : 'Start free') : (locale === 'ar' ? 'ابدأ ثم اشترك' : 'Start then subscribe') }}
              </router-link>
            </article>
          </div>

          <div class="mt-5 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-center">
            <p class="text-xs sm:text-sm font-bold leading-6 text-emerald-100/90">
              {{ locale === 'ar' ? 'تكلفة رسائل WhatsApp تحسبها Meta حسب نوع الرسالة والبلد، ويتم شحنها كرصيد مستقل داخل Wavixa.' : 'WhatsApp message fees are set by Meta according to message type and country, and are recharged as an independent balance inside Wavixa.' }}
            </p>
          </div>
        </div>
      </section>

      <!-- FAQ SECTION (Compact Accordion) -->
      <section class="py-8 sm:py-14 bg-slate-900/40 border-t border-slate-800/80">
        <div class="max-w-3xl mx-auto px-3 sm:px-6">
          
          <div class="text-center mb-6 sm:mb-8">
            <h2 class="text-xl sm:text-3xl font-black text-white">{{ t('landing.faq_title') }}</h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-1">{{ t('landing.faq_subtitle') }}</p>
          </div>

          <div class="space-y-2.5">
            <div 
              v-for="(faq, fIndex) in [
                { q: t('landing.faq_1_q'), a: t('landing.faq_1_a') },
                { q: t('landing.faq_2_q'), a: t('landing.faq_2_a') },
                { q: t('landing.faq_3_q'), a: t('landing.faq_3_a') },
                { q: t('landing.faq_4_q'), a: t('landing.faq_4_a') },
                { q: t('landing.faq_5_q'), a: t('landing.faq_5_a') },
              ]" 
              :key="fIndex"
              class="rounded-xl border border-slate-800 bg-slate-900/80 overflow-hidden"
            >
              <button 
                @click="toggleFaq(fIndex)"
                class="w-full px-4 py-3 text-left flex items-center justify-between text-xs sm:text-sm font-bold text-white hover:text-emerald-400 transition-colors cursor-pointer"
                :class="isRTL ? 'text-right' : 'text-left'"
              >
                <span>{{ faq.q }}</span>
                <ChevronDown 
                  class="w-4 h-4 text-slate-400 transition-transform duration-200" 
                  :class="{ 'rotate-180 text-emerald-400': expandedFaq === fIndex }"
                />
              </button>
              <div 
                v-if="expandedFaq === fIndex" 
                class="px-4 pb-3 text-xs text-slate-300 leading-relaxed border-t border-slate-800/60 pt-2 font-medium bg-slate-950/40"
              >
                {{ faq.a }}
              </div>
            </div>
          </div>

        </div>
      </section>

      <!-- FINAL HIGH-CONVERTING CTA BANNER -->
      <section class="py-10 sm:py-16 relative overflow-hidden bg-gradient-to-b from-slate-950 to-[#070b14]">
        <div class="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 text-center relative z-10">
          <div class="p-6 sm:p-12 rounded-3xl bg-gradient-to-r from-emerald-950/70 via-slate-900 to-teal-950/70 border border-emerald-500/30 shadow-2xl">
            <h2 class="text-xl sm:text-4xl font-black text-white mb-2 sm:mb-3">
              {{ t('landing.cta_banner_title') }}
            </h2>
            <p class="text-xs sm:text-base text-slate-300 max-w-xl mx-auto mb-5 sm:mb-8 font-medium">
              {{ t('landing.cta_banner_subtitle') }}
            </p>
            
            <div class="flex flex-col sm:flex-row items-center justify-center gap-3 max-w-sm mx-auto">
              <router-link 
                to="/register" 
                class="w-full sm:w-auto flex-1 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 px-6 py-3.5 rounded-xl font-black text-xs sm:text-sm transition-all shadow-lg shadow-emerald-500/25 active:scale-98 flex items-center justify-center gap-2"
              >
                <span>{{ t('landing.cta_banner_button') }}</span>
                <Rocket class="w-4 h-4" />
              </router-link>

              <a 
                :href="companyWhatsAppUrl()" 
                target="_blank" 
                class="w-full sm:w-auto bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white px-5 py-3.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2"
              >
                <Headphones class="w-4 h-4 text-emerald-400" />
                <span>{{ locale === 'ar' ? 'تحدث مع المبيعات' : 'Talk to Sales' }}</span>
              </a>
            </div>

            <div class="mt-4 text-[11px] text-slate-400 flex flex-wrap items-center justify-center gap-3">
              <span>✓ {{ locale === 'ar' ? 'إعداد فوري في دقيقتين' : '2-Min Instant Setup' }}</span>
              <span>✓ {{ locale === 'ar' ? 'لا حاجة لبطاقة ائتمان' : 'No Credit Card Required' }}</span>
              <span>✓ {{ locale === 'ar' ? 'دعم فني مباشر 24/7' : '24/7 Live Support' }}</span>
            </div>
          </div>
        </div>
      </section>

    </main>

    <!-- ULTRA-CLEAN MODERN FOOTER -->
    <footer class="border-t border-slate-800 bg-[#05080f] py-8 text-xs text-slate-400">
      <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div class="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
          
          <!-- Col 1: Brand Info -->
          <div class="col-span-2 md:col-span-1">
            <div class="flex items-center gap-2 mb-2">
              <img :src="logo" alt="Wavixa" class="h-6 w-auto" />
              <span class="text-sm font-black text-white">WAVIXA</span>
            </div>
            <p class="text-[11px] text-slate-400 leading-relaxed font-medium mb-3">
              {{ t('landing.footer_desc') }}
            </p>
            <span class="inline-flex items-center gap-1 text-[10px] text-emerald-400 font-bold bg-emerald-950/60 border border-emerald-500/30 px-2 py-0.5 rounded">
              Meta Approved Tech Solution
            </span>
          </div>

          <!-- Col 2: Navigation -->
          <div>
            <h4 class="text-xs font-black text-white mb-2.5">{{ t('landing.footer_products') }}</h4>
            <ul class="space-y-1.5 text-[11px]">
              <li><a href="#channels" class="hover:text-emerald-400 transition-colors">{{ t('landing.nav_channels') }}</a></li>
              <li><a href="#features" class="hover:text-emerald-400 transition-colors">{{ t('landing.nav_features') }}</a></li>
              <li><a href="#pricing" class="hover:text-emerald-400 transition-colors">{{ t('landing.nav_pricing') }}</a></li>
              <li><router-link to="/api-docs" class="hover:text-emerald-400 transition-colors">{{ t('landing.nav_api_docs') }}</router-link></li>
            </ul>
          </div>

          <!-- Col 3: Legal & Support -->
          <div>
            <h4 class="text-xs font-black text-white mb-2.5">{{ t('landing.footer_developers') }}</h4>
            <ul class="space-y-1.5 text-[11px]">
              <li><a :href="companyWhatsAppUrl()" target="_blank" class="hover:text-emerald-400 transition-colors">WhatsApp Support</a></li>
              <li><router-link to="/api-docs" class="hover:text-emerald-400 transition-colors">API Docs & SDK</router-link></li>
              <li><router-link to="/login" class="hover:text-emerald-400 transition-colors">{{ t('landing.login') }}</router-link></li>
              <li><router-link to="/register" class="hover:text-emerald-400 transition-colors">{{ t('landing.start_free') }}</router-link></li>
            </ul>
          </div>

          <!-- Col 4: Status & Contact -->
          <div class="col-span-2 md:col-span-1">
            <h4 class="text-xs font-black text-white mb-2.5">{{ locale === 'ar' ? 'دعم النظام' : 'System Support' }}</h4>
            <div class="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
              <div class="flex items-center gap-2 text-[10px] text-slate-400 whitespace-nowrap">
                <a href="mailto:support@wavixa.net" class="truncate hover:text-emerald-400 transition-colors">support@wavixa.net</a>
                <span class="text-slate-700">|</span>
                <a
                  :href="companyWhatsAppUrl(locale === 'ar' ? 'أحتاج إلى الدعم في الموقع' : 'I need support on the website')"
                  target="_blank"
                  rel="noopener"
                  class="hover:text-emerald-400 transition-colors font-bold"
                  dir="ltr"
                >{{ COMPANY_WHATSAPP_LOCAL_DISPLAY }}</a>
              </div>
            </div>
          </div>

        </div>

        <!-- Copyright -->
        <div class="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <div>© {{ new Date().getFullYear() }} Wavixa.net. {{ t('landing.footer_rights') }}</div>
          <div class="flex items-center gap-3">
            <span>WhatsApp Business API Cloud</span>
          </div>
        </div>

      </div>
    </footer>
  </div>
</template>
