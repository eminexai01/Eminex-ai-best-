import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import JSZip from 'jszip';
import {
  canAccessFeature,
  CHECKOUT_SUPPORTED_CURRENCIES,
  getAnnualEquivalentUsd,
  getFlutterwavePlanEnvKeys,
  normalizeSubscriptionTier,
  ORDERED_TIERS,
  PLAN_CATALOG,
  PUBLIC_ORDERED_TIERS,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LANGUAGES,
} from '../../shared/entitlements.ts';
import type {
  AccountStatus,
  AdminCustomerDetail,
  AdminCustomerMetrics,
  AdminCustomerSummary,
  FeatureAvailabilityState,
  FeatureStatusItem,
  KnowledgeAttachment,
  KnowledgeCategory,
  KnowledgeItem,
  KnowledgeVisibility,
  ManagedFeatureRecord,
  PaymentRecord,
  PlanEntitlements,
  SiteAsset,
  SiteAssetCategory,
  SiteAssetVisibility,
  SiteConfig,
  SubscriptionRecord,
  SubscriptionStatus,
  SubscriptionTier,
  SupportedCurrencyCode,
  UserRole,
} from '../../shared/types.ts';
import { AIProviderError, getCentralizedApiConfigStatus } from '../ai/provider.ts';
import { researchLatestTaxFromNews } from '../ai/service.ts';
import {
  extractDocumentFromUpload,
  FileValidationError,
  validateImageUpload,
} from '../files/extractor.ts';
import {
  createRateLimiter,
  getClientIp,
  hashToken,
  isValidEmail,
  requireAdmin,
  requireAuth,
  sanitizeText,
  type AuthenticatedRequest,
} from '../security.ts';
import {
  appendAuditLog,
  appendNotification,
  createDefaultManagedFeatures,
  createDefaultSiteConfig,
  findUserById,
  getDbVersion,
  getOrCreateSubscription,
  loadDb,
  reconcileSubscriptionLifecycle,
  saveDb,
  toPublicUser,
  trackAnalyticsEvent,
  UPLOADS_DIR,
  type DatabaseState,
  type StoredUser,
} from '../store.ts';

export const publicAndBillingRouter = Router();
export const adminRouter = Router();

const PAID_CHECKOUT_TIERS: SubscriptionTier[] = [
  'STARTER',
  'GROWTH',
  'PRO',
  'EXPERTISE',
  'ENTERPRISE',
];

const supportLimiter = createRateLimiter({
  windowMs: 60 * 1000 * 5,
  maxRequests: 5,
  keyPrefix: 'support',
});

const billingLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  keyPrefix: 'billing',
});

const currencyLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 45,
  keyPrefix: 'currency',
});

function addCycleDays(fromIso: string, cycle: 'monthly' | 'annual'): string {
  const days = cycle === 'annual' ? 365 : 30;
  return new Date(new Date(fromIso).getTime() + days * 86_400_000).toISOString();
}

function makeInvoiceNumber(txRef: string): string {
  const suffix = txRef.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase();
  return `EMX-INV-${suffix}`;
}

function roundCurrency(amount: number, currency: string): number {
  if (currency === 'JPY') return Math.round(amount);
  return Math.round(amount * 100) / 100;
}

function resolveTransactionTax(
  siteConfig: SiteConfig | undefined,
  baseAmount: number,
  currency: string,
  gatewayStampDuty = 0
): {
  taxRatePercent: number;
  taxLabel: string;
  platformTax: number;
  stampDuty: number;
  applicableTax: number;
} {
  const envRateRaw = process.env.EMINEX_TAX_RATE_PERCENT?.trim();
  let taxRatePercent =
    siteConfig?.taxEnabled === false
      ? 0
      : typeof siteConfig?.taxRatePercent === 'number' && Number.isFinite(siteConfig.taxRatePercent)
      ? Math.min(30, Math.max(0, siteConfig.taxRatePercent))
      : 7.5;

  if (envRateRaw !== undefined && envRateRaw !== '') {
    const parsed = Number(envRateRaw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 30) {
      taxRatePercent = parsed;
    }
  }

  const taxLabel = siteConfig?.taxLabel?.trim() || 'Transaction Tax & VAT';
  const platformTax =
    taxRatePercent > 0 ? roundCurrency(baseAmount * (taxRatePercent / 100), currency) : 0;
  const stampDuty = roundCurrency(Math.max(0, gatewayStampDuty || 0), currency);
  const applicableTax = roundCurrency(platformTax + stampDuty, currency);

  return {
    taxRatePercent,
    taxLabel,
    platformTax,
    stampDuty,
    applicableTax,
  };
}

// =========================================================================
// Live Exchange Rate Utility (Never Hardcoded; 30-Min Cache + 503 on Error)
// =========================================================================
interface ExchangeRateSnapshot {
  base: string;
  rates: Record<string, number>;
  lastUpdated: string;
  provider: string;
  fetchedAtMs: number;
}

const FX_CACHE_TTL_MS = 30 * 60 * 1000;
let fxCache: ExchangeRateSnapshot | null = null;

export function clearExchangeRateCache(): void {
  fxCache = null;
}

export async function getLiveExchangeRates(baseCurrency = 'USD'): Promise<{
  base: string;
  rates: Record<string, number>;
  lastUpdated: string;
  provider: string;
}> {
  const normalizedBase = baseCurrency.trim().toUpperCase();
  const validCodes = SUPPORTED_CURRENCIES.map((c) => c.code as string);
  if (!validCodes.includes(normalizedBase)) {
    throw new Error(`INVALID_CURRENCY:${normalizedBase}`);
  }

  if (!fxCache || Date.now() - fxCache.fetchedAtMs > FX_CACHE_TTL_MS) {
    const feedUrl =
      process.env.EXCHANGE_RATE_API_URL?.trim() || 'https://open.er-api.com/v6/latest/USD';
    let upstreamRes: Response;
    try {
      upstreamRes = await fetch(feedUrl, {
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new Error('FX_UPSTREAM_UNAVAILABLE');
    }

    if (!upstreamRes.ok) {
      throw new Error('FX_UPSTREAM_UNAVAILABLE');
    }

    const payload = (await upstreamRes.json()) as {
      result?: string;
      base_code?: string;
      time_last_update_utc?: string;
      rates?: Record<string, number>;
    };

    if (!payload?.rates || typeof payload.rates !== 'object' || Number(payload.rates.USD ?? 1) <= 0) {
      throw new Error('FX_UPSTREAM_UNAVAILABLE');
    }

    const usdRates: Record<string, number> = { USD: 1 };
    for (const [k, v] of Object.entries(payload.rates)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        usdRates[k.toUpperCase()] = v;
      }
    }

    fxCache = {
      base: (payload.base_code || 'USD').toUpperCase(),
      rates: usdRates,
      lastUpdated: payload.time_last_update_utc || new Date().toISOString(),
      provider: 'open.er-api.com',
      fetchedAtMs: Date.now(),
    };
  }

  if (normalizedBase === fxCache.base) {
    return {
      base: normalizedBase,
      rates: fxCache.rates,
      lastUpdated: fxCache.lastUpdated,
      provider: fxCache.provider,
    };
  }

  const baseFactor = fxCache.rates[normalizedBase];
  if (!baseFactor || baseFactor <= 0) {
    throw new Error(`INVALID_CURRENCY:${normalizedBase}`);
  }

  const rebased: Record<string, number> = {};
  for (const [code, val] of Object.entries(fxCache.rates)) {
    rebased[code] = Number((val / baseFactor).toFixed(8));
  }
  rebased[normalizedBase] = 1;

  return {
    base: normalizedBase,
    rates: rebased,
    lastUpdated: fxCache.lastUpdated,
    provider: fxCache.provider,
  };
}

// =========================================================================
// Modular Payment Provider Layer (Flutterwave Implementation)
// =========================================================================
export interface FeeQuoteResult {
  available: boolean;
  processingFee: number;
  applicableTax: number;
  note: string;
}

export interface CheckoutInitInput {
  txRef: string;
  amount: number;
  currency: string;
  redirectUrl: string;
  customer: { email: string; name: string };
  title: string;
  description: string;
  meta: Record<string, string>;
  paymentPlanId?: string;
}

export interface VerifiedTransactionResult {
  ok: boolean;
  status: string;
  amount: number;
  currency: string;
  txRef: string;
  transactionId?: string;
  customerEmail?: string;
  rawMessage?: string;
}

export interface PaymentProvider {
  readonly id: 'flutterwave';
  isConfigured(): boolean;
  diagnoseKeyFormat(): 'missing' | 'public_key' | 'non_v3_format' | 'v3_secret_format';
  verifyCredentials(forceRefresh?: boolean): Promise<{
    verified: boolean;
    status: 'verified' | 'missing' | 'public_key' | 'non_v3_format' | 'invalid_key' | 'network_error';
    message: string;
  }>;
  queryFee(amount: number, currency: string): Promise<FeeQuoteResult>;
  initializeCheckout(input: CheckoutInitInput): Promise<{
    ok: boolean;
    checkoutUrl?: string;
    error?: string;
    status?: number;
  }>;
  verifyTransaction(params: {
    transactionId?: string | number;
    txRef?: string;
  }): Promise<VerifiedTransactionResult>;
}

class FlutterwavePaymentProvider implements PaymentProvider {
  readonly id = 'flutterwave' as const;
  private verifyCache: {
    checkedAtMs: number;
    keyFingerprint: string;
    result: {
      verified: boolean;
      status: 'verified' | 'missing' | 'public_key' | 'non_v3_format' | 'invalid_key' | 'network_error';
      message: string;
    };
  } | null = null;

  private getSecret(): string {
    return getFlutterwaveSecretClean();
  }

  diagnoseKeyFormat(): 'missing' | 'public_key' | 'non_v3_format' | 'v3_secret_format' {
    const secret = this.getSecret();
    if (!secret) return 'missing';
    if (/^FLWPUBK/i.test(secret)) return 'public_key';
    if (/^FLWSECK/i.test(secret)) return 'v3_secret_format';
    return 'non_v3_format';
  }

  isConfigured(): boolean {
    return Boolean(this.getSecret());
  }

  async verifyCredentials(forceRefresh = false): Promise<{
    verified: boolean;
    status: 'verified' | 'missing' | 'public_key' | 'non_v3_format' | 'invalid_key' | 'network_error';
    message: string;
  }> {
    const format = this.diagnoseKeyFormat();
    if (format === 'missing') {
      return {
        verified: false,
        status: 'missing',
        message: 'FLUTTERWAVE_SECRET_KEY not set',
      };
    }
    if (format === 'public_key') {
      return {
        verified: false,
        status: 'public_key',
        message: 'Public key pasted (need FLWSECK...)',
      };
    }
    if (format === 'non_v3_format') {
      return {
        verified: false,
        status: 'non_v3_format',
        message: 'Non-v3 key format (need FLWSECK...)',
      };
    }

    const secret = this.getSecret();
    const keyFingerprint = crypto.createHash('sha256').update(secret).digest('hex').slice(0, 12);
    if (
      !forceRefresh &&
      this.verifyCache &&
      this.verifyCache.keyFingerprint === keyFingerprint &&
      Date.now() - this.verifyCache.checkedAtMs < 30_000
    ) {
      return this.verifyCache.result;
    }

    try {
      const res = await fetch('https://api.flutterwave.com/v3/transactions/fee?amount=20&currency=USD', {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(8_000),
      });
      const payload = (await res.json().catch(() => ({}))) as { status?: string; message?: string };
      const result =
        res.ok && payload?.status === 'success'
          ? {
              verified: true,
              status: 'verified' as const,
              message: 'Verified active with Flutterwave',
            }
          : res.status === 401
          ? {
              verified: false,
              status: 'invalid_key' as const,
              message: 'Rejected by Flutterwave (401 Invalid key)',
            }
          : {
              verified: false,
              status: 'network_error' as const,
              message: `Gateway check returned ${res.status}`,
            };
      this.verifyCache = { checkedAtMs: Date.now(), keyFingerprint, result };
      return result;
    } catch {
      return {
        verified: false,
        status: 'network_error',
        message: 'Unable to reach Flutterwave right now',
      };
    }
  }

  async queryFee(amount: number, currency: string): Promise<FeeQuoteResult> {
    const secret = this.getSecret();
    if (!secret) {
      return {
        available: false,
        processingFee: 0,
        applicableTax: 0,
        note: 'Gateway fee preview available once Flutterwave is configured.',
      };
    }

    try {
      const url = `https://api.flutterwave.com/v3/transactions/fee?amount=${encodeURIComponent(
        String(amount)
      )}&currency=${encodeURIComponent(currency)}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(10_000),
      });
      const payload = (await res.json()) as {
        status?: string;
        data?: { fee?: number; stamp_duty?: number; flutterwave_fee?: number; merchant_fee?: number };
      };
      if (res.ok && payload?.status === 'success' && payload.data && typeof payload.data.fee === 'number') {
        const processingFee = roundCurrency(Number(payload.data.fee || 0), currency);
        const stampDuty = roundCurrency(Number(payload.data.stamp_duty || 0), currency);
        return {
          available: true,
          processingFee,
          applicableTax: stampDuty,
          note: `Live Flutterwave fee schedule for ${currency}.`,
        };
      }
    } catch {
      // Do not fabricate a static fee if gateway lookup fails
    }

    return {
      available: false,
      processingFee: 0,
      applicableTax: 0,
      note: 'Exact payment processing fee is calculated dynamically on Flutterwave checkout.',
    };
  }

  async initializeCheckout(input: CheckoutInitInput): Promise<{
    ok: boolean;
    checkoutUrl?: string;
    error?: string;
    status?: number;
  }> {
    const secret = this.getSecret();
    const keyFormat = this.diagnoseKeyFormat();
    if (keyFormat === 'public_key') {
      return {
        ok: false,
        status: 401,
        error: 'public_key_used',
      };
    }
    const flwBody: Record<string, unknown> = {
      tx_ref: input.txRef,
      amount: input.amount,
      currency: input.currency,
      redirect_url: input.redirectUrl,
      customer: input.customer,
      customizations: {
        title: input.title,
        description: input.description,
      },
      meta: input.meta,
    };
    if (input.paymentPlanId) {
      flwBody.payment_plan = input.paymentPlanId;
    }

    const flwRes = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(flwBody),
      signal: AbortSignal.timeout(15_000),
    });
    let data: {
      status?: string;
      data?: { link?: string };
      message?: string;
    } = {};
    try {
      data = (await flwRes.json()) as typeof data;
    } catch {
      data = {};
    }
    if (!flwRes.ok || data.status !== 'success' || !data.data?.link) {
      const gatewayMsg = (data.message || 'Gateway rejected checkout initialization').slice(0, 200);
      if (flwRes.status === 401) {
        console.info(
          `[Billing][Flutterwave] Upstream rejected configured secret key (status=401, keyFormat=${keyFormat})`
        );
      } else {
        console.warn(
          `[Billing][Flutterwave] Checkout init failed (status=${flwRes.status}): ${gatewayMsg}`
        );
      }
      return {
        ok: false,
        status: flwRes.status,
        error: gatewayMsg,
      };
    }
    return { ok: true, checkoutUrl: data.data.link };
  }

  async verifyTransaction(params: {
    transactionId?: string | number;
    txRef?: string;
  }): Promise<VerifiedTransactionResult> {
    const secret = this.getSecret();
    const url = params.transactionId
      ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(params.transactionId))}/verify`
      : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
          String(params.txRef || '')
        )}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(15_000),
    });

    const payload = (await res.json()) as {
      status?: string;
      message?: string;
      data?: {
        id?: string | number;
        status?: string;
        amount?: number;
        currency?: string;
        tx_ref?: string;
        customer?: { email?: string };
      };
    };

    return {
      ok: res.ok && payload.status === 'success',
      status: (payload.data?.status || '').toLowerCase(),
      amount: Number(payload.data?.amount ?? 0),
      currency: (payload.data?.currency || '').toUpperCase(),
      txRef: payload.data?.tx_ref || '',
      transactionId: payload.data?.id ? String(payload.data.id) : undefined,
      customerEmail: payload.data?.customer?.email?.toLowerCase(),
      rawMessage: payload.message,
    };
  }
}

const activePaymentProvider: PaymentProvider = new FlutterwavePaymentProvider();

// =========================================================================
// Live Environment-Synced Subscription Plans & Pricing Cache
// =========================================================================
const PLAN_SYNC_CACHE_TTL_MS = 3 * 60 * 1000;
let livePlanCatalogCache: {
  fetchedAtMs: number;
  fingerprint: string;
  catalog: Record<SubscriptionTier, PlanEntitlements>;
  envConfiguredTiers: Set<SubscriptionTier>;
} | null = null;

export function clearLivePlanCache(): void {
  livePlanCatalogCache = null;
}

function getTierEnvAliases(tier: SubscriptionTier): string[] {
  if (tier === 'GROWTH') return ['BUSINESS', 'GROWTH'];
  if (tier === 'EXPERTISE') return ['EXPERTISE', 'PROFESSIONAL'];
  return [tier];
}

function getEnvPlanId(tier: SubscriptionTier, cycle: 'monthly' | 'annual'): string | undefined {
  return getFlutterwavePlanEnvKeys(tier, cycle)
    .map((key) => process.env[key]?.trim())
    .find(Boolean);
}

function parsePriceEnvValue(
  rawValue: string,
  fallbackCurrency = 'USD'
): { amount: number; currency: string } | null {
  const cleaned = rawValue.trim();
  if (!cleaned) return null;

  let detectedCurrency = fallbackCurrency.toUpperCase();
  if (cleaned.includes('₦') || /\bNGN\b/i.test(cleaned)) detectedCurrency = 'NGN';
  else if (/GH₵|\bGHS\b/i.test(cleaned)) detectedCurrency = 'GHS';
  else if (/KSh|\bKES\b/i.test(cleaned)) detectedCurrency = 'KES';
  else if (/\bZAR\b/i.test(cleaned)) detectedCurrency = 'ZAR';
  else if (/£|\bGBP\b/i.test(cleaned)) detectedCurrency = 'GBP';
  else if (/€|\bEUR\b/i.test(cleaned)) detectedCurrency = 'EUR';
  else if (/\bCAD\b/i.test(cleaned)) detectedCurrency = 'CAD';
  else if (/\$|\bUSD\b/i.test(cleaned)) detectedCurrency = 'USD';

  const codeMatch = cleaned.match(/\b([A-Z]{3})\b/i);
  if (codeMatch) {
    const candidate = codeMatch[1].toUpperCase();
    if (SUPPORTED_CURRENCIES.some((c) => c.code === candidate)) {
      detectedCurrency = candidate;
    }
  }

  const numMatch = cleaned.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const amount = Number(numMatch[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { amount, currency: detectedCurrency };
}

function getEnvPriceOverride(
  tier: SubscriptionTier,
  cycle: 'monthly' | 'annual'
): { amount: number; currency: string } | null {
  const cycleUpper = cycle.toUpperCase();
  const aliases = getTierEnvAliases(tier);
  const globalCurrency = process.env.FLW_PLAN_CURRENCY?.trim().toUpperCase() || 'USD';

  for (const alias of aliases) {
    const tierCurrency =
      process.env[`FLW_PRICE_${alias}_CURRENCY`]?.trim().toUpperCase() ||
      process.env[`PLAN_PRICE_${alias}_CURRENCY`]?.trim().toUpperCase() ||
      globalCurrency;
    const keys = [
      `FLW_PRICE_${alias}_${cycleUpper}`,
      `PLAN_PRICE_${alias}_${cycleUpper}`,
      `EMINEX_PRICE_${alias}_${cycleUpper}`,
    ];
    for (const key of keys) {
      const val = process.env[key]?.trim();
      if (val) {
        const parsed = parsePriceEnvValue(val, tierCurrency);
        if (parsed) return parsed;
      }
    }
  }
  return null;
}

function cleanEnvSecretValue(raw: string, varName: string): string {
  if (!raw) return '';
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cleaned = raw
    .trim()
    .replace(new RegExp(`^${escaped}\\s*=\\s*`, 'i'), '')
    .replace(/^['"]|['"]$/g, '')
    .replace(/^bearer\s+/i, '')
    .replace(/^['"]|['"]$/g, '')
    .trim();
  if (/^MY_(FLUTTERWAVE|EMINEX|GEMINI)/i.test(cleaned)) return '';
  return cleaned;
}

export function getUnifiedBillingControlConfig(): {
  configured: boolean;
  activeEnvVar: string | null;
  controlSecret: string;
  flutterwaveSecret: string;
  acceptedSecrets: string[];
  remoteControlUrl: string | null;
} {
  const flwSecret = cleanEnvSecretValue(
    process.env.FLUTTERWAVE_SECRET_KEY || '',
    'FLUTTERWAVE_SECRET_KEY'
  );
  const flwApiAlias = cleanEnvSecretValue(
    process.env.FLUTTERWAVE_API_KEY || '',
    'FLUTTERWAVE_API_KEY'
  );
  const flwDirect = flwSecret || flwApiAlias;
  const controlCandidates: Array<{ name: string; value: string }> = [
    { name: 'FLUTTERWAVE_SECRET_KEY', value: flwSecret },
    { name: 'FLUTTERWAVE_API_KEY', value: flwApiAlias },
    {
      name: 'EMINEX_BILLING_API_KEY',
      value: cleanEnvSecretValue(process.env.EMINEX_BILLING_API_KEY || '', 'EMINEX_BILLING_API_KEY'),
    },
    {
      name: 'EMINEX_SUBSCRIPTION_API_KEY',
      value: cleanEnvSecretValue(
        process.env.EMINEX_SUBSCRIPTION_API_KEY || '',
        'EMINEX_SUBSCRIPTION_API_KEY'
      ),
    },
    {
      name: 'EMINEX_MASTER_API_KEY',
      value: cleanEnvSecretValue(process.env.EMINEX_MASTER_API_KEY || '', 'EMINEX_MASTER_API_KEY'),
    },
  ];
  const activeControl = controlCandidates.find((c) => Boolean(c.value)) || null;
  const acceptedSecrets = Array.from(
    new Set(controlCandidates.map((c) => c.value).filter(Boolean))
  );
  // One single key (FLUTTERWAVE_SECRET_KEY, FLUTTERWAVE_API_KEY, or legacy alias) powers Flutterwave + all subscriptions & billing
  const flutterwaveSecret =
    flwDirect || (activeControl && /^FLWSECK/i.test(activeControl.value) ? activeControl.value : '');
  const controlSecret = activeControl?.value || '';
  const activeEnvVar = activeControl?.name || null;
  const remoteControlUrl = process.env.EMINEX_BILLING_CONTROL_URL?.trim() || null;

  return {
    configured: Boolean(controlSecret),
    activeEnvVar,
    controlSecret,
    flutterwaveSecret,
    acceptedSecrets,
    remoteControlUrl,
  };
}

function getPlanEnvFingerprint(): string {
  const control = getUnifiedBillingControlConfig();
  const parts: string[] = [
    control.flutterwaveSecret ? `flw:${control.flutterwaveSecret.slice(0, 12)}` : 'flw_unset',
    control.configured ? `ctrl:${control.activeEnvVar}` : 'ctrl_unset',
    process.env.FLW_PLAN_CURRENCY?.trim() || '',
  ];
  for (const tier of PAID_CHECKOUT_TIERS) {
    for (const cycle of ['monthly', 'annual'] as const) {
      parts.push(`${tier}:${cycle}:${getEnvPlanId(tier, cycle) || ''}`);
      const override = getEnvPriceOverride(tier, cycle);
      parts.push(override ? `${override.amount}:${override.currency}` : '');
    }
  }
  return parts.join('|');
}

function getFlutterwaveSecretClean(): string {
  return getUnifiedBillingControlConfig().flutterwaveSecret;
}

function matchTierFromFlutterwavePlanName(name: string): SubscriptionTier | null {
  const lower = name.toLowerCase();
  if (lower.includes('enterprise')) return 'ENTERPRISE';
  if (lower.includes('expertise') || lower.includes('professional')) return 'EXPERTISE';
  if (/\bpro\b/.test(lower)) return 'PRO';
  if (lower.includes('business') || lower.includes('growth')) return 'GROWTH';
  if (lower.includes('starter')) return 'STARTER';
  return null;
}

function matchCycleFromFlutterwaveInterval(interval: string, name: string): 'monthly' | 'annual' {
  const combined = `${interval} ${name}`.toLowerCase();
  if (combined.includes('year') || combined.includes('annual')) return 'annual';
  return 'monthly';
}

async function fetchAllFlutterwavePlans(): Promise<
  Array<{ tier: SubscriptionTier; cycle: 'monthly' | 'annual'; planId: string; amount: number; currency: string }>
> {
  const secret = getFlutterwaveSecretClean();
  if (!secret || !/^FLWSECK/i.test(secret)) return [];
  try {
    const matched: Array<{
      tier: SubscriptionTier;
      cycle: 'monthly' | 'annual';
      planId: string;
      amount: number;
      currency: string;
    }> = [];
    let totalPages = 1;
    for (let page = 1; page <= totalPages && page <= 5; page++) {
      const url =
        page === 1
          ? 'https://api.flutterwave.com/v3/payment-plans'
          : `https://api.flutterwave.com/v3/payment-plans?page=${page}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(6_000),
      });
      if (!res.ok) break;
      const payload = (await res.json()) as {
        status?: string;
        meta?: { page_info?: { total_pages?: number } };
        data?: Array<{
          id?: number | string;
          name?: string;
          amount?: number | string;
          interval?: string;
          currency?: string;
          status?: string;
        }>;
      };
      if (payload?.status !== 'success' || !Array.isArray(payload.data)) break;
      const reportedPages = Number(payload.meta?.page_info?.total_pages || 1);
      if (Number.isFinite(reportedPages) && reportedPages > 1) {
        totalPages = Math.min(5, reportedPages);
      }
      for (const item of payload.data) {
        if (item.status && item.status.toLowerCase() !== 'active') continue;
        const tier = matchTierFromFlutterwavePlanName(String(item.name || ''));
        const amount = Number(item.amount);
        if (!tier || !item.id || !Number.isFinite(amount) || amount <= 0) continue;
        const cycle = matchCycleFromFlutterwaveInterval(String(item.interval || ''), String(item.name || ''));
        matched.push({
          tier,
          cycle,
          planId: String(item.id),
          amount,
          currency: (item.currency || 'USD').toUpperCase(),
        });
      }
    }
    return matched;
  } catch {
    return [];
  }
}

async function fetchFlutterwavePlanDetails(
  planId: string
): Promise<{ amount: number; currency: string; name?: string } | null> {
  const secret = getFlutterwaveSecretClean();
  if (!secret || !planId) return null;
  try {
    const res = await fetch(
      `https://api.flutterwave.com/v3/payment-plans/${encodeURIComponent(planId)}`,
      {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(6_000),
      }
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      status?: string;
      data?: { amount?: number | string; currency?: string; name?: string };
    };
    const amount = Number(payload?.data?.amount);
    if (payload?.status !== 'success' || !Number.isFinite(amount) || amount <= 0) {
      return null;
    }
    return {
      amount,
      currency: (payload.data?.currency || 'USD').toUpperCase(),
      name: payload.data?.name,
    };
  } catch {
    return null;
  }
}

export async function resolveLivePlanCatalog(forceRefresh = false): Promise<{
  catalog: Record<SubscriptionTier, PlanEntitlements>;
  envConfiguredTiers: Set<SubscriptionTier>;
}> {
  const fingerprint = getPlanEnvFingerprint();
  if (
    !forceRefresh &&
    livePlanCatalogCache &&
    livePlanCatalogCache.fingerprint === fingerprint &&
    Date.now() - livePlanCatalogCache.fetchedAtMs < PLAN_SYNC_CACHE_TTL_MS
  ) {
    return {
      catalog: livePlanCatalogCache.catalog,
      envConfiguredTiers: livePlanCatalogCache.envConfiguredTiers,
    };
  }

  const catalog = {} as Record<SubscriptionTier, PlanEntitlements>;
  for (const tier of ORDERED_TIERS) {
    const base = PLAN_CATALOG[tier];
    catalog[tier] = {
      ...base,
      allowedLanguages: [...base.allowedLanguages],
      features: { ...base.features },
      highlights: [...base.highlights],
    };
  }

  const envConfiguredTiers = new Set<SubscriptionTier>();
  type ResolvedCyclePrice = {
    tier: SubscriptionTier;
    cycle: 'monthly' | 'annual';
    planId?: string;
    amount: number;
    currency: string;
  };
  const resolvedEntries: ResolvedCyclePrice[] = [];

  // Auto-discover Flutterwave plans via the connected Flutterwave/Control API key
  const autoDiscoveredPlans = await fetchAllFlutterwavePlans();
  const autoMap = new Map<string, (typeof autoDiscoveredPlans)[number]>();
  for (const item of autoDiscoveredPlans) {
    const key = `${item.tier}:${item.cycle}`;
    if (!autoMap.has(key)) autoMap.set(key, item);
  }

  await Promise.all(
    PAID_CHECKOUT_TIERS.flatMap((tier) =>
      (['monthly', 'annual'] as const).map(async (cycle) => {
        const autoMatched = autoMap.get(`${tier}:${cycle}`);
        const planId = getEnvPlanId(tier, cycle) || autoMatched?.planId;
        const priceOverride = getEnvPriceOverride(tier, cycle);
        if (planId || priceOverride) {
          envConfiguredTiers.add(tier);
        }
        if (planId) {
          if (cycle === 'monthly') catalog[tier].envMonthlyPlanId = planId;
          else catalog[tier].envAnnualPlanId = planId;
        }

        const flwDetails =
          getEnvPlanId(tier, cycle)
            ? await fetchFlutterwavePlanDetails(getEnvPlanId(tier, cycle)!)
            : autoMatched
            ? { amount: autoMatched.amount, currency: autoMatched.currency }
            : null;
        const chosen = flwDetails || priceOverride;
        if (chosen && chosen.amount > 0) {
          resolvedEntries.push({
            tier,
            cycle,
            planId,
            amount: chosen.amount,
            currency: chosen.currency,
          });
        }
      })
    )
  );

  let usdRates: Record<string, number> | null = null;
  if (resolvedEntries.some((e) => e.currency !== 'USD')) {
    try {
      const fx = await getLiveExchangeRates('USD');
      usdRates = fx.rates;
    } catch {
      usdRates = null;
    }
  }

  const hasExplicitMonthly = new Set<SubscriptionTier>();
  const hasExplicitAnnual = new Set<SubscriptionTier>();

  for (const entry of resolvedEntries) {
    const plan = catalog[entry.tier];
    plan.syncedFromEnv = true;
    const roundedNative = roundCurrency(entry.amount, entry.currency);
    let usdAmount: number | null = null;
    if (entry.currency === 'USD') {
      usdAmount = roundCurrency(entry.amount, 'USD');
    } else if (usdRates && usdRates[entry.currency] && usdRates[entry.currency] > 0) {
      usdAmount = roundCurrency(entry.amount / usdRates[entry.currency], 'USD');
    }

    if (entry.cycle === 'monthly') {
      hasExplicitMonthly.add(entry.tier);
      plan.nativeMonthlyAmount = roundedNative;
      plan.nativeMonthlyCurrency = entry.currency;
      if (usdAmount !== null) {
        plan.monthlyPriceUsd = usdAmount;
      }
    } else {
      hasExplicitAnnual.add(entry.tier);
      plan.nativeAnnualAmount = roundedNative;
      plan.nativeAnnualCurrency = entry.currency;
      if (usdAmount !== null) {
        plan.annualPriceUsd = usdAmount;
      }
    }
  }

  for (const tier of hasExplicitMonthly) {
    if (!hasExplicitAnnual.has(tier)) {
      const plan = catalog[tier];
      if (typeof plan.monthlyPriceUsd === 'number' && plan.monthlyPriceUsd > 0) {
        plan.annualPriceUsd = roundCurrency(plan.monthlyPriceUsd * 12, 'USD');
      }
      if (typeof plan.nativeMonthlyAmount === 'number' && plan.nativeMonthlyCurrency) {
        plan.nativeAnnualAmount = roundCurrency(
          plan.nativeMonthlyAmount * 12,
          plan.nativeMonthlyCurrency
        );
        plan.nativeAnnualCurrency = plan.nativeMonthlyCurrency;
      }
    }
  }

  livePlanCatalogCache = {
    fetchedAtMs: Date.now(),
    fingerprint,
    catalog,
    envConfiguredTiers,
  };

  return { catalog, envConfiguredTiers };
}

async function resolveEffectiveBillingBase(
  plan: PlanEntitlements,
  billingCycle: 'monthly' | 'annual',
  targetCurrency: SupportedCurrencyCode
): Promise<{
  canonicalUsdPrice: number;
  convertedBaseAmount: number;
  exchangeRate: number;
  rateLastUpdated: string | null;
}> {
  const canonicalUsdPrice =
    billingCycle === 'annual' ? (plan.annualPriceUsd ?? 0) : (plan.monthlyPriceUsd ?? 0);
  const nativeAmount =
    billingCycle === 'annual' ? plan.nativeAnnualAmount : plan.nativeMonthlyAmount;
  const nativeCurrency =
    billingCycle === 'annual' ? plan.nativeAnnualCurrency : plan.nativeMonthlyCurrency;

  if (nativeAmount && nativeAmount > 0 && nativeCurrency === targetCurrency) {
    const convertedBaseAmount = roundCurrency(nativeAmount, targetCurrency);
    if (targetCurrency === 'USD') {
      return {
        canonicalUsdPrice: convertedBaseAmount,
        convertedBaseAmount,
        exchangeRate: 1,
        rateLastUpdated: null,
      };
    }
    try {
      const fx = await getLiveExchangeRates('USD');
      const r = fx.rates[targetCurrency];
      return {
        canonicalUsdPrice,
        convertedBaseAmount,
        exchangeRate:
          r && r > 0
            ? r
            : canonicalUsdPrice > 0
            ? Number((convertedBaseAmount / canonicalUsdPrice).toFixed(6))
            : 1,
        rateLastUpdated: fx.lastUpdated,
      };
    } catch {
      return {
        canonicalUsdPrice,
        convertedBaseAmount,
        exchangeRate:
          canonicalUsdPrice > 0
            ? Number((convertedBaseAmount / canonicalUsdPrice).toFixed(6))
            : 1,
        rateLastUpdated: null,
      };
    }
  }

  if (targetCurrency === 'USD') {
    return {
      canonicalUsdPrice,
      convertedBaseAmount: canonicalUsdPrice,
      exchangeRate: 1,
      rateLastUpdated: null,
    };
  }

  const fx = await getLiveExchangeRates('USD');
  const rate = fx.rates[targetCurrency];
  if (!rate || rate <= 0) {
    throw new Error(`EXCHANGE_RATE_MISSING:${targetCurrency}`);
  }
  return {
    canonicalUsdPrice,
    convertedBaseAmount: roundCurrency(canonicalUsdPrice * rate, targetCurrency),
    exchangeRate: rate,
    rateLastUpdated: fx.lastUpdated,
  };
}

function upsertVerifiedPaymentActivation(
  db: DatabaseState,
  user: StoredUser,
  payment: PaymentRecord,
  flwData: { id?: string | number; customerRef?: string; paymentPlanRef?: string }
): SubscriptionRecord {
  const now = new Date().toISOString();
  payment.status = 'successful';
  payment.webhookVerified = true;
  payment.refundStatus = 'none';
  payment.verifiedAt = payment.verifiedAt || now;
  if (flwData.id) payment.flwTransactionId = String(flwData.id);
  payment.failureReason = undefined;

  const intent = db.paymentIntents.find((p) => p.txRef === payment.txRef);
  if (intent) {
    intent.status = 'verified';
    intent.verifiedAt = payment.verifiedAt;
  }

  const sub = getOrCreateSubscription(db, user, false);
  const renewalBase =
    sub.renewalDate && new Date(sub.renewalDate).getTime() > Date.now()
      ? sub.renewalDate
      : now;

  sub.tier = payment.tier;
  sub.billingCycle = payment.billingCycle;
  sub.status = 'active';
  sub.provider = payment.paymentProvider || 'flutterwave';
  sub.canonicalUsdPrice = payment.canonicalUsdPrice ?? payment.amountUsd;
  sub.transactionCurrency = payment.transactionCurrency || payment.currency || 'USD';
  sub.country = payment.country || user.preferences?.country || 'NG';
  sub.txRef = payment.txRef;
  sub.paymentRef = payment.flwTransactionId;
  if (flwData.customerRef) sub.flwCustomerRef = flwData.customerRef;
  if (flwData.paymentPlanRef) sub.subscriptionRef = flwData.paymentPlanRef;
  sub.startDate = sub.startDate || now;
  sub.renewalDate = addCycleDays(renewalBase, payment.billingCycle);
  sub.gracePeriodEndsAt = undefined;
  sub.cancellationDate = undefined;
  sub.updatedAt = now;

  user.subscriptionTier = payment.tier;
  user.billingCycle = payment.billingCycle;
  user.subscriptionStatus = 'active';

  return sub;
}

// --- Public Health, Plans, Live Currency Rates & Support ---
publicAndBillingRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'eminex-ai' });
});

publicAndBillingRouter.get('/deploy/netlify-drop.zip', async (_req, res) => {
  const fileName = 'eminex-ai-netlify-drop.zip';
  const prebuiltPath = path.resolve(process.cwd(), fileName);
  try {
    let buffer: Buffer;
    if (fs.existsSync(prebuiltPath)) {
      buffer = fs.readFileSync(prebuiltPath);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      if (!fs.existsSync(distDir)) {
        res.status(404).json({ error: 'Compiled build not found.' });
        return;
      }
      const zip = new JSZip();
      addDirectoryToArchive(zip, distDir);
      buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 9 },
      });
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Unable to generate Netlify Drop ZIP.' });
  }
});

publicAndBillingRouter.get('/plans', async (req, res) => {
  const db = loadDb();
  const supportEmail =
    db.siteConfig?.supportEmail?.trim() || process.env.EMINEX_SUPPORT_EMAIL?.trim() || '';
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const { catalog, envConfiguredTiers } = await resolveLivePlanCatalog(forceRefresh);

  const visibleTiers = ORDERED_TIERS.filter(
    (t) => PUBLIC_ORDERED_TIERS.includes(t) || envConfiguredTiers.has(t)
  );

  const apiConfig = getCentralizedApiConfigStatus();
  const billingControl = getUnifiedBillingControlConfig();
  res.json({
    plans: visibleTiers.map((t) => catalog[t]),
    allPlans: ORDERED_TIERS.map((t) => catalog[t]),
    flutterwaveConfigured: activePaymentProvider.isConfigured(),
    checkoutCurrencies: CHECKOUT_SUPPORTED_CURRENCIES,
    supportEmail: supportEmail || null,
    apiArchitecture: {
      mode: apiConfig.architecture,
      configured: apiConfig.configured,
      powersAllSubscriptions: apiConfig.powersAllSubscriptions,
    },
    billingArchitecture: {
      mode: 'unified_billing_control',
      configured: billingControl.configured,
      activeEnvVar: billingControl.activeEnvVar,
      flutterwaveConnected: activePaymentProvider.isConfigured(),
      remoteControlConnected: Boolean(billingControl.remoteControlUrl),
      syncedPlanCount: envConfiguredTiers.size,
    },
  });
});

publicAndBillingRouter.get('/currency/rates', currencyLimiter, async (req, res) => {
  try {
    const base = sanitizeText(req.query.base, 8).toUpperCase() || 'USD';
    const data = await getLiveExchangeRates(base);
    res.json(data);
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('INVALID_CURRENCY:')) {
      res.status(400).json({ error: `Unsupported currency code: ${msg.split(':')[1]}.` });
      return;
    }
    res.status(503).json({
      error: 'Live exchange-rate service is temporarily unavailable. Please try again shortly.',
    });
  }
});

publicAndBillingRouter.post('/support', supportLimiter, (req, res) => {
  const name = sanitizeText(req.body?.name, 120);
  const email = sanitizeText(req.body?.email, 254).toLowerCase();
  const subject = sanitizeText(req.body?.subject, 180);
  const message = sanitizeText(req.body?.message, 3000);

  if (!name || !isValidEmail(email) || !subject || !message) {
    res.status(400).json({ error: 'All support form fields must be completed with a valid email.' });
    return;
  }

  const db = loadDb();
  const ticket = {
    id: crypto.randomUUID(),
    name,
    email,
    subject,
    message,
    status: 'open' as const,
    createdAt: new Date().toISOString(),
  };
  db.supportTickets.unshift(ticket);
  saveDb(db);

  res.status(201).json({
    ok: true,
    ticketId: ticket.id,
    message: 'Your inquiry has been recorded. Our team will review it shortly.',
  });
});

// --- Modular Checkout Quote & Subscription Lifecycle ---
publicAndBillingRouter.get(
  '/billing/fee-quote',
  requireAuth,
  billingLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const tier = normalizeSubscriptionTier(req.query.tier);
      const billingCycle = req.query.billingCycle === 'annual' ? 'annual' : 'monthly';
      const currencyRaw = sanitizeText(req.query.currency, 8).toUpperCase() || 'USD';

      if (!PAID_CHECKOUT_TIERS.includes(tier)) {
        res.status(400).json({ error: 'Select a paid subscription plan for a fee quote.' });
        return;
      }
      if (!CHECKOUT_SUPPORTED_CURRENCIES.includes(currencyRaw as SupportedCurrencyCode)) {
        res.status(400).json({ error: `Unsupported checkout currency (${currencyRaw}).` });
        return;
      }

      const { catalog } = await resolveLivePlanCatalog();
      const plan = catalog[tier];
      const annualEquivalentUsd = getAnnualEquivalentUsd(plan);

      let canonicalUsdPrice = 0;
      let exchangeRate = 1;
      let rateLastUpdated: string | null = null;
      let convertedBaseAmount = 0;

      try {
        const baseResolved = await resolveEffectiveBillingBase(
          plan,
          billingCycle,
          currencyRaw as SupportedCurrencyCode
        );
        canonicalUsdPrice = baseResolved.canonicalUsdPrice;
        convertedBaseAmount = baseResolved.convertedBaseAmount;
        exchangeRate = baseResolved.exchangeRate;
        rateLastUpdated = baseResolved.rateLastUpdated;
      } catch (fxErr: any) {
        if (String(fxErr?.message || '').startsWith('EXCHANGE_RATE_MISSING:')) {
          res.status(400).json({ error: `Exchange rate unavailable for ${currencyRaw}.` });
          return;
        }
        res.status(503).json({
          error: `Live exchange rate unavailable to quote ${currencyRaw}. You may switch to USD checkout or try again shortly.`,
        });
        return;
      }

      const feeQuote = await activePaymentProvider.queryFee(convertedBaseAmount, currencyRaw);
      const db = loadDb();
      const taxInfo = resolveTransactionTax(
        db.siteConfig,
        convertedBaseAmount,
        currencyRaw,
        feeQuote.applicableTax
      );
      const totalPayable = roundCurrency(
        convertedBaseAmount + feeQuote.processingFee + taxInfo.applicableTax,
        currencyRaw
      );

      res.json({
        tier,
        planName: plan.name,
        billingCycle,
        canonicalUsdPrice,
        annualEquivalentUsd,
        annualDiscountPercent: plan.annualDiscountPercent ?? 0,
        currency: currencyRaw,
        exchangeRate,
        rateLastUpdated,
        convertedBaseAmount,
        processingFee: feeQuote.processingFee,
        stampDuty: taxInfo.stampDuty,
        platformTax: taxInfo.platformTax,
        applicableTax: taxInfo.applicableTax,
        taxRatePercent: taxInfo.taxRatePercent,
        taxLabel: taxInfo.taxLabel,
        totalPayable,
        feePreviewAvailable: feeQuote.available,
        feeNote: feeQuote.note,
        paymentProvider: activePaymentProvider.id,
      });
    } catch (err) {
      console.error('Fee quote error:', err);
      res.status(500).json({ error: 'Unable to calculate checkout breakdown.' });
    }
  }
);

publicAndBillingRouter.post(
  '/billing/checkout',
  requireAuth,
  billingLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const tier = normalizeSubscriptionTier(req.body?.tier);
      const billingCycle = req.body?.billingCycle === 'annual' ? 'annual' : 'monthly';
      const currencyRaw = (
        sanitizeText(req.body?.currency, 8).toUpperCase() || 'USD'
      ) as SupportedCurrencyCode;
      const country =
        sanitizeText(req.body?.country, 4).toUpperCase() ||
        req.user?.preferences?.country ||
        'NG';

      if (!PAID_CHECKOUT_TIERS.includes(tier)) {
        res.status(400).json({
          error: 'Please choose a paid subscription tier (Starter, Growth, Pro, Expertise, or Enterprise).',
        });
        return;
      }

      if (!CHECKOUT_SUPPORTED_CURRENCIES.includes(currencyRaw)) {
        res.status(400).json({
          error: `Unsupported checkout currency (${currencyRaw}). Supported checkout currencies: ${CHECKOUT_SUPPORTED_CURRENCIES.join(', ')}.`,
        });
        return;
      }

      const { catalog } = await resolveLivePlanCatalog();
      const plan = catalog[tier];

      let canonicalUsdPrice = 0;
      let convertedBaseAmount = 0;
      let exchangeRate = 1;
      try {
        const baseResolved = await resolveEffectiveBillingBase(plan, billingCycle, currencyRaw);
        canonicalUsdPrice = baseResolved.canonicalUsdPrice;
        convertedBaseAmount = baseResolved.convertedBaseAmount;
        exchangeRate = baseResolved.exchangeRate;
      } catch (fxErr: any) {
        if (String(fxErr?.message || '').startsWith('EXCHANGE_RATE_MISSING:')) {
          res.status(400).json({ error: `Exchange rate unavailable for ${currencyRaw}.` });
          return;
        }
        res.status(503).json({
          error: `Live exchange rate unavailable for ${currencyRaw}. Choose USD or retry in a moment.`,
        });
        return;
      }

      const feeQuote = await activePaymentProvider.queryFee(convertedBaseAmount, currencyRaw);
      const db = loadDb();
      const taxInfo = resolveTransactionTax(
        db.siteConfig,
        convertedBaseAmount,
        currencyRaw,
        feeQuote.applicableTax
      );
      const totalPayable = roundCurrency(
        convertedBaseAmount + feeQuote.processingFee + taxInfo.applicableTax,
        currencyRaw
      );

      const txRef = `EMX-${req.user!.id.slice(0, 8)}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const now = new Date().toISOString();

      const payment: PaymentRecord = {
        id: crypto.randomUUID(),
        userId: req.user!.id,
        txRef,
        tier,
        billingCycle,
        amountUsd: canonicalUsdPrice,
        canonicalUsdPrice,
        transactionCurrency: currencyRaw,
        amountCharged: totalPayable,
        processingFee: feeQuote.processingFee,
        stampDuty: taxInfo.stampDuty,
        platformTax: taxInfo.platformTax,
        applicableTax: taxInfo.applicableTax,
        taxRatePercent: taxInfo.taxRatePercent,
        taxLabel: taxInfo.taxLabel,
        totalPayable,
        paymentProvider: activePaymentProvider.id,
        refundStatus: 'none',
        country,
        currency: currencyRaw,
        status: 'pending',
        webhookVerified: false,
        invoiceNumber: makeInvoiceNumber(txRef),
        createdAt: now,
      };
      db.payments.unshift(payment);
      db.paymentIntents.unshift({
        id: payment.id,
        userId: req.user!.id,
        txRef,
        tier,
        billingCycle,
        amountUsd: canonicalUsdPrice,
        status: 'pending',
        createdAt: now,
      });

      const sub = getOrCreateSubscription(db, req.user!, false);
      if (sub.status === 'free') {
        sub.txRef = txRef;
        sub.updatedAt = now;
      }

      trackAnalyticsEvent(
        db,
        'checkout_initiated',
        req.user!.id,
        {
          tier,
          billingCycle,
          amountUsd: canonicalUsdPrice,
          applicableTax: taxInfo.applicableTax,
          taxRatePercent: taxInfo.taxRatePercent,
          currency: currencyRaw,
          country,
        },
        false
      );
      saveDb(db);

      if (!activePaymentProvider.isConfigured()) {
        res.json({
          configured: false,
          txRef,
          amountUsd: canonicalUsdPrice,
          canonicalUsdPrice,
          convertedBaseAmount,
          exchangeRate,
          processingFee: feeQuote.processingFee,
          stampDuty: taxInfo.stampDuty,
          platformTax: taxInfo.platformTax,
          applicableTax: taxInfo.applicableTax,
          taxRatePercent: taxInfo.taxRatePercent,
          taxLabel: taxInfo.taxLabel,
          totalPayable,
          currency: currencyRaw,
          feeNote: feeQuote.note,
          tier,
          billingCycle,
          message:
            'Flutterwave checkout credentials (FLUTTERWAVE_SECRET_KEY) are not configured in this environment yet. No charge was made, and paid entitlements only activate after server-side Flutterwave verification.',
        });
        return;
      }

      const appUrl = (
        process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host')}`
      ).replace(/\/+$/, '');
      const paymentPlanId =
        (billingCycle === 'annual' ? plan.envAnnualPlanId : plan.envMonthlyPlanId) ||
        getFlutterwavePlanEnvKeys(tier, billingCycle)
          .map((key) => process.env[key]?.trim())
          .find(Boolean);

      let initResult: { ok: boolean; checkoutUrl?: string; error?: string; status?: number };
      try {
        initResult = await activePaymentProvider.initializeCheckout({
          txRef,
          amount: totalPayable,
          currency: currencyRaw,
          redirectUrl: `${appUrl}/?billing=returned&tx_ref=${encodeURIComponent(txRef)}`,
          customer: {
            email: req.user!.email,
            name: req.user!.name,
          },
          title: `Eminex AI — ${plan.name} (${billingCycle})`,
          description: `${plan.summary} [Ref: $${canonicalUsdPrice} USD + ${taxInfo.taxLabel}]`,
          meta: {
            userId: req.user!.id,
            tier,
            billingCycle,
            canonicalUsdPrice: String(canonicalUsdPrice),
            applicableTax: String(taxInfo.applicableTax),
            taxRatePercent: String(taxInfo.taxRatePercent),
            transactionCurrency: currencyRaw,
            country,
          },
          paymentPlanId,
        });
      } catch (networkErr) {
        payment.status = 'failed';
        payment.failureReason = 'Network timeout contacting Flutterwave';
        saveDb(db);
        console.error('Flutterwave checkout network error:', networkErr);
        res.status(502).json({
          error: 'Unable to reach Flutterwave payment gateway right now. Please try again.',
        });
        return;
      }

      if (!initResult.ok || !initResult.checkoutUrl) {
        const rawErr = initResult.error || 'Gateway rejected checkout initialization';
        payment.status = 'failed';
        payment.failureReason = rawErr;
        saveDb(db);
        const lowerErr = rawErr.toLowerCase();
        const keyFormat = activePaymentProvider.diagnoseKeyFormat();
        const isInvalidKey =
          rawErr === 'public_key_used' ||
          initResult.status === 401 ||
          lowerErr.includes('invalid authorization key') ||
          lowerErr.includes('unauthorized');
        let userMessage = `Unable to initialize Flutterwave checkout session (${rawErr}). Please try again.`;
        if (rawErr === 'public_key_used' || keyFormat === 'public_key') {
          userMessage =
            'FLUTTERWAVE_SECRET_KEY contains a Flutterwave Public Key (FLWPUBK...), which cannot initialize payments. Replace it in Settings > Secrets with your Flutterwave v3 Secret Key (starts with FLWSECK_TEST- or FLWSECK-).';
        } else if (isInvalidKey && keyFormat === 'non_v3_format') {
          userMessage =
            'Flutterwave rejected FLUTTERWAVE_SECRET_KEY because it does not match a Flutterwave v3 Secret Key (starts with FLWSECK_TEST- or FLWSECK-). Make sure v3 API keys are selected in Flutterwave Dashboard > Settings > API Keys.';
        } else if (isInvalidKey) {
          userMessage =
            'Flutterwave rejected your FLUTTERWAVE_SECRET_KEY (401 Invalid authorization key). Generate or copy a fresh v3 Secret Key (FLWSECK_TEST-... or FLWSECK-...) from Flutterwave Dashboard > Settings > API Keys, update FLUTTERWAVE_SECRET_KEY in Settings > Secrets, and retry.';
        }
        res.status(502).json({
          error: userMessage,
        });
        return;
      }

      res.json({
        configured: true,
        checkoutUrl: initResult.checkoutUrl,
        txRef,
        amountUsd: canonicalUsdPrice,
        canonicalUsdPrice,
        convertedBaseAmount,
        exchangeRate,
        processingFee: feeQuote.processingFee,
        stampDuty: taxInfo.stampDuty,
        platformTax: taxInfo.platformTax,
        applicableTax: taxInfo.applicableTax,
        taxRatePercent: taxInfo.taxRatePercent,
        taxLabel: taxInfo.taxLabel,
        totalPayable,
        currency: currencyRaw,
        feeNote: feeQuote.note,
        tier,
        billingCycle,
      });
    } catch (err) {
      console.error('Billing checkout error:', err);
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  }
);

// Server-side transaction verification on redirect return or manual check
publicAndBillingRouter.post(
  '/billing/verify',
  requireAuth,
  billingLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const txRef = sanitizeText(req.body?.txRef, 120);
      const transactionId = sanitizeText(req.body?.transactionId, 64);
      if (!txRef && !transactionId) {
        res.status(400).json({ error: 'Transaction reference is required for verification.' });
        return;
      }

      const db = loadDb();
      const payment = db.payments.find(
        (p) =>
          p.userId === req.user!.id &&
          ((txRef && p.txRef === txRef) || (transactionId && p.flwTransactionId === transactionId))
      );

      if (!payment) {
        res.status(404).json({ error: 'Matching payment record was not found for your account.' });
        return;
      }

      const user = findUserById(db, req.user!.id);
      if (!user) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      if (payment.status === 'successful' && payment.webhookVerified) {
        res.json({
          verified: true,
          status: 'successful',
          user: toPublicUser(user),
          subscription: getOrCreateSubscription(db, user, false),
          payment,
        });
        return;
      }

      if (!activePaymentProvider.isConfigured()) {
        res.status(503).json({
          verified: false,
          status: payment.status,
          error:
            'Payment verification gateway is not configured on this server. Subscription remains unchanged.',
        });
        return;
      }

      const verified = await activePaymentProvider.verifyTransaction({
        transactionId: transactionId || undefined,
        txRef: payment.txRef,
      });

      const expectedCurrency = (payment.transactionCurrency || payment.currency || 'USD').toUpperCase();
      const expectedAmount = payment.totalPayable ?? payment.amountCharged ?? payment.amountUsd;

      if (
        verified.ok &&
        verified.status === 'successful' &&
        verified.txRef === payment.txRef &&
        verified.currency === expectedCurrency &&
        verified.amount >= expectedAmount
      ) {
        const sub = upsertVerifiedPaymentActivation(db, user, payment, {
          id: verified.transactionId,
          customerRef: user.email,
        });
        appendNotification(
          db,
          user.id,
          {
            type: 'subscription',
            title: `Upgraded to Eminex ${PLAN_CATALOG[payment.tier].name}`,
            message: `Verified ${payment.billingCycle} subscription (${payment.invoiceNumber}) is now active.`,
          },
          false
        );
        appendAuditLog(
          db,
          {
            actorUserId: user.id,
            actorEmail: user.email,
            event: 'subscription_verified',
            detail: `Verified Flutterwave payment ${payment.txRef} (${expectedAmount} ${expectedCurrency} / $${payment.amountUsd} USD) for ${payment.tier}`,
            ip: getClientIp(req),
          },
          false
        );
        trackAnalyticsEvent(
          db,
          'subscription_activated',
          user.id,
          {
            tier: payment.tier,
            billingCycle: payment.billingCycle,
            amountUsd: payment.amountUsd,
            currency: expectedCurrency,
          },
          false
        );
        saveDb(db, true);

        res.json({
          verified: true,
          status: 'successful',
          user: toPublicUser(user),
          subscription: sub,
          payment,
        });
        return;
      }

      if (verified.status === 'failed' || verified.status === 'cancelled') {
        payment.status = verified.status === 'cancelled' ? 'cancelled' : 'failed';
        payment.failureReason = verified.rawMessage || `Payment ${verified.status}`;
        const intent = db.paymentIntents.find((p) => p.txRef === payment.txRef);
        if (intent) intent.status = 'failed';
        trackAnalyticsEvent(
          db,
          'payment_failed',
          user.id,
          { tier: payment.tier, reason: payment.failureReason },
          false
        );
        saveDb(db);

        res.status(402).json({
          verified: false,
          status: payment.status,
          error: 'Payment was not completed or was declined. No plan upgrade was applied.',
        });
        return;
      }

      res.json({
        verified: false,
        status: 'pending',
        message: 'Payment confirmation is still pending with Flutterwave. Please check again shortly.',
      });
    } catch (err) {
      console.error('Billing verify error:', err);
      res.status(502).json({
        verified: false,
        error: 'Unable to confirm payment status with Flutterwave right now.',
      });
    }
  }
);

// Flutterwave Server-Side Verified Webhook (with strict signature + idempotency + refund handling)
publicAndBillingRouter.post('/billing/webhook/flutterwave', async (req, res) => {
  try {
    const webhookHash =
      process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim() || getUnifiedBillingControlConfig().controlSecret;
    const signature = req.headers['verif-hash'];

    if (!webhookHash || typeof signature !== 'string') {
      res.status(401).json({ error: 'Webhook verification unconfigured or missing signature.' });
      return;
    }

    const a = Buffer.from(signature);
    const b = Buffer.from(webhookHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      const secDb = loadDb();
      appendAuditLog(
        secDb,
        {
          event: 'security_invalid_webhook_signature',
          detail: 'Rejected Flutterwave webhook with invalid verif-hash signature',
          ip: getClientIp(req),
        },
        true
      );
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const eventName = sanitizeText(req.body?.event, 80).toLowerCase() || 'charge.completed';
    const dataObj = req.body?.data || {};
    const txRef = sanitizeText(dataObj?.tx_ref, 120);
    const txId = dataObj?.id ? String(dataObj.id) : '';
    const rawStatus = sanitizeText(dataObj?.status, 40).toLowerCase();

    const db = loadDb();
    const idempotencyKey = `${eventName}:${txId || 'none'}:${txRef || 'none'}:${rawStatus || 'none'}`;
    if (db.processedWebhookEvents.includes(idempotencyKey)) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    // Handle refund events
    if (eventName.includes('refund') || rawStatus === 'refunded') {
      const payment = db.payments.find(
        (p) => (txRef && p.txRef === txRef) || (txId && p.flwTransactionId === txId)
      );
      if (payment) {
        const now = new Date().toISOString();
        payment.status = 'refunded';
        payment.refundStatus = 'refunded';
        const user = findUserById(db, payment.userId);
        if (user) {
          const sub = getOrCreateSubscription(db, user, false);
          sub.tier = 'FREE';
          sub.status = 'cancelled';
          sub.cancellationDate = now;
          sub.updatedAt = now;
          user.subscriptionTier = 'FREE';
          user.subscriptionStatus = 'free';
          appendNotification(
            db,
            user.id,
            {
              type: 'subscription',
              title: 'Payment Refunded & Plan Updated',
              message: `Payment ${payment.invoiceNumber} was refunded; your workspace moved to Free with data preserved.`,
            },
            false
          );
          appendAuditLog(
            db,
            {
              actorUserId: user.id,
              actorEmail: user.email,
              event: 'payment_refunded_webhook',
              detail: `Refund processed for ${payment.txRef} (${payment.invoiceNumber})`,
            },
            false
          );
        }
      }
      db.processedWebhookEvents.unshift(idempotencyKey);
      if (db.processedWebhookEvents.length > 10_000) db.processedWebhookEvents.length = 10_000;
      saveDb(db, true);
      res.status(200).json({ received: true });
      return;
    }

    // Handle subscription cancellation event
    if (eventName === 'subscription.cancelled') {
      const custEmail = sanitizeText(dataObj?.customer?.email, 254).toLowerCase();
      const user = db.users.find((u) => u.email === custEmail);
      if (user) {
        const now = new Date().toISOString();
        const sub = getOrCreateSubscription(db, user, false);
        sub.status = 'cancelled';
        sub.cancellationDate = now;
        sub.updatedAt = now;
        user.subscriptionStatus = 'cancelled';
        appendNotification(
          db,
          user.id,
          {
            type: 'subscription',
            title: 'Subscription Cancelled',
            message: 'Your recurring subscription has been cancelled.',
          },
          false
        );
        appendAuditLog(
          db,
          {
            actorUserId: user.id,
            actorEmail: user.email,
            event: 'subscription_cancelled_webhook',
            detail: `Subscription cancellation received via Flutterwave webhook`,
          },
          false
        );
      }
      db.processedWebhookEvents.unshift(idempotencyKey);
      if (db.processedWebhookEvents.length > 10_000) db.processedWebhookEvents.length = 10_000;
      saveDb(db);
      res.status(200).json({ received: true });
      return;
    }

    if (!txRef || !txId) {
      res.status(200).json({ received: true });
      return;
    }

    if (!activePaymentProvider.isConfigured()) {
      res.status(503).json({ error: 'Flutterwave secret missing.' });
      return;
    }

    const verified = await activePaymentProvider.verifyTransaction({
      transactionId: txId,
      txRef,
    });

    let payment = db.payments.find((p) => p.txRef === txRef);

    // Handle recurring charge webhook where renewal created a new txRef on Flutterwave
    if (!payment && req.body?.meta?.userId && req.body?.meta?.tier) {
      const tier = normalizeSubscriptionTier(req.body.meta.tier);
      if (PAID_CHECKOUT_TIERS.includes(tier)) {
        const metaUser = findUserById(db, String(req.body.meta.userId));
        if (metaUser) {
          const billingCycle = req.body.meta.billingCycle === 'annual' ? 'annual' : 'monthly';
          const { catalog } = await resolveLivePlanCatalog();
          const plan = catalog[tier];
          const expectedUsd = billingCycle === 'annual' ? plan.annualPriceUsd! : plan.monthlyPriceUsd!;
          const txCurr = sanitizeText(req.body?.meta?.transactionCurrency || verified.currency || 'USD', 8).toUpperCase();
          payment = {
            id: crypto.randomUUID(),
            userId: metaUser.id,
            txRef,
            flwTransactionId: txId,
            tier,
            billingCycle,
            amountUsd: expectedUsd,
            canonicalUsdPrice: expectedUsd,
            transactionCurrency: txCurr,
            amountCharged: verified.amount || expectedUsd,
            processingFee: 0,
            applicableTax: 0,
            totalPayable: verified.amount || expectedUsd,
            paymentProvider: activePaymentProvider.id,
            refundStatus: 'none',
            country: sanitizeText(req.body?.meta?.country || metaUser.preferences?.country || 'NG', 4),
            currency: txCurr,
            status: 'pending',
            webhookVerified: false,
            invoiceNumber: makeInvoiceNumber(txRef),
            createdAt: new Date().toISOString(),
          };
          db.payments.unshift(payment);
        }
      }
    }

    if (payment) {
      const user = findUserById(db, payment.userId);
      const expectedCurrency = (payment.transactionCurrency || payment.currency || 'USD').toUpperCase();
      const expectedAmount = payment.totalPayable ?? payment.amountCharged ?? payment.amountUsd;

      if (
        verified.ok &&
        verified.status === 'successful' &&
        verified.txRef === txRef &&
        verified.currency === expectedCurrency &&
        verified.amount >= expectedAmount &&
        user
      ) {
        if (!(payment.status === 'successful' && payment.webhookVerified)) {
          upsertVerifiedPaymentActivation(db, user, payment, {
            id: verified.transactionId || txId,
            customerRef: verified.customerEmail || user.email,
          });
          appendNotification(
            db,
            user.id,
            {
              type: 'subscription',
              title: `Upgraded to Eminex ${PLAN_CATALOG[payment.tier].name}`,
              message: `Your ${payment.billingCycle} subscription is now active (${payment.invoiceNumber}).`,
            },
            false
          );
          appendAuditLog(
            db,
            {
              actorUserId: user.id,
              actorEmail: user.email,
              event: 'subscription_upgraded',
              detail: `Verified Flutterwave webhook payment ${txRef} (${expectedAmount} ${expectedCurrency} / $${payment.amountUsd} USD) for ${payment.tier}`,
            },
            false
          );
          trackAnalyticsEvent(
            db,
            'subscription_activated',
            user.id,
            {
              tier: payment.tier,
              billingCycle: payment.billingCycle,
              amountUsd: payment.amountUsd,
              currency: expectedCurrency,
            },
            false
          );
        }
      } else if (verified.status === 'failed' || rawStatus === 'failed' || rawStatus === 'cancelled') {
        payment.status = rawStatus === 'cancelled' ? 'cancelled' : 'failed';
        payment.failureReason = verified.rawMessage || `Webhook reported ${rawStatus}`;
        const intent = db.paymentIntents.find((p) => p.txRef === txRef);
        if (intent) intent.status = 'failed';

        if (user) {
          const sub = getOrCreateSubscription(db, user, false);
          if (user.subscriptionTier !== 'FREE' && sub.status === 'active') {
            sub.status = 'past_due';
            sub.gracePeriodEndsAt = new Date(Date.now() + 5 * 86_400_000).toISOString();
            sub.updatedAt = new Date().toISOString();
            user.subscriptionStatus = 'past_due';
            appendNotification(
              db,
              user.id,
              {
                type: 'subscription',
                title: 'Payment Failed — Action Needed',
                message: 'Your latest subscription charge failed. Update billing within 5 days to avoid downgrade.',
              },
              false
            );
          }
          appendAuditLog(
            db,
            {
              actorUserId: user.id,
              actorEmail: user.email,
              event: 'payment_failed_webhook',
              detail: `Flutterwave payment ${txRef} did not succeed (${payment.failureReason})`,
            },
            false
          );
          trackAnalyticsEvent(db, 'payment_failed', user.id, { tier: payment.tier }, false);
        }
      }
    }

    db.processedWebhookEvents.unshift(idempotencyKey);
    if (db.processedWebhookEvents.length > 10_000) {
      db.processedWebhookEvents.length = 10_000;
    }
    saveDb(db, true);

    res.status(200).json({ received: true });
  } catch (err) {
    console.error('Webhook processing error:', err);
    res.status(500).json({ error: 'Webhook error' });
  }
});

// Centralized Feature Availability Registry (live admin-managed overrides + server health & tier gating)
function ensureManagedFeatures(db: DatabaseState): ManagedFeatureRecord[] {
  if (!Array.isArray(db.managedFeatures) || db.managedFeatures.length === 0) {
    db.managedFeatures = createDefaultManagedFeatures();
    saveDb(db);
  }
  return db.managedFeatures;
}

const VALID_FEATURE_STATUSES: FeatureAvailabilityState[] = [
  'available',
  'limited',
  'premium',
  'temporarily_unavailable',
  'maintenance',
  'coming_soon',
];

function slugifyFeatureId(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

publicAndBillingRouter.get('/features/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = req.user!;
  const tier = user.subscriptionTier;
  const geminiConfigured = getCentralizedApiConfigStatus().configured;
  const flwConfigured = activePaymentProvider.isConfigured();
  const tierRank = (t?: SubscriptionTier) => (t ? ORDERED_TIERS.indexOf(t) : 0);

  const managed = ensureManagedFeatures(db);
  const features: FeatureStatusItem[] = managed.map((item) => {
    let status: FeatureAvailabilityState = item.status;
    let reason: string | undefined = item.reason?.trim() || undefined;
    const requiredTier = item.requiredTier;

    if (!item.enabled) {
      status = 'temporarily_unavailable';
      reason = reason || 'Disabled by administrator';
    } else if (status === 'maintenance' || status === 'coming_soon' || status === 'temporarily_unavailable') {
      // Preserve explicit admin status and notice
    } else if (item.isCore) {
      if (item.id === 'counselor') {
        if (!geminiConfigured) {
          status = 'temporarily_unavailable';
          reason = 'AI service key not configured on server';
        } else if (status === 'available' && tier === 'FREE') {
          status = 'limited';
          reason = reason || 'Up to 15 AI requests/day on Free plan';
        }
      } else if (item.id === 'diagnosis' || item.id === 'strategy') {
        if (!geminiConfigured) {
          status = 'temporarily_unavailable';
          reason = 'AI service key not configured on server';
        }
      } else if (item.id === 'visuals') {
        if (!geminiConfigured) {
          status = 'temporarily_unavailable';
          reason = 'AI service key not configured on server';
        } else if (!canAccessFeature(tier, 'visualStudio')) {
          status = 'premium';
          reason = reason || 'Requires Starter plan or higher';
        } else {
          status = 'available';
          reason = undefined;
        }
      } else if (item.id === 'workbenches') {
        if (!canAccessFeature(tier, 'workbenches')) {
          status = 'premium';
          reason = reason || 'Requires Starter plan or higher';
        } else {
          status = 'available';
          reason = undefined;
        }
      } else if (item.id === 'market') {
        if (!canAccessFeature(tier, 'marketIntelligence')) {
          status = 'premium';
          reason = reason || 'Requires Growth plan or higher';
        } else {
          status = 'available';
          reason = undefined;
        }
      } else if (item.id === 'documents') {
        if (!canAccessFeature(tier, 'documentIntelligence')) {
          status = 'premium';
          reason = reason || 'Requires Pro plan or higher';
        } else {
          status = 'available';
          reason = undefined;
        }
      } else if (item.id === 'billing') {
        if (!flwConfigured) {
          status = 'temporarily_unavailable';
          reason = 'Payment gateway credentials pending configuration';
        }
      }
    } else if (requiredTier && tierRank(tier) < tierRank(requiredTier)) {
      status = 'premium';
      reason = reason || `Requires ${requiredTier} plan or higher`;
    }

    return {
      id: item.id,
      name: item.name,
      description: item.description,
      category: item.category,
      section: item.section,
      status,
      reason,
      requiredTier,
      enabled: item.enabled,
      isCore: item.isCore,
      updatedAt: item.updatedAt,
    };
  });

  res.json({ features });
});

// Customer Billing History, Cancel & Safe Downgrade
publicAndBillingRouter.get('/billing/history', requireAuth, async (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = findUserById(db, req.user!.id) || req.user!;
  if (reconcileSubscriptionLifecycle(db, user)) {
    saveDb(db);
  }
  const subscription = getOrCreateSubscription(db, user, false);
  const payments = db.payments
    .filter((p) => p.userId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const { catalog } = await resolveLivePlanCatalog();

  res.json({
    subscription,
    payments,
    entitlements: catalog[user.subscriptionTier] ?? PLAN_CATALOG[user.subscriptionTier],
  });
});

publicAndBillingRouter.post('/billing/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = findUserById(db, req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  if (user.subscriptionTier === 'FREE') {
    res.status(400).json({ error: 'You are already on the Free plan.' });
    return;
  }

  const now = new Date().toISOString();
  const sub = getOrCreateSubscription(db, user, false);
  sub.status = 'cancelled';
  sub.cancellationDate = now;
  sub.updatedAt = now;
  user.subscriptionStatus = 'cancelled';

  appendNotification(
    db,
    user.id,
    {
      type: 'subscription',
      title: 'Auto-Renewal Cancelled',
      message: sub.renewalDate
        ? `Your ${PLAN_CATALOG[user.subscriptionTier].name} plan will not renew after ${new Date(
            sub.renewalDate
          ).toLocaleDateString()}.`
        : 'Your subscription renewal has been cancelled.',
    },
    false
  );
  appendAuditLog(
    db,
    {
      actorUserId: user.id,
      actorEmail: user.email,
      event: 'subscription_cancelled',
      detail: `Customer cancelled auto-renewal for ${user.subscriptionTier}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db);

  res.json({
    user: toPublicUser(user),
    subscription: sub,
    message: 'Subscription renewal cancelled.',
  });
});

publicAndBillingRouter.post('/billing/downgrade', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = findUserById(db, req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const now = new Date().toISOString();
  const previousTier = user.subscriptionTier;
  const sub = getOrCreateSubscription(db, user, false);

  user.subscriptionTier = 'FREE';
  user.subscriptionStatus = 'free';
  user.billingCycle = 'monthly';

  sub.tier = 'FREE';
  sub.status = 'free';
  sub.billingCycle = 'monthly';
  sub.cancellationDate = now;
  sub.renewalDate = undefined;
  sub.updatedAt = now;

  appendNotification(
    db,
    user.id,
    {
      type: 'subscription',
      title: 'Switched to Free Plan',
      message: `Your workspace moved from ${previousTier} to Free. Your saved data remains intact.`,
    },
    false
  );
  appendAuditLog(
    db,
    {
      actorUserId: user.id,
      actorEmail: user.email,
      event: 'subscription_downgraded',
      detail: `Customer downgraded from ${previousTier} to FREE`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db);

  res.json({
    user: toPublicUser(user),
    subscription: sub,
    message: 'Downgraded to the Free plan.',
  });
});

// --- Admin Endpoints (Strict Server-Side RBAC + Cached Real Aggregations) ---
adminRouter.use(requireAuth, requireAdmin);

const adminLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
  keyPrefix: 'admin',
});
adminRouter.use(adminLimiter);

let metricsCache: { key: string; metrics: AdminCustomerMetrics } | null = null;

function isProfileCompleted(p: DatabaseState['businessProfiles'][number] | undefined): boolean {
  if (!p) return false;
  return Boolean(
    p.companyName.trim() && (p.industry.trim() || p.businessModel.trim() || p.description.trim())
  );
}

export function computeAdminMetrics(
  db: DatabaseState,
  range: '7d' | '30d' | '90d' | 'all' = '30d'
): AdminCustomerMetrics {
  const cacheKey = `${getDbVersion()}:${range}`;
  if (metricsCache && metricsCache.key === cacheKey) {
    return metricsCache.metrics;
  }

  const now = Date.now();
  const dayStartMs = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const ms7d = now - 7 * 86_400_000;
  const ms14d = now - 14 * 86_400_000;
  const ms30d = now - 30 * 86_400_000;
  const ms24h = now - 86_400_000;
  const rangeStartMs =
    range === '7d' ? ms7d : range === '30d' ? ms30d : range === '90d' ? now - 90 * 86_400_000 : 0;

  const tierCounts: Record<SubscriptionTier, number> = {
    FREE: 0,
    STARTER: 0,
    GROWTH: 0,
    PRO: 0,
    EXPERTISE: 0,
    ENTERPRISE: 0,
  };
  const revenueByPlan: Record<SubscriptionTier, number> = {
    FREE: 0,
    STARTER: 0,
    GROWTH: 0,
    PRO: 0,
    EXPERTISE: 0,
    ENTERPRISE: 0,
  };
  const statusCounts: Record<SubscriptionStatus, number> = {
    free: 0,
    pending: 0,
    active: 0,
    past_due: 0,
    failed: 0,
    cancelled: 0,
    expired: 0,
  };

  const languageDistribution: Record<string, number> = {};
  const currencyDistribution: Record<string, number> = {};
  const countryDistribution: Record<string, number> = {};

  let newToday = 0;
  let newThisWeek = 0;
  let newThisMonth = 0;
  let activeLast7d = 0;
  let inactiveOver14d = 0;
  let returningCustomers = 0;
  let deactivated = 0;
  let freeUsers = 0;
  let paidUsers = 0;
  let totalLoginsRecorded = 0;
  let monthlyCycleCount = 0;
  let annualCycleCount = 0;
  let cohortEligible7d = 0;
  let cohortRetained7d = 0;

  const dauUsers = new Set<string>();
  const wauUsers = new Set<string>();
  const mauUsers = new Set<string>();

  for (const u of db.users) {
    const tier = normalizeSubscriptionTier(u.subscriptionTier);
    tierCounts[tier] = (tierCounts[tier] || 0) + 1;
    const status = u.subscriptionStatus || (tier === 'FREE' ? 'free' : 'active');
    statusCounts[status] = (statusCounts[status] || 0) + 1;

    const lang = u.preferences?.language || 'en';
    const curr = u.preferences?.preferredCurrency || 'USD';
    const ctry = u.preferences?.country || 'NG';
    languageDistribution[lang] = (languageDistribution[lang] || 0) + 1;
    currencyDistribution[curr] = (currencyDistribution[curr] || 0) + 1;
    countryDistribution[ctry] = (countryDistribution[ctry] || 0) + 1;

    if (tier === 'FREE') freeUsers += 1;
    else paidUsers += 1;

    if (u.accountStatus === 'deactivated') deactivated += 1;
    if ((u.loginCount ?? 0) > 1) returningCustomers += 1;
    totalLoginsRecorded += u.loginCount ?? 0;

    if (u.billingCycle === 'annual') annualCycleCount += 1;
    else monthlyCycleCount += 1;

    const createdMs = new Date(u.createdAt).getTime();
    const activeMs = new Date(u.lastActiveAt || u.lastLoginAt || u.createdAt).getTime();

    if (createdMs >= dayStartMs) newToday += 1;
    if (createdMs >= ms7d) newThisWeek += 1;
    if (createdMs >= ms30d) newThisMonth += 1;

    if (activeMs >= ms7d) activeLast7d += 1;
    if (activeMs < ms14d) inactiveOver14d += 1;

    if (activeMs >= ms24h) dauUsers.add(u.id);
    if (activeMs >= ms7d) wauUsers.add(u.id);
    if (activeMs >= ms30d) mauUsers.add(u.id);

    if (createdMs <= ms7d) {
      cohortEligible7d += 1;
      if (activeMs >= ms7d) cohortRetained7d += 1;
    }
  }

  let sessionsInRange = 0;
  for (const ev of db.analyticsEvents) {
    const evMs = new Date(ev.createdAt).getTime();
    if (ev.userId) {
      if (evMs >= ms24h) dauUsers.add(ev.userId);
      if (evMs >= ms7d) wauUsers.add(ev.userId);
      if (evMs >= ms30d) mauUsers.add(ev.userId);
    }
    if (ev.event === 'session_started' && evMs >= rangeStartMs) {
      sessionsInRange += 1;
    }
  }

  const featureUsage: Record<string, number> = {};
  let aiRequestsInRange = 0;
  for (const usage of db.aiUsage) {
    featureUsage[usage.feature] = (featureUsage[usage.feature] || 0) + 1;
    const uMs = new Date(usage.createdAt).getTime();
    if (uMs >= rangeStartMs) aiRequestsInRange += 1;
    if (uMs >= ms24h) dauUsers.add(usage.userId);
    if (uMs >= ms7d) wauUsers.add(usage.userId);
    if (uMs >= ms30d) mauUsers.add(usage.userId);
  }

  // Verified payments & revenue strictly computed from verified Flutterwave transactions
  let totalVerifiedRevenueUsd = 0;
  let verifiedPaymentsCount = 0;
  let failedPaymentsCount = 0;
  let pendingPaymentsCount = 0;
  let refundedPaymentsCount = 0;
  const revenueByCurrency: Record<string, number> = {};
  const revenueByCountry: Record<string, number> = {};
  const usersWithVerifiedPayments = new Set<string>();
  const userCountryMap = new Map(db.users.map((u) => [u.id, u.preferences?.country || 'NG']));

  for (const p of db.payments) {
    if (p.status === 'successful' && p.webhookVerified) {
      verifiedPaymentsCount += 1;
      const usdVal = p.canonicalUsdPrice ?? p.amountUsd;
      totalVerifiedRevenueUsd += usdVal;
      usersWithVerifiedPayments.add(p.userId);

      const pTier = normalizeSubscriptionTier(p.tier);
      revenueByPlan[pTier] = Math.round(((revenueByPlan[pTier] || 0) + usdVal) * 100) / 100;
      const txCurr = (p.transactionCurrency || p.currency || 'USD').toUpperCase();
      revenueByCurrency[txCurr] = Math.round(((revenueByCurrency[txCurr] || 0) + usdVal) * 100) / 100;
      const ctry = (p.country || userCountryMap.get(p.userId) || 'NG').toUpperCase();
      revenueByCountry[ctry] = Math.round(((revenueByCountry[ctry] || 0) + usdVal) * 100) / 100;
    } else if (p.status === 'refunded' || p.refundStatus === 'refunded') {
      refundedPaymentsCount += 1;
    } else if (p.status === 'failed' || p.status === 'cancelled') {
      failedPaymentsCount += 1;
    } else if (p.status === 'pending') {
      pendingPaymentsCount += 1;
    }
  }

  let verifiedMrrUsd = 0;
  let cancelledSubscriptionsCount = 0;
  let pastDueSubscriptionsCount = 0;

  for (const s of db.subscriptions) {
    if (s.status === 'cancelled') cancelledSubscriptionsCount += 1;
    if (s.status === 'past_due') pastDueSubscriptionsCount += 1;
    const sTier = normalizeSubscriptionTier(s.tier);
    if (
      (s.status === 'active' || s.status === 'past_due') &&
      sTier !== 'FREE' &&
      usersWithVerifiedPayments.has(s.userId)
    ) {
      const plan = PLAN_CATALOG[sTier];
      if (plan.monthlyPriceUsd) {
        verifiedMrrUsd +=
          s.billingCycle === 'annual' && plan.annualPriceUsd
            ? plan.annualPriceUsd / 12
            : plan.monthlyPriceUsd;
      }
    }
  }

  let securityEventsCount = 0;
  let failedPaymentEventsCount = 0;
  let rateLimitEventsCount = 0;
  let recentSecurityEventsCount7d = 0;
  for (const log of db.auditLogs) {
    const ev = log.event.toLowerCase();
    const isSec =
      ev.includes('security') ||
      ev.includes('invalid') ||
      ev.includes('failed') ||
      ev.includes('admin_') ||
      ev.includes('password_');
    if (isSec) {
      securityEventsCount += 1;
      if (new Date(log.createdAt).getTime() >= ms7d) recentSecurityEventsCount7d += 1;
    }
    if (ev.includes('payment_failed')) failedPaymentEventsCount += 1;
    if (ev.includes('rate_limit')) rateLimitEventsCount += 1;
  }

  verifiedMrrUsd = Math.round(verifiedMrrUsd * 100) / 100;
  const verifiedArrUsd = Math.round(verifiedMrrUsd * 12 * 100) / 100;
  const completedBusinessProfiles = db.businessProfiles.filter(isProfileCompleted).length;
  const freeToPaidConversionPercent =
    db.users.length > 0 ? Math.round((paidUsers / db.users.length) * 1000) / 10 : 0;
  const retentionRate7dPercent =
    cohortEligible7d > 0 ? Math.round((cohortRetained7d / cohortEligible7d) * 1000) / 10 : null;

  const metrics: AdminCustomerMetrics = {
    range,
    customers: {
      total: db.users.length,
      newToday,
      newThisWeek,
      newThisMonth,
      activeLast7d,
      inactiveOver14d,
      returningCustomers,
      deactivated,
      freeUsers,
      paidUsers,
      totalBusinessProfiles: db.businessProfiles.length,
      completedBusinessProfiles,
    },
    engagement: {
      dau: dauUsers.size,
      wau: wauUsers.size,
      mau: mauUsers.size,
      totalLoginsRecorded,
      sessionsInRange,
      totalConversations: db.conversations.length,
      totalMessages: db.messages.length,
      totalAiRequests: db.aiUsage.length,
      aiRequestsInRange,
      totalStrategies: db.strategies.length,
      totalActionPlans: db.actionPlans.length,
      totalDiagnoses: db.diagnoses.length,
      totalGoals: db.goals.length,
      totalDocuments: db.documents.length,
      retentionRate7dPercent,
      featureUsage,
    },
    subscriptionsAndRevenue: {
      tierCounts,
      statusCounts,
      billingCycleCounts: { monthly: monthlyCycleCount, annual: annualCycleCount },
      freeToPaidConversionPercent,
      verifiedMrrUsd,
      verifiedArrUsd,
      totalVerifiedRevenueUsd: Math.round(totalVerifiedRevenueUsd * 100) / 100,
      verifiedPaymentsCount,
      failedPaymentsCount,
      pendingPaymentsCount,
      refundedPaymentsCount,
      cancelledSubscriptionsCount,
      pastDueSubscriptionsCount,
      revenueByPlan,
      revenueByCurrency,
      revenueByCountry,
    },
    localization: {
      languageDistribution,
      currencyDistribution,
      countryDistribution,
    },
    security: {
      securityEventsCount,
      failedPaymentEventsCount,
      rateLimitEventsCount,
      recentSecurityEventsCount7d,
    },
    openSupportTickets: db.supportTickets.filter((t) => t.status === 'open').length,
  };

  metricsCache = { key: cacheKey, metrics };
  return metrics;
}

adminRouter.get('/metrics', (req: AuthenticatedRequest, res) => {
  const rawRange = String(req.query.range || '30d');
  const range = (['7d', '30d', '90d', 'all'].includes(rawRange) ? rawRange : '30d') as
    | '7d'
    | '30d'
    | '90d'
    | 'all';
  const db = loadDb();
  res.json(computeAdminMetrics(db, range));
});

adminRouter.get('/customers', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const search = sanitizeText(req.query.search, 120).toLowerCase();
  const tierFilter = sanitizeText(req.query.tier, 24).toUpperCase();
  const statusFilter = sanitizeText(req.query.status, 24).toLowerCase();
  const accountStatusFilter = sanitizeText(req.query.accountStatus, 24).toLowerCase();
  const sortField = String(req.query.sort || 'createdAt');
  const order = req.query.order === 'asc' ? 1 : -1;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(5, Number(req.query.limit) || 20));

  // Build quick per-user aggregation maps in single pass
  const profileMap = new Map(db.businessProfiles.map((p) => [p.userId, p]));
  const subMap = new Map(db.subscriptions.map((s) => [s.userId, s]));
  const usageCounts = new Map<string, AdminCustomerSummary['usage']>();
  const paidTotals = new Map<string, number>();

  const ensureUsage = (uid: string) => {
    let u = usageCounts.get(uid);
    if (!u) {
      u = { aiRequests: 0, conversations: 0, strategies: 0, actionPlans: 0, goals: 0, diagnoses: 0, documents: 0 };
      usageCounts.set(uid, u);
    }
    return u;
  };

  for (const r of db.aiUsage) ensureUsage(r.userId).aiRequests += 1;
  for (const c of db.conversations) ensureUsage(c.userId).conversations += 1;
  for (const s of db.strategies) ensureUsage(s.userId).strategies += 1;
  for (const a of db.actionPlans) ensureUsage(a.userId).actionPlans += 1;
  for (const g of db.goals) ensureUsage(g.userId).goals += 1;
  for (const d of db.diagnoses) ensureUsage(d.userId).diagnoses += 1;
  for (const d of db.documents) ensureUsage(d.userId).documents += 1;
  for (const p of db.payments) {
    if (p.status === 'successful' && p.webhookVerified) {
      paidTotals.set(p.userId, (paidTotals.get(p.userId) || 0) + p.amountUsd);
    }
  }

  let summaries: AdminCustomerSummary[] = db.users.map((u) => {
    const profile = profileMap.get(u.id);
    return {
      user: toPublicUser(u),
      companyName: profile?.companyName || '',
      industry: profile?.industry || '',
      profileCompleted: isProfileCompleted(profile),
      subscription: subMap.get(u.id) || null,
      usage: ensureUsage(u.id),
      totalVerifiedPaidUsd: Math.round((paidTotals.get(u.id) || 0) * 100) / 100,
    };
  });

  if (search) {
    summaries = summaries.filter(
      (s) =>
        s.user.name.toLowerCase().includes(search) ||
        s.user.email.toLowerCase().includes(search) ||
        s.companyName.toLowerCase().includes(search) ||
        s.industry.toLowerCase().includes(search)
    );
  }
  if (tierFilter && tierFilter !== 'ALL') {
    summaries = summaries.filter((s) => s.user.subscriptionTier === tierFilter);
  }
  if (statusFilter && statusFilter !== 'all') {
    summaries = summaries.filter((s) => s.user.subscriptionStatus === statusFilter);
  }
  if (accountStatusFilter && accountStatusFilter !== 'all') {
    summaries = summaries.filter((s) => s.user.accountStatus === accountStatusFilter);
  }

  summaries.sort((a, b) => {
    if (sortField === 'name') {
      return a.user.name.localeCompare(b.user.name) * order;
    }
    if (sortField === 'aiRequests') {
      return (a.usage.aiRequests - b.usage.aiRequests) * order;
    }
    if (sortField === 'lastActiveAt') {
      const aT = new Date(a.user.lastActiveAt || a.user.createdAt).getTime();
      const bT = new Date(b.user.lastActiveAt || b.user.createdAt).getTime();
      return (aT - bT) * order;
    }
    const aC = new Date(a.user.createdAt).getTime();
    const bC = new Date(b.user.createdAt).getTime();
    return (aC - bC) * order;
  });

  const total = summaries.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;

  res.json({
    customers: summaries.slice(start, start + limit),
    total,
    page: safePage,
    limit,
    totalPages,
  });
});

adminRouter.get('/customers/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const target = findUserById(db, req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const profile = db.businessProfiles.find((p) => p.userId === target.id) || null;
  const subscription = getOrCreateSubscription(db, target, false);
  const payments = db.payments
    .filter((p) => p.userId === target.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const recentActivity = db.auditLogs
    .filter((l) => l.actorUserId === target.id || l.actorEmail === target.email)
    .slice(0, 20)
    .map((l) => ({
      id: l.id,
      event: l.event,
      detail: l.detail,
      createdAt: l.createdAt,
    }));

  const detail: AdminCustomerDetail = {
    user: toPublicUser(target),
    profile,
    subscription,
    payments,
    usage: {
      aiRequests: db.aiUsage.filter((x) => x.userId === target.id).length,
      conversations: db.conversations.filter((x) => x.userId === target.id).length,
      strategies: db.strategies.filter((x) => x.userId === target.id).length,
      actionPlans: db.actionPlans.filter((x) => x.userId === target.id).length,
      goals: db.goals.filter((x) => x.userId === target.id).length,
      diagnoses: db.diagnoses.filter((x) => x.userId === target.id).length,
      documents: db.documents.filter((x) => x.userId === target.id).length,
    },
    recentActivity,
  };

  res.json(detail);
});

adminRouter.get('/overview', async (req: AuthenticatedRequest, res) => {
  const rawRange = String(req.query.range || '30d');
  const range = (['7d', '30d', '90d', 'all'].includes(rawRange) ? rawRange : '30d') as
    | '7d'
    | '30d'
    | '90d'
    | 'all';
  const db = loadDb();
  const metrics = computeAdminMetrics(db, range);
  const flwCheck = await activePaymentProvider.verifyCredentials(false);

  const apiConfig = getCentralizedApiConfigStatus();
  const billingControl = getUnifiedBillingControlConfig();
  res.json({
    metrics,
    supportTickets: db.supportTickets.slice(0, 100),
    auditLogs: db.auditLogs.slice(0, 150),
    recentPayments: db.payments.slice(0, 100),
    systemHealth: {
      geminiConfigured: apiConfig.configured,
      centralizedApiArchitecture: apiConfig.architecture,
      billingControlConfigured: billingControl.configured,
      billingControlEnvVar: billingControl.activeEnvVar,
      remoteBillingControlConfigured: Boolean(billingControl.remoteControlUrl),
      flutterwaveConfigured: activePaymentProvider.isConfigured(),
      flutterwaveKeyFormat: activePaymentProvider.diagnoseKeyFormat(),
      flutterwaveVerified: flwCheck.verified,
      flutterwaveStatusText: flwCheck.message,
      webhookHashConfigured: Boolean(
        process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim() || billingControl.configured
      ),
      sessionSecretEnvConfigured: Boolean(process.env.SESSION_SECRET?.trim()),
      adminPasscodeConfigured: Boolean(process.env.EMINEX_ADMIN_PASSCODE?.trim()),
      emailDeliveryConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
      activeUsersCount: db.users.filter((u) => u.accountStatus === 'active').length,
      totalAuditEvents: db.auditLogs.length,
      openFeedbackCount: db.feedbackItems.filter((f) => f.status !== 'resolved' && f.status !== 'closed').length,
    },
  });
});

adminRouter.post('/billing/verify-flutterwave', async (_req: AuthenticatedRequest, res) => {
  const flwCheck = await activePaymentProvider.verifyCredentials(true);
  res.json(flwCheck);
});

const ZIP_EXCLUDED_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'dev-dist',
  '.data',
  '.aistudio',
  '.netlify',
  '919d98b28c14cb65255d233bb6331d0d44435fa862834b9360fdd1aa58a7c85c',
]);

function addDirectoryToArchive(
  zip: JSZip,
  rootDir: string,
  relPrefix = '',
  filterFn?: (name: string) => boolean
) {
  if (!fs.existsSync(rootDir)) return;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (filterFn && !filterFn(entry.name)) continue;
    const absPath = path.join(rootDir, entry.name);
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      addDirectoryToArchive(zip, absPath, relPath, filterFn);
    } else if (entry.isFile()) {
      zip.file(relPath, fs.readFileSync(absPath));
    }
  }
}

adminRouter.get('/deploy/zip', async (req: AuthenticatedRequest, res) => {
  const kind = req.query.type === 'netlify-drop' ? 'netlify-drop' : 'project';
  const fileName =
    kind === 'netlify-drop' ? 'eminex-ai-netlify-drop.zip' : 'eminex-ai-project.zip';
  const prebuiltPath = path.resolve(process.cwd(), fileName);

  try {
    let buffer: Buffer;
    if (fs.existsSync(prebuiltPath)) {
      buffer = fs.readFileSync(prebuiltPath);
    } else {
      const zip = new JSZip();
      if (kind === 'netlify-drop') {
        const distDir = path.resolve(process.cwd(), 'dist');
        if (!fs.existsSync(distDir)) {
          res.status(404).json({
            error: 'Production dist/ build was not found. Run npm run build first.',
          });
          return;
        }
        addDirectoryToArchive(zip, distDir);
      } else {
        addDirectoryToArchive(zip, process.cwd(), '', (name) => {
          if (ZIP_EXCLUDED_NAMES.has(name)) return false;
          if (name.endsWith('.zip') || name.endsWith('eminex-db.json')) return false;
          if (name.startsWith('.env') && name !== '.env.example') return false;
          return true;
        });
      }
      buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 9 },
      });
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Unable to package project ZIP.' });
  }
});

adminRouter.patch('/users/:id/role', (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Only Super Admin may modify user roles.' });
    return;
  }
  const role = req.body?.role as UserRole;
  if (!['user', 'admin', 'super_admin'].includes(role)) {
    res.status(400).json({ error: 'Invalid role.' });
    return;
  }
  const db = loadDb();
  const target = findUserById(db, req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.id === req.user!.id && role !== 'super_admin') {
    res.status(400).json({ error: 'You cannot demote your own Super Admin role.' });
    return;
  }
  target.role = role;
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_role_change',
      detail: `Changed role of ${target.email} to ${role}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ user: toPublicUser(target) });
});

adminRouter.patch('/users/:id/status', (req: AuthenticatedRequest, res) => {
  const accountStatus = req.body?.accountStatus as AccountStatus;
  if (!['active', 'deactivated'].includes(accountStatus)) {
    res.status(400).json({ error: 'Invalid account status.' });
    return;
  }
  const db = loadDb();
  const target = findUserById(db, req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.id === req.user!.id) {
    res.status(400).json({ error: 'You cannot deactivate your own active admin account.' });
    return;
  }
  if (target.role === 'super_admin' && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Only a Super Admin can modify another Super Admin status.' });
    return;
  }
  target.accountStatus = accountStatus;
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: accountStatus === 'deactivated' ? 'admin_user_deactivated' : 'admin_user_reactivated',
      detail: `${accountStatus === 'deactivated' ? 'Deactivated' : 'Reactivated'} account ${target.email}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ user: toPublicUser(target) });
});

adminRouter.patch('/users/:id/tier', (req: AuthenticatedRequest, res) => {
  const tier = req.body?.tier as SubscriptionTier;
  if (!ORDERED_TIERS.includes(tier)) {
    res.status(400).json({ error: 'Invalid subscription tier.' });
    return;
  }
  const db = loadDb();
  const target = findUserById(db, req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const now = new Date().toISOString();
  target.subscriptionTier = tier;
  target.subscriptionStatus = tier === 'FREE' ? 'free' : 'active';
  const sub = getOrCreateSubscription(db, target, false);
  sub.tier = tier;
  sub.status = tier === 'FREE' ? 'free' : 'active';
  sub.provider = 'manual';
  sub.updatedAt = now;

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_tier_change',
      detail: `Updated subscription tier of ${target.email} to ${tier}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ user: toPublicUser(target) });
});

adminRouter.post('/users/:id/recovery-token', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const target = findUserById(db, req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.role === 'super_admin' && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Only a Super Admin can issue a recovery code for another Super Admin.' });
    return;
  }

  for (const rec of db.passwordResets) {
    if (rec.userId === target.id && !rec.used) {
      rec.used = true;
    }
  }

  const rawCode = crypto.randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + 1000 * 60 * 30).toISOString();
  db.passwordResets.push({
    id: crypto.randomUUID(),
    userId: target.id,
    tokenHash: hashToken(rawCode),
    expiresAt,
    used: false,
  });

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_recovery_token_issued',
      detail: `Generated 30-minute one-time password recovery code for ${target.email}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);

  res.json({
    recoveryCode: rawCode,
    expiresAt,
    email: target.email,
  });
});

adminRouter.patch('/support/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const ticket = db.supportTickets.find((t) => t.id === req.params.id);
  if (!ticket) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }
  ticket.status = req.body?.status === 'reviewed' ? 'reviewed' : 'open';
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'support_ticket_updated',
      detail: `Ticket ${ticket.id} marked ${ticket.status}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ ticket });
});

// --- DE Global Knowledge Base & Access Control (Admin Only) ---
const VALID_KB_CATEGORIES: KnowledgeCategory[] = [
  'company_overview',
  'history',
  'mission',
  'vision',
  'brand',
  'divisions',
  'services',
  'contact',
  'goals',
  'strategy',
  'projects',
  'faqs',
  'marketing',
  'operations',
  'documents',
  'market_intelligence',
];

adminRouter.patch('/users/:id/deglobal-access', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const target = findUserById(db, req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const authorized = Boolean(req.body?.deglobalAuthorized);
  target.deglobalAuthorized = authorized;
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_deglobal_access_change',
      detail: `${authorized ? 'Granted' : 'Revoked'} DE Global private workspace access for ${target.email}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ user: toPublicUser(target) });
});

adminRouter.get('/knowledge', (_req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const items = [...db.knowledgeBase].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ items });
});

adminRouter.post('/knowledge', async (req: AuthenticatedRequest, res) => {
  try {
    const title = sanitizeText(req.body?.title, 200);
    const division = sanitizeText(req.body?.division, 120) || 'DE Global Group';
    const categoryRaw = String(req.body?.category || 'services') as KnowledgeCategory;
    const category: KnowledgeCategory = VALID_KB_CATEGORIES.includes(categoryRaw)
      ? categoryRaw
      : 'services';
    const visibility: KnowledgeVisibility = req.body?.visibility === 'public' ? 'public' : 'private';
    let content = sanitizeText(req.body?.content, 40_000);
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map((t: unknown) => sanitizeText(t, 40)).filter(Boolean).slice(0, 12)
      : String(req.body?.tags || '')
          .split(',')
          .map((t) => sanitizeText(t, 40))
          .filter(Boolean)
          .slice(0, 12);

    let sourceType: KnowledgeItem['sourceType'] = 'text';
    const attachments: KnowledgeAttachment[] = [];

    // Optional uploaded document or image attachment
    if (req.body?.attachmentBase64 && req.body?.attachmentName) {
      const attName = sanitizeText(req.body.attachmentName, 180);
      const attMime = sanitizeText(req.body.attachmentMime, 120);
      const base64Data = String(req.body.attachmentBase64);

      if (attMime.startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(attName)) {
        const img = validateImageUpload({ fileName: attName, mimeType: attMime, base64Data });
        sourceType = 'image';
        attachments.push({
          id: crypto.randomUUID(),
          name: attName,
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          extractedSummary: content || `Reference image: ${attName}`,
        });
      } else {
        const doc = await extractDocumentFromUpload({
          fileName: attName,
          mimeType: attMime,
          base64Data,
        });
        sourceType = 'document';
        if (!content) {
          content = doc.extractedText.slice(0, 18_000);
        } else {
          content = `${content}\n\n--- Extracted Reference (${attName}) ---\n${doc.extractedText.slice(0, 12_000)}`;
        }
        attachments.push({
          id: crypto.randomUUID(),
          name: attName,
          mimeType: doc.mimeType,
          sizeBytes: doc.sizeBytes,
          extractedSummary: doc.extractedText.slice(0, 500),
        });
      }
    }

    if (!title || !content) {
      res.status(400).json({ error: 'Title and knowledge content (or a readable file attachment) are required.' });
      return;
    }

    const now = new Date().toISOString();
    const item: KnowledgeItem = {
      id: crypto.randomUUID(),
      organization: 'de_global',
      division,
      category,
      title,
      content,
      tags,
      visibility,
      sourceType,
      attachments: attachments.length ? attachments : undefined,
      createdByUserId: req.user!.id,
      updatedByUserId: req.user!.id,
      createdAt: now,
      updatedAt: now,
    };

    const db = loadDb();
    db.knowledgeBase.unshift(item);
    appendAuditLog(
      db,
      {
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        event: 'admin_kb_created',
        detail: `Created ${visibility.toUpperCase()} KB entry "${title}" (${division})`,
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db, true);
    res.status(201).json({ item });
  } catch (err) {
    if (err instanceof FileValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('Admin KB create error:', err);
    res.status(500).json({ error: 'Unable to create knowledge entry.' });
  }
});

adminRouter.patch('/knowledge/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const item = db.knowledgeBase.find((k) => k.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Knowledge entry not found.' });
    return;
  }

  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    item.title = sanitizeText(req.body.title, 200);
  }
  if (typeof req.body?.division === 'string' && req.body.division.trim()) {
    item.division = sanitizeText(req.body.division, 120);
  }
  if (typeof req.body?.content === 'string' && req.body.content.trim()) {
    item.content = sanitizeText(req.body.content, 40_000);
  }
  if (VALID_KB_CATEGORIES.includes(req.body?.category)) {
    item.category = req.body.category;
  }
  if (req.body?.visibility === 'public' || req.body?.visibility === 'private') {
    item.visibility = req.body.visibility;
  }
  if (Array.isArray(req.body?.tags)) {
    item.tags = req.body.tags.map((t: unknown) => sanitizeText(t, 40)).filter(Boolean).slice(0, 12);
  }
  item.updatedByUserId = req.user!.id;
  item.updatedAt = new Date().toISOString();

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_kb_updated',
      detail: `Updated KB entry "${item.title}" [${item.visibility}]`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ item });
});

adminRouter.delete('/knowledge/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.knowledgeBase.findIndex((k) => k.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Knowledge entry not found.' });
    return;
  }
  const removed = db.knowledgeBase[idx];
  db.knowledgeBase.splice(idx, 1);
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_kb_deleted',
      detail: `Deleted KB entry "${removed.title}"`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ ok: true });
});

// =========================================================================
// Admin-Only Feedback & AI Quality Dashboard
// =========================================================================
adminRouter.get('/feedback', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const statusFilter = sanitizeText(req.query.status, 40);
  const priorityFilter = sanitizeText(req.query.priority, 40);
  const categoryFilter = sanitizeText(req.query.category, 80);
  const featureFilter = sanitizeText(req.query.featureArea, 80);
  const q = sanitizeText(req.query.q, 120).toLowerCase();
  const fromDate = sanitizeText(req.query.from, 32);
  const toDate = sanitizeText(req.query.to, 32);

  const allItems = db.feedbackItems || [];
  const filtered = allItems
    .filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (priorityFilter && priorityFilter !== 'all' && item.priority !== priorityFilter) return false;
      if (categoryFilter && categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (featureFilter && featureFilter !== 'all' && item.featureArea.toLowerCase() !== featureFilter.toLowerCase()) {
        return false;
      }
      if (fromDate && item.createdAt < fromDate) return false;
      if (toDate && item.createdAt.slice(0, 10) > toDate) return false;
      if (q) {
        const hay = `${item.title} ${item.description} ${item.userEmail} ${item.userName} ${item.category} ${item.featureArea}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const byCategory: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  const recurringMap = new Map<string, { topic: string; count: number; latestAt: string }>();

  let openCount = 0;
  let criticalCount = 0;

  for (const item of allItems) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    byStatus[item.status] = (byStatus[item.status] || 0) + 1;
    if (item.status !== 'resolved' && item.status !== 'closed') openCount += 1;
    if (item.priority === 'critical' && item.status !== 'resolved' && item.status !== 'closed') criticalCount += 1;

    const topicKey = `${item.category} · ${item.featureArea || 'General'}`;
    const existing = recurringMap.get(topicKey);
    if (!existing) {
      recurringMap.set(topicKey, { topic: topicKey, count: 1, latestAt: item.createdAt });
    } else {
      existing.count += 1;
      if (item.createdAt > existing.latestAt) existing.latestAt = item.createdAt;
    }
  }

  const responses = db.responseFeedback || [];
  const helpfulCount = responses.filter((r) => r.rating === 'helpful').length;
  const notHelpfulCount = responses.filter((r) => r.rating === 'not_helpful').length;
  const totalResponseRatings = responses.length;
  const helpfulResponseRatePct =
    totalResponseRatings > 0 ? Math.round((helpfulCount / totalResponseRatings) * 100) : null;

  const recurringIssues = Array.from(recurringMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  res.json({
    summary: {
      totalFeedback: allItems.length,
      openCount,
      criticalCount,
      helpfulResponseRatePct,
      totalResponseRatings,
      notHelpfulCount,
      byCategory,
      byStatus,
      recurringIssues,
    },
    items: filtered.slice(0, 200),
    responseFeedback: responses.slice(0, 100),
  });
});

adminRouter.patch('/feedback/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const item = db.feedbackItems.find((f) => f.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Feedback item not found.' });
    return;
  }

  const validStatuses = ['new', 'reviewing', 'in_progress', 'resolved', 'closed'];
  const validPriorities = ['critical', 'high', 'medium', 'low'];

  if (typeof req.body?.status === 'string' && validStatuses.includes(req.body.status)) {
    item.status = req.body.status as any;
  }
  if (typeof req.body?.priority === 'string' && validPriorities.includes(req.body.priority)) {
    item.priority = req.body.priority as any;
  }
  if (typeof req.body?.adminNotes === 'string') {
    item.adminNotes = sanitizeText(req.body.adminNotes, 2000);
  }
  item.updatedAt = new Date().toISOString();

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_feedback_updated',
      detail: `Feedback "${item.title}" -> status=${item.status}, priority=${item.priority}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ item });
});

// --- Admin & Super Admin Feature Controller (Add, Update, Disable/Restore, Remove Features) ---
adminRouter.get('/features', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const features = ensureManagedFeatures(db);
  res.json({
    features,
    actorRole: req.user!.role,
    totalAuditEvents: db.auditLogs.length,
  });
});

adminRouter.post('/features', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const features = ensureManagedFeatures(db);

  const name = sanitizeText(req.body?.name, 100);
  if (!name || name.length < 2) {
    res.status(400).json({ error: 'Feature name must be at least 2 characters.' });
    return;
  }

  const rawId = typeof req.body?.id === 'string' && req.body.id.trim() ? req.body.id : name;
  const id = slugifyFeatureId(rawId);
  if (!id || id.length < 2) {
    res.status(400).json({ error: 'Feature ID must contain at least 2 letters or numbers.' });
    return;
  }

  if (features.some((f) => f.id === id)) {
    res.status(409).json({ error: `A feature with ID "${id}" already exists.` });
    return;
  }

  const rawStatus = typeof req.body?.status === 'string' ? req.body.status : 'available';
  if (!VALID_FEATURE_STATUSES.includes(rawStatus as FeatureAvailabilityState)) {
    res.status(400).json({ error: 'Invalid feature status.' });
    return;
  }

  const rawTier =
    typeof req.body?.requiredTier === 'string' && req.body.requiredTier.trim()
      ? req.body.requiredTier.trim().toUpperCase()
      : '';
  let requiredTier: SubscriptionTier | undefined;
  if (rawTier) {
    if (!ORDERED_TIERS.includes(rawTier as SubscriptionTier)) {
      res.status(400).json({ error: 'Invalid required subscription tier.' });
      return;
    }
    requiredTier = rawTier as SubscriptionTier;
  }

  const now = new Date().toISOString();
  const feature: ManagedFeatureRecord = {
    id,
    name,
    description: sanitizeText(req.body?.description, 400),
    category: sanitizeText(req.body?.category, 60) || 'Custom',
    section: slugifyFeatureId(typeof req.body?.section === 'string' ? req.body.section : 'counselor') || 'counselor',
    status: rawStatus as FeatureAvailabilityState,
    reason: sanitizeText(req.body?.reason, 240),
    requiredTier,
    enabled: req.body?.enabled !== false,
    isCore: false,
    createdAt: now,
    updatedAt: now,
    updatedByEmail: req.user!.email,
  };

  features.push(feature);
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_feature_created',
      detail: `Created feature "${feature.name}" (${feature.id}) status=${feature.status} enabled=${feature.enabled}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.status(201).json({ feature });
});

adminRouter.patch('/features/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const features = ensureManagedFeatures(db);
  const feature = features.find((f) => f.id === req.params.id);
  if (!feature) {
    res.status(404).json({ error: 'Feature not found.' });
    return;
  }

  const changes: string[] = [];
  if (typeof req.body?.name === 'string') {
    const cleanName = sanitizeText(req.body.name, 100);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Feature name must be at least 2 characters.' });
      return;
    }
    if (cleanName !== feature.name) {
      feature.name = cleanName;
      changes.push(`name="${cleanName}"`);
    }
  }
  if (typeof req.body?.description === 'string') {
    feature.description = sanitizeText(req.body.description, 400);
    changes.push('description');
  }
  if (typeof req.body?.category === 'string') {
    feature.category = sanitizeText(req.body.category, 60) || feature.category;
    changes.push(`category="${feature.category}"`);
  }
  if (typeof req.body?.section === 'string' && !feature.isCore) {
    const cleanSection = slugifyFeatureId(req.body.section);
    if (cleanSection) {
      feature.section = cleanSection;
      changes.push(`section="${cleanSection}"`);
    }
  }
  if (typeof req.body?.status === 'string') {
    if (!VALID_FEATURE_STATUSES.includes(req.body.status as FeatureAvailabilityState)) {
      res.status(400).json({ error: 'Invalid feature status.' });
      return;
    }
    if (feature.status !== req.body.status) {
      feature.status = req.body.status as FeatureAvailabilityState;
      changes.push(`status=${feature.status}`);
    }
  }
  if (typeof req.body?.reason === 'string') {
    feature.reason = sanitizeText(req.body.reason, 240);
    changes.push('reason');
  }
  if (req.body?.requiredTier !== undefined) {
    const rawTier =
      typeof req.body.requiredTier === 'string' ? req.body.requiredTier.trim().toUpperCase() : '';
    if (!rawTier) {
      feature.requiredTier = undefined;
      changes.push('requiredTier=none');
    } else if (ORDERED_TIERS.includes(rawTier as SubscriptionTier)) {
      feature.requiredTier = rawTier as SubscriptionTier;
      changes.push(`requiredTier=${rawTier}`);
    } else {
      res.status(400).json({ error: 'Invalid required subscription tier.' });
      return;
    }
  }
  if (typeof req.body?.enabled === 'boolean' && req.body.enabled !== feature.enabled) {
    feature.enabled = req.body.enabled;
    changes.push(`enabled=${feature.enabled}`);
  }

  feature.updatedAt = new Date().toISOString();
  feature.updatedByEmail = req.user!.email;

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_feature_updated',
      detail: `Updated feature "${feature.name}" (${feature.id}): ${changes.join(', ') || 'saved'}`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ feature });
});

adminRouter.delete('/features/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const features = ensureManagedFeatures(db);
  const idx = features.findIndex((f) => f.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Feature not found.' });
    return;
  }

  const feature = features[idx];
  if (feature.isCore) {
    // Core MVP features are safely disabled so they can be restored anytime without breaking routes
    feature.enabled = false;
    feature.status = 'temporarily_unavailable';
    feature.reason = feature.reason || 'Disabled by administrator';
    feature.updatedAt = new Date().toISOString();
    feature.updatedByEmail = req.user!.email;

    appendAuditLog(
      db,
      {
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        event: 'admin_feature_disabled',
        detail: `Disabled core feature "${feature.name}" (${feature.id})`,
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db, true);
    res.json({ mode: 'disabled', feature });
    return;
  }

  features.splice(idx, 1);
  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_feature_removed',
      detail: `Removed custom feature "${feature.name}" (${feature.id})`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ mode: 'deleted', deletedId: feature.id });
});

// =========================================================================
// Super Admin & Admin Site Control + Multi-File Website Upload Library
// =========================================================================
const VALID_ASSET_CATEGORIES: SiteAssetCategory[] = [
  'logo',
  'hero_banner',
  'gallery',
  'audio',
  'document',
  'knowledge',
  'config',
  'general',
];

const SAFE_INLINE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'video/mp4',
  'video/webm',
  'application/pdf',
]);

const ALLOWED_UPLOAD_MIMES = new Set([
  ...SAFE_INLINE_MIMES,
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/zip',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
  'audio/mp4': '.m4a',
  'audio/m4a': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/markdown': '.md',
  'application/json': '.json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/msword': '.doc',
  'application/zip': '.zip',
};

const MAX_ASSET_BYTES = 15 * 1024 * 1024;
const MAX_BATCH_UPLOAD = 12;

function isSafeSiteUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/api/site/assets/') || trimmed.startsWith('/assets/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function ensureUploadsDir(): string {
  const base = path.resolve(UPLOADS_DIR);
  if (!fs.existsSync(base)) {
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  }
  return base;
}

function resolveSafeUploadPath(storedFileName: string): string | null {
  if (!storedFileName || storedFileName.includes('/') || storedFileName.includes('\\') || storedFileName.includes('..')) {
    return null;
  }
  const base = ensureUploadsDir();
  const resolved = path.resolve(base, storedFileName);
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

function stripAnyDataUrl(input: string): { mime?: string; base64: string } {
  const trimmed = input.trim();
  if (trimmed.startsWith('data:')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx !== -1) {
      const header = trimmed.slice(5, commaIdx);
      const mime = header.split(';')[0]?.trim().toLowerCase();
      return { mime, base64: trimmed.slice(commaIdx + 1) };
    }
  }
  return { base64: trimmed };
}

function inferMimeFromName(originalName: string, fallbackMime: string): string {
  const cleanFallback = fallbackMime.split(';')[0].trim().toLowerCase();
  if (cleanFallback && ALLOWED_UPLOAD_MIMES.has(cleanFallback)) return cleanFallback;
  const ext = path.extname(originalName).toLowerCase();
  const byExt: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.md': 'text/markdown',
    '.json': 'application/json',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.doc': 'application/msword',
    '.zip': 'application/zip',
  };
  return byExt[ext] || cleanFallback || 'application/octet-stream';
}

function toPublicSiteConfig(cfg: SiteConfig): Omit<SiteConfig, 'aiGlobalDirective' | 'updatedByEmail'> {
  const { aiGlobalDirective: _directive, updatedByEmail: _updatedBy, ...publicCfg } = cfg;
  return publicCfg;
}

// Public read-only website configuration & published assets
publicAndBillingRouter.get('/site/config', (_req, res) => {
  const db = loadDb();
  const config = db.siteConfig || createDefaultSiteConfig();
  const publicAssets = (db.siteAssets || [])
    .filter((a) => a.visibility === 'public')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 60)
    .map(({ storedFileName: _stored, uploadedByUserId: _uid, uploadedByEmail: _email, ...safe }) => safe);
  res.json({ config: toPublicSiteConfig(config), assets: publicAssets });
});

// Safe uploaded file serving (public assets freely accessible; private assets require Admin/Super Admin)
publicAndBillingRouter.get('/site/assets/:id/file', (req, res) => {
  const db = loadDb();
  const asset = (db.siteAssets || []).find((a) => a.id === req.params.id);
  if (!asset) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }

  if (asset.visibility !== 'public') {
    const reqAny = req as AuthenticatedRequest;
    requireAuth(reqAny, res, () => {
      if (!reqAny.user || (reqAny.user.role !== 'admin' && reqAny.user.role !== 'super_admin')) {
        res.status(403).json({ error: 'Admin access required.' });
        return;
      }
      sendAssetFile(res, asset);
    });
    return;
  }

  sendAssetFile(res, asset);
});

function sendAssetFile(res: any, asset: SiteAsset): void {
  const filePath = resolveSafeUploadPath(asset.storedFileName);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Asset file missing on server.' });
    return;
  }
  const safeName = asset.originalName.replace(/[\r\n"]/g, '_').slice(0, 120) || 'download';
  const isInline = SAFE_INLINE_MIMES.has(asset.mimeType);
  res.setHeader('Content-Type', asset.mimeType || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    isInline ? `inline; filename="${safeName}"` : `attachment; filename="${safeName}"`
  );
  res.setHeader('Cache-Control', asset.visibility === 'public' ? 'public, max-age=3600' : 'no-store');
  res.sendFile(filePath);
}

// Admin & Super Admin Site Config
adminRouter.get('/site/config', (_req: AuthenticatedRequest, res) => {
  const db = loadDb();
  res.json({ config: db.siteConfig || createDefaultSiteConfig() });
});

adminRouter.patch('/site/config', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const cfg: SiteConfig = { ...createDefaultSiteConfig(), ...(db.siteConfig || {}) };
  const body = req.body || {};

  if (typeof body.siteName === 'string') {
    cfg.siteName = sanitizeText(body.siteName, 80) || 'Eminex AI';
  }
  if (typeof body.tagline === 'string') {
    cfg.tagline = sanitizeText(body.tagline, 140) || 'Your AI Business Partner';
  }
  if (typeof body.heroHeadline === 'string') {
    cfg.heroHeadline = sanitizeText(body.heroHeadline, 200) || cfg.heroHeadline;
  }
  if (typeof body.heroSubheadline === 'string') {
    cfg.heroSubheadline = sanitizeText(body.heroSubheadline, 600) || cfg.heroSubheadline;
  }
  if (typeof body.heroBannerUrl === 'string') {
    const url = sanitizeText(body.heroBannerUrl, 500);
    if (!isSafeSiteUrl(url)) {
      res.status(400).json({ error: 'Hero banner URL must use http(s) or a valid uploaded asset path.' });
      return;
    }
    cfg.heroBannerUrl = url;
  }
  if (typeof body.logoUrl === 'string') {
    const url = sanitizeText(body.logoUrl, 500);
    if (!isSafeSiteUrl(url)) {
      res.status(400).json({ error: 'Logo URL must use http(s) or a valid uploaded asset path.' });
      return;
    }
    cfg.logoUrl = url;
  }
  if (typeof body.announcementEnabled === 'boolean') {
    cfg.announcementEnabled = body.announcementEnabled;
  }
  if (typeof body.announcementText === 'string') {
    cfg.announcementText = sanitizeText(body.announcementText, 300);
  }
  if (['info', 'success', 'warning'].includes(body.announcementTone)) {
    cfg.announcementTone = body.announcementTone;
  }
  if (typeof body.maintenanceMode === 'boolean') {
    cfg.maintenanceMode = body.maintenanceMode;
  }
  if (typeof body.maintenanceMessage === 'string') {
    cfg.maintenanceMessage = sanitizeText(body.maintenanceMessage, 320);
  }
  if (typeof body.aiGlobalDirective === 'string') {
    cfg.aiGlobalDirective = body.aiGlobalDirective.trim().slice(0, 2000);
  }
  if (typeof body.defaultLanguage === 'string') {
    const validCodes = SUPPORTED_LANGUAGES.map((l) => l.code);
    if (validCodes.includes(body.defaultLanguage.trim() as any)) {
      cfg.defaultLanguage = body.defaultLanguage.trim() as any;
    }
  }
  if (typeof body.supportEmail === 'string') {
    const trimmed = body.supportEmail.trim();
    if (!trimmed || isValidEmail(trimmed)) {
      cfg.supportEmail = trimmed;
    }
  }
  if (typeof body.footerNote === 'string') {
    cfg.footerNote = sanitizeText(body.footerNote, 240);
  }
  if (typeof body.taxEnabled === 'boolean') {
    cfg.taxEnabled = body.taxEnabled;
  }
  if (typeof body.taxRatePercent === 'number' && Number.isFinite(body.taxRatePercent)) {
    cfg.taxRatePercent = Math.round(Math.min(30, Math.max(0, body.taxRatePercent)) * 100) / 100;
  }
  if (typeof body.taxLabel === 'string') {
    cfg.taxLabel = sanitizeText(body.taxLabel, 60) || 'Transaction Tax & VAT';
  }
  if (typeof body.taxCountry === 'string') {
    cfg.taxCountry = sanitizeText(body.taxCountry, 12).toUpperCase() || 'NG';
  }
  if (typeof body.taxNewsSummary === 'string') {
    cfg.taxNewsSummary = sanitizeText(body.taxNewsSummary, 600);
  }
  if (typeof body.taxNewsCheckedAt === 'string') {
    cfg.taxNewsCheckedAt = sanitizeText(body.taxNewsCheckedAt, 60);
  }

  cfg.updatedAt = new Date().toISOString();
  cfg.updatedByEmail = req.user!.email;
  db.siteConfig = cfg;

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_site_config_updated',
      detail: `Updated website configuration (maintenance=${cfg.maintenanceMode}, banner=${cfg.announcementEnabled})`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ config: cfg });
});

adminRouter.post('/tax/research-latest', async (req: AuthenticatedRequest, res) => {
  try {
    const countryCode = sanitizeText(req.body?.country, 12).toUpperCase() || 'NG';
    const applyToConfig = Boolean(req.body?.applyToConfig);
    const report = await researchLatestTaxFromNews({
      countryCode,
      user: req.user!,
    });

    let updatedConfig: SiteConfig | undefined;
    if (applyToConfig && report.recommendedRatePercent !== null) {
      const db = loadDb();
      const cfg: SiteConfig = { ...createDefaultSiteConfig(), ...(db.siteConfig || {}) };
      cfg.taxEnabled = true;
      cfg.taxRatePercent = report.recommendedRatePercent;
      cfg.taxLabel = report.recommendedTaxLabel || cfg.taxLabel;
      cfg.taxCountry = report.country;
      cfg.taxNewsSummary = report.summary.slice(0, 600);
      cfg.taxNewsCheckedAt = report.checkedAt;
      cfg.updatedAt = new Date().toISOString();
      cfg.updatedByEmail = req.user!.email;
      db.siteConfig = cfg;
      appendAuditLog(
        db,
        {
          actorUserId: req.user!.id,
          actorEmail: req.user!.email,
          event: 'admin_tax_updated_from_news',
          detail: `Applied ${cfg.taxRatePercent}% (${cfg.taxLabel}) for ${report.countryName} from latest tax news`,
          ip: getClientIp(req),
        },
        false
      );
      saveDb(db, true);
      updatedConfig = cfg;
    }

    res.json({ report, config: updatedConfig });
  } catch (err) {
    if (err instanceof AIProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(503).json({
      error: 'Unable to fetch latest tax news right now. Please try again shortly.',
    });
  }
});

// Admin & Super Admin Multi-File Website Upload Library
adminRouter.get('/assets', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const category = sanitizeText(req.query.category, 40).toLowerCase();
  const visibility = sanitizeText(req.query.visibility, 20).toLowerCase();
  const q = sanitizeText(req.query.q, 120).toLowerCase();

  let items = [...(db.siteAssets || [])];
  if (category && category !== 'all') items = items.filter((a) => a.category === category);
  if (visibility && visibility !== 'all') items = items.filter((a) => a.visibility === visibility);
  if (q) {
    items = items.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.originalName.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q)
    );
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ assets: items });
});

adminRouter.post('/assets', (req: AuthenticatedRequest, res) => {
  const rawFiles = Array.isArray(req.body?.files)
    ? req.body.files
    : req.body?.dataBase64
    ? [req.body]
    : [];

  if (rawFiles.length === 0) {
    res.status(400).json({ error: 'Please select at least one file to upload.' });
    return;
  }
  if (rawFiles.length > MAX_BATCH_UPLOAD) {
    res.status(400).json({ error: `You can upload up to ${MAX_BATCH_UPLOAD} files at once.` });
    return;
  }

  const db = loadDb();
  if (!Array.isArray(db.siteAssets)) db.siteAssets = [];
  const created: SiteAsset[] = [];
  const errors: Array<{ name: string; error: string }> = [];

  ensureUploadsDir();

  for (const item of rawFiles) {
    const originalName = sanitizeText(item?.originalName || item?.name, 160) || 'upload.bin';
    const rawBase64 = typeof item?.dataBase64 === 'string' ? item.dataBase64 : '';
    if (!rawBase64) {
      errors.push({ name: originalName, error: 'Missing file content.' });
      continue;
    }

    const parsed = stripAnyDataUrl(rawBase64);
    const mimeType = inferMimeFromName(originalName, parsed.mime || String(item?.mimeType || ''));
    if (!ALLOWED_UPLOAD_MIMES.has(mimeType)) {
      errors.push({
        name: originalName,
        error: `Unsupported file type (${mimeType}). Upload images, audio, video, PDF, Office docs, TXT, CSV, MD, JSON, or ZIP.`,
      });
      continue;
    }

    let buffer: Buffer;
    try {
      buffer = Buffer.from(parsed.base64, 'base64');
    } catch {
      errors.push({ name: originalName, error: 'Invalid base64 encoding.' });
      continue;
    }
    if (!buffer.length) {
      errors.push({ name: originalName, error: 'File is empty.' });
      continue;
    }
    if (buffer.length > MAX_ASSET_BYTES) {
      errors.push({ name: originalName, error: 'File exceeds the 15 MB per-file limit.' });
      continue;
    }

    const id = crypto.randomUUID();
    const ext = MIME_TO_EXT[mimeType] || '.bin';
    const storedFileName = `${id}${ext}`;
    const destPath = resolveSafeUploadPath(storedFileName);
    if (!destPath) {
      errors.push({ name: originalName, error: 'Unable to resolve safe storage path.' });
      continue;
    }

    fs.writeFileSync(destPath, buffer, { mode: 0o600 });

    const categoryRaw = String(item?.category || req.body?.category || 'general').toLowerCase() as SiteAssetCategory;
    const category: SiteAssetCategory = VALID_ASSET_CATEGORIES.includes(categoryRaw)
      ? categoryRaw
      : 'general';
    const visibilityRaw = String(item?.visibility || req.body?.visibility || 'public').toLowerCase();
    const visibility: SiteAssetVisibility = visibilityRaw === 'private' ? 'private' : 'public';
    const now = new Date().toISOString();
    const title = sanitizeText(item?.title, 120) || path.basename(originalName, path.extname(originalName)) || originalName;
    const description = sanitizeText(item?.description, 400);

    const asset: SiteAsset = {
      id,
      title,
      description,
      category,
      visibility,
      originalName,
      storedFileName,
      mimeType,
      sizeBytes: buffer.length,
      url: `/api/site/assets/${id}/file`,
      uploadedByUserId: req.user!.id,
      uploadedByEmail: req.user!.email,
      createdAt: now,
      updatedAt: now,
    };
    db.siteAssets.unshift(asset);
    created.push(asset);
  }

  if (created.length > 0) {
    appendAuditLog(
      db,
      {
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        event: 'admin_assets_uploaded',
        detail: `Uploaded ${created.length} website asset(s): ${created.map((a) => a.originalName).join(', ').slice(0, 180)}`,
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db, true);
  }

  const status = created.length > 0 ? 201 : 400;
  res.status(status).json({ assets: created, errors });
});

adminRouter.patch('/assets/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const asset = (db.siteAssets || []).find((a) => a.id === req.params.id);
  if (!asset) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }

  if (typeof req.body?.title === 'string') {
    const clean = sanitizeText(req.body.title, 120);
    if (clean) asset.title = clean;
  }
  if (typeof req.body?.description === 'string') {
    asset.description = sanitizeText(req.body.description, 400);
  }
  if (typeof req.body?.category === 'string' && VALID_ASSET_CATEGORIES.includes(req.body.category as SiteAssetCategory)) {
    asset.category = req.body.category as SiteAssetCategory;
  }
  if (req.body?.visibility === 'public' || req.body?.visibility === 'private') {
    asset.visibility = req.body.visibility;
  }
  asset.updatedAt = new Date().toISOString();

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_asset_updated',
      detail: `Updated asset "${asset.title}" (${asset.visibility}, ${asset.category})`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ asset });
});

adminRouter.delete('/assets/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const assets = db.siteAssets || [];
  const idx = assets.findIndex((a) => a.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }
  const [removed] = assets.splice(idx, 1);
  const filePath = resolveSafeUploadPath(removed.storedFileName);
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // ignore unlink race
    }
  }

  appendAuditLog(
    db,
    {
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      event: 'admin_asset_deleted',
      detail: `Deleted asset "${removed.title}" (${removed.originalName})`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ ok: true, deletedId: removed.id });
});

// =========================================================================
// Unified Billing, Subscriptions & Flutterwave Control API (/api/control/*)
// Authenticated via the single environment key (FLUTTERWAVE_SECRET_KEY)
// =========================================================================
function requireUnifiedBillingControlKey(req: any, res: any, next: () => void) {
  const cfg = getUnifiedBillingControlConfig();
  if (!cfg.configured || cfg.acceptedSecrets.length === 0) {
    res.status(503).json({
      error:
        'Unified billing & Flutterwave API key (FLUTTERWAVE_SECRET_KEY) is not configured on this server.',
    });
    return;
  }
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
  const supplied =
    (bearerMatch?.[1] || String(req.headers['x-eminex-billing-key'] || '')).trim();
  if (!supplied) {
    res.status(401).json({ error: 'Missing billing control API authorization token.' });
    return;
  }
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  const authorized = cfg.acceptedSecrets.some((candidate) => {
    const expectedBuf = Buffer.from(candidate, 'utf8');
    return expectedBuf.length === suppliedBuf.length && crypto.timingSafeEqual(expectedBuf, suppliedBuf);
  });
  if (!authorized) {
    res.status(403).json({ error: 'Invalid billing control API key.' });
    return;
  }
  next();
}

publicAndBillingRouter.get('/control/status', requireUnifiedBillingControlKey, async (_req, res) => {
  const cfg = getUnifiedBillingControlConfig();
  const flwCheck = await activePaymentProvider.verifyCredentials(false);
  const { catalog, envConfiguredTiers } = await resolveLivePlanCatalog(false);
  const db = loadDb();
  res.json({
    ok: true,
    activeEnvVar: cfg.activeEnvVar,
    flutterwave: {
      connected: activePaymentProvider.isConfigured(),
      keyFormat: activePaymentProvider.diagnoseKeyFormat(),
      verified: flwCheck.verified,
      statusMessage: flwCheck.message,
    },
    remoteControlUrlConfigured: Boolean(cfg.remoteControlUrl),
    syncedTiersCount: envConfiguredTiers.size,
    plans: ORDERED_TIERS.map((t) => catalog[t]),
    subscriptionsCount: db.subscriptions.length,
    usersCount: db.users.length,
  });
});

publicAndBillingRouter.get('/control/subscriptions', requireUnifiedBillingControlKey, (_req, res) => {
  const db = loadDb();
  res.json({
    subscriptions: db.users.map((u) => {
      const sub = getOrCreateSubscription(db, u, false);
      return {
        userId: u.id,
        email: u.email,
        name: u.name,
        tier: u.subscriptionTier,
        status: u.subscriptionStatus,
        billingCycle: u.billingCycle,
        provider: sub.provider,
        renewalDate: sub.renewalDate,
      };
    }),
  });
});

publicAndBillingRouter.patch(
  '/control/subscriptions/:userId/tier',
  requireUnifiedBillingControlKey,
  async (req, res) => {
    const tier = normalizeSubscriptionTier(req.body?.tier);
    const billingCycle = req.body?.billingCycle === 'annual' ? 'annual' : undefined;
    const db = loadDb();
    const target = findUserById(db, req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const now = new Date().toISOString();
    target.subscriptionTier = tier;
    target.subscriptionStatus = tier === 'FREE' ? 'free' : 'active';
    if (billingCycle) target.billingCycle = billingCycle;
    const sub = getOrCreateSubscription(db, target, false);
    sub.tier = tier;
    sub.status = target.subscriptionStatus;
    if (billingCycle) sub.billingCycle = billingCycle;
    sub.provider = activePaymentProvider.isConfigured() ? 'flutterwave' : 'manual';
    sub.updatedAt = now;
    if (tier !== 'FREE') {
      sub.startDate = sub.startDate || now;
      sub.renewalDate = addCycleDays(now, target.billingCycle);
    }

    appendAuditLog(
      db,
      {
        actorUserId: 'billing_control_api',
        actorEmail: 'system@eminex.ai',
        event: 'unified_control_tier_update',
        detail: `Updated ${target.email} subscription to ${tier} (${target.billingCycle}) via unified billing control key`,
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db, true);

    const cfg = getUnifiedBillingControlConfig();
    if (cfg.remoteControlUrl) {
      fetch(cfg.remoteControlUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.controlSecret}`,
        },
        body: JSON.stringify({
          event: 'subscription.updated',
          userId: target.id,
          email: target.email,
          tier,
          billingCycle: target.billingCycle,
          updatedAt: now,
        }),
        signal: AbortSignal.timeout(4_000),
      }).catch(() => {});
    }

    res.json({ ok: true, user: toPublicUser(target), subscription: sub });
  }
);

publicAndBillingRouter.post(
  '/control/sync-flutterwave',
  requireUnifiedBillingControlKey,
  async (_req, res) => {
    clearLivePlanCache();
    const { catalog, envConfiguredTiers } = await resolveLivePlanCatalog(true);
    const flwCheck = await activePaymentProvider.verifyCredentials(true);
    res.json({
      ok: true,
      flutterwave: flwCheck,
      syncedTiers: Array.from(envConfiguredTiers),
      plans: ORDERED_TIERS.map((t) => catalog[t]),
    });
  }
);



