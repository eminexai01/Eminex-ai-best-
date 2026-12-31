import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthView } from './components/AuthView.tsx';
import { PWAIntroSplash } from './components/PWAIntroSplash.tsx';
import {
  ErrorBoundary,
  LoadingSkeleton,
  OfflineIndicator,
  ToastProvider,
} from './components/ui/DesignSystem.tsx';
import { WorkspaceShell } from './components/workspace/WorkspaceShell.tsx';
import { apiRequest, setAuthToken, setUnauthorizedHandler } from './lib/api.ts';
import { upsertSavedAccount } from './lib/savedAccounts.ts';
import { getEntitlements } from './shared/entitlements.ts';
import type { PublicUser, SubscriptionTier } from './shared/types.ts';

type ScreenState =
  | { view: 'loading' }
  | { view: 'intro' }
  | {
      view: 'auth';
      mode: 'login' | 'signup' | 'forgot' | 'reset';
      resetToken?: string;
      preselectedTier?: SubscriptionTier;
      notice?: string | null;
    }
  | { view: 'app' };

const WAS_SIGNED_IN_KEY = 'eminex_was_signed_in';
const LAST_ACTIVITY_AT_KEY = 'eminex_last_activity_at';
const CHAT_MIC_DECISION_KEY = 'eminex_chat_mic_decision';
export const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

function devAppAuthLog(event: string, meta?: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  console.info(`[${event}]`, meta || {});
}

export interface BillingReturnInfo {
  txRef: string;
  transactionId?: string;
}

export interface AccountSession {
  user: PublicUser;
  token: string;
  dailyAiUsed: number;
}

export default function App() {
  const [screen, setScreen] = useState<ScreenState>({ view: 'intro' });
  const introDoneRef = useRef(false);
  const pendingNextScreenRef = useRef<ScreenState | null>(null);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [sessionUnlockedInTab, setSessionUnlockedInTab] = useState(false);
  const lastActivityAtRef = useRef<number>(Date.now());
  const [initialSection, setInitialSection] = useState<string | undefined>(undefined);
  const [billingReturn, setBillingReturn] = useState<BillingReturnInfo | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') === 'returned' && params.get('tx_ref')) {
      return {
        txRef: params.get('tx_ref') || '',
        transactionId: params.get('transaction_id') || undefined,
      };
    }
    return null;
  });

  const activeSession = useMemo(
    () => sessions.find((s) => s.user.id === activeUserId) ?? sessions[0] ?? null,
    [sessions, activeUserId]
  );
  const user = activeSession?.user ?? null;
  const dailyAiUsed = activeSession?.dailyAiUsed ?? 0;

  const shouldRememberDetails = useCallback(() => {
    try {
      return window.localStorage.getItem('eminex_remember_login_pref') !== '0';
    } catch {
      return true;
    }
  }, []);

  const upsertSession = useCallback((next: AccountSession) => {
    setAuthToken(next.token);
    if (shouldRememberDetails()) {
      upsertSavedAccount(next.user);
    }
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.user.id === next.user.id);
      if (idx === -1) return [next, ...prev];
      const copy = [...prev];
      copy[idx] = next;
      return copy;
    });
    setActiveUserId(next.user.id);
  }, [shouldRememberDetails]);

  const updateActiveUser = useCallback(
    (updatedUser: PublicUser) => {
      if (shouldRememberDetails()) {
        upsertSavedAccount(updatedUser);
      }
      setSessions((prev) =>
        prev.map((s) => (s.user.id === updatedUser.id ? { ...s, user: updatedUser } : s))
      );
    },
    [shouldRememberDetails]
  );

  const updateActiveDailyAiUsed = useCallback(
    (count: number) => {
      setSessions((prev) =>
        prev.map((s) => (s.user.id === activeUserId ? { ...s, dailyAiUsed: count } : s))
      );
    },
    [activeUserId]
  );

  // Always derive entitlements dynamically from active user tier so upgrades/downgrades never go stale
  const entitlements = useMemo(
    () => getEntitlements(user?.subscriptionTier),
    [user?.subscriptionTier]
  );

  // Sync Tailwind .dark class on <html> supporting Light (default), Dark, and System
  useEffect(() => {
    const prefTheme = user?.preferences?.theme ?? 'light';
    const root = document.documentElement;
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const resolvedDark =
        prefTheme === 'dark' || (prefTheme === 'system' && Boolean(media?.matches));
      if (resolvedDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', resolvedDark ? '#070B14' : '#ffffff');
      }
    };

    applyTheme();
    if (prefTheme === 'system' && media) {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
  }, [user?.preferences?.theme]);

  // Always play the 5-second intro animation on every launch/reload while resolving session in parallel
  useEffect(() => {
    const settleNextScreen = (next: ScreenState) => {
      pendingNextScreenRef.current = next;
      if (introDoneRef.current) {
        setScreen(next);
      }
    };

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    if (params?.get('mode') === 'reset') {
      const resetToken = params.get('token') || '';
      settleNextScreen({ view: 'auth', mode: 'reset', resetToken });
      return;
    }

    const isBillingReturnFlow =
      params?.get('billing') === 'returned' && Boolean(params.get('tx_ref'));

    const controller = new AbortController();
    apiRequest<{
      token?: string;
      user: PublicUser;
      dailyAiUsed: number;
    }>('/api/auth/me', { signal: controller.signal, timeoutMs: 10_000 })
      .then((res) => {
        try {
          localStorage.setItem(WAS_SIGNED_IN_KEY, '1');
        } catch {
          // ignore
        }
        upsertSavedAccount(res.user);
        devAppAuthLog('PROFILE LOADED', {
          userId: res.user.id,
        });

        if (isBillingReturnFlow) {
          devAppAuthLog('REDIRECT SUCCESS', {
            destination: 'workspace_billing_return',
          });
          setSessionUnlockedInTab(true);
          upsertSession({
            user: res.user,
            token: res.token || '',
            dailyAiUsed: res.dailyAiUsed,
          });
          settleNextScreen({ view: 'app' });
          return;
        }

        // Compulsory login gate: always require login on launch
        settleNextScreen({
          view: 'auth',
          mode: 'login',
          notice: 'Login is required to enter Eminex AI.',
        });
      })
      .catch((err) => {
        if (err?.isAbort) return;
        const status = typeof err?.status === 'number' ? err.status : 0;
        const isAuthRejection = status === 401 || status === 403;

        let hadPriorSession = false;
        try {
          hadPriorSession = localStorage.getItem(WAS_SIGNED_IN_KEY) === '1';
          if (hadPriorSession && isAuthRejection) {
            localStorage.removeItem(WAS_SIGNED_IN_KEY);
          }
        } catch {
          hadPriorSession = false;
        }

        let notice: string | null = null;
        if (hadPriorSession) {
          if (status === 403) {
            notice = err?.message || 'Your account could not be verified. Please contact support.';
          } else if (status === 401) {
            notice =
              err?.code === 'inactivity_timeout'
                ? err?.message
                : 'Your session has expired. Please log in again.';
          } else {
            notice =
              'Could not verify your session because Eminex servers could not be reached. Please try logging in again.';
          }
        }

        settleNextScreen({ view: 'auth', mode: 'login', notice });
      });

    return () => controller.abort();
  }, [upsertSession]);

  const forceInactivityLogout = useCallback(async (noticeMessage: string) => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', timeoutMs: 5000 });
    } catch {
      // ignore network failure during auto-logout
    }
    try {
      localStorage.removeItem(WAS_SIGNED_IN_KEY);
      sessionStorage.removeItem(LAST_ACTIVITY_AT_KEY);
      sessionStorage.removeItem(CHAT_MIC_DECISION_KEY);
    } catch {
      // ignore
    }
    setAuthToken(null);
    setSessions([]);
    setActiveUserId(null);
    setSessionUnlockedInTab(false);
    setInitialSection(undefined);
    setScreen({
      view: 'auth',
      mode: 'login',
      notice: noticeMessage,
    });
  }, []);

  // Automatically sign out if any workspace API request gets 401 inactivity/session expiry
  useEffect(() => {
    setUnauthorizedHandler((err) => {
      if (screen.view !== 'app' || !sessionUnlockedInTab) return;
      if (
        err.code === 'inactivity_timeout' ||
        err.code === 'session_expired' ||
        err.code === 'session_invalidated'
      ) {
        void forceInactivityLogout(
          err.message ||
            'You were automatically logged out after 10 minutes of inactivity. Please log in again.'
        );
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [screen.view, sessionUnlockedInTab, forceInactivityLogout]);

  // Client-side 10-minute inactivity auto-logout timer (enforced repeatedly on every login session)
  useEffect(() => {
    if (screen.view !== 'app' || !sessionUnlockedInTab || !user) return;
    let loggedOut = false;

    try {
      const storedTs = Number(sessionStorage.getItem(LAST_ACTIVITY_AT_KEY) || 0);
      if (storedTs > 0 && Date.now() - storedTs >= INACTIVITY_TIMEOUT_MS) {
        loggedOut = true;
        void forceInactivityLogout(
          'You were automatically logged out after 10 minutes of inactivity. Please log in again.'
        );
        return;
      }
    } catch {
      // ignore
    }

    const recordActivity = () => {
      if (loggedOut) return;
      const now = Date.now();
      lastActivityAtRef.current = now;
      try {
        sessionStorage.setItem(LAST_ACTIVITY_AT_KEY, String(now));
      } catch {
        // ignore
      }
    };

    const checkIdle = () => {
      if (loggedOut) return;
      let baseline = lastActivityAtRef.current;
      try {
        const storedTs = Number(sessionStorage.getItem(LAST_ACTIVITY_AT_KEY) || 0);
        if (storedTs > baseline) baseline = storedTs;
      } catch {
        // ignore
      }
      if (Date.now() - baseline >= INACTIVITY_TIMEOUT_MS) {
        loggedOut = true;
        void forceInactivityLogout(
          'You were automatically logged out after 10 minutes of inactivity. Please log in again.'
        );
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
      'pointerdown',
    ];
    for (const ev of activityEvents) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }
    window.addEventListener('focus', checkIdle);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const intervalId = window.setInterval(checkIdle, 5_000);

    return () => {
      for (const ev of activityEvents) {
        window.removeEventListener(ev, recordActivity);
      }
      window.removeEventListener('focus', checkIdle);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [screen.view, sessionUnlockedInTab, user, forceInactivityLogout]);

  // Cross-tab logout synchronization (without ever storing session tokens in localStorage)
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === WAS_SIGNED_IN_KEY && ev.newValue === null && screen.view === 'app') {
        setAuthToken(null);
        setSessions([]);
        setActiveUserId(null);
        setSessionUnlockedInTab(false);
        setScreen({
          view: 'auth',
          mode: 'login',
          notice: 'You were signed out in another tab. Please log in again.',
        });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [screen.view]);

  const handleIntroComplete = useCallback(() => {
    introDoneRef.current = true;
    if (pendingNextScreenRef.current) {
      setScreen(pendingNextScreenRef.current);
    } else {
      setScreen({ view: 'loading' });
    }
  }, []);

  const handleSwitchAccount = useCallback(
    async (targetUserId: string) => {
      const target = sessions.find((s) => s.user.id === targetUserId);
      if (!target || target.user.id === activeUserId) return;
      setAuthToken(target.token || null);
      try {
        const res = await apiRequest<{
          token: string;
          user: PublicUser;
          dailyAiUsed: number;
        }>('/api/auth/switch-session', { method: 'POST' });
        upsertSession({
          user: res.user,
          token: res.token,
          dailyAiUsed: res.dailyAiUsed,
        });
      } catch {
        // Fallback to switching locally if token is still valid
        setActiveUserId(target.user.id);
      }
      setInitialSection('overview');
    },
    [sessions, activeUserId, upsertSession]
  );

  const handleAddEmailAccount = useCallback(() => {
    setScreen({ view: 'auth', mode: 'login', notice: 'Sign in with another account to add it to your Account Switcher.' });
  }, []);

  const handleLogout = useCallback(async () => {
    const remaining = sessions.filter((s) => s.user.id !== activeUserId);
    if (remaining.length > 0) {
      const next = remaining[0];
      setSessions(remaining);
      setAuthToken(next.token || null);
      try {
        const res = await apiRequest<{
          token: string;
          user: PublicUser;
          dailyAiUsed: number;
        }>('/api/auth/switch-session', { method: 'POST' });
        setSessions((prev) =>
          prev.map((s) => (s.user.id === res.user.id ? { user: res.user, token: res.token, dailyAiUsed: res.dailyAiUsed } : s))
        );
        setActiveUserId(res.user.id);
      } catch {
        setActiveUserId(next.user.id);
      }
      setInitialSection('overview');
      return;
    }

    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    try {
      localStorage.removeItem(WAS_SIGNED_IN_KEY);
      sessionStorage.removeItem(LAST_ACTIVITY_AT_KEY);
      sessionStorage.removeItem(CHAT_MIC_DECISION_KEY);
    } catch {
      // ignore
    }
    setAuthToken(null);
    setSessions([]);
    setActiveUserId(null);
    setSessionUnlockedInTab(false);
    setInitialSection(undefined);
    if (typeof window !== 'undefined' && window.location.search.includes('view=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('view');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
    setScreen({ view: 'auth', mode: 'login' });
  }, [sessions, activeUserId]);

  const clearBillingReturn = useCallback(() => {
    setBillingReturn(null);
    if (typeof window !== 'undefined' && window.location.search.includes('billing=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('billing');
      url.searchParams.delete('tx_ref');
      url.searchParams.delete('transaction_id');
      url.searchParams.delete('status');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  }, []);

  return (
    <ErrorBoundary>
      <ToastProvider>
        {screen.view === 'loading' && (
          <div className="min-h-screen bg-slate-50 dark:bg-[#070B14] flex items-center justify-center p-6">
            <div className="w-full max-w-sm">
              <LoadingSkeleton rows={3} />
            </div>
          </div>
        )}

        {screen.view === 'intro' && (
          <PWAIntroSplash onComplete={handleIntroComplete} />
        )}

        {screen.view === 'auth' && (
          <AuthView
            initialMode={screen.mode}
            initialResetToken={screen.resetToken}
            initialNotice={screen.notice}
            preselectedTier={screen.preselectedTier}
            hasActiveSessions={sessionUnlockedInTab && sessions.length > 0}
            onReturnToWorkspace={
              sessionUnlockedInTab && sessions.length > 0
                ? () => setScreen({ view: 'app' })
                : undefined
            }
            onAuthenticated={(payload) => {
              const now = Date.now();
              lastActivityAtRef.current = now;
              try {
                localStorage.setItem(WAS_SIGNED_IN_KEY, '1');
                sessionStorage.setItem(LAST_ACTIVITY_AT_KEY, String(now));
              } catch {
                // ignore
              }
              devAppAuthLog('PROFILE LOADED', {
                userId: payload.user.id,
              });
              devAppAuthLog('REDIRECT SUCCESS', {
                destination: 'workspace',
              });
              setSessionUnlockedInTab(true);
              upsertSession({
                user: payload.user,
                token: payload.token,
                dailyAiUsed: payload.dailyAiUsed,
              });
              setInitialSection('overview');
              setScreen({ view: 'app' });
            }}
          />
        )}

        {screen.view === 'app' && user && sessionUnlockedInTab && (
          <WorkspaceShell
            key={user.id}
            user={user}
            sessions={sessions}
            entitlements={entitlements}
            dailyAiUsed={dailyAiUsed}
            initialSection={initialSection}
            billingReturn={billingReturn}
            onBillingReturnHandled={clearBillingReturn}
            onUserChange={updateActiveUser}
            onDailyAiUsedChange={updateActiveDailyAiUsed}
            onSwitchAccount={handleSwitchAccount}
            onSessionAdded={(session) => {
              upsertSession(session);
              setInitialSection('overview');
            }}
            onAddEmailAccount={handleAddEmailAccount}
            onLogout={handleLogout}
          />
        )}

        <OfflineIndicator />
      </ToastProvider>
    </ErrorBoundary>
  );
}
