import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Globe,
  Plus,
  Sparkles,
  Swords,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import type {
  BusinessHealthSnapshot,
  BusinessMetricEntry,
  CompetitorRecord,
  MarketResearchRecord,
  MetricGranularity,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  MarkdownView,
  Select,
  Tabs,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

function formatNum(v: number | null | undefined, prefix = '', suffix = ''): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${prefix}${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}${suffix}`;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read file'));
    reader.readAsDataURL(file);
  });
}

// --- Clean SVG Dual-Series Chart (No Fake Data) ---
const PerformanceSvgChart: React.FC<{
  metrics: BusinessMetricEntry[];
  mode: 'financial' | 'funnel';
}> = ({ metrics, mode }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const points = metrics.slice(-16);

  if (points.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-800 text-xs text-slate-500">
        No data available yet.
      </div>
    );
  }

  const width = 760;
  const height = 220;
  const padL = 48;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const seriesA = points.map((m) => (mode === 'financial' ? m.revenue : m.leadsCount));
  const seriesB = points.map((m) => (mode === 'financial' ? m.profit : m.customersCount));
  const allVals = [...seriesA, ...seriesB].filter((v): v is number => typeof v === 'number');
  const maxVal = Math.max(10, ...allVals, 1);
  const minVal = Math.min(0, ...allVals);
  const span = Math.max(1, maxVal - minVal);

  const xFor = (i: number) =>
    points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
  const yFor = (val: number) => padT + innerH - ((val - minVal) / span) * innerH;

  const buildPolyline = (vals: Array<number | null>) =>
    vals
      .map((v, i) => (typeof v === 'number' ? `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}` : null))
      .filter(Boolean)
      .join(' ');

  const polyA = buildPolyline(seriesA);
  const polyB = buildPolyline(seriesB);
  const labelA = mode === 'financial' ? 'Revenue' : 'Leads';
  const labelB = mode === 'financial' ? 'Profit' : 'Customers';
  const hovered = hoverIdx !== null ? points[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
            {labelA}
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            {labelB}
          </span>
        </div>
        {hovered && (
          <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
            {hovered.period}: {labelA} {formatNum(mode === 'financial' ? hovered.revenue : hovered.leadsCount)} ·{' '}
            {labelB} {formatNum(mode === 'financial' ? hovered.profit : hovered.customersCount)}
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[460px] h-56 select-none">
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padT + innerH * t;
            const val = maxVal - span * t;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 6}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {Math.round(val).toLocaleString()}
                </text>
              </g>
            );
          })}

          {polyA.includes(' ') && (
            <polyline fill="none" stroke="#3B82F6" strokeWidth="2.5" points={polyA} />
          )}
          {polyB.includes(' ') && (
            <polyline fill="none" stroke="#10B981" strokeWidth="2.5" points={polyB} />
          )}

          {points.map((pt, i) => {
            const x = xFor(i);
            const vA = seriesA[i];
            const vB = seriesB[i];
            return (
              <g
                key={pt.id}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect x={x - 14} y={padT} width={28} height={innerH} fill="transparent" />
                {typeof vA === 'number' && (
                  <circle cx={x} cy={yFor(vA)} r={hoverIdx === i ? 5 : 3.5} fill="#3B82F6" />
                )}
                {typeof vB === 'number' && (
                  <circle cx={x} cy={yFor(vB)} r={hoverIdx === i ? 5 : 3.5} fill="#10B981" />
                )}
                {(points.length <= 8 || i % 2 === 0 || i === points.length - 1) && (
                  <text
                    x={x}
                    y={height - 10}
                    textAnchor="middle"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {pt.period.slice(2, 10)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

// =========================================================================
// 1. BUSINESS ANALYTICS & LIVE STATISTICS VIEW
// =========================================================================
export const BusinessAnalyticsView: React.FC<{
  health: BusinessHealthSnapshot;
  onNavigate: (section: string) => void;
  onUsageBump: (used: number) => void;
}> = ({ health, onNavigate, onUsageBump }) => {
  const { notify } = useToast();
  const [granularity, setGranularity] = useState<'all' | MetricGranularity>('all');
  const [chartMode, setChartMode] = useState<'financial' | 'funnel'>('financial');
  const [comparePeriods, setComparePeriods] = useState(false);

  const [metrics, setMetrics] = useState<BusinessMetricEntry[]>([]);
  const [summary, setSummary] = useState<{
    totalRevenue: number | null;
    totalExpenses: number | null;
    totalProfit: number | null;
    totalSales: number | null;
    totalLeads: number | null;
    totalCustomers: number | null;
    avgConversionPct: number | null;
    totalMarketingSpend: number | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Entry form state
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 10));
  const [entryGranularity, setEntryGranularity] = useState<MetricGranularity>('monthly');
  const [revenue, setRevenue] = useState('');
  const [expenses, setExpenses] = useState('');
  const [profit, setProfit] = useState('');
  const [salesCount, setSalesCount] = useState('');
  const [leadsCount, setLeadsCount] = useState('');
  const [customersCount, setCustomersCount] = useState('');
  const [conversionRatePct, setConversionRatePct] = useState('');
  const [marketingSpend, setMarketingSpend] = useState('');
  const [socialEngagement, setSocialEngagement] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);

  // AI Explainer state
  const [focusQuestion, setFocusQuestion] = useState('');
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);

  const loadMetrics = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ metrics: BusinessMetricEntry[]; summary: typeof summary }>(
      `/api/analytics/metrics?granularity=${granularity}`
    )
      .then((res) => {
        setMetrics(res.metrics);
        setSummary(res.summary);
      })
      .catch((err: any) => setError(err?.message || 'Unable to load analytics.'))
      .finally(() => setLoading(false));
  }, [granularity]);

  useEffect(() => {
    loadMetrics();
  }, [loadMetrics]);

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/analytics/metrics', {
        method: 'POST',
        body: JSON.stringify({
          period,
          granularity: entryGranularity,
          revenue,
          expenses,
          profit,
          salesCount,
          leadsCount,
          customersCount,
          conversionRatePct,
          marketingSpend,
          socialEngagement,
          notes,
        }),
      });
      setRevenue('');
      setExpenses('');
      setProfit('');
      setSalesCount('');
      setLeadsCount('');
      setCustomersCount('');
      setConversionRatePct('');
      setMarketingSpend('');
      setSocialEngagement('');
      setNotes('');
      notify('Business metric recorded.', 'success');
      loadMetrics();
    } catch (err: any) {
      notify(err?.message || 'Unable to record metric.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSpreadsheetImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const base64Data = await readAsBase64(file);
      const res = await apiRequest<{ importedCount: number }>('/api/analytics/import', {
        method: 'POST',
        body: JSON.stringify({ base64Data, granularity: entryGranularity }),
      });
      notify(`Imported ${res.importedCount} metric period(s).`, 'success');
      loadMetrics();
    } catch (err: any) {
      notify(err?.message || 'Unable to import spreadsheet.', 'error');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const handleExplain = async () => {
    setExplaining(true);
    try {
      const res = await apiRequest<{ explanation: string; dailyAiUsed: number }>(
        '/api/analytics/explain',
        {
          method: 'POST',
          body: JSON.stringify({ focusQuestion }),
          timeoutMs: 45_000,
        }
      );
      setExplanation(res.explanation);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      notify(err?.message || 'Unable to explain analytics right now.', 'error');
    } finally {
      setExplaining(false);
    }
  };

  const comparison = useMemo(() => {
    if (!comparePeriods || metrics.length < 2) return null;
    const prev = metrics[metrics.length - 2];
    const curr = metrics[metrics.length - 1];
    const delta = (a: number | null, b: number | null) =>
      typeof a === 'number' && typeof b === 'number' ? Math.round((b - a) * 100) / 100 : null;
    return {
      prevPeriod: prev.period,
      currPeriod: curr.period,
      revenueDelta: delta(prev.revenue, curr.revenue),
      profitDelta: delta(prev.profit, curr.profit),
      leadsDelta: delta(prev.leadsCount, curr.leadsCount),
      customersDelta: delta(prev.customersCount, curr.customersCount),
    };
  }, [comparePeriods, metrics]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Business Analytics & Live Statistics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track real financial, sales, lead, customer, and marketing performance with grounded AI interpretation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            tabs={[
              { id: 'all', label: 'All' },
              { id: 'weekly', label: 'Weekly' },
              { id: 'monthly', label: 'Monthly' },
              { id: 'yearly', label: 'Yearly' },
            ]}
            activeTab={granularity}
            onChange={(id) => setGranularity(id as any)}
          />
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer min-h-[36px]">
            <Upload className="h-3.5 w-3.5" />
            <span>{importing ? 'Importing...' : 'Import CSV / XLSX'}</span>
            <input
              type="file"
              accept=".csv,.xls,.xlsx"
              onChange={handleSpreadsheetImport}
              className="sr-only"
              disabled={importing}
            />
          </label>
        </div>
      </div>

      {/* Business Health Grounded Banner */}
      <Card className="flex flex-wrap items-center justify-between gap-3 border-slate-200 dark:border-slate-800">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-slate-900 dark:text-white">
            Business Health Coverage:{' '}
            <span className="font-mono tabular-nums">
              {health.overallScore !== null ? `${health.overallScore}/100` : 'Insufficient Data'}
            </span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{health.confidenceNote}</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => onNavigate('health')}>
          Update Health Dimensions
        </Button>
      </Card>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <p className="text-xs text-slate-500">Recorded Revenue</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {metrics.length === 0 ? 'No data yet' : formatNum(summary?.totalRevenue, '$')}
          </p>
          <p className="mt-1 text-[11px] font-mono text-slate-500">
            Expenses: {formatNum(summary?.totalExpenses, '$')}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-slate-500">Recorded Net Profit</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {metrics.length === 0 ? 'No data yet' : formatNum(summary?.totalProfit, '$')}
          </p>
          <p className="mt-1 text-[11px] font-mono text-slate-500">
            Marketing Spend: {formatNum(summary?.totalMarketingSpend, '$')}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-slate-500">Sales & Customers</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {metrics.length === 0 ? 'No data yet' : formatNum(summary?.totalCustomers)}
          </p>
          <p className="mt-1 text-[11px] font-mono text-slate-500">
            Sales Count: {formatNum(summary?.totalSales)} · Leads: {formatNum(summary?.totalLeads)}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-slate-500">Avg Conversion Rate</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {metrics.length === 0 ? 'No data yet' : formatNum(summary?.avgConversionPct, '', '%')}
          </p>
          <p className="mt-1 text-[11px] font-mono text-slate-500">
            {metrics.length} recorded period{metrics.length === 1 ? '' : 's'}
          </p>
        </Card>
      </div>

      {/* Interactive Chart + AI Explainer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Performance Trends
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <Tabs
                tabs={[
                  { id: 'financial', label: 'Revenue & Profit' },
                  { id: 'funnel', label: 'Leads & Customers' },
                ]}
                activeTab={chartMode}
                onChange={(id) => setChartMode(id as any)}
              />
              {metrics.length >= 2 && (
                <button
                  type="button"
                  onClick={() => setComparePeriods((v) => !v)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                    comparePeriods
                      ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Compare Last 2
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <LoadingSkeleton rows={4} />
          ) : error ? (
            <ErrorBanner message={error} onRetry={loadMetrics} />
          ) : (
            <PerformanceSvgChart metrics={metrics} mode={chartMode} />
          )}

          {comparison && (
            <div className="rounded-lg border border-blue-500/30 bg-blue-600/5 p-3 text-xs font-mono grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <p className="text-[10px] text-slate-500">Period Shift</p>
                <p className="text-slate-900 dark:text-white">
                  {comparison.prevPeriod.slice(5)} → {comparison.currPeriod.slice(5)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500">Revenue Delta</p>
                <p className="text-slate-900 dark:text-white">{formatNum(comparison.revenueDelta, '$')}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500">Profit Delta</p>
                <p className="text-slate-900 dark:text-white">{formatNum(comparison.profitDelta, '$')}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500">Customers Delta</p>
                <p className="text-slate-900 dark:text-white">{formatNum(comparison.customersDelta)}</p>
              </div>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-blue-500" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                AI Analytics Explainer
              </h2>
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Eminex interprets only your recorded numbers: What is happening → Why → What to do next.
          </p>
          <Input
            label="Focus Question (optional)"
            value={focusQuestion}
            onChange={(e) => setFocusQuestion(e.target.value)}
            placeholder="e.g. Why did profit dip despite higher leads?"
          />
          <Button
            className="w-full"
            disabled={metrics.length === 0}
            loading={explaining}
            onClick={handleExplain}
          >
            <BarChart3 className="h-4 w-4" />
            <span>Explain Real Performance</span>
          </Button>
          {metrics.length === 0 ? (
            <p className="text-xs text-slate-500">
              No data available yet. Add or import at least one metric period below before running AI interpretation.
            </p>
          ) : (
            explanation && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 max-h-72 overflow-y-auto">
                <MarkdownView content={explanation} />
              </div>
            )
          )}
        </Card>
      </div>

      {/* Add Metric Entry Form & Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5">
          <form onSubmit={handleSaveEntry} className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Record Business Metrics
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Period Date"
                type="date"
                required
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              />
              <Select
                label="Granularity"
                value={entryGranularity}
                onChange={(e) => setEntryGranularity(e.target.value as MetricGranularity)}
                options={[
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'yearly', label: 'Yearly' },
                ]}
              />
              <Input
                label="Revenue ($)"
                type="number"
                step="any"
                value={revenue}
                onChange={(e) => setRevenue(e.target.value)}
                placeholder="e.g. 12400"
              />
              <Input
                label="Expenses ($)"
                type="number"
                step="any"
                value={expenses}
                onChange={(e) => setExpenses(e.target.value)}
                placeholder="e.g. 7200"
              />
              <Input
                label="Profit ($) — auto if blank"
                type="number"
                step="any"
                value={profit}
                onChange={(e) => setProfit(e.target.value)}
              />
              <Input
                label="Sales Count"
                type="number"
                value={salesCount}
                onChange={(e) => setSalesCount(e.target.value)}
              />
              <Input
                label="Leads Count"
                type="number"
                value={leadsCount}
                onChange={(e) => setLeadsCount(e.target.value)}
              />
              <Input
                label="Customers Count"
                type="number"
                value={customersCount}
                onChange={(e) => setCustomersCount(e.target.value)}
              />
              <Input
                label="Conversion Rate (%)"
                type="number"
                step="any"
                value={conversionRatePct}
                onChange={(e) => setConversionRatePct(e.target.value)}
              />
              <Input
                label="Marketing Spend ($)"
                type="number"
                step="any"
                value={marketingSpend}
                onChange={(e) => setMarketingSpend(e.target.value)}
              />
            </div>
            <Input
              label="Social Engagement / Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context for this period..."
            />
            <Button type="submit" className="w-full" loading={saving}>
              <Plus className="h-4 w-4" />
              <span>Save Period Metrics</span>
            </Button>
          </form>
        </Card>

        <Card padding="none" className="lg:col-span-7 overflow-x-auto">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Recorded Periods ({metrics.length})
            </h2>
          </div>
          {metrics.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No data available yet. Record your first period on the left or import a CSV / Excel file.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="px-3.5 py-2.5">Period</th>
                  <th className="px-3.5 py-2.5">Revenue</th>
                  <th className="px-3.5 py-2.5">Expenses</th>
                  <th className="px-3.5 py-2.5">Profit</th>
                  <th className="px-3.5 py-2.5">Leads / Cust</th>
                  <th className="px-3.5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                {[...metrics].reverse().map((m) => (
                  <tr key={m.id}>
                    <td className="px-3.5 py-2.5">
                      <span className="text-slate-900 dark:text-white">{m.period}</span>
                      <span className="block text-[10px] text-slate-500">{m.granularity}</span>
                    </td>
                    <td className="px-3.5 py-2.5">{formatNum(m.revenue, '$')}</td>
                    <td className="px-3.5 py-2.5">{formatNum(m.expenses, '$')}</td>
                    <td className="px-3.5 py-2.5">{formatNum(m.profit, '$')}</td>
                    <td className="px-3.5 py-2.5">
                      {formatNum(m.leadsCount)} / {formatNum(m.customersCount)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <button
                        type="button"
                        aria-label="Delete metric"
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/analytics/metrics/${m.id}`, { method: 'DELETE' });
                            loadMetrics();
                            notify('Period removed.', 'info');
                          } catch (err: any) {
                            notify(err?.message || 'Unable to delete entry.', 'error');
                          }
                        }}
                        className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
};

// =========================================================================
// 2. MARKET INTELLIGENCE & COMPETITOR INTELLIGENCE VIEW
// =========================================================================
export const MarketAndCompetitorView: React.FC<{
  onUsageBump: (used: number) => void;
}> = ({ onUsageBump }) => {
  const { notify } = useToast();
  const [tab, setTab] = useState<'market' | 'competitors'>('market');

  // Market Research state
  const [researchList, setResearchList] = useState<MarketResearchRecord[]>([]);
  const [selectedResearchId, setSelectedResearchId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState('');
  const [region, setRegion] = useState('');
  const [runningResearch, setRunningResearch] = useState(false);

  // Competitor state
  const [competitors, setCompetitors] = useState<CompetitorRecord[]>([]);
  const [selectedCompId, setSelectedCompId] = useState<string | null>(null);
  const [compForm, setCompForm] = useState({
    name: '',
    websiteOrHandle: '',
    productsServices: '',
    positioning: '',
    targetAudience: '',
    marketingChannels: '',
    socialPresence: '',
    strengths: '',
    weaknesses: '',
  });
  const [savingComp, setSavingComp] = useState(false);
  const [analyzingCompId, setAnalyzingCompId] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ research: MarketResearchRecord[] }>('/api/market-research')
      .then((res) => {
        setResearchList(res.research);
        if (res.research[0]) setSelectedResearchId(res.research[0].id);
      })
      .catch(() => {});

    apiRequest<{ competitors: CompetitorRecord[] }>('/api/competitors')
      .then((res) => {
        setCompetitors(res.competitors);
        if (res.competitors[0]) setSelectedCompId(res.competitors[0].id);
      })
      .catch(() => {});
  }, []);

  const runResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setRunningResearch(true);
    try {
      const res = await apiRequest<{ research: MarketResearchRecord; dailyAiUsed: number }>(
        '/api/market-research',
        {
          method: 'POST',
          body: JSON.stringify({ query, sector, region }),
          timeoutMs: 55_000,
        }
      );
      setResearchList((prev) => [res.research, ...prev]);
      setSelectedResearchId(res.research.id);
      setQuery('');
      onUsageBump(res.dailyAiUsed);
      notify('Market intelligence brief generated.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to run market research.', 'error');
    } finally {
      setRunningResearch(false);
    }
  };

  const addCompetitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compForm.name.trim()) return;
    setSavingComp(true);
    try {
      const res = await apiRequest<{ competitor: CompetitorRecord }>('/api/competitors', {
        method: 'POST',
        body: JSON.stringify(compForm),
      });
      setCompetitors((prev) => [res.competitor, ...prev]);
      setSelectedCompId(res.competitor.id);
      setCompForm({
        name: '',
        websiteOrHandle: '',
        productsServices: '',
        positioning: '',
        targetAudience: '',
        marketingChannels: '',
        socialPresence: '',
        strengths: '',
        weaknesses: '',
      });
      notify('Competitor profile saved.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save competitor.', 'error');
    } finally {
      setSavingComp(false);
    }
  };

  const analyzeCompetitor = async (id: string) => {
    setAnalyzingCompId(id);
    try {
      const res = await apiRequest<{ competitor: CompetitorRecord; dailyAiUsed: number }>(
        `/api/competitors/${id}/analyze`,
        { method: 'POST', timeoutMs: 45_000 }
      );
      setCompetitors((prev) => prev.map((c) => (c.id === id ? res.competitor : c)));
      setSelectedCompId(id);
      onUsageBump(res.dailyAiUsed);
      notify('Competitor comparison completed.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to analyze competitor.', 'error');
    } finally {
      setAnalyzingCompId(null);
    }
  };

  const activeResearch = researchList.find((r) => r.id === selectedResearchId) ?? researchList[0] ?? null;
  const activeComp = competitors.find((c) => c.id === selectedCompId) ?? competitors[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Market & Competitor Intelligence
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Separate verified market findings from AI estimates, and benchmark competitors against your Business Memory.
          </p>
        </div>
        <Tabs
          tabs={[
            { id: 'market', label: 'Market Intelligence' },
            { id: 'competitors', label: `Competitors (${competitors.length})` },
          ]}
          activeTab={tab}
          onChange={(id) => setTab(id as any)}
        />
      </div>

      {tab === 'market' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-4">
            <Card>
              <form onSubmit={runResearch} className="space-y-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Run Market Research
                </h2>
                <TextArea
                  label="Market Question or Trend"
                  rows={3}
                  required
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. Commercial interior finishing demand & buyer expectations in Lagos"
                />
                <Input
                  label="Sector / Niche"
                  value={sector}
                  onChange={(e) => setSector(e.target.value)}
                  placeholder="e.g. Real Estate, B2B SaaS, Healthcare"
                />
                <Input
                  label="Target Region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="e.g. Nigeria, West Africa, UK"
                />
                <Button type="submit" className="w-full" loading={runningResearch}>
                  <Globe className="h-4 w-4" />
                  <span>Research Market</span>
                </Button>
              </form>
            </Card>

            <Card padding="sm">
              <h3 className="px-2 py-1 text-xs font-semibold text-slate-500">
                Saved Research Briefs ({researchList.length})
              </h3>
              <div className="mt-1 space-y-1 max-h-60 overflow-y-auto">
                {researchList.map((r) => (
                  <div
                    key={r.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                      activeResearch?.id === r.id
                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedResearchId(r.id)}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      {r.query}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete research"
                      onClick={async () => {
                        await apiRequest(`/api/market-research/${r.id}`, { method: 'DELETE' });
                        setResearchList((prev) => prev.filter((x) => x.id !== r.id));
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

          <div className="lg:col-span-8">
            {!activeResearch ? (
              <EmptyState
                title="No market research briefs yet"
                description="Ask Eminex about your market, pricing benchmarks, buyer behavior, or regional trends. Verified facts are strictly separated from AI estimates."
              />
            ) : (
              <Card className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {activeResearch.query}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {activeResearch.sector || 'General Sector'} · {activeResearch.region || 'Global'} ·{' '}
                      {activeResearch.groundingUsed ? 'Web Grounding Attached' : 'Strategic Framework Mode'}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Verified Information</span>
                  </div>
                  <ul className="list-disc ml-5 space-y-1 text-xs text-slate-700 dark:text-slate-200">
                    {activeResearch.verifiedInformation.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                  {activeResearch.sources.length > 0 && (
                    <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap gap-2">
                      {activeResearch.sources.map((src, i) => (
                        <a
                          key={i}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-mono text-blue-600 dark:text-blue-400 underline truncate max-w-xs"
                        >
                          {src.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-slate-900 dark:text-white">AI Strategic Analysis</p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {activeResearch.aiAnalysis.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5">
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      AI Estimates & Forecasts (Unverified)
                    </p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {activeResearch.aiEstimatesAndForecasts.length === 0 ? (
                        <li>No forecasts required.</li>
                      ) : (
                        activeResearch.aiEstimatesAndForecasts.map((f, i) => <li key={i}>{f}</li>)
                      )}
                    </ul>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-slate-900 dark:text-white">Opportunities</p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {activeResearch.keyOpportunities.map((o, i) => (
                        <li key={i}>{o}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-slate-900 dark:text-white">Risks</p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {activeResearch.keyRisks.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="font-semibold text-blue-600 dark:text-blue-400">Recommended Next Steps</p>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {activeResearch.recommendedNextSteps.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Card>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <Card>
              <form onSubmit={addCompetitor} className="space-y-3">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Add Competitor Profile
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Competitor Name"
                    required
                    value={compForm.name}
                    onChange={(e) => setCompForm({ ...compForm, name: e.target.value })}
                  />
                  <Input
                    label="Website or Handle"
                    value={compForm.websiteOrHandle}
                    onChange={(e) => setCompForm({ ...compForm, websiteOrHandle: e.target.value })}
                  />
                </div>
                <Input
                  label="Products / Services"
                  value={compForm.productsServices}
                  onChange={(e) => setCompForm({ ...compForm, productsServices: e.target.value })}
                />
                <Input
                  label="Positioning & Target Audience"
                  value={compForm.positioning}
                  onChange={(e) => setCompForm({ ...compForm, positioning: e.target.value })}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Marketing Channels"
                    value={compForm.marketingChannels}
                    onChange={(e) => setCompForm({ ...compForm, marketingChannels: e.target.value })}
                  />
                  <Input
                    label="Social Presence"
                    value={compForm.socialPresence}
                    onChange={(e) => setCompForm({ ...compForm, socialPresence: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <TextArea
                    label="Observed Strengths"
                    rows={2}
                    value={compForm.strengths}
                    onChange={(e) => setCompForm({ ...compForm, strengths: e.target.value })}
                  />
                  <TextArea
                    label="Observed Weaknesses"
                    rows={2}
                    value={compForm.weaknesses}
                    onChange={(e) => setCompForm({ ...compForm, weaknesses: e.target.value })}
                  />
                </div>
                <Button type="submit" className="w-full" loading={savingComp}>
                  <Plus className="h-4 w-4" />
                  <span>Save Competitor</span>
                </Button>
              </form>
            </Card>

            <Card padding="sm">
              <h3 className="px-2 py-1 text-xs font-semibold text-slate-500">
                Tracked Competitors ({competitors.length})
              </h3>
              <div className="mt-1 space-y-1 max-h-56 overflow-y-auto">
                {competitors.map((c) => (
                  <div
                    key={c.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                      activeComp?.id === c.id
                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCompId(c.id)}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      {c.name}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete competitor"
                      onClick={async () => {
                        await apiRequest(`/api/competitors/${c.id}`, { method: 'DELETE' });
                        setCompetitors((prev) => prev.filter((x) => x.id !== c.id));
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
            {!activeComp ? (
              <EmptyState
                title="No competitors added yet"
                description="Save key competitors on the left to compare positioning, strengths, weaknesses, and discover your strategic market gap."
              />
            ) : (
              <Card className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {activeComp.name}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {activeComp.websiteOrHandle || 'No handle/URL'} ·{' '}
                      {activeComp.marketingChannels || 'Channels unset'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    loading={analyzingCompId === activeComp.id}
                    onClick={() => analyzeCompetitor(activeComp.id)}
                  >
                    <Swords className="h-3.5 w-3.5" />
                    <span>Analyze & Compare</span>
                  </Button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-white">Products & Positioning</p>
                    <p className="text-slate-600 dark:text-slate-300">
                      {activeComp.productsServices || 'Not specified'}
                    </p>
                    <p className="text-slate-500">{activeComp.positioning}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-white">Observed Strengths & Gaps</p>
                    <p className="text-emerald-600 dark:text-emerald-400">+ {activeComp.strengths || 'Unset'}</p>
                    <p className="text-amber-600 dark:text-amber-400">- {activeComp.weaknesses || 'Unset'}</p>
                  </div>
                </div>

                {activeComp.latestAiComparison ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2">
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                      <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Where You Are Stronger
                      </p>
                      <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                        {activeComp.latestAiComparison.whereYouAreStronger.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5">
                      <p className="font-semibold text-amber-700 dark:text-amber-300">
                        Where Competitor Is Stronger
                      </p>
                      <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                        {activeComp.latestAiComparison.whereCompetitorIsStronger.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <p className="font-semibold text-slate-900 dark:text-white">Market Gap</p>
                      <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                        {activeComp.latestAiComparison.marketGap.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-blue-500/30 bg-blue-600/5 p-3.5">
                      <p className="font-semibold text-blue-600 dark:text-blue-400">What To Do Next</p>
                      <ul className="mt-2 list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                        {activeComp.latestAiComparison.whatToDoNext.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Click <strong>Analyze & Compare</strong> above to benchmark this competitor against your Business Memory.
                  </p>
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
