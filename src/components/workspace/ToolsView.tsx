import React, { useState } from 'react';
import { Bookmark, Copy, Sparkles } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  Button,
  Card,
  ErrorBanner,
  MarkdownView,
  Select,
  Tabs,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

interface ToolsViewProps {
  onUsageBump: (used: number) => void;
}

const TOOL_SUBTYPES: Record<'ideas' | 'marketing' | 'advice' | 'analysis', { value: string; label: string }[]> = {
  ideas: [
    { value: 'Generate Business Ideas', label: 'Generate Business Ideas' },
    { value: 'Evaluate an Existing Idea', label: 'Evaluate an Existing Idea' },
    { value: 'New Revenue Stream Expansion', label: 'New Revenue Stream Expansion' },
  ],
  marketing: [
    { value: 'Social Posts & Captions', label: 'Social Posts & Captions' },
    { value: 'Ad Copy & Hooks', label: 'Ad Copy & Hooks' },
    { value: 'Email Campaign Sequence', label: 'Email Campaign Sequence' },
    { value: 'Promotional Landing Copy', label: 'Promotional Landing Copy' },
    { value: 'Content Calendar Ideas', label: 'Content Calendar Ideas' },
  ],
  advice: [
    { value: 'Growth', label: 'Growth' },
    { value: 'Pricing', label: 'Pricing' },
    { value: 'Customer Acquisition', label: 'Customer Acquisition' },
    { value: 'Operations', label: 'Operations' },
    { value: 'Branding', label: 'Branding' },
    { value: 'Sales', label: 'Sales' },
    { value: 'Marketing', label: 'Marketing' },
    { value: 'Productivity', label: 'Productivity' },
  ],
  analysis: [
    { value: 'Problem Breakdown', label: 'Structured Problem Breakdown' },
    { value: 'Competitive Positioning Review', label: 'Competitive Positioning Review' },
    { value: 'Unit Economics & Margin Audit', label: 'Unit Economics & Margin Audit' },
  ],
};

export const ToolsView: React.FC<ToolsViewProps> = ({ onUsageBump }) => {
  const { notify } = useToast();
  const [tool, setTool] = useState<'ideas' | 'marketing' | 'advice' | 'analysis'>('ideas');
  const [subType, setSubType] = useState(TOOL_SUBTYPES.ideas[0].value);
  const [input, setInput] = useState('');
  const [output, setOutput] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchTool = (next: 'ideas' | 'marketing' | 'advice' | 'analysis') => {
    setTool(next);
    setSubType(TOOL_SUBTYPES[next][0].value);
    setOutput(null);
    setError(null);
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ output: string; dailyAiUsed: number }>('/api/tools/run', {
        method: 'POST',
        body: JSON.stringify({ tool, subType, input }),
        timeoutMs: 50_000,
      });
      setOutput(res.output);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      setError(err?.message || 'Unable to run tool. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const saveToolOutput = async () => {
    if (!output) return;
    try {
      await apiRequest('/api/saved-items', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'tool',
          title: `${subType}: ${input.slice(0, 70)}`,
          content: output,
          tags: [tool, subType],
        }),
      });
      notify('Saved to Insights.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save output.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            AI Business Tools
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Focused execution studios tailored to your Eminex Business Profile.
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'ideas', label: 'Business Ideas' },
            { id: 'marketing', label: 'Marketing Content' },
            { id: 'advice', label: 'Business Advice' },
            { id: 'analysis', label: 'Business Analysis' },
          ]}
          activeTab={tool}
          onChange={(id) => switchTool(id as any)}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5">
          <form onSubmit={handleRun} className="space-y-4">
            <Select
              label="Focus Area"
              value={subType}
              onChange={(e) => setSubType(e.target.value)}
              options={TOOL_SUBTYPES[tool]}
            />
            <TextArea
              label="Brief / Parameters"
              rows={7}
              required
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                tool === 'ideas'
                  ? 'Describe your skills, budget range, target industry, or an idea you want evaluated...'
                  : tool === 'marketing'
                  ? 'Describe the offer, target audience, campaign goal, and platform...'
                  : tool === 'advice'
                  ? 'Describe your pricing, sales, operations, or growth question...'
                  : 'Describe the business problem, current metrics if known, and constraints...'
              }
            />
            {error && <ErrorBanner message={error} />}
            <Button type="submit" className="w-full" loading={loading}>
              <Sparkles className="h-4 w-4" />
              <span>Generate Structured Output</span>
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-7 flex flex-col min-h-[420px]">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Structured Output · {subType}
            </h2>
            {output && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard?.writeText(output);
                    notify('Copied to clipboard.', 'info');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </Button>
                <Button size="sm" variant="outline" onClick={saveToolOutput}>
                  <Bookmark className="h-3.5 w-3.5" />
                  <span>Save</span>
                </Button>
              </div>
            )}
          </div>

          <div className="flex-1 pt-4 overflow-y-auto">
            {loading ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Generating structured analysis using your Business Memory...
              </p>
            ) : output ? (
              <MarkdownView content={output} />
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Complete the brief on the left and run the tool to receive practical, actionable output.
              </p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
