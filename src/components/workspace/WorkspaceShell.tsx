import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  Building2,
  Check,
  CheckSquare,
  ChevronDown,
  Coins,
  Compass,
  FileText,
  Flag,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  LineChart,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Shield,
  Sparkles,
  Stethoscope,
  Target,
  TrendingUp,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import type { AccountSession, BillingReturnInfo } from '../../App.tsx';
import { usePWAUpdate } from '../../hooks/usePWAUpdate.ts';
import { apiRequest } from '../../lib/api.ts';
import { isRtlLanguage, t } from '../../shared/i18n.ts';
import type {
  ActionPlanItem,
  BusinessDiagnosis,
  BusinessHealthSnapshot,
  BusinessProfile,
  Conversation,
  EngagementSnapshot,
  Goal,
  NotificationItem,
  PlanEntitlements,
  PublicUser,
  Strategy,
} from '../../shared/types.ts';
import { Button, ErrorBanner, LoadingSkeleton, Modal, PWAInstallButton, useToast } from '../ui/DesignSystem.tsx';
import { EminexLogo } from '../ui/EminexLogo.tsx';
import { OverviewView } from './AdvancedViews.tsx';
import { AdminDashboardView, SettingsView } from './SettingsAndAdmin.tsx';
import type { SocialVisualHandoff } from './SocialAndDeGlobalViews.tsx';
import type { VisualPrefillRequest } from './VisualStudioView.tsx';

function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    const RELOAD_KEY = 'eminex_lazy_reload_attempted';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const mod = await loader();
        if (typeof window !== 'undefined') {
          window.sessionStorage.removeItem(RELOAD_KEY);
        }
        return mod;
      } catch (err) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        if (typeof window !== 'undefined' && !window.sessionStorage.getItem(RELOAD_KEY)) {
          window.sessionStorage.setItem(RELOAD_KEY, '1');
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
        throw err;
      }
    }
    return loader();
  });
}

// Code-split heavy workspace sections with automatic retry recovery
const CounselorView = lazyWithRetry(() =>
  import('./CounselorView.tsx').then((m) => ({ default: m.CounselorView }))
);
const BusinessProfileView = lazyWithRetry(() =>
  import('./AdvancedViews.tsx').then((m) => ({ default: m.BusinessProfileView }))
);
const DocumentsAndResearchView = lazyWithRetry(() =>
  import('./AdvancedViews.tsx').then((m) => ({ default: m.DocumentsAndResearchView }))
);
const ActivityView = lazyWithRetry(() =>
  import('./AdvancedViews.tsx').then((m) => ({ default: m.ActivityView }))
);
const HelpAndDiscoveryView = lazyWithRetry(() =>
  import('./AdvancedViews.tsx').then((m) => ({ default: m.HelpAndDiscoveryView }))
);
const BusinessHealthView = lazyWithRetry(() =>
  import('./IntelligenceViews.tsx').then((m) => ({ default: m.BusinessHealthView }))
);
const DiagnosisView = lazyWithRetry(() =>
  import('./IntelligenceViews.tsx').then((m) => ({ default: m.DiagnosisView }))
);
const StrategyView = lazyWithRetry(() =>
  import('./IntelligenceViews.tsx').then((m) => ({ default: m.StrategyView }))
);
const ActionPlansView = lazyWithRetry(() =>
  import('./ExecutionViews.tsx').then((m) => ({ default: m.ActionPlansView }))
);
const GoalsView = lazyWithRetry(() =>
  import('./ExecutionViews.tsx').then((m) => ({ default: m.GoalsView }))
);
const DomainWorkbenchView = lazyWithRetry(() =>
  import('./ExecutionViews.tsx').then((m) => ({ default: m.DomainWorkbenchView }))
);
const ToolsView = lazyWithRetry(() =>
  import('./ToolsView.tsx').then((m) => ({ default: m.ToolsView }))
);
const BusinessAnalyticsView = lazyWithRetry(() =>
  import('./AnalyticsAndMarketViews.tsx').then((m) => ({ default: m.BusinessAnalyticsView }))
);
const MarketAndCompetitorView = lazyWithRetry(() =>
  import('./AnalyticsAndMarketViews.tsx').then((m) => ({ default: m.MarketAndCompetitorView }))
);
const SocialIntelligenceView = lazyWithRetry(() =>
  import('./SocialAndDeGlobalViews.tsx').then((m) => ({ default: m.SocialIntelligenceView }))
);
const DeGlobalHubView = lazyWithRetry(() =>
  import('./SocialAndDeGlobalViews.tsx').then((m) => ({ default: m.DeGlobalHubView }))
);
const FeedbackCenterView = lazyWithRetry(() =>
  import('./AdvancedViews.tsx').then((m) => ({ default: m.FeedbackCenterView }))
);
const VisualStudioView = lazyWithRetry(() =>
  import('./VisualStudioView.tsx').then((m) => ({ default: m.VisualStudioView }))
);
const CurrencyConverterView = lazyWithRetry(() =>
  import('./CurrencyConverterView.tsx').then((m) => ({ default: m.CurrencyConverterView }))
);

interface WorkspaceShellProps {
  user: PublicUser;
  sessions: AccountSession[];
  entitlements: PlanEntitlements;
  dailyAiUsed: number;
  initialSection?: string;
  billingReturn?: BillingReturnInfo | null;
  onBillingReturnHandled?: () => void;
  onUserChange: (user: PublicUser) => void;
  onDailyAiUsedChange: (count: number) => void;
  onSwitchAccount: (userId: string) => void;
  onSessionAdded: (session: AccountSession) => void;
  onAddEmailAccount: () => void;
  onLogout: () => void;
}

interface OverviewPayload {
  profile: BusinessProfile;
  health: BusinessHealthSnapshot;
  goals: Goal[];
  actionPlans: ActionPlanItem[];
  strategies: Strategy[];
  diagnoses: BusinessDiagnosis[];
  conversations: Conversation[];
  notifications: NotificationItem[];
  engagement?: EngagementSnapshot;
  entitlements: PlanEntitlements;
  dailyAiUsed: number;
}

const NAV_ITEMS = [
  { id: 'overview', labelKey: 'nav.overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'counselor', labelKey: 'nav.counselor', label: 'AI Counselor', icon: MessageSquare },
  { id: 'profile', labelKey: 'nav.profile', label: 'Business Profile', icon: Building2 },
  { id: 'health', labelKey: 'nav.health', label: 'Business Health', icon: BarChart3 },
  { id: 'diagnosis', labelKey: 'nav.diagnosis', label: 'Diagnosis', icon: Stethoscope },
  { id: 'strategy', labelKey: 'nav.strategy', label: 'Strategy', icon: Compass },
  { id: 'actions', labelKey: 'nav.actions', label: 'Action Plans', icon: CheckSquare },
  { id: 'goals', labelKey: 'nav.goals', label: 'Goals', icon: Target },
  { id: 'analytics', labelKey: 'nav.analytics', label: 'Analytics & Stats', icon: LineChart },
  { id: 'market', labelKey: 'nav.market', label: 'Market & Competitors', icon: Globe },
  { id: 'social', labelKey: 'nav.social', label: 'Social & Content', icon: Share2 },
  { id: 'visuals', labelKey: 'nav.visuals', label: 'Visual Studio', icon: ImageIcon },
  { id: 'currency', labelKey: 'nav.currency', label: 'Currency Converter', icon: Coins },
  { id: 'marketing', labelKey: 'nav.marketing', label: 'Marketing', icon: Megaphone },
  { id: 'sales', labelKey: 'nav.sales', label: 'Sales', icon: TrendingUp },
  { id: 'operations', labelKey: 'nav.operations', label: 'Operations', icon: Wrench },
  { id: 'tools', labelKey: 'nav.tools', label: 'AI Tools', icon: Sparkles },
  { id: 'documents', labelKey: 'nav.documents', label: 'Docs & Image Vision', icon: FileText },
  { id: 'deglobal', labelKey: 'nav.deglobal', label: 'DE Global Hub', icon: Layers },
  { id: 'activity', labelKey: 'nav.activity', label: 'Activity', icon: Activity },
  { id: 'feedback', labelKey: 'nav.feedback', label: 'Feedback Center', icon: Flag },
  { id: 'help', labelKey: 'nav.help', label: 'Help & Guide', icon: HelpCircle },
  { id: 'settings', labelKey: 'nav.settings', label: 'Settings & Billing', icon: Settings },
];

function readSectionFromUrl(validIds: Set<string>): string | null {
  if (typeof window === 'undefined') return null;
  const view = new URLSearchParams(window.location.search).get('view');
  return view && validIds.has(view) ? view : null;
}

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  user,
  sessions,
  entitlements,
  dailyAiUsed,
  initialSection,
  billingReturn,
  onBillingReturnHandled,
  onUserChange,
  onDailyAiUsedChange,
  onSwitchAccount,
  onSessionAdded,
  onAddEmailAccount,
  onLogout,
}) => {
  const { notify } = useToast();
  const lang = user.preferences?.language;
  const isRtl = isRtlLanguage(lang);
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const baseNav = isAdmin
    ? [...NAV_ITEMS, { id: 'admin', labelKey: 'nav.commandCenter', label: 'Command Center', icon: Shield }]
    : NAV_ITEMS;
  const navList = baseNav.map((item) => ({
    ...item,
    label: t(lang, item.labelKey, item.label),
  }));
  const validSectionIds = new Set(navList.map((n) => n.id));

  const [section, setSection] = useState<string>(() => {
    if (billingReturn) return 'settings';
    const urlSection = readSectionFromUrl(validSectionIds);
    if (urlSection) return urlSection;
    if (initialSection && validSectionIds.has(initialSection)) return initialSection;
    return 'overview';
  });
  const [feedbackContext, setFeedbackContext] = useState<string>('overview');
  const [pendingAskPrompt, setPendingAskPrompt] = useState<string | null>(null);
  const [pendingVisualPrefill, setPendingVisualPrefill] = useState<VisualPrefillRequest | null>(null);
  const [pendingSocialVisual, setPendingSocialVisual] = useState<SocialVisualHandoff | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { needRefresh, applyUpdate, dismissUpdate } = usePWAUpdate();

  // Multi-account switcher dropdown state
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  // Global Search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ type: string; id: string; title: string; subtitle: string; section: string }>
  >([]);
  const [siteAnnouncement, setSiteAnnouncement] = useState<{
    enabled: boolean;
    text: string;
    tone: 'info' | 'success' | 'warning';
    maintenanceMode: boolean;
    maintenanceMessage: string;
  } | null>(null);

  useEffect(() => {
    apiRequest<{
      config: {
        announcementEnabled?: boolean;
        announcementText?: string;
        announcementTone?: 'info' | 'success' | 'warning';
        maintenanceMode?: boolean;
        maintenanceMessage?: string;
      };
    }>('/api/site/config')
      .then((res) => {
        if (res?.config) {
          setSiteAnnouncement({
            enabled: Boolean(res.config.announcementEnabled && res.config.announcementText),
            text: res.config.announcementText || '',
            tone: res.config.announcementTone || 'info',
            maintenanceMode: Boolean(res.config.maintenanceMode),
            maintenanceMessage: res.config.maintenanceMessage || '',
          });
        }
      })
      .catch(() => {});
  }, []);

  const fetchOverview = useCallback(
    (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      apiRequest<OverviewPayload>('/api/overview')
        .then((res) => {
          setData(res);
          onDailyAiUsedChange(res.dailyAiUsed);
        })
        .catch((err: any) => {
          if (!silent) setError(err?.message || 'Unable to load workspace.');
        })
        .finally(() => {
          if (!silent) setLoading(false);
        });
    },
    [onDailyAiUsedChange]
  );

  const silentRefreshOverview = useCallback(() => {
    fetchOverview(true);
  }, [fetchOverview]);

  useEffect(() => {
    fetchOverview(false);
  }, [fetchOverview]);

  useEffect(() => {
    if (billingReturn) {
      setSection('settings');
    }
  }, [billingReturn]);

  useEffect(() => {
    if (!searchOpen) return;
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const controller = new AbortController();
    const t = setTimeout(() => {
      apiRequest<{ results: typeof searchResults }>(
        `/api/search?q=${encodeURIComponent(searchQuery.trim())}`,
        { signal: controller.signal }
      )
        .then((res) => setSearchResults(res.results))
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [searchOpen, searchQuery]);

  const unreadCount = data?.notifications.filter((n) => !n.read).length ?? 0;
  const rawIndex = navList.findIndex((n) => n.id === section);
  const currentIndex = rawIndex >= 0 ? rawIndex : 0;
  const activeTitle = navList[currentIndex]?.label || 'Overview';
  const prevNav = navList[(currentIndex - 1 + navList.length) % navList.length];
  const nextNav = navList[(currentIndex + 1) % navList.length];
  const PrevArrow = isRtl ? ArrowRight : ArrowLeft;
  const NextArrow = isRtl ? ArrowLeft : ArrowRight;

  // Sync URL query param (?view=...) and browser Back/Forward navigation
  useEffect(() => {
    if (typeof window === 'undefined' || billingReturn) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('view') !== section) {
      url.searchParams.set('view', section);
      window.history.replaceState({ view: section }, '', url.pathname + url.search + url.hash);
    }
  }, [billingReturn]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const fromUrl = readSectionFromUrl(new Set(navList.map((n) => n.id)));
      if (fromUrl) {
        setSection(fromUrl);
      } else {
        setSection('overview');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isAdmin]);

  const navigateTo = useCallback(
    (id: string) => {
      setMobileMenuOpen(false);
      setAccountMenuOpen(false);
      if (id === section) return;
      if (id === 'feedback' && section !== 'feedback') {
        setFeedbackContext(section);
      }
      setSection(id);
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('view', id);
        window.history.pushState({ view: id }, '', url.pathname + url.search + url.hash);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [section]
  );


  const handleAskEminexFromOverview = useCallback(
    (question: string) => {
      setPendingAskPrompt(question);
      navigateTo('counselor');
    },
    [navigateTo]
  );

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070B14] dark:text-slate-100 flex"
    >
      {/* Desktop Sidebar (260px) */}
      <aside className="hidden lg:flex w-[260px] shrink-0 flex-col border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#090E1A]">
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-slate-800/90">
          <EminexLogo size={26} />
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Workspace sections">
          {navList.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[38px] ${
                  active
                    ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 dark:border-slate-800/90 p-4 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {entitlements.name} Plan ·{' '}
              <span className="font-mono tabular-nums">
                {dailyAiUsed}/{entitlements.dailyAiRequests}
              </span>{' '}
              AI
            </p>
          </div>
          <PWAInstallButton compact />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onAddEmailAccount}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-[11px] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 cursor-pointer"
            >
              <UserPlus className="h-3 w-3" />
              <span>Switch / Add</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-[#090E1A] border-r border-slate-200 dark:border-slate-800 flex flex-col h-full">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <EminexLogo size={24} />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="p-2 text-slate-500 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navList.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium min-h-[42px] cursor-pointer ${
                      active
                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500 truncate">{user.email}</span>
              <button
                type="button"
                onClick={onLogout}
                className="text-xs font-medium text-red-500 min-h-[36px] px-2 cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {needRefresh && (
          <div className="bg-blue-600 text-white px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-3">
            <span>A newer version of Eminex AI is ready. Save any open edits and refresh safely.</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={applyUpdate}>
                <RefreshCw className="h-3 w-3" />
                <span>Update Now</span>
              </Button>
              <button
                type="button"
                onClick={dismissUpdate}
                className="text-blue-100 hover:text-white px-2 py-1 cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        )}

        <header className="sticky top-0 z-30 h-14 border-b border-slate-200 dark:border-slate-800/90 bg-white/90 dark:bg-[#070B14]/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424] overflow-hidden shrink-0"
              role="group"
              aria-label="Page navigation arrows"
            >
              <button
                type="button"
                onClick={() => navigateTo(prevNav.id)}
                aria-label={`${t(lang, 'common.previous', 'Previous')}: ${prevNav.label}`}
                title={`${t(lang, 'common.previous', 'Previous')}: ${prevNav.label}`}
                className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] px-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
              >
                <PrevArrow className="h-3.5 w-3.5 shrink-0" />
              </button>
              <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
              <button
                type="button"
                onClick={() => navigateTo(nextNav.id)}
                aria-label={`${t(lang, 'common.next', 'Next')}: ${nextNav.label}`}
                title={`${t(lang, 'common.next', 'Next')}: ${nextNav.label}`}
                className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] px-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
              >
                <NextArrow className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <button
                type="button"
                onClick={() => navigateTo('overview')}
                className="hidden sm:inline hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                {t(lang, 'common.dashboard', 'Dashboard')}
              </button>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 dark:text-white truncate">{activeTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search workspace"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424] px-3 py-1.5 min-h-[36px] text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{t(lang, 'common.search', 'Search')}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo('feedback')}
              aria-label="Give feedback"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 min-h-[36px] text-xs cursor-pointer transition-colors ${
                section === 'feedback'
                  ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Flag className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t(lang, 'common.feedback', 'Feedback')}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo('activity')}
              aria-label="Notifications"
              className="relative rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424] p-2 min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 rounded-full bg-blue-600 px-1.5 text-[10px] font-mono font-bold text-white">
                  {unreadCount}
                </span>
              )}
            </button>

            {/* Account Switcher Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((o) => !o)}
                aria-label="Switch account"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424] px-2.5 py-1.5 min-h-[36px] text-xs text-slate-700 dark:text-slate-200 hover:border-blue-500/60 cursor-pointer"
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    className="h-5 w-5 rounded-full object-cover"
                  />
                ) : (
                  <span className="h-5 w-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="hidden md:inline max-w-[110px] truncate font-medium">
                  {user.name}
                </span>
                {sessions.length > 1 && (
                  <span className="rounded bg-blue-600/15 px-1 text-[10px] font-mono text-blue-600 dark:text-blue-400">
                    {sessions.length}
                  </span>
                )}
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {accountMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setAccountMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-72 z-50 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424] shadow-xl p-2 space-y-1.5 text-xs">
                    <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Signed-In Accounts ({sessions.length})
                      </p>
                    </div>

                    <div className="max-h-52 overflow-y-auto space-y-1">
                      {sessions.map((s) => {
                        const isActive = s.user.id === user.id;
                        return (
                          <button
                            key={s.user.id}
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              if (!isActive) onSwitchAccount(s.user.id);
                            }}
                            className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left cursor-pointer ${
                              isActive
                                ? 'bg-blue-600/10 text-blue-700 dark:text-blue-300'
                                : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-semibold truncate">{s.user.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">{s.user.email}</p>
                            </div>
                            {isActive && <Check className="h-3.5 w-3.5 text-blue-500 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onAddEmailAccount();
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer"
                      >
                        <UserPlus className="h-3.5 w-3.5 text-slate-400" />
                        <span>Add Email Account</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onLogout();
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>{sessions.length > 1 ? 'Sign Out Current Account' : 'Sign Out'}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {loading ? (
            <LoadingSkeleton rows={6} />
          ) : error || !data ? (
            <ErrorBanner message={error || 'Unable to load workspace.'} onRetry={() => fetchOverview(false)} />
          ) : (
            <Suspense fallback={<LoadingSkeleton rows={5} />}>
              {section === 'overview' && (
                <OverviewView
                  user={user}
                  profile={data.profile}
                  health={data.health}
                  goals={data.goals}
                  actionPlans={data.actionPlans}
                  strategies={data.strategies}
                  conversations={data.conversations}
                  engagement={data.engagement}
                  entitlements={entitlements}
                  dailyAiUsed={dailyAiUsed}
                  onNavigate={navigateTo}
                  onAskEminex={handleAskEminexFromOverview}
                />
              )}

              {siteAnnouncement?.maintenanceMode && !isAdmin && (
                <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                  {siteAnnouncement.maintenanceMessage || 'Scheduled maintenance is in progress.'}
                </div>
              )}

              {siteAnnouncement?.enabled && siteAnnouncement.text && (
                <div
                  className={`mb-4 rounded-xl border px-4 py-2.5 text-xs ${
                    siteAnnouncement.tone === 'success'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : siteAnnouncement.tone === 'warning'
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                      : 'border-blue-500/35 bg-blue-500/10 text-blue-800 dark:text-blue-200'
                  }`}
                >
                  {siteAnnouncement.text}
                </div>
              )}

              {section === 'counselor' && (
                <CounselorView
                  user={user}
                  onUserUpdate={onUserChange}
                  profile={data.profile}
                  conversations={data.conversations}
                  suggestedPrompts={data.engagement?.suggestedFollowUps}
                  initialPrompt={pendingAskPrompt}
                  onInitialPromptConsumed={() => setPendingAskPrompt(null)}
                  onConversationsChange={(conversations) =>
                    setData((prev) => (prev ? { ...prev, conversations } : prev))
                  }
                  onActionCreated={silentRefreshOverview}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'profile' && (
                <BusinessProfileView
                  profile={data.profile}
                  onProfileChange={(profile) =>
                    setData((prev) => (prev ? { ...prev, profile } : prev))
                  }
                />
              )}

              {section === 'health' && (
                <BusinessHealthView
                  health={data.health}
                  onHealthUpdate={(health) =>
                    setData((prev) => (prev ? { ...prev, health } : prev))
                  }
                />
              )}

              {section === 'diagnosis' && (
                <DiagnosisView
                  diagnoses={data.diagnoses}
                  onDiagnosesChange={(diagnoses) =>
                    setData((prev) => (prev ? { ...prev, diagnoses } : prev))
                  }
                  onActionCreated={silentRefreshOverview}
                  onCreateVisualSolution={(rec, diagId) => {
                    setPendingVisualPrefill({
                      category: rec.suggestedCategory,
                      platformPreset: rec.suggestedPlatform,
                      prompt: rec.suggestedPrompt,
                      diagnosisId: diagId,
                    });
                    navigateTo('visuals');
                  }}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'strategy' && (
                <StrategyView
                  strategies={data.strategies}
                  onStrategiesChange={(strategies) =>
                    setData((prev) => (prev ? { ...prev, strategies } : prev))
                  }
                  onActionsConverted={silentRefreshOverview}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'actions' && (
                <ActionPlansView
                  actionPlans={data.actionPlans}
                  onActionsChange={(actionPlans) =>
                    setData((prev) => (prev ? { ...prev, actionPlans } : prev))
                  }
                />
              )}

              {section === 'goals' && (
                <GoalsView
                  goals={data.goals}
                  onGoalsChange={(goals) =>
                    setData((prev) => (prev ? { ...prev, goals } : prev))
                  }
                />
              )}

              {section === 'analytics' && (
                <BusinessAnalyticsView
                  health={data.health}
                  onNavigate={navigateTo}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'market' && (
                <MarketAndCompetitorView onUsageBump={onDailyAiUsedChange} />
              )}

              {section === 'social' && (
                <SocialIntelligenceView
                  user={user}
                  preloadedVisual={pendingSocialVisual}
                  onPreloadedVisualConsumed={() => setPendingSocialVisual(null)}
                  onNavigate={navigateTo}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'visuals' && (
                <VisualStudioView
                  user={user}
                  preloadedPrompt={pendingVisualPrefill}
                  onPreloadedConsumed={() => setPendingVisualPrefill(null)}
                  onSendToSocial={(handoff) => {
                    setPendingSocialVisual(handoff);
                    navigateTo('social');
                  }}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'currency' && <CurrencyConverterView user={user} />}

              {(section === 'marketing' || section === 'sales' || section === 'operations') && (
                <DomainWorkbenchView
                  domain={section}
                  strategies={data.strategies}
                  actionPlans={data.actionPlans}
                  onActionsChange={(actionPlans) =>
                    setData((prev) => (prev ? { ...prev, actionPlans } : prev))
                  }
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'tools' && <ToolsView onUsageBump={onDailyAiUsedChange} />}

              {section === 'documents' && (
                <DocumentsAndResearchView
                  entitlements={entitlements}
                  onUpgradeClick={() => navigateTo('settings')}
                  onUsageBump={onDailyAiUsedChange}
                />
              )}

              {section === 'deglobal' && (
                <DeGlobalHubView user={user} onUsageBump={onDailyAiUsedChange} />
              )}

              {section === 'activity' && (
                <ActivityView
                  notifications={data.notifications}
                  onNotificationsChange={(notifications) =>
                    setData((prev) => (prev ? { ...prev, notifications } : prev))
                  }
                />
              )}

              {section === 'feedback' && (
                <FeedbackCenterView user={user} initialContext={feedbackContext} />
              )}

              {section === 'help' && (
                <HelpAndDiscoveryView
                  user={user}
                  entitlements={entitlements}
                  onNavigate={navigateTo}
                />
              )}

              {section === 'settings' && (
                <SettingsView
                  user={user}
                  entitlements={entitlements}
                  dailyAiUsed={dailyAiUsed}
                  billingReturn={billingReturn}
                  onBillingReturnHandled={onBillingReturnHandled}
                  onUserChange={onUserChange}
                  onNavigate={navigateTo}
                  onAccountDeleted={onLogout}
                />
              )}

              {section === 'admin' && isAdmin && <AdminDashboardView currentUser={user} />}

              <nav
                aria-label="Page navigation"
                className="mt-8 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
              >
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigateTo(prevNav.id)}
                  aria-label={`${t(lang, 'common.previous', 'Previous')}: ${prevNav.label}`}
                  className="whitespace-nowrap shrink-0"
                >
                  <PrevArrow className="h-3.5 w-3.5 shrink-0" />
                  <span>{prevNav.label}</span>
                </Button>

                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    {currentIndex + 1} / {navList.length}
                  </span>
                  {section !== 'overview' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => navigateTo('overview')}
                        className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {t(lang, 'common.dashboard', 'Dashboard')}
                      </button>
                    </>
                  )}
                </div>

                <Button
                  size="sm"
                  onClick={() => navigateTo(nextNav.id)}
                  aria-label={`${t(lang, 'common.next', 'Next')}: ${nextNav.label}`}
                  className="whitespace-nowrap shrink-0"
                >
                  <span>{nextNav.label}</span>
                  <NextArrow className="h-3.5 w-3.5 shrink-0" />
                </Button>
              </nav>
            </Suspense>
          )}
        </main>
      </div>

      {/* Global Search Modal */}
      <Modal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Search Eminex Workspace"
        subtitle="Search conversations, strategies, action plans, goals, saved insights, and documents."
      >
        <div className="space-y-4">
          <input
            autoFocus
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Type a keyword..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2.5 text-sm"
          />
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {searchQuery.trim() && searchResults.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No matching items found.</p>
            ) : (
              searchResults.map((r) => (
                <button
                  key={`${r.type}-${r.id}`}
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    navigateTo(r.section);
                  }}
                  className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 hover:border-blue-500/60 cursor-pointer"
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">{r.title}</p>
                  <p className="text-[11px] text-slate-500">
                    {r.type} · {r.subtitle}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};
