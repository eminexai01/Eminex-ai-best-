import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import { ApiError, apiRequest, setAuthToken } from '../lib/api.ts';
import {
  formatSavedAccountDate,
  loadSavedAccounts,
  removeSavedAccount,
  requestSavedBrowserCredential,
  saveCredentialsToBrowser,
  upsertSavedAccount,
  type SavedDeviceAccount,
} from '../lib/savedAccounts.ts';
import type { PlanEntitlements, PublicUser, SubscriptionTier } from '../shared/types.ts';
import { Button, Card, ErrorBanner, Input } from './ui/DesignSystem.tsx';
import { EminexLogo } from './ui/EminexLogo.tsx';

const REMEMBER_LOGIN_PREF_KEY = 'eminex_remember_login_pref';

function devAuthLog(event: string, meta?: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  const safeMeta = meta ? { ...meta } : {};
  delete (safeMeta as any).password;
  delete (safeMeta as any).confirmPassword;
  delete (safeMeta as any).token;
  delete (safeMeta as any).resetToken;
  console.debug(`[auth:${event}]`, safeMeta);
}

function maskEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 1) return '***';
  return `${clean.slice(0, 2)}***${clean.slice(at)}`;
}

interface AuthViewProps {
  initialMode?: 'login' | 'signup' | 'forgot' | 'reset';
  initialResetToken?: string;
  initialNotice?: string | null;
  preselectedTier?: SubscriptionTier;
  hasActiveSessions?: boolean;
  onBackToIntro?: () => void;
  onReturnToWorkspace?: () => void;
  onAuthenticated: (payload: {
    token: string;
    user: PublicUser;
    entitlements: PlanEntitlements;
    dailyAiUsed: number;
  }) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  initialMode = 'login',
  initialResetToken = '',
  initialNotice = null,
  preselectedTier,
  hasActiveSessions = false,
  onBackToIntro,
  onReturnToWorkspace,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'reset'>(initialMode);
  const [savedAccounts, setSavedAccounts] = useState<SavedDeviceAccount[]>(() => loadSavedAccounts());
  const [rememberCredentials, setRememberCredentials] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem(REMEMBER_LOGIN_PREF_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => {
    if (initialMode !== 'login') return '';
    const accounts = loadSavedAccounts();
    return accounts[0]?.email || '';
  });
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryPhone, setRecoveryPhone] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateEmailFound, setDuplicateEmailFound] = useState(false);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialNotice) setNotice(initialNotice);
  }, [initialNotice]);

  useEffect(() => {
    if (initialResetToken) {
      setResetToken(initialResetToken);
      setMode('reset');
    }
  }, [initialResetToken]);

  useEffect(() => {
    if (mode !== 'login') return;
    let active = true;

    const latestAccounts = loadSavedAccounts();
    setSavedAccounts(latestAccounts);
    setEmail((prev) => (prev.trim() ? prev : latestAccounts[0]?.email || ''));

    if (rememberCredentials) {
      void requestSavedBrowserCredential().then((cred) => {
        if (!active || !cred) return;
        setEmail((prev) => (prev.trim() ? prev : cred.email));
        setPassword((prev) => (prev ? prev : cred.password));
      });
    }

    if (!initialNotice) {
      apiRequest<{ workspaceHasAccounts?: boolean }>('/api/auth/providers')
        .then((res) => {
          if (!active) return;
          if (res.workspaceHasAccounts === false) {
            setNotice(
              'No accounts are registered in this workspace yet. Please click "Create Account" below to set up your account.'
            );
          }
        })
        .catch(() => {
          // Ignore silent capability probe failure
        });
    }
    return () => {
      active = false;
    };
  }, [mode, initialNotice, rememberCredentials]);


  const switchMode = (nextMode: 'login' | 'signup' | 'forgot' | 'reset') => {
    setError(null);
    setDuplicateEmailFound(false);
    setPassword('');
    setConfirmPassword('');
    if (nextMode !== 'login') setNotice(null);
    setMode(nextMode);
  };

  const switchToLoginKeepingEmail = () => {
    setError(null);
    setDuplicateEmailFound(false);
    setConfirmPassword('');
    setNotice('An account already exists for this email. Click "Log In" below to sign right in.');
    setMode('login');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDuplicateEmailFound(false);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();

    if (mode === 'signup') {
      if (!name.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (!normalizedEmail) {
        setError('Please enter a valid email address.');
        return;
      }
      if (password.length < 8 || !password.trim()) {
        setError('Password must be at least 8 characters and cannot be only spaces.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please confirm your password carefully.');
        return;
      }
    } else if (mode === 'reset') {
      if (!resetToken.trim()) {
        setError('Please enter your recovery code.');
        return;
      }
      if (password.length < 8 || !password.trim()) {
        setError('New password must be at least 8 characters and cannot be only spaces.');
        return;
      }
      if (password !== confirmPassword) {
        setError('New passwords do not match. Please re-enter to confirm.');
        return;
      }
    }

    setLoading(true);
    devAuthLog('AUTH LOGIN START', {
      flow: mode,
      email: mode !== 'reset' ? maskEmail(normalizedEmail) : undefined,
    });
    devAuthLog('AUTH PROVIDER', { provider: 'custom_express_scrypt' });

    try {
      if (mode === 'signup') {
        const res = await apiRequest<{
          token: string;
          user: PublicUser;
          entitlements: PlanEntitlements;
          dailyAiUsed: number;
        }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({ name: name.trim(), email: normalizedEmail, password }),
        });
        devAuthLog('AUTH RESPONSE STATUS', { flow: 'signup', status: 201 });
        devAuthLog('SESSION CREATED', { userId: res.user.id, provider: 'password' });
        try {
          window.localStorage.setItem(REMEMBER_LOGIN_PREF_KEY, rememberCredentials ? '1' : '0');
        } catch {
          // ignore
        }
        if (rememberCredentials) {
          setSavedAccounts(upsertSavedAccount(res.user));
          await saveCredentialsToBrowser(res.user.email, password, res.user.name);
        } else {
          setSavedAccounts(removeSavedAccount(res.user.email));
        }
        setAuthToken(res.token);
        onAuthenticated(res);
      } else if (mode === 'login') {
        const res = await apiRequest<{
          token: string;
          user: PublicUser;
          entitlements: PlanEntitlements;
          dailyAiUsed: number;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: normalizedEmail, password }),
        });
        devAuthLog('AUTH RESPONSE STATUS', { flow: 'login', status: 200 });
        devAuthLog('SESSION CREATED', { userId: res.user.id, provider: 'password' });
        try {
          window.localStorage.setItem(REMEMBER_LOGIN_PREF_KEY, rememberCredentials ? '1' : '0');
        } catch {
          // ignore
        }
        if (rememberCredentials) {
          setSavedAccounts(upsertSavedAccount(res.user));
          await saveCredentialsToBrowser(res.user.email, password, res.user.name);
        } else {
          setSavedAccounts(removeSavedAccount(res.user.email));
        }
        setAuthToken(res.token);
        onAuthenticated(res);
      } else if (mode === 'forgot') {
        const res = await apiRequest<{
          message: string;
          emailConfigured?: boolean;
          emailDelivered?: boolean;
          phoneVerifiedRecovery?: boolean;
          recoveryToken?: string;
        }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({
            email: normalizedEmail,
            ...(recoveryPhone.trim() ? { verifiedPhone: recoveryPhone.trim() } : {}),
          }),
        });
        devAuthLog('AUTH RESPONSE STATUS', { flow: 'forgot', status: 200 });
        if (res.recoveryToken) {
          setResetToken(res.recoveryToken);
        }
        setNotice(res.message);
        setMode('reset');
      } else if (mode === 'reset') {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken.trim(), newPassword: password }),
        });
        devAuthLog('AUTH RESPONSE STATUS', { flow: 'reset', status: 200 });
        if (rememberCredentials && normalizedEmail) {
          await saveCredentialsToBrowser(normalizedEmail, password);
        }
        setNotice(res.message);
        setPassword('');
        setConfirmPassword('');
        setResetToken('');
        if (typeof window !== 'undefined' && window.location.search.includes('mode=reset')) {
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('mode');
          cleanUrl.searchParams.delete('token');
          window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
        }
        setMode('login');
      }
    } catch (err: any) {
      const status = err instanceof ApiError ? err.status : 0;
      const code = err instanceof ApiError ? err.code : undefined;
      devAuthLog('response', { flow: mode, status, outcome: code || `http_${status || 'network'}` });

      if (status === 0 || status === 408) {
        setError(err?.message || 'Unable to reach Eminex servers. Please check your internet connection and try again.');
      } else if (status === 429) {
        setError(err?.message || 'Too many authentication attempts. Please wait a few minutes or reset your password.');
      } else if (status === 403) {
        setError(err?.message || 'This account is currently unavailable. Please contact support.');
      } else if (status === 401 && code === 'invalid_credentials') {
        setError('Incorrect email or password.');
      } else if (status === 409 && code === 'email_exists') {
        setDuplicateEmailFound(true);
        setError('An account with this email already exists — no need to create another one.');
      } else if (status >= 500) {
        setError('Eminex authentication service is temporarily unavailable. Please try again in a moment.');
      } else {
        setError(err?.message || 'Unable to complete request. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070B14] flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-5 flex items-center justify-between gap-3">
          {onReturnToWorkspace ? (
            <button
              type="button"
              onClick={onReturnToWorkspace}
              className="inline-flex items-center gap-1.5 min-h-[38px] text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span>Workspace</span>
            </button>
          ) : mode !== 'login' ? (
            <button
              type="button"
              onClick={() =>
                switchMode(mode === 'reset' ? 'forgot' : mode === 'forgot' ? 'signup' : 'login')
              }
              className="inline-flex items-center gap-1.5 min-h-[38px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span>
                {mode === 'reset'
                  ? 'Forgot Password'
                  : mode === 'forgot'
                  ? 'Create Account'
                  : 'Log In'}
              </span>
            </button>
          ) : onBackToIntro ? (
            <button
              type="button"
              onClick={onBackToIntro}
              className="inline-flex items-center gap-1.5 min-h-[38px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span>Intro</span>
            </button>
          ) : (
            <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Your AI Business Partner
            </span>
          )}

          {mode !== 'login' && (
            <button
              type="button"
              onClick={() =>
                switchMode(
                  mode === 'signup'
                    ? 'forgot'
                    : mode === 'forgot'
                    ? 'reset'
                    : 'login'
                )
              }
              className="inline-flex items-center gap-1.5 min-h-[38px] text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap ml-auto"
            >
              <span>
                {mode === 'signup'
                  ? 'Forgot Password'
                  : mode === 'forgot'
                  ? 'Recovery Code'
                  : 'Log In'}
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
        </div>

        <Card padding="lg">
          <div className="flex items-center justify-between gap-3">
            <EminexLogo size={32} />
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>Login Required</span>
            </span>
          </div>

          <h1 className="mt-6 font-display text-2xl font-bold text-slate-900 dark:text-white">
            {mode === 'signup'
              ? 'Create Account'
              : mode === 'login'
              ? 'Welcome back'
              : mode === 'forgot'
              ? 'Forgot password?'
              : 'Enter recovery code'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {mode === 'signup'
              ? preselectedTier && preselectedTier !== 'FREE'
                ? `Set up your ${preselectedTier} Eminex AI workspace.`
                : 'Build your Business Memory and unlock AI-powered strategy, diagnosis, and execution.'
              : mode === 'login'
              ? 'Log in to continue with your saved business profile, strategies, and conversations.'
              : mode === 'forgot'
              ? 'Enter your account email to request password recovery instructions.'
              : 'Paste the recovery code and choose a new password (minimum 8 characters).'}
          </p>

          {error && (
            <div className="mt-4 space-y-2">
              <ErrorBanner message={error} />
              {duplicateEmailFound && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={switchToLoginKeepingEmail}
                >
                  Log In with this email instead
                </Button>
              )}
            </div>
          )}

          {notice && (
            <div className="mt-4 rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs text-blue-700 dark:text-blue-200 leading-relaxed">
              {notice}
            </div>
          )}

          {mode === 'login' && savedAccounts.length > 0 && (
            <div className="mt-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#070B14]/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <UserCheck className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                  <span>Remembered User Details</span>
                </span>
                <span className="text-[10px] text-slate-400">Tap to fill</span>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {savedAccounts.map((acc) => {
                  const isSelected = acc.email.toLowerCase() === email.trim().toLowerCase();
                  return (
                    <div
                      key={acc.id}
                      className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                        isSelected
                          ? 'border-blue-500/60 bg-blue-500/10 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(acc.email);
                          void requestSavedBrowserCredential().then((cred) => {
                            if (cred && cred.email === acc.email.toLowerCase()) {
                              setPassword(cred.password);
                            } else {
                              passwordInputRef.current?.focus();
                            }
                          });
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 truncate">
                          <span className="font-semibold truncate">{acc.name}</span>
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-blue-600 dark:text-blue-400 shrink-0">
                            {acc.subscriptionTier}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {acc.email}
                          {acc.verifiedPhone ? ` · ${acc.verifiedPhone}` : ''}
                          {acc.country ? ` · ${acc.country}` : ''} · {formatSavedAccountDate(acc.lastUsedAt)}
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label={`Forget ${acc.email}`}
                        title="Remove saved details from this device"
                        onClick={() => {
                          const updated = removeSavedAccount(acc.email);
                          setSavedAccounts(updated);
                          if (isSelected) {
                            setEmail(updated[0]?.email || '');
                            setPassword('');
                          }
                        }}
                        className="p-1 text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <form
            method="post"
            action={mode === 'signup' ? '/api/auth/signup' : '/api/auth/login'}
            autoComplete="on"
            onSubmit={handleSubmit}
            className="mt-4 space-y-4"
          >
            {mode === 'signup' && (
              <Input
                id="eminex-full-name"
                name="name"
                label="Full Name"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Samuel Adeyemi"
              />
            )}

            {mode !== 'reset' && (
              <Input
                id="eminex-email"
                name="email"
                label="Email"
                type="email"
                required
                autoComplete={mode === 'login' ? 'username' : 'email'}
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="founder@company.com"
              />
            )}

            {mode === 'forgot' && (
              <Input
                id="eminex-recovery-phone"
                name="recoveryPhone"
                label="Verified Business Phone (Optional — Instant Self-Service Code)"
                type="tel"
                autoComplete="tel"
                value={recoveryPhone}
                onChange={(e) => setRecoveryPhone(e.target.value)}
                placeholder="e.g. +2348012345678"
              />
            )}

            {mode === 'reset' && (
              <Input
                id="eminex-recovery-code"
                name="recoveryCode"
                label="Recovery Code"
                required
                autoComplete="one-time-code"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder="Paste recovery code"
              />
            )}

            {mode !== 'forgot' && (
              <Input
                ref={passwordInputRef}
                id="eminex-password"
                name="password"
                label={mode === 'reset' ? 'New Password' : 'Password'}
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete={mode === 'signup' || mode === 'reset' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                rightAdornment={
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                }
              />
            )}

            {(mode === 'signup' || mode === 'reset') && (
              <Input
                id="eminex-confirm-password"
                name="confirmPassword"
                label={mode === 'reset' ? 'Confirm New Password' : 'Confirm Password'}
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password to confirm"
              />
            )}

            {(mode === 'login' || mode === 'signup') && (
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberCredentials}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRememberCredentials(checked);
                    try {
                      window.localStorage.setItem(REMEMBER_LOGIN_PREF_KEY, checked ? '1' : '0');
                    } catch {
                      // ignore
                    }
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Remember my user details &amp; password on this device</span>
              </label>
            )}

            <Button type="submit" className="w-full" size="lg" loading={loading}>
              {mode === 'signup'
                ? 'Create Account'
                : mode === 'login'
                ? 'Log In'
                : mode === 'forgot'
                ? 'Request Recovery Code'
                : 'Reset Password & Log In'}
            </Button>

            {(mode === 'login' || mode === 'signup') && (
              <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-slate-500 dark:text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                <span>Sessions automatically sign out after 10 minutes of inactivity.</span>
              </p>
            )}
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            {mode === 'login' && (
              <>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="hover:text-slate-900 dark:hover:text-white underline underline-offset-4 cursor-pointer min-h-[36px]"
                >
                  Forgot password?
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer min-h-[36px]"
                >
                  Create Account
                </button>
              </>
            )}

            {mode === 'signup' && (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer ml-auto min-h-[36px]"
              >
                Already have an account? Log In
              </button>
            )}

            {mode === 'forgot' && (
              <div className="w-full flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="hover:text-slate-900 dark:hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  Already have a code?
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Back to Log In
                </button>
              </div>
            )}

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Return to Log In
              </button>
            )}
          </div>

          {mode === 'login' && (
            <p className="mt-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
              Admins &amp; Super Admins sign in here using your authorized account to access the Admin Dashboard &amp; Feature Controller.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
};
