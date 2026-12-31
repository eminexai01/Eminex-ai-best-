import type {
  LanguageCode,
  PlanEntitlements,
  SubscriptionTier,
  SupportedCurrencyCode,
} from './types.ts';

// Set > 0 in the future to activate an annual discount across the entire billing engine
export const ANNUAL_DISCOUNT_PERCENT = 0;

export interface LanguageMetadata {
  code: LanguageCode;
  name: string;
  nativeName: string;
  minTier: SubscriptionTier;
  rtl?: boolean;
  aiCapabilityNote: string;
}

export const SUPPORTED_LANGUAGES: LanguageMetadata[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    minTier: 'FREE',
    aiCapabilityNote: 'Full native UI + deep executive AI advisory, analysis, and local business terminology.',
  },
  {
    code: 'pcm',
    name: 'Nigerian Pidgin',
    nativeName: 'Naija Pidgin',
    minTier: 'FREE',
    aiCapabilityNote: 'Localized interface + clear, practical Nigerian Pidgin business advice and marketing copy.',
  },
  {
    code: 'ha',
    name: 'Hausa',
    nativeName: 'Hausa',
    minTier: 'STARTER',
    aiCapabilityNote: 'Localized interface + Hausa AI business guidance, diagnosis, and content drafting.',
  },
  {
    code: 'yo',
    name: 'Yoruba',
    nativeName: 'Yorùbá',
    minTier: 'GROWTH',
    aiCapabilityNote: 'Localized interface + Yoruba AI advisory, marketing copy, and regional trade terminology.',
  },
  {
    code: 'ig',
    name: 'Igbo',
    nativeName: 'Igbo',
    minTier: 'GROWTH',
    aiCapabilityNote: 'Localized interface + Igbo AI advisory, marketing copy, and regional commerce context.',
  },
  {
    code: 'fr',
    name: 'French',
    nativeName: 'Français',
    minTier: 'PRO',
    aiCapabilityNote: 'Full French interface, executive strategy, analytics insights, and formal business copy.',
  },
  {
    code: 'sw',
    name: 'Swahili',
    nativeName: 'Kiswahili',
    minTier: 'PRO',
    aiCapabilityNote: 'Swahili UI + East African business terminology, advisory, and marketing content.',
  },
  {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    minTier: 'PRO',
    rtl: true,
    aiCapabilityNote: 'Full RTL Arabic interface + executive Arabic strategy, MENA market context, and copywriting.',
  },
  {
    code: 'am',
    name: 'Amharic',
    nativeName: 'አማርኛ',
    minTier: 'PRO',
    aiCapabilityNote: 'Amharic UI + AI advisory and Ethiopian business context where supported by the AI model.',
  },
  {
    code: 'custom',
    name: 'Custom Enterprise Language',
    nativeName: 'Custom Configurable',
    minTier: 'ENTERPRISE',
    aiCapabilityNote: 'Configurable target language for Enterprise teams; output fluency depends on underlying AI model support.',
  },
];

export interface CurrencyMetadata {
  code: SupportedCurrencyCode;
  name: string;
  symbol: string;
  flag: string;
  flutterwaveCheckoutSupported: boolean;
}

export const SUPPORTED_CURRENCIES: CurrencyMetadata[] = [
  { code: 'USD', name: 'US Dollar', symbol: '$', flag: '🇺🇸', flutterwaveCheckoutSupported: true },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', flag: '🇳🇬', flutterwaveCheckoutSupported: true },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GH₵', flag: '🇬🇭', flutterwaveCheckoutSupported: true },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', flag: '🇰🇪', flutterwaveCheckoutSupported: true },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', flag: '🇿🇦', flutterwaveCheckoutSupported: true },
  { code: 'GBP', name: 'British Pound', symbol: '£', flag: '🇬🇧', flutterwaveCheckoutSupported: true },
  { code: 'EUR', name: 'Euro', symbol: '€', flag: '🇪🇺', flutterwaveCheckoutSupported: true },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', flag: '🇨🇦', flutterwaveCheckoutSupported: true },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', flag: '🇦🇺', flutterwaveCheckoutSupported: false },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED', flag: '🇦🇪', flutterwaveCheckoutSupported: false },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', flag: '🇮🇳', flutterwaveCheckoutSupported: false },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', flag: '🇯🇵', flutterwaveCheckoutSupported: false },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', flag: '🇨🇳', flutterwaveCheckoutSupported: false },
];

export const CHECKOUT_SUPPORTED_CURRENCIES: SupportedCurrencyCode[] = SUPPORTED_CURRENCIES
  .filter((c) => c.flutterwaveCheckoutSupported)
  .map((c) => c.code);

export interface CountryOption {
  code: string;
  name: string;
  flag: string;
  defaultCurrency: SupportedCurrencyCode;
}

export const SUPPORTED_COUNTRIES: CountryOption[] = [
  { code: 'NG', name: 'Nigeria', flag: '🇳🇬', defaultCurrency: 'NGN' },
  { code: 'GH', name: 'Ghana', flag: '🇬🇭', defaultCurrency: 'GHS' },
  { code: 'KE', name: 'Kenya', flag: '🇰🇪', defaultCurrency: 'KES' },
  { code: 'ZA', name: 'South Africa', flag: '🇿🇦', defaultCurrency: 'ZAR' },
  { code: 'US', name: 'United States', flag: '🇺🇸', defaultCurrency: 'USD' },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧', defaultCurrency: 'GBP' },
  { code: 'CA', name: 'Canada', flag: '🇨🇦', defaultCurrency: 'CAD' },
  { code: 'EU', name: 'European Union', flag: '🇪🇺', defaultCurrency: 'EUR' },
  { code: 'ET', name: 'Ethiopia', flag: '🇪🇹', defaultCurrency: 'USD' },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪', defaultCurrency: 'AED' },
  { code: 'AU', name: 'Australia', flag: '🇦🇺', defaultCurrency: 'AUD' },
  { code: 'IN', name: 'India', flag: '🇮🇳', defaultCurrency: 'INR' },
  { code: 'JP', name: 'Japan', flag: '🇯🇵', defaultCurrency: 'JPY' },
  { code: 'CN', name: 'China', flag: '🇨🇳', defaultCurrency: 'CNY' },
];

function computeAnnualPrice(monthlyPriceUsd: number): number {
  const equivalent = monthlyPriceUsd * 12;
  if (ANNUAL_DISCOUNT_PERCENT <= 0) return equivalent;
  return Math.round(equivalent * (1 - ANNUAL_DISCOUNT_PERCENT / 100));
}

export const PLAN_CATALOG: Record<SubscriptionTier, PlanEntitlements> = {
  FREE: {
    tier: 'FREE',
    name: 'Free',
    monthlyPriceUsd: 0,
    annualPriceUsd: 0,
    annualDiscountPercent: ANNUAL_DISCOUNT_PERCENT,
    targetAudience: 'Founders & solo operators exploring Eminex',
    summary: 'Experience Eminex AI Business Counselor, Business Memory, 2 languages, and the free Currency Converter.',
    dailyAiRequests: 15,
    maxStrategies: 2,
    maxGoals: 3,
    maxActionItems: 8,
    maxDocuments: 1,
    allowedLanguages: ['en', 'pcm'],
    allowCustomLanguage: false,
    languageLevelLabel: '2 languages (English, Nigerian Pidgin)',
    features: {
      counselor: true,
      mvp1Tools: true,
      businessHealth: true,
      diagnosis: true,
      strategyEngine: true,
      actionPlans: true,
      goalsTracking: true,
      workbenches: false,
      documentIntelligence: false,
      researchAndReports: false,
      exports: true,
      teamMemory: false,
      imageIntelligence: true,
      businessAnalytics: true,
      marketIntelligence: false,
      socialIntelligence: false,
      visualStudio: true,
      currencyConverter: true,
    },
    highlights: [
      '15 AI advisory requests per day',
      '2 Languages: English & Nigerian Pidgin',
      'Business Profile, Health Score & Diagnosis',
      'Free Global Currency Converter utility',
      'Up to 3 active goals & 8 action items',
    ],
  },
  STARTER: {
    tier: 'STARTER',
    name: 'Starter',
    monthlyPriceUsd: 20,
    annualPriceUsd: computeAnnualPrice(20),
    annualDiscountPercent: ANNUAL_DISCOUNT_PERCENT,
    targetAudience: 'Early-stage founders building consistent weekly momentum',
    summary: 'Unlock execution workbenches, Social Content & Visual Studio, and 3 languages including Hausa.',
    dailyAiRequests: 60,
    maxStrategies: 10,
    maxGoals: 15,
    maxActionItems: 50,
    maxDocuments: 5,
    allowedLanguages: ['en', 'pcm', 'ha'],
    allowCustomLanguage: false,
    languageLevelLabel: '3 languages (English, Pidgin, Hausa)',
    features: {
      counselor: true,
      mvp1Tools: true,
      businessHealth: true,
      diagnosis: true,
      strategyEngine: true,
      actionPlans: true,
      goalsTracking: true,
      workbenches: true,
      documentIntelligence: false,
      researchAndReports: false,
      exports: true,
      teamMemory: false,
      imageIntelligence: true,
      businessAnalytics: true,
      marketIntelligence: false,
      socialIntelligence: true,
      visualStudio: true,
      currencyConverter: true,
    },
    highlights: [
      '60 AI requests per day',
      '3 Languages: English, Nigerian Pidgin & Hausa',
      'Marketing, Sales & Operations workbenches',
      'Social Content Intelligence & Visual Flyer Studio',
      'Up to 10 strategies, 15 goals & 50 action tasks',
    ],
  },
  GROWTH: {
    tier: 'GROWTH',
    name: 'Business',
    monthlyPriceUsd: 50,
    annualPriceUsd: computeAnnualPrice(50),
    annualDiscountPercent: ANNUAL_DISCOUNT_PERCENT,
    targetAudience: 'Growing SMEs & commercial operators scaling revenue',
    summary: 'Unlock Market & Competitor Intelligence, deeper Analytics, and 5 core languages (+ Yoruba & Igbo).',
    dailyAiRequests: 150,
    maxStrategies: 25,
    maxGoals: 40,
    maxActionItems: 160,
    maxDocuments: 15,
    allowedLanguages: ['en', 'pcm', 'ha', 'yo', 'ig'],
    allowCustomLanguage: false,
    languageLevelLabel: '5 languages (+ Yoruba, Igbo)',
    features: {
      counselor: true,
      mvp1Tools: true,
      businessHealth: true,
      diagnosis: true,
      strategyEngine: true,
      actionPlans: true,
      goalsTracking: true,
      workbenches: true,
      documentIntelligence: false,
      researchAndReports: false,
      exports: true,
      teamMemory: false,
      imageIntelligence: true,
      businessAnalytics: true,
      marketIntelligence: true,
      socialIntelligence: true,
      visualStudio: true,
      currencyConverter: true,
    },
    highlights: [
      '150 AI requests per day',
      '5 Languages: English, Pidgin, Hausa, Yoruba & Igbo',
      'Market Research & Competitor Comparison Engine',
      'Business Analytics Explainer & full KPI charts',
      'Up to 25 strategies & 160 tracked action items',
    ],
  },
  PRO: {
    tier: 'PRO',
    name: 'Pro',
    recommended: true,
    monthlyPriceUsd: 100,
    annualPriceUsd: computeAnnualPrice(100),
    annualDiscountPercent: ANNUAL_DISCOUNT_PERCENT,
    targetAudience: 'Established businesses, multi-channel brands & advisors',
    summary: 'Unlock Document Intelligence, Executive Reports, all 9 core languages (incl. Arabic RTL & Amharic), and high daily capacity.',
    dailyAiRequests: 500,
    maxStrategies: 75,
    maxGoals: 150,
    maxActionItems: 650,
    maxDocuments: 40,
    allowedLanguages: ['en', 'pcm', 'ha', 'yo', 'ig', 'fr', 'sw', 'ar', 'am'],
    allowCustomLanguage: false,
    languageLevelLabel: 'All 9 languages (+ French, Swahili, Arabic RTL, Amharic)',
    features: {
      counselor: true,
      mvp1Tools: true,
      businessHealth: true,
      diagnosis: true,
      strategyEngine: true,
      actionPlans: true,
      goalsTracking: true,
      workbenches: true,
      documentIntelligence: true,
      researchAndReports: true,
      exports: true,
      teamMemory: true,
      imageIntelligence: true,
      businessAnalytics: true,
      marketIntelligence: true,
      socialIntelligence: true,
      visualStudio: true,
      currencyConverter: true,
    },
    highlights: [
      '500 AI requests per day',
      'All 9 Languages (+ French, Swahili, Arabic RTL & Amharic)',
      'Document Intelligence (PDF/DOCX/XLSX analysis & Q&A)',
      'Executive Research & Periodic Business Reviews',
      'Full Business Memory & workspace JSON/Markdown export',
    ],
  },
  EXPERTISE: {
    tier: 'EXPERTISE',
    name: 'Expertise',
    monthlyPriceUsd: 250,
    annualPriceUsd: computeAnnualPrice(250),
    annualDiscountPercent: ANNUAL_DISCOUNT_PERCENT,
    targetAudience: 'High-growth companies, consultancies & regional leaders',
    summary: 'All 9 core languages (including RTL Arabic & Amharic), priority AI rate limits, and 2,000 daily requests.',
    dailyAiRequests: 2000,
    maxStrategies: 300,
    maxGoals: 600,
    maxActionItems: 2500,
    maxDocuments: 200,
    allowedLanguages: ['en', 'pcm', 'ha', 'yo', 'ig', 'fr', 'sw', 'ar', 'am'],
    allowCustomLanguage: false,
    languageLevelLabel: '9 languages (+ Arabic RTL, Amharic)',
    features: {
      counselor: true,
      mvp1Tools: true,
      businessHealth: true,
      diagnosis: true,
      strategyEngine: true,
      actionPlans: true,
      goalsTracking: true,
      workbenches: true,
      documentIntelligence: true,
      researchAndReports: true,
      exports: true,
      teamMemory: true,
      imageIntelligence: true,
      businessAnalytics: true,
      marketIntelligence: true,
      socialIntelligence: true,
      visualStudio: true,
      currencyConverter: true,
    },
    highlights: [
      '2,000 AI requests per day with priority rate limits',
      'All 9 core languages including Arabic (RTL) & Amharic',
      'Up to 200 analyzed business documents & comparisons',
      'Deep cross-market & multi-currency advisory depth',
      'Full Business Memory, Brand Kit & Visual Studio suite',
    ],
  },
  ENTERPRISE: {
    tier: 'ENTERPRISE',
    name: 'Enterprise',
    monthlyPriceUsd: 500,
    annualPriceUsd: computeAnnualPrice(500),
    annualDiscountPercent: ANNUAL_DISCOUNT_PERCENT,
    targetAudience: 'Multi-unit organizations, regional groups & enterprise teams',
    summary: 'Full 10,000 daily AI capacity, all 9 core languages plus custom language expansion, and enterprise governance.',
    dailyAiRequests: 10000,
    maxStrategies: 5000,
    maxGoals: 5000,
    maxActionItems: 25000,
    maxDocuments: 1000,
    allowedLanguages: ['en', 'pcm', 'ha', 'yo', 'ig', 'fr', 'sw', 'ar', 'am', 'custom'],
    allowCustomLanguage: true,
    languageLevelLabel: 'All 9 core languages + configurable custom language',
    features: {
      counselor: true,
      mvp1Tools: true,
      businessHealth: true,
      diagnosis: true,
      strategyEngine: true,
      actionPlans: true,
      goalsTracking: true,
      workbenches: true,
      documentIntelligence: true,
      researchAndReports: true,
      exports: true,
      teamMemory: true,
      imageIntelligence: true,
      businessAnalytics: true,
      marketIntelligence: true,
      socialIntelligence: true,
      visualStudio: true,
      currencyConverter: true,
    },
    highlights: [
      '10,000 AI requests per day & highest burst limits',
      'All 9 languages + configurable custom language expansion',
      'Up to 1,000 documents & 5,000 strategies/goals',
      'Multi-division intelligence & enterprise support',
      'Full Business Memory, Security & Compliance controls',
    ],
  },
};

export const ORDERED_TIERS: SubscriptionTier[] = [
  'FREE',
  'STARTER',
  'GROWTH',
  'PRO',
  'EXPERTISE',
  'ENTERPRISE',
];

export const PUBLIC_ORDERED_TIERS: SubscriptionTier[] = [
  'FREE',
  'STARTER',
  'GROWTH',
  'PRO',
];

export function getFlutterwavePlanEnvKeys(
  tier: SubscriptionTier,
  billingCycle: 'monthly' | 'annual'
): string[] {
  const cycle = billingCycle.toUpperCase();
  if (tier === 'GROWTH') {
    return [`FLW_PLAN_BUSINESS_${cycle}`, `FLW_PLAN_GROWTH_${cycle}`];
  }
  if (tier === 'EXPERTISE') {
    return [`FLW_PLAN_EXPERTISE_${cycle}`, `FLW_PLAN_PROFESSIONAL_${cycle}`];
  }
  return [`FLW_PLAN_${tier}_${cycle}`];
}

export function normalizeSubscriptionTier(tier: unknown): SubscriptionTier {
  const upper = typeof tier === 'string' ? tier.trim().toUpperCase() : '';
  if (upper === 'BUSINESS') return 'GROWTH';
  if (upper === 'PROFESSIONAL') return 'EXPERTISE';
  if (ORDERED_TIERS.includes(upper as SubscriptionTier)) {
    return upper as SubscriptionTier;
  }
  return 'FREE';
}

export function getAnnualEquivalentUsd(plan: PlanEntitlements): number {
  if (!plan.monthlyPriceUsd || plan.monthlyPriceUsd <= 0) return 0;
  return plan.monthlyPriceUsd * 12;
}

export function getAnnualSavingsPercent(plan: PlanEntitlements): number {
  if (!plan.monthlyPriceUsd || !plan.annualPriceUsd || plan.monthlyPriceUsd <= 0) return 0;
  const fullYear = plan.monthlyPriceUsd * 12;
  if (plan.annualPriceUsd >= fullYear) return 0;
  return Math.round(((fullYear - plan.annualPriceUsd) / fullYear) * 100);
}

export function getEntitlements(tier: SubscriptionTier | string | undefined): PlanEntitlements {
  const normalized = normalizeSubscriptionTier(tier);
  return PLAN_CATALOG[normalized] ?? PLAN_CATALOG.FREE;
}

export function canAccessFeature(
  tier: SubscriptionTier | string | undefined,
  feature: keyof PlanEntitlements['features']
): boolean {
  return Boolean(getEntitlements(tier).features[feature]);
}

export function canAccessLanguage(
  tier: SubscriptionTier | string | undefined,
  language: LanguageCode,
  role?: string | null
): boolean {
  if (role === 'admin' || role === 'super_admin') return true;
  const ent = getEntitlements(tier);
  if (language === 'custom') return Boolean(ent.allowCustomLanguage);
  return ent.allowedLanguages.includes(language);
}

export function getTierRateLimitPerMinute(tier: SubscriptionTier | string | undefined): number {
  const normalized = normalizeSubscriptionTier(tier);
  if (normalized === 'ENTERPRISE' || normalized === 'EXPERTISE') return 40;
  if (normalized === 'PRO') return 25;
  if (normalized === 'GROWTH') return 18;
  if (normalized === 'STARTER') return 14;
  return 10;
}

export function getVoiceLocaleForLanguage(language: LanguageCode): string {
  switch (language) {
    case 'en':
      return 'en-NG';
    case 'pcm':
      return 'en-NG';
    case 'ha':
      return 'ha-NG';
    case 'yo':
      return 'yo-NG';
    case 'ig':
      return 'ig-NG';
    case 'fr':
      return 'fr-FR';
    case 'sw':
      return 'sw-KE';
    case 'ar':
      return 'ar-SA';
    case 'am':
      return 'am-ET';
    case 'custom':
    default:
      return 'en-US';
  }
}

export function getLanguageMeta(language: LanguageCode): LanguageMetadata {
  return SUPPORTED_LANGUAGES.find((l) => l.code === language) ?? SUPPORTED_LANGUAGES[0];
}

