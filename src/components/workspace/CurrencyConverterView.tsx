import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Coins, Info, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  PLAN_CATALOG,
  PUBLIC_ORDERED_TIERS,
  SUPPORTED_CURRENCIES,
} from '../../shared/entitlements.ts';
import { t } from '../../shared/i18n.ts';
import type { PlanEntitlements, PublicUser, SupportedCurrencyCode } from '../../shared/types.ts';
import { Button, Card, ErrorBanner, LoadingSkeleton } from '../ui/DesignSystem.tsx';

interface LiveRatesPayload {
  base: string;
  rates: Record<string, number>;
  lastUpdated: string;
  provider: string;
}

function formatConvertedAmount(amount: number, code: SupportedCurrencyCode): string {
  const digits = code === 'JPY' ? 0 : 2;
  return amount.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const CurrencyConverterView: React.FC<{
  user: PublicUser;
}> = ({ user }) => {
  const lang = user.preferences?.language;
  const preferredCurr = user.preferences?.preferredCurrency || 'NGN';

  const [ratesData, setRatesData] = useState<LiveRatesPayload | null>(null);
  const [livePlans, setLivePlans] = useState<PlanEntitlements[]>(() =>
    PUBLIC_ORDERED_TIERS.map((tKey) => PLAN_CATALOG[tKey])
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [amountInput, setAmountInput] = useState('100');
  const [fromCurrency, setFromCurrency] = useState<SupportedCurrencyCode>('USD');
  const [toCurrency, setToCurrency] = useState<SupportedCurrencyCode>(
    preferredCurr === 'USD' ? 'NGN' : preferredCurr
  );
  const [eminexPlanCurrency, setEminexPlanCurrency] = useState<SupportedCurrencyCode>(
    preferredCurr === 'USD' ? 'NGN' : preferredCurr
  );

  const fetchRates = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiRequest<LiveRatesPayload>('/api/currency/rates?base=USD', { signal, timeoutMs: 12_000 }),
      apiRequest<{ plans?: PlanEntitlements[] }>('/api/plans', { signal, timeoutMs: 12_000 }).catch(
        () => null
      ),
    ])
      .then(([res, plansRes]) => {
        setRatesData(res);
        if (plansRes && Array.isArray(plansRes.plans) && plansRes.plans.length > 0) {
          setLivePlans(plansRes.plans);
        }
      })
      .catch((err: any) => {
        if (!err?.isAbort) {
          setError(
            err?.message ||
              'Live exchange-rate service is temporarily unavailable. Please try again shortly.'
          );
        }
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchRates(controller.signal);
    return () => controller.abort();
  }, [fetchRates]);

  const fromMeta = useMemo(
    () => SUPPORTED_CURRENCIES.find((c) => c.code === fromCurrency) ?? SUPPORTED_CURRENCIES[0],
    [fromCurrency]
  );
  const toMeta = useMemo(
    () => SUPPORTED_CURRENCIES.find((c) => c.code === toCurrency) ?? SUPPORTED_CURRENCIES[1],
    [toCurrency]
  );
  const eminexTargetMeta = useMemo(
    () =>
      SUPPORTED_CURRENCIES.find((c) => c.code === eminexPlanCurrency) ?? SUPPORTED_CURRENCIES[1],
    [eminexPlanCurrency]
  );

  const numericAmount = useMemo(() => {
    const parsed = Number(amountInput);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [amountInput]);

  const conversion = useMemo(() => {
    if (!ratesData?.rates) return null;
    const fromRate = fromCurrency === 'USD' ? 1 : ratesData.rates[fromCurrency];
    const toRate = toCurrency === 'USD' ? 1 : ratesData.rates[toCurrency];
    if (!fromRate || !toRate || fromRate <= 0 || toRate <= 0) return null;
    const crossRate = toRate / fromRate;
    const converted = numericAmount * crossRate;
    return { crossRate, converted };
  }, [ratesData, fromCurrency, toCurrency, numericAmount]);

  const eminexRate = useMemo(() => {
    if (!ratesData?.rates) return null;
    if (eminexPlanCurrency === 'USD') return 1;
    const rate = ratesData.rates[eminexPlanCurrency];
    return rate && rate > 0 ? rate : null;
  }, [ratesData, eminexPlanCurrency]);

  const handleSwap = () => {
    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Coins className="h-5 w-5 text-blue-500 shrink-0" />
            <span>{t(lang, 'currency.title')}</span>
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t(lang, 'currency.subtitle')}
          </p>
        </div>

        <Button size="sm" variant="outline" loading={loading} onClick={() => fetchRates()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span className="whitespace-nowrap">Refresh Live Rates</span>
        </Button>
      </div>

      {loading && !ratesData ? (
        <LoadingSkeleton rows={4} />
      ) : error && !ratesData ? (
        <ErrorBanner message={error} onRetry={() => fetchRates()} />
      ) : (
        <>
          {/* Live Two-Way Converter Card */}
          <Card className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Live Market Converter
              </h2>
              {ratesData && (
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Source: {ratesData.provider} · Updated {new Date(ratesData.lastUpdated).toUTCString()}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3 space-y-1.5">
                <label
                  htmlFor="currency-amount-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {t(lang, 'currency.amount')} ({fromMeta.symbol})
                </label>
                <input
                  id="currency-amount-input"
                  type="number"
                  min="0"
                  step="any"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="md:col-span-4 space-y-1.5">
                <label
                  htmlFor="currency-from-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {t(lang, 'currency.from')}
                </label>
                <select
                  id="currency-from-select"
                  value={fromCurrency}
                  onChange={(e) => setFromCurrency(e.target.value as SupportedCurrencyCode)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.code} ({c.symbol}) — {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-1 flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={handleSwap}
                  aria-label={t(lang, 'currency.swap')}
                  title={t(lang, 'currency.swap')}
                >
                  <ArrowLeftRight className="h-4 w-4" />
                </Button>
              </div>

              <div className="md:col-span-4 space-y-1.5">
                <label
                  htmlFor="currency-to-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {t(lang, 'currency.to')}
                </label>
                <select
                  id="currency-to-select"
                  value={toCurrency}
                  onChange={(e) => setToCurrency(e.target.value as SupportedCurrencyCode)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.code} ({c.symbol}) — {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {conversion ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    {t(lang, 'currency.converted')}
                  </p>
                  <p className="mt-1 font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {toMeta.flag} {toMeta.symbol}
                    {formatConvertedAmount(conversion.converted, toCurrency)}{' '}
                    <span className="text-sm font-normal text-slate-500">{toCurrency}</span>
                  </p>
                </div>
                <div className="text-right font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums space-y-0.5">
                  <p>
                    1 {fromCurrency} = {conversion.crossRate.toFixed(4)} {toCurrency}
                  </p>
                  <p>
                    {fromMeta.symbol}
                    {formatConvertedAmount(numericAmount, fromCurrency)} {fromCurrency} → {toMeta.symbol}
                    {formatConvertedAmount(conversion.converted, toCurrency)} {toCurrency}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-amber-600 dark:text-amber-300">
                Exchange rate pair unavailable in the current live feed.
              </p>
            )}

            <div className="flex items-start gap-2 rounded-lg border border-blue-500/20 bg-blue-500/5 px-3.5 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
              <Info className="h-3.5 w-3.5 text-blue-500 shrink-0 mt-0.5" />
              <span>{t(lang, 'currency.disclaimer')}</span>
            </div>
          </Card>

          {/* Convert Eminex Prices Comparison Table */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {t(lang, 'currency.eminexPricesTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Compare Eminex AI canonical USD plans against live market estimates in your chosen currency.
                </p>
              </div>
              <select
                aria-label="Target currency for Eminex prices"
                value={eminexPlanCurrency}
                onChange={(e) => setEminexPlanCurrency(e.target.value as SupportedCurrencyCode)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] text-slate-500">
                    <th className="px-4 py-2.5">Plan Tier</th>
                    <th className="px-4 py-2.5">Canonical Monthly (USD)</th>
                    <th className="px-4 py-2.5">
                      Estimated Monthly ({eminexTargetMeta.flag} {eminexPlanCurrency})
                    </th>
                    <th className="px-4 py-2.5">Canonical Annual (12× USD)</th>
                    <th className="px-4 py-2.5">
                      Estimated Annual ({eminexPlanCurrency})
                    </th>
                    <th className="px-4 py-2.5">Languages & AI Quota</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {livePlans.map((plan) => {
                    const monthlyUsd = plan.monthlyPriceUsd ?? 0;
                    const annualUsd = plan.annualPriceUsd ?? 0;
                    const monthlyEst =
                      plan.nativeMonthlyCurrency === eminexPlanCurrency &&
                      typeof plan.nativeMonthlyAmount === 'number'
                        ? plan.nativeMonthlyAmount
                        : eminexRate
                        ? monthlyUsd * eminexRate
                        : null;
                    const annualEst =
                      plan.nativeAnnualCurrency === eminexPlanCurrency &&
                      typeof plan.nativeAnnualAmount === 'number'
                        ? plan.nativeAnnualAmount
                        : eminexRate
                        ? annualUsd * eminexRate
                        : null;
                    return (
                      <tr key={plan.tier}>
                        <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {plan.name}
                          {plan.recommended && (
                            <span className="ml-2 text-[10px] font-mono text-blue-600 dark:text-blue-400">
                              RECOMMENDED
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          ${monthlyUsd.toLocaleString()}/mo
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {monthlyEst !== null
                            ? `${eminexTargetMeta.symbol}${formatConvertedAmount(monthlyEst, eminexPlanCurrency)}`
                            : '--'}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          ${annualUsd.toLocaleString()}/yr
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {annualEst !== null
                            ? `${eminexTargetMeta.symbol}${formatConvertedAmount(annualEst, eminexPlanCurrency)}`
                            : '--'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                          {plan.languageLevelLabel} · {plan.dailyAiRequests.toLocaleString()} AI/day
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
};
