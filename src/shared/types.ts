export type SubscriptionTier =
  | 'FREE'
  | 'STARTER'
  | 'GROWTH'
  | 'PRO'
  | 'EXPERTISE'
  | 'ENTERPRISE';

export type SubscriptionStatus =
  | 'free'
  | 'pending'
  | 'active'
  | 'past_due'
  | 'failed'
  | 'cancelled'
  | 'expired';

export type AccountStatus = 'active' | 'deactivated';

export type UserRole = 'user' | 'admin' | 'super_admin';
export type AIProviderName = 'gemini' | 'openai' | 'anthropic';

export type LanguageCode =
  | 'en'
  | 'pcm'
  | 'ha'
  | 'yo'
  | 'ig'
  | 'fr'
  | 'sw'
  | 'ar'
  | 'am'
  | 'custom';

export type SupportedCurrencyCode =
  | 'USD'
  | 'NGN'
  | 'GHS'
  | 'KES'
  | 'ZAR'
  | 'GBP'
  | 'EUR'
  | 'CAD'
  | 'AUD'
  | 'AED'
  | 'INR'
  | 'JPY'
  | 'CNY';

export type AITonePreference =
  | 'adaptive'
  | 'strategic'
  | 'concise'
  | 'detailed'
  | 'professional'
  | 'friendly'
  | 'expert'
  | 'beginner';

export interface UserPreferences {
  theme: 'light' | 'dark' | 'system';
  aiTone: AITonePreference;
  includeBusinessMemory: boolean;
  language: LanguageCode;
  customLanguage?: string;
  country: string;
  preferredCurrency: SupportedCurrencyCode;
  notifications: {
    goalReminders: boolean;
    actionDeadlines: boolean;
    reviewReminders: boolean;
    subscriptionEvents: boolean;
  };
}

export type VoiceDialect =
  | 'en-NG'
  | 'en-US'
  | 'en-GB'
  | 'en-ZA'
  | 'en-KE'
  | 'en-IN';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  onboardingCompleted: boolean;
  deglobalAuthorized?: boolean;
  avatarUrl?: string;
  verifiedPhone?: string;
  phoneVerifiedAt?: string;
  authProviders?: Array<'password' | 'google'>;
  hasPassword?: boolean;
  subscriptionTier: SubscriptionTier;
  subscriptionStatus: SubscriptionStatus;
  billingCycle: 'monthly' | 'annual';
  preferences: UserPreferences;
  loginCount: number;
  createdAt: string;
  lastLoginAt?: string;
  lastActiveAt?: string;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  tier: SubscriptionTier;
  billingCycle: 'monthly' | 'annual';
  status: SubscriptionStatus;
  provider: 'flutterwave' | 'manual';
  canonicalUsdPrice?: number;
  transactionCurrency?: string;
  country?: string;
  flwCustomerRef?: string;
  txRef?: string;
  paymentRef?: string;
  subscriptionRef?: string;
  startDate?: string;
  renewalDate?: string;
  gracePeriodEndsAt?: string;
  cancellationDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  txRef: string;
  flwTransactionId?: string;
  tier: SubscriptionTier;
  billingCycle: 'monthly' | 'annual';
  amountUsd: number;
  canonicalUsdPrice?: number;
  transactionCurrency?: string;
  amountCharged?: number;
  processingFee?: number;
  stampDuty?: number;
  platformTax?: number;
  applicableTax?: number;
  taxRatePercent?: number;
  taxLabel?: string;
  totalPayable?: number;
  paymentProvider?: 'flutterwave' | 'manual';
  refundStatus?: 'none' | 'partial' | 'refunded';
  country?: string;
  currency: string;
  status: 'pending' | 'successful' | 'failed' | 'cancelled' | 'refunded';
  failureReason?: string;
  webhookVerified: boolean;
  invoiceNumber: string;
  receiptUrl?: string;
  createdAt: string;
  verifiedAt?: string;
}

export interface BusinessProfile {
  id: string;
  userId: string;
  companyName: string;
  industry: string;
  location: string;
  businessStage: string;
  businessModel: string;
  targetMarket: string;
  productsServices: string;
  goalsSummary: string;
  challengesSummary: string;
  teamSize: string;
  maturity: string;
  description: string;
  additionalContext: string;
  competitorsSummary?: string;
  marketingStrategy?: string;
  strengths?: string;
  weaknesses?: string;
  opportunities?: string;
  priorities?: string;
  updatedAt: string;
}

export interface HealthDimensionInput {
  key:
    | 'revenue'
    | 'sales'
    | 'marketing'
    | 'customer_acquisition'
    | 'customer_retention'
    | 'operations'
    | 'finance'
    | 'productivity'
    | 'team'
    | 'strategy';
  label: string;
  score: number | null; // 0-100, null means user has not supplied data yet
  metricNote: string;
  updatedAt?: string;
}

export interface HealthDimensionInsight {
  key: HealthDimensionInput['key'];
  label: string;
  score: number | null;
  statusLabel: 'Strong' | 'Watch' | 'At Risk' | 'No Data';
  problem: string;
  evidence: string;
  recommendation: string;
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
}

export interface HealthHistorySnapshot {
  id: string;
  userId: string;
  overallScore: number;
  coverageCount: number;
  recordedAt: string;
}

export interface BusinessHealthSnapshot {
  overallScore: number | null;
  coverageCount: number;
  totalDimensions: number;
  confidenceNote: string;
  dimensions: HealthDimensionInput[];
  dimensionInsights?: HealthDimensionInsight[];
  aiSummary?: string;
  previousOverallScore?: number | null;
  scoreDelta?: number | null;
  lastSnapshotAt?: string | null;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  category: 'counselor' | 'marketing' | 'sales' | 'operations' | 'general';
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: AIProviderName;
  model?: string;
  createdAt: string;
}

export interface SavedItem {
  id: string;
  userId: string;
  sourceType: 'counselor' | 'tool' | 'diagnosis' | 'research';
  title: string;
  content: string;
  tags: string[];
  createdAt: string;
}

export interface DiagnosisCauseHypothesis {
  cause: string;
  classification: 'Observed Factor' | 'Hypothesis';
  confidence: 'High' | 'Medium' | 'Low';
  rationale: string;
}

export interface DiagnosisSolutionOption {
  id: string;
  title: string;
  whatToDo: string;
  whyItMayWork: string;
  objective: string;
  difficulty: 'Low' | 'Medium' | 'High';
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
  expectedOutcome: string;
  nextStep: string;
}

export interface DiagnosisVisualRecommendation {
  shouldSuggest: boolean;
  reason: string;
  suggestedCategory: VisualCategory;
  suggestedPlatform: VisualPlatformPreset;
  suggestedPrompt: string;
}

export interface BusinessDiagnosis {
  id: string;
  userId: string;
  problemStatement: string;
  symptoms: string[];
  possibleCauses: string[];
  rootCauses: string[];
  risks: string[];
  prioritizedProblems: { issue: string; severity: 'High' | 'Medium' | 'Low'; rationale: string }[];
  recommendedActions: { task: string; priority: 'High' | 'Medium' | 'Low'; kpi: string; reason: string }[];
  missingInformation: string[];
  workingAreas?: string[];
  weakAreas?: string[];
  causesWithHypotheses?: DiagnosisCauseHypothesis[];
  solutions?: DiagnosisSolutionOption[];
  visualRecommendation?: DiagnosisVisualRecommendation;
  createdAt: string;
}

export type StrategyCategory =
  | 'business'
  | 'marketing'
  | 'sales'
  | 'growth'
  | 'customer_acquisition'
  | 'positioning'
  | 'operational';

export interface Strategy {
  id: string;
  userId: string;
  category: StrategyCategory;
  title: string;
  objective: string;
  currentSituation: string;
  targetOutcome: string;
  assumptions: string[];
  keyActions: string[];
  resources: string[];
  risks: string[];
  metrics: string[];
  timeline: string;
  createdAt: string;
  updatedAt: string;
}

export type ActionStatus = 'Not started' | 'In progress' | 'Completed' | 'Blocked';
export type PriorityLevel = 'High' | 'Medium' | 'Low';

export interface ActionPlanItem {
  id: string;
  userId: string;
  strategyId?: string;
  domain: 'general' | 'marketing' | 'sales' | 'operations';
  task: string;
  description: string;
  priority: PriorityLevel;
  owner: string;
  deadline: string;
  status: ActionStatus;
  notes: string;
  kpi: string;
  createdAt: string;
  updatedAt: string;
}

export type GoalCategory = 'revenue' | 'customer' | 'sales' | 'marketing' | 'operational' | 'productivity';

export interface Goal {
  id: string;
  userId: string;
  category: GoalCategory;
  title: string;
  unit: string;
  targetValue: number;
  currentValue: number;
  deadline: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentRecord {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  fileType?: string;
  mimeType: string;
  sizeBytes: number;
  contentText: string;
  summary: string;
  keyFindings: string[];
  extractedMetrics?: string[];
  risks: string[];
  actionableRecommendations?: string[];
  createdAt: string;
}

export interface ImageAnalysisRecord {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  imageDataUrl: string;
  analysisGoal: string;
  visibleObservations: string[];
  whatIFound: string;
  whyItMatters: string;
  recommendedActions: Array<{
    action: string;
    priority: PriorityLevel;
    expectedObjective: string;
    nextStep: string;
  }>;
  missingContext: string[];
  createdAt: string;
}

export type MetricGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface BusinessMetricEntry {
  id: string;
  userId: string;
  period: string; // ISO date YYYY-MM-DD
  granularity: MetricGranularity;
  revenue: number | null;
  expenses: number | null;
  profit: number | null;
  salesCount: number | null;
  leadsCount: number | null;
  customersCount: number | null;
  conversionRatePct: number | null;
  marketingSpend: number | null;
  socialEngagement: number | null;
  notes: string;
  source: 'manual' | 'csv_import';
  createdAt: string;
  updatedAt: string;
}

export interface CompetitorComparisonReport {
  whereYouAreStronger: string[];
  whereCompetitorIsStronger: string[];
  marketGap: string[];
  whatToDoNext: string[];
  analyzedAt: string;
}

export interface CompetitorRecord {
  id: string;
  userId: string;
  name: string;
  websiteOrHandle: string;
  productsServices: string;
  positioning: string;
  targetAudience: string;
  marketingChannels: string;
  socialPresence: string;
  strengths: string;
  weaknesses: string;
  latestAiComparison?: CompetitorComparisonReport;
  createdAt: string;
  updatedAt: string;
}

export interface MarketResearchRecord {
  id: string;
  userId: string;
  query: string;
  sector: string;
  region: string;
  verifiedInformation: string[];
  aiAnalysis: string[];
  aiEstimatesAndForecasts: string[];
  keyOpportunities: string[];
  keyRisks: string[];
  recommendedNextSteps: string[];
  sources: Array<{ title: string; url: string }>;
  groundingUsed: boolean;
  createdAt: string;
}

export type SocialPlatform = 'facebook' | 'instagram' | 'linkedin' | 'x';

export interface SocialAnalysisReport {
  confirmedData: string[];
  aiInferences: string[];
  audienceAndPositioning: string;
  contentStrengths: string[];
  contentGaps: string[];
  recommendedActions: string[];
  analyzedAt: string;
}

export interface SocialAccountConnection {
  id: string;
  userId: string;
  platform: SocialPlatform;
  accountHandle: string;
  displayName: string;
  accountId?: string;
  profileUrl?: string;
  verificationMethod?: 'oauth' | 'manual_handle';
  status: 'connected' | 'disconnected' | 'error';
  connectedAt: string;
  lastSyncedAt?: string;
  followers?: number | null;
  reach?: number | null;
  impressions?: number | null;
  engagementRatePct?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  clicks?: number | null;
  videoViews?: number | null;
  syncNote?: string;
  latestAnalysis?: SocialAnalysisReport;
}

export interface SocialPostDraft {
  id: string;
  userId: string;
  platform: SocialPlatform;
  title: string;
  content: string;
  purpose: string;
  campaignGoal: string;
  scheduledFor: string;
  status: 'draft' | 'scheduled' | 'published' | 'publish_failed';
  externalPostId?: string;
  errorReason?: string;
  createdAt: string;
  updatedAt: string;
}

export type KnowledgeCategory =
  | 'company_overview'
  | 'history'
  | 'mission'
  | 'vision'
  | 'brand'
  | 'divisions'
  | 'services'
  | 'contact'
  | 'goals'
  | 'strategy'
  | 'projects'
  | 'faqs'
  | 'marketing'
  | 'operations'
  | 'documents'
  | 'market_intelligence';

export type KnowledgeVisibility = 'public' | 'private';

export interface KnowledgeAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  extractedSummary?: string;
}

export interface KnowledgeItem {
  id: string;
  organization: 'de_global';
  division: string;
  category: KnowledgeCategory;
  title: string;
  content: string;
  tags: string[];
  visibility: KnowledgeVisibility;
  sourceType: 'text' | 'document' | 'image';
  attachments?: KnowledgeAttachment[];
  createdByUserId: string;
  updatedByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: 'goal' | 'deadline' | 'review' | 'subscription' | 'system';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface AIUsageRecord {
  id: string;
  userId: string;
  feature: string;
  provider: AIProviderName;
  model: string;
  inputTokens: number;
  outputTokens: number;
  subscriptionTier: SubscriptionTier;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorUserId?: string;
  actorEmail?: string;
  event: string;
  detail: string;
  ip?: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: 'open' | 'reviewed';
  createdAt: string;
}

export interface PlanEntitlements {
  tier: SubscriptionTier;
  name: string;
  monthlyPriceUsd: number | null;
  annualPriceUsd: number | null;
  annualDiscountPercent?: number;
  recommended?: boolean;
  targetAudience: string;
  summary: string;
  dailyAiRequests: number;
  maxStrategies: number;
  maxGoals: number;
  maxActionItems: number;
  maxDocuments: number;
  allowedLanguages: LanguageCode[];
  allowCustomLanguage?: boolean;
  languageLevelLabel: string;
  features: {
    counselor: boolean;
    mvp1Tools: boolean;
    businessHealth: boolean;
    diagnosis: boolean;
    strategyEngine: boolean;
    actionPlans: boolean;
    goalsTracking: boolean;
    workbenches: boolean;
    documentIntelligence: boolean;
    researchAndReports: boolean;
    exports: boolean;
    teamMemory: boolean;
    imageIntelligence?: boolean;
    businessAnalytics?: boolean;
    marketIntelligence?: boolean;
    socialIntelligence?: boolean;
    visualStudio?: boolean;
    currencyConverter?: boolean;
  };
  highlights: string[];
  envMonthlyPlanId?: string;
  envAnnualPlanId?: string;
  nativeMonthlyAmount?: number;
  nativeMonthlyCurrency?: string;
  nativeAnnualAmount?: number;
  nativeAnnualCurrency?: string;
  syncedFromEnv?: boolean;
}

export interface AdminCustomerMetrics {
  range: '7d' | '30d' | '90d' | 'all';
  customers: {
    total: number;
    newToday: number;
    newThisWeek: number;
    newThisMonth: number;
    activeLast7d: number;
    inactiveOver14d: number;
    returningCustomers: number;
    deactivated: number;
    freeUsers: number;
    paidUsers: number;
    totalBusinessProfiles: number;
    completedBusinessProfiles: number;
  };
  engagement: {
    dau: number;
    wau: number;
    mau: number;
    totalLoginsRecorded: number;
    sessionsInRange: number;
    totalConversations: number;
    totalMessages: number;
    totalAiRequests: number;
    aiRequestsInRange: number;
    totalStrategies: number;
    totalActionPlans: number;
    totalDiagnoses: number;
    totalGoals: number;
    totalDocuments: number;
    retentionRate7dPercent: number | null;
    featureUsage: Record<string, number>;
  };
  subscriptionsAndRevenue: {
    tierCounts: Record<SubscriptionTier, number>;
    statusCounts: Record<SubscriptionStatus, number>;
    billingCycleCounts: { monthly: number; annual: number };
    freeToPaidConversionPercent: number;
    verifiedMrrUsd: number;
    verifiedArrUsd: number;
    totalVerifiedRevenueUsd: number;
    verifiedPaymentsCount: number;
    failedPaymentsCount: number;
    pendingPaymentsCount: number;
    refundedPaymentsCount?: number;
    cancelledSubscriptionsCount: number;
    pastDueSubscriptionsCount: number;
    revenueByPlan?: Record<SubscriptionTier, number>;
    revenueByCurrency?: Record<string, number>;
    revenueByCountry?: Record<string, number>;
  };
  localization?: {
    languageDistribution: Record<string, number>;
    currencyDistribution: Record<string, number>;
    countryDistribution: Record<string, number>;
  };
  security?: {
    securityEventsCount: number;
    failedPaymentEventsCount: number;
    rateLimitEventsCount: number;
    recentSecurityEventsCount7d: number;
  };
  openSupportTickets: number;
}

export interface AdminCustomerSummary {
  user: PublicUser;
  companyName: string;
  industry: string;
  profileCompleted: boolean;
  subscription: SubscriptionRecord | null;
  usage: {
    aiRequests: number;
    conversations: number;
    strategies: number;
    actionPlans: number;
    goals: number;
    diagnoses: number;
    documents: number;
  };
  totalVerifiedPaidUsd: number;
}

export interface AdminCustomerDetail {
  user: PublicUser;
  profile: BusinessProfile | null;
  subscription: SubscriptionRecord | null;
  payments: PaymentRecord[];
  usage: AdminCustomerSummary['usage'];
  recentActivity: { id: string; event: string; detail: string; createdAt: string }[];
}

export type VisualCategory =
  | 'Marketing Flyer'
  | 'Product Promotion'
  | 'Brand Awareness Graphic'
  | 'Social Media Post'
  | 'Discount / Offer Banner'
  | 'Business Event Flyer'
  | 'Launch Announcement'
  | 'Educational Carousel / Slide'
  | 'Quote / Brand Graphic'
  | 'Customer Testimonial Graphic'
  | 'Custom Prompt';

export type VisualPlatformPreset =
  | 'Instagram'
  | 'Facebook'
  | 'LinkedIn'
  | 'X'
  | 'WhatsApp'
  | 'Website'
  | 'General';

export type VisualAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';

export type VisualArtStyle =
  | 'auto'
  | 'marketing_flyer'
  | 'product_showcase'
  | 'editorial_scene'
  | 'creative_illustration'
  | 'business_graphic'
  | 'portrait_frame';

export type VisualRenderMode = 'flyer_with_copy' | 'clean_artwork';

export interface BrandKit {
  id: string;
  userId: string;
  brandName: string;
  tagline: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  stylePreference: string;
  contactInfo: string;
  logoDataUrl: string;
  updatedAt: string;
}

export interface VisualConceptSpec {
  headline: string;
  subheadline: string;
  valuePoints: string[];
  badgeText: string;
  ctaText: string;
  contactLine: string;
  refinedBrief: string;
  layoutStyle: 'executive_split' | 'bold_promo' | 'minimal_editorial';
  visualStyle?: VisualArtStyle;
  renderMode?: VisualRenderMode;
  artworkSvg?: string;
}

export interface GeneratedVisual {
  id: string;
  userId: string;
  category: VisualCategory;
  platformPreset: VisualPlatformPreset;
  aspectRatio: VisualAspectRatio;
  userPrompt: string;
  refinedPrompt: string;
  headline?: string;
  subheadline?: string;
  valuePoints?: string[];
  ctaText?: string;
  imageDataUrl: string;
  mimeType: string;
  includeLogo: boolean;
  diagnosisId?: string;
  createdAt: string;
}

export type FeedbackCategory =
  | 'Bug Report'
  | 'AI Accuracy Issue'
  | 'Feature Request'
  | 'UI / Design Feedback'
  | 'Performance Issue'
  | 'Social Integration Feedback'
  | 'Billing / Subscription Issue'
  | 'General Experience';

export type FeedbackStatus = 'new' | 'reviewing' | 'in_progress' | 'resolved' | 'closed';
export type FeedbackPriority = 'critical' | 'high' | 'medium' | 'low';

export interface FeedbackItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  category: FeedbackCategory;
  featureArea: string;
  pageContext: string;
  title: string;
  description: string;
  rating?: number | null;
  attachmentName?: string;
  attachmentDataUrl?: string;
  status: FeedbackStatus;
  priority: FeedbackPriority;
  adminNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResponseFeedback {
  id: string;
  userId: string;
  conversationId: string;
  messageId: string;
  rating: 'helpful' | 'not_helpful';
  reason: string;
  feature: string;
  createdAt: string;
}

export interface AdminFeedbackSummary {
  totalFeedback: number;
  openCount: number;
  criticalCount: number;
  helpfulResponseRatePct: number | null;
  totalResponseRatings: number;
  notHelpfulCount: number;
  byCategory: Record<string, number>;
  byStatus: Record<string, number>;
  recurringIssues: Array<{ topic: string; count: number; latestAt: string }>;
}

export type BusinessMemoryCategory =
  | 'business'
  | 'goals'
  | 'challenges'
  | 'strategies'
  | 'progress'
  | 'preferences';

export type BusinessMemorySource =
  | 'manual'
  | 'onboarding'
  | 'chat_consent'
  | 'profile_sync'
  | 'system';

export interface BusinessMemoryItem {
  id: string;
  userId: string;
  category: BusinessMemoryCategory;
  topicKey: string;
  title: string;
  content: string;
  source: BusinessMemorySource;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryConsentCandidate {
  id: string;
  category: BusinessMemoryCategory;
  topicKey: string;
  title: string;
  content: string;
  promptQuestion: string;
}

export type FeatureAvailabilityState =
  | 'available'
  | 'limited'
  | 'premium'
  | 'temporarily_unavailable'
  | 'maintenance'
  | 'coming_soon';

export interface FeatureStatusItem {
  id: string;
  name: string;
  description?: string;
  category?: string;
  section?: string;
  status: FeatureAvailabilityState;
  reason?: string;
  requiredTier?: SubscriptionTier;
  enabled?: boolean;
  isCore?: boolean;
  updatedAt?: string;
  updatedByEmail?: string;
}

export interface ManagedFeatureRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  section: string;
  status: FeatureAvailabilityState;
  reason: string;
  requiredTier?: SubscriptionTier;
  enabled: boolean;
  isCore: boolean;
  createdAt: string;
  updatedAt: string;
  updatedByEmail?: string;
}

export interface EngagementInsight {
  id: string;
  category: 'health' | 'goal' | 'action' | 'strategy' | 'metrics' | 'continuity';
  title: string;
  detail: string;
  targetSection?: string;
  actionLabel?: string;
}

export interface EngagementAchievement {
  id: string;
  title: string;
  description: string;
  metricLabel?: string;
}

export interface EngagementReminder {
  id: string;
  type: 'action_deadline' | 'goal_check_in' | 'periodic_review';
  title: string;
  detail: string;
  dueDate?: string;
  targetSection: string;
}

export interface EngagementSnapshot {
  dailyInsights: EngagementInsight[];
  achievements: EngagementAchievement[];
  consentedReminders: EngagementReminder[];
  suggestedFollowUps: string[];
  progressSummary: {
    completedActions: number;
    openActions: number;
    completedGoals: number;
    activeGoals: number;
    avgGoalProgressPct: number | null;
    healthScoreDelta: number | null;
  };
}

export type SiteAssetCategory =
  | 'logo'
  | 'hero_banner'
  | 'gallery'
  | 'audio'
  | 'document'
  | 'knowledge'
  | 'config'
  | 'general';

export type SiteAssetVisibility = 'public' | 'private';

export interface SiteAsset {
  id: string;
  title: string;
  description: string;
  category: SiteAssetCategory;
  visibility: SiteAssetVisibility;
  originalName: string;
  storedFileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  uploadedByUserId: string;
  uploadedByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaxNewsHeadline {
  title: string;
  source: string;
  publishedAt: string;
  url: string;
}

export interface TaxNewsReport {
  country: string;
  countryName: string;
  recommendedRatePercent: number | null;
  recommendedTaxLabel: string;
  effectiveStatus: string;
  summary: string;
  headlines: TaxNewsHeadline[];
  groundingSources: Array<{ title: string; url: string }>;
  sourceMethod: 'live_news_and_ai' | 'live_news_feed' | 'ai_search_grounding';
  checkedAt: string;
}

export interface SiteConfig {
  siteName: string;
  tagline: string;
  heroHeadline: string;
  heroSubheadline: string;
  heroBannerUrl: string;
  logoUrl: string;
  announcementEnabled: boolean;
  announcementText: string;
  announcementTone: 'info' | 'success' | 'warning';
  maintenanceMode: boolean;
  maintenanceMessage: string;
  aiGlobalDirective: string;
  defaultLanguage: LanguageCode;
  supportEmail: string;
  footerNote: string;
  taxEnabled?: boolean;
  taxRatePercent?: number;
  taxLabel?: string;
  taxCountry?: string;
  taxNewsSummary?: string;
  taxNewsCheckedAt?: string;
  updatedAt: string;
  updatedByEmail?: string;
}
