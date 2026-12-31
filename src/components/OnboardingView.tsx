import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckSquare,
  Compass,
  FileSearch,
  Megaphone,
  MessageSquare,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { BusinessProfile, PublicUser } from '../shared/types.ts';
import { Button, Card, ErrorBanner, Input, MarkdownView, Select, TextArea } from './ui/DesignSystem.tsx';
import { EminexLogo } from './ui/EminexLogo.tsx';

interface OnboardingViewProps {
  user: PublicUser;
  onSignOut?: () => void;
  onComplete: (user: PublicUser, profile: BusinessProfile, targetSection?: string) => void;
}

const HELP_NEEDS = [
  'Grow my business',
  'Increase sales',
  'Improve marketing',
  'Diagnose my business',
  'Improve social media',
  'Create a strategy',
  'Solve a business problem',
  'Generate business ideas',
] as const;

const EMINEX_WORKFLOW_STEPS = [
  { step: '01', name: 'Understand', desc: 'Capture your business model, market, and goals into Business Memory.' },
  { step: '02', name: 'Diagnose', desc: 'Separate symptoms from root causes across 10 business health dimensions.' },
  { step: '03', name: 'Strategize', desc: 'Turn weak areas into concrete strategies with risks and KPIs.' },
  { step: '04', name: 'Plan', desc: 'Break strategies into prioritized actions with clear owners and deadlines.' },
  { step: '05', name: 'Execute', desc: 'Use Marketing, Sales, Operations, and Visual Studio workbenches.' },
  { step: '06', name: 'Measure & Improve', desc: 'Track metrics, goal progress, and periodic health improvements.' },
];

const READY_ACTIONS = [
  {
    id: 'counselor',
    title: 'Ask Eminex',
    description: 'Discuss a decision, challenge, or question with your AI business partner.',
    icon: MessageSquare,
  },
  {
    id: 'health',
    title: 'Analyze My Business',
    description: 'Score your 10 business health dimensions and uncover blind spots.',
    icon: BarChart3,
  },
  {
    id: 'diagnosis',
    title: 'Diagnose a Problem',
    description: 'Pinpoint root causes behind declining sales, churn, or bottlenecks.',
    icon: Stethoscope,
  },
  {
    id: 'strategy',
    title: 'Build a Strategy',
    description: 'Create a structured strategy with assumptions, risks, and KPIs.',
    icon: Compass,
  },
  {
    id: 'actions',
    title: 'Create an Action Plan',
    description: 'Organize prioritized next steps with owners and deadlines.',
    icon: CheckSquare,
  },
  {
    id: 'marketing',
    title: 'Create Marketing Content',
    description: 'Draft campaigns, offers, positioning, and outreach in your Marketing hub.',
    icon: Megaphone,
  },
  {
    id: 'documents',
    title: 'Research Something',
    description: 'Run structured research or upload documents for AI analysis.',
    icon: FileSearch,
  },
];

export const OnboardingView: React.FC<OnboardingViewProps> = ({ user, onSignOut, onComplete }) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [name, setName] = useState(user.name || '');
  const [companyName, setCompanyName] = useState('');
  const [industry, setIndustry] = useState('');
  const [location, setLocation] = useState('');
  const [businessStage, setBusinessStage] = useState('Early / Revenue');
  const [businessModel, setBusinessModel] = useState('');
  const [teamSize, setTeamSize] = useState('1 (Solo founder)');
  const [targetMarket, setTargetMarket] = useState('');
  const [productsServices, setProductsServices] = useState('');
  const [needHelpWith, setNeedHelpWith] = useState<string[]>([]);
  const [goalsSummary, setGoalsSummary] = useState('');
  const [challengesSummary, setChallengesSummary] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialAnalysis, setInitialAnalysis] = useState<string | null>(null);
  const [analysisNote, setAnalysisNote] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<{
    user: PublicUser;
    profile: BusinessProfile;
  } | null>(null);

  const toggleNeed = (need: string) => {
    setNeedHelpWith((prev) =>
      prev.includes(need) ? prev.filter((item) => item !== need) : [...prev, need]
    );
  };

  const submitOnboarding = async (skippedOptional: boolean) => {
    setError(null);
    setAnalysisNote(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: PublicUser; profile: BusinessProfile }>(
        '/api/onboarding',
        {
          method: 'POST',
          body: JSON.stringify({
            name,
            companyName,
            industry,
            location,
            businessStage,
            businessModel,
            teamSize,
            targetMarket,
            productsServices,
            needHelpWith,
            goalsSummary,
            challengesSummary,
            skippedOptional,
          }),
        }
      );
      setSavedResult(res);

      if (!skippedOptional && challengesSummary.trim().length >= 8) {
        try {
          const aiRes = await apiRequest<{ analysis: string }>('/api/onboarding/analyze-problem', {
            method: 'POST',
            body: JSON.stringify({
              problemStatement: challengesSummary.trim(),
              needHelpWith,
            }),
            timeoutMs: 35_000,
          });
          setInitialAnalysis(aiRes.analysis);
        } catch (aiErr: any) {
          setAnalysisNote(
            aiErr?.message ||
              'Your business profile is saved. Open AI Counselor anytime to run a deep analysis.'
          );
        }
      }

      setStep(6);
    } catch (err: any) {
      setError(err?.message || 'Unable to save onboarding details.');
    } finally {
      setLoading(false);
    }
  };

  if (step === 6 && savedResult) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#070B14] flex flex-col justify-center px-4 py-10">
        <div className="mx-auto w-full max-w-3xl">
          <div className="flex items-center justify-between mb-6 gap-3">
            <EminexLogo size={28} />
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setStep(5)}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Previous</span>
              </Button>
              <Button
                size="sm"
                onClick={() => onComplete(savedResult.user, savedResult.profile, 'overview')}
              >
                <span>Open Dashboard</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <Card padding="lg" className="space-y-6">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                Your Eminex workspace is ready
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                {savedResult.profile.companyName
                  ? `${savedResult.profile.companyName} is now saved in your Business Memory.`
                  : 'Your business context has been saved.'}{' '}
                Review your initial breakdown below or jump straight into your workspace.
              </p>
            </div>

            {initialAnalysis && (
              <div className="rounded-xl border border-blue-500/30 bg-blue-600/5 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-blue-300">
                  <Sparkles className="h-4 w-4" />
                  <span>Immediate Eminex Analysis for Your Business</span>
                </div>
                <div className="max-h-72 overflow-y-auto pr-1">
                  <MarkdownView content={initialAnalysis} />
                </div>
              </div>
            )}

            {analysisNote && !initialAnalysis && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-3 text-xs text-slate-600 dark:text-slate-400">
                {analysisNote}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {READY_ACTIONS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onComplete(savedResult.user, savedResult.profile, item.id)}
                    className="group text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 hover:border-blue-500/70 hover:bg-blue-600/5 transition-colors cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                        <Icon className="h-4 w-4" />
                      </div>
                      <h2 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                        {item.description}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                      <span>Open</span>
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <Button variant="ghost" onClick={() => setStep(5)}>
                <ArrowLeft className="h-4 w-4" />
                <span>Edit Onboarding Answers</span>
              </Button>
              <Button onClick={() => onComplete(savedResult.user, savedResult.profile, 'overview')}>
                <span>Open Overview Dashboard</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  const goPrev = () => {
    if (step > 1) setStep((s) => (s - 1) as 1 | 2 | 3 | 4 | 5);
    else onSignOut?.();
  };

  const goNext = () => {
    if (step < 5) setStep((s) => (s + 1) as 1 | 2 | 3 | 4 | 5);
    else submitOnboarding(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070B14] flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <div className="flex flex-wrap items-center justify-between mb-6 gap-3">
          <EminexLogo size={28} />
          <div className="flex items-center gap-2">
            {(step > 1 || onSignOut) && (
              <Button size="sm" variant="outline" onClick={goPrev}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{step > 1 ? 'Previous' : 'Sign In'}</span>
              </Button>
            )}
            <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 px-1">
              {step} / 5
            </span>
            <Button size="sm" loading={step === 5 && loading} onClick={goNext}>
              <span>{step < 5 ? 'Next' : 'Analyze & Finish'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <Card padding="lg">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {step === 1
              ? 'Welcome to Eminex AI'
              : step === 2
              ? 'Tell Eminex about your business'
              : step === 3
              ? 'What do you need help with?'
              : step === 4
              ? 'How Eminex works for your business'
              : "Tell Eminex what's happening in your business"}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {step === 1
              ? 'Your AI Business Partner — built to help you diagnose problems, build clear strategies, and execute consistently.'
              : step === 2
              ? 'Share your core operating details so Eminex personalizes every recommendation around your real business.'
              : step === 3
              ? 'Select the areas that matter most right now so your dashboard highlights the right tools first.'
              : step === 4
              ? 'Eminex follows one structured loop so advice always turns into measurable execution.'
              : 'Share your biggest bottleneck or goal right now for an immediate first assessment.'}
          </p>

          {error && (
            <div className="mt-4">
              <ErrorBanner message={error} />
            </div>
          )}

          <div className="mt-6 space-y-4">
            {step === 1 && (
              <>
                <Input
                  label="Your Name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Founder or Operator name"
                />
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    What you get inside Eminex AI
                  </p>
                  <p>
                    • Persistent Business Memory you can view, edit, or turn off anytime
                  </p>
                  <p>
                    • Structured root-cause diagnosis instead of generic chat replies
                  </p>
                  <p>
                    • Connected Strategy Engine, Action Plans, Goals, and Marketing & Sales tools
                  </p>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <Input
                  label="Business / Company Name"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Northstar Logistics Ltd"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Industry"
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="e.g. SaaS, Retail, Consulting, Food"
                  />
                  <Input
                    label="Location / Primary Market"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Lagos, Accra, London, Austin"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Select
                    label="Business Stage"
                    value={businessStage}
                    onChange={(e) => setBusinessStage(e.target.value)}
                    options={[
                      { value: 'Idea / Pre-launch', label: 'Idea / Pre-launch' },
                      { value: 'Early / Revenue', label: 'Early / Generating Revenue' },
                      { value: 'Growth / Scaling', label: 'Growth / Scaling' },
                      { value: 'Established / Mature', label: 'Established / Mature' },
                    ]}
                  />
                  <Select
                    label="Team Size"
                    value={teamSize}
                    onChange={(e) => setTeamSize(e.target.value)}
                    options={[
                      { value: '1 (Solo founder)', label: '1 (Solo founder)' },
                      { value: '2–5 people', label: '2–5 people' },
                      { value: '6–20 people', label: '6–20 people' },
                      { value: '21–50 people', label: '21–50 people' },
                      { value: '50+ people', label: '50+ people' },
                    ]}
                  />
                </div>
                <Input
                  label="Products / Services & Target Customers"
                  value={productsServices}
                  onChange={(e) => setProductsServices(e.target.value)}
                  placeholder="What do you sell and who buys it?"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Business Model (Optional)"
                    value={businessModel}
                    onChange={(e) => setBusinessModel(e.target.value)}
                    placeholder="e.g. Retail, B2B Retainer, SaaS"
                  />
                  <Input
                    label="Target Market (Optional)"
                    value={targetMarket}
                    onChange={(e) => setTargetMarket(e.target.value)}
                    placeholder="e.g. Urban SMB owners, young families"
                  />
                </div>
              </>
            )}

            {step === 3 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {HELP_NEEDS.map((need) => {
                  const selected = needHelpWith.includes(need);
                  return (
                    <button
                      key={need}
                      type="button"
                      onClick={() => toggleNeed(need)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-blue-500 bg-blue-600/10 text-blue-700 dark:text-blue-200'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] text-slate-700 dark:text-slate-300 hover:border-blue-500/50'
                      }`}
                    >
                      <span>{need}</span>
                      {selected && <Check className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {step === 4 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {EMINEX_WORKFLOW_STEPS.map((item) => (
                  <div
                    key={item.step}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-3.5 space-y-1"
                  >
                    <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      {item.step} · {item.name}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {step === 5 && (
              <>
                <TextArea
                  label="What's the biggest problem your business is facing right now?"
                  rows={3}
                  value={challengesSummary}
                  onChange={(e) => setChallengesSummary(e.target.value)}
                  placeholder="e.g. Sales slowed last quarter, customer inquiries aren't converting, or marketing spend isn't bringing repeat buyers..."
                />
                <TextArea
                  label="Primary Goal for the Next 3–6 Months (Optional)"
                  rows={2}
                  value={goalsSummary}
                  onChange={(e) => setGoalsSummary(e.target.value)}
                  placeholder="e.g. Reach 100 paying monthly customers or increase weekly revenue by 30%"
                />
              </>
            )}
          </div>

          <div className="mt-8 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(step > 1 || onSignOut) && (
                <Button variant="outline" onClick={goPrev}>
                  <ArrowLeft className="h-4 w-4" />
                  <span>{step > 1 ? 'Back' : 'Back to Sign In'}</span>
                </Button>
              )}
              <Button variant="ghost" loading={loading} onClick={() => submitOnboarding(true)}>
                Skip & open workspace
              </Button>
            </div>

            <Button loading={step === 5 && loading} onClick={goNext}>
              <span>{step < 5 ? 'Continue' : 'Finish & Analyze'}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
};
