import React, { useState } from 'react';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import type {
  ActionPlanItem,
  ActionStatus,
  Goal,
  GoalCategory,
  PriorityLevel,
  Strategy,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  Input,
  MarkdownView,
  Select,
  Tabs,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

// --- 1. Action Plans View ---
export const ActionPlansView: React.FC<{
  actionPlans: ActionPlanItem[];
  onActionsChange: (next: ActionPlanItem[]) => void;
  defaultDomain?: 'all' | 'general' | 'marketing' | 'sales' | 'operations';
}> = ({ actionPlans, onActionsChange, defaultDomain = 'all' }) => {
  const { notify } = useToast();
  const [statusFilter, setStatusFilter] = useState<'All' | ActionStatus>('All');
  const [domainFilter, setDomainFilter] = useState<string>(defaultDomain);
  const [task, setTask] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<PriorityLevel>('High');
  const [owner, setOwner] = useState('');
  const [deadline, setDeadline] = useState('');
  const [kpi, setKpi] = useState('');
  const [creating, setCreating] = useState(false);

  const visible = actionPlans.filter((a) => {
    const matchStatus = statusFilter === 'All' || a.status === statusFilter;
    const matchDomain = domainFilter === 'all' || a.domain === domainFilter;
    return matchStatus && matchDomain;
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task.trim()) return;
    setCreating(true);
    try {
      const res = await apiRequest<{ action: ActionPlanItem }>('/api/action-plans', {
        method: 'POST',
        body: JSON.stringify({
          task,
          description,
          priority,
          owner,
          deadline,
          kpi,
          domain: domainFilter === 'all' ? 'general' : domainFilter,
        }),
      });
      onActionsChange([res.action, ...actionPlans]);
      setTask('');
      setDescription('');
      setOwner('');
      setDeadline('');
      setKpi('');
      notify('Action plan item added.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to create action item.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const updateStatus = async (id: string, status: ActionStatus) => {
    try {
      const res = await apiRequest<{ action: ActionPlanItem }>(`/api/action-plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onActionsChange(actionPlans.map((a) => (a.id === id ? res.action : a)));
    } catch (err: any) {
      notify(err?.message || 'Unable to update status.', 'error');
    }
  };

  const deleteItem = async (id: string) => {
    try {
      await apiRequest(`/api/action-plans/${id}`, { method: 'DELETE' });
      onActionsChange(actionPlans.filter((a) => a.id !== id));
    } catch (err: any) {
      notify(err?.message || 'Unable to delete item.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Action Plans
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Execute strategic priorities with clear ownership, deadlines, statuses, and KPIs.
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'All', label: 'All' },
            { id: 'Not started', label: 'Not started' },
            { id: 'In progress', label: 'In progress' },
            { id: 'Completed', label: 'Completed' },
            { id: 'Blocked', label: 'Blocked' },
          ]}
          activeTab={statusFilter}
          onChange={(id) => setStatusFilter(id as any)}
        />
      </div>

      <Card>
        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4">
            <Input
              label="Task"
              required
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="e.g. Launch referral partner outreach sequence"
            />
          </div>
          <div className="md:col-span-2">
            <Select
              label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as PriorityLevel)}
              options={[
                { value: 'High', label: 'High' },
                { value: 'Medium', label: 'Medium' },
                { value: 'Low', label: 'Low' },
              ]}
            />
          </div>
          <div className="md:col-span-2">
            <Input
              label="Owner"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Founder / Sales"
            />
          </div>
          <div className="md:col-span-2">
            <Input
              label="Deadline"
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </div>
          <div className="md:col-span-2">
            <Button type="submit" className="w-full" loading={creating}>
              <Plus className="h-4 w-4" />
              <span>Add Task</span>
            </Button>
          </div>
          <div className="md:col-span-6">
            <Input
              label="Description / Notes"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Key deliverables or execution context"
            />
          </div>
          <div className="md:col-span-3">
            <Input
              label="KPI"
              value={kpi}
              onChange={(e) => setKpi(e.target.value)}
              placeholder="e.g. 15 qualified demos"
            />
          </div>
          <div className="md:col-span-3">
            <Select
              label="Domain Filter"
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All Domains' },
                { value: 'general', label: 'General' },
                { value: 'marketing', label: 'Marketing' },
                { value: 'sales', label: 'Sales' },
                { value: 'operations', label: 'Operations' },
              ]}
            />
          </div>
        </form>
      </Card>

      {visible.length === 0 ? (
        <EmptyState
          title="No action plan items in this view"
          description="Add an action item above, or convert a Strategy into executable tasks from Strategy Engine."
        />
      ) : (
        <Card padding="none" className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-4 py-3 font-medium">Task</th>
                <th className="px-4 py-3 font-medium">Priority</th>
                <th className="px-4 py-3 font-medium">Owner</th>
                <th className="px-4 py-3 font-medium">Deadline</th>
                <th className="px-4 py-3 font-medium">KPI</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {visible.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="px-4 py-3 max-w-xs">
                    <p className="font-medium text-slate-900 dark:text-white">{item.task}</p>
                    {(item.description || item.notes) && (
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.description || item.notes}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono">
                    <span
                      className={
                        item.priority === 'High'
                          ? 'text-red-500 font-semibold'
                          : item.priority === 'Medium'
                          ? 'text-amber-500'
                          : 'text-slate-500'
                      }
                    >
                      {item.priority}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                    {item.owner || 'Unassigned'}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {item.deadline || '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {item.kpi || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Status for ${item.task}`}
                      value={item.status}
                      onChange={(e) => updateStatus(item.id, e.target.value as ActionStatus)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2.5 py-1 text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="Not started">Not started</option>
                      <option value="In progress">In progress</option>
                      <option value="Completed">Completed</option>
                      <option value="Blocked">Blocked</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => deleteItem(item.id)}
                      aria-label="Delete action item"
                      className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
};

// --- 2. Goals & Tracking View ---
export const GoalsView: React.FC<{
  goals: Goal[];
  onGoalsChange: (next: Goal[]) => void;
}> = ({ goals, onGoalsChange }) => {
  const { notify } = useToast();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<GoalCategory>('revenue');
  const [targetValue, setTargetValue] = useState('');
  const [currentValue, setCurrentValue] = useState('0');
  const [unit, setUnit] = useState('USD');
  const [deadline, setDeadline] = useState('');
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [savingGoalId, setSavingGoalId] = useState<string | null>(null);

  React.useEffect(() => {
    const map: Record<string, string> = {};
    for (const g of goals) {
      map[g.id] = String(g.currentValue);
    }
    setDraftValues(map);
  }, [goals]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiRequest<{ goal: Goal }>('/api/goals', {
        method: 'POST',
        body: JSON.stringify({
          title,
          category,
          targetValue: Number(targetValue),
          currentValue: Number(currentValue || 0),
          unit,
          deadline,
          notes,
        }),
      });
      onGoalsChange([res.goal, ...goals]);
      setTitle('');
      setTargetValue('');
      setCurrentValue('0');
      setNotes('');
      notify('Goal created.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to create goal.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const updateCurrentValue = async (goal: Goal) => {
    const raw = draftValues[goal.id];
    const nextVal = Number(raw);
    if (raw === undefined || raw === '' || Number.isNaN(nextVal) || nextVal < 0) {
      setDraftValues((prev) => ({ ...prev, [goal.id]: String(goal.currentValue) }));
      return;
    }
    if (nextVal === goal.currentValue) return;
    setSavingGoalId(goal.id);
    try {
      const res = await apiRequest<{ goal: Goal }>(`/api/goals/${goal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ currentValue: nextVal }),
      });
      onGoalsChange(goals.map((g) => (g.id === goal.id ? res.goal : g)));
      notify('Progress updated.', 'success');
    } catch (err: any) {
      setDraftValues((prev) => ({ ...prev, [goal.id]: String(goal.currentValue) }));
      notify(err?.message || 'Unable to update progress.', 'error');
    } finally {
      setSavingGoalId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          Goals & Progress Tracking
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Set measurable targets across revenue, customers, sales, marketing, operations, and productivity.
        </p>
      </div>

      <Card>
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <Input
              label="Goal Title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Monthly Recurring Revenue"
            />
          </div>
          <Select
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value as GoalCategory)}
            options={[
              { value: 'revenue', label: 'Revenue' },
              { value: 'customer', label: 'Customer' },
              { value: 'sales', label: 'Sales' },
              { value: 'marketing', label: 'Marketing' },
              { value: 'operational', label: 'Operational' },
              { value: 'productivity', label: 'Productivity' },
            ]}
          />
          <Input
            label="Current Value"
            type="number"
            min={0}
            step="any"
            value={currentValue}
            onChange={(e) => setCurrentValue(e.target.value)}
          />
          <Input
            label="Target Value"
            type="number"
            min={1}
            step="any"
            required
            value={targetValue}
            onChange={(e) => setTargetValue(e.target.value)}
            placeholder="50000"
          />
          <Input
            label="Unit"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="USD / clients / %"
          />
          <div className="lg:col-span-2">
            <Input
              label="Target Date"
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </div>
          <div className="lg:col-span-3">
            <Input
              label="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Milestones or assumptions"
            />
          </div>
          <Button type="submit" loading={creating}>
            <Plus className="h-4 w-4" />
            <span>Add Goal</span>
          </Button>
        </form>
      </Card>

      {goals.length === 0 ? (
        <EmptyState
          title="No goals tracked yet"
          description="Create your first measurable revenue, customer, or operational target above."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {goals.map((g) => {
            const pct = Math.min(100, Math.round((g.currentValue / g.targetValue) * 100));
            return (
              <Card key={g.id} className="flex flex-col justify-between space-y-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-blue-600 dark:text-blue-400 capitalize">
                        {g.category} · {g.deadline || 'No deadline'}
                      </p>
                      <h3 className="mt-1 font-display text-base font-semibold text-slate-900 dark:text-white">
                        {g.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      aria-label="Delete goal"
                      onClick={async () => {
                        try {
                          await apiRequest(`/api/goals/${g.id}`, { method: 'DELETE' });
                          onGoalsChange(goals.filter((x) => x.id !== g.id));
                          notify('Goal removed.', 'info');
                        } catch (err: any) {
                          notify(err?.message || 'Unable to delete goal.', 'error');
                        }
                      }}
                      className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-4">
                    <div className="flex items-baseline justify-between text-xs font-mono tabular-nums">
                      <span className="text-slate-900 dark:text-white font-semibold">
                        {g.currentValue.toLocaleString()} / {g.targetValue.toLocaleString()} {g.unit}
                      </span>
                      <span className="text-blue-600 dark:text-blue-400">{pct}%</span>
                    </div>
                    <div className="mt-1.5 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct >= 100 ? 'bg-emerald-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  {g.notes && (
                    <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">{g.notes}</p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2">
                  <input
                    type="number"
                    value={draftValues[g.id] ?? String(g.currentValue)}
                    step="any"
                    min={0}
                    disabled={savingGoalId === g.id}
                    aria-label={`Update progress for ${g.title}`}
                    onChange={(e) =>
                      setDraftValues((prev) => ({ ...prev, [g.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        updateCurrentValue(g);
                      }
                    }}
                    onBlur={() => updateCurrentValue(g)}
                    className="w-28 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2.5 py-1.5 font-mono text-xs tabular-nums"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    loading={savingGoalId === g.id}
                    onClick={() => updateCurrentValue(g)}
                  >
                    Save
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

// --- 3. Domain Workbenches (Marketing, Sales, Operations) ---
export const DomainWorkbenchView: React.FC<{
  domain: 'marketing' | 'sales' | 'operations';
  strategies: Strategy[];
  actionPlans: ActionPlanItem[];
  onActionsChange: (next: ActionPlanItem[]) => void;
  onUsageBump: (used: number) => void;
}> = ({ domain, strategies, actionPlans, onActionsChange, onUsageBump }) => {
  const { notify } = useToast();
  const [brief, setBrief] = useState('');
  const [output, setOutput] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const relevantStrategies = strategies.filter((s) => {
    if (domain === 'marketing') return s.category === 'marketing' || s.category === 'positioning';
    if (domain === 'sales') return s.category === 'sales' || s.category === 'customer_acquisition';
    return s.category === 'operational' || s.category === 'business';
  });

  const relevantActions = actionPlans.filter((a) => a.domain === domain);

  const titles: Record<typeof domain, { title: string; subtitle: string; subType: string; tool: 'marketing' | 'advice' }> = {
    marketing: {
      title: 'Marketing Workbench',
      subtitle: 'Positioning, campaign execution, messaging assets, and demand generation.',
      subType: 'Campaign & Messaging Execution',
      tool: 'marketing',
    },
    sales: {
      title: 'Sales Workbench',
      subtitle: 'Pipeline conversion, objection handling, pricing conversations, and close velocity.',
      subType: 'Sales',
      tool: 'advice',
    },
    operations: {
      title: 'Operations Workbench',
      subtitle: 'Delivery workflows, SOP standardization, capacity bottlenecks, and quality controls.',
      subType: 'Operations',
      tool: 'advice',
    },
  };

  const meta = titles[domain];

  const runDomainAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brief.trim()) return;
    setLoading(true);
    try {
      const res = await apiRequest<{ output: string; dailyAiUsed: number }>('/api/tools/run', {
        method: 'POST',
        body: JSON.stringify({ tool: meta.tool, subType: meta.subType, input: brief }),
        timeoutMs: 50_000,
      });
      setOutput(res.output);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      notify(err?.message || 'Unable to generate guidance.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          {meta.title}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">{meta.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            {meta.title} Assistant
          </h2>
          <form onSubmit={runDomainAssistant} className="space-y-3">
            <TextArea
              rows={4}
              required
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder={`Describe your ${domain} objective, bottleneck, or deliverable...`}
            />
            <Button type="submit" className="w-full" loading={loading}>
              <Sparkles className="h-4 w-4" />
              <span>Generate {domain} blueprint</span>
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Active {domain} strategies ({relevantStrategies.length})
            </h3>
            {relevantStrategies.length === 0 ? (
              <p className="text-xs text-slate-500">No {domain} strategies created yet.</p>
            ) : (
              relevantStrategies.map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs"
                >
                  <p className="font-medium text-slate-900 dark:text-white">{s.title}</p>
                  <p className="mt-0.5 text-slate-500 dark:text-slate-400">{s.objective}</p>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="lg:col-span-7 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Execution & Output
          </h2>
          {output ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 max-h-96 overflow-y-auto">
              <MarkdownView content={output} />
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Run the workbench assistant on the left to draft campaigns, sales scripts, or operational SOPs.
            </p>
          )}

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              {domain} Action Items ({relevantActions.length})
            </h3>
            {relevantActions.length === 0 ? (
              <p className="text-xs text-slate-500">
                No domain-specific tasks yet. Add tasks under Action Plans and tag them to {domain}.
              </p>
            ) : (
              <div className="space-y-2">
                {relevantActions.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-slate-900 dark:text-white truncate">{a.task}</span>
                    <select
                      value={a.status}
                      onChange={async (e) => {
                        try {
                          const res = await apiRequest<{ action: ActionPlanItem }>(
                            `/api/action-plans/${a.id}`,
                            {
                              method: 'PATCH',
                              body: JSON.stringify({ status: e.target.value }),
                            }
                          );
                          onActionsChange(actionPlans.map((x) => (x.id === a.id ? res.action : x)));
                        } catch (err: any) {
                          notify(err?.message || 'Unable to update task status.', 'error');
                        }
                      }}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-2 py-1 text-xs"
                    >
                      <option value="Not started">Not started</option>
                      <option value="In progress">In progress</option>
                      <option value="Completed">Completed</option>
                      <option value="Blocked">Blocked</option>
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
