import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Brain,
  CheckCircle2,
  CheckSquare,
  Copy,
  CreditCard,
  Download,
  Edit3,
  Eye,
  Globe,
  KeyRound,
  Lock,
  MessageSquare,
  Monitor,
  Moon,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  UserCheck,
  UserX,
} from 'lucide-react';
import type { BillingReturnInfo } from '../../App.tsx';
import { apiRequest, getAuthToken, setAuthToken } from '../../lib/api.ts';
import {
  formatSavedAccountDate,
} from '../../lib/savedAccounts.ts';
import {
  ANNUAL_DISCOUNT_PERCENT,
  canAccessLanguage,
  CHECKOUT_SUPPORTED_CURRENCIES,
  getAnnualEquivalentUsd,
  getAnnualSavingsPercent,
  ORDERED_TIERS,
  PLAN_CATALOG,
  PUBLIC_ORDERED_TIERS,
  SUPPORTED_COUNTRIES,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LANGUAGES,
} from '../../shared/entitlements.ts';
import { t } from '../../shared/i18n.ts';
import type {
  AccountStatus,
  AdminCustomerDetail,
  AdminCustomerMetrics,
  AdminCustomerSummary,
  AdminFeedbackSummary,
  BusinessMemoryCategory,
  BusinessMemoryItem,
  FeedbackCategory,
  FeedbackItem,
  FeedbackPriority,
  FeedbackStatus,
  FeatureAvailabilityState,
  KnowledgeCategory,
  KnowledgeItem,
  KnowledgeVisibility,
  LanguageCode,
  ManagedFeatureRecord,
  PaymentRecord,
  PlanEntitlements,
  PublicUser,
  ResponseFeedback,
  SubscriptionRecord,
  SubscriptionTier,
  SupportedCurrencyCode,
  UserRole,
} from '../../shared/types.ts';
import { SiteControlPanel, WebsiteUploadsPanel } from './AdminCommandCenter.tsx';
import {
  Button,
  Card,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  Modal,
  PWAInstallButton,
  Select,
  Tabs,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

function formatMoney(amount: number): string {
  return `$${amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatCurrencyValue(amount: number, currency = 'USD'): string {
  const digits = currency === 'JPY' ? 0 : 2;
  const meta = SUPPORTED_CURRENCIES.find((c) => c.code === currency);
  const symbol = meta?.symbol ?? '$';
  return `${symbol}${amount.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'active' || status === 'successful' || status === 'reviewed' || status === 'available'
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
      : status === 'past_due' ||
        status === 'pending' ||
        status === 'open' ||
        status === 'refunded' ||
        status === 'limited' ||
        status === 'maintenance' ||
        status === 'coming_soon'
      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30'
      : status === 'premium'
      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30'
      : status === 'deactivated' ||
        status === 'failed' ||
        status === 'cancelled' ||
        status === 'expired' ||
        status === 'disabled' ||
        status === 'temporarily_unavailable'
      ? 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30'
      : 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';

  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-mono uppercase ${tone}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

// --- Settings & Subscription Billing ---
export const SettingsView: React.FC<{
  user: PublicUser;
  entitlements: PlanEntitlements;
  dailyAiUsed: number;
  billingReturn?: BillingReturnInfo | null;
  onBillingReturnHandled?: () => void;
  onUserChange: (user: PublicUser) => void;
  onNavigate: (section: string) => void;
  onAccountDeleted: () => void;
}> = ({
  user,
  entitlements,
  dailyAiUsed,
  billingReturn,
  onBillingReturnHandled,
  onUserChange,
  onNavigate,
  onAccountDeleted,
}) => {
  const { notify } = useToast();
  const [name, setName] = useState(user.name);
  const [prefs, setPrefs] = useState(user.preferences);
  const [savingSettings, setSavingSettings] = useState(false);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  // Verified phone identity
  const [phoneInput, setPhoneInput] = useState(user.verifiedPhone || '');
  const [phoneCode, setPhoneCode] = useState('');
  const [phonePreviewCode, setPhonePreviewCode] = useState<string | null>(null);
  const [requestingPhoneCode, setRequestingPhoneCode] = useState(false);
  const [confirmingPhoneCode, setConfirmingPhoneCode] = useState(false);

  // Billing & Flutterwave state
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>(user.billingCycle);
  const [checkoutCurrency, setCheckoutCurrency] = useState<SupportedCurrencyCode>(() => {
    const pref = user.preferences?.preferredCurrency || 'USD';
    return CHECKOUT_SUPPORTED_CURRENCIES.includes(pref) ? pref : 'USD';
  });
  const [feeQuoteTier, setFeeQuoteTier] = useState<SubscriptionTier | null>(null);
  const [feeQuote, setFeeQuote] = useState<{
    tier: SubscriptionTier;
    planName: string;
    billingCycle: 'monthly' | 'annual';
    canonicalUsdPrice: number;
    annualEquivalentUsd: number;
    annualDiscountPercent: number;
    currency: SupportedCurrencyCode;
    exchangeRate: number;
    rateLastUpdated: string | null;
    convertedBaseAmount: number;
    processingFee: number;
    stampDuty?: number;
    platformTax?: number;
    applicableTax: number;
    taxRatePercent?: number;
    taxLabel?: string;
    totalPayable: number;
    feePreviewAvailable: boolean;
    feeNote: string;
    paymentProvider: string;
  } | null>(null);
  const [loadingFeeQuote, setLoadingFeeQuote] = useState(false);
  const [feeQuoteError, setFeeQuoteError] = useState<string | null>(null);
  const [checkoutModalError, setCheckoutModalError] = useState<string | null>(null);

  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [livePlans, setLivePlans] = useState<PlanEntitlements[]>(() =>
    PUBLIC_ORDERED_TIERS.map((t) => PLAN_CATALOG[t])
  );
  const livePlanMap = useMemo(() => {
    const map: Partial<Record<SubscriptionTier, PlanEntitlements>> = {};
    for (const p of livePlans) map[p.tier] = p;
    return map;
  }, [livePlans]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loadingBilling, setLoadingBilling] = useState(true);
  const [checkingOutTier, setCheckingOutTier] = useState<string | null>(null);
  const [verifyingTxRef, setVerifyingTxRef] = useState<string | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(
    null
  );
  const [confirmAction, setConfirmAction] = useState<'cancel' | 'downgrade' | null>(null);
  const [billingActionLoading, setBillingActionLoading] = useState(false);
  const [receiptPayment, setReceiptPayment] = useState<PaymentRecord | null>(null);
  const billingSectionRef = React.useRef<HTMLDivElement | null>(null);

  // Enterprise inquiry modal
  const [enterpriseOpen, setEnterpriseOpen] = useState(false);
  const [enterpriseMessage, setEnterpriseMessage] = useState('');
  const [sendingEnterprise, setSendingEnterprise] = useState(false);

  // Admin Claim
  const [adminClaimStatus, setAdminClaimStatus] = useState<{
    envPasscodeConfigured: boolean;
    claimed: boolean;
    isAdmin: boolean;
  } | null>(null);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [claimingAdmin, setClaimingAdmin] = useState(false);

  // Section navigation
  const [settingsSection, setSettingsSection] = useState<
    'profile' | 'appearance' | 'memory' | 'billing' | 'security'
  >(() => (billingReturn?.txRef ? 'billing' : 'profile'));

  // Delete confirmation
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Business Memory state
  const [memories, setMemories] = useState<BusinessMemoryItem[]>([]);
  const [loadingMemories, setLoadingMemories] = useState(false);
  const [memorySearch, setMemorySearch] = useState('');
  const [memoryCategoryFilter, setMemoryCategoryFilter] = useState<'all' | BusinessMemoryCategory>('all');
  const [newMemoryCategory, setNewMemoryCategory] = useState<BusinessMemoryCategory>('business');
  const [newMemoryTitle, setNewMemoryTitle] = useState('');
  const [newMemoryContent, setNewMemoryContent] = useState('');
  const [memoryFormError, setMemoryFormError] = useState<string | null>(null);
  const [savingMemory, setSavingMemory] = useState(false);
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editMemoryTitle, setEditMemoryTitle] = useState('');
  const [editMemoryContent, setEditMemoryContent] = useState('');
  const [editMemoryCategory, setEditMemoryCategory] = useState<BusinessMemoryCategory>('business');
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);
  const [confirmClearAllMemory, setConfirmClearAllMemory] = useState(false);

  // Sync local profile inputs if parent user updates (e.g. after verification/admin claim)
  useEffect(() => {
    setName(user.name);
    setPrefs(user.preferences);
    setBillingCycle(user.billingCycle);
  }, [user.name, user.preferences, user.billingCycle]);

  const loadBillingHistory = useCallback((signal?: AbortSignal) => {
    setLoadingBilling(true);
    apiRequest<{
      subscription: SubscriptionRecord;
      payments: PaymentRecord[];
    }>('/api/billing/history', { signal })
      .then((res) => {
        setSubscription(res.subscription);
        setPayments(res.payments);
      })
      .catch((err: any) => {
        if (!err?.isAbort) {
          // keep UI interactive even if history fetch fails transiently
        }
      })
      .finally(() => setLoadingBilling(false));
  }, []);

  const loadMemories = useCallback((signal?: AbortSignal) => {
    setLoadingMemories(true);
    apiRequest<{ memories: BusinessMemoryItem[] }>('/api/memories', { signal })
      .then((res) => setMemories(res.memories || []))
      .catch(() => {})
      .finally(() => setLoadingMemories(false));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadBillingHistory(controller.signal);
    loadMemories(controller.signal);

    apiRequest<{ plans?: PlanEntitlements[] }>('/api/plans', { signal: controller.signal })
      .then((res) => {
        if (Array.isArray(res.plans) && res.plans.length > 0) {
          setLivePlans(res.plans);
        }
      })
      .catch(() => {});

    apiRequest<{ envPasscodeConfigured: boolean; claimed: boolean; isAdmin: boolean }>(
      '/api/auth/admin-claim-status',
      { signal: controller.signal }
    )
      .then(setAdminClaimStatus)
      .catch(() => {});

    return () => controller.abort();
  }, [loadBillingHistory, loadMemories]);

  // Automatically verify Flutterwave redirect return server-side
  const verifyPaymentTx = useCallback(
    async (txRef: string, transactionId?: string) => {
      setVerifyingTxRef(txRef);
      try {
        const res = await apiRequest<{
          verified: boolean;
          status: string;
          user?: PublicUser;
          subscription?: SubscriptionRecord;
          payment?: PaymentRecord;
          message?: string;
        }>('/api/billing/verify', {
          method: 'POST',
          body: JSON.stringify({ txRef, transactionId }),
          timeoutMs: 20_000,
        });
        if (res.verified && res.user) {
          onUserChange(res.user);
          if (res.subscription) setSubscription(res.subscription);
          setCheckoutNotice({
            type: 'success',
            text: `Payment verified (${txRef}). Your ${(livePlanMap[res.user.subscriptionTier] ?? PLAN_CATALOG[res.user.subscriptionTier]).name} plan is now active.`,
          });
          notify('Subscription payment verified!', 'success');
          loadBillingHistory();
        } else {
          setCheckoutNotice({
            type: 'info',
            text:
              res.message ||
              'Payment confirmation is still pending with Flutterwave. Your current plan remains unchanged.',
          });
          loadBillingHistory();
        }
      } catch (err: any) {
        setCheckoutNotice({
          type: 'error',
          text: err?.message || 'Payment was not verified. No plan upgrade was applied.',
        });
        loadBillingHistory();
      } finally {
        setVerifyingTxRef(null);
      }
    },
    [livePlanMap, loadBillingHistory, notify, onUserChange]
  );

  useEffect(() => {
    if (!billingReturn?.txRef) return;
    setSettingsSection('billing');
    verifyPaymentTx(billingReturn.txRef, billingReturn.transactionId).finally(() => {
      onBillingReturnHandled?.();
    });
  }, [billingReturn, onBillingReturnHandled, verifyPaymentTx]);

  const savePreferences = async (nextPrefs = prefs) => {
    setSavingSettings(true);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ name, preferences: nextPrefs }),
      });
      onUserChange(res.user);
      setPrefs(res.user.preferences);
      notify('Settings saved.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      const res = await apiRequest<{ ok: boolean; token?: string }>('/api/settings/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      if (!user.hasPassword) {
        onUserChange({ ...user, hasPassword: true });
      }
      setCurrentPassword('');
      setNewPassword('');
      notify(
        user.hasPassword === false
          ? 'Account password created.'
          : 'Password updated. Other active sessions were signed out.',
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to update password.', 'error');
    } finally {
      setSavingPw(false);
    }
  };

  const handleRequestPhoneVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim()) return;
    setRequestingPhoneCode(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        phone: string;
        verificationPreviewCode?: string;
        message: string;
      }>('/api/auth/phone/verify-request', {
        method: 'POST',
        body: JSON.stringify({ phone: phoneInput.trim() }),
      });
      setPhonePreviewCode(res.verificationPreviewCode || null);
      notify(res.message || 'Verification code generated.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to generate phone verification code.', 'error');
    } finally {
      setRequestingPhoneCode(false);
    }
  };

  const handleConfirmPhoneVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneCode.trim()) return;
    setConfirmingPhoneCode(true);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/auth/phone/verify-confirm', {
        method: 'POST',
        body: JSON.stringify({ code: phoneCode.trim() }),
      });
      onUserChange(res.user);
      setPhoneCode('');
      setPhonePreviewCode(null);
      notify('Phone identity verified.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Invalid or expired verification code.', 'error');
    } finally {
      setConfirmingPhoneCode(false);
    }
  };

  const openCheckoutPreview = useCallback(
    async (
      tier: SubscriptionTier,
      currencyOverride?: SupportedCurrencyCode,
      cycleOverride?: 'monthly' | 'annual'
    ) => {
      const targetCurrency = currencyOverride || checkoutCurrency;
      const targetCycle = cycleOverride || billingCycle;
      setFeeQuoteTier(tier);
      setLoadingFeeQuote(true);
      setFeeQuoteError(null);
      setCheckoutModalError(null);
      try {
        const quote = await apiRequest<NonNullable<typeof feeQuote>>(
          `/api/billing/fee-quote?tier=${encodeURIComponent(tier)}&billingCycle=${encodeURIComponent(
            targetCycle
          )}&currency=${encodeURIComponent(targetCurrency)}`
        );
        setFeeQuote(quote);
      } catch (err: any) {
        setFeeQuote(null);
        setFeeQuoteError(err?.message || 'Unable to compute live checkout breakdown.');
      } finally {
        setLoadingFeeQuote(false);
      }
    },
    [billingCycle, checkoutCurrency]
  );

  const startCheckout = async (tier: SubscriptionTier, currencyToCharge = checkoutCurrency) => {
    setCheckingOutTier(tier);
    setCheckoutNotice(null);
    setCheckoutModalError(null);
    try {
      const res = await apiRequest<{
        configured: boolean;
        checkoutUrl?: string;
        txRef?: string;
        message?: string;
      }>('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({
          tier,
          billingCycle,
          currency: currencyToCharge,
          country: prefs.country || 'NG',
        }),
      });
      setFeeQuoteTier(null);
      if (res.configured && res.checkoutUrl) {
        window.location.href = res.checkoutUrl;
      } else {
        setCheckoutNotice({
          type: 'info',
          text:
            res.message ||
            'Payment gateway not configured yet. Paid entitlements only unlock after verified server webhook confirmation.',
        });
        loadBillingHistory();
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to start checkout.';
      setCheckoutModalError(errMsg);
      setCheckoutNotice({ type: 'error', text: errMsg });
      notify(errMsg, 'error');
      loadBillingHistory();
    } finally {
      setCheckingOutTier(null);
    }
  };

  const handleCancelRenewal = async () => {
    setBillingActionLoading(true);
    try {
      const res = await apiRequest<{
        user: PublicUser;
        subscription: SubscriptionRecord;
        message: string;
      }>('/api/billing/cancel', { method: 'POST' });
      onUserChange(res.user);
      setSubscription(res.subscription);
      setConfirmAction(null);
      notify(res.message, 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to cancel subscription renewal.', 'error');
    } finally {
      setBillingActionLoading(false);
    }
  };

  const handleDowngradeToFree = async () => {
    setBillingActionLoading(true);
    try {
      const res = await apiRequest<{
        user: PublicUser;
        subscription: SubscriptionRecord;
        message: string;
      }>('/api/billing/downgrade', { method: 'POST' });
      onUserChange(res.user);
      setSubscription(res.subscription);
      setConfirmAction(null);
      notify(res.message, 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to downgrade plan.', 'error');
    } finally {
      setBillingActionLoading(false);
    }
  };

  const handleEnterpriseInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enterpriseMessage.trim()) return;
    setSendingEnterprise(true);
    try {
      await apiRequest('/api/support', {
        method: 'POST',
        body: JSON.stringify({
          name: user.name,
          email: user.email,
          subject: 'Eminex AI Enterprise Plan Inquiry ($500+/mo)',
          message: enterpriseMessage,
        }),
      });
      setEnterpriseOpen(false);
      setEnterpriseMessage('');
      notify('Enterprise inquiry submitted. Our team will contact you shortly.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit Enterprise inquiry.', 'error');
    } finally {
      setSendingEnterprise(false);
    }
  };

  const handleAdminClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimingAdmin(true);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/auth/admin-claim', {
        method: 'POST',
        body: JSON.stringify({ passcode: adminPasscode }),
      });
      onUserChange(res.user);
      setAdminPasscode('');
      setAdminClaimStatus((s) => (s ? { ...s, claimed: true, isAdmin: true } : s));
      notify('Super Admin access verified.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to verify admin passcode.', 'error');
    } finally {
      setClaimingAdmin(false);
    }
  };

  const exportAllData = async () => {
    try {
      const payload = await apiRequest('/api/memory/export');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `eminex-account-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      notify(err?.message || 'Unable to export data.', 'error');
    }
  };

  const deleteAccount = async () => {
    setDeletingAccount(true);
    try {
      await apiRequest('/api/settings/account', { method: 'DELETE' });
      setAuthToken(null);
      onAccountDeleted();
    } catch (err: any) {
      notify(err?.message || 'Unable to delete account.', 'error');
      setDeletingAccount(false);
    }
  };

  const filteredMemories = useMemo(() => {
    const q = memorySearch.trim().toLowerCase();
    return memories.filter((m) => {
      if (memoryCategoryFilter !== 'all' && m.category !== memoryCategoryFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [memories, memorySearch, memoryCategoryFilter]);

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemoryTitle.trim() || !newMemoryContent.trim()) return;
    setSavingMemory(true);
    setMemoryFormError(null);
    try {
      const res = await apiRequest<{ memory: BusinessMemoryItem }>('/api/memories', {
        method: 'POST',
        body: JSON.stringify({
          category: newMemoryCategory,
          title: newMemoryTitle.trim(),
          content: newMemoryContent.trim(),
          source: 'manual',
        }),
      });
      setMemories((prev) => [res.memory, ...prev.filter((m) => m.id !== res.memory.id)]);
      setNewMemoryTitle('');
      setNewMemoryContent('');
      notify('Business memory saved.', 'success');
    } catch (err: any) {
      setMemoryFormError(err?.message || 'Unable to save memory item.');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleSaveMemoryEdit = async (id: string) => {
    if (!editMemoryTitle.trim() || !editMemoryContent.trim()) return;
    setSavingMemory(true);
    setMemoryFormError(null);
    try {
      const res = await apiRequest<{ memory: BusinessMemoryItem }>(`/api/memories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          category: editMemoryCategory,
          title: editMemoryTitle.trim(),
          content: editMemoryContent.trim(),
        }),
      });
      setMemories((prev) => prev.map((m) => (m.id === id ? res.memory : m)));
      setEditingMemoryId(null);
      notify('Memory updated.', 'success');
    } catch (err: any) {
      setMemoryFormError(err?.message || 'Unable to update memory item.');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await apiRequest(`/api/memories/${id}`, { method: 'DELETE' });
      setMemories((prev) => prev.filter((m) => m.id !== id));
      setSelectedMemoryIds((prev) => prev.filter((x) => x !== id));
      notify('Memory deleted.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete memory item.', 'error');
    }
  };

  const handleBulkDeleteMemories = async () => {
    if (selectedMemoryIds.length === 0) return;
    try {
      await apiRequest('/api/memories/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedMemoryIds }),
      });
      const idSet = new Set(selectedMemoryIds);
      setMemories((prev) => prev.filter((m) => !idSet.has(m.id)));
      setSelectedMemoryIds([]);
      notify('Selected memories removed.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete selected memories.', 'error');
    }
  };

  const handleClearAllMemories = async () => {
    try {
      await apiRequest('/api/memories', { method: 'DELETE' });
      setMemories([]);
      setSelectedMemoryIds([]);
      setConfirmClearAllMemory(false);
      notify('All saved business memories cleared.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to clear business memories.', 'error');
    }
  };

  const subStatus = subscription?.status ?? user.subscriptionStatus ?? 'free';

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Settings & Subscription Billing
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage your workspace preferences, appearance, Business Memory, Flutterwave billing, and security.
          </p>
        </div>
      </div>

      <Tabs
        tabs={[
          { id: 'profile', label: 'Profile & Preferences' },
          { id: 'appearance', label: 'Appearance' },
          { id: 'memory', label: `Memory (${memories.length})` },
          { id: 'billing', label: 'Subscription & Billing' },
          { id: 'security', label: 'Security & Data' },
        ]}
        activeTab={settingsSection}
        onChange={(id) => setSettingsSection(id as any)}
      />

      {/* Appearance Section */}
      {settingsSection === 'appearance' && (
        <Card className="space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Workspace Appearance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Eminex starts in Clean Light mode by default. Switch between Light, Dark, or follow your device System theme.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            {(
              [
                {
                  id: 'light',
                  title: 'Light Mode',
                  desc: 'Clean white workspace with dark high-contrast text (Default).',
                  icon: Sun,
                },
                {
                  id: 'dark',
                  title: 'Dark Mode',
                  desc: 'Midnight Navy executive palette for low-light focus.',
                  icon: Moon,
                },
                {
                  id: 'system',
                  title: 'System Default',
                  desc: 'Automatically matches your operating system theme preference.',
                  icon: Monitor,
                },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = prefs.theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const next = { ...prefs, theme: opt.id };
                    setPrefs(next);
                    savePreferences(next);
                  }}
                  className={`text-left rounded-xl border p-4 transition-colors cursor-pointer space-y-2 ${
                    active
                      ? 'border-blue-500 bg-blue-600/5 ring-1 ring-blue-500/30'
                      : 'border-slate-200 dark:border-slate-800 hover:border-blue-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="rounded-lg bg-blue-600/10 p-2 text-blue-600 dark:text-blue-400">
                      <Icon className="h-4 w-4" />
                    </div>
                    {active && (
                      <span className="font-mono text-[10px] uppercase text-blue-600 dark:text-blue-400">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {opt.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {opt.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* Memory Section */}
      {settingsSection === 'memory' && (
        <div className="space-y-5">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-1 max-w-2xl">
                <div className="flex items-center gap-2">
                  <Brain className="h-4 w-4 text-blue-500" />
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Eminex Business Memory
                  </h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Eminex uses memory to understand your business over time so you don&apos;t have to repeat yourself.
                </p>
              </div>

              <label className="inline-flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={prefs.includeBusinessMemory}
                  onChange={(e) => {
                    const next = { ...prefs, includeBusinessMemory: e.target.checked };
                    setPrefs(next);
                    savePreferences(next);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>{prefs.includeBusinessMemory ? 'Memory ON' : 'Memory OFF'}</span>
              </label>
            </div>

            <form onSubmit={handleAddMemory} className="space-y-3">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Add a Business Fact, Goal, Challenge, or Preference
              </p>
              {memoryFormError && <ErrorBanner message={memoryFormError} />}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Select
                  label="Category"
                  value={newMemoryCategory}
                  onChange={(e) => setNewMemoryCategory(e.target.value as BusinessMemoryCategory)}
                  options={[
                    { value: 'business', label: 'Business Profile' },
                    { value: 'goals', label: 'Goals' },
                    { value: 'challenges', label: 'Challenges' },
                    { value: 'strategies', label: 'Strategies' },
                    { value: 'progress', label: 'Progress' },
                    { value: 'preferences', label: 'Preferences' },
                  ]}
                />
                <div className="sm:col-span-2">
                  <Input
                    label="Title"
                    required
                    value={newMemoryTitle}
                    onChange={(e) => setNewMemoryTitle(e.target.value)}
                    placeholder="e.g. Primary Market, Pricing Model, Weekly Priority"
                  />
                </div>
              </div>
              <TextArea
                label="Memory Detail (Never store passwords, API keys, or payment credentials)"
                rows={2}
                required
                value={newMemoryContent}
                onChange={(e) => setNewMemoryContent(e.target.value)}
                placeholder="Write concise business context you want Eminex to remember..."
              />
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={savingMemory}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Memory</span>
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={memorySearch}
                    onChange={(e) => setMemorySearch(e.target.value)}
                    placeholder="Search saved memories..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <select
                  aria-label="Filter memory category"
                  value={memoryCategoryFilter}
                  onChange={(e) => setMemoryCategoryFilter(e.target.value as any)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Categories</option>
                  <option value="business">Business</option>
                  <option value="goals">Goals</option>
                  <option value="challenges">Challenges</option>
                  <option value="strategies">Strategies</option>
                  <option value="progress">Progress</option>
                  <option value="preferences">Preferences</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedMemoryIds.length > 0 && (
                  <Button size="sm" variant="outline" onClick={handleBulkDeleteMemories}>
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear Selected ({selectedMemoryIds.length})</span>
                  </Button>
                )}
                {memories.length > 0 &&
                  (!confirmClearAllMemory ? (
                    <Button size="sm" variant="danger" onClick={() => setConfirmClearAllMemory(true)}>
                      Clear All Memory
                    </Button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="danger" onClick={handleClearAllMemories}>
                        Confirm Clear All
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmClearAllMemory(false)}>
                        Cancel
                      </Button>
                    </div>
                  ))}
              </div>
            </div>

            {loadingMemories ? (
              <LoadingSkeleton rows={3} />
            ) : filteredMemories.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                {memories.length === 0
                  ? 'No saved memories yet. Memories saved from onboarding, chat consent prompts, or manually above will appear here.'
                  : 'No memories match your current search or category filter.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredMemories.map((m) => {
                  const isEditing = editingMemoryId === m.id;
                  const checked = selectedMemoryIds.includes(m.id);
                  return (
                    <div
                      key={m.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#070B14] p-3.5 space-y-2"
                    >
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <Select
                              label="Category"
                              value={editMemoryCategory}
                              onChange={(e) => setEditMemoryCategory(e.target.value as BusinessMemoryCategory)}
                              options={[
                                { value: 'business', label: 'Business' },
                                { value: 'goals', label: 'Goals' },
                                { value: 'challenges', label: 'Challenges' },
                                { value: 'strategies', label: 'Strategies' },
                                { value: 'progress', label: 'Progress' },
                                { value: 'preferences', label: 'Preferences' },
                              ]}
                            />
                            <div className="sm:col-span-2">
                              <Input
                                label="Title"
                                value={editMemoryTitle}
                                onChange={(e) => setEditMemoryTitle(e.target.value)}
                              />
                            </div>
                          </div>
                          <TextArea
                            label="Detail"
                            rows={2}
                            value={editMemoryContent}
                            onChange={(e) => setEditMemoryContent(e.target.value)}
                          />
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setEditingMemoryId(null)}>
                              Cancel
                            </Button>
                            <Button size="sm" loading={savingMemory} onClick={() => handleSaveMemoryEdit(m.id)}>
                              Save
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              aria-label={`Select memory ${m.title}`}
                              checked={checked}
                              onChange={(e) =>
                                setSelectedMemoryIds((prev) =>
                                  e.target.checked ? [...prev, m.id] : prev.filter((x) => x !== m.id)
                                )
                              }
                              className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase text-slate-500">
                                <span className="text-blue-600 dark:text-blue-400">{m.category}</span>
                                <span>· {m.source}</span>
                                <span>· {new Date(m.updatedAt).toLocaleDateString()}</span>
                              </div>
                              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                                {m.title}
                              </p>
                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                {m.content}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMemoryId(m.id);
                                setEditMemoryCategory(m.category);
                                setEditMemoryTitle(m.title);
                                setEditMemoryContent(m.content);
                              }}
                              className="rounded p-1.5 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                              aria-label="Edit memory"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMemory(m.id)}
                              className="rounded p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              aria-label="Delete memory"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 1. Profile & AI Preferences */}
      {settingsSection === 'profile' && (
      <Card className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Profile & AI Preferences
          </h2>
          <Button variant="outline" size="sm" onClick={() => onNavigate('profile')}>
            Edit Business Profile
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input label="Full Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Account Email" value={user.email} disabled />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <Select
            label="AI Response Style"
            value={prefs.aiTone}
            onChange={(e) => setPrefs({ ...prefs, aiTone: e.target.value as any })}
            options={[
              { value: 'adaptive', label: 'Adaptive (Auto-Matches Your Question)' },
              { value: 'professional', label: 'Professional & Executive' },
              { value: 'friendly', label: 'Friendly & Approachable' },
              { value: 'expert', label: 'Expert & Advanced Analysis' },
              { value: 'beginner', label: 'Beginner-Friendly (Simple & Step-by-Step)' },
              { value: 'strategic', label: 'Strategic Partner (Balanced)' },
              { value: 'concise', label: 'Concise Executive Briefing' },
              { value: 'detailed', label: 'Detailed Analytical Depth' },
            ]}
          />

          <div className="flex items-end">
            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pb-2.5">
              <input
                type="checkbox"
                checked={prefs.includeBusinessMemory}
                onChange={(e) =>
                  setPrefs({ ...prefs, includeBusinessMemory: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>Inject Business Memory into AI prompts</span>
            </label>
          </div>
        </div>

        {/* Language, Country & Currency Preferences */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-blue-500" />
              <span>{t(prefs.language, 'prefs.title')}</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Personalize your workspace language, RTL layout (Arabic), business country, and default billing currency.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Select
              label={t(prefs.language, 'prefs.country')}
              value={prefs.country || 'NG'}
              onChange={(e) => {
                const nextCountry = e.target.value;
                const matched = SUPPORTED_COUNTRIES.find((c) => c.code === nextCountry);
                const nextCurrency = matched?.defaultCurrency || prefs.preferredCurrency || 'USD';
                setPrefs({
                  ...prefs,
                  country: nextCountry,
                  preferredCurrency: nextCurrency,
                });
                if (CHECKOUT_SUPPORTED_CURRENCIES.includes(nextCurrency)) {
                  setCheckoutCurrency(nextCurrency);
                }
              }}
              options={SUPPORTED_COUNTRIES.map((c) => ({
                value: c.code,
                label: `${c.flag} ${c.name}`,
              }))}
            />

            <Select
              label={t(prefs.language, 'prefs.currency')}
              value={prefs.preferredCurrency || 'USD'}
              onChange={(e) => {
                const nextCurr = e.target.value as SupportedCurrencyCode;
                setPrefs({ ...prefs, preferredCurrency: nextCurr });
                if (CHECKOUT_SUPPORTED_CURRENCIES.includes(nextCurr)) {
                  setCheckoutCurrency(nextCurr);
                }
              }}
              options={SUPPORTED_CURRENCIES.map((c) => ({
                value: c.code,
                label: `${c.flag} ${c.code} (${c.symbol}) — ${c.name}`,
              }))}
            />

            <Select
              label={t(prefs.language, 'prefs.language')}
              value={prefs.language || 'en'}
              onChange={(e) => {
                const nextLang = e.target.value as LanguageCode;
                if (!canAccessLanguage(user.subscriptionTier, nextLang, user.role)) {
                  const meta = SUPPORTED_LANGUAGES.find((l) => l.code === nextLang);
                  notify(
                    `${meta?.name || nextLang} requires Eminex ${meta?.minTier || 'STARTER'} or higher.`,
                    'info'
                  );
                  setSettingsSection('billing');
                  return;
                }
                setPrefs({ ...prefs, language: nextLang });
              }}
              options={SUPPORTED_LANGUAGES.map((l) => {
                const allowed = canAccessLanguage(user.subscriptionTier, l.code, user.role);
                return {
                  value: l.code,
                  label: allowed
                    ? `${l.nativeName} (${l.name})`
                    : `${l.nativeName} (${l.name}) — Requires ${l.minTier}`,
                };
              })}
            />
          </div>

          {prefs.language === 'custom' && (
            <Input
              label={t(prefs.language, 'prefs.customLanguage')}
              value={prefs.customLanguage || ''}
              onChange={(e) => setPrefs({ ...prefs, customLanguage: e.target.value })}
              placeholder="e.g. Zulu, Portuguese, Luganda, Twi..."
            />
          )}

          {/* Language Tier Matrix */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-[11px]">
            {SUPPORTED_LANGUAGES.map((l) => {
              const unlocked = canAccessLanguage(user.subscriptionTier, l.code, user.role);
              const selected = (prefs.language || 'en') === l.code;
              return (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => {
                    if (!unlocked) {
                      setSettingsSection('billing');
                      notify(`Upgrade to ${l.minTier} to unlock ${l.name}.`, 'info');
                      return;
                    }
                    setPrefs({ ...prefs, language: l.code });
                  }}
                  title={l.aiCapabilityNote}
                  className={`text-left rounded-lg border px-2.5 py-2 transition-colors cursor-pointer ${
                    selected
                      ? 'border-blue-500 bg-blue-600/10 text-blue-700 dark:text-blue-200'
                      : unlocked
                      ? 'border-slate-200 dark:border-slate-800 hover:border-blue-500/50 text-slate-700 dark:text-slate-300'
                      : 'border-slate-200/70 dark:border-slate-800/60 opacity-75 hover:opacity-100 text-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-semibold">
                    <span className="truncate">{l.nativeName}</span>
                    {!unlocked && <Lock className="h-3 w-3 shrink-0 text-amber-500" />}
                  </div>
                  <p className="text-[10px] text-slate-500 truncate">
                    {l.name} · {l.minTier}+
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Notifications preferences */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
          <p className="text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
            Notification Preferences
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            {(
              [
                ['goalReminders', 'Goal milestone reminders'],
                ['actionDeadlines', 'Action plan deadline alerts'],
                ['reviewReminders', 'Periodic AI business review prompts'],
                ['subscriptionEvents', 'Billing & quota notifications'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.notifications[key]}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      notifications: { ...prefs.notifications, [key]: e.target.checked },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <PWAInstallButton compact />
          <Button loading={savingSettings} onClick={() => savePreferences()}>
            Save Preferences
          </Button>
        </div>
      </Card>
      )}

      {/* 2. Subscription, Billing & Flutterwave Checkout */}
      {settingsSection === 'billing' && (
      <div ref={billingSectionRef}>
      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Subscription & Flutterwave Billing
              </h2>
              <StatusBadge status={subStatus} />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Active Plan: <span className="font-semibold text-blue-500">{entitlements.name}</span> ·{' '}
              <span className="font-mono tabular-nums">
                {dailyAiUsed} / {entitlements.dailyAiRequests}
              </span>{' '}
              AI requests used today
            </p>
            {subscription && user.subscriptionTier !== 'FREE' && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1">
                <span>Cycle: {subscription.billingCycle}</span>
                {subscription.startDate && (
                  <span>Started: {new Date(subscription.startDate).toLocaleDateString()}</span>
                )}
                {subscription.renewalDate && (
                  <span>
                    {subscription.status === 'cancelled' ? 'Access until:' : 'Renews:'}{' '}
                    {new Date(subscription.renewalDate).toLocaleDateString()}
                  </span>
                )}
                {subscription.cancellationDate && (
                  <span>Cancelled: {new Date(subscription.cancellationDate).toLocaleDateString()}</span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Checkout Currency"
              value={checkoutCurrency}
              onChange={(e) => setCheckoutCurrency(e.target.value as SupportedCurrencyCode)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            >
              {CHECKOUT_SUPPORTED_CURRENCIES.map((code) => {
                const meta = SUPPORTED_CURRENCIES.find((c) => c.code === code);
                return (
                  <option key={code} value={code}>
                    Checkout: {meta?.flag} {code}
                  </option>
                );
              })}
            </select>

            <div className="flex flex-col items-end gap-1">
              <Tabs
                tabs={[
                  { id: 'monthly', label: 'Monthly' },
                  {
                    id: 'annual',
                    label:
                      ANNUAL_DISCOUNT_PERCENT > 0
                        ? `Annual (Save ${ANNUAL_DISCOUNT_PERCENT}%)`
                        : 'Annual (12× Monthly)',
                  },
                ]}
                activeTab={billingCycle}
                onChange={(id) => setBillingCycle(id as 'monthly' | 'annual')}
              />
              {user.subscriptionTier !== 'FREE' && billingCycle !== user.billingCycle && (
                <span className="text-[11px] text-amber-600 dark:text-amber-300">
                  Checkout below starts a verified {billingCycle} cycle.
                </span>
              )}
            </div>
          </div>
        </div>

        {subStatus === 'past_due' && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-700 dark:text-red-200">
            Your last renewal charge failed.
            {subscription?.gracePeriodEndsAt
              ? ` Please complete a renewal payment before ${new Date(
                  subscription.gracePeriodEndsAt
                ).toLocaleDateString()} to avoid automatic downgrade.`
              : ' Please renew your subscription to maintain access.'}
          </div>
        )}

        {checkoutNotice && (
          <div
            className={`rounded-lg border p-3.5 text-xs flex items-start gap-2.5 ${
              checkoutNotice.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                : checkoutNotice.type === 'error'
                ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-200'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{checkoutNotice.text}</span>
          </div>
        )}

        {/* Plans Grid synced live with Flutterwave / environment variable configuration */}
        {(() => {
          const paidLivePlans = livePlans.filter((p) => p.tier !== 'FREE');
          const gridCols =
            paidLivePlans.length >= 4
              ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
              : 'grid-cols-1 md:grid-cols-3';
          return (
        <div className={`grid ${gridCols} gap-4`}>
          {paidLivePlans.map((plan) => {
            const tierKey = plan.tier;
            const isCurrent = user.subscriptionTier === tierKey;
            const isEnterprise = tierKey === 'ENTERPRISE';
            const savingsPct = getAnnualSavingsPercent(plan);
            const annualEquiv = getAnnualEquivalentUsd(plan);
            const annualDollarsSaved =
              plan.annualPriceUsd !== null ? annualEquiv - plan.annualPriceUsd : 0;
            const nativeAmt =
              billingCycle === 'annual' ? plan.nativeAnnualAmount : plan.nativeMonthlyAmount;
            const nativeCurr =
              billingCycle === 'annual' ? plan.nativeAnnualCurrency : plan.nativeMonthlyCurrency;

            return (
              <div
                key={tierKey}
                className={`rounded-lg border p-4 flex flex-col justify-between ${
                  plan.recommended
                    ? 'border-blue-500 bg-blue-600/5'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {plan.name}
                    </p>
                    {plan.recommended && (
                      <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-mono text-white">
                        RECOMMENDED
                      </span>
                    )}
                  </div>

                  {billingCycle === 'annual' ? (
                    <div className="mt-2">
                      <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                        ${plan.annualPriceUsd?.toLocaleString()}
                        <span className="text-xs font-normal text-slate-500">/yr</span>
                      </p>
                      {savingsPct > 0 ? (
                        <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono">
                          Was ${annualEquiv.toLocaleString()}/yr · Save ${annualDollarsSaved}/yr ({savingsPct}% off)
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 font-mono">
                          ${plan.monthlyPriceUsd?.toLocaleString()}/mo × 12 months
                        </p>
                      )}
                      {nativeCurr && nativeCurr !== 'USD' && typeof nativeAmt === 'number' && (
                        <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                          Plan price: {formatCurrencyValue(nativeAmt, nativeCurr)} {nativeCurr}/yr
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2">
                      <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                        ${plan.monthlyPriceUsd?.toLocaleString()}
                        <span className="text-xs font-normal text-slate-500">/mo</span>
                      </p>
                      {nativeCurr && nativeCurr !== 'USD' && typeof nativeAmt === 'number' && (
                        <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                          Plan price: {formatCurrencyValue(nativeAmt, nativeCurr)} {nativeCurr}/mo
                        </p>
                      )}
                    </div>
                  )}

                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {plan.dailyAiRequests.toLocaleString()} AI req/day · {plan.languageLevelLabel}
                  </p>
                  <ul className="mt-3 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {plan.highlights.slice(0, 3).map((h, i) => (
                      <li key={i} className="truncate" title={h}>
                        • {h}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 space-y-1.5">
                  <Button
                    size="sm"
                    className="w-full"
                    variant={isCurrent && user.billingCycle === billingCycle ? 'outline' : 'primary'}
                    disabled={isCurrent && user.billingCycle === billingCycle && subStatus === 'active'}
                    loading={checkingOutTier === tierKey}
                    onClick={() => openCheckoutPreview(tierKey)}
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    <span className="whitespace-nowrap">
                      {isCurrent && user.billingCycle === billingCycle && subStatus === 'active'
                        ? 'Current Plan'
                        : isCurrent
                        ? `Switch (${billingCycle})`
                        : 'Review & Pay'}
                    </span>
                  </Button>
                  {isEnterprise && (
                    <button
                      type="button"
                      onClick={() => setEnterpriseOpen(true)}
                      className="w-full text-center text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Need custom volume quote? Contact Sales
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
          );
        })()}

        {/* Subscription Lifecycle Controls (Cancel / Downgrade) */}
        {user.subscriptionTier !== 'FREE' && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Need to adjust your subscription? Your Business Profile, Strategies, and Goals remain preserved.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {confirmAction === null ? (
                <>
                  {subStatus !== 'cancelled' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmAction('cancel')}
                    >
                      Cancel Auto-Renewal
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmAction('downgrade')}
                  >
                    Downgrade to Free
                  </Button>
                </>
              ) : confirmAction === 'cancel' ? (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    loading={billingActionLoading}
                    onClick={handleCancelRenewal}
                  >
                    Confirm Cancel Auto-Renewal
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmAction(null)}>
                    Keep Active
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    loading={billingActionLoading}
                    onClick={handleDowngradeToFree}
                  >
                    Confirm Downgrade to Free
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmAction(null)}>
                    Keep Plan
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Payment & Invoice History */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Payment & Invoice History
            </h3>
            <Button
              size="sm"
              variant="ghost"
              loading={loadingBilling}
              onClick={() => loadBillingHistory()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </Button>
          </div>

          {payments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No payment transactions recorded on this account yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] text-slate-500">
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Invoice #</th>
                    <th className="px-3 py-2">Plan</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2 font-mono text-slate-500">
                        {new Date(p.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-900 dark:text-white">
                        {p.invoiceNumber}
                      </td>
                      <td className="px-3 py-2">
                        {p.tier} ({p.billingCycle})
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums">
                        {formatCurrencyValue(
                          p.totalPayable ?? p.amountCharged ?? p.amountUsd,
                          p.transactionCurrency || p.currency
                        )}{' '}
                        {p.transactionCurrency || p.currency}
                        {(p.transactionCurrency || p.currency) !== 'USD' && (
                          <span className="block text-[10px] text-slate-400">
                            (${p.canonicalUsdPrice ?? p.amountUsd} USD)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-3 py-2 text-right space-x-2">
                        {p.status === 'pending' && (
                          <button
                            type="button"
                            disabled={verifyingTxRef === p.txRef}
                            onClick={() => verifyPaymentTx(p.txRef, p.flwTransactionId)}
                            className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            {verifyingTxRef === p.txRef ? 'Checking...' : 'Verify'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReceiptPayment(p)}
                          className="text-slate-600 dark:text-slate-300 hover:text-blue-500 cursor-pointer"
                        >
                          Receipt
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
      </div>
      )}

      {/* 3. Password & Security */}
      {settingsSection === 'security' && (
      <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-slate-900 dark:text-white">
              <KeyRound className="h-4 w-4 text-blue-500 shrink-0" />
              <span>Saved Account &amp; Details Vault</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              All your saved Eminex AI account details in one place so you never need to open duplicate accounts.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>90-day session active</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#070B14] p-3.5 text-xs">
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Full Name</p>
            <p className="font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Account Email</p>
            <p className="font-semibold text-slate-900 dark:text-white truncate">{user.email}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Plan &amp; Role</p>
            <p className="font-semibold text-slate-900 dark:text-white truncate">
              {user.subscriptionTier} · {user.role === 'super_admin' ? 'Super Admin' : user.role === 'admin' ? 'Admin' : 'Member'}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Country &amp; Language</p>
            <p className="font-semibold text-slate-900 dark:text-white truncate">
              {user.preferences?.country || 'Global'} · {(user.preferences?.language || 'en').toUpperCase()}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Member Since</p>
            <p className="font-semibold text-slate-900 dark:text-white truncate">
              {formatSavedAccountDate(user.createdAt)}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Verified Phone</p>
            <p className="font-semibold text-slate-900 dark:text-white truncate">
              {user.verifiedPhone || 'Not added'}
            </p>
          </div>
        </div>
      </Card>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Password &amp; Security
            </h2>
            {user.hasPassword === false && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No password is set on this account yet. Set one below to enable email/password login.
              </p>
            )}
          </div>
          <Button size="sm" variant="outline" onClick={() => onNavigate('feedback')}>
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Give Product Feedback</span>
          </Button>
        </div>

        <form onSubmit={handlePasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          {user.hasPassword !== false && (
            <Input
              label="Current Password"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          )}
          <Input
            label={user.hasPassword === false ? 'Set Account Password (8+ chars)' : 'New Password (8+ chars)'}
            type="password"
            minLength={8}
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <Button type="submit" loading={savingPw}>
            {user.hasPassword === false ? 'Set Password' : 'Update Password'}
          </Button>
        </form>

        {/* Verified Phone Identity Status */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Phone className="h-3.5 w-3.5 text-blue-500" />
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Verified Phone Identity Status
              </h3>
            </div>
            {user.verifiedPhone ? (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-mono text-emerald-600 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                <span>Verified: {user.verifiedPhone}</span>
              </span>
            ) : (
              <span className="text-[11px] font-mono text-slate-500">Not Verified</span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verify a business phone number to confirm account identity across multi-channel social connections (optional).
          </p>

          <form onSubmit={handleRequestPhoneVerification} className="flex flex-wrap gap-2 items-end">
            <Input
              label="Business Phone (e.g. +2348012345678)"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="+2348012345678"
            />
            <Button type="submit" size="sm" variant="outline" loading={requestingPhoneCode}>
              {user.verifiedPhone ? 'Update & Send Code' : 'Send Verification Code'}
            </Button>
          </form>

          {phonePreviewCode && (
            <form
              onSubmit={handleConfirmPhoneVerification}
              className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 space-y-2.5"
            >
              <p className="text-xs text-blue-700 dark:text-blue-200">
                Verification code issued: <strong className="font-mono select-all">{phonePreviewCode}</strong> (expires in 15 minutes).
              </p>
              <div className="flex flex-wrap gap-2 items-end">
                <Input
                  label="Enter 6-digit code"
                  value={phoneCode}
                  onChange={(e) => setPhoneCode(e.target.value)}
                  placeholder="6-digit code"
                  required
                />
                <Button type="submit" size="sm" loading={confirmingPhoneCode}>
                  Confirm Phone
                </Button>
              </div>
            </form>
          )}
        </div>

        {adminClaimStatus && !adminClaimStatus.isAdmin && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <Shield className="h-3.5 w-3.5 text-blue-500" />
              <span>
                {adminClaimStatus.claimed || adminClaimStatus.envPasscodeConfigured
                  ? 'Verify Administrator Access'
                  : 'Claim Initial Super Admin Access'}
              </span>
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {adminClaimStatus.envPasscodeConfigured
                ? 'Enter your deployment admin passcode to unlock administrative tools.'
                : !adminClaimStatus.claimed
                ? 'No administrator has been claimed on this deployment yet. Choose an 8+ character admin passcode to claim Super Admin ownership.'
                : 'Enter the deployment admin passcode to elevate this session.'}
            </p>
            <form onSubmit={handleAdminClaim} className="mt-3 flex flex-wrap gap-2">
              <input
                type="password"
                minLength={8}
                required
                value={adminPasscode}
                onChange={(e) => setAdminPasscode(e.target.value)}
                placeholder="Enter 8+ char admin passcode"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs"
              />
              <Button type="submit" size="sm" variant="outline" loading={claimingAdmin}>
                {adminClaimStatus.claimed || adminClaimStatus.envPasscodeConfigured
                  ? 'Verify Admin'
                  : 'Claim Super Admin'}
              </Button>
            </form>
          </div>
        )}
      </Card>

      {/* 4. Privacy & Data Management */}
      <Card className="space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Privacy & Data Management
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-600 dark:text-slate-400 max-w-lg">
            Export a complete copy of your Business Profile, Health assessments, Strategies, Action Plans, Goals, and Conversations, or permanently delete your account.
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={exportAllData}>
              <Download className="h-3.5 w-3.5" />
              <span>Export All Data</span>
            </Button>
            {!confirmDelete ? (
              <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete Account</span>
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="danger" size="sm" loading={deletingAccount} onClick={deleteAccount}>
                  Confirm Permanent Delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </div>
      </Card>
      </div>
      )}

      {/* Enterprise Sales Modal */}
      <Modal
        open={enterpriseOpen}
        onClose={() => setEnterpriseOpen(false)}
        title="Eminex AI Enterprise Inquiry"
        subtitle="Custom deployment starting at $500/month ($6,000/yr) for multi-unit organizations."
      >
        <form onSubmit={handleEnterpriseInquiry} className="space-y-4">
          <TextArea
            label="Organization Requirements & Expected Seats"
            rows={4}
            required
            value={enterpriseMessage}
            onChange={(e) => setEnterpriseMessage(e.target.value)}
            placeholder="Describe your team size, daily AI advisory volume, governance needs, and timeline..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEnterpriseOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={sendingEnterprise}>
              Submit Enterprise Inquiry
            </Button>
          </div>
        </form>
      </Modal>

      {/* Transparent Flutterwave Checkout Breakdown Modal */}
      <Modal
        open={Boolean(feeQuoteTier)}
        onClose={() => {
          setFeeQuoteTier(null);
          setCheckoutModalError(null);
        }}
        title={feeQuote ? `Checkout Breakdown — ${feeQuote.planName}` : 'Checkout Breakdown'}
        subtitle="Transparent itemization showing Eminex subscription price, Flutterwave processing fee, and taxes."
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Checkout Currency"
              value={checkoutCurrency}
              onChange={(e) => {
                const nextCurr = e.target.value as SupportedCurrencyCode;
                setCheckoutCurrency(nextCurr);
                if (feeQuoteTier) openCheckoutPreview(feeQuoteTier, nextCurr, billingCycle);
              }}
              options={CHECKOUT_SUPPORTED_CURRENCIES.map((code) => {
                const meta = SUPPORTED_CURRENCIES.find((c) => c.code === code);
                return { value: code, label: `${meta?.flag} ${code} — ${meta?.name}` };
              })}
            />
            <Select
              label="Billing Interval"
              value={billingCycle}
              onChange={(e) => {
                const nextCycle = e.target.value as 'monthly' | 'annual';
                setBillingCycle(nextCycle);
                if (feeQuoteTier) openCheckoutPreview(feeQuoteTier, checkoutCurrency, nextCycle);
              }}
              options={[
                { value: 'monthly', label: 'Monthly' },
                {
                  value: 'annual',
                  label:
                    ANNUAL_DISCOUNT_PERCENT > 0
                      ? `Annual (${ANNUAL_DISCOUNT_PERCENT}% off)`
                      : 'Annual (12× Monthly)',
                },
              ]}
            />
          </div>

          {loadingFeeQuote ? (
            <LoadingSkeleton rows={3} />
          ) : feeQuoteError ? (
            <ErrorBanner
              message={feeQuoteError}
              onRetry={() => feeQuoteTier && openCheckoutPreview(feeQuoteTier)}
            />
          ) : (
            feeQuote && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">
                    Eminex AI Subscription ({feeQuote.planName} · {feeQuote.billingCycle})
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrencyValue(feeQuote.convertedBaseAmount, feeQuote.currency)}{' '}
                    {feeQuote.currency}
                    {feeQuote.currency !== 'USD' && ` ($${feeQuote.canonicalUsdPrice} USD)`}
                  </span>
                </div>

                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">
                    + Payment Processing Fee (Flutterwave)
                  </span>
                  <span className="font-mono text-slate-700 dark:text-slate-200 tabular-nums">
                    {feeQuote.feePreviewAvailable
                      ? `${formatCurrencyValue(feeQuote.processingFee, feeQuote.currency)} ${feeQuote.currency}`
                      : 'Calculated at checkout'}
                  </span>
                </div>

                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">
                    + {feeQuote.taxLabel || 'Applicable Tax'}
                    {typeof feeQuote.taxRatePercent === 'number' && feeQuote.taxRatePercent > 0
                      ? ` (${feeQuote.taxRatePercent}%)`
                      : ''}
                  </span>
                  <span className="font-mono text-slate-700 dark:text-slate-200 tabular-nums">
                    {formatCurrencyValue(feeQuote.applicableTax, feeQuote.currency)} {feeQuote.currency}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-between gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <span>= Total Amount Payable</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyValue(feeQuote.totalPayable, feeQuote.currency)} {feeQuote.currency}
                  </span>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                  {feeQuote.feeNote}
                  {feeQuote.rateLastUpdated && ` · FX updated ${new Date(feeQuote.rateLastUpdated).toUTCString()}`}
                </p>
              </div>
            )
          )}

          {checkoutModalError && (
            <ErrorBanner message={checkoutModalError} />
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFeeQuoteTier(null);
                setCheckoutModalError(null);
              }}
            >
              Cancel
            </Button>
            {feeQuoteTier && (
              <Button
                disabled={loadingFeeQuote || Boolean(feeQuoteError)}
                loading={checkingOutTier === feeQuoteTier}
                onClick={() => startCheckout(feeQuoteTier, checkoutCurrency)}
              >
                <CreditCard className="h-3.5 w-3.5" />
                <span>Proceed to Flutterwave Checkout</span>
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Printable / Copyable Receipt Modal */}
      <Modal
        open={Boolean(receiptPayment)}
        onClose={() => setReceiptPayment(null)}
        title={`Invoice ${receiptPayment?.invoiceNumber || ''}`}
        subtitle="Eminex AI Official Payment Record"
      >
        {receiptPayment && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Customer</span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {user.name} ({user.email})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Plan & Cycle</span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {receiptPayment.tier} · {receiptPayment.billingCycle}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Canonical Base (USD)</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {formatMoney(receiptPayment.canonicalUsdPrice ?? receiptPayment.amountUsd)} USD
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Flutterwave Processing Fee</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {formatCurrencyValue(
                    receiptPayment.processingFee ?? 0,
                    receiptPayment.transactionCurrency || receiptPayment.currency
                  )}{' '}
                  {receiptPayment.transactionCurrency || receiptPayment.currency}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">
                  {receiptPayment.taxLabel || 'Transaction Tax'}
                  {typeof receiptPayment.taxRatePercent === 'number' && receiptPayment.taxRatePercent > 0
                    ? ` (${receiptPayment.taxRatePercent}%)`
                    : ''}
                </span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {formatCurrencyValue(
                    receiptPayment.applicableTax ?? 0,
                    receiptPayment.transactionCurrency || receiptPayment.currency
                  )}{' '}
                  {receiptPayment.transactionCurrency || receiptPayment.currency}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Charged</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {formatCurrencyValue(
                    receiptPayment.totalPayable ?? receiptPayment.amountCharged ?? receiptPayment.amountUsd,
                    receiptPayment.transactionCurrency || receiptPayment.currency
                  )}{' '}
                  {receiptPayment.transactionCurrency || receiptPayment.currency}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Provider & Status</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono uppercase text-[10px] text-slate-500">
                    {receiptPayment.paymentProvider || 'flutterwave'}
                  </span>
                  <StatusBadge status={receiptPayment.status} />
                </div>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Reference (tx_ref)</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">{receiptPayment.txRef}</span>
              </div>
              {receiptPayment.flwTransactionId && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Flutterwave ID</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {receiptPayment.flwTransactionId}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">Created</span>
                <span className="font-mono">{new Date(receiptPayment.createdAt).toLocaleString()}</span>
              </div>
              {receiptPayment.verifiedAt && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Verified</span>
                  <span className="font-mono">{new Date(receiptPayment.verifiedAt).toLocaleString()}</span>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const curr = receiptPayment.transactionCurrency || receiptPayment.currency;
                  const text = `Eminex AI Receipt ${receiptPayment.invoiceNumber}\nCustomer: ${user.email}\nPlan: ${receiptPayment.tier} (${receiptPayment.billingCycle})\nProcessing Fee: ${receiptPayment.processingFee ?? 0} ${curr}\nTax (${receiptPayment.taxLabel || 'Transaction Tax'}): ${receiptPayment.applicableTax ?? 0} ${curr}\nTotal Charged: ${receiptPayment.totalPayable ?? receiptPayment.amountUsd} ${curr}\nStatus: ${receiptPayment.status}\nRef: ${receiptPayment.txRef}`;
                  navigator.clipboard?.writeText(text);
                  notify('Receipt details copied.', 'info');
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                <span>Print</span>
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

const DE_GLOBAL_DIVISIONS = [
  'DE Global Group',
  'DE Global Homes & Property Ltd',
  'DE Global Healthcare',
  'DE Global Forex Academy / Financial Markets',
  'DE Global Painting & Interiors',
  'DE Global Group Executive',
];

const KB_CATEGORIES: { value: KnowledgeCategory; label: string }[] = [
  { value: 'company_overview', label: 'Company Overview' },
  { value: 'divisions', label: 'Divisions' },
  { value: 'services', label: 'Services & Offerings' },
  { value: 'contact', label: 'Official Contact Info' },
  { value: 'mission', label: 'Mission' },
  { value: 'vision', label: 'Vision' },
  { value: 'brand', label: 'Brand & Motto' },
  { value: 'history', label: 'History' },
  { value: 'goals', label: 'Goals' },
  { value: 'strategy', label: 'Internal Strategy' },
  { value: 'projects', label: 'Projects' },
  { value: 'faqs', label: 'FAQs' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'operations', label: 'Operations' },
  { value: 'documents', label: 'Reference Documents' },
  { value: 'market_intelligence', label: 'Market Intelligence' },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read attachment file.'));
    reader.readAsDataURL(file);
  });
}

// --- Admin Dashboard (Real Aggregated Metrics + Paginated Customer Directory + DE Global KB + Feedback Console) ---
export const AdminDashboardView: React.FC<{ currentUser: PublicUser }> = ({ currentUser }) => {
  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<
    'overview' | 'site' | 'uploads' | 'customers' | 'features' | 'knowledge' | 'revenue' | 'feedback' | 'support'
  >('overview');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');

  // Metrics + Overview data
  const [metrics, setMetrics] = useState<AdminCustomerMetrics | null>(null);
  const [supportTickets, setSupportTickets] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [recentPayments, setRecentPayments] = useState<PaymentRecord[]>([]);
  const [systemHealth, setSystemHealth] = useState<{
    geminiConfigured: boolean;
    billingControlConfigured?: boolean;
    billingControlEnvVar?: string | null;
    remoteBillingControlConfigured?: boolean;
    flutterwaveConfigured: boolean;
    flutterwaveKeyFormat?: 'missing' | 'public_key' | 'non_v3_format' | 'v3_secret_format';
    flutterwaveVerified?: boolean;
    flutterwaveStatusText?: string;
    webhookHashConfigured: boolean;
    sessionSecretEnvConfigured: boolean;
    adminPasscodeConfigured: boolean;
    emailDeliveryConfigured: boolean;
    activeUsersCount: number;
    totalAuditEvents: number;
  } | null>(null);
  const [verifyingFlw, setVerifyingFlw] = useState(false);
  const [downloadingZipKind, setDownloadingZipKind] = useState<'netlify-drop' | 'project' | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const handleDownloadDeployZip = async (kind: 'netlify-drop' | 'project') => {
    setDownloadingZipKind(kind);
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/admin/deploy/zip?type=${encodeURIComponent(kind)}`, {
        headers,
        credentials: 'include',
      });
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload?.error || 'Unable to download deployment ZIP.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        kind === 'netlify-drop' ? 'eminex-ai-netlify-drop.zip' : 'eminex-ai-project.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify(
        kind === 'netlify-drop'
          ? 'Downloaded eminex-ai-netlify-drop.zip for Netlify Drop.'
          : 'Downloaded eminex-ai-project.zip (clean full source).',
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to download ZIP package.', 'error');
    } finally {
      setDownloadingZipKind(null);
    }
  };

  const handleVerifyFlutterwaveKey = async () => {
    setVerifyingFlw(true);
    try {
      const check = await apiRequest<{ verified: boolean; message: string }>(
        '/api/admin/billing/verify-flutterwave',
        { method: 'POST' }
      );
      setSystemHealth((prev) =>
        prev
          ? {
              ...prev,
              flutterwaveVerified: check.verified,
              flutterwaveStatusText: check.message,
            }
          : prev
      );
      notify(check.message, check.verified ? 'success' : 'error');
    } catch (err: any) {
      notify(err?.message || 'Unable to verify Flutterwave key.', 'error');
    } finally {
      setVerifyingFlw(false);
    }
  };

  // Paginated Customers directory state
  const [customers, setCustomers] = useState<AdminCustomerSummary[]>([]);
  const [customersTotal, setCustomersTotal] = useState(0);
  const [customersPage, setCustomersPage] = useState(1);
  const [customersTotalPages, setCustomersTotalPages] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('all');
  const [accountStatusFilter, setAccountStatusFilter] = useState('all');
  const [sortField, setSortField] = useState('createdAt');
  const [loadingCustomers, setLoadingCustomers] = useState(false);

  // Customer inspection modal & recovery helper
  const [inspectDetail, setInspectDetail] = useState<AdminCustomerDetail | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [issuingRecovery, setIssuingRecovery] = useState(false);
  const [togglingDeGlobal, setTogglingDeGlobal] = useState(false);
  const [issuedRecovery, setIssuedRecovery] = useState<{
    recoveryCode: string;
    expiresAt: string;
    email: string;
  } | null>(null);

  // DE Global Knowledge Base state
  const [kbItems, setKbItems] = useState<KnowledgeItem[]>([]);
  const [loadingKb, setLoadingKb] = useState(false);
  const [kbDivisionFilter, setKbDivisionFilter] = useState('all');
  const [kbVisibilityFilter, setKbVisibilityFilter] = useState<'all' | KnowledgeVisibility>('all');
  const [kbTitle, setKbTitle] = useState('');
  const [kbDivision, setKbDivision] = useState(DE_GLOBAL_DIVISIONS[0]);
  const [kbCategory, setKbCategory] = useState<KnowledgeCategory>('services');
  const [kbVisibility, setKbVisibility] = useState<KnowledgeVisibility>('private');
  const [kbTags, setKbTags] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [kbAttachment, setKbAttachment] = useState<{
    name: string;
    mimeType: string;
    base64: string;
  } | null>(null);
  const [savingKb, setSavingKb] = useState(false);
  const [editingKb, setEditingKb] = useState<KnowledgeItem | null>(null);
  const [savingKbEdit, setSavingKbEdit] = useState(false);

  // Admin Feedback Console state
  const [fbSummary, setFbSummary] = useState<AdminFeedbackSummary | null>(null);
  const [fbItems, setFbItems] = useState<FeedbackItem[]>([]);
  const [fbResponseRatings, setFbResponseRatings] = useState<ResponseFeedback[]>([]);
  const [loadingFb, setLoadingFb] = useState(false);
  const [fbStatusFilter, setFbStatusFilter] = useState('all');
  const [fbPriorityFilter, setFbPriorityFilter] = useState('all');
  const [fbCategoryFilter, setFbCategoryFilter] = useState('all');
  const [fbFeatureFilter, setFbFeatureFilter] = useState('all');
  const [fbFromDate, setFbFromDate] = useState('');
  const [fbToDate, setFbToDate] = useState('');
  const [fbSearch, setFbSearch] = useState('');
  const [fbNotesDraft, setFbNotesDraft] = useState<Record<string, string>>({});
  const [savingFbId, setSavingFbId] = useState<string | null>(null);
  const [fbAttachmentPreview, setFbAttachmentPreview] = useState<FeedbackItem | null>(null);

  // Admin & Super Admin Feature Controller state
  const [managedFeatures, setManagedFeatures] = useState<ManagedFeatureRecord[]>([]);
  const [loadingFeatures, setLoadingFeatures] = useState(false);
  const [savingFeature, setSavingFeature] = useState(false);
  const [featureBusyId, setFeatureBusyId] = useState<string | null>(null);
  const [newFeatName, setNewFeatName] = useState('');
  const [newFeatId, setNewFeatId] = useState('');
  const [newFeatCategory, setNewFeatCategory] = useState('Custom');
  const [newFeatSection, setNewFeatSection] = useState('counselor');
  const [newFeatStatus, setNewFeatStatus] = useState<FeatureAvailabilityState>('available');
  const [newFeatTier, setNewFeatTier] = useState('');
  const [newFeatDesc, setNewFeatDesc] = useState('');
  const [newFeatReason, setNewFeatReason] = useState('');
  const [editingFeature, setEditingFeature] = useState<ManagedFeatureRecord | null>(null);
  const [savingFeatureEdit, setSavingFeatureEdit] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setCustomersPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadOverview = useCallback(
    (signal?: AbortSignal) => {
      setLoadingOverview(true);
      setError(null);
      apiRequest<{
        metrics: AdminCustomerMetrics;
        supportTickets: any[];
        auditLogs: any[];
        recentPayments: PaymentRecord[];
        systemHealth?: typeof systemHealth;
      }>(`/api/admin/overview?range=${range}`, { signal })
        .then((res) => {
          setMetrics(res.metrics);
          setSupportTickets(res.supportTickets || []);
          setAuditLogs(res.auditLogs || []);
          setRecentPayments(res.recentPayments || []);
          setSystemHealth(res.systemHealth || null);
        })
        .catch((err: any) => {
          if (!err?.isAbort) {
            setError(err?.message || 'Unable to load admin metrics.');
          }
        })
        .finally(() => setLoadingOverview(false));
    },
    [range]
  );

  const loadCustomers = useCallback(
    (signal?: AbortSignal) => {
      setLoadingCustomers(true);
      const params = new URLSearchParams({
        page: String(customersPage),
        limit: '15',
        sort: sortField,
        order: 'desc',
      });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (tierFilter !== 'ALL') params.set('tier', tierFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (accountStatusFilter !== 'all') params.set('accountStatus', accountStatusFilter);

      apiRequest<{
        customers: AdminCustomerSummary[];
        total: number;
        page: number;
        totalPages: number;
      }>(`/api/admin/customers?${params.toString()}`, { signal })
        .then((res) => {
          setCustomers(res.customers);
          setCustomersTotal(res.total);
          setCustomersTotalPages(res.totalPages);
        })
        .catch((err: any) => {
          if (!err?.isAbort) {
            notify(err?.message || 'Unable to load customer directory.', 'error');
          }
        })
        .finally(() => setLoadingCustomers(false));
    },
    [accountStatusFilter, customersPage, debouncedSearch, notify, sortField, statusFilter, tierFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadOverview(controller.signal);
    return () => controller.abort();
  }, [loadOverview]);

  useEffect(() => {
    const controller = new AbortController();
    loadCustomers(controller.signal);
    return () => controller.abort();
  }, [loadCustomers]);

  const inspectCustomer = async (userId: string) => {
    setInspectOpen(true);
    setLoadingInspect(true);
    setInspectDetail(null);
    setIssuedRecovery(null);
    try {
      const detail = await apiRequest<AdminCustomerDetail>(`/api/admin/customers/${userId}`);
      setInspectDetail(detail);
    } catch (err: any) {
      notify(err?.message || 'Unable to load customer details.', 'error');
      setInspectOpen(false);
    } finally {
      setLoadingInspect(false);
    }
  };

  const issueCustomerRecoveryCode = async (userId: string) => {
    setIssuingRecovery(true);
    setIssuedRecovery(null);
    try {
      const res = await apiRequest<{
        recoveryCode: string;
        expiresAt: string;
        email: string;
      }>(`/api/admin/users/${userId}/recovery-token`, { method: 'POST' });
      setIssuedRecovery(res);
      notify('30-minute recovery code issued.', 'success');
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to issue recovery code.', 'error');
    } finally {
      setIssuingRecovery(false);
    }
  };

  const updateUserRole = async (userId: string, role: UserRole) => {
    try {
      await apiRequest(`/api/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      notify('User role updated.', 'success');
      loadCustomers();
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to update user role.', 'error');
    }
  };

  const updateUserTier = async (userId: string, tier: SubscriptionTier) => {
    try {
      await apiRequest(`/api/admin/users/${userId}/tier`, {
        method: 'PATCH',
        body: JSON.stringify({ tier }),
      });
      notify('Subscription tier updated.', 'success');
      loadCustomers();
      loadOverview();
      if (inspectDetail?.user.id === userId) {
        inspectCustomer(userId);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to update subscription tier.', 'error');
    }
  };

  const updateAccountStatus = async (userId: string, accountStatus: AccountStatus) => {
    try {
      await apiRequest(`/api/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ accountStatus }),
      });
      notify(
        accountStatus === 'deactivated' ? 'Customer account suspended.' : 'Customer account reactivated.',
        'info'
      );
      loadCustomers();
      loadOverview();
      if (inspectDetail?.user.id === userId) {
        inspectCustomer(userId);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to change account status.', 'error');
    }
  };

  const toggleSupportTicket = async (id: string, currentStatus: string) => {
    try {
      await apiRequest(`/api/admin/support/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: currentStatus === 'open' ? 'reviewed' : 'open' }),
      });
      notify('Ticket status updated.', 'success');
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to update support ticket.', 'error');
    }
  };

  const toggleDeGlobalAccess = async (userId: string, nextAuthorized: boolean) => {
    setTogglingDeGlobal(true);
    try {
      await apiRequest(`/api/admin/users/${userId}/deglobal-access`, {
        method: 'PATCH',
        body: JSON.stringify({ deglobalAuthorized: nextAuthorized }),
      });
      notify(
        nextAuthorized
          ? 'Granted DE Global private workspace access.'
          : 'Revoked DE Global private workspace access.',
        'success'
      );
      loadCustomers();
      loadOverview();
      if (inspectDetail?.user.id === userId) {
        inspectCustomer(userId);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to update DE Global authorization.', 'error');
    } finally {
      setTogglingDeGlobal(false);
    }
  };

  const loadKnowledge = useCallback((signal?: AbortSignal) => {
    setLoadingKb(true);
    apiRequest<{ items: KnowledgeItem[] }>('/api/admin/knowledge', { signal })
      .then((res) => setKbItems(res.items || []))
      .catch((err: any) => {
        if (!err?.isAbort) {
          notify(err?.message || 'Unable to load DE Global knowledge base.', 'error');
        }
      })
      .finally(() => setLoadingKb(false));
  }, [notify]);

  useEffect(() => {
    if (activeTab !== 'knowledge') return;
    const controller = new AbortController();
    loadKnowledge(controller.signal);
    return () => controller.abort();
  }, [activeTab, loadKnowledge]);

  const loadAdminFeedback = useCallback(
    (signal?: AbortSignal) => {
      setLoadingFb(true);
      const params = new URLSearchParams();
      if (fbStatusFilter !== 'all') params.set('status', fbStatusFilter);
      if (fbPriorityFilter !== 'all') params.set('priority', fbPriorityFilter);
      if (fbCategoryFilter !== 'all') params.set('category', fbCategoryFilter);
      if (fbFeatureFilter !== 'all') params.set('featureArea', fbFeatureFilter);
      if (fbFromDate) params.set('from', fbFromDate);
      if (fbToDate) params.set('to', fbToDate);
      if (fbSearch.trim()) params.set('q', fbSearch.trim());

      apiRequest<{
        summary: AdminFeedbackSummary;
        items: FeedbackItem[];
        responseFeedback: ResponseFeedback[];
      }>(`/api/admin/feedback?${params.toString()}`, { signal })
        .then((res) => {
          setFbSummary(res.summary);
          setFbItems(res.items || []);
          setFbResponseRatings(res.responseFeedback || []);
          setFbNotesDraft((prev) => {
            const next = { ...prev };
            for (const item of res.items || []) {
              if (next[item.id] === undefined) next[item.id] = item.adminNotes || '';
            }
            return next;
          });
        })
        .catch((err: any) => {
          if (!err?.isAbort) {
            notify(err?.message || 'Unable to load feedback console.', 'error');
          }
        })
        .finally(() => setLoadingFb(false));
    },
    [
      fbCategoryFilter,
      fbFeatureFilter,
      fbFromDate,
      fbPriorityFilter,
      fbSearch,
      fbStatusFilter,
      fbToDate,
      notify,
    ]
  );

  useEffect(() => {
    if (activeTab !== 'feedback') return;
    const controller = new AbortController();
    loadAdminFeedback(controller.signal);
    return () => controller.abort();
  }, [activeTab, loadAdminFeedback]);

  const loadManagedFeatures = useCallback(
    (signal?: AbortSignal) => {
      setLoadingFeatures(true);
      apiRequest<{ features: ManagedFeatureRecord[] }>('/api/admin/features', { signal })
        .then((res) => setManagedFeatures(res.features || []))
        .catch((err: any) => {
          if (!err?.isAbort) {
            notify(err?.message || 'Unable to load feature controller.', 'error');
          }
        })
        .finally(() => setLoadingFeatures(false));
    },
    [notify]
  );

  useEffect(() => {
    if (activeTab !== 'features') return;
    const controller = new AbortController();
    loadManagedFeatures(controller.signal);
    return () => controller.abort();
  }, [activeTab, loadManagedFeatures]);

  const handleCreateFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFeatName.trim()) return;
    setSavingFeature(true);
    try {
      const res = await apiRequest<{ feature: ManagedFeatureRecord }>('/api/admin/features', {
        method: 'POST',
        body: JSON.stringify({
          name: newFeatName.trim(),
          id: newFeatId.trim() || undefined,
          category: newFeatCategory.trim() || 'Custom',
          section: newFeatSection,
          status: newFeatStatus,
          requiredTier: newFeatTier || undefined,
          description: newFeatDesc.trim(),
          reason: newFeatReason.trim(),
          enabled: true,
        }),
      });
      setManagedFeatures((prev) => [...prev, res.feature]);
      setNewFeatName('');
      setNewFeatId('');
      setNewFeatCategory('Custom');
      setNewFeatSection('counselor');
      setNewFeatStatus('available');
      setNewFeatTier('');
      setNewFeatDesc('');
      setNewFeatReason('');
      notify(`Added feature "${res.feature.name}".`, 'success');
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to add feature.', 'error');
    } finally {
      setSavingFeature(false);
    }
  };

  const handleToggleFeatureEnabled = async (feature: ManagedFeatureRecord) => {
    setFeatureBusyId(feature.id);
    try {
      const nextEnabled = !feature.enabled;
      const nextStatus: FeatureAvailabilityState =
        nextEnabled && feature.status === 'temporarily_unavailable'
          ? feature.requiredTier && feature.requiredTier !== 'FREE'
            ? 'premium'
            : 'available'
          : feature.status;
      const res = await apiRequest<{ feature: ManagedFeatureRecord }>(
        `/api/admin/features/${feature.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ enabled: nextEnabled, status: nextStatus }),
        }
      );
      setManagedFeatures((prev) => prev.map((f) => (f.id === feature.id ? res.feature : f)));
      notify(
        `${res.feature.name} ${nextEnabled ? 'enabled' : 'disabled'} live.`,
        nextEnabled ? 'success' : 'info'
      );
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to update feature.', 'error');
    } finally {
      setFeatureBusyId(null);
    }
  };

  const handleSaveFeatureEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFeature) return;
    setSavingFeatureEdit(true);
    try {
      const res = await apiRequest<{ feature: ManagedFeatureRecord }>(
        `/api/admin/features/${editingFeature.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: editingFeature.name,
            description: editingFeature.description,
            category: editingFeature.category,
            section: editingFeature.section,
            status: editingFeature.status,
            requiredTier: editingFeature.requiredTier || '',
            reason: editingFeature.reason,
            enabled: editingFeature.enabled,
          }),
        }
      );
      setManagedFeatures((prev) => prev.map((f) => (f.id === res.feature.id ? res.feature : f)));
      setEditingFeature(null);
      notify(`Updated "${res.feature.name}".`, 'success');
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to save feature changes.', 'error');
    } finally {
      setSavingFeatureEdit(false);
    }
  };

  const handleRemoveFeature = async (feature: ManagedFeatureRecord) => {
    setFeatureBusyId(feature.id);
    try {
      const res = await apiRequest<{ mode: 'disabled' | 'deleted'; feature?: ManagedFeatureRecord }>(
        `/api/admin/features/${feature.id}`,
        { method: 'DELETE' }
      );
      if (res.mode === 'deleted') {
        setManagedFeatures((prev) => prev.filter((f) => f.id !== feature.id));
        notify(`Removed custom feature "${feature.name}".`, 'info');
      } else if (res.feature) {
        setManagedFeatures((prev) => prev.map((f) => (f.id === feature.id ? res.feature! : f)));
        notify(`Disabled core feature "${feature.name}". You can restore it anytime.`, 'info');
      }
      loadOverview();
    } catch (err: any) {
      notify(err?.message || 'Unable to remove feature.', 'error');
    } finally {
      setFeatureBusyId(null);
    }
  };

  const updateFeedbackTicket = async (
    id: string,
    patch: { status?: FeedbackStatus; priority?: FeedbackPriority; adminNotes?: string }
  ) => {
    setSavingFbId(id);
    try {
      const res = await apiRequest<{ item: FeedbackItem }>(`/api/admin/feedback/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setFbItems((prev) => prev.map((it) => (it.id === id ? res.item : it)));
      notify('Feedback ticket updated.', 'success');
      loadAdminFeedback();
    } catch (err: any) {
      notify(err?.message || 'Unable to update feedback item.', 'error');
    } finally {
      setSavingFbId(null);
    }
  };

  const handleKbAttachmentPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setKbAttachment(null);
      return;
    }
    try {
      const base64 = await fileToBase64(file);
      setKbAttachment({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64,
      });
      if (!kbTitle.trim()) {
        setKbTitle(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to read attachment.', 'error');
    }
  };

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbTitle.trim() || (!kbContent.trim() && !kbAttachment)) {
      notify('Provide a title and content (or attach a document/image).', 'error');
      return;
    }
    setSavingKb(true);
    try {
      const res = await apiRequest<{ item: KnowledgeItem }>('/api/admin/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          title: kbTitle,
          division: kbDivision,
          category: kbCategory,
          visibility: kbVisibility,
          tags: kbTags,
          content: kbContent,
          attachmentName: kbAttachment?.name,
          attachmentMime: kbAttachment?.mimeType,
          attachmentBase64: kbAttachment?.base64,
        }),
        timeoutMs: 30_000,
      });
      setKbItems((prev) => [res.item, ...prev]);
      setKbTitle('');
      setKbTags('');
      setKbContent('');
      setKbAttachment(null);
      notify(`Knowledge entry created (${res.item.visibility}).`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to create knowledge entry.', 'error');
    } finally {
      setSavingKb(false);
    }
  };

  const handleToggleKbVisibility = async (item: KnowledgeItem) => {
    const nextVis: KnowledgeVisibility = item.visibility === 'public' ? 'private' : 'public';
    try {
      const res = await apiRequest<{ item: KnowledgeItem }>(`/api/admin/knowledge/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ visibility: nextVis }),
      });
      setKbItems((prev) => prev.map((k) => (k.id === item.id ? res.item : k)));
      notify(`Entry moved to ${nextVis.toUpperCase()} visibility.`, 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to update visibility.', 'error');
    }
  };

  const handleSaveKbEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingKb) return;
    setSavingKbEdit(true);
    try {
      const res = await apiRequest<{ item: KnowledgeItem }>(`/api/admin/knowledge/${editingKb.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editingKb.title,
          division: editingKb.division,
          category: editingKb.category,
          visibility: editingKb.visibility,
          tags: editingKb.tags,
          content: editingKb.content,
        }),
      });
      setKbItems((prev) => prev.map((k) => (k.id === res.item.id ? res.item : k)));
      setEditingKb(null);
      notify('Knowledge entry updated.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update knowledge entry.', 'error');
    } finally {
      setSavingKbEdit(false);
    }
  };

  const handleDeleteKb = async (id: string) => {
    try {
      await apiRequest(`/api/admin/knowledge/${id}`, { method: 'DELETE' });
      setKbItems((prev) => prev.filter((k) => k.id !== id));
      notify('Knowledge entry removed.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete knowledge entry.', 'error');
    }
  };

  if (loadingOverview && !metrics) return <LoadingSkeleton rows={6} />;
  if (error && !metrics) return <ErrorBanner message={error} onRetry={() => loadOverview()} />;
  if (!metrics) return null;

  const featureEntries = Object.entries(metrics.engagement.featureUsage).sort((a, b) => b[1] - a[1]);
  const maxFeatureVal = Math.max(1, ...featureEntries.map(([, v]) => v));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Platform Administration & Customer Analytics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verified {currentUser.role} console · Real-time customer growth, engagement, verified Flutterwave revenue & RBAC controls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            tabs={[
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
              { id: '90d', label: '90D' },
              { id: 'all', label: 'All' },
            ]}
            activeTab={range}
            onChange={(id) => setRange(id as any)}
          />
          <Button size="sm" variant="outline" onClick={() => { loadOverview(); loadCustomers(); }}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      <Tabs
        tabs={[
          { id: 'overview', label: 'Command Overview' },
          { id: 'site', label: 'Site & AI Control' },
          { id: 'uploads', label: 'Website Uploads' },
          { id: 'features', label: 'Feature Controller' },
          { id: 'customers', label: `Customers (${customersTotal})` },
          { id: 'knowledge', label: 'DE Global KB' },
          { id: 'revenue', label: 'Revenue' },
          {
            id: 'feedback',
            label: fbSummary ? `Feedback (${fbSummary.openCount})` : 'Feedback',
          },
          { id: 'support', label: `Support & Audit (${metrics.openSupportTickets})` },
        ]}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as any)}
      />

      {activeTab === 'site' && <SiteControlPanel onConfigSaved={() => loadOverview()} />}

      {activeTab === 'uploads' && <WebsiteUploadsPanel onAssetApplied={() => loadOverview()} />}

      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <p className="text-xs text-slate-500">Total Customers</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{metrics.customers.total}</p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                +{metrics.customers.newToday} today · +{metrics.customers.newThisWeek} 7d · +{metrics.customers.newThisMonth} 30d
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Active Customers (DAU / WAU / MAU)</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.engagement.dau} / {metrics.engagement.wau} / {metrics.engagement.mau}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.customers.returningCustomers} returning · {metrics.customers.inactiveOver14d} inactive &gt;14d
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Free vs Paid Customers</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.customers.freeUsers} / {metrics.customers.paidUsers}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.subscriptionsAndRevenue.freeToPaidConversionPercent}% paid conversion · {metrics.customers.deactivated} suspended
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Completed Business Profiles</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.customers.completedBusinessProfiles} / {metrics.customers.totalBusinessProfiles}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                7d cohort retention:{' '}
                {metrics.engagement.retentionRate7dPercent !== null
                  ? `${metrics.engagement.retentionRate7dPercent}%`
                  : 'N/A (<7d cohort)'}
              </p>
            </Card>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <p className="text-xs text-slate-500">AI Requests ({range})</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.engagement.aiRequestsInRange}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.engagement.totalAiRequests} all-time
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Sessions Logged ({range})</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.engagement.sessionsInRange}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.engagement.totalLoginsRecorded} cumulative logins
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Strategies & Diagnoses</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.engagement.totalStrategies} / {metrics.engagement.totalDiagnoses}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.engagement.totalActionPlans} action items · {metrics.engagement.totalGoals} goals
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Counselor & Documents</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.engagement.totalConversations} / {metrics.engagement.totalDocuments}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.engagement.totalMessages} advisory messages
              </p>
            </Card>
          </div>

          <Card className="space-y-4">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Real Feature Usage Breakdown
            </h2>
            {featureEntries.length === 0 ? (
              <p className="text-xs text-slate-500">No AI feature usage logged yet.</p>
            ) : (
              <div className="space-y-2.5">
                {featureEntries.map(([feature, count]) => (
                  <div key={feature} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-mono text-slate-700 dark:text-slate-300">{feature}</span>
                      <span className="font-mono font-semibold tabular-nums">{count}</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{ width: `${Math.round((count / maxFeatureVal) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {systemHealth && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    System Health &amp; Environment Readiness
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Live status of platform integrations and security protections (no keys or secrets are displayed).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    loading={downloadingZipKind === 'netlify-drop'}
                    onClick={() => void handleDownloadDeployZip('netlify-drop')}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Netlify Drop ZIP</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={downloadingZipKind === 'project'}
                    onClick={() => void handleDownloadDeployZip('project')}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Full Project ZIP</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={verifyingFlw}
                    onClick={handleVerifyFlutterwaveKey}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Test Flutterwave Key</span>
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {[
                  {
                    label: 'AI Advisory Engine (Gemini)',
                    ok: systemHealth.geminiConfigured,
                    okText: 'Connected',
                    warnText: 'GEMINI_API_KEY not set',
                  },
                  {
                    label: 'Unified Billing & Subscriptions (Flutterwave)',
                    ok:
                      typeof systemHealth.flutterwaveVerified === 'boolean'
                        ? systemHealth.flutterwaveVerified
                        : Boolean(systemHealth.billingControlConfigured || systemHealth.flutterwaveConfigured) &&
                          (!systemHealth.flutterwaveKeyFormat ||
                            systemHealth.flutterwaveKeyFormat === 'v3_secret_format'),
                    okText:
                      systemHealth.flutterwaveStatusText ||
                      (systemHealth.billingControlEnvVar
                        ? `Active (${systemHealth.billingControlEnvVar})`
                        : 'Verified Active'),
                    warnText:
                      systemHealth.flutterwaveStatusText ||
                      (systemHealth.flutterwaveKeyFormat === 'public_key'
                        ? 'Public key pasted (need FLWSECK...)'
                        : systemHealth.flutterwaveKeyFormat === 'non_v3_format'
                        ? 'Non-v3 format (need FLWSECK...)'
                        : 'Set FLUTTERWAVE_SECRET_KEY'),
                  },
                  {
                    label: 'Payment Verification',
                    ok: true,
                    okText: systemHealth.webhookHashConfigured
                      ? 'Webhook + Direct Verify'
                      : 'Direct Server Verify Active',
                    warnText: '',
                  },
                  {
                    label: 'Persistent Session Key',
                    ok: true,
                    okText: systemHealth.sessionSecretEnvConfigured
                      ? 'Env Secret Active'
                      : 'Persistent Server Key Active',
                    warnText: '',
                  },
                  {
                    label: 'Account Recovery',
                    ok: true,
                    okText: systemHealth.emailDeliveryConfigured
                      ? 'Email + Phone/Admin Active'
                      : 'Verified Phone & Admin Active',
                    warnText: '',
                  },
                  {
                    label: 'Admin Protection',
                    ok: true,
                    okText: systemHealth.adminPasscodeConfigured
                      ? 'Passcode Guard Active'
                      : 'Claimed Admin Guard Active',
                    warnText: '',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
                    <span
                      className={`font-mono text-[11px] ${
                        item.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {item.ok ? item.okText : item.warnText}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Localization & Security Summary */}
          {(metrics.localization || metrics.security) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {metrics.localization && (
                <Card className="space-y-4">
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Workspace Localization & Market Distribution
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                      <p className="text-[11px] font-mono uppercase text-slate-500">Languages</p>
                      {Object.entries(metrics.localization.languageDistribution).map(([k, v]) => (
                        <div key={k} className="flex justify-between font-mono">
                          <span>{k}</span>
                          <span className="font-bold tabular-nums">{v}</span>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                      <p className="text-[11px] font-mono uppercase text-slate-500">Currencies</p>
                      {Object.entries(metrics.localization.currencyDistribution).map(([k, v]) => (
                        <div key={k} className="flex justify-between font-mono">
                          <span>{k}</span>
                          <span className="font-bold tabular-nums">{v}</span>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                      <p className="text-[11px] font-mono uppercase text-slate-500">Countries</p>
                      {Object.entries(metrics.localization.countryDistribution).map(([k, v]) => (
                        <div key={k} className="flex justify-between font-mono">
                          <span>{k}</span>
                          <span className="font-bold tabular-nums">{v}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              )}

              {metrics.security && (
                <Card className="space-y-4">
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Security & Risk Signals
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-[11px] text-slate-500">Security Events</p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                        {metrics.security.securityEventsCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-[11px] text-slate-500">Last 7d</p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                        {metrics.security.recentSecurityEventsCount7d}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-[11px] text-slate-500">Failed Payments</p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                        {metrics.security.failedPaymentEventsCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-[11px] text-slate-500">Rate-Limit Hits</p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                        {metrics.security.rateLimitEventsCount}
                      </p>
                    </div>
                  </div>
                </Card>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'customers' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Search registered businesses, adjust subscription plans or roles, suspend accounts, or click <strong>Inspect</strong> to issue a password recovery code.
          </p>
          <Card className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div className="lg:col-span-2 relative">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Search Customers
              </label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Name, email, company, or industry..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] pl-8 pr-3 py-2 text-xs"
                />
              </div>
            </div>
            <Select
              label="Plan Tier"
              value={tierFilter}
              onChange={(e) => {
                setTierFilter(e.target.value);
                setCustomersPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Tiers' },
                ...ORDERED_TIERS.map((t) => ({ value: t, label: t })),
              ]}
            />
            <Select
              label="Subscription Status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCustomersPage(1);
              }}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'free', label: 'Free' },
                { value: 'active', label: 'Active' },
                { value: 'past_due', label: 'Past Due' },
                { value: 'cancelled', label: 'Cancelled' },
                { value: 'pending', label: 'Pending' },
              ]}
            />
            <Select
              label="Sort & Account"
              value={`${sortField}:${accountStatusFilter}`}
              onChange={(e) => {
                const [nextSort, nextAcc] = e.target.value.split(':');
                setSortField(nextSort);
                setAccountStatusFilter(nextAcc);
                setCustomersPage(1);
              }}
              options={[
                { value: 'createdAt:all', label: 'Newest First (All)' },
                { value: 'lastActiveAt:all', label: 'Most Recently Active' },
                { value: 'aiRequests:all', label: 'Highest AI Usage' },
                { value: 'createdAt:active', label: 'Active Accounts Only' },
                { value: 'createdAt:deactivated', label: 'Suspended Accounts' },
              ]}
            />
          </Card>

          <Card padding="none" className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="px-4 py-2.5">Customer & Company</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Plan Tier</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Usage / Paid</th>
                  <th className="px-4 py-2.5">Last Active</th>
                  <th className="px-4 py-2.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {loadingCustomers ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      Loading customers...
                    </td>
                  </tr>
                ) : customers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      No matching customer accounts found.
                    </td>
                  </tr>
                ) : (
                  customers.map((row) => {
                    const u = row.user;
                    return (
                      <tr key={u.id}>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                            <span>{u.name}</span>
                            {u.deglobalAuthorized && (
                              <span className="rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-mono text-blue-600 dark:text-blue-300">
                                DE GLOBAL
                              </span>
                            )}
                          </p>
                          <p className="text-slate-500">{u.email}</p>
                          {(row.companyName || row.industry) && (
                            <p className="text-[11px] text-blue-500 mt-0.5">
                              {row.companyName || 'Company unset'} {row.industry ? `· ${row.industry}` : ''}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            disabled={currentUser.role !== 'super_admin'}
                            value={u.role}
                            onChange={(e) => updateUserRole(u.id, e.target.value as UserRole)}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2 py-1 text-xs"
                          >
                            <option value="user">user</option>
                            <option value="admin">admin</option>
                            <option value="super_admin">super_admin</option>
                          </select>
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={u.subscriptionTier}
                            onChange={(e) => updateUserTier(u.id, e.target.value as SubscriptionTier)}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2 py-1 text-xs"
                          >
                            {ORDERED_TIERS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2.5 space-y-1">
                          <div>
                            <StatusBadge status={u.subscriptionStatus} />
                          </div>
                          {u.accountStatus === 'deactivated' && (
                            <div>
                              <StatusBadge status="deactivated" />
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono">
                          <p>{row.usage.aiRequests} AI req</p>
                          <p className="text-[11px] text-slate-500">
                            {formatMoney(row.totalVerifiedPaidUsd)} paid
                          </p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500">
                          {new Date(u.lastActiveAt || u.createdAt).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Button size="sm" variant="outline" onClick={() => inspectCustomer(u.id)}>
                            <Eye className="h-3.5 w-3.5" />
                            <span>Inspect</span>
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Pagination Footer */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
              <span>
                Page {customersPage} of {customersTotalPages} · {customersTotal} matching accounts
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={customersPage <= 1}
                  onClick={() => setCustomersPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={customersPage >= customersTotalPages}
                  onClick={() => setCustomersPage((p) => Math.min(customersTotalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'revenue' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <p className="text-xs text-slate-500">Verified MRR</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {formatMoney(metrics.subscriptionsAndRevenue.verifiedMrrUsd)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Active Flutterwave subscriptions</p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Verified ARR</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {formatMoney(metrics.subscriptionsAndRevenue.verifiedArrUsd)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Annualized verified MRR</p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Total Verified Collected</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {formatMoney(metrics.subscriptionsAndRevenue.totalVerifiedRevenueUsd)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.subscriptionsAndRevenue.verifiedPaymentsCount} verified ·{' '}
                {metrics.subscriptionsAndRevenue.pendingPaymentsCount} pending ·{' '}
                {metrics.subscriptionsAndRevenue.failedPaymentsCount} failed ·{' '}
                {metrics.subscriptionsAndRevenue.refundedPaymentsCount ?? 0} refunded
              </p>
            </Card>
            <Card>
              <p className="text-xs text-slate-500">Subscription Health</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {metrics.subscriptionsAndRevenue.billingCycleCounts.monthly}m /{' '}
                {metrics.subscriptionsAndRevenue.billingCycleCounts.annual}yr
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {metrics.subscriptionsAndRevenue.cancelledSubscriptionsCount} cancelled ·{' '}
                {metrics.subscriptionsAndRevenue.pastDueSubscriptionsCount} past due
              </p>
            </Card>
          </div>

          <Card className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Plan Tier Customers & Verified Revenue (USD)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {ORDERED_TIERS.map((tier) => (
                <div
                  key={tier}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-center"
                >
                  <p className="text-[11px] font-mono text-slate-500">{tier}</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                    {metrics.subscriptionsAndRevenue.tierCounts[tier] || 0}
                  </p>
                  {metrics.subscriptionsAndRevenue.revenueByPlan && (
                    <p className="mt-0.5 text-[11px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatMoney(metrics.subscriptionsAndRevenue.revenueByPlan[tier] || 0)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </Card>

          {(metrics.subscriptionsAndRevenue.revenueByCurrency ||
            metrics.subscriptionsAndRevenue.revenueByCountry) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="space-y-2.5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Revenue by Transaction Currency (USD Equiv.)
                </h2>
                {Object.keys(metrics.subscriptionsAndRevenue.revenueByCurrency || {}).length === 0 ? (
                  <p className="text-xs text-slate-500">No verified transactions yet.</p>
                ) : (
                  <div className="space-y-1.5 text-xs font-mono">
                    {Object.entries(metrics.subscriptionsAndRevenue.revenueByCurrency || {}).map(
                      ([curr, usd]) => (
                        <div key={curr} className="flex justify-between">
                          <span>{curr}</span>
                          <span className="font-bold tabular-nums">{formatMoney(usd)}</span>
                        </div>
                      )
                    )}
                  </div>
                )}
              </Card>

              <Card className="space-y-2.5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Revenue by Country (USD Equiv.)
                </h2>
                {Object.keys(metrics.subscriptionsAndRevenue.revenueByCountry || {}).length === 0 ? (
                  <p className="text-xs text-slate-500">No verified country revenue yet.</p>
                ) : (
                  <div className="space-y-1.5 text-xs font-mono">
                    {Object.entries(metrics.subscriptionsAndRevenue.revenueByCountry || {}).map(
                      ([ctry, usd]) => (
                        <div key={ctry} className="flex justify-between">
                          <span>{ctry}</span>
                          <span className="font-bold tabular-nums">{formatMoney(usd)}</span>
                        </div>
                      )
                    )}
                  </div>
                )}
              </Card>
            </div>
          )}

          <Card padding="none" className="overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Recent Flutterwave Payment Transactions
              </h2>
            </div>
            {recentPayments.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No payment attempts recorded yet.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="px-4 py-2.5">Invoice</th>
                    <th className="px-4 py-2.5">Plan</th>
                    <th className="px-4 py-2.5">Charged / USD</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Webhook Verified</th>
                    <th className="px-4 py-2.5">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {recentPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-mono">{p.invoiceNumber}</td>
                      <td className="px-4 py-2.5">
                        {p.tier} ({p.billingCycle})
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">
                        {formatCurrencyValue(
                          p.totalPayable ?? p.amountCharged ?? p.amountUsd,
                          p.transactionCurrency || p.currency
                        )}{' '}
                        {p.transactionCurrency || p.currency}
                        {(p.transactionCurrency || p.currency) !== 'USD' &&
                          ` ($${p.canonicalUsdPrice ?? p.amountUsd})`}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {p.webhookVerified ? 'Verified' : 'Unverified'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">
                        {new Date(p.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'knowledge' && (
        <div className="space-y-6">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-blue-500" />
                  <span>DE Global Knowledge Base Administration</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Public entries power the embeddable website AI widget. Private entries are restricted strictly to authorized DE Global team members and admins.
                </p>
              </div>
              <Button size="sm" variant="outline" loading={loadingKb} onClick={() => loadKnowledge()}>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Reload KB</span>
              </Button>
            </div>

            <form onSubmit={handleCreateKb} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                <Input
                  label="Entry Title"
                  required
                  value={kbTitle}
                  onChange={(e) => setKbTitle(e.target.value)}
                  placeholder="e.g. Q3 Sales SOP or Division Brochure"
                />
                <Select
                  label="Division"
                  value={kbDivision}
                  onChange={(e) => setKbDivision(e.target.value)}
                  options={DE_GLOBAL_DIVISIONS.map((d) => ({ value: d, label: d }))}
                />
                <Select
                  label="Category"
                  value={kbCategory}
                  onChange={(e) => setKbCategory(e.target.value as KnowledgeCategory)}
                  options={KB_CATEGORIES}
                />
                <Select
                  label="Visibility Layer"
                  value={kbVisibility}
                  onChange={(e) => setKbVisibility(e.target.value as KnowledgeVisibility)}
                  options={[
                    { value: 'private', label: 'Private (Authorized Team Only)' },
                    { value: 'public', label: 'Public (Website AI Widget)' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                <Input
                  label="Tags (comma-separated)"
                  value={kbTags}
                  onChange={(e) => setKbTags(e.target.value)}
                  placeholder="e.g. healthcare, compliance, brochure"
                />
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Optional Reference File or Image (PDF, DOCX, XLSX, PPTX, TXT, PNG/JPG)
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs cursor-pointer hover:border-blue-500/60">
                      <Upload className="h-3.5 w-3.5 text-blue-500" />
                      <span className="truncate max-w-[220px]">
                        {kbAttachment ? kbAttachment.name : 'Attach document or image'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.txt,.csv,.xls,.xlsx,.ppt,.pptx,.md,.json,.png,.jpg,.jpeg,.webp"
                        onChange={handleKbAttachmentPick}
                        className="sr-only"
                      />
                    </label>
                    {kbAttachment && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setKbAttachment(null)}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <TextArea
                label="Knowledge Content"
                rows={4}
                value={kbContent}
                onChange={(e) => setKbContent(e.target.value)}
                placeholder="Enter authoritative DE Global knowledge (or attach a document above to extract text automatically)..."
              />

              <div className="flex justify-end">
                <Button type="submit" loading={savingKb}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Knowledge Entry</span>
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Knowledge Entries ({kbItems.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  label=""
                  value={kbDivisionFilter}
                  onChange={(e) => setKbDivisionFilter(e.target.value)}
                  options={[
                    { value: 'all', label: 'All Divisions' },
                    ...DE_GLOBAL_DIVISIONS.map((d) => ({ value: d, label: d })),
                  ]}
                />
                <Select
                  label=""
                  value={kbVisibilityFilter}
                  onChange={(e) => setKbVisibilityFilter(e.target.value as any)}
                  options={[
                    { value: 'all', label: 'All Layers' },
                    { value: 'public', label: 'Public Only' },
                    { value: 'private', label: 'Private Only' },
                  ]}
                />
              </div>
            </div>

            {loadingKb && kbItems.length === 0 ? (
              <LoadingSkeleton rows={4} />
            ) : (
              <div className="space-y-2.5">
                {kbItems
                  .filter(
                    (k) =>
                      (kbDivisionFilter === 'all' || k.division === kbDivisionFilter) &&
                      (kbVisibilityFilter === 'all' || k.visibility === kbVisibilityFilter)
                  )
                  .map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-xs text-slate-900 dark:text-white">
                              {item.title}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono uppercase ${
                                item.visibility === 'public'
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                                  : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                              }`}
                            >
                              {item.visibility === 'public' ? (
                                <Globe className="h-2.5 w-2.5" />
                              ) : (
                                <Lock className="h-2.5 w-2.5" />
                              )}
                              {item.visibility}
                            </span>
                            <span className="text-[11px] font-mono text-blue-500">{item.division}</span>
                            <span className="text-[11px] text-slate-400">· {item.category}</span>
                          </div>
                          {item.tags.length > 0 && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Tags: {item.tags.join(', ')}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleToggleKbVisibility(item)}
                          >
                            {item.visibility === 'public' ? 'Make Private' : 'Make Public'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingKb(item)}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleDeleteKb(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap line-clamp-3">
                        {item.content}
                      </p>
                      {item.attachments && item.attachments.length > 0 && (
                        <p className="text-[11px] font-mono text-slate-500">
                          Attachment: {item.attachments.map((a) => a.name).join(', ')}
                        </p>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'feedback' && (
        <div className="space-y-6">
          {/* Summary Stats */}
          {fbSummary && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <p className="text-xs text-slate-500">Total Feedback</p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{fbSummary.totalFeedback}</p>
                <p className="mt-1 text-[11px] text-slate-500 font-mono">
                  {Object.keys(fbSummary.byCategory || {}).length} active categories
                </p>
              </Card>
              <Card>
                <p className="text-xs text-slate-500">Open Feedback Items</p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{fbSummary.openCount}</p>
                <p className="mt-1 text-[11px] text-slate-500 font-mono">
                  New / Reviewing / In Progress
                </p>
              </Card>
              <Card>
                <p className="text-xs text-slate-500">Critical Open</p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-500">
                  {fbSummary.criticalCount}
                </p>
                <p className="mt-1 text-[11px] text-slate-500 font-mono">High-severity tickets</p>
              </Card>
              <Card>
                <p className="text-xs text-slate-500">AI Helpful Rate</p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                  {fbSummary.helpfulResponseRatePct !== null
                    ? `${fbSummary.helpfulResponseRatePct}%`
                    : 'No Ratings'}
                </p>
                <p className="mt-1 text-[11px] text-slate-500 font-mono">
                  {fbSummary.totalResponseRatings} ratings ({fbSummary.notHelpfulCount} not helpful)
                </p>
              </Card>
            </div>
          )}

          {/* Recurring Issues Leaderboard */}
          {fbSummary && fbSummary.recurringIssues.length > 0 && (
            <Card className="space-y-3">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Recurring Issues & Top Topics
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {fbSummary.recurringIssues.map((issue) => (
                  <div
                    key={issue.topic}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-white truncate">{issue.topic}</p>
                      <p className="text-[10px] font-mono text-slate-500">
                        Latest: {new Date(issue.latestAt).toLocaleDateString()}
                      </p>
                    </div>
                    <span className="font-mono font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-300">
                      {issue.count}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Filters */}
          <Card className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
            <div className="lg:col-span-2">
              <Input
                label="Search Feedback"
                value={fbSearch}
                onChange={(e) => setFbSearch(e.target.value)}
                placeholder="Title, description, user email..."
              />
            </div>
            <Select
              label="Status"
              value={fbStatusFilter}
              onChange={(e) => setFbStatusFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'new', label: 'New' },
                { value: 'reviewing', label: 'Reviewing' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'resolved', label: 'Resolved' },
                { value: 'closed', label: 'Closed' },
              ]}
            />
            <Select
              label="Priority"
              value={fbPriorityFilter}
              onChange={(e) => setFbPriorityFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All Priorities' },
                { value: 'critical', label: 'Critical' },
                { value: 'high', label: 'High' },
                { value: 'medium', label: 'Medium' },
                { value: 'low', label: 'Low' },
              ]}
            />
            <Select
              label="Category"
              value={fbCategoryFilter}
              onChange={(e) => setFbCategoryFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All Categories' },
                ...(['Bug Report', 'AI Accuracy Issue', 'Feature Request', 'UI / Design Feedback', 'Performance Issue', 'Social Integration Feedback', 'Billing / Subscription Issue', 'General Experience'] as FeedbackCategory[]).map((c) => ({
                  value: c,
                  label: c,
                })),
              ]}
            />
            <Input
              label="From Date"
              type="date"
              value={fbFromDate}
              onChange={(e) => setFbFromDate(e.target.value)}
            />
            <Input
              label="To Date"
              type="date"
              value={fbToDate}
              onChange={(e) => setFbToDate(e.target.value)}
            />
          </Card>

          {/* Feedback Items List */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                User Feedback Tickets ({fbItems.length})
              </h2>
              <div className="flex items-center gap-2">
                <Select
                  label=""
                  value={fbFeatureFilter}
                  onChange={(e) => setFbFeatureFilter(e.target.value)}
                  options={[
                    { value: 'all', label: 'All Features' },
                    { value: 'AI Counselor', label: 'AI Counselor' },
                    { value: 'Voice Input', label: 'Voice Input' },
                    { value: 'Business Health', label: 'Business Health' },
                    { value: 'Diagnosis', label: 'Diagnosis' },
                    { value: 'Visual Studio', label: 'Visual Studio' },
                    { value: 'Social Media', label: 'Social Media' },
                    { value: 'Google Login / Account Switcher', label: 'Google / Switcher' },
                    { value: 'Billing & Plans', label: 'Billing & Plans' },
                    { value: 'General Workspace', label: 'General Workspace' },
                  ]}
                />
                <Button size="sm" variant="outline" loading={loadingFb} onClick={() => loadAdminFeedback()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Reload</span>
                </Button>
              </div>
            </div>

            {loadingFb && fbItems.length === 0 ? (
              <LoadingSkeleton rows={4} />
            ) : fbItems.length === 0 ? (
              <p className="text-xs text-slate-500">No feedback tickets match the selected filters.</p>
            ) : (
              <div className="space-y-3">
                {fbItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                            {item.title}
                          </span>
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-300">
                            {item.category}
                          </span>
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {item.featureArea} · {item.pageContext}
                          </span>
                          {item.rating && (
                            <span className="font-mono text-[10px] text-amber-500">
                              ★ {item.rating}/5
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {item.userName} ({item.userEmail}) · {new Date(item.createdAt).toLocaleString()}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={item.priority}
                          disabled={savingFbId === item.id}
                          onChange={(e) =>
                            updateFeedbackTicket(item.id, {
                              priority: e.target.value as FeedbackPriority,
                            })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2 py-1 text-xs"
                        >
                          <option value="critical">Critical</option>
                          <option value="high">High</option>
                          <option value="medium">Medium</option>
                          <option value="low">Low</option>
                        </select>
                        <select
                          value={item.status}
                          disabled={savingFbId === item.id}
                          onChange={(e) =>
                            updateFeedbackTicket(item.id, {
                              status: e.target.value as FeedbackStatus,
                            })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2 py-1 text-xs"
                        >
                          <option value="new">New</option>
                          <option value="reviewing">Reviewing</option>
                          <option value="in_progress">In Progress</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </select>
                      </div>
                    </div>

                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {item.description}
                    </p>

                    {item.attachmentDataUrl && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setFbAttachmentPreview(item)}
                          className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>View Screenshot ({item.attachmentName || 'attachment'})</span>
                        </button>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <input
                        type="text"
                        value={fbNotesDraft[item.id] ?? item.adminNotes ?? ''}
                        onChange={(e) =>
                          setFbNotesDraft((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder="Add internal triage note or customer-facing resolution response..."
                        className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-1.5 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        loading={savingFbId === item.id}
                        onClick={() =>
                          updateFeedbackTicket(item.id, {
                            adminNotes: fbNotesDraft[item.id] ?? item.adminNotes ?? '',
                          })
                        }
                      >
                        Save Note
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* AI Response Helpfulness Ratings */}
          <Card className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Recent AI Response Quality Ratings ({fbResponseRatings.length})
            </h2>
            {fbResponseRatings.length === 0 ? (
              <p className="text-xs text-slate-500">No AI response ratings recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {fbResponseRatings.slice(0, 25).map((rf) => (
                  <div
                    key={rf.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {rf.rating === 'helpful' ? (
                        <ThumbsUp className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      ) : (
                        <ThumbsDown className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-white">
                          {rf.rating === 'helpful' ? 'Helpful' : 'Not Helpful'} · {rf.feature}
                        </p>
                        {rf.reason && (
                          <p className="text-slate-600 dark:text-slate-300 mt-0.5">{rf.reason}</p>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0">
                      {new Date(rf.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'features' && (
        <div className="space-y-6">
          <Card className="flex flex-wrap items-center justify-between gap-3 border-blue-500/30 bg-blue-600/5">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Eminex AI Feature Controller
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Signed in as <span className="font-mono font-medium">{currentUser.email}</span> ({currentUser.role}). Authorized admins and super admins can add, update, disable, restore, or remove platform features live. Every change is logged in the Audit Log.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => loadManagedFeatures()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reload Features</span>
            </Button>
          </Card>

          <Card className="space-y-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Add New Feature
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Publish a new capability or announcement card to the customer workspace immediately.
              </p>
            </div>
            <form onSubmit={handleCreateFeature} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <Input
                  label="Feature Name"
                  required
                  value={newFeatName}
                  onChange={(e) => setNewFeatName(e.target.value)}
                  placeholder="e.g. Investor Pitch Builder"
                />
                <Input
                  label="Feature ID (optional slug)"
                  value={newFeatId}
                  onChange={(e) => setNewFeatId(e.target.value)}
                  placeholder="e.g. investor-pitch"
                />
                <Input
                  label="Category"
                  value={newFeatCategory}
                  onChange={(e) => setNewFeatCategory(e.target.value)}
                  placeholder="e.g. Planning"
                />
                <Select
                  label="Opens Workspace Section"
                  value={newFeatSection}
                  onChange={(e) => setNewFeatSection(e.target.value)}
                  options={[
                    { value: 'counselor', label: 'AI Counselor' },
                    { value: 'diagnosis', label: 'Diagnosis' },
                    { value: 'strategy', label: 'Strategy Engine' },
                    { value: 'actions', label: 'Action Plans' },
                    { value: 'goals', label: 'Goals' },
                    { value: 'marketing', label: 'Marketing Workbench' },
                    { value: 'sales', label: 'Sales Workbench' },
                    { value: 'operations', label: 'Operations Workbench' },
                    { value: 'visuals', label: 'Visual Studio' },
                    { value: 'analytics', label: 'Business Analytics' },
                    { value: 'market', label: 'Market Intelligence' },
                    { value: 'documents', label: 'Documents & Vision' },
                    { value: 'social', label: 'Social Intelligence' },
                    { value: 'currency', label: 'Currency Converter' },
                    { value: 'billing', label: 'Billing & Plans' },
                  ]}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <Select
                  label="Initial Status"
                  value={newFeatStatus}
                  onChange={(e) => setNewFeatStatus(e.target.value as FeatureAvailabilityState)}
                  options={[
                    { value: 'available', label: 'Available' },
                    { value: 'limited', label: 'Limited' },
                    { value: 'premium', label: 'Premium / Plan-gated' },
                    { value: 'coming_soon', label: 'Coming Soon' },
                    { value: 'maintenance', label: 'Maintenance' },
                    { value: 'temporarily_unavailable', label: 'Temporarily Unavailable' },
                  ]}
                />
                <Select
                  label="Minimum Plan Tier (optional)"
                  value={newFeatTier}
                  onChange={(e) => setNewFeatTier(e.target.value)}
                  options={[
                    { value: '', label: 'All Plans (Free+)' },
                    ...ORDERED_TIERS.map((tier) => ({ value: tier, label: tier })),
                  ]}
                />
                <Input
                  label="Status Notice / Reason (optional)"
                  value={newFeatReason}
                  onChange={(e) => setNewFeatReason(e.target.value)}
                  placeholder="e.g. Rolling out to Growth+ this week"
                />
              </div>
              <TextArea
                label="Description"
                rows={2}
                value={newFeatDesc}
                onChange={(e) => setNewFeatDesc(e.target.value)}
                placeholder="Short description shown in the workspace tools list."
              />
              <div className="flex justify-end">
                <Button type="submit" loading={savingFeature}>
                  <Plus className="h-4 w-4" />
                  <span>Add Feature Live</span>
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                All Platform Features ({managedFeatures.length})
              </h3>
              <span className="text-[11px] font-mono text-slate-500">
                Core features disable safely · Custom features delete permanently
              </span>
            </div>

            {loadingFeatures ? (
              <LoadingSkeleton rows={4} />
            ) : managedFeatures.length === 0 ? (
              <p className="text-xs text-slate-500">No managed features configured.</p>
            ) : (
              <div className="space-y-3">
                {managedFeatures.map((feat) => (
                  <div
                    key={feat.id}
                    className={`rounded-xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      feat.enabled
                        ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424]'
                        : 'border-amber-500/30 bg-amber-500/5'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          {feat.name}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {feat.id}
                        </span>
                        <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                          {feat.isCore ? 'Core' : 'Custom'}
                        </span>
                        <StatusBadge status={feat.enabled ? feat.status : 'disabled'} />
                        {feat.requiredTier && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-blue-500/30 text-blue-600 dark:text-blue-400">
                            {feat.requiredTier}+
                          </span>
                        )}
                      </div>
                      {feat.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          {feat.description}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500 font-mono">
                        {feat.category} → #{feat.section}
                        {feat.reason ? ` · Notice: ${feat.reason}` : ''}
                        {feat.updatedByEmail ? ` · Updated by ${feat.updatedByEmail}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={featureBusyId === feat.id}
                        onClick={() => handleToggleFeatureEnabled(feat)}
                      >
                        {feat.enabled ? (
                          <span>Disable</span>
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Enable / Restore</span>
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditingFeature({ ...feat })}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={featureBusyId === feat.id || (feat.isCore && !feat.enabled)}
                        onClick={() => handleRemoveFeature(feat)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{feat.isCore ? 'Disable Core' : 'Remove'}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Support & Enterprise Inquiries
            </h2>
            {supportTickets.length === 0 ? (
              <p className="text-xs text-slate-500">No support inquiries submitted.</p>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto">
                {supportTickets.map((t: any) => (
                  <div
                    key={t.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{t.subject}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge status={t.status} />
                        <button
                          type="button"
                          onClick={() => toggleSupportTicket(t.id, t.status)}
                          className="text-blue-500 hover:underline cursor-pointer"
                        >
                          {t.status === 'open' ? 'Mark reviewed' : 'Reopen'}
                        </button>
                      </div>
                    </div>
                    <p className="text-slate-500">
                      {t.name} ({t.email})
                    </p>
                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{t.message}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Security & Billing Audit Log
            </h2>
            <div className="space-y-2 max-h-96 overflow-y-auto font-mono text-[11px]">
              {auditLogs.map((log: any) => (
                <div
                  key={log.id}
                  className="rounded border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-start justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-blue-600 dark:text-blue-400">{log.event}</span>
                    <p className="text-slate-600 dark:text-slate-300 font-sans mt-0.5">{log.detail}</p>
                    {log.actorEmail && <p className="text-slate-500">{log.actorEmail}</p>}
                  </div>
                  <span className="text-slate-400 shrink-0">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* Customer Detail Inspection Modal */}
      <Modal
        open={inspectOpen}
        onClose={() => setInspectOpen(false)}
        title={inspectDetail ? `${inspectDetail.user.name} (${inspectDetail.user.email})` : 'Inspect Customer'}
        subtitle="Account memory, subscription lifecycle, payments, and moderation controls."
      >
        {loadingInspect || !inspectDetail ? (
          <LoadingSkeleton rows={5} />
        ) : (
          <div className="space-y-4 text-xs max-h-[70vh] overflow-y-auto pr-1">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={inspectDetail.user.accountStatus} />
                  <StatusBadge status={inspectDetail.user.subscriptionTier} />
                  <StatusBadge status={inspectDetail.user.subscriptionStatus} />
                  {inspectDetail.user.deglobalAuthorized && (
                    <span className="inline-flex items-center rounded border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-[11px] font-mono uppercase text-blue-600 dark:text-blue-300">
                      DE GLOBAL AUTHORIZED
                    </span>
                  )}
                </div>
                <p className="text-slate-500 font-mono">
                  Logins: {inspectDetail.user.loginCount} · Last active:{' '}
                  {new Date(inspectDetail.user.lastActiveAt || inspectDetail.user.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={inspectDetail.user.deglobalAuthorized ? 'secondary' : 'outline'}
                  loading={togglingDeGlobal}
                  onClick={() =>
                    toggleDeGlobalAccess(
                      inspectDetail.user.id,
                      !inspectDetail.user.deglobalAuthorized
                    )
                  }
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>
                    {inspectDetail.user.deglobalAuthorized
                      ? 'Revoke DE Global Access'
                      : 'Grant DE Global Access'}
                  </span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={issuingRecovery}
                  onClick={() => issueCustomerRecoveryCode(inspectDetail.user.id)}
                >
                  Issue Recovery Code
                </Button>
                {inspectDetail.user.id !== currentUser.id && (
                  <Button
                    size="sm"
                    variant={inspectDetail.user.accountStatus === 'active' ? 'danger' : 'outline'}
                    onClick={() =>
                      updateAccountStatus(
                        inspectDetail.user.id,
                        inspectDetail.user.accountStatus === 'active' ? 'deactivated' : 'active'
                      )
                    }
                  >
                    {inspectDetail.user.accountStatus === 'active' ? (
                      <>
                        <UserX className="h-3.5 w-3.5" />
                        <span>Suspend Account</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>Reactivate Account</span>
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {issuedRecovery && (
              <div className="rounded-lg border border-blue-500/40 bg-blue-500/10 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-blue-700 dark:text-blue-200">
                    One-Time Password Recovery Code (Valid 30 minutes)
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard?.writeText(issuedRecovery.recoveryCode);
                      notify('Recovery code copied to clipboard.', 'info');
                    }}
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy Code</span>
                  </Button>
                </div>
                <p className="font-mono text-xs break-all select-all text-slate-900 dark:text-white bg-white/60 dark:bg-[#070B14] rounded px-2.5 py-1.5 border border-blue-500/20">
                  {issuedRecovery.recoveryCode}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Share this code privately with {issuedRecovery.email}. Once they enter it on the Log In → Forgot password screen, all older sessions will be signed out.
                </p>
              </div>
            )}

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
              {(
                [
                  ['AI Req', inspectDetail.usage.aiRequests],
                  ['Threads', inspectDetail.usage.conversations],
                  ['Strategies', inspectDetail.usage.strategies],
                  ['Actions', inspectDetail.usage.actionPlans],
                  ['Goals', inspectDetail.usage.goals],
                  ['Docs', inspectDetail.usage.documents],
                ] as const
              ).map(([label, val]) => (
                <div key={label} className="rounded border border-slate-200 dark:border-slate-800 p-2">
                  <p className="text-[10px] text-slate-500">{label}</p>
                  <p className="font-mono font-bold text-sm">{val}</p>
                </div>
              ))}
            </div>

            {inspectDetail.profile && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-semibold text-slate-900 dark:text-white">Business Profile Memory</p>
                <p>
                  <span className="text-slate-500">Company:</span>{' '}
                  {inspectDetail.profile.companyName || 'Unset'} ·{' '}
                  {inspectDetail.profile.industry || 'Industry unset'}
                </p>
                <p>
                  <span className="text-slate-500">Stage / Model:</span>{' '}
                  {inspectDetail.profile.businessStage || 'Unset'} ·{' '}
                  {inspectDetail.profile.businessModel || 'Unset'}
                </p>
                {inspectDetail.profile.goalsSummary && (
                  <p className="text-slate-600 dark:text-slate-300">
                    Goals: {inspectDetail.profile.goalsSummary}
                  </p>
                )}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
              <p className="font-semibold text-slate-900 dark:text-white">
                Payment History ({inspectDetail.payments.length})
              </p>
              {inspectDetail.payments.length === 0 ? (
                <p className="text-slate-500">No payments recorded.</p>
              ) : (
                inspectDetail.payments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between font-mono text-[11px]">
                    <span>
                      {p.invoiceNumber} · {p.tier} ({p.billingCycle})
                    </span>
                    <div className="flex items-center gap-2">
                      <span>{formatMoney(p.amountUsd)}</span>
                      <StatusBadge status={p.status} />
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">Recent Activity</p>
              {inspectDetail.recentActivity.length === 0 ? (
                <p className="text-slate-500">No audit events recorded.</p>
              ) : (
                inspectDetail.recentActivity.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="flex justify-between gap-2 text-[11px]">
                    <span className="truncate">
                      <span className="font-mono text-blue-500">{ev.event}</span> — {ev.detail}
                    </span>
                    <span className="font-mono text-slate-400 shrink-0">
                      {new Date(ev.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Edit DE Global Knowledge Entry Modal */}
      <Modal
        open={Boolean(editingKb)}
        onClose={() => setEditingKb(null)}
        title="Edit DE Global Knowledge Entry"
        subtitle="Changes immediately update the public widget or private intelligence index."
      >
        {editingKb && (
          <form onSubmit={handleSaveKbEdit} className="space-y-3">
            <Input
              label="Title"
              required
              value={editingKb.title}
              onChange={(e) => setEditingKb({ ...editingKb, title: e.target.value })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select
                label="Division"
                value={editingKb.division}
                onChange={(e) => setEditingKb({ ...editingKb, division: e.target.value })}
                options={DE_GLOBAL_DIVISIONS.map((d) => ({ value: d, label: d }))}
              />
              <Select
                label="Category"
                value={editingKb.category}
                onChange={(e) =>
                  setEditingKb({ ...editingKb, category: e.target.value as KnowledgeCategory })
                }
                options={KB_CATEGORIES}
              />
              <Select
                label="Visibility"
                value={editingKb.visibility}
                onChange={(e) =>
                  setEditingKb({ ...editingKb, visibility: e.target.value as KnowledgeVisibility })
                }
                options={[
                  { value: 'private', label: 'Private' },
                  { value: 'public', label: 'Public' },
                ]}
              />
            </div>
            <Input
              label="Tags (comma-separated)"
              value={editingKb.tags.join(', ')}
              onChange={(e) =>
                setEditingKb({
                  ...editingKb,
                  tags: e.target.value
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
            />
            <TextArea
              label="Content"
              rows={6}
              required
              value={editingKb.content}
              onChange={(e) => setEditingKb({ ...editingKb, content: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditingKb(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingKbEdit}>
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Feedback Screenshot Preview Modal */}
      <Modal
        open={Boolean(fbAttachmentPreview)}
        onClose={() => setFbAttachmentPreview(null)}
        title={fbAttachmentPreview?.attachmentName || 'Feedback Screenshot'}
        subtitle={fbAttachmentPreview?.title}
      >
        {fbAttachmentPreview?.attachmentDataUrl && (
          <img
            src={fbAttachmentPreview.attachmentDataUrl}
            alt={fbAttachmentPreview.attachmentName || 'Feedback attachment'}
            className="w-full max-h-[65vh] object-contain rounded-lg border border-slate-200 dark:border-slate-800"
          />
        )}
      </Modal>
      {/* Edit Managed Feature Modal */}
      <Modal
        open={Boolean(editingFeature)}
        onClose={() => setEditingFeature(null)}
        title={editingFeature ? `Edit Feature: ${editingFeature.name}` : 'Edit Feature'}
        subtitle="Changes apply immediately across the workspace and are logged in the Audit Log."
      >
        {editingFeature && (
          <form onSubmit={handleSaveFeatureEdit} className="space-y-3">
            <Input
              label="Feature Name"
              required
              value={editingFeature.name}
              onChange={(e) => setEditingFeature({ ...editingFeature, name: e.target.value })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Category"
                value={editingFeature.category}
                onChange={(e) =>
                  setEditingFeature({ ...editingFeature, category: e.target.value })
                }
              />
              <Select
                label="Status"
                value={editingFeature.status}
                onChange={(e) =>
                  setEditingFeature({
                    ...editingFeature,
                    status: e.target.value as FeatureAvailabilityState,
                  })
                }
                options={[
                  { value: 'available', label: 'Available' },
                  { value: 'limited', label: 'Limited' },
                  { value: 'premium', label: 'Premium / Plan-gated' },
                  { value: 'coming_soon', label: 'Coming Soon' },
                  { value: 'maintenance', label: 'Maintenance' },
                  { value: 'temporarily_unavailable', label: 'Temporarily Unavailable' },
                ]}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Minimum Plan Tier"
                value={editingFeature.requiredTier || ''}
                onChange={(e) =>
                  setEditingFeature({
                    ...editingFeature,
                    requiredTier: (e.target.value || undefined) as SubscriptionTier | undefined,
                  })
                }
                options={[
                  { value: '', label: 'All Plans (Free+)' },
                  ...ORDERED_TIERS.map((tier) => ({ value: tier, label: tier })),
                ]}
              />
              <Select
                label="Availability"
                value={editingFeature.enabled ? 'enabled' : 'disabled'}
                onChange={(e) =>
                  setEditingFeature({
                    ...editingFeature,
                    enabled: e.target.value === 'enabled',
                  })
                }
                options={[
                  { value: 'enabled', label: 'Enabled (Visible)' },
                  { value: 'disabled', label: 'Disabled (Hidden)' },
                ]}
              />
            </div>
            <Input
              label="Status Notice / Reason"
              value={editingFeature.reason}
              onChange={(e) => setEditingFeature({ ...editingFeature, reason: e.target.value })}
              placeholder="Optional note shown to users when limited or in maintenance"
            />
            <TextArea
              label="Description"
              rows={3}
              value={editingFeature.description}
              onChange={(e) =>
                setEditingFeature({ ...editingFeature, description: e.target.value })
              }
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditingFeature(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingFeatureEdit}>
                Save Feature Changes
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
