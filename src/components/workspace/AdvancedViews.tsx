import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Coins,
  Compass,
  Download,
  FileText,
  Flag,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  MessageSquare,
  Send,
  Share2,
  Shield,
  Sparkles,
  Star,
  Stethoscope,
  Swords,
  Target,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { PLAN_CATALOG, PUBLIC_ORDERED_TIERS } from '../../shared/entitlements.ts';
import { t } from '../../shared/i18n.ts';
import type {
  ActionPlanItem,
  BusinessHealthSnapshot,
  BusinessProfile,
  Conversation,
  DocumentRecord,
  EngagementSnapshot,
  FeatureStatusItem,
  FeedbackCategory,
  FeedbackItem,
  Goal,
  ImageAnalysisRecord,
  NotificationItem,
  PlanEntitlements,
  PublicUser,
  Strategy,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  MarkdownView,
  Select,
  Tabs,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

const JOURNEY_STAGES = [
  {
    step: '01 · Understand',
    title: 'Profile & Business Health',
    description: 'Keep your company context updated and track your 10 business health dimensions.',
    section: 'health',
    cta: 'Check Health',
    icon: BarChart3,
  },
  {
    step: '02 · Diagnose',
    title: 'Find Root Causes',
    description: 'Investigate slowing sales, rising costs, churn, or operational bottlenecks.',
    section: 'diagnosis',
    cta: 'Diagnose Issue',
    icon: Stethoscope,
  },
  {
    step: '03 · Strategize',
    title: 'Build Strategy',
    description: 'Turn business challenges into clear strategies with assumptions, risks, and KPIs.',
    section: 'strategy',
    cta: 'Create Strategy',
    icon: Compass,
  },
  {
    step: '04 · Plan',
    title: 'Action Plans',
    description: 'Break strategies into concrete tasks with owners, priorities, and deadlines.',
    section: 'actions',
    cta: 'Open Plans',
    icon: CheckSquare,
  },
  {
    step: '05 · Execute',
    title: 'Marketing, Sales & Ops',
    description: 'Generate campaigns, sales messaging, SOPs, and practical daily tools.',
    section: 'marketing',
    cta: 'Open Workbenches',
    icon: TrendingUp,
  },
  {
    step: '06 · Measure & Improve',
    title: 'Goals, Docs & Research',
    description: 'Track measurable targets, analyze documents, and review executive progress.',
    section: 'goals',
    cta: 'Track Goals',
    icon: Target,
  },
];

const QUICK_ASK_SUGGESTIONS = [
  'What should I prioritize this week to grow revenue?',
  'Help me diagnose why customer conversions slowed down.',
  'Create a practical 30-day marketing and outreach plan.',
];

const CORE_CAPABILITY_CARDS = [
  { title: 'Ask Eminex', desc: 'Executive partner advice grounded in your memory', section: 'counselor', icon: MessageSquare },
  { title: 'Analyze My Business', desc: 'Diagnose root causes & score health dimensions', section: 'diagnosis', icon: Stethoscope },
  { title: 'Visual Studio', desc: 'Design branded marketing flyers & promo graphics', section: 'visuals', icon: ImageIcon },
  { title: 'Currency Converter', desc: 'Live market rates & Eminex price estimator', section: 'currency', icon: Coins },
  { title: 'Upload a File', desc: 'Analyze PDF, DOCX, XLSX, PPTX, CSV & contracts', section: 'documents', icon: FileText },
  { title: 'View Business Analytics', desc: 'Track revenue, profit, leads & live charts', section: 'analytics', icon: BarChart3 },
  { title: 'Research My Market', desc: 'Grounded market briefs separating facts & estimates', section: 'market', icon: Globe },
  { title: 'Manage My Social Content', desc: 'Connect channels via OAuth & build calendars', section: 'social', icon: Share2 },
];

function getLocalGreeting(name: string): string {
  const hr = new Date().getHours();
  const part = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const first = name.trim().split(/\s+/)[0] || name.trim();
  return `${part}, ${first}`;
}

// --- 1. Executive Overview Dashboard ---
export const OverviewView: React.FC<{
  user: PublicUser;
  profile: BusinessProfile;
  health: BusinessHealthSnapshot;
  goals: Goal[];
  actionPlans: ActionPlanItem[];
  strategies: Strategy[];
  conversations: Conversation[];
  engagement?: EngagementSnapshot;
  entitlements: PlanEntitlements;
  dailyAiUsed: number;
  onNavigate: (section: string) => void;
  onAskEminex: (question: string) => void;
}> = ({
  user,
  profile,
  health,
  goals,
  actionPlans,
  strategies,
  conversations,
  engagement,
  entitlements,
  dailyAiUsed,
  onNavigate,
  onAskEminex,
}) => {
  const lang = user.preferences?.language;
  const [askQuestion, setAskQuestion] = useState('');
  const [showAllTools, setShowAllTools] = useState(false);
  const [featureStatuses, setFeatureStatuses] = useState<FeatureStatusItem[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ features: FeatureStatusItem[] }>('/api/features/status', { signal: controller.signal })
      .then((res) => setFeatureStatuses(res.features || []))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const completedActions = actionPlans.filter((a) => a.status === 'Completed').length;
  const openActions = actionPlans.filter((a) => a.status !== 'Completed');
  const isReturning =
    (user.loginCount ?? 0) > 1 ||
    conversations.length > 0 ||
    strategies.length > 0 ||
    actionPlans.length > 0 ||
    goals.length > 0;

  const weakestDimension = useMemo(() => {
    const scored = health.dimensions.filter((d): d is typeof d & { score: number } => d.score !== null);
    if (scored.length === 0) return null;
    return scored.reduce((min, cur) => (cur.score < min.score ? cur : min), scored[0]);
  }, [health.dimensions]);

  const currentPriority = useMemo(() => {
    const topOpen = openActions.find((a) => a.priority === 'High') || openActions[0];
    if (topOpen) {
      return {
        label: topOpen.task,
        detail: `${topOpen.priority} priority · ${topOpen.domain}${topOpen.deadline ? ` · Due ${topOpen.deadline}` : ''}`,
        section: 'actions',
      };
    }
    if (weakestDimension && weakestDimension.score < 60) {
      return {
        label: `Strengthen ${weakestDimension.label} (${weakestDimension.score}/100)`,
        detail: weakestDimension.metricNote || 'Lowest scored Business Health dimension right now.',
        section: 'health',
      };
    }
    if (profile.challengesSummary?.trim()) {
      return {
        label: profile.challengesSummary.trim(),
        detail: 'Saved primary challenge from your business profile.',
        section: 'diagnosis',
      };
    }
    if (profile.priorities?.length) {
      return {
        label: profile.priorities[0],
        detail: 'Primary focus selected during onboarding.',
        section: 'strategy',
      };
    }
    return {
      label: 'Set your current priority',
      detail: 'Score Business Health or tell Eminex what is happening in your business.',
      section: 'health',
    };
  }, [openActions, weakestDimension, profile.challengesSummary, profile.priorities]);

  const recommendedNextAction = useMemo(() => {
    if (health.coverageCount < 3) {
      return {
        title: 'Score Business Health',
        subtitle: `Only ${health.coverageCount}/${health.totalDimensions} health dimensions scored so far.`,
        cta: 'Update Health Score',
        section: 'health',
      };
    }
    if (openActions.length > 0) {
      return {
        title: 'Execute Top Open Action',
        subtitle: `${openActions.length} active action item${openActions.length === 1 ? '' : 's'} waiting in your execution plan.`,
        cta: 'Open Action Plans',
        section: 'actions',
      };
    }
    if (strategies.length === 0) {
      return {
        title: 'Diagnose & Build Strategy',
        subtitle: 'Turn your current challenge into a structured strategy and action plan.',
        cta: 'Diagnose Business',
        section: 'diagnosis',
      };
    }
    return {
      title: 'Continue Executive Advisory',
      subtitle: 'Review progress with Eminex AI grounded in your saved Business Memory.',
      cta: 'Ask Eminex',
      section: 'counselor',
    };
  }, [health.coverageCount, health.totalDimensions, openActions.length, strategies.length]);

  const prioritizedTools = useMemo(() => {
    const priorityText = (profile.priorities || '').toLowerCase();
    const scoreFor = (section: string): number => {
      let score = 0;
      if (section === 'counselor') score += 50;
      if (section === 'diagnosis' && (priorityText.includes('sales') || priorityText.includes('growth') || priorityText.includes('cost'))) score += 30;
      if (section === 'visuals' && priorityText.includes('marketing')) score += 35;
      if (section === 'social' && (priorityText.includes('marketing') || priorityText.includes('customer'))) score += 32;
      if (section === 'analytics' && (priorityText.includes('finance') || priorityText.includes('cash'))) score += 34;
      if (section === 'documents' && priorityText.includes('operations')) score += 28;
      if (section === 'market' && (priorityText.includes('competitor') || priorityText.includes('market') || priorityText.includes('pricing'))) score += 34;
      if (weakestDimension && weakestDimension.key === 'revenue' && section === 'analytics') score += 25;
      if (weakestDimension && weakestDimension.key === 'marketing' && section === 'visuals') score += 25;
      return score;
    };
    const statusById = new Map(featureStatuses.map((f) => [f.id, f]));
    const coreCards = CORE_CAPABILITY_CARDS.filter((card) => {
      const featureStatus = statusById.get(card.section);
      return featureStatus ? featureStatus.enabled !== false : true;
    }).map((card) => {
      const featureStatus = statusById.get(card.section);
      return { ...card, rank: scoreFor(card.section), featureStatus };
    });

    const coreIds = new Set(CORE_CAPABILITY_CARDS.map((c) => c.section));
    const customCards = featureStatuses
      .filter((f) => f.isCore === false && f.enabled !== false && !coreIds.has(f.id))
      .map((f) => ({
        title: f.name,
        desc: f.description || f.reason || `${f.category || 'Workspace'} feature`,
        section: f.section || 'counselor',
        icon: Sparkles,
        rank: 5,
        featureStatus: f,
      }));

    return [...coreCards, ...customCards].sort((a, b) => b.rank - a.rank);
  }, [profile.priorities, weakestDimension, featureStatuses]);

  const visibleTools = showAllTools ? prioritizedTools : prioritizedTools.slice(0, 4);

  const submitAsk = (e: React.FormEvent) => {
    e.preventDefault();
    if (!askQuestion.trim()) {
      onNavigate('counselor');
      return;
    }
    const q = askQuestion.trim();
    setAskQuestion('');
    onAskEminex(q);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            {getLocalGreeting(user.name)}
            {profile.companyName ? ` · ${profile.companyName}` : ''}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {profile.industry || 'Industry unset'} · {profile.businessStage || 'Stage unset'} ·{' '}
            {entitlements.name} {t(lang, 'common.plan', 'Plan')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => onNavigate('settings')}>
            <span>Memory & Preferences</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => onNavigate('help')}>
            <HelpCircle className="h-3.5 w-3.5" />
            <span>{t(lang, 'nav.help', 'Platform Guide')}</span>
          </Button>
          <Button size="sm" onClick={() => onNavigate('counselor')}>
            <span>{t(lang, 'overview.openCounselor')}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Executive Priority & Next Action Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400">
              Current Priority
            </p>
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {currentPriority.label}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{currentPriority.detail}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(currentPriority.section)}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer w-fit"
          >
            <span>Open Priority Area</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </Card>

        <Card className="border-blue-500/30 bg-blue-600/5 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400">
              Recommended Next Action
            </p>
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {recommendedNextAction.title}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {recommendedNextAction.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => onNavigate(recommendedNextAction.section)}>
              <span>{recommendedNextAction.cta}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
            {isReturning && conversations.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => onNavigate('counselor')}>
                Resume Last Chat
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Central Ask Eminex Partner Bar */}
      <Card className="border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-500" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              What is happening in your business?
            </h2>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
            Grounded in your saved Business Memory
          </span>
        </div>

        <form onSubmit={submitAsk} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={askQuestion}
            onChange={(e) => setAskQuestion(e.target.value)}
            placeholder={t(lang, 'overview.askPlaceholder')}
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          />
          <Button type="submit" className="shrink-0">
            <MessageSquare className="h-4 w-4" />
            <span>{t(lang, 'overview.askButton')}</span>
          </Button>
        </form>

        <div className="flex flex-wrap gap-2">
          {(engagement?.suggestedFollowUps?.length ? engagement.suggestedFollowUps : QUICK_ASK_SUGGESTIONS).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onAskEminex(s)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-slate-300 hover:border-blue-500/60 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left"
            >
              {s}
            </button>
          ))}
        </div>
      </Card>

      {/* Context-Aware Recommended Tools with Progressive Disclosure */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            {showAllTools ? 'All Workspace Tools' : 'Recommended Tools for Your Business'}
          </h2>
          <button
            type="button"
            onClick={() => setShowAllTools((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <span>{showAllTools ? 'Show fewer tools' : 'Show all workspace tools'}</span>
            {showAllTools ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {visibleTools.map((cap) => {
            const Icon = cap.icon;
            const fs = cap.featureStatus;
            return (
              <button
                key={cap.title}
                type="button"
                onClick={() => onNavigate(cap.section)}
                className="text-left rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0D1424] p-4 hover:border-blue-500/60 transition-colors cursor-pointer flex items-start gap-3"
              >
                <div className="rounded-lg bg-blue-600/10 p-2 text-blue-600 dark:text-blue-400 shrink-0">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="font-display text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {cap.title}
                    </p>
                    {fs && fs.status !== 'available' && (
                      <span className="font-mono text-[9px] uppercase text-amber-600 dark:text-amber-400 shrink-0">
                        {fs.status === 'premium'
                          ? 'PRO'
                          : fs.status === 'limited'
                          ? 'LIMITED'
                          : fs.status === 'maintenance'
                          ? 'MAINT'
                          : fs.status === 'coming_soon'
                          ? 'SOON'
                          : 'NOTICE'}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {cap.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <p className="text-xs text-slate-500 dark:text-slate-400">Business Health Score</p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
              {health.overallScore !== null ? `${health.overallScore}/100` : '--'}
            </span>
            {health.previousOverallScore !== null &&
              health.previousOverallScore !== undefined &&
              health.scoreDelta !== null &&
              health.scoreDelta !== undefined && (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    health.scoreDelta > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : health.scoreDelta < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-500'
                  }`}
                >
                  {health.scoreDelta > 0 ? `+${health.scoreDelta}` : health.scoreDelta} vs prev
                </span>
              )}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {health.coverageCount}/{health.totalDimensions} dimensions supplied
          </p>
        </Card>

        <Card>
          <p className="text-xs text-slate-500 dark:text-slate-400">Active Strategies</p>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
            {strategies.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('strategy')}
            className="mt-1 text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Open Strategy Engine →
          </button>
        </Card>

        <Card>
          <p className="text-xs text-slate-500 dark:text-slate-400">Action Execution</p>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
            {completedActions}/{actionPlans.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Tasks completed</p>
        </Card>

        <Card>
          <p className="text-xs text-slate-500 dark:text-slate-400">Daily AI Quota</p>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
            {dailyAiUsed}/{entitlements.dailyAiRequests}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Requests used today ({entitlements.name})
          </p>
        </Card>
      </div>

      {/* Personalized Daily Insights, Earned Progress & Consented Reminders */}
      {engagement &&
        (engagement.dailyInsights.length > 0 ||
          engagement.achievements.length > 0 ||
          engagement.consentedReminders.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Card className="lg:col-span-7 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span>Daily Business Insights</span>
                </h2>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  From your workspace data
                </span>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {engagement.dailyInsights.map((insight) => (
                  <div
                    key={insight.id}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {insight.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {insight.detail}
                      </p>
                    </div>
                    {insight.targetSection && insight.actionLabel && (
                      <button
                        type="button"
                        onClick={() => onNavigate(insight.targetSection!)}
                        className="shrink-0 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {insight.actionLabel}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Milestones &amp; Reminders</span>
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:underline cursor-pointer"
                >
                  Preferences
                </button>
              </div>

              {engagement.achievements.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Progress Recognized
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {engagement.achievements.slice(0, 3).map((ach) => (
                      <div
                        key={ach.id}
                        className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {ach.title}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                            {ach.description}
                          </p>
                        </div>
                        {ach.metricLabel && (
                          <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                            {ach.metricLabel}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {engagement.consentedReminders.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Upcoming Reminders
                  </p>
                  <div className="space-y-1.5">
                    {engagement.consentedReminders.slice(0, 3).map((rem) => (
                      <button
                        key={rem.id}
                        type="button"
                        onClick={() => onNavigate(rem.targetSection)}
                        className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] px-3 py-2 hover:border-blue-500/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {rem.title}
                          </p>
                          {rem.dueDate && (
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                              {rem.dueDate}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {rem.detail}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {engagement.achievements.length === 0 && engagement.consentedReminders.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Complete an action item, set a goal deadline, or improve your Business Health Score to track earned milestones and optional reminders here.
                </p>
              )}
            </Card>
          </div>
        )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Priority Actions */}
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Priority Open Actions
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('actions')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>

          {openActions.length === 0 ? (
            <EmptyState
              title="No open action items"
              description="Run a Business Diagnosis or build a Strategy to generate concrete execution tasks."
              action={
                <Button size="sm" variant="outline" onClick={() => onNavigate('diagnosis')}>
                  Diagnose a Problem
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {openActions.slice(0, 5).map((a) => (
                <div key={a.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                      {a.task}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {a.priority} priority · {a.status} {a.deadline ? `· Due ${a.deadline}` : ''}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                    {a.kpi || a.domain}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Active Goals & Recent Threads */}
        <div className="lg:col-span-5 space-y-6">
          <Card className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Tracked Goals
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Manage
              </button>
            </div>
            {goals.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No goals configured yet. Set revenue or customer targets under Goals.
              </p>
            ) : (
              <div className="space-y-3">
                {goals.slice(0, 4).map((g) => {
                  const pct = Math.min(100, Math.round((g.currentValue / g.targetValue) * 100));
                  return (
                    <div key={g.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {g.title}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Recent Advisory Threads
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('counselor')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Open Counselor
              </button>
            </div>
            {conversations.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No counselor threads started yet.
              </p>
            ) : (
              <div className="space-y-2">
                {conversations.slice(0, 3).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onNavigate('counselor')}
                    className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs hover:border-blue-500/50 cursor-pointer"
                  >
                    <p className="truncate font-medium text-slate-900 dark:text-white">{c.title}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {new Date(c.updatedAt).toLocaleDateString()}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Structured Core Journey: Understand -> Diagnose -> Strategize -> Plan -> Execute -> Measure & Improve */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Your Business Intelligence Journey
          </h2>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
            Understand → Diagnose → Strategize → Plan → Execute → Measure & Improve
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {JOURNEY_STAGES.map((stage) => {
            const Icon = stage.icon;
            return (
              <Card key={stage.step} className="flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                      {stage.step}
                    </span>
                    <Icon className="h-4 w-4 text-slate-400" />
                  </div>
                  <h3 className="mt-2 font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {stage.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {stage.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(stage.section)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer w-fit"
                >
                  <span>{stage.cta}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// --- 2. Business Profile & Eminex Business Memory ---
export const BusinessProfileView: React.FC<{
  profile: BusinessProfile;
  onProfileChange: (next: BusinessProfile) => void;
}> = ({ profile, onProfileChange }) => {
  const { notify } = useToast();
  const [form, setForm] = useState<BusinessProfile>(profile);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(profile.updatedAt || null);

  React.useEffect(() => {
    setForm(profile);
    setLastSavedAt(profile.updatedAt || null);
  }, [profile]);

  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const hasUnsavedChanges =
    form.companyName !== profile.companyName ||
    form.industry !== profile.industry ||
    form.location !== profile.location ||
    form.businessStage !== profile.businessStage ||
    form.businessModel !== profile.businessModel ||
    form.teamSize !== profile.teamSize ||
    form.targetMarket !== profile.targetMarket ||
    form.productsServices !== profile.productsServices ||
    form.description !== profile.description ||
    form.goalsSummary !== profile.goalsSummary ||
    form.challengesSummary !== profile.challengesSummary ||
    (form.competitorsSummary || '') !== (profile.competitorsSummary || '') ||
    (form.marketingStrategy || '') !== (profile.marketingStrategy || '') ||
    (form.strengths || '') !== (profile.strengths || '') ||
    (form.weaknesses || '') !== (profile.weaknesses || '') ||
    (form.opportunities || '') !== (profile.opportunities || '') ||
    (form.priorities || '') !== (profile.priorities || '') ||
    form.additionalContext !== profile.additionalContext;

  const submitSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiRequest<{ profile: BusinessProfile }>('/api/business-profile', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      onProfileChange(res.profile);
      setForm(res.profile);
      setLastSavedAt(res.profile.updatedAt);
      notify('Business Profile & Memory saved and verified.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Unable to save business profile. Your edits are still preserved.';
      setSaveError(msg);
      notify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetMemory = async () => {
    setResetting(true);
    try {
      const res = await apiRequest<{ profile: BusinessProfile }>('/api/business-profile', {
        method: 'DELETE',
      });
      onProfileChange(res.profile);
      setForm(res.profile);
      setConfirmReset(false);
      notify('Business Memory cleared.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to clear business memory.', 'error');
    } finally {
      setResetting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitSave();
  };

  const exportMemoryJson = async () => {
    try {
      const payload = await apiRequest('/api/memory/export');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `eminex-business-memory-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Business Memory exported as JSON.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to export memory.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Business Profile & Memory
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Information saved here is automatically injected into Eminex AI advisory, diagnosis, and strategy generation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={exportMemoryJson}>
            <Download className="h-3.5 w-3.5" />
            <span>Export Full Memory (JSON)</span>
          </Button>
          {!confirmReset ? (
            <Button variant="ghost" size="sm" onClick={() => setConfirmReset(true)}>
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Memory</span>
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              <Button variant="danger" size="sm" loading={resetting} onClick={handleResetMemory}>
                Confirm Reset
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      </div>

      <Card>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Company Name"
              value={form.companyName}
              onChange={(e) => setForm({ ...form, companyName: e.target.value })}
            />
            <Input
              label="Industry"
              value={form.industry}
              onChange={(e) => setForm({ ...form, industry: e.target.value })}
            />
            <Input
              label="Location / Market"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
            />
            <Input
              label="Business Stage"
              value={form.businessStage}
              onChange={(e) => setForm({ ...form, businessStage: e.target.value })}
            />
            <Input
              label="Business Model"
              value={form.businessModel}
              onChange={(e) => setForm({ ...form, businessModel: e.target.value })}
            />
            <Input
              label="Team Size"
              value={form.teamSize}
              onChange={(e) => setForm({ ...form, teamSize: e.target.value })}
            />
            <Input
              label="Target Market & Customers"
              value={form.targetMarket}
              onChange={(e) => setForm({ ...form, targetMarket: e.target.value })}
            />
            <Input
              label="Products & Services"
              value={form.productsServices}
              onChange={(e) => setForm({ ...form, productsServices: e.target.value })}
            />
          </div>

          <TextArea
            label="Business Description"
            rows={3}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TextArea
              label="Core Goals"
              rows={3}
              value={form.goalsSummary}
              onChange={(e) => setForm({ ...form, goalsSummary: e.target.value })}
            />
            <TextArea
              label="Current Challenges"
              rows={3}
              value={form.challengesSummary}
              onChange={(e) => setForm({ ...form, challengesSummary: e.target.value })}
            />
            <TextArea
              label="Key Competitors Summary"
              rows={2}
              value={form.competitorsSummary || ''}
              onChange={(e) => setForm({ ...form, competitorsSummary: e.target.value })}
              placeholder="Primary rivals and how buyers compare alternatives..."
            />
            <TextArea
              label="Current Marketing Strategy"
              rows={2}
              value={form.marketingStrategy || ''}
              onChange={(e) => setForm({ ...form, marketingStrategy: e.target.value })}
              placeholder="Acquisition channels, content cadence, referrals, ads..."
            />
            <TextArea
              label="Business Strengths"
              rows={2}
              value={form.strengths || ''}
              onChange={(e) => setForm({ ...form, strengths: e.target.value })}
            />
            <TextArea
              label="Weaknesses & Bottlenecks"
              rows={2}
              value={form.weaknesses || ''}
              onChange={(e) => setForm({ ...form, weaknesses: e.target.value })}
            />
            <TextArea
              label="Growth Opportunities"
              rows={2}
              value={form.opportunities || ''}
              onChange={(e) => setForm({ ...form, opportunities: e.target.value })}
            />
            <TextArea
              label="Immediate Priorities"
              rows={2}
              value={form.priorities || ''}
              onChange={(e) => setForm({ ...form, priorities: e.target.value })}
            />
          </div>
          <TextArea
            label="Additional Context & Preferences"
            rows={3}
            value={form.additionalContext}
            onChange={(e) => setForm({ ...form, additionalContext: e.target.value })}
            placeholder="Pricing tiers, constraints, competitive landscape, or seasonal cycles..."
          />

          {saveError && <ErrorBanner message={saveError} onRetry={submitSave} />}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {hasUnsavedChanges
                ? 'Unsaved edits'
                : lastSavedAt
                ? `Saved ${new Date(lastSavedAt).toLocaleString()}`
                : 'Synced'}
            </span>
            <Button type="submit" loading={saving}>
              Save Business Profile
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
};

// --- 3. Multimodal Document Intelligence, Image Vision & Research Reports ---
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read selected file'));
    reader.readAsDataURL(file);
  });
}

export const DocumentsAndResearchView: React.FC<{
  entitlements: PlanEntitlements;
  onUpgradeClick: () => void;
  onUsageBump: (used: number) => void;
}> = ({ entitlements, onUpgradeClick, onUsageBump }) => {
  const { notify } = useToast();
  const [tab, setTab] = useState<'documents' | 'images' | 'research'>(
    entitlements.features.documentIntelligence ? 'documents' : 'images'
  );
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loadedDocs, setLoadedDocs] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

  // Document upload / paste form
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');
  const [docBase64, setDocBase64] = useState<string | null>(null);
  const [docFileName, setDocFileName] = useState('notes.txt');
  const [docMime, setDocMime] = useState('text/plain');
  const [uploading, setUploading] = useState(false);
  const [question, setQuestion] = useState('');
  const [qaAnswer, setQaAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  // Cross-document comparison
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareFocus, setCompareFocus] = useState('');
  const [compareResult, setCompareResult] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);

  // Image Vision Intelligence
  const [images, setImages] = useState<ImageAnalysisRecord[]>([]);
  const [loadedImages, setLoadedImages] = useState(false);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [imgTitle, setImgTitle] = useState('');
  const [imgFileName, setImgFileName] = useState('');
  const [imgMime, setImgMime] = useState('');
  const [imgBase64, setImgBase64] = useState('');
  const [imgGoal, setImgGoal] = useState('');
  const [analyzingImg, setAnalyzingImg] = useState(false);

  // Research / Report
  const [reportMode, setReportMode] = useState<'research' | 'business_review' | 'report'>('research');
  const [topic, setTopic] = useState('');
  const [reportOutput, setReportOutput] = useState<string | null>(null);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    if (!loadedDocs && entitlements.features.documentIntelligence) {
      apiRequest<{ documents: DocumentRecord[] }>('/api/documents')
        .then((res) => {
          setDocs(res.documents);
          if (res.documents[0]) setSelectedDocId(res.documents[0].id);
        })
        .catch(() => {})
        .finally(() => setLoadedDocs(true));
    }
  }, [loadedDocs, entitlements.features.documentIntelligence]);

  React.useEffect(() => {
    if (!loadedImages) {
      apiRequest<{ images: ImageAnalysisRecord[] }>('/api/images')
        .then((res) => {
          setImages(res.images);
          if (res.images[0]) setSelectedImageId(res.images[0].id);
        })
        .catch(() => {})
        .finally(() => setLoadedImages(true));
    }
  }, [loadedImages]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      notify('File exceeds the 10 MB upload limit.', 'error');
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    setDocTitle(file.name.replace(/\.[^.]+$/, ''));
    setDocFileName(file.name);
    setDocMime(file.type || 'application/octet-stream');
    setDocBase64(dataUrl);
    if (/\.(txt|md|csv|json)$/i.test(file.name)) {
      const text = await file.text();
      setDocContent(text.slice(0, 60000));
    } else {
      setDocContent(`[Binary file ready for server extraction: ${file.name} (${(file.size / 1024).toFixed(1)} KB)]`);
    }
  };

  const handleUploadAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setUploading(true);
    try {
      const res = await apiRequest<{ document: DocumentRecord; dailyAiUsed: number }>(
        '/api/documents',
        {
          method: 'POST',
          body: JSON.stringify({
            title: docTitle,
            fileName: docFileName,
            mimeType: docMime,
            base64Data: docBase64 || undefined,
            contentText: docBase64 ? undefined : docContent,
          }),
          timeoutMs: 60_000,
        }
      );
      setDocs((prev) => [res.document, ...prev]);
      setSelectedDocId(res.document.id);
      setDocTitle('');
      setDocContent('');
      setDocBase64(null);
      onUsageBump(res.dailyAiUsed);
      notify('Document extracted and analyzed.', 'success');
    } catch (err: any) {
      setError(err?.message || 'Unable to analyze document.');
    } finally {
      setUploading(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      notify('Image exceeds the 8 MB upload limit.', 'error');
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    setImgTitle(file.name.replace(/\.[^.]+$/, ''));
    setImgFileName(file.name);
    setImgMime(file.type || 'image/png');
    setImgBase64(dataUrl);
  };

  const handleAnalyzeImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imgBase64) return;
    setError(null);
    setAnalyzingImg(true);
    try {
      const res = await apiRequest<{ image: ImageAnalysisRecord; dailyAiUsed: number }>(
        '/api/images/analyze',
        {
          method: 'POST',
          body: JSON.stringify({
            title: imgTitle || imgFileName,
            fileName: imgFileName,
            mimeType: imgMime,
            base64Data: imgBase64,
            analysisGoal: imgGoal,
          }),
          timeoutMs: 55_000,
        }
      );
      setImages((prev) => [res.image, ...prev]);
      setSelectedImageId(res.image.id);
      setImgTitle('');
      setImgBase64('');
      setImgGoal('');
      onUsageBump(res.dailyAiUsed);
      notify('Image inspected and analyzed.', 'success');
    } catch (err: any) {
      setError(err?.message || 'Unable to analyze image.');
    } finally {
      setAnalyzingImg(false);
    }
  };

  const runCompareDocs = async () => {
    if (compareIds.length < 2) {
      notify('Select 2 to 4 documents to compare.', 'info');
      return;
    }
    setComparing(true);
    try {
      const res = await apiRequest<{ comparison: string; dailyAiUsed: number }>(
        '/api/documents/compare',
        {
          method: 'POST',
          body: JSON.stringify({ documentIds: compareIds, focus: compareFocus }),
          timeoutMs: 55_000,
        }
      );
      setCompareResult(res.comparison);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      notify(err?.message || 'Unable to compare documents.', 'error');
    } finally {
      setComparing(false);
    }
  };

  const selectedDoc = docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null;
  const selectedImg = images.find((i) => i.id === selectedImageId) ?? images[0] ?? null;

  const askDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || !question.trim()) return;
    setAsking(true);
    try {
      const res = await apiRequest<{ answer: string; dailyAiUsed: number }>(
        `/api/documents/${selectedDoc.id}/ask`,
        {
          method: 'POST',
          body: JSON.stringify({ question }),
          timeoutMs: 50_000,
        }
      );
      setQaAnswer(res.answer);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      notify(err?.message || 'Unable to query document.', 'error');
    } finally {
      setAsking(false);
    }
  };

  const runReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingReport(true);
    setError(null);
    try {
      const res = await apiRequest<{ output: string; dailyAiUsed: number }>(
        '/api/reports/generate',
        {
          method: 'POST',
          body: JSON.stringify({ mode: reportMode, topic }),
          timeoutMs: 50_000,
        }
      );
      setReportOutput(res.output);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      setError(err?.message || 'Unable to generate report.');
    } finally {
      setGeneratingReport(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Documents, Image Vision & Research Intelligence
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Analyze PDF, Word, Excel, PowerPoint, CSV, and business images with grounded AI guidance.
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'documents', label: 'Document Intelligence' },
            { id: 'images', label: `Image Vision (${images.length})` },
            { id: 'research', label: 'Research & Reports' },
          ]}
          activeTab={tab}
          onChange={(id) => {
            setTab(id as any);
            setError(null);
          }}
        />
      </div>

      {tab === 'documents' && !entitlements.features.documentIntelligence && (
        <EmptyState
          title="Document Intelligence Available on Business, Professional, and Enterprise Plans"
          description="Upgrade to parse PDF, Word, Excel, and PowerPoint files, compare documents side-by-side, and run grounded Q&A. You can still use Image Vision on any plan."
          action={<Button onClick={onUpgradeClick}>View Subscription Plans</Button>}
        />
      )}

      {tab === 'documents' && entitlements.features.documentIntelligence && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <Card>
              <form onSubmit={handleUploadAnalyze} className="space-y-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Upload or Paste Business Document
                </h2>
                <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer text-center">
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>Choose .pdf, .doc, .docx, .txt, .csv, .xls, .xlsx, .ppt, .pptx (max 10 MB)</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.ppt,.pptx,.json"
                    onChange={handleFilePick}
                    className="sr-only"
                  />
                </label>
                <Input
                  label="Document Title"
                  required
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="e.g. Q3 Sales & Margin Ledger"
                />
                {!docBase64 ? (
                  <TextArea
                    label="Or Paste Document Content"
                    rows={5}
                    required={!docBase64}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                    placeholder="Paste memo, proposal, CSV rows, or financial summary..."
                  />
                ) : (
                  <div className="flex items-center justify-between rounded-lg border border-blue-500/30 bg-blue-600/5 px-3 py-2 text-xs">
                    <span className="truncate font-mono text-slate-700 dark:text-slate-200">
                      Ready: {docFileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDocBase64(null);
                        setDocContent('');
                      }}
                      className="text-red-500 hover:underline ml-2 shrink-0 cursor-pointer"
                    >
                      Clear file
                    </button>
                  </div>
                )}
                {error && <ErrorBanner message={error} />}
                <Button type="submit" className="w-full" loading={uploading}>
                  <FileText className="h-4 w-4" />
                  <span>Analyze Document</span>
                </Button>
              </form>
            </Card>

            <Card padding="sm" className="space-y-2">
              <div className="flex items-center justify-between px-2 pt-1">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Analyzed Documents ({docs.length})
                </h3>
                {docs.length >= 2 && (
                  <Button size="sm" variant="outline" loading={comparing} onClick={runCompareDocs}>
                    Compare ({compareIds.length})
                  </Button>
                )}
              </div>
              {docs.length >= 2 && (
                <div className="px-2">
                  <input
                    value={compareFocus}
                    onChange={(e) => setCompareFocus(e.target.value)}
                    placeholder="Optional comparison focus (e.g. Q2 vs Q3 costs)"
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2.5 py-1.5 text-[11px]"
                  />
                </div>
              )}
              <div className="mt-1 space-y-1 max-h-56 overflow-y-auto">
                {docs.map((d) => {
                  const checked = compareIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                        selectedDoc?.id === d.id
                          ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${d.title} to compare`}
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked && compareIds.length < 4) {
                            setCompareIds((prev) => [...prev, d.id]);
                          } else {
                            setCompareIds((prev) => prev.filter((id) => id !== d.id));
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDocId(d.id);
                          setQaAnswer(null);
                          setCompareResult(null);
                        }}
                        className="flex-1 text-left truncate cursor-pointer"
                      >
                        {d.title}
                      </button>
                      <button
                        type="button"
                        aria-label="Delete document"
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/documents/${d.id}`, { method: 'DELETE' });
                            setDocs((prev) => {
                              const next = prev.filter((x) => x.id !== d.id);
                              if (selectedDocId === d.id) setSelectedDocId(next[0]?.id ?? null);
                              return next;
                            });
                            setCompareIds((prev) => prev.filter((x) => x !== d.id));
                            notify('Document deleted.', 'info');
                          } catch (err: any) {
                            notify(err?.message || 'Unable to delete document.', 'error');
                          }
                        }}
                        className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>

          <div className="lg:col-span-7 space-y-4">
            {compareResult && (
              <Card className="border-blue-500/40 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Cross-Document Comparison
                  </h2>
                  <button
                    type="button"
                    onClick={() => setCompareResult(null)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <MarkdownView content={compareResult} />
              </Card>
            )}

            {!selectedDoc ? (
              <EmptyState
                title="No document selected"
                description="Upload a PDF, Word, Excel, PowerPoint, CSV, or text file on the left to extract metrics, findings, risks, and ask questions."
              />
            ) : (
              <Card className="space-y-5">
                <div>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {selectedDoc.fileName} · {selectedDoc.fileType || selectedDoc.mimeType} ·{' '}
                    {(selectedDoc.sizeBytes / 1024).toFixed(1)} KB
                  </p>
                  <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                    {selectedDoc.title}
                  </h2>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Executive Summary</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                    {selectedDoc.summary}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-slate-900 dark:text-white">Key Findings</p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {selectedDoc.keyFindings.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-amber-600 dark:text-amber-400">Extracted Risks</p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {selectedDoc.risks.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                  {selectedDoc.extractedMetrics && selectedDoc.extractedMetrics.length > 0 && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <p className="font-semibold text-slate-900 dark:text-white">Extracted Numbers & KPIs</p>
                      <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300 font-mono">
                        {selectedDoc.extractedMetrics.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {selectedDoc.actionableRecommendations &&
                    selectedDoc.actionableRecommendations.length > 0 && (
                      <div className="rounded-lg border border-blue-500/30 bg-blue-600/5 p-3.5">
                        <p className="font-semibold text-blue-600 dark:text-blue-400">
                          Actionable Next Steps
                        </p>
                        <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                          {selectedDoc.actionableRecommendations.map((rec, i) => (
                            <li key={i}>{rec}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>

                <form onSubmit={askDoc} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="block text-xs font-semibold text-slate-900 dark:text-white">
                    Ask a question grounded in this document
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder="e.g. What assumptions create the highest cashflow risk?"
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2 text-sm"
                    />
                    <Button type="submit" loading={asking}>
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                  {qaAnswer && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4">
                      <MarkdownView content={qaAnswer} />
                    </div>
                  )}
                </form>
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'images' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <Card>
              <form onSubmit={handleAnalyzeImage} className="space-y-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Upload Business Image for Vision Analysis
                </h2>
                <label className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer text-center">
                  <ImageIcon className="h-5 w-5 text-blue-500" />
                  <span>Upload PNG, JPEG, or WEBP (product, ad, screenshot, flyer, chart — max 8 MB)</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleImagePick}
                    className="sr-only"
                  />
                </label>

                {imgBase64 && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-[#070B14]">
                    <img src={imgBase64} alt="Upload preview" className="max-h-48 w-full object-contain" />
                  </div>
                )}

                <Input
                  label="Image Title"
                  value={imgTitle}
                  onChange={(e) => setImgTitle(e.target.value)}
                  placeholder="e.g. Instagram Carousel Creative v2"
                />
                <TextArea
                  label="What should Eminex inspect?"
                  rows={3}
                  value={imgGoal}
                  onChange={(e) => setImgGoal(e.target.value)}
                  placeholder="e.g. Evaluate clarity, call-to-action strength, positioning, and conversion blockers."
                />
                {error && <ErrorBanner message={error} />}
                <Button type="submit" className="w-full" disabled={!imgBase64} loading={analyzingImg}>
                  <Sparkles className="h-4 w-4" />
                  <span>Inspect & Analyze Image</span>
                </Button>
              </form>
            </Card>

            <Card padding="sm">
              <h3 className="px-2 py-1 text-xs font-semibold text-slate-500">
                Analyzed Images ({images.length})
              </h3>
              <div className="mt-1 space-y-1 max-h-56 overflow-y-auto">
                {images.map((im) => (
                  <div
                    key={im.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                      selectedImg?.id === im.id
                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedImageId(im.id)}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      {im.title}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete image analysis"
                      onClick={async () => {
                        await apiRequest(`/api/images/${im.id}`, { method: 'DELETE' });
                        setImages((prev) => prev.filter((x) => x.id !== im.id));
                        notify('Image analysis deleted.', 'info');
                      }}
                      className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="lg:col-span-7">
            {!selectedImg ? (
              <EmptyState
                title="No image inspected yet"
                description="Upload a product photo, flyer, ad design, dashboard screenshot, or packaging mockup to receive strictly grounded multimodal feedback."
              />
            ) : (
              <Card className="space-y-5">
                <div className="flex flex-wrap items-start gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <img
                    src={selectedImg.imageDataUrl}
                    alt={selectedImg.title}
                    className="h-24 w-24 rounded-lg object-cover border border-slate-200 dark:border-slate-800 shrink-0"
                  />
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {selectedImg.title}
                    </h2>
                    <p className="text-xs font-mono text-slate-500">
                      {selectedImg.fileName} · {(selectedImg.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-slate-900 dark:text-white">What I Found</p>
                    <p className="mt-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                      {selectedImg.whatIFound}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-slate-900 dark:text-white">Why It Matters</p>
                    <p className="mt-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                      {selectedImg.whyItMatters}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs">
                  <p className="font-semibold text-slate-900 dark:text-white">Visible Observations</p>
                  <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                    {selectedImg.visibleObservations.map((o, i) => (
                      <li key={i}>{o}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Recommended Actions
                  </p>
                  {selectedImg.recommendedActions.map((act, i) => (
                    <div
                      key={i}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{act.action}</span>
                        <span className="font-mono text-[10px] uppercase text-blue-600 dark:text-blue-400">
                          {act.priority} Priority
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        <strong>Expected Objective:</strong> {act.expectedObjective}
                      </p>
                      <p className="text-slate-500">
                        <strong>Next Step:</strong> {act.nextStep}
                      </p>
                    </div>
                  ))}
                </div>

                {selectedImg.missingContext.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
                    <p className="font-semibold text-amber-700 dark:text-amber-300">Missing Context</p>
                    <ul className="mt-1 list-disc ml-4 text-slate-600 dark:text-slate-300 space-y-0.5">
                      {selectedImg.missingContext.map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'research' && !entitlements.features.researchAndReports && (
        <EmptyState
          title="Executive Business Reports Available on Business, Professional, and Enterprise Plans"
          description="Upgrade to unlock scheduled Executive Business Reports. For live Market & Competitor Research, open the Market & Competitors workspace."
          action={<Button onClick={onUpgradeClick}>View Subscription Plans</Button>}
        />
      )}

      {tab === 'research' && entitlements.features.researchAndReports && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4 space-y-4">
            <form onSubmit={runReport} className="space-y-4">
              <Select
                label="Report Mode"
                value={reportMode}
                onChange={(e) => setReportMode(e.target.value as any)}
                options={[
                  { value: 'research', label: 'Structured Business Research' },
                  { value: 'business_review', label: 'Periodic AI Business Review' },
                  { value: 'report', label: 'Executive Business Report' },
                ]}
              />
              <TextArea
                label="Topic or Review Scope"
                rows={5}
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. Quarterly performance review across goals, active strategies, and bottlenecks."
              />
              {error && <ErrorBanner message={error} />}
              <Button type="submit" className="w-full" loading={generatingReport}>
                <Sparkles className="h-4 w-4" />
                <span>Generate Report</span>
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8 min-h-[420px]">
            {reportOutput ? (
              <MarkdownView content={reportOutput} />
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Select a research or executive review mode on the left to generate a structured report grounded in your Eminex Business Memory.
              </p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};

// --- 4. Activity & Notifications View ---
export const ActivityView: React.FC<{
  notifications: NotificationItem[];
  onNotificationsChange: (next: NotificationItem[]) => void;
}> = ({ notifications, onNotificationsChange }) => {
  const { notify } = useToast();

  const markRead = async (id: string) => {
    try {
      const res = await apiRequest<{ notification: NotificationItem }>(
        `/api/notifications/${id}/read`,
        { method: 'PATCH' }
      );
      onNotificationsChange(notifications.map((n) => (n.id === id ? res.notification : n)));
    } catch (err: any) {
      notify(err?.message || 'Unable to update notification.', 'error');
    }
  };

  const markAllRead = async () => {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      onNotificationsChange(notifications.map((n) => ({ ...n, read: true })));
    } catch (err: any) {
      notify(err?.message || 'Unable to mark notifications read.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Activity & Notifications
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Goal reminders, action plan alerts, subscription updates, and workspace milestones.
          </p>
        </div>
        {notifications.some((n) => !n.read) && (
          <Button size="sm" variant="outline" onClick={markAllRead}>
            Mark all as read
          </Button>
        )}
      </div>

      {notifications.length === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="Reminders and platform events will appear here as your workspace grows."
        />
      ) : (
        <Card padding="none" className="divide-y divide-slate-200 dark:divide-slate-800">
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`flex items-start justify-between gap-4 p-4 ${
                n.read ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/10'
              }`}
            >
              <div className="flex items-start gap-3">
                <Bell className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">{n.title}</p>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{n.message}</p>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
              {!n.read && (
                <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>
                  Mark read
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
};

// --- 5. Authenticated Platform Guide, Discovery, Plans Summary & Support ---
export const HelpAndDiscoveryView: React.FC<{
  user: PublicUser;
  entitlements: PlanEntitlements;
  onNavigate: (section: string) => void;
}> = ({ user, entitlements, onNavigate }) => {
  const { notify } = useToast();
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sendingSupport, setSendingSupport] = useState(false);
  const [supportSent, setSupportSent] = useState(false);
  const [livePlans, setLivePlans] = useState<PlanEntitlements[]>(() =>
    PUBLIC_ORDERED_TIERS.map((tKey) => PLAN_CATALOG[tKey])
  );

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ plans?: PlanEntitlements[] }>('/api/plans', { signal: controller.signal })
      .then((res) => {
        if (Array.isArray(res.plans) && res.plans.length > 0) {
          setLivePlans(res.plans);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const isAdmin = user.role === 'admin' || user.role === 'super_admin';

  const submitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    setSendingSupport(true);
    try {
      await apiRequest('/api/support', {
        method: 'POST',
        body: JSON.stringify({
          name: user.name,
          email: user.email,
          subject: subject.trim(),
          message: message.trim(),
        }),
      });
      setSubject('');
      setMessage('');
      setSupportSent(true);
      notify('Support request submitted. Our team will review it shortly.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit support inquiry.', 'error');
    } finally {
      setSendingSupport(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Eminex Platform Guide & Capabilities
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Everything Eminex AI can do for your business, how Business Memory works, and subscription guidance.
          </p>
        </div>
        <Button size="sm" onClick={() => onNavigate('counselor')}>
          <MessageSquare className="h-3.5 w-3.5" />
          <span>Ask Eminex Now</span>
        </Button>
      </div>

      {/* What Eminex Can Do */}
      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-blue-500" />
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            How to Use Eminex AI (Step-by-Step Workflow)
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {JOURNEY_STAGES.map((stage) => {
            const Icon = stage.icon;
            return (
              <div
                key={stage.step}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                      {stage.step}
                    </span>
                    <Icon className="h-4 w-4 text-slate-400" />
                  </div>
                  <h3 className="mt-2 font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {stage.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {stage.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(stage.section)}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline text-left cursor-pointer"
                >
                  Go to {stage.title} →
                </button>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Business Memory Explanation */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-blue-500" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              How Business Memory Personalizes Every Answer
            </h2>
          </div>
          <Button size="sm" variant="outline" onClick={() => onNavigate('profile')}>
            Review Business Profile
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          Unlike generic chat tools, Eminex AI remembers your company stage, industry, customers, products, business health scores, active strategies, open tasks, and targets. Whenever you ask a question in the Counselor, run a Diagnosis, or generate Marketing/Sales content, Eminex grounds its advice in your real company data—and tells you honestly when key numbers or context are missing.
        </p>
      </Card>

      {/* In-App Plans Comparison (Authenticated Only) */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Plans & Feature Access (Current: {entitlements.name})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upgrade, switch billing cycles, or view payment invoices anytime inside Settings & Billing.
            </p>
          </div>
          <Button size="sm" onClick={() => onNavigate('settings')}>
            Manage Plan & Billing
          </Button>
        </div>

        <div className={`grid grid-cols-1 sm:grid-cols-2 ${livePlans.length >= 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3`}>
          {livePlans.map((p) => {
            const active = user.subscriptionTier === p.tier;
            return (
              <div
                key={p.tier}
                className={`rounded-lg border p-3.5 text-xs space-y-2 ${
                  active
                    ? 'border-blue-500 bg-blue-600/5'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-display font-bold text-slate-900 dark:text-white">{p.name}</span>
                  {active && (
                    <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400">ACTIVE</span>
                  )}
                </div>
                <p className="font-mono text-base font-bold text-slate-900 dark:text-white">
                  {p.monthlyPriceUsd === null
                    ? '$250+/mo'
                    : p.monthlyPriceUsd === 0
                    ? 'Free'
                    : `$${p.monthlyPriceUsd.toLocaleString()}/mo`}
                </p>
                {p.nativeMonthlyCurrency && p.nativeMonthlyCurrency !== 'USD' && typeof p.nativeMonthlyAmount === 'number' && (
                  <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                    {p.nativeMonthlyCurrency} {p.nativeMonthlyAmount.toLocaleString()}/mo
                  </p>
                )}
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {p.dailyAiRequests} AI requests/day
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {p.summary}
                </p>
              </div>
            );
          })}
        </div>
      </Card>

      {isAdmin && (
        <Card className="border-blue-500/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-blue-500" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Platform Owner / Admin Operations Guide
              </h2>
            </div>
            <Button size="sm" variant="outline" onClick={() => onNavigate('admin')}>
              Open Admin Dashboard
            </Button>
          </div>
          <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-disc ml-4">
            <li>
              <strong>Customer Directory & Password Recovery:</strong> Go to <em>Admin → Customers → Inspect</em> to view customer business memory, suspend/reactivate accounts, adjust plan tiers, or issue a one-time 30-minute Password Recovery Code if a user is locked out.
            </li>
            <li>
              <strong>System Health Checklist:</strong> Under <em>Admin → Customer Metrics</em>, check whether AI, Flutterwave, Webhook Security, and Recovery Email are active without touching source code.
            </li>
            <li>
              <strong>Revenue & Support:</strong> Review verified Flutterwave transactions under <em>Subscriptions & Revenue</em> and answer customer inquiries under <em>Support & Audit</em>.
            </li>
          </ul>
        </Card>
      )}

      {/* Contact / Support Inquiry Form inside Authenticated App */}
      <Card className="space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Need Help? Send a Support Message
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Questions about your workspace, billing, or account access go straight to the platform team.
          </p>
        </div>

        {supportSent && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-200">
            Your message was recorded. You can send another inquiry below anytime.
          </div>
        )}

        <form onSubmit={submitSupport} className="space-y-3">
          <Input
            label="Subject"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Question about my Business Health score or billing"
          />
          <TextArea
            label="How can we help?"
            rows={3}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe what you need help with..."
          />
          <Button type="submit" loading={sendingSupport}>
            <Send className="h-3.5 w-3.5" />
            <span>Send Support Message</span>
          </Button>
        </form>
      </Card>
    </div>
  );
};

// --- 6. Dedicated User Feedback Center ---
const FEEDBACK_CATEGORIES: FeedbackCategory[] = [
  'Bug Report',
  'AI Accuracy Issue',
  'Feature Request',
  'UI / Design Feedback',
  'Performance Issue',
  'Social Integration Feedback',
  'Billing / Subscription Issue',
  'General Experience',
];

const FEEDBACK_FEATURE_AREAS = [
  'AI Counselor',
  'Voice Input',
  'Business Health',
  'Diagnosis',
  'Visual Studio',
  'Social Media',
  'Google Login / Account Switcher',
  'Billing & Plans',
  'General Workspace',
];

export const FeedbackCenterView: React.FC<{
  user: PublicUser;
  initialContext?: string;
}> = ({ user, initialContext = 'overview' }) => {
  const { notify } = useToast();
  const [category, setCategory] = useState<FeedbackCategory>('General Experience');
  const [featureArea, setFeatureArea] = useState<string>('General Workspace');
  const [pageContext, setPageContext] = useState<string>(initialContext || 'overview');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [rating, setRating] = useState<number | null>(5);
  const [attachmentName, setAttachmentName] = useState('');
  const [attachmentMime, setAttachmentMime] = useState('');
  const [attachmentBase64, setAttachmentBase64] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<FeedbackItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  React.useEffect(() => {
    setPageContext(initialContext || 'overview');
  }, [initialContext]);

  const loadFeedbackHistory = React.useCallback(() => {
    setLoadingHistory(true);
    apiRequest<{ feedback: FeedbackItem[] }>('/api/feedback')
      .then((res) => setHistory(res.feedback || []))
      .catch(() => {})
      .finally(() => setLoadingHistory(false));
  }, []);

  React.useEffect(() => {
    loadFeedbackHistory();
  }, [loadFeedbackHistory]);

  const handleAttachmentPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      notify('Screenshot exceeds the 2.5 MB limit.', 'error');
      return;
    }
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      notify('Please upload a PNG, JPEG, or WEBP screenshot.', 'error');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setAttachmentName(file.name);
      setAttachmentMime(file.type);
      setAttachmentBase64(dataUrl);
    } catch {
      notify('Unable to read selected screenshot.', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;
    setSubmitting(true);
    setError(null);
    setSubmittedMessage(null);
    try {
      const res = await apiRequest<{ feedback: FeedbackItem; message: string }>('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({
          category,
          featureArea,
          pageContext,
          title: title.trim(),
          description: description.trim(),
          rating,
          attachmentName: attachmentName || undefined,
          attachmentMime: attachmentMime || undefined,
          attachmentBase64: attachmentBase64 || undefined,
        }),
      });
      setHistory((prev) => [res.feedback, ...prev]);
      setTitle('');
      setDescription('');
      setAttachmentName('');
      setAttachmentMime('');
      setAttachmentBase64('');
      setSubmittedMessage(
        res.message || 'Thank you! Your feedback has been submitted and assigned a ticket reference.'
      );
      notify('Feedback submitted successfully.', 'success');
    } catch (err: any) {
      setError(err?.message || 'Unable to submit feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          Feedback & Product Improvement Center
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Report bugs, share AI accuracy notes, request new tools, or attach screenshots directly for the Eminex team ({user.email}).
        </p>
      </div>

      {submittedMessage && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex items-start gap-3 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Feedback Recorded</p>
            <p className="mt-0.5">{submittedMessage}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Submit New Feedback
          </h2>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Feedback Category"
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                options={FEEDBACK_CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
              <Select
                label="Feature Area"
                value={featureArea}
                onChange={(e) => setFeatureArea(e.target.value)}
                options={FEEDBACK_FEATURE_AREAS.map((f) => ({ value: f, label: f }))}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <Input
                label="Page Context (Auto-Captured)"
                value={pageContext}
                onChange={(e) => setPageContext(e.target.value)}
              />
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Experience Rating (Optional)
                </label>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRating(rating === n ? null : n)}
                      aria-label={`Rate ${n} out of 5`}
                      className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                        rating && n <= rating
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                          : 'border-slate-200 dark:border-slate-800 text-slate-400'
                      }`}
                    >
                      <Star className="h-4 w-4 fill-current" />
                    </button>
                  ))}
                  {rating && (
                    <span className="ml-1 text-xs font-mono text-slate-500">{rating}/5</span>
                  )}
                </div>
              </div>
            </div>

            <Input
              label="Summary Title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short summary of your bug report, request, or AI feedback..."
            />

            <TextArea
              label="Detailed Description"
              rows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Share steps to reproduce, what you expected, or how Eminex can improve this workflow..."
            />

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Optional Screenshot (PNG, JPEG, WEBP — max 2.5 MB)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer">
                  <Upload className="h-3.5 w-3.5 text-blue-500" />
                  <span>{attachmentName || 'Attach screenshot'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleAttachmentPick}
                    className="sr-only"
                  />
                </label>
                {attachmentName && (
                  <button
                    type="button"
                    onClick={() => {
                      setAttachmentName('');
                      setAttachmentMime('');
                      setAttachmentBase64('');
                    }}
                    className="text-xs text-red-500 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            {error && <ErrorBanner message={error} />}

            <Button type="submit" loading={submitting} className="w-full sm:w-auto">
              <Send className="h-3.5 w-3.5" />
              <span>Submit Feedback</span>
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Your Feedback History ({history.length})
            </h2>
          </div>

          {loadingHistory ? (
            <p className="text-xs text-slate-500">Loading your submissions...</p>
          ) : history.length === 0 ? (
            <EmptyState
              title="No feedback submitted yet"
              description="Any bugs, feature suggestions, or AI quality notes you submit will appear here with live resolution status."
            />
          ) : (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#070B14] p-3.5 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{item.title}</span>
                    <span
                      className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                        item.status === 'resolved' || item.status === 'closed'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                          : item.status === 'in_progress' || item.status === 'reviewing'
                          ? 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                      }`}
                    >
                      {item.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-500">
                    {item.category} · {item.featureArea} · {new Date(item.createdAt).toLocaleDateString()}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {item.description}
                  </p>
                  {item.adminNotes && (
                    <div className="mt-2 rounded border border-blue-500/30 bg-blue-500/5 px-2.5 py-2 text-[11px] text-blue-700 dark:text-blue-300">
                      <strong>Team Response:</strong> {item.adminNotes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
