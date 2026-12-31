import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Briefcase,
  Check,
  ChevronDown,
  FileText,
  Lock,
  Menu,
  MessageSquare,
  ShieldCheck,
  Target,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  ANNUAL_DISCOUNT_PERCENT,
  getAnnualSavingsPercent,
  PLAN_CATALOG,
  PUBLIC_ORDERED_TIERS,
} from '../shared/entitlements.ts';
import type { PlanEntitlements, SiteConfig, SubscriptionTier } from '../shared/types.ts';
import { Button, Card, Input, PWAInstallButton, TextArea, useToast } from './ui/DesignSystem.tsx';
import { EminexLogo } from './ui/EminexLogo.tsx';

interface LandingPageProps {
  onStartAuth: (mode: 'signup' | 'login', preselectedTier?: SubscriptionTier) => void;
}

const FAQS = [
  {
    q: 'How is Eminex AI different from a generic chat interface?',
    a: 'Generic chat tools forget your company on every prompt. Eminex maintains structured Business Memory—your industry, stage, market, goals, health inputs, and active action plans—and connects advice directly to root-cause diagnosis, strategy templates, and trackable KPIs.',
  },
  {
    q: 'Does Eminex fabricate financial projections or market statistics?',
    a: 'No. Eminex is engineered to distinguish verified user inputs from hypotheses. When data is missing—such as financial ratios or customer metrics—Eminex states clearly what is missing and asks targeted questions before recommending actions.',
  },
  {
    q: 'How does the Business Health Score work?',
    a: 'Your Business Health Score evaluates up to 10 operational dimensions (Revenue, Sales, Marketing, Acquisition, Retention, Operations, Finance, Productivity, Team, and Strategy) strictly from metrics and assessments you provide, displaying exact coverage rather than inventing scores.',
  },
  {
    q: 'Can I upgrade, downgrade, or export my business data?',
    a: 'Yes. You remain in full control of your Business Memory. You can export your profile, strategies, action plans, and conversation history in JSON or Markdown at any time, or delete your account data permanently from Settings.',
  },
  {
    q: 'How are paid subscriptions and payments handled?',
    a: 'Paid plans (Starter, Pro, and Business) use server-verified Flutterwave checkout, transaction verification, and webhook confirmation. Paid entitlements are never granted solely on client-side status.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onStartAuth }) => {
  const { notify } = useToast();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [sessionImgFailed, setSessionImgFailed] = useState(false);
  const [plans, setPlans] = useState<PlanEntitlements[]>(
    PUBLIC_ORDERED_TIERS.map((t) => PLAN_CATALOG[t])
  );
  const [supportEmail, setSupportEmail] = useState<string | null>(null);
  const [siteConfig, setSiteConfig] = useState<Partial<SiteConfig> | null>(null);

  // Support form state
  const [supportName, setSupportName] = useState('');
  const [supportSenderEmail, setSupportSenderEmail] = useState('');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportSubmitting, setSupportSubmitting] = useState(false);
  const [supportSent, setSupportSent] = useState(false);

  useEffect(() => {
    apiRequest<{ plans: PlanEntitlements[]; supportEmail: string | null }>('/api/plans')
      .then((res) => {
        if (Array.isArray(res.plans) && res.plans.length > 0) setPlans(res.plans);
        setSupportEmail(res.supportEmail);
      })
      .catch(() => {});
    apiRequest<{ config: Partial<SiteConfig> }>('/api/site/config')
      .then((res) => {
        if (res?.config) setSiteConfig(res.config);
      })
      .catch(() => {});
  }, []);

  const handleSupportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSupportSubmitting(true);
    try {
      await apiRequest('/api/support', {
        method: 'POST',
        body: JSON.stringify({
          name: supportName,
          email: supportSenderEmail,
          subject: supportSubject,
          message: supportMessage,
        }),
      });
      setSupportSent(true);
      setSupportName('');
      setSupportSenderEmail('');
      setSupportSubject('');
      setSupportMessage('');
      notify('Support message sent. Thank you for reaching out.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to send message. Please check your inputs.', 'error');
    } finally {
      setSupportSubmitting(false);
    }
  };

  const scrollToSection = (id: string) => {
    setMobileNavOpen(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070B14] dark:text-slate-100">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-[#070B14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8 h-16">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {siteConfig?.logoUrl ? (
              <>
                <img
                  src={siteConfig.logoUrl}
                  alt={siteConfig.siteName || 'Eminex AI'}
                  className="h-8 w-8 rounded-lg object-cover"
                />
                <span className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {siteConfig.siteName || 'Eminex AI'}
                </span>
              </>
            ) : (
              <EminexLogo size={30} />
            )}
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#capabilities"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('capabilities');
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#pricing"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('pricing');
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
            <a
              href="#faq"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('faq');
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Button
              size="sm"
              variant="primary"
              className="hidden sm:inline-flex"
              onClick={() => onStartAuth('signup')}
            >
              Start with Eminex
            </Button>
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="md:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] px-4 py-4 space-y-3">
            <div className="flex flex-col space-y-2 text-sm font-medium">
              <button
                type="button"
                onClick={() => scrollToSection('capabilities')}
                className="text-left py-2 text-slate-700 dark:text-slate-200"
              >
                Capabilities
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('how-it-works')}
                className="text-left py-2 text-slate-700 dark:text-slate-200"
              >
                How It Works
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('pricing')}
                className="text-left py-2 text-slate-700 dark:text-slate-200"
              >
                Pricing
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('faq')}
                className="text-left py-2 text-slate-700 dark:text-slate-200"
              >
                FAQ
              </button>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex gap-2">
              <Button className="flex-1" onClick={() => onStartAuth('signup')}>
                Start with Eminex
              </Button>
              <Button variant="outline" onClick={() => onStartAuth('login')}>
                Sign In
              </Button>
            </div>
          </div>
        )}
      </header>

      <main id="top">
        {siteConfig?.announcementEnabled && siteConfig.announcementText && (
          <div
            className={`px-4 py-2 text-center text-xs font-medium border-b ${
              siteConfig.announcementTone === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                : siteConfig.announcementTone === 'warning'
                ? 'bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-200'
                : 'bg-blue-600/10 border-blue-500/25 text-blue-800 dark:text-blue-200'
            }`}
          >
            {siteConfig.announcementText}
          </div>
        )}

        {/* Hero Section */}
        <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-semibold tracking-wider text-blue-600 dark:text-blue-400">
                {siteConfig?.siteName || 'Eminex AI'} · {siteConfig?.tagline || 'Your AI Business Partner'}
              </p>
              <h1
                className="mt-4 font-display font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.65rem)', textWrap: 'balance' }}
              >
                {siteConfig?.heroHeadline ||
                  'Diagnose bottlenecks, architect strategy, and execute measurable growth.'}
              </h1>
              <p className="mt-5 max-w-xl text-base sm:text-lg leading-relaxed text-slate-600 dark:text-slate-300">
                {siteConfig?.heroSubheadline ||
                  'Built for founders, small business owners, and operators who need more than generic answers. Eminex learns your business context, investigates root causes, generates executable action plans, and tracks real progress.'}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <Button size="lg" variant="primary" onClick={() => onStartAuth('signup')}>
                  <span>Start with Eminex</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => scrollToSection('how-it-works')}
                >
                  Explore Eminex
                </Button>
                <button
                  type="button"
                  onClick={() => onStartAuth('login')}
                  className="px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  Sign in to existing workspace
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#0D1424] min-h-[280px] lg:min-h-[420px]">
                {!heroImgFailed ? (
                  <img
                    src={
                      siteConfig?.heroBannerUrl ||
                      '/src/assets/images/hero_eminex_workspace_1795216828935.jpg'
                    }
                    alt="Eminex AI executive strategy workspace overlooking city skyline at dusk"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#070B14] via-[#0F1B33] to-[#162647] p-8 text-center">
                    <EminexLogo size={48} showWordmark={false} />
                    <p className="mt-4 font-display text-lg font-semibold text-white">
                      Eminex Executive Operating Workspace
                    </p>
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#070B14]/95 via-[#070B14]/65 to-transparent p-6">
                  <p className="text-xs font-medium text-amber-300/90">
                    Business Operating Intelligence
                  </p>
                  <p className="mt-1 text-sm text-slate-100 max-w-md">
                    Understand your position, diagnose root causes, and translate every strategic decision into owned deadlines and KPIs.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column core loop strip below hero split */}
          <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                num: '01',
                title: 'AI Business Counselor',
                desc: 'Context-aware executive advice grounded in your company profile, goals, and constraints.',
              },
              {
                num: '02',
                title: 'Business Health & Diagnosis',
                desc: '10-dimension health visibility and structured root-cause problem investigation.',
              },
              {
                num: '03',
                title: 'Strategy-to-Action Engine',
                desc: 'Turn positioning, sales, or growth strategies directly into prioritized tasks and KPIs.',
              },
              {
                num: '04',
                title: 'Document & Review Intelligence',
                desc: 'Analyze business plans, financial sheets, and periodic executive reviews.',
              },
            ].map((item) => (
              <div
                key={item.num}
                className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0D1424] p-5"
              >
                <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {item.num}
                </span>
                <h2 className="mt-2 font-display text-sm font-semibold text-slate-900 dark:text-white">
                  {item.title}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* How Eminex Works */}
        <section
          id="how-it-works"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#090E1A] py-16 lg:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                Core Operating Philosophy
              </p>
              <h2
                className="mt-2 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white"
                style={{ textWrap: 'balance' }}
              >
                One continuous decision loop from problem to measurable execution
              </h2>
              <p className="mt-3 text-base text-slate-600 dark:text-slate-300">
                Instead of isolated chat prompts, Eminex guides your company through seven connected operational stages.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 md:grid-cols-7 gap-3">
              {[
                { step: '01', name: 'Understand', detail: 'Capture company model, stage, customers, and bottlenecks.' },
                { step: '02', name: 'Diagnose', detail: 'Separate symptoms from underlying root causes and risks.' },
                { step: '03', name: 'Strategize', detail: 'Define target outcomes, assumptions, and resource trade-offs.' },
                { step: '04', name: 'Plan', detail: 'Break strategy into prioritized tasks with owners and deadlines.' },
                { step: '05', name: 'Execute', detail: 'Track status across marketing, sales, and operations.' },
                { step: '06', name: 'Measure', detail: 'Monitor goal attainment and 10-dimension health coverage.' },
                { step: '07', name: 'Improve', detail: 'Feed results back into Eminex Business Memory.' },
              ].map((stage) => (
                <div
                  key={stage.step}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424] p-4 flex flex-col justify-between"
                >
                  <div>
                    <span className="font-mono text-xs text-amber-600 dark:text-amber-400">
                      {stage.step}
                    </span>
                    <h3 className="mt-2 font-display text-base font-semibold text-slate-900 dark:text-white">
                      {stage.name}
                    </h3>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {stage.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Capabilities Bento Grid */}
        <section id="capabilities" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16 lg:py-24">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                Platform Capabilities
              </p>
              <h2
                className="mt-2 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white"
                style={{ textWrap: 'balance' }}
              >
                Built to operate a real business, not just answer questions
              </h2>
            </div>
            <Button variant="primary" onClick={() => onStartAuth('signup')}>
              Start with Eminex
            </Button>
          </div>

          <div className="mt-10 grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Marquee Capability 1 (2 cols) */}
            <Card className="lg:col-span-2 flex flex-col justify-between">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                <div>
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                    <MessageSquare className="h-4 w-4" />
                  </div>
                  <h3 className="mt-4 font-display text-xl font-semibold text-slate-900 dark:text-white">
                    01. Context-Aware AI Business Counselor
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    Ask why sales are dropping, how to restructure pricing, or where operational margin is leaking. Eminex inspects your Business Profile, active goals, and open action plans to deliver prioritized steps, reasoning, and measurable KPIs—never canned motivation.
                  </p>
                  <ul className="mt-4 space-y-2 text-xs text-slate-600 dark:text-slate-400">
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                      <span>Multi-turn conversation history with search, rename & saved insights</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                      <span>Explicit gap detection when critical financial or market context is missing</span>
                    </li>
                  </ul>
                </div>
                <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-[#070B14] aspect-[4/3]">
                  {!sessionImgFailed ? (
                    <img
                      src="/src/assets/images/eminex_strategy_session_1795216828710.jpg"
                      alt="Founders reviewing business performance charts and operational plans"
                      referrerPolicy="no-referrer"
                      onError={() => setSessionImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center p-6 text-center text-xs text-slate-400">
                      Strategic Planning & Analysis Workspace
                    </div>
                  )}
                </div>
              </div>
            </Card>

            {/* Capability 2 */}
            <Card>
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <BarChart3 className="h-4 w-4" />
              </div>
              <h3 className="mt-4 font-display text-xl font-semibold text-slate-900 dark:text-white">
                02. Honest Business Health Score
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Score 10 business dimensions—from Revenue and Retention to Operations and Team Alignment. Eminex calculates scores strictly from data you supply and flags missing dimensions transparently.
              </p>
            </Card>

            {/* Capability 3 */}
            <Card>
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <Target className="h-4 w-4" />
              </div>
              <h3 className="mt-4 font-display text-xl font-semibold text-slate-900 dark:text-white">
                03. Diagnosis, Strategy & Action Plans
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Run structured root-cause diagnoses, build formal strategies across 7 disciplines, and convert any strategy into trackable tasks with priorities, owners, deadlines, and KPIs.
              </p>
            </Card>

            {/* Capability 4 */}
            <Card>
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <Briefcase className="h-4 w-4" />
              </div>
              <h3 className="mt-4 font-display text-xl font-semibold text-slate-900 dark:text-white">
                04. Marketing, Sales & Operations Studio
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Generate campaigns, evaluate new business ideas, refine pricing, and manage domain-specific execution plans inside dedicated Marketing, Sales, and Operations views.
              </p>
            </Card>

            {/* Capability 5 */}
            <Card>
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <FileText className="h-4 w-4" />
              </div>
              <h3 className="mt-4 font-display text-xl font-semibold text-slate-900 dark:text-white">
                05. Document & Research Intelligence
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Upload proposals, spreadsheets, or internal memos to extract key findings, surface operational risks, ask document-grounded questions, and generate periodic AI Business Reviews.
              </p>
            </Card>
          </div>
        </section>

        {/* Pricing Section */}
        <section
          id="pricing"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#090E1A] py-16 lg:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div>
                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  Transparent Subscription Architecture
                </p>
                <h2 className="mt-2 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Plans built for every stage of business growth
                </h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Start free with core counseling tools, or unlock full Business Intelligence and Document analysis. Annual billing saves {ANNUAL_DISCOUNT_PERCENT}%.
                </p>
              </div>

              {/* Monthly / Annual interactive segmented toggle */}
              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#0D1424] p-1 border border-slate-200 dark:border-slate-800 self-start">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    billingCycle === 'monthly'
                      ? 'bg-white dark:bg-[#162036] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('annual')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    billingCycle === 'annual'
                      ? 'bg-white dark:bg-[#162036] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Annual (Save {ANNUAL_DISCOUNT_PERCENT}%)
                </button>
              </div>
            </div>

            <div className={`mt-10 grid grid-cols-1 md:grid-cols-2 ${plans.length >= 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4'} gap-4`}>
              {plans.map((plan) => {
                const isPopular = plan.tier === 'PRO';
                const effectiveMonthly =
                  plan.monthlyPriceUsd === null
                    ? null
                    : billingCycle === 'annual' && plan.annualPriceUsd !== null
                    ? Math.round(plan.annualPriceUsd / 12)
                    : plan.monthlyPriceUsd;
                const nativeAmt =
                  billingCycle === 'annual' ? plan.nativeAnnualAmount : plan.nativeMonthlyAmount;
                const nativeCurr =
                  billingCycle === 'annual' ? plan.nativeAnnualCurrency : plan.nativeMonthlyCurrency;

                return (
                  <Card
                    key={plan.tier}
                    className={`flex flex-col justify-between ${
                      isPopular
                        ? 'border-blue-500/70 dark:border-blue-500/60 ring-1 ring-blue-500/20'
                        : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                          {plan.name}
                        </h3>
                        {isPopular && (
                          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                            Recommended
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 min-h-[32px]">
                        {plan.targetAudience}
                      </p>

                      <div className="mt-5 pb-5 border-b border-slate-200 dark:border-slate-800">
                        {effectiveMonthly !== null ? (
                          <div>
                            <div className="flex items-baseline gap-1">
                              <span className="font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
                                ${effectiveMonthly.toLocaleString()}
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                /month
                              </span>
                            </div>
                            {billingCycle === 'annual' && plan.annualPriceUsd! > 0 && (
                              <p className="mt-1 font-mono text-xs text-emerald-600 dark:text-emerald-400 tabular-nums">
                                ${plan.annualPriceUsd?.toLocaleString()}/year · Save ${(plan.monthlyPriceUsd! * 12) - plan.annualPriceUsd!}/yr ({getAnnualSavingsPercent(plan)}%)
                              </p>
                            )}
                            {nativeCurr && nativeCurr !== 'USD' && typeof nativeAmt === 'number' && (
                              <p className="mt-1 font-mono text-xs text-blue-600 dark:text-blue-400 tabular-nums">
                                Plan: {nativeCurr} {nativeAmt.toLocaleString()}/{billingCycle === 'annual' ? 'yr' : 'mo'}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div>
                            <div className="flex items-baseline gap-1">
                              <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                                $250+
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                /month
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                              Custom organizational pricing
                            </p>
                          </div>
                        )}
                      </div>

                      <ul className="mt-5 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                        {plan.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <Check className="h-3.5 w-3.5 text-blue-500 shrink-0 mt-0.5" />
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-6 pt-4">
                      {plan.tier === 'ENTERPRISE' ? (
                        <Button
                          variant="outline"
                          className="w-full"
                          onClick={() => scrollToSection('contact-support')}
                        >
                          Contact for Enterprise
                        </Button>
                      ) : (
                        <Button
                          variant={isPopular ? 'primary' : 'outline'}
                          className="w-full"
                          onClick={() => onStartAuth('signup', plan.tier)}
                        >
                          {plan.tier === 'FREE' ? 'Start Free' : `Select ${plan.name}`}
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>

            {/* Concrete Limit Comparison Table */}
            <div className="mt-10 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3 font-medium">Entitlement</th>
                    {plans.map((p) => (
                      <th key={p.tier} className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 text-slate-700 dark:text-slate-300">
                  <tr>
                    <td className="px-4 py-3 font-medium">Daily AI Requests</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 font-mono tabular-nums">
                        {p.tier === 'ENTERPRISE' ? 'Custom (10,000+)' : `${p.dailyAiRequests}/day`}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium">Active Strategies</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 font-mono tabular-nums">
                        {p.tier === 'ENTERPRISE' ? 'Custom' : p.maxStrategies}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium">Tracked Goals</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 font-mono tabular-nums">
                        {p.tier === 'ENTERPRISE' ? 'Custom' : p.maxGoals}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium">Action Plan Items</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 font-mono tabular-nums">
                        {p.tier === 'ENTERPRISE' ? 'Custom' : p.maxActionItems}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium">Document Intelligence & Reports</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 font-mono tabular-nums">
                        {p.features.documentIntelligence
                          ? p.tier === 'ENTERPRISE'
                            ? 'Custom'
                            : `${p.maxDocuments} docs`
                          : 'Upgrade'}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Trust & Security Architecture */}
        <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16">
          <Card padding="lg">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div>
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <h3 className="mt-3 font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Strict Data Isolation
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                  Every business profile, conversation, diagnosis, and document is isolated per authenticated account with server-side ownership enforcement.
                </p>
              </div>
              <div>
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                  <Lock className="h-4 w-4" />
                </div>
                <h3 className="mt-3 font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Server-Side AI & Billing Verification
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                  AI model credentials remain strictly on the server, rate-limited by tier, and subscription entitlements activate only upon verified webhook confirmation.
                </p>
              </div>
              <div>
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400">
                  <FileText className="h-4 w-4" />
                </div>
                <h3 className="mt-3 font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Full Memory Ownership
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                  Inspect, edit, export in JSON or Markdown, or permanently delete your Eminex Business Memory at any time from Settings.
                </p>
              </div>
            </div>
          </Card>
        </section>

        {/* FAQ & Support Contact */}
        <section
          id="faq"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#090E1A] py-16 lg:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-7">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                Frequently Asked Questions
              </p>
              <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                Clarity before you begin
              </h2>

              <div className="mt-6 divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
                {FAQS.map((item, idx) => {
                  const open = openFaq === idx;
                  return (
                    <div key={idx} className="py-4">
                      <button
                        type="button"
                        onClick={() => setOpenFaq(open ? null : idx)}
                        className="flex w-full items-center justify-between gap-4 text-left font-medium text-sm sm:text-base text-slate-900 dark:text-white cursor-pointer"
                        aria-expanded={open}
                      >
                        <span>{item.q}</span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {open && (
                        <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div id="contact-support" className="lg:col-span-5">
              <Card>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Contact Eminex Support & Enterprise
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Have questions about onboarding, security reviews, or custom Enterprise deployment? Send us a direct inquiry.
                  {supportEmail ? ` Direct contact: ${supportEmail}` : ''}
                </p>

                {supportSent ? (
                  <div className="mt-6 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-200">
                    Inquiry recorded. Thank you for contacting Eminex AI.
                    <div className="mt-3">
                      <Button size="sm" variant="outline" onClick={() => setSupportSent(false)}>
                        Send another message
                      </Button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSupportSubmit} className="mt-5 space-y-3.5">
                    <Input
                      label="Your Name"
                      required
                      value={supportName}
                      onChange={(e) => setSupportName(e.target.value)}
                      placeholder="Adaeze Okafor"
                    />
                    <Input
                      label="Work Email"
                      type="email"
                      required
                      value={supportSenderEmail}
                      onChange={(e) => setSupportSenderEmail(e.target.value)}
                      placeholder="founder@company.com"
                    />
                    <Input
                      label="Subject"
                      required
                      value={supportSubject}
                      onChange={(e) => setSupportSubject(e.target.value)}
                      placeholder="Enterprise inquiry or platform question"
                    />
                    <TextArea
                      label="Message"
                      rows={3}
                      required
                      value={supportMessage}
                      onChange={(e) => setSupportMessage(e.target.value)}
                      placeholder="Tell us about your team size, needs, or question..."
                    />
                    <Button type="submit" className="w-full" loading={supportSubmitting}>
                      Submit Inquiry
                    </Button>
                  </form>
                )}
              </Card>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] py-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <EminexLogo size={24} />
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Your AI Business Partner · © {new Date().getFullYear()} Eminex AI. All rights reserved.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('faq')}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              FAQ
            </button>
            <button
              type="button"
              onClick={() => onStartAuth('login')}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Sign In
            </button>
            <PWAInstallButton compact />
          </div>
        </div>
      </footer>
    </div>
  );
};
