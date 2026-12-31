import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AccountStatus,
  ActionPlanItem,
  AIUsageRecord,
  AuditLog,
  BrandKit,
  BusinessDiagnosis,
  BusinessMemoryItem,
  BusinessMetricEntry,
  BusinessProfile,
  CompetitorRecord,
  Conversation,
  DocumentRecord,
  FeedbackItem,
  GeneratedVisual,
  Goal,
  HealthDimensionInput,
  HealthHistorySnapshot,
  ImageAnalysisRecord,
  KnowledgeItem,
  ManagedFeatureRecord,
  MarketResearchRecord,
  Message,
  NotificationItem,
  PaymentRecord,
  PublicUser,
  ResponseFeedback,
  SavedItem,
  SiteAsset,
  SiteConfig,
  SocialAccountConnection,
  SocialPostDraft,
  Strategy,
  SubscriptionRecord,
  SubscriptionStatus,
  SubscriptionTier,
  SupportTicket,
  UserPreferences,
  UserRole,
} from '../shared/types.ts';
import { normalizeSubscriptionTier } from '../shared/entitlements.ts';
import { createInitialDeGlobalKnowledgeItems, DEGLOBAL_SEED_VERSION } from './deglobalSeed.ts';

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  verificationToken?: string;
  onboardingCompleted: boolean;
  deglobalAuthorized?: boolean;
  googleSub?: string;
  avatarUrl?: string;
  verifiedPhone?: string;
  phoneVerifiedAt?: string;
  phoneVerificationCodeHash?: string;
  phoneVerificationPending?: string;
  phoneVerificationExpiresAt?: string;
  authProviders?: Array<'password' | 'google'>;
  subscriptionTier: SubscriptionTier;
  subscriptionStatus: SubscriptionStatus;
  billingCycle: 'monthly' | 'annual';
  preferences: UserPreferences;
  loginCount: number;
  createdAt: string;
  lastLoginAt?: string;
  lastActiveAt?: string;
  passwordUpdatedAt?: string;
}

export interface StoredSocialConnection extends SocialAccountConnection {
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: string;
}

export interface PasswordResetToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  used: boolean;
}

export interface PaymentIntentRecord {
  id: string;
  userId: string;
  txRef: string;
  tier: SubscriptionTier;
  billingCycle: 'monthly' | 'annual';
  amountUsd: number;
  status: 'pending' | 'verified' | 'failed';
  createdAt: string;
  verifiedAt?: string;
}

export interface AnalyticsEvent {
  id: string;
  userId?: string;
  event: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface DatabaseState {
  users: StoredUser[];
  passwordResets: PasswordResetToken[];
  businessProfiles: BusinessProfile[];
  businessMemories: BusinessMemoryItem[];
  healthInputs: Record<string, HealthDimensionInput[]>; // keyed by userId
  healthHistory: HealthHistorySnapshot[];
  conversations: Conversation[];
  messages: Message[];
  savedItems: SavedItem[];
  diagnoses: BusinessDiagnosis[];
  strategies: Strategy[];
  actionPlans: ActionPlanItem[];
  goals: Goal[];
  documents: DocumentRecord[];
  imageAnalyses: ImageAnalysisRecord[];
  businessMetrics: BusinessMetricEntry[];
  competitors: CompetitorRecord[];
  marketResearch: MarketResearchRecord[];
  socialConnections: StoredSocialConnection[];
  socialPosts: SocialPostDraft[];
  brandKits: BrandKit[];
  generatedVisuals: GeneratedVisual[];
  feedbackItems: FeedbackItem[];
  responseFeedback: ResponseFeedback[];
  knowledgeBase: KnowledgeItem[];
  knowledgeSeedVersion: number;
  notifications: NotificationItem[];
  aiUsage: AIUsageRecord[];
  subscriptions: SubscriptionRecord[];
  payments: PaymentRecord[];
  paymentIntents: PaymentIntentRecord[]; // kept for backward compatibility
  processedWebhookEvents: string[];
  auditLogs: AuditLog[];
  supportTickets: SupportTicket[];
  analyticsEvents: AnalyticsEvent[];
  managedFeatures: ManagedFeatureRecord[];
  siteAssets: SiteAsset[];
  siteConfig: SiteConfig;
  adminConfig: {
    claimed: boolean;
    claimedAt?: string;
    claimedByUserId?: string;
    fallbackPasscodeHash?: string;
    sessionSecretKey?: string;
  };
}

export const DEFAULT_HEALTH_DIMENSIONS: Omit<HealthDimensionInput, 'score' | 'metricNote'>[] = [
  { key: 'revenue', label: 'Revenue Momentum' },
  { key: 'sales', label: 'Sales Conversion' },
  { key: 'marketing', label: 'Marketing Reach' },
  { key: 'customer_acquisition', label: 'Customer Acquisition' },
  { key: 'customer_retention', label: 'Customer Retention' },
  { key: 'operations', label: 'Operational Execution' },
  { key: 'finance', label: 'Financial Discipline' },
  { key: 'productivity', label: 'Team & Personal Productivity' },
  { key: 'team', label: 'Team Alignment' },
  { key: 'strategy', label: 'Strategic Clarity' },
];

export function createDefaultHealthDimensions(): HealthDimensionInput[] {
  return DEFAULT_HEALTH_DIMENSIONS.map((d) => ({
    ...d,
    score: null,
    metricNote: '',
  }));
}

export function createDefaultPreferences(): UserPreferences {
  return {
    theme: 'light',
    aiTone: 'adaptive',
    includeBusinessMemory: true,
    language: 'en',
    customLanguage: '',
    country: 'NG',
    preferredCurrency: 'USD',
    notifications: {
      goalReminders: true,
      actionDeadlines: true,
      reviewReminders: true,
      subscriptionEvents: true,
    },
  };
}

export function createDefaultManagedFeatures(): ManagedFeatureRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'counselor',
      name: 'AI Business Counselor',
      description: 'Live voice and chat business advisory grounded in your saved Business Memory.',
      category: 'Advisory',
      section: 'counselor',
      status: 'available',
      reason: '',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'diagnosis',
      name: 'Business Diagnosis',
      description: 'Investigate root causes across sales, marketing, operations, and finance.',
      category: 'Advisory',
      section: 'diagnosis',
      status: 'available',
      reason: '',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'strategy',
      name: 'Strategy Engine',
      description: 'Turn diagnosed issues into structured strategies with KPIs and action plans.',
      category: 'Planning',
      section: 'strategy',
      status: 'available',
      reason: '',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'visuals',
      name: 'Visual Studio',
      description: 'Design branded marketing flyers and promotional graphics.',
      category: 'Creative',
      section: 'visuals',
      status: 'premium',
      reason: 'Requires Starter plan or higher',
      requiredTier: 'STARTER',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'workbenches',
      name: 'Marketing, Sales & Operations',
      description: 'Practical execution workbenches for campaigns, sales, and SOPs.',
      category: 'Execution',
      section: 'marketing',
      status: 'premium',
      reason: 'Requires Starter plan or higher',
      requiredTier: 'STARTER',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'market',
      name: 'Market & Competitor Intelligence',
      description: 'Grounded market briefs and competitor comparisons.',
      category: 'Intelligence',
      section: 'market',
      status: 'premium',
      reason: 'Requires Growth plan or higher',
      requiredTier: 'GROWTH',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'documents',
      name: 'Document & Image Vision',
      description: 'Upload PDFs, spreadsheets, decks, and business images for analysis.',
      category: 'Intelligence',
      section: 'documents',
      status: 'premium',
      reason: 'Requires Pro plan or higher',
      requiredTier: 'PRO',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'billing',
      name: 'Subscription Checkout (Flutterwave)',
      description: 'Upgrade, manage, and renew workspace subscription plans.',
      category: 'Billing',
      section: 'billing',
      status: 'available',
      reason: '',
      enabled: true,
      isCore: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export const OWNER_ADMIN_EMAIL = (
  process.env.EMINEX_OWNER_EMAIL?.trim().toLowerCase() || 'michaeluchennaezeudu@gmail.com'
);

export const DATA_DIR = process.env.EMINEX_DATA_DIR
  ? path.resolve(process.env.EMINEX_DATA_DIR)
  : path.resolve(process.cwd(), '.data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'eminex-db.json');

export function createDefaultSiteConfig(): SiteConfig {
  return {
    siteName: 'Eminex AI',
    tagline: 'Your AI Business Partner',
    heroHeadline: 'Make Smarter Business Decisions With Structured AI Intelligence',
    heroSubheadline:
      'Built for founders, small business owners, and operators who need more than generic answers. Eminex learns your business context, investigates root causes, generates executable action plans, and tracks real progress.',
    heroBannerUrl: '',
    logoUrl: '',
    announcementEnabled: false,
    announcementText: '',
    announcementTone: 'info',
    maintenanceMode: false,
    maintenanceMessage:
      'Eminex AI is currently undergoing scheduled maintenance. Please check back shortly.',
    aiGlobalDirective: '',
    defaultLanguage: 'en',
    supportEmail: '',
    footerNote: '',
    taxEnabled: true,
    taxRatePercent: 7.5,
    taxLabel: 'Transaction Tax & VAT',
    taxCountry: 'NG',
    taxNewsSummary: '',
    taxNewsCheckedAt: '',
    updatedAt: new Date().toISOString(),
  };
}

function createEmptyState(): DatabaseState {
  return {
    users: [],
    passwordResets: [],
    businessProfiles: [],
    businessMemories: [],
    healthInputs: {},
    healthHistory: [],
    conversations: [],
    messages: [],
    savedItems: [],
    diagnoses: [],
    strategies: [],
    actionPlans: [],
    goals: [],
    documents: [],
    imageAnalyses: [],
    businessMetrics: [],
    competitors: [],
    marketResearch: [],
    socialConnections: [],
    socialPosts: [],
    brandKits: [],
    generatedVisuals: [],
    feedbackItems: [],
    responseFeedback: [],
    knowledgeBase: createInitialDeGlobalKnowledgeItems(),
    knowledgeSeedVersion: DEGLOBAL_SEED_VERSION,
    notifications: [],
    aiUsage: [],
    subscriptions: [],
    payments: [],
    paymentIntents: [],
    processedWebhookEvents: [],
    auditLogs: [],
    supportTickets: [],
    analyticsEvents: [],
    managedFeatures: createDefaultManagedFeatures(),
    siteAssets: [],
    siteConfig: createDefaultSiteConfig(),
    adminConfig: {
      claimed: false,
    },
  };
}

let cachedState: DatabaseState | null = null;
let dbVersion = 0;
let dirty = false;
let scheduledFlush = false;
let writeInFlight: Promise<void> = Promise.resolve();
let shutdownHooksRegistered = false;

// Fast O(1) lookup maps synchronized with cachedState
const userByIdIndex = new Map<string, StoredUser>();
const userByEmailIndex = new Map<string, StoredUser>();
const profileByUserIdIndex = new Map<string, BusinessProfile>();
const subscriptionByUserIdIndex = new Map<string, SubscriptionRecord>();

export function rebuildIndexes(state: DatabaseState): void {
  userByIdIndex.clear();
  userByEmailIndex.clear();
  profileByUserIdIndex.clear();
  subscriptionByUserIdIndex.clear();

  for (const u of state.users) {
    userByIdIndex.set(u.id, u);
    userByEmailIndex.set(u.email.toLowerCase(), u);
  }
  for (const p of state.businessProfiles) {
    profileByUserIdIndex.set(p.userId, p);
  }
  for (const s of state.subscriptions) {
    subscriptionByUserIdIndex.set(s.userId, s);
  }
}

export function getDbVersion(): number {
  return dbVersion;
}

export function findUserById(db: DatabaseState, userId: string): StoredUser | undefined {
  if (db === cachedState) {
    const hit = userByIdIndex.get(userId);
    if (hit) return hit;
  }
  return db.users.find((u) => u.id === userId);
}

export function findUserByEmail(db: DatabaseState, email: string): StoredUser | undefined {
  const lower = email.trim().toLowerCase();
  if (db === cachedState) {
    const hit = userByEmailIndex.get(lower);
    if (hit) return hit;
  }
  return db.users.find((u) => u.email.trim().toLowerCase() === lower);
}

export function getUserSubscription(db: DatabaseState, userId: string): SubscriptionRecord | undefined {
  if (db === cachedState) {
    const hit = subscriptionByUserIdIndex.get(userId);
    if (hit) return hit;
  }
  return db.subscriptions.find((s) => s.userId === userId);
}

function normalizeStatus(status: unknown, tier: SubscriptionTier): SubscriptionStatus {
  if (status === 'canceled') return 'cancelled';
  const valid: SubscriptionStatus[] = [
    'free',
    'pending',
    'active',
    'past_due',
    'failed',
    'cancelled',
    'expired',
  ];
  if (typeof status === 'string' && valid.includes(status as SubscriptionStatus)) {
    return status as SubscriptionStatus;
  }
  return tier === 'FREE' ? 'free' : 'active';
}

function migrateLoadedState(parsed: Partial<DatabaseState>): { state: DatabaseState; changed: boolean } {
  let changed = false;
  const base = createEmptyState();
  const state: DatabaseState = {
    ...base,
    ...parsed,
    knowledgeBase: Array.isArray(parsed.knowledgeBase) ? parsed.knowledgeBase : base.knowledgeBase,
    knowledgeSeedVersion:
      typeof parsed.knowledgeSeedVersion === 'number' ? parsed.knowledgeSeedVersion : 0,
    imageAnalyses: Array.isArray(parsed.imageAnalyses) ? parsed.imageAnalyses : [],
    businessMetrics: Array.isArray(parsed.businessMetrics) ? parsed.businessMetrics : [],
    competitors: Array.isArray(parsed.competitors) ? parsed.competitors : [],
    marketResearch: Array.isArray(parsed.marketResearch) ? parsed.marketResearch : [],
    socialConnections: Array.isArray(parsed.socialConnections) ? parsed.socialConnections : [],
    socialPosts: Array.isArray(parsed.socialPosts) ? parsed.socialPosts : [],
    brandKits: Array.isArray(parsed.brandKits) ? parsed.brandKits : [],
    generatedVisuals: Array.isArray(parsed.generatedVisuals) ? parsed.generatedVisuals : [],
    feedbackItems: Array.isArray(parsed.feedbackItems) ? parsed.feedbackItems : [],
    responseFeedback: Array.isArray(parsed.responseFeedback) ? parsed.responseFeedback : [],
    businessMemories: Array.isArray(parsed.businessMemories) ? parsed.businessMemories : [],
    healthHistory: Array.isArray(parsed.healthHistory) ? parsed.healthHistory : [],
    adminConfig: {
      ...base.adminConfig,
      ...(parsed.adminConfig || {}),
    },
    subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
    payments: Array.isArray(parsed.payments) ? parsed.payments : [],
    paymentIntents: Array.isArray(parsed.paymentIntents) ? parsed.paymentIntents : [],
    processedWebhookEvents: Array.isArray(parsed.processedWebhookEvents)
      ? parsed.processedWebhookEvents
      : [],
    managedFeatures: Array.isArray(parsed.managedFeatures)
      ? parsed.managedFeatures
      : base.managedFeatures,
    siteAssets: Array.isArray(parsed.siteAssets) ? parsed.siteAssets : [],
    siteConfig: {
      ...createDefaultSiteConfig(),
      ...(parsed.siteConfig || {}),
    },
  };

  // Backfill any newly added core managed features without overwriting admin edits
  const existingFeatureIds = new Set(state.managedFeatures.map((f) => f.id));
  for (const seedFeature of createDefaultManagedFeatures()) {
    if (!existingFeatureIds.has(seedFeature.id)) {
      state.managedFeatures.push(seedFeature);
      changed = true;
    }
  }

  if (state.knowledgeSeedVersion < DEGLOBAL_SEED_VERSION) {
    const existingIds = new Set(state.knowledgeBase.map((k) => k.id));
    for (const seedItem of createInitialDeGlobalKnowledgeItems()) {
      if (!existingIds.has(seedItem.id)) {
        state.knowledgeBase.push(seedItem);
      }
    }
    state.knowledgeSeedVersion = DEGLOBAL_SEED_VERSION;
    changed = true;
  }

  for (const bp of state.businessProfiles) {
    if (typeof bp.competitorsSummary !== 'string') { bp.competitorsSummary = ''; changed = true; }
    if (typeof bp.marketingStrategy !== 'string') { bp.marketingStrategy = ''; changed = true; }
    if (typeof bp.strengths !== 'string') { bp.strengths = ''; changed = true; }
    if (typeof bp.weaknesses !== 'string') { bp.weaknesses = ''; changed = true; }
    if (typeof bp.opportunities !== 'string') { bp.opportunities = ''; changed = true; }
    if (typeof bp.priorities !== 'string') { bp.priorities = ''; changed = true; }
  }

  for (const u of state.users) {
    const normalizedTier = normalizeSubscriptionTier(u.subscriptionTier);
    if (u.subscriptionTier !== normalizedTier) {
      u.subscriptionTier = normalizedTier;
      changed = true;
    }
    const rawStatus = u.subscriptionStatus as unknown;
    const normalized = normalizeStatus(rawStatus, u.subscriptionTier);
    if (rawStatus !== normalized) {
      u.subscriptionStatus = normalized;
      changed = true;
    }
    if (!u.accountStatus) {
      u.accountStatus = 'active';
      changed = true;
    }
    if (typeof u.loginCount !== 'number') {
      u.loginCount = u.lastLoginAt ? 1 : 0;
      changed = true;
    }
    if (!u.lastActiveAt) {
      u.lastActiveAt = u.lastLoginAt || u.createdAt;
      changed = true;
    }
    const defaultPrefs = createDefaultPreferences();
    if (!u.preferences) {
      u.preferences = defaultPrefs;
      changed = true;
    } else {
      if (!u.preferences.language) { u.preferences.language = defaultPrefs.language; changed = true; }
      if (typeof u.preferences.customLanguage !== 'string') { u.preferences.customLanguage = ''; changed = true; }
      if (!u.preferences.country) { u.preferences.country = defaultPrefs.country; changed = true; }
      if (!u.preferences.preferredCurrency) { u.preferences.preferredCurrency = defaultPrefs.preferredCurrency; changed = true; }
    }

    // Backfill normalized subscription record if missing
    const hasSub = state.subscriptions.some((s) => s.userId === u.id);
    if (!hasSub) {
      state.subscriptions.push({
        id: crypto.randomUUID(),
        userId: u.id,
        tier: u.subscriptionTier,
        billingCycle: u.billingCycle || 'monthly',
        status: u.subscriptionTier === 'FREE' ? 'free' : normalizeStatus(u.subscriptionStatus, u.subscriptionTier),
        provider: u.subscriptionTier === 'FREE' ? 'manual' : 'flutterwave',
        transactionCurrency: u.preferences.preferredCurrency || 'USD',
        country: u.preferences.country || 'NG',
        startDate: u.createdAt,
        createdAt: u.createdAt,
        updatedAt: u.createdAt,
      });
      changed = true;
    }
  }

  for (const s of state.subscriptions) {
    const nt = normalizeSubscriptionTier(s.tier);
    if (s.tier !== nt) {
      s.tier = nt;
      changed = true;
    }
  }

  for (const p of state.payments) {
    const nt = normalizeSubscriptionTier(p.tier);
    if (p.tier !== nt) {
      p.tier = nt;
      changed = true;
    }
    if (p.canonicalUsdPrice === undefined) {
      p.canonicalUsdPrice = p.amountUsd;
      changed = true;
    }
    if (!p.transactionCurrency) {
      p.transactionCurrency = p.currency || 'USD';
      changed = true;
    }
    if (!p.paymentProvider) {
      p.paymentProvider = 'flutterwave';
      changed = true;
    }
    if (!p.refundStatus) {
      p.refundStatus = p.status === 'refunded' ? 'refunded' : 'none';
      changed = true;
    }
  }

  for (const a of state.aiUsage) {
    const nt = normalizeSubscriptionTier(a.subscriptionTier);
    if (a.subscriptionTier !== nt) {
      a.subscriptionTier = nt;
      changed = true;
    }
  }

  // Backfill normalized payment records from legacy paymentIntents if not already represented
  if (state.paymentIntents.length > 0) {
    const existingTxRefs = new Set(state.payments.map((p) => p.txRef));
    for (const intent of state.paymentIntents) {
      const nt = normalizeSubscriptionTier(intent.tier);
      if (intent.tier !== nt) {
        intent.tier = nt;
        changed = true;
      }
      if (!existingTxRefs.has(intent.txRef)) {
        state.payments.push({
          id: intent.id,
          userId: intent.userId,
          txRef: intent.txRef,
          tier: nt,
          billingCycle: intent.billingCycle,
          amountUsd: intent.amountUsd,
          canonicalUsdPrice: intent.amountUsd,
          transactionCurrency: 'USD',
          amountCharged: intent.amountUsd,
          processingFee: 0,
          applicableTax: 0,
          totalPayable: intent.amountUsd,
          paymentProvider: 'flutterwave',
          refundStatus: 'none',
          currency: 'USD',
          status:
            intent.status === 'verified'
              ? 'successful'
              : intent.status === 'failed'
              ? 'failed'
              : 'pending',
          webhookVerified: intent.status === 'verified',
          invoiceNumber: `INV-${intent.txRef.slice(-8).toUpperCase()}`,
          createdAt: intent.createdAt,
          verifiedAt: intent.verifiedAt,
        });
        existingTxRefs.add(intent.txRef);
        changed = true;
      }
    }
  }

  return { state, changed };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function registerShutdownFlush(): void {
  if (shutdownHooksRegistered) return;
  shutdownHooksRegistered = true;
  const flushOnExit = () => {
    try {
      flushDbSync();
    } catch {
      // ignore during exit
    }
  };
  process.once('SIGINT', () => {
    flushOnExit();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    flushOnExit();
    process.exit(0);
  });
  process.once('beforeExit', flushOnExit);
}

async function performAsyncWrite(snapshotJson: string): Promise<void> {
  ensureDataDir();
  const tmpFile = `${DB_FILE}.${crypto.randomUUID()}.tmp`;
  await fs.promises.writeFile(tmpFile, snapshotJson, { mode: 0o600 });
  await fs.promises.rename(tmpFile, DB_FILE);
}

export function flushDbSync(): void {
  if (!cachedState || !dirty) return;
  ensureDataDir();
  dirty = false;
  const tmpFile = `${DB_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(cachedState), { mode: 0o600 });
  fs.renameSync(tmpFile, DB_FILE);
}

export async function flushDb(): Promise<void> {
  if (cachedState && dirty) {
    const json = JSON.stringify(cachedState);
    dirty = false;
    writeInFlight = writeInFlight
      .then(() => performAsyncWrite(json))
      .catch((err) => {
        console.error('Database write error:', err);
      });
  }
  await writeInFlight;
}

export function loadDb(): DatabaseState {
  registerShutdownFlush();
  if (cachedState) return cachedState;
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) {
    cachedState = createEmptyState();
    rebuildIndexes(cachedState);
    saveDb(cachedState, true);
    return cachedState;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    const { state, changed } = migrateLoadedState(parsed);
    cachedState = state;
    rebuildIndexes(cachedState);
    if (changed) {
      saveDb(cachedState);
    }
    return cachedState;
  } catch (err) {
    console.error('Failed to read database file, initializing clean state:', err);
    cachedState = createEmptyState();
    rebuildIndexes(cachedState);
    return cachedState;
  }
}

/**
 * Updates in-memory state + O(1) indexes synchronously, and coalesces rapid mutations
 * into a single atomic non-blocking disk write on microtask completion.
 */
export function saveDb(state: DatabaseState, immediateSync = false): void {
  cachedState = state;
  dbVersion += 1;
  dirty = true;
  rebuildIndexes(state);

  if (immediateSync) {
    flushDbSync();
    return;
  }

  if (!scheduledFlush) {
    scheduledFlush = true;
    queueMicrotask(() => {
      scheduledFlush = false;
      if (!cachedState || !dirty) return;
      const json = JSON.stringify(cachedState);
      dirty = false;
      writeInFlight = writeInFlight
        .then(() => performAsyncWrite(json))
        .catch((err) => {
          console.error('Async database persistence failed:', err);
        });
    });
  }
}

export function toPublicUser(user: StoredUser): PublicUser {
  const providers: Array<'password' | 'google'> = Array.isArray(user.authProviders)
    ? [...user.authProviders]
    : user.passwordHash
    ? ['password']
    : [];
  if (user.googleSub && !providers.includes('google')) {
    providers.push('google');
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    accountStatus: user.accountStatus ?? 'active',
    emailVerified: user.emailVerified,
    onboardingCompleted: user.onboardingCompleted,
    deglobalAuthorized: Boolean(
      user.deglobalAuthorized || user.role === 'admin' || user.role === 'super_admin'
    ),
    avatarUrl: user.avatarUrl || undefined,
    verifiedPhone: user.verifiedPhone || undefined,
    phoneVerifiedAt: user.phoneVerifiedAt || undefined,
    authProviders: providers,
    hasPassword: Boolean(user.passwordHash && user.passwordHash.trim().length > 0),
    subscriptionTier: normalizeSubscriptionTier(user.subscriptionTier),
    subscriptionStatus: normalizeStatus(user.subscriptionStatus, normalizeSubscriptionTier(user.subscriptionTier)),
    billingCycle: user.billingCycle,
    preferences: {
      ...createDefaultPreferences(),
      ...(user.preferences || {}),
      notifications: {
        ...createDefaultPreferences().notifications,
        ...(user.preferences?.notifications || {}),
      },
    },
    loginCount: user.loginCount ?? 0,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    lastActiveAt: user.lastActiveAt,
  };
}

export function getOrCreateBrandKit(
  db: DatabaseState,
  userId: string,
  persist = true
): BrandKit {
  let kit = db.brandKits.find((b) => b.userId === userId);
  if (!kit) {
    const profile = getOrCreateBusinessProfile(db, userId, false);
    kit = {
      id: crypto.randomUUID(),
      userId,
      brandName: profile.companyName || '',
      tagline: '',
      primaryColor: '#2563EB',
      secondaryColor: '#0F172A',
      accentColor: '#10B981',
      stylePreference: 'Modern executive & clean contrast',
      contactInfo: '',
      logoDataUrl: '',
      updatedAt: new Date().toISOString(),
    };
    db.brandKits.push(kit);
    if (persist) saveDb(db);
  }
  return kit;
}

export function toSafeSocialConnection(conn: StoredSocialConnection): SocialAccountConnection {
  const { accessToken: _at, refreshToken: _rt, tokenExpiresAt: _te, ...safe } = conn;
  return safe;
}

export function getOrCreateBusinessProfile(
  db: DatabaseState,
  userId: string,
  persist = true
): BusinessProfile {
  let profile =
    db === cachedState
      ? profileByUserIdIndex.get(userId)
      : db.businessProfiles.find((p) => p.userId === userId);

  if (!profile) {
    profile = {
      id: crypto.randomUUID(),
      userId,
      companyName: '',
      industry: '',
      location: '',
      businessStage: '',
      businessModel: '',
      targetMarket: '',
      productsServices: '',
      goalsSummary: '',
      challengesSummary: '',
      teamSize: '',
      maturity: '',
      description: '',
      additionalContext: '',
      competitorsSummary: '',
      marketingStrategy: '',
      strengths: '',
      weaknesses: '',
      opportunities: '',
      priorities: '',
      updatedAt: new Date().toISOString(),
    };
    db.businessProfiles.push(profile);
    if (db === cachedState) profileByUserIdIndex.set(userId, profile);
    if (persist) saveDb(db);
  }
  return profile;
}

export function getOrCreateSubscription(
  db: DatabaseState,
  user: StoredUser,
  persist = true
): SubscriptionRecord {
  let sub = getUserSubscription(db, user.id);
  if (!sub) {
    const now = new Date().toISOString();
    sub = {
      id: crypto.randomUUID(),
      userId: user.id,
      tier: user.subscriptionTier,
      billingCycle: user.billingCycle,
      status: user.subscriptionTier === 'FREE' ? 'free' : normalizeStatus(user.subscriptionStatus, user.subscriptionTier),
      provider: user.subscriptionTier === 'FREE' ? 'manual' : 'flutterwave',
      startDate: now,
      createdAt: now,
      updatedAt: now,
    };
    db.subscriptions.unshift(sub);
    if (db === cachedState) subscriptionByUserIdIndex.set(user.id, sub);
    if (persist) saveDb(db);
  }
  return sub;
}

export function getUserHealthDimensions(
  db: DatabaseState,
  userId: string,
  persist = true
): HealthDimensionInput[] {
  if (!db.healthInputs[userId]) {
    db.healthInputs[userId] = createDefaultHealthDimensions();
    if (persist) saveDb(db);
  }
  return db.healthInputs[userId];
}

export function appendAuditLog(
  db: DatabaseState,
  entry: { actorUserId?: string; actorEmail?: string; event: string; detail: string; ip?: string },
  persist = true
): void {
  db.auditLogs.unshift({
    id: crypto.randomUUID(),
    actorUserId: entry.actorUserId,
    actorEmail: entry.actorEmail,
    event: entry.event,
    detail: entry.detail,
    ip: entry.ip,
    createdAt: new Date().toISOString(),
  });
  if (db.auditLogs.length > 2000) {
    db.auditLogs.length = 2000;
  }
  if (persist) saveDb(db);
}

export function appendNotification(
  db: DatabaseState,
  userId: string,
  notif: Omit<NotificationItem, 'id' | 'userId' | 'read' | 'createdAt'>,
  persist = true
): NotificationItem {
  const item: NotificationItem = {
    id: crypto.randomUUID(),
    userId,
    type: notif.type,
    title: notif.title,
    message: notif.message,
    read: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(item);
  if (db.notifications.length > 5000) {
    db.notifications.length = 5000;
  }
  if (persist) saveDb(db);
  return item;
}

export function trackAnalyticsEvent(
  db: DatabaseState,
  event: string,
  userId?: string,
  metadata?: Record<string, string | number | boolean>,
  persist = true
): void {
  db.analyticsEvents.unshift({
    id: crypto.randomUUID(),
    userId,
    event,
    metadata,
    createdAt: new Date().toISOString(),
  });
  if (db.analyticsEvents.length > 5000) {
    db.analyticsEvents.length = 5000;
  }
  if (persist) saveDb(db);
}

/**
 * Reconciles cancelled or past-due paid subscriptions once their renewal / grace period expires.
 * Safely transitions the user back to FREE while keeping all business memory, goals, strategies,
 * action plans, conversations, and files intact.
 */
export function reconcileSubscriptionLifecycle(db: DatabaseState, user: StoredUser): boolean {
  if (user.subscriptionTier === 'FREE') return false;
  const sub = getUserSubscription(db, user.id);
  if (!sub) return false;

  const nowMs = Date.now();
  let shouldExpire = false;

  if (sub.status === 'cancelled' && sub.renewalDate) {
    const endMs = new Date(sub.renewalDate).getTime();
    if (Number.isFinite(endMs) && endMs <= nowMs) {
      shouldExpire = true;
    }
  } else if (sub.status === 'past_due' && sub.gracePeriodEndsAt) {
    const graceMs = new Date(sub.gracePeriodEndsAt).getTime();
    if (Number.isFinite(graceMs) && graceMs <= nowMs) {
      shouldExpire = true;
    }
  }

  if (!shouldExpire) return false;

  const previousTier = user.subscriptionTier;
  const nowIso = new Date(nowMs).toISOString();
  user.subscriptionTier = 'FREE';
  user.subscriptionStatus = 'expired';
  sub.tier = 'FREE';
  sub.status = 'expired';
  sub.updatedAt = nowIso;

  appendNotification(
    db,
    user.id,
    {
      type: 'subscription',
      title: 'Subscription Expired — Moved to Free Plan',
      message: `Your ${previousTier} subscription period ended. Your workspace moved to the Free plan and all your saved business data remains intact.`,
    },
    false
  );
  appendAuditLog(
    db,
    {
      actorUserId: user.id,
      actorEmail: user.email,
      event: 'subscription_expired_downgrade',
      detail: `Subscription automatically expired from ${previousTier} to FREE after end of term/grace period`,
    },
    false
  );
  return true;
}
