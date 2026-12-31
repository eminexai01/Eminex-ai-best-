import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import type {
  BusinessDiagnosis,
  BusinessHealthSnapshot,
  DiagnosisVisualRecommendation,
  HealthDimensionInput,
  Strategy,
  StrategyCategory,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

// --- 1. Business Health Score View ---
export const BusinessHealthView: React.FC<{
  health: BusinessHealthSnapshot;
  onHealthUpdate: (next: BusinessHealthSnapshot) => void;
}> = ({ health, onHealthUpdate }) => {
  const { notify } = useToast();
  const [draftDims, setDraftDims] = useState<HealthDimensionInput[]>(health.dimensions);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  React.useEffect(() => {
    setDraftDims(health.dimensions);
  }, [health.dimensions]);

  const updateScore = (key: string, raw: string) => {
    setDraftDims((prev) =>
      prev.map((d) => {
        if (d.key !== key) return d;
        if (raw === '') return { ...d, score: null };
        const n = Math.max(0, Math.min(100, Number(raw)));
        return { ...d, score: Number.isNaN(n) ? d.score : n };
      })
    );
  };

  const updateNote = (key: string, note: string) => {
    setDraftDims((prev) => prev.map((d) => (d.key === key ? { ...d, metricNote: note } : d)));
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiRequest<{ health: BusinessHealthSnapshot }>('/api/health-score', {
        method: 'PUT',
        body: JSON.stringify({ dimensions: draftDims }),
      });
      onHealthUpdate(res.health);
      setDraftDims(res.health.dimensions);
      notify('Business Health metrics updated.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Unable to save health dimensions.';
      setSaveError(msg);
      notify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Business Health Score
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Transparent 10-dimension operational assessment derived strictly from your entered data.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-4 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Composite Health Index
            </p>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-5xl font-bold text-slate-900 dark:text-white tabular-nums">
                {health.overallScore !== null ? health.overallScore : '--'}
              </span>
              <span className="font-mono text-sm text-slate-500 dark:text-slate-400">/ 100</span>
            </div>
            {health.previousOverallScore !== null &&
              health.previousOverallScore !== undefined &&
              health.scoreDelta !== null &&
              health.scoreDelta !== undefined && (
                <p className="mt-2 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  Previous: {health.previousOverallScore}/100 · Change:{' '}
                  <span
                    className={
                      health.scoreDelta > 0
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : health.scoreDelta < 0
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : 'text-slate-500'
                    }
                  >
                    {health.scoreDelta > 0 ? `+${health.scoreDelta}` : health.scoreDelta}
                  </span>
                </p>
              )}
            <p className="mt-2 font-mono text-xs text-blue-600 dark:text-blue-400 tabular-nums">
              Data coverage: {health.coverageCount} / {health.totalDimensions} dimensions
            </p>
            <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {health.confidenceNote}
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            {health.dimensions.map((d) => (
              <div key={d.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">{d.label}</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                    {d.score !== null ? `${d.score}` : 'Unset'}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      d.score === null
                        ? 'bg-transparent'
                        : d.score >= 70
                        ? 'bg-emerald-500'
                        : d.score >= 45
                        ? 'bg-amber-500'
                        : 'bg-red-500'
                    }`}
                    style={{ width: `${d.score ?? 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-8">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Update Dimension Scores & Evidence Notes
              </h2>
              <Button type="submit" size="sm" loading={saving}>
                Save Health Inputs
              </Button>
            </div>

            {saveError && <ErrorBanner message={saveError} onRetry={() => handleSave()} />}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {draftDims.map((dim) => (
                <div
                  key={dim.key}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 bg-slate-50/60 dark:bg-[#070B14]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor={`health-${dim.key}`}
                      className="text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {dim.label}
                    </label>
                    <input
                      id={`health-${dim.key}`}
                      type="number"
                      min={0}
                      max={100}
                      placeholder="0–100"
                      value={dim.score ?? ''}
                      onChange={(e) => updateScore(dim.key, e.target.value)}
                      className="w-20 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-2.5 py-1 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <input
                    type="text"
                    value={dim.metricNote}
                    onChange={(e) => updateNote(dim.key, e.target.value)}
                    placeholder="Evidence or KPI note (e.g. Monthly churn 4.2%)"
                    className="w-full rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424] px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-300"
                  />
                </div>
              ))}
            </div>
          </form>
        </Card>
      </div>

      {/* Structured Score -> Problem -> Evidence -> Recommendation -> Priority Breakdown */}
      {health.dimensionInsights && health.dimensionInsights.length > 0 && (
        <Card className="space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Score → Problem → Evidence → Recommendation → Priority
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Actionable diagnostic interpretation strictly tied to the scores and evidence notes you provided.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {health.dimensionInsights.map((ins) => (
              <div
                key={ins.key}
                className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2 bg-slate-50/50 dark:bg-[#070B14] text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-display font-semibold text-slate-900 dark:text-white">
                      {ins.label}
                    </span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                      {ins.score !== null ? `${ins.score}/100` : 'Unset'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                        ins.statusLabel === 'Strong'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                          : ins.statusLabel === 'Watch'
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                          : ins.statusLabel === 'At Risk'
                          ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      {ins.statusLabel}
                    </span>
                    <span
                      className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                        ins.priority === 'Critical'
                          ? 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-300'
                          : ins.priority === 'High'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          : 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                      }`}
                    >
                      {ins.priority}
                    </span>
                  </div>
                </div>
                <p className="text-slate-700 dark:text-slate-200">
                  <strong className="text-slate-900 dark:text-white">Problem:</strong> {ins.problem}
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  <strong className="text-slate-800 dark:text-slate-200">Evidence:</strong> {ins.evidence}
                </p>
                <p className="text-blue-700 dark:text-blue-300">
                  <strong>Recommendation:</strong> {ins.recommendation}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};

// --- 2. Business Diagnosis Engine ---
export const DiagnosisView: React.FC<{
  diagnoses: BusinessDiagnosis[];
  onDiagnosesChange: (next: BusinessDiagnosis[]) => void;
  onActionCreated: () => void;
  onUsageBump: (used: number) => void;
  onCreateVisualSolution?: (rec: DiagnosisVisualRecommendation, diagnosisId: string) => void;
}> = ({ diagnoses, onDiagnosesChange, onActionCreated, onUsageBump, onCreateVisualSolution }) => {
  const { notify } = useToast();
  const [problem, setProblem] = useState('');
  const [extraContext, setExtraContext] = useState('');
  const [loading, setLoading] = useState(false);
  const [convertingSolId, setConvertingSolId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(diagnoses[0]?.id ?? null);

  const selected = diagnoses.find((d) => d.id === selectedId) ?? diagnoses[0] ?? null;

  const convertSolutionToAction = async (diagnosisId: string, solutionId: string) => {
    setConvertingSolId(solutionId);
    try {
      await apiRequest(`/api/diagnoses/${diagnosisId}/convert-solution`, {
        method: 'POST',
        body: JSON.stringify({ solutionId }),
      });
      onActionCreated();
      notify('Solution converted into an Action Plan item.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to convert solution to Action Plan.', 'error');
    } finally {
      setConvertingSolId(null);
    }
  };

  const runDiagnosis = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!problem.trim()) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ diagnosis: BusinessDiagnosis; dailyAiUsed: number }>(
        '/api/diagnoses',
        {
          method: 'POST',
          body: JSON.stringify({ problemStatement: problem, extraContext }),
          timeoutMs: 50_000,
        }
      );
      const next = [res.diagnosis, ...diagnoses];
      onDiagnosesChange(next);
      setSelectedId(res.diagnosis.id);
      setProblem('');
      setExtraContext('');
      onUsageBump(res.dailyAiUsed);
      notify('Structured diagnosis completed.', 'success');
    } catch (err: any) {
      setError(err?.message || 'Unable to run business diagnosis.');
    } finally {
      setLoading(false);
    }
  };

  const pushRecommendedAction = async (act: {
    task: string;
    priority: 'High' | 'Medium' | 'Low';
    kpi: string;
    reason: string;
  }) => {
    try {
      await apiRequest('/api/action-plans', {
        method: 'POST',
        body: JSON.stringify({
          task: act.task,
          description: act.reason,
          priority: act.priority,
          kpi: act.kpi,
          status: 'Not started',
        }),
      });
      onActionCreated();
      notify('Added recommended action to Action Plans.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to add action item.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          Business Diagnosis Engine
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Separate surface symptoms from underlying root causes, risks, and prioritized interventions.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <form onSubmit={runDiagnosis} className="space-y-3.5">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Run New Diagnosis
              </h2>
              <TextArea
                label="Problem Statement"
                rows={4}
                required
                value={problem}
                onChange={(e) => setProblem(e.target.value)}
                placeholder="e.g. Inbound leads grew 20% but closed revenue declined for 2 consecutive months."
              />
              <TextArea
                label="Known Metrics or Constraints (Optional)"
                rows={2}
                value={extraContext}
                onChange={(e) => setExtraContext(e.target.value)}
                placeholder="e.g. Average deal size $1,200, 2 sales reps, pricing unchanged since last year."
              />
              {error && <ErrorBanner message={error} />}
              <Button type="submit" className="w-full" loading={loading}>
                Diagnose Root Causes
              </Button>
            </form>
          </Card>

          <Card padding="sm">
            <h3 className="px-2 py-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
              Diagnosis History ({diagnoses.length})
            </h3>
            <div className="mt-1 space-y-1 max-h-72 overflow-y-auto">
              {diagnoses.length === 0 ? (
                <p className="px-2 py-4 text-xs text-slate-500">No diagnoses recorded yet.</p>
              ) : (
                diagnoses.map((d) => (
                  <div
                    key={d.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                      selected?.id === d.id
                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(d.id)}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      {d.problemStatement}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete diagnosis"
                      onClick={async () => {
                        try {
                          await apiRequest(`/api/diagnoses/${d.id}`, { method: 'DELETE' });
                          const next = diagnoses.filter((x) => x.id !== d.id);
                          onDiagnosesChange(next);
                          if (selectedId === d.id) setSelectedId(next[0]?.id ?? null);
                          notify('Diagnosis deleted.', 'info');
                        } catch (err: any) {
                          notify(err?.message || 'Unable to delete diagnosis.', 'error');
                        }
                      }}
                      className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        <div className="lg:col-span-8">
          {!selected ? (
            <EmptyState
              title="No diagnosis selected"
              description="Submit a business problem on the left to generate a structured root-cause investigation."
            />
          ) : (
            <Card className="space-y-6">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Diagnosis Record · {new Date(selected.createdAt).toLocaleString()}
                </p>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                  {selected.problemStatement}
                </h2>
              </div>

              {/* What is Working vs What is Weak */}
              {((selected.workingAreas && selected.workingAreas.length > 0) ||
                (selected.weakAreas && selected.weakAreas.length > 0)) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
                    <h3 className="font-display text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>What Is Working</span>
                    </h3>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {(selected.workingAreas || []).map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
                    <h3 className="font-display text-xs font-semibold text-amber-700 dark:text-amber-300">
                      What Is Weak / Vulnerable
                    </h3>
                    <ul className="mt-2 list-disc ml-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {(selected.weakAreas || []).map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                    Observed Symptoms
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {selected.symptoms.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                    Identified Root Causes
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {selected.rootCauses.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                    Possible Contributing Causes
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {selected.possibleCauses.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="font-display text-xs font-semibold text-red-600 dark:text-red-400">
                    Business Risks if Unresolved
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {selected.risks.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Root Causes vs Hypotheses */}
              {selected.causesWithHypotheses && selected.causesWithHypotheses.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Observed Factors vs Analytical Hypotheses
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {selected.causesWithHypotheses.map((ch, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                              ch.classification === 'Observed Factor'
                                ? 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                                : 'border-purple-500/30 bg-purple-500/10 text-purple-600 dark:text-purple-300'
                            }`}
                          >
                            {ch.classification}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {ch.confidence} confidence
                          </span>
                        </div>
                        <p className="font-semibold text-slate-900 dark:text-white">{ch.cause}</p>
                        <p className="text-slate-600 dark:text-slate-400">{ch.rationale}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Prioritized Problems
                </h3>
                <div className="mt-2 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {selected.prioritizedProblems.map((p, i) => (
                    <div key={i} className="p-3.5 flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-white">{p.issue}</p>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{p.rationale}</p>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold shrink-0 ${
                          p.severity === 'High'
                            ? 'text-red-500'
                            : p.severity === 'Medium'
                            ? 'text-amber-500'
                            : 'text-slate-500'
                        }`}
                      >
                        {p.severity}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Multiple Personalized Solution Options (3-4 options + 1-click Action Plan conversion) */}
              {selected.solutions && selected.solutions.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-blue-500" />
                    <span>Recommended Solution Options ({selected.solutions.length})</span>
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {selected.solutions.map((sol) => (
                      <div
                        key={sol.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 bg-slate-50/50 dark:bg-[#070B14] flex flex-col justify-between text-xs"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                              {sol.title}
                            </span>
                            <div className="flex items-center gap-1 font-mono text-[10px]">
                              <span className="rounded border border-slate-300 dark:border-slate-700 px-1.5 py-0.5">
                                {sol.difficulty} Effort
                              </span>
                              <span className="rounded border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-300 px-1.5 py-0.5">
                                {sol.priority}
                              </span>
                            </div>
                          </div>
                          <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                            <strong>What to do:</strong> {sol.whatToDo}
                          </p>
                          <p className="text-slate-600 dark:text-slate-400">
                            <strong>Why it may work:</strong> {sol.whyItMayWork}
                          </p>
                          <p className="text-emerald-700 dark:text-emerald-300">
                            <strong>Expected outcome:</strong> {sol.expectedOutcome}
                          </p>
                          <p className="text-slate-500">
                            <strong>Next step:</strong> {sol.nextStep}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          loading={convertingSolId === sol.id}
                          onClick={() => convertSolutionToAction(selected.id, sol.id)}
                        >
                          <CheckSquare className="h-3.5 w-3.5" />
                          <span>Convert to Action Plan</span>
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Diagnosis -> Visual Solution Recommendation */}
              {selected.visualRecommendation?.shouldSuggest && (
                <div className="rounded-xl border border-blue-500/40 bg-blue-600/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1 text-xs">
                    <div className="flex items-center gap-2 font-display text-sm font-semibold text-blue-700 dark:text-blue-300">
                      <ImageIcon className="h-4 w-4" />
                      <span>Recommended Visual Marketing Solution</span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                      {selected.visualRecommendation.reason}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Suggested: {selected.visualRecommendation.suggestedCategory} ·{' '}
                      {selected.visualRecommendation.suggestedPlatform}
                    </p>
                  </div>
                  {onCreateVisualSolution && (
                    <Button
                      size="sm"
                      className="shrink-0"
                      onClick={() =>
                        onCreateVisualSolution(selected.visualRecommendation!, selected.id)
                      }
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>Create Visual Solution</span>
                    </Button>
                  )}
                </div>
              )}

              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Recommended Actions
                </h3>
                <div className="mt-2 space-y-2.5">
                  {selected.recommendedActions.map((a, i) => (
                    <div
                      key={i}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-white">
                          {a.task}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                          {a.reason} · KPI: <span className="font-mono">{a.kpi}</span>
                        </p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => pushRecommendedAction(a)}>
                        <CheckSquare className="h-3.5 w-3.5" />
                        <span>Add to Actions</span>
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              {selected.missingInformation.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
                  <h3 className="font-display text-xs font-semibold text-amber-600 dark:text-amber-400">
                    Missing Context Needed for Higher Precision
                  </h3>
                  <ul className="mt-1.5 list-disc ml-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {selected.missingInformation.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};

// --- 3. Strategy Engine ---
const STRATEGY_CATEGORIES: { value: StrategyCategory; label: string }[] = [
  { value: 'business', label: 'Business Strategy' },
  { value: 'marketing', label: 'Marketing Strategy' },
  { value: 'sales', label: 'Sales Strategy' },
  { value: 'growth', label: 'Growth Strategy' },
  { value: 'customer_acquisition', label: 'Customer Acquisition Strategy' },
  { value: 'positioning', label: 'Positioning Strategy' },
  { value: 'operational', label: 'Operational Strategy' },
];

export const StrategyView: React.FC<{
  strategies: Strategy[];
  onStrategiesChange: (next: Strategy[]) => void;
  onActionsConverted: () => void;
  onUsageBump: (used: number) => void;
}> = ({ strategies, onStrategiesChange, onActionsConverted, onUsageBump }) => {
  const { notify } = useToast();
  const [category, setCategory] = useState<StrategyCategory>('growth');
  const [goalFocus, setGoalFocus] = useState('');
  const [constraints, setConstraints] = useState('');
  const [creating, setCreating] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(strategies[0]?.id ?? null);

  const selected = strategies.find((s) => s.id === selectedId) ?? strategies[0] ?? null;

  const createAiStrategy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalFocus.trim()) return;
    setError(null);
    setCreating(true);
    try {
      const res = await apiRequest<{ strategy: Strategy; dailyAiUsed: number }>('/api/strategies', {
        method: 'POST',
        body: JSON.stringify({ mode: 'ai', category, goalFocus, constraints }),
        timeoutMs: 50_000,
      });
      onStrategiesChange([res.strategy, ...strategies]);
      setSelectedId(res.strategy.id);
      setGoalFocus('');
      setConstraints('');
      onUsageBump(res.dailyAiUsed);
      notify('Strategy built and saved.', 'success');
    } catch (err: any) {
      setError(err?.message || 'Unable to generate strategy.');
    } finally {
      setCreating(false);
    }
  };

  const convertToActionPlan = async (strategyId: string) => {
    setConvertingId(strategyId);
    try {
      const res = await apiRequest<{ actions: any[]; dailyAiUsed: number }>(
        `/api/strategies/${strategyId}/convert-to-actions`,
        { method: 'POST', timeoutMs: 50_000 }
      );
      onActionsConverted();
      onUsageBump(res.dailyAiUsed);
      notify(`Created ${res.actions.length} executable tasks in Action Plans.`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to convert strategy to action plan.', 'error');
    } finally {
      setConvertingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          Strategy Engine
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Architect structured strategies across 7 disciplines and convert them directly into executable action plans.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <form onSubmit={createAiStrategy} className="space-y-3.5">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Build New Strategy
              </h2>
              <Select
                label="Strategy Type"
                value={category}
                onChange={(e) => setCategory(e.target.value as StrategyCategory)}
                options={STRATEGY_CATEGORIES}
              />
              <TextArea
                label="Strategic Objective"
                rows={3}
                required
                value={goalFocus}
                onChange={(e) => setGoalFocus(e.target.value)}
                placeholder="e.g. Increase recurring B2B contracts from 12 to 30 within 90 days"
              />
              <Input
                label="Constraints / Budget / Horizon"
                value={constraints}
                onChange={(e) => setConstraints(e.target.value)}
                placeholder="e.g. 90-day horizon, $1,500 monthly marketing cap"
              />
              {error && <ErrorBanner message={error} />}
              <Button type="submit" className="w-full" loading={creating}>
                <Plus className="h-4 w-4" />
                <span>Architect Strategy</span>
              </Button>
            </form>
          </Card>

          <Card padding="sm">
            <h3 className="px-2 py-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
              Saved Strategies ({strategies.length})
            </h3>
            <div className="mt-1 space-y-1 max-h-72 overflow-y-auto">
              {strategies.length === 0 ? (
                <p className="px-2 py-4 text-xs text-slate-500">No strategies created yet.</p>
              ) : (
                strategies.map((s) => (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                      selected?.id === s.id
                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(s.id)}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      {s.title}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete strategy"
                      onClick={async () => {
                        try {
                          await apiRequest(`/api/strategies/${s.id}`, { method: 'DELETE' });
                          const next = strategies.filter((x) => x.id !== s.id);
                          onStrategiesChange(next);
                          if (selectedId === s.id) setSelectedId(next[0]?.id ?? null);
                          notify('Strategy deleted.', 'info');
                        } catch (err: any) {
                          notify(err?.message || 'Unable to delete strategy.', 'error');
                        }
                      }}
                      className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        <div className="lg:col-span-8">
          {!selected ? (
            <EmptyState
              title="No strategy selected"
              description="Architect a business, marketing, sales, or operational strategy on the left to view its blueprint."
            />
          ) : (
            <Card className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs text-blue-600 dark:text-blue-400">
                    {selected.category.replace('_', ' ')} · Timeline: {selected.timeline}
                  </p>
                  <h2 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                    {selected.title}
                  </h2>
                </div>
                <Button
                  size="sm"
                  loading={convertingId === selected.id}
                  onClick={() => convertToActionPlan(selected.id)}
                >
                  <span>Convert to Action Plan</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                  <p className="font-semibold text-slate-900 dark:text-white">Objective</p>
                  <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selected.objective}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                  <p className="font-semibold text-slate-900 dark:text-white">Current Situation</p>
                  <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selected.currentSituation}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                  <p className="font-semibold text-slate-900 dark:text-white">Target Outcome</p>
                  <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selected.targetOutcome}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Key Actions
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                    {selected.keyActions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Success Metrics (KPIs)
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                    {selected.metrics.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Key Assumptions
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                    {selected.assumptions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Resources & Risks
                  </h3>
                  <ul className="mt-2 list-disc ml-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                    {selected.resources.map((r, i) => (
                      <li key={`res-${i}`}>Resource: {r}</li>
                    ))}
                    {selected.risks.map((r, i) => (
                      <li key={`risk-${i}`} className="text-amber-600 dark:text-amber-400">
                        Risk: {r}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
