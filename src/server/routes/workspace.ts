import crypto from 'node:crypto';
import { Router } from 'express';
import {
  canAccessFeature,
  canAccessLanguage,
  getEntitlements,
  getTierRateLimitPerMinute,
  SUPPORTED_COUNTRIES,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LANGUAGES,
} from '../../shared/entitlements.ts';
import type {
  ActionStatus,
  BusinessHealthSnapshot,
  BusinessMemoryCategory,
  FeedbackCategory,
  FeedbackItem,
  GoalCategory,
  HealthDimensionInput,
  HealthDimensionInsight,
  HealthHistorySnapshot,
  LanguageCode,
  PriorityLevel,
  ResponseFeedback,
  StrategyCategory,
  SupportedCurrencyCode,
} from '../../shared/types.ts';
import {
  containsSensitiveCredentialData,
  generateEngagementSnapshot,
  getIncompleteActionContinuation,
  upsertBusinessMemory,
} from '../ai/memory.ts';
import { AIProviderError } from '../ai/provider.ts';
import {
  analyzeBusinessDocument,
  answerDocumentQuestion,
  generateActionsFromStrategy,
  generateResearchOrReview,
  generateStructuredStrategy,
  getTodayAiUsageCount,
  runBusinessTool,
  runCounselorChat,
  runCounselorChatStream,
  runOnboardingProblemAnalysis,
  runStructuredDiagnosis,
  synthesizeCounselorSpeech,
  transcribeUserAudio,
} from '../ai/service.ts';
import {
  extractDocumentFromUpload,
  FileValidationError,
  stripDataUrlPrefix,
  validateImageUpload,
} from '../files/extractor.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  createSessionToken,
  getClientIp,
  hashPassword,
  requireAuth,
  sanitizeText,
  setSessionCookie,
  verifyPassword,
  type AuthenticatedRequest,
} from '../security.ts';
import {
  appendAuditLog,
  appendNotification,
  getOrCreateBusinessProfile,
  getUserHealthDimensions,
  loadDb,
  saveDb,
  toPublicUser,
  trackAnalyticsEvent,
} from '../store.ts';

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

const aiRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: (req) => getTierRateLimitPerMinute(req.user?.subscriptionTier),
  keyPrefix: 'ai',
});

const DIMENSION_RECOMMENDATIONS: Record<
  HealthDimensionInput['key'],
  { weakProblem: string; weakRec: string; strongRec: string }
> = {
  revenue: {
    weakProblem: 'Top-line revenue momentum is lagging or unstable.',
    weakRec: 'Audit top 3 revenue drivers, double down on highest-margin offers, and tighten follow-up cadence.',
    strongRec: 'Protect current revenue velocity by locking in repeat purchase or retainer cycles.',
  },
  sales: {
    weakProblem: 'Lead-to-close conversion needs tighter qualification and follow-up.',
    weakRec: 'Standardize discovery questions, handle top 3 objections upfront, and track follow-up speed.',
    strongRec: 'Document winning sales scripts so conversion stays repeatable as volume scales.',
  },
  marketing: {
    weakProblem: 'Marketing visibility or offer clarity is under-delivering qualified attention.',
    weakRec: 'Refresh core value proposition, publish problem-focused content, and launch a targeted campaign visual.',
    strongRec: 'Reinvest in top-converting channels and test referral amplification.',
  },
  customer_acquisition: {
    weakProblem: 'New customer inflow is too slow or overly dependent on one channel.',
    weakRec: 'Build a repeatable 2-channel acquisition loop and track cost per qualified lead.',
    strongRec: 'Optimize onboarding speed so newly acquired buyers see value in the first 7 days.',
  },
  customer_retention: {
    weakProblem: 'Repeat business or customer satisfaction is showing leakage risk.',
    weakRec: 'Interview recent churned/silent buyers and introduce structured post-purchase check-ins.',
    strongRec: 'Launch a structured loyalty or referral prompt for repeat customers.',
  },
  operations: {
    weakProblem: 'Delivery bottlenecks or inconsistent workflows are slowing execution.',
    weakRec: 'Map the core fulfillment workflow and eliminate the single slowest handoff bottleneck.',
    strongRec: 'Turn recurring workflows into lightweight checklists to protect quality at higher volume.',
  },
  finance: {
    weakProblem: 'Cash-flow visibility, pricing margin, or expense control needs tighter tracking.',
    weakRec: 'Separate operating vs growth spend weekly and audit unit margins on every product/service.',
    strongRec: 'Maintain weekly cash runway tracking and allocate surplus deliberately to high-ROI growth.',
  },
  productivity: {
    weakProblem: 'High-impact priorities are competing with low-value reactive tasks.',
    weakRec: 'Cap active weekly priorities to 3 measurable outcomes inside Action Plans.',
    strongRec: 'Keep daily focus aligned with high-leverage strategic KPIs.',
  },
  team: {
    weakProblem: 'Role ownership, accountability, or coordination friction is slowing delivery.',
    weakRec: 'Assign clear single owners and weekly KPI check-ins for every active action item.',
    strongRec: 'Reinforce weekly win reviews and clear decision boundaries.',
  },
  strategy: {
    weakProblem: 'Long-term positioning or milestone focus lacks clear prioritization.',
    weakRec: 'Run a Business Diagnosis and convert your top 90-day Strategy into weekly tracked actions.',
    strongRec: 'Review market positioning monthly against competitors and customer shifts.',
  },
};

function computeHealthSnapshot(
  dimensions: HealthDimensionInput[],
  history: HealthHistorySnapshot[] = []
): BusinessHealthSnapshot {
  const populated = dimensions.filter((d) => typeof d.score === 'number' && d.score !== null);
  const overallScore =
    populated.length >= 3
      ? Math.round(populated.reduce((acc, d) => acc + (d.score ?? 0), 0) / populated.length)
      : null;

  const confidenceNote =
    populated.length === 0
      ? 'No business health metrics have been entered yet. More business data is required to calculate a reliable health score.'
      : populated.length < 3
      ? `Only ${populated.length} of ${dimensions.length} dimensions supplied. More business data is required to calculate a reliable health score.`
      : populated.length < dimensions.length
      ? `Based on ${populated.length} of ${dimensions.length} dimensions supplied by you. Missing dimensions are excluded rather than estimated.`
      : `Calculated across all ${dimensions.length} user-supplied business dimensions.`;

  const dimensionInsights: HealthDimensionInsight[] = dimensions.map((d) => {
    const guide = DIMENSION_RECOMMENDATIONS[d.key];
    if (d.score === null || typeof d.score !== 'number') {
      return {
        key: d.key,
        label: d.label,
        score: null,
        statusLabel: 'No Data',
        problem: 'No user score or operational note entered yet.',
        evidence: d.metricNote ? `Note supplied: ${d.metricNote}` : 'Missing dimension score.',
        recommendation: `Supply an honest 0-100 assessment and metric note for ${d.label} so Eminex can diagnose gaps.`,
        priority: 'Medium',
      };
    }
    const statusLabel: HealthDimensionInsight['statusLabel'] =
      d.score >= 70 ? 'Strong' : d.score >= 45 ? 'Watch' : 'At Risk';
    const priority: HealthDimensionInsight['priority'] =
      d.score < 35 ? 'Critical' : d.score < 50 ? 'High' : d.score < 70 ? 'Medium' : 'Low';
    const evidence = d.metricNote
      ? `User score ${d.score}/100 — "${d.metricNote}"`
      : `User self-assessed score: ${d.score}/100 (add a metric note for sharper evidence).`;
    return {
      key: d.key,
      label: d.label,
      score: d.score,
      statusLabel,
      problem: d.score >= 70 ? `${d.label} is performing solidly.` : guide.weakProblem,
      evidence,
      recommendation: d.score >= 70 ? guide.strongRec : guide.weakRec,
      priority,
    };
  });

  const sortedHistory = [...history].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  const previousSnapshot = sortedHistory.length >= 2 ? sortedHistory[1] : null;
  const previousOverallScore = previousSnapshot ? previousSnapshot.overallScore : null;
  const scoreDelta =
    overallScore !== null && previousOverallScore !== null
      ? overallScore - previousOverallScore
      : null;

  return {
    overallScore,
    coverageCount: populated.length,
    totalDimensions: dimensions.length,
    confidenceNote,
    dimensions,
    dimensionInsights,
    previousOverallScore,
    scoreDelta,
    lastSnapshotAt: previousSnapshot?.recordedAt ?? sortedHistory[0]?.recordedAt ?? null,
  };
}

function handleRouteError(res: any, err: unknown, fallback = 'Something went wrong. Please try again.') {
  if (err instanceof AIProviderError || err instanceof FileValidationError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error('Workspace route error:', err);
  res.status(500).json({ error: fallback });
}

workspaceRouter.get('/overview', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const userId = req.user!.id;
  const profile = getOrCreateBusinessProfile(db, userId);
  const userHistory = db.healthHistory.filter((h) => h.userId === userId);
  const health = computeHealthSnapshot(getUserHealthDimensions(db, userId), userHistory);
  const goals = db.goals.filter((g) => g.userId === userId);
  const actionPlans = db.actionPlans.filter((a) => a.userId === userId);
  const strategies = db.strategies.filter((s) => s.userId === userId);
  const diagnoses = db.diagnoses.filter((d) => d.userId === userId);
  const conversations = db.conversations
    .filter((c) => c.userId === userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const notifications = db.notifications
    .filter((n) => n.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 30);

  const engagement = generateEngagementSnapshot(db, req.user!);

  res.json({
    profile,
    health,
    goals,
    actionPlans,
    strategies,
    diagnoses,
    conversations,
    notifications,
    engagement,
    entitlements: getEntitlements(req.user!.subscriptionTier),
    dailyAiUsed: getTodayAiUsageCount(userId),
  });
});

// Onboarding & Business Profile
workspaceRouter.post('/onboarding', (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const name = sanitizeText(req.body?.name, 120);
    if (name) user.name = name;

    const profile = getOrCreateBusinessProfile(db, user.id, false);
    const assignIfString = (
      key:
        | 'companyName'
        | 'industry'
        | 'location'
        | 'businessStage'
        | 'businessModel'
        | 'targetMarket'
        | 'productsServices'
        | 'goalsSummary'
        | 'challengesSummary'
        | 'teamSize'
        | 'maturity'
        | 'description',
      maxLen: number
    ) => {
      if (typeof req.body?.[key] === 'string') {
        const cleaned = sanitizeText(req.body[key], maxLen);
        if (cleaned || !profile[key]) {
          profile[key] = cleaned;
        }
      }
    };

    assignIfString('companyName', 160);
    assignIfString('industry', 120);
    assignIfString('location', 120);
    assignIfString('businessStage', 80);
    assignIfString('businessModel', 120);
    assignIfString('targetMarket', 500);
    assignIfString('productsServices', 500);
    assignIfString('goalsSummary', 800);
    assignIfString('challengesSummary', 800);
    assignIfString('teamSize', 80);
    assignIfString('maturity', 80);
    assignIfString('description', 1500);
    profile.updatedAt = new Date().toISOString();

    const needHelpWith = Array.isArray(req.body?.needHelpWith)
      ? req.body.needHelpWith.map((x: unknown) => sanitizeText(x, 80)).filter(Boolean).slice(0, 10)
      : [];
    if (needHelpWith.length > 0 && !profile.priorities) {
      profile.priorities = needHelpWith.join(', ');
    }

    if (user.preferences?.includeBusinessMemory !== false) {
      try {
        if (profile.location) {
          upsertBusinessMemory(db, user.id, {
            category: 'business',
            topicKey: 'operating_market',
            title: 'Primary Operating Market / Location',
            content: profile.location,
            source: 'onboarding',
          });
        }
        if (needHelpWith.length > 0) {
          upsertBusinessMemory(db, user.id, {
            category: 'goals',
            topicKey: 'onboarding_focus_areas',
            title: 'Primary Onboarding Needs',
            content: needHelpWith.join(', '),
            source: 'onboarding',
          });
        }
        if (profile.challengesSummary) {
          upsertBusinessMemory(db, user.id, {
            category: 'challenges',
            topicKey: 'primary_challenge',
            title: 'Biggest Problem Reported at Onboarding',
            content: profile.challengesSummary,
            source: 'onboarding',
          });
        }
      } catch {
        // Never allow sensitive guard or memory sync to block onboarding completion
      }
    }

    user.onboardingCompleted = true;
    trackAnalyticsEvent(
      db,
      'onboarding_completed',
      user.id,
      { skippedOptional: Boolean(req.body?.skippedOptional) },
      false
    );
    saveDb(db, true);

    res.json({ user: toPublicUser(user), profile });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.post('/onboarding/analyze-problem', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const problemStatement = sanitizeText(req.body?.problemStatement, 3000);
    const needHelpWith = Array.isArray(req.body?.needHelpWith)
      ? req.body.needHelpWith.map((x: unknown) => sanitizeText(x, 80)).filter(Boolean)
      : [];
    if (!problemStatement) {
      res.status(400).json({ error: 'Please share the biggest problem or goal your business is facing right now.' });
      return;
    }

    const result = await runOnboardingProblemAnalysis({
      user: req.user!,
      problemStatement,
      needHelpWith,
    });
    res.json({
      analysis: result.text,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(
      res,
      err,
      'Your workspace is saved, though the instant AI problem breakdown could not load right now. You can continue inside AI Counselor.'
    );
  }
});

workspaceRouter.get('/business-profile', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const profile = getOrCreateBusinessProfile(db, req.user!.id);
  res.json({ profile });
});

workspaceRouter.put('/business-profile', (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const profile = getOrCreateBusinessProfile(db, req.user!.id, false);
    const fields = [
      'companyName',
      'industry',
      'location',
      'businessStage',
      'businessModel',
      'targetMarket',
      'productsServices',
      'goalsSummary',
      'challengesSummary',
      'teamSize',
      'maturity',
      'description',
      'additionalContext',
      'competitorsSummary',
      'marketingStrategy',
      'strengths',
      'weaknesses',
      'opportunities',
      'priorities',
    ] as const;

    for (const f of fields) {
      if (typeof req.body?.[f] === 'string') {
        profile[f] = sanitizeText(req.body[f], 2000);
      }
    }
    profile.updatedAt = new Date().toISOString();
    trackAnalyticsEvent(db, 'business_profile_updated', req.user!.id, undefined, false);
    saveDb(db, true);
    res.json({ profile });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.delete('/business-profile', (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const profile = getOrCreateBusinessProfile(db, req.user!.id, false);
    profile.companyName = '';
    profile.industry = '';
    profile.location = '';
    profile.businessStage = '';
    profile.businessModel = '';
    profile.targetMarket = '';
    profile.productsServices = '';
    profile.goalsSummary = '';
    profile.challengesSummary = '';
    profile.teamSize = '';
    profile.maturity = '';
    profile.description = '';
    profile.additionalContext = '';
    profile.competitorsSummary = '';
    profile.marketingStrategy = '';
    profile.strengths = '';
    profile.weaknesses = '';
    profile.opportunities = '';
    profile.priorities = '';
    profile.updatedAt = new Date().toISOString();
    trackAnalyticsEvent(db, 'business_profile_reset', req.user!.id, undefined, false);
    saveDb(db, true);
    res.json({ profile, ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Business Health Score
workspaceRouter.get('/health-score', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const dims = getUserHealthDimensions(db, req.user!.id);
  const history = db.healthHistory.filter((h) => h.userId === req.user!.id);
  res.json({ health: computeHealthSnapshot(dims, history) });
});

workspaceRouter.put('/health-score', (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const dims = getUserHealthDimensions(db, req.user!.id, false);
    const updates = Array.isArray(req.body?.dimensions) ? req.body.dimensions : [];
    const now = new Date().toISOString();

    for (const u of updates) {
      const existing = dims.find((d) => d.key === u?.key);
      if (!existing) continue;
      if (u.score === null || u.score === '') {
        existing.score = null;
      } else {
        const num = Number(u.score);
        if (!Number.isNaN(num)) {
          existing.score = Math.max(0, Math.min(100, Math.round(num)));
          existing.updatedAt = now;
        }
      }
      if (typeof u.metricNote === 'string') {
        existing.metricNote = sanitizeText(u.metricNote, 300);
      }
    }

    const preliminary = computeHealthSnapshot(dims, []);
    if (preliminary.overallScore !== null) {
      const userHistory = db.healthHistory
        .filter((h) => h.userId === req.user!.id)
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
      const latest = userHistory[0];
      if (!latest || latest.overallScore !== preliminary.overallScore || latest.coverageCount !== preliminary.coverageCount) {
        db.healthHistory.unshift({
          id: crypto.randomUUID(),
          userId: req.user!.id,
          overallScore: preliminary.overallScore,
          coverageCount: preliminary.coverageCount,
          recordedAt: now,
        });
        if (db.healthHistory.length > 2000) {
          db.healthHistory.length = 2000;
        }
      }
    }

    const finalHistory = db.healthHistory.filter((h) => h.userId === req.user!.id);
    trackAnalyticsEvent(db, 'health_updated', req.user!.id, undefined, false);
    saveDb(db);
    res.json({ health: computeHealthSnapshot(dims, finalHistory) });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Conversations & AI Business Counselor
workspaceRouter.get('/conversations', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const q = sanitizeText(req.query.q, 120).toLowerCase();
  const convs = db.conversations
    .filter((c) => c.userId === req.user!.id)
    .filter((c) => !q || c.title.toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ conversations: convs });
});

workspaceRouter.post('/conversations', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const title = sanitizeText(req.body?.title, 140) || 'New Business Advisory';
  const category = (['counselor', 'marketing', 'sales', 'operations', 'general'].includes(req.body?.category)
    ? req.body.category
    : 'counselor') as any;

  const conv = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    title,
    category,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  db.conversations.unshift(conv);
  saveDb(db);
  res.status(201).json({ conversation: conv });
});

workspaceRouter.patch('/conversations/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const title = sanitizeText(req.body?.title, 140);
  if (!title) {
    res.status(400).json({ error: 'Title is required.' });
    return;
  }
  conv.title = title;
  conv.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ conversation: conv });
});

workspaceRouter.delete('/conversations/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.conversations.findIndex((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  db.conversations.splice(idx, 1);
  db.messages = db.messages.filter((m) => m.conversationId !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

workspaceRouter.get('/conversations/:id/messages', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const messages = db.messages
    .filter((m) => m.conversationId === conv.id && m.userId === req.user!.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const actionContinuation = getIncompleteActionContinuation(db, req.user!.id);
  res.json({ conversation: conv, messages, actionContinuation });
});

workspaceRouter.post('/conversations/:id/messages', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const content = sanitizeText(req.body?.content, 8000);
    if (!content) {
      res.status(400).json({ error: 'Message content is required.' });
      return;
    }

    const priorMessages = db.messages
      .filter((m) => m.conversationId === conv.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const history = priorMessages.slice(-14).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('model' as const),
      text: m.content,
    }));

    const aiResult = await runCounselorChat({
      user: req.user!,
      message: content,
      history,
      category: conv.category,
      problemMode: Boolean(req.body?.problemMode),
      excludeConversationId: conv.id,
    });

    const userMsg = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId: req.user!.id,
      role: 'user' as const,
      content,
      createdAt: new Date().toISOString(),
    };
    const assistantMsg = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId: req.user!.id,
      role: 'assistant' as const,
      content: aiResult.text,
      provider: aiResult.provider,
      model: aiResult.model,
      createdAt: new Date(Date.now() + 1).toISOString(),
    };

    const freshDb = loadDb();
    freshDb.messages.push(userMsg, assistantMsg);
    const targetConv = freshDb.conversations.find((c) => c.id === conv.id);
    if (targetConv) {
      if (priorMessages.length === 0 && targetConv.title === 'New Business Advisory') {
        targetConv.title = content.slice(0, 52) + (content.length > 52 ? '...' : '');
      }
      targetConv.updatedAt = new Date().toISOString();
    }
    trackAnalyticsEvent(freshDb, 'counselor_message', req.user!.id, undefined, false);
    saveDb(freshDb);

    res.json({
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      conversation: targetConv || conv,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
      memoryWarning: aiResult.memoryWarning,
      memoryCandidates: aiResult.memoryCandidates || [],
      suggestedFollowUps: aiResult.suggestedFollowUps || [],
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.post('/conversations/:id/messages/stream', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  let headersSent = false;
  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
    }
  });

  try {
    const db = loadDb();
    const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const content = sanitizeText(req.body?.content, 8000);
    if (!content) {
      res.status(400).json({ error: 'Message content is required.' });
      return;
    }

    const priorMessages = db.messages
      .filter((m) => m.conversationId === conv.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const history = priorMessages.slice(-14).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('model' as const),
      text: m.content,
    }));

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    headersSent = true;

    const sendEvent = (payload: Record<string, unknown>) => {
      if (closed) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const aiResult = await runCounselorChatStream(
      {
        user: req.user!,
        message: content,
        history,
        category: conv.category,
        problemMode: Boolean(req.body?.problemMode),
        excludeConversationId: conv.id,
      },
      (chunk) => {
        if (chunk) {
          sendEvent({ type: 'delta', chunk });
        }
      }
    );

    const userMsg = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId: req.user!.id,
      role: 'user' as const,
      content,
      createdAt: new Date().toISOString(),
    };
    const assistantMsg = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId: req.user!.id,
      role: 'assistant' as const,
      content: aiResult.text,
      provider: aiResult.provider,
      model: aiResult.model,
      createdAt: new Date(Date.now() + 1).toISOString(),
    };

    const freshDb = loadDb();
    freshDb.messages.push(userMsg, assistantMsg);
    const targetConv = freshDb.conversations.find((c) => c.id === conv.id);
    if (targetConv) {
      if (priorMessages.length === 0 && targetConv.title === 'New Business Advisory') {
        targetConv.title = content.slice(0, 52) + (content.length > 52 ? '...' : '');
      }
      targetConv.updatedAt = new Date().toISOString();
    }
    trackAnalyticsEvent(freshDb, 'counselor_message', req.user!.id, { streamed: true }, false);
    saveDb(freshDb);

    sendEvent({
      type: 'done',
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      conversation: targetConv || conv,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
      memoryWarning: aiResult.memoryWarning,
      memoryCandidates: aiResult.memoryCandidates || [],
      suggestedFollowUps: aiResult.suggestedFollowUps || [],
    });
    if (!closed) {
      res.end();
    }
  } catch (err) {
    if (!headersSent) {
      handleRouteError(res, err);
      return;
    }
    const msg =
      err instanceof AIProviderError
        ? err.message
        : 'Unable to complete response stream. Please try again.';
    if (!closed) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: msg })}\n\n`);
      res.end();
    }
  }
});

workspaceRouter.post('/conversations/:id/regenerate', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const threadMessages = db.messages
      .filter((m) => m.conversationId === conv.id && m.userId === req.user!.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const lastUserIdx = [...threadMessages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) {
      res.status(400).json({ error: 'No user prompt found to regenerate a response for.' });
      return;
    }
    const actualUserIdx = threadMessages.length - 1 - lastUserIdx;
    const targetUserMsg = threadMessages[actualUserIdx];
    const history = threadMessages.slice(Math.max(0, actualUserIdx - 14), actualUserIdx).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('model' as const),
      text: m.content,
    }));

    const aiResult = await runCounselorChat({
      user: req.user!,
      message: targetUserMsg.content,
      history,
      category: conv.category,
      problemMode: Boolean(req.body?.problemMode),
      excludeConversationId: conv.id,
    });

    const removeIds = new Set(threadMessages.slice(actualUserIdx + 1).map((m) => m.id));
    const assistantMsg = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId: req.user!.id,
      role: 'assistant' as const,
      content: aiResult.text,
      provider: aiResult.provider,
      model: aiResult.model,
      createdAt: new Date().toISOString(),
    };

    const freshDb = loadDb();
    freshDb.messages = freshDb.messages.filter((m) => !removeIds.has(m.id));
    freshDb.messages.push(assistantMsg);
    const targetConv = freshDb.conversations.find((c) => c.id === conv.id);
    if (targetConv) targetConv.updatedAt = new Date().toISOString();
    saveDb(freshDb);

    const updatedMessages = freshDb.messages
      .filter((m) => m.conversationId === conv.id && m.userId === req.user!.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    res.json({
      messages: updatedMessages,
      assistantMessage: assistantMsg,
      conversation: targetConv || conv,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
      memoryWarning: aiResult.memoryWarning,
      memoryCandidates: aiResult.memoryCandidates || [],
      suggestedFollowUps: aiResult.suggestedFollowUps || [],
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.patch('/conversations/:id/messages/:messageId', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const content = sanitizeText(req.body?.content, 8000);
    if (!content) {
      res.status(400).json({ error: 'Updated message content cannot be empty.' });
      return;
    }

    const threadMessages = db.messages
      .filter((m) => m.conversationId === conv.id && m.userId === req.user!.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const targetIdx = threadMessages.findIndex(
      (m) => m.id === req.params.messageId && m.role === 'user'
    );
    if (targetIdx === -1) {
      res.status(404).json({ error: 'User message not found.' });
      return;
    }

    const history = threadMessages.slice(Math.max(0, targetIdx - 14), targetIdx).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('model' as const),
      text: m.content,
    }));

    const aiResult = await runCounselorChat({
      user: req.user!,
      message: content,
      history,
      category: conv.category,
      problemMode: Boolean(req.body?.problemMode),
    });

    const removeIds = new Set(threadMessages.slice(targetIdx + 1).map((m) => m.id));
    const freshDb = loadDb();
    freshDb.messages = freshDb.messages.filter((m) => !removeIds.has(m.id));
    const persistedUserMsg = freshDb.messages.find((m) => m.id === req.params.messageId);
    if (persistedUserMsg) {
      persistedUserMsg.content = content;
    }

    const assistantMsg = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId: req.user!.id,
      role: 'assistant' as const,
      content: aiResult.text,
      provider: aiResult.provider,
      model: aiResult.model,
      createdAt: new Date(Date.now() + 1).toISOString(),
    };
    freshDb.messages.push(assistantMsg);

    const targetConv = freshDb.conversations.find((c) => c.id === conv.id);
    if (targetConv) {
      if (targetIdx === 0) {
        targetConv.title = content.slice(0, 52) + (content.length > 52 ? '...' : '');
      }
      targetConv.updatedAt = new Date().toISOString();
    }
    saveDb(freshDb);

    const updatedMessages = freshDb.messages
      .filter((m) => m.conversationId === conv.id && m.userId === req.user!.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    res.json({
      messages: updatedMessages,
      userMessage: persistedUserMsg,
      assistantMessage: assistantMsg,
      conversation: targetConv || conv,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
      memoryWarning: aiResult.memoryWarning,
      memoryCandidates: aiResult.memoryCandidates || [],
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Saved Items
workspaceRouter.get('/saved-items', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const items = db.savedItems
    .filter((i) => i.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ savedItems: items });
});

workspaceRouter.post('/saved-items', (req: AuthenticatedRequest, res) => {
  const title = sanitizeText(req.body?.title, 180);
  const content = sanitizeText(req.body?.content, 16000);
  const sourceType = (['counselor', 'tool', 'diagnosis', 'research'].includes(req.body?.sourceType)
    ? req.body.sourceType
    : 'counselor') as any;
  const tags = Array.isArray(req.body?.tags)
    ? req.body.tags.map((t: unknown) => sanitizeText(t, 40)).filter(Boolean).slice(0, 6)
    : [];

  if (!title || !content) {
    res.status(400).json({ error: 'Title and content are required.' });
    return;
  }

  const db = loadDb();
  const item = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    sourceType,
    title,
    content,
    tags,
    createdAt: new Date().toISOString(),
  };
  db.savedItems.unshift(item);
  saveDb(db);
  res.status(201).json({ savedItem: item });
});

workspaceRouter.delete('/saved-items/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.savedItems.findIndex((i) => i.id === req.params.id && i.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Saved item not found.' });
    return;
  }
  db.savedItems.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// MVP1 AI Tools
workspaceRouter.post('/tools/run', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const tool = req.body?.tool;
    if (!['ideas', 'marketing', 'advice', 'analysis'].includes(tool)) {
      res.status(400).json({ error: 'Invalid tool type.' });
      return;
    }
    const subType = sanitizeText(req.body?.subType, 100) || 'General';
    const input = sanitizeText(req.body?.input, 6000);
    if (!input) {
      res.status(400).json({ error: 'Please describe what you need help with.' });
      return;
    }

    const result = await runBusinessTool({
      user: req.user!,
      tool,
      subType,
      input,
    });

    const db = loadDb();
    trackAnalyticsEvent(db, 'tool_used', req.user!.id, { tool, subType });
    saveDb(db);

    res.json({
      output: result.text,
      provider: result.provider,
      model: result.model,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Business Diagnosis
workspaceRouter.get('/diagnoses', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const diagnoses = db.diagnoses
    .filter((d) => d.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ diagnoses });
});

workspaceRouter.post('/diagnoses', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const problemStatement = sanitizeText(req.body?.problemStatement, 4000);
    const extraContext = sanitizeText(req.body?.extraContext, 3000);
    if (!problemStatement) {
      res.status(400).json({ error: 'Please describe the business problem to diagnose.' });
      return;
    }

    const structured = await runStructuredDiagnosis({
      user: req.user!,
      problemStatement,
      extraContext,
    });

    const db = loadDb();
    const record = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      ...structured,
      createdAt: new Date().toISOString(),
    };
    db.diagnoses.unshift(record);
    trackAnalyticsEvent(db, 'diagnosis_created', req.user!.id, undefined, false);
    saveDb(db);

    res.status(201).json({
      diagnosis: record,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.delete('/diagnoses/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.diagnoses.findIndex((d) => d.id === req.params.id && d.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Diagnosis not found.' });
    return;
  }
  db.diagnoses.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

workspaceRouter.post('/diagnoses/:id/convert-solution', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const diagnosis = db.diagnoses.find((d) => d.id === req.params.id && d.userId === req.user!.id);
  if (!diagnosis) {
    res.status(404).json({ error: 'Diagnosis not found.' });
    return;
  }

  const entitlements = getEntitlements(req.user!.subscriptionTier);
  const existingCount = db.actionPlans.filter((a) => a.userId === req.user!.id).length;
  if (existingCount >= entitlements.maxActionItems) {
    res.status(403).json({
      error: `Action plan limit (${entitlements.maxActionItems} on ${entitlements.name} plan) reached.`,
    });
    return;
  }

  const solutionId = sanitizeText(req.body?.solutionId, 100);
  const sol = solutionId ? diagnosis.solutions?.find((s) => s.id === solutionId) : undefined;
  const now = new Date();
  const deadline = new Date(now.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);

  if (sol) {
    const item = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      domain: 'general' as const,
      task: sanitizeText(sol.title, 240),
      description: `${sol.whatToDo}\nNext Step: ${sol.nextStep}`.slice(0, 1000),
      priority: (sol.priority === 'Low' ? 'Low' : sol.priority === 'Medium' ? 'Medium' : 'High') as PriorityLevel,
      owner: req.user!.name || 'Founder',
      deadline,
      status: 'Not started' as ActionStatus,
      notes: `Converted from Diagnosis solution: ${diagnosis.problemStatement.slice(0, 120)}`,
      kpi: sanitizeText(sol.expectedOutcome || sol.objective, 300),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    db.actionPlans.unshift(item);
    trackAnalyticsEvent(db, 'diagnosis_solution_converted', req.user!.id, undefined, false);
    saveDb(db);
    res.status(201).json({ actions: [item] });
    return;
  }

  const created = (diagnosis.recommendedActions || [])
    .slice(0, Math.min(4, entitlements.maxActionItems - existingCount))
    .map((act) => ({
      id: crypto.randomUUID(),
      userId: req.user!.id,
      domain: 'general' as const,
      task: sanitizeText(act.task, 240),
      description: sanitizeText(act.reason, 1000),
      priority: act.priority,
      owner: req.user!.name || 'Founder',
      deadline,
      status: 'Not started' as ActionStatus,
      notes: `From Diagnosis: ${diagnosis.problemStatement.slice(0, 120)}`,
      kpi: sanitizeText(act.kpi, 300),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }));

  if (created.length === 0) {
    res.status(400).json({ error: 'No convertible actions found on this diagnosis.' });
    return;
  }

  db.actionPlans.unshift(...created);
  trackAnalyticsEvent(db, 'diagnosis_solution_converted', req.user!.id, { count: created.length }, false);
  saveDb(db);
  res.status(201).json({ actions: created });
});

// Strategy Engine
workspaceRouter.get('/strategies', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const strategies = db.strategies
    .filter((s) => s.userId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ strategies });
});

workspaceRouter.post('/strategies', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const entitlements = getEntitlements(req.user!.subscriptionTier);
    const currentCount = db.strategies.filter((s) => s.userId === req.user!.id).length;
    if (currentCount >= entitlements.maxStrategies) {
      res.status(403).json({
        error: `Strategy limit (${entitlements.maxStrategies} on ${entitlements.name} plan) reached. Upgrade your plan for additional strategies.`,
      });
      return;
    }

    const validCategories: StrategyCategory[] = [
      'business',
      'marketing',
      'sales',
      'growth',
      'customer_acquisition',
      'positioning',
      'operational',
    ];
    const category: StrategyCategory = validCategories.includes(req.body?.category)
      ? req.body.category
      : 'business';

    const mode = req.body?.mode === 'manual' ? 'manual' : 'ai';

    let payload;
    if (mode === 'manual') {
      const title = sanitizeText(req.body?.title, 180);
      const objective = sanitizeText(req.body?.objective, 1000);
      if (!title || !objective) {
        res.status(400).json({ error: 'Title and objective are required.' });
        return;
      }
      payload = {
        category,
        title,
        objective,
        currentSituation: sanitizeText(req.body?.currentSituation, 1500),
        targetOutcome: sanitizeText(req.body?.targetOutcome, 1000),
        assumptions: Array.isArray(req.body?.assumptions) ? req.body.assumptions.map((x: unknown) => sanitizeText(x, 300)).filter(Boolean) : [],
        keyActions: Array.isArray(req.body?.keyActions) ? req.body.keyActions.map((x: unknown) => sanitizeText(x, 300)).filter(Boolean) : [],
        resources: Array.isArray(req.body?.resources) ? req.body.resources.map((x: unknown) => sanitizeText(x, 300)).filter(Boolean) : [],
        risks: Array.isArray(req.body?.risks) ? req.body.risks.map((x: unknown) => sanitizeText(x, 300)).filter(Boolean) : [],
        metrics: Array.isArray(req.body?.metrics) ? req.body.metrics.map((x: unknown) => sanitizeText(x, 300)).filter(Boolean) : [],
        timeline: sanitizeText(req.body?.timeline, 120) || '90 days',
      };
    } else {
      const goalFocus = sanitizeText(req.body?.goalFocus, 2000);
      if (!goalFocus) {
        res.status(400).json({ error: 'Please specify the objective for this strategy.' });
        return;
      }
      payload = await generateStructuredStrategy({
        user: req.user!,
        category,
        goalFocus,
        constraints: sanitizeText(req.body?.constraints, 1000),
      });
    }

    const now = new Date().toISOString();
    const strategy = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      ...payload,
      createdAt: now,
      updatedAt: now,
    };

    const freshDb = loadDb();
    freshDb.strategies.unshift(strategy);
    trackAnalyticsEvent(freshDb, 'strategy_created', req.user!.id, { category, mode }, false);
    saveDb(freshDb);

    res.status(201).json({
      strategy,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.post('/strategies/:id/convert-to-actions', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const strategy = db.strategies.find((s) => s.id === req.params.id && s.userId === req.user!.id);
    if (!strategy) {
      res.status(404).json({ error: 'Strategy not found.' });
      return;
    }

    const entitlements = getEntitlements(req.user!.subscriptionTier);
    const existingCount = db.actionPlans.filter((a) => a.userId === req.user!.id).length;
    if (existingCount >= entitlements.maxActionItems) {
      res.status(403).json({
        error: `Action plan item limit (${entitlements.maxActionItems}) reached on your current plan.`,
      });
      return;
    }

    const generated = await generateActionsFromStrategy({ user: req.user!, strategy });
    const freshDb = loadDb();
    const now = new Date();
    const domain =
      strategy.category === 'marketing' || strategy.category === 'positioning'
        ? 'marketing'
        : strategy.category === 'sales' || strategy.category === 'customer_acquisition'
        ? 'sales'
        : strategy.category === 'operational'
        ? 'operations'
        : 'general';

    const created = generated.slice(0, entitlements.maxActionItems - existingCount).map((g) => {
      const deadline = new Date(now.getTime() + g.deadlineDaysFromNow * 86400000).toISOString().slice(0, 10);
      return {
        id: crypto.randomUUID(),
        userId: req.user!.id,
        strategyId: strategy.id,
        domain: domain as any,
        task: g.task,
        description: g.description,
        priority: g.priority,
        owner: req.user!.name || 'Founder',
        deadline,
        status: 'Not started' as ActionStatus,
        notes: `Generated from strategy: ${strategy.title}`,
        kpi: g.kpi,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
    });

    freshDb.actionPlans.unshift(...created);
    trackAnalyticsEvent(freshDb, 'action_plan_created', req.user!.id, { count: created.length }, false);
    saveDb(freshDb);

    res.status(201).json({
      actions: created,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.delete('/strategies/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.strategies.findIndex((s) => s.id === req.params.id && s.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Strategy not found.' });
    return;
  }
  db.strategies.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// Action Plans
workspaceRouter.get('/action-plans', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const actionPlans = db.actionPlans
    .filter((a) => a.userId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ actionPlans });
});

workspaceRouter.post('/action-plans', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const entitlements = getEntitlements(req.user!.subscriptionTier);
  const existingCount = db.actionPlans.filter((a) => a.userId === req.user!.id).length;
  if (existingCount >= entitlements.maxActionItems) {
    res.status(403).json({
      error: `Action item limit (${entitlements.maxActionItems} on ${entitlements.name} plan) reached.`,
    });
    return;
  }

  const task = sanitizeText(req.body?.task, 240);
  if (!task) {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }

  const priority: PriorityLevel = ['High', 'Medium', 'Low'].includes(req.body?.priority)
    ? req.body.priority
    : 'Medium';
  const status: ActionStatus = ['Not started', 'In progress', 'Completed', 'Blocked'].includes(req.body?.status)
    ? req.body.status
    : 'Not started';
  const domain = ['general', 'marketing', 'sales', 'operations'].includes(req.body?.domain)
    ? req.body.domain
    : 'general';

  const now = new Date().toISOString();
  const item = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    strategyId: sanitizeText(req.body?.strategyId, 64) || undefined,
    domain,
    task,
    description: sanitizeText(req.body?.description, 1000),
    priority,
    owner: sanitizeText(req.body?.owner, 120) || req.user!.name,
    deadline: sanitizeText(req.body?.deadline, 32),
    status,
    notes: sanitizeText(req.body?.notes, 1000),
    kpi: sanitizeText(req.body?.kpi, 240),
    createdAt: now,
    updatedAt: now,
  };
  db.actionPlans.unshift(item);
  trackAnalyticsEvent(db, 'action_plan_created', req.user!.id, { domain }, false);
  saveDb(db);
  res.status(201).json({ action: item });
});

workspaceRouter.patch('/action-plans/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const item = db.actionPlans.find((a) => a.id === req.params.id && a.userId === req.user!.id);
  if (!item) {
    res.status(404).json({ error: 'Action item not found.' });
    return;
  }
  if (typeof req.body?.task === 'string' && req.body.task.trim()) {
    item.task = sanitizeText(req.body.task, 240);
  }
  if (typeof req.body?.description === 'string') item.description = sanitizeText(req.body.description, 1000);
  if (['High', 'Medium', 'Low'].includes(req.body?.priority)) item.priority = req.body.priority;
  if (['Not started', 'In progress', 'Completed', 'Blocked'].includes(req.body?.status)) {
    item.status = req.body.status;
  }
  if (typeof req.body?.owner === 'string') item.owner = sanitizeText(req.body.owner, 120);
  if (typeof req.body?.deadline === 'string') item.deadline = sanitizeText(req.body.deadline, 32);
  if (typeof req.body?.notes === 'string') item.notes = sanitizeText(req.body.notes, 1000);
  if (typeof req.body?.kpi === 'string') item.kpi = sanitizeText(req.body.kpi, 240);
  item.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ action: item });
});

workspaceRouter.delete('/action-plans/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.actionPlans.findIndex((a) => a.id === req.params.id && a.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Action item not found.' });
    return;
  }
  db.actionPlans.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// Goals & Tracking
workspaceRouter.get('/goals', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const goals = db.goals
    .filter((g) => g.userId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ goals });
});

workspaceRouter.post('/goals', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const entitlements = getEntitlements(req.user!.subscriptionTier);
  const existingCount = db.goals.filter((g) => g.userId === req.user!.id).length;
  if (existingCount >= entitlements.maxGoals) {
    res.status(403).json({
      error: `Goal limit (${entitlements.maxGoals} on ${entitlements.name} plan) reached.`,
    });
    return;
  }

  const title = sanitizeText(req.body?.title, 180);
  const targetValue = Number(req.body?.targetValue);
  const currentValue = Number(req.body?.currentValue ?? 0);
  if (!title || Number.isNaN(targetValue) || targetValue <= 0) {
    res.status(400).json({ error: 'Goal title and a positive target value are required.' });
    return;
  }

  const validCats: GoalCategory[] = ['revenue', 'customer', 'sales', 'marketing', 'operational', 'productivity'];
  const category: GoalCategory = validCats.includes(req.body?.category) ? req.body.category : 'revenue';
  const now = new Date().toISOString();
  const goal = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    category,
    title,
    unit: sanitizeText(req.body?.unit, 40) || 'units',
    targetValue,
    currentValue: Number.isNaN(currentValue) ? 0 : Math.max(0, currentValue),
    deadline: sanitizeText(req.body?.deadline, 32),
    notes: sanitizeText(req.body?.notes, 600),
    createdAt: now,
    updatedAt: now,
  };
  db.goals.unshift(goal);
  trackAnalyticsEvent(db, 'goal_created', req.user!.id, { category }, false);
  saveDb(db);
  res.status(201).json({ goal });
});

workspaceRouter.patch('/goals/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const goal = db.goals.find((g) => g.id === req.params.id && g.userId === req.user!.id);
  if (!goal) {
    res.status(404).json({ error: 'Goal not found.' });
    return;
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    goal.title = sanitizeText(req.body.title, 180);
  }
  if (req.body?.currentValue !== undefined) {
    const num = Number(req.body.currentValue);
    if (!Number.isNaN(num)) goal.currentValue = Math.max(0, num);
  }
  if (req.body?.targetValue !== undefined) {
    const num = Number(req.body.targetValue);
    if (!Number.isNaN(num) && num > 0) goal.targetValue = num;
  }
  if (typeof req.body?.deadline === 'string') goal.deadline = sanitizeText(req.body.deadline, 32);
  if (typeof req.body?.notes === 'string') goal.notes = sanitizeText(req.body.notes, 600);
  goal.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ goal });
});

workspaceRouter.delete('/goals/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.goals.findIndex((g) => g.id === req.params.id && g.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Goal not found.' });
    return;
  }
  db.goals.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// MVP3: Document Intelligence & Research / Business Reviews
workspaceRouter.get('/documents', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const documents = db.documents
    .filter((d) => d.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ documents });
});

workspaceRouter.post('/documents', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'documentIntelligence')) {
      res.status(403).json({
        error: 'Document Intelligence requires Pro, Expertise, or Enterprise plan.',
      });
      return;
    }

    const db = loadDb();
    const entitlements = getEntitlements(req.user!.subscriptionTier);
    const existing = db.documents.filter((d) => d.userId === req.user!.id).length;
    if (existing >= entitlements.maxDocuments) {
      res.status(403).json({
        error: `Document limit (${entitlements.maxDocuments} on ${entitlements.name} plan) reached.`,
      });
      return;
    }

    const title = sanitizeText(req.body?.title, 180);
    const fileName = sanitizeText(req.body?.fileName, 180) || 'document.txt';
    const mimeType = sanitizeText(req.body?.mimeType, 120) || 'text/plain';
    const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : undefined;
    const rawContentText = typeof req.body?.contentText === 'string' ? req.body.contentText : undefined;

    if (!title) {
      res.status(400).json({ error: 'Document title is required.' });
      return;
    }

    const extracted = await extractDocumentFromUpload({
      fileName,
      mimeType,
      base64Data,
      contentText: rawContentText,
    });

    const analysis = await analyzeBusinessDocument({
      user: req.user!,
      title,
      contentText: extracted.extractedText,
      inlinePdfBase64: extracted.inlinePdfBase64,
    });

    const doc = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      title,
      fileName,
      fileType: extracted.fileType,
      mimeType: extracted.mimeType,
      sizeBytes: extracted.sizeBytes,
      contentText: extracted.extractedText,
      summary: analysis.summary,
      keyFindings: analysis.keyFindings,
      extractedMetrics: analysis.extractedMetrics,
      risks: analysis.risks,
      actionableRecommendations: analysis.actionableRecommendations,
      createdAt: new Date().toISOString(),
    };

    const freshDb = loadDb();
    freshDb.documents.unshift(doc);
    trackAnalyticsEvent(freshDb, 'document_processed', req.user!.id, { fileType: extracted.fileType }, false);
    saveDb(freshDb);

    res.status(201).json({
      document: doc,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.post('/documents/:id/ask', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'documentIntelligence')) {
      res.status(403).json({ error: 'Document Intelligence requires Pro tier or higher.' });
      return;
    }
    const db = loadDb();
    const doc = db.documents.find((d) => d.id === req.params.id && d.userId === req.user!.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const question = sanitizeText(req.body?.question, 2000);
    if (!question) {
      res.status(400).json({ error: 'Question is required.' });
      return;
    }
    const result = await answerDocumentQuestion({ user: req.user!, doc, question });
    res.json({
      answer: result.text,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

workspaceRouter.delete('/documents/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.documents.findIndex((d) => d.id === req.params.id && d.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  db.documents.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

workspaceRouter.post('/reports/generate', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'researchAndReports')) {
      res.status(403).json({
        error: 'Research & Executive Business Reports require Pro, Expertise, or Enterprise plan.',
      });
      return;
    }
    const mode = ['research', 'business_review', 'report'].includes(req.body?.mode)
      ? req.body.mode
      : 'research';
    const topic = sanitizeText(req.body?.topic, 3000) || 'Periodic Business Performance Review';

    const result = await generateResearchOrReview({
      user: req.user!,
      mode,
      topic,
    });
    const db = loadDb();
    trackAnalyticsEvent(db, 'report_generated', req.user!.id, { mode }, false);
    saveDb(db);
    res.json({
      output: result.text,
      mode,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Search across user workspace
workspaceRouter.get('/search', (req: AuthenticatedRequest, res) => {
  const q = sanitizeText(req.query.q, 120).toLowerCase();
  if (!q) {
    res.json({ results: [] });
    return;
  }
  const db = loadDb();
  const uid = req.user!.id;
  const results: Array<{ type: string; id: string; title: string; subtitle: string; section: string }> = [];

  for (const c of db.conversations.filter((x) => x.userId === uid)) {
    if (c.title.toLowerCase().includes(q)) {
      results.push({ type: 'Conversation', id: c.id, title: c.title, subtitle: c.category, section: 'counselor' });
    }
  }
  for (const s of db.strategies.filter((x) => x.userId === uid)) {
    if (s.title.toLowerCase().includes(q) || s.objective.toLowerCase().includes(q)) {
      results.push({ type: 'Strategy', id: s.id, title: s.title, subtitle: s.category, section: 'strategy' });
    }
  }
  for (const a of db.actionPlans.filter((x) => x.userId === uid)) {
    if (a.task.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)) {
      results.push({ type: 'Action Plan', id: a.id, title: a.task, subtitle: a.status, section: 'actions' });
    }
  }
  for (const g of db.goals.filter((x) => x.userId === uid)) {
    if (g.title.toLowerCase().includes(q)) {
      results.push({
        type: 'Goal',
        id: g.id,
        title: g.title,
        subtitle: `${g.currentValue}/${g.targetValue} ${g.unit}`,
        section: 'goals',
      });
    }
  }
  for (const s of db.savedItems.filter((x) => x.userId === uid)) {
    if (s.title.toLowerCase().includes(q) || s.content.toLowerCase().includes(q)) {
      results.push({ type: 'Saved Insight', id: s.id, title: s.title, subtitle: s.sourceType, section: 'counselor' });
    }
  }
  for (const d of db.documents.filter((x) => x.userId === uid)) {
    if (d.title.toLowerCase().includes(q) || d.summary.toLowerCase().includes(q)) {
      results.push({ type: 'Document', id: d.id, title: d.title, subtitle: d.fileName, section: 'documents' });
    }
  }

  res.json({ results: results.slice(0, 25) });
});

// Business Memory CRUD & Export
const VALID_MEMORY_CATEGORIES: BusinessMemoryCategory[] = [
  'business',
  'goals',
  'challenges',
  'strategies',
  'progress',
  'preferences',
];

workspaceRouter.get('/memories', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const memories = db.businessMemories
    .filter((m) => m.userId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({
    memories,
    includeBusinessMemory: req.user!.preferences?.includeBusinessMemory ?? true,
  });
});

workspaceRouter.post('/memories', (req: AuthenticatedRequest, res) => {
  const title = sanitizeText(req.body?.title, 140);
  const content = sanitizeText(req.body?.content, 1200);
  const categoryRaw = sanitizeText(req.body?.category, 40) as BusinessMemoryCategory;
  const category: BusinessMemoryCategory = VALID_MEMORY_CATEGORIES.includes(categoryRaw)
    ? categoryRaw
    : 'business';
  const topicKey = sanitizeText(req.body?.topicKey, 64);
  const source = ['manual', 'onboarding', 'chat_consent', 'profile_sync', 'system'].includes(req.body?.source)
    ? req.body.source
    : 'manual';

  if (!title || !content) {
    res.status(400).json({ error: 'Memory title and content are required.' });
    return;
  }

  const secTitle = containsSensitiveCredentialData(title);
  if (secTitle.sensitive) {
    res.status(400).json({ error: secTitle.reason });
    return;
  }
  const secContent = containsSensitiveCredentialData(content);
  if (secContent.sensitive) {
    res.status(400).json({ error: secContent.reason });
    return;
  }

  const db = loadDb();
  const { item, superseded } = upsertBusinessMemory(db, req.user!.id, {
    category,
    topicKey: topicKey || title,
    title,
    content,
    source,
  });
  saveDb(db);
  res.status(201).json({ memory: item, superseded });
});

workspaceRouter.patch('/memories/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const item = db.businessMemories.find((m) => m.id === req.params.id && m.userId === req.user!.id);
  if (!item) {
    res.status(404).json({ error: 'Memory item not found.' });
    return;
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    const cleanTitle = sanitizeText(req.body.title, 140);
    const sec = containsSensitiveCredentialData(cleanTitle);
    if (sec.sensitive) {
      res.status(400).json({ error: sec.reason });
      return;
    }
    item.title = cleanTitle;
  }
  if (typeof req.body?.content === 'string' && req.body.content.trim()) {
    const cleanContent = sanitizeText(req.body.content, 1200);
    const sec = containsSensitiveCredentialData(cleanContent);
    if (sec.sensitive) {
      res.status(400).json({ error: sec.reason });
      return;
    }
    item.content = cleanContent;
  }
  if (VALID_MEMORY_CATEGORIES.includes(req.body?.category)) {
    item.category = req.body.category;
  }
  item.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ memory: item });
});

workspaceRouter.delete('/memories/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.businessMemories.findIndex((m) => m.id === req.params.id && m.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Memory item not found.' });
    return;
  }
  db.businessMemories.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

workspaceRouter.post('/memories/bulk-delete', (req: AuthenticatedRequest, res) => {
  const ids = Array.isArray(req.body?.ids)
    ? new Set(req.body.ids.map((id: unknown) => String(id)))
    : new Set<string>();
  const db = loadDb();
  const before = db.businessMemories.length;
  db.businessMemories = db.businessMemories.filter(
    (m) => !(m.userId === req.user!.id && ids.has(m.id))
  );
  saveDb(db);
  res.json({ ok: true, deletedCount: before - db.businessMemories.length });
});

workspaceRouter.delete('/memories', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const before = db.businessMemories.length;
  db.businessMemories = db.businessMemories.filter((m) => m.userId !== req.user!.id);
  saveDb(db);
  res.json({ ok: true, deletedCount: before - db.businessMemories.length });
});

workspaceRouter.get('/memory/export', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const uid = req.user!.id;
  const userHistory = db.healthHistory.filter((h) => h.userId === uid);
  const payload = {
    exportedAt: new Date().toISOString(),
    account: toPublicUser(req.user!),
    businessProfile: getOrCreateBusinessProfile(db, uid),
    memories: db.businessMemories.filter((m) => m.userId === uid),
    health: computeHealthSnapshot(getUserHealthDimensions(db, uid), userHistory),
    healthHistory: userHistory,
    goals: db.goals.filter((g) => g.userId === uid),
    strategies: db.strategies.filter((s) => s.userId === uid),
    actionPlans: db.actionPlans.filter((a) => a.userId === uid),
    diagnoses: db.diagnoses.filter((d) => d.userId === uid),
    savedInsights: db.savedItems.filter((s) => s.userId === uid),
    conversations: db.conversations.filter((c) => c.userId === uid).map((c) => ({
      ...c,
      messages: db.messages.filter((m) => m.conversationId === c.id),
    })),
    documents: db.documents.filter((d) => d.userId === uid).map(({ contentText: _ct, ...meta }) => meta),
  };
  res.json(payload);
});

// Notifications
workspaceRouter.get('/notifications', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const notifications = db.notifications
    .filter((n) => n.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 50);
  res.json({ notifications });
});

workspaceRouter.patch('/notifications/:id/read', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const notif = db.notifications.find((n) => n.id === req.params.id && n.userId === req.user!.id);
  if (!notif) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  notif.read = true;
  saveDb(db);
  res.json({ notification: notif });
});

workspaceRouter.post('/notifications/read-all', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  for (const n of db.notifications) {
    if (n.userId === req.user!.id) n.read = true;
  }
  saveDb(db);
  res.json({ ok: true });
});

// Settings & Account Privacy
workspaceRouter.put('/settings', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    user.name = sanitizeText(req.body.name, 120);
  }
  if (req.body?.preferences) {
    const p = req.body.preferences;
    if (p.theme === 'dark' || p.theme === 'light' || p.theme === 'system') user.preferences.theme = p.theme;
    if (
      ['adaptive', 'strategic', 'concise', 'detailed', 'professional', 'friendly', 'expert', 'beginner'].includes(
        p.aiTone
      )
    ) {
      user.preferences.aiTone = p.aiTone;
    }
    if (typeof p.includeBusinessMemory === 'boolean') {
      user.preferences.includeBusinessMemory = p.includeBusinessMemory;
    }
    if (typeof p.language === 'string') {
      const requestedLang = p.language.trim() as LanguageCode;
      const validCodes = SUPPORTED_LANGUAGES.map((l) => l.code);
      if (!validCodes.includes(requestedLang)) {
        res.status(400).json({ error: 'Unsupported language selection.' });
        return;
      }
      if (!canAccessLanguage(user.subscriptionTier, requestedLang, user.role)) {
        const meta = SUPPORTED_LANGUAGES.find((l) => l.code === requestedLang);
        res.status(403).json({
          error: `${meta?.name || requestedLang} requires ${meta?.minTier || 'a higher'} plan or above.`,
        });
        return;
      }
      user.preferences.language = requestedLang;
    }
    if (typeof p.customLanguage === 'string') {
      user.preferences.customLanguage = sanitizeText(p.customLanguage, 60);
    }
    if (typeof p.country === 'string') {
      const code = p.country.trim().toUpperCase();
      if (SUPPORTED_COUNTRIES.some((c) => c.code === code) || /^[A-Z]{2}$/.test(code)) {
        user.preferences.country = code;
      }
    }
    if (typeof p.preferredCurrency === 'string') {
      const curr = p.preferredCurrency.trim().toUpperCase() as SupportedCurrencyCode;
      if (SUPPORTED_CURRENCIES.some((c) => c.code === curr)) {
        user.preferences.preferredCurrency = curr;
      }
    }
    if (p.notifications && typeof p.notifications === 'object') {
      user.preferences.notifications = {
        goalReminders: Boolean(p.notifications.goalReminders),
        actionDeadlines: Boolean(p.notifications.actionDeadlines),
        reviewReminders: Boolean(p.notifications.reviewReminders),
        subscriptionEvents: Boolean(p.notifications.subscriptionEvents),
      };
    }
  }
  saveDb(db);
  res.json({ user: toPublicUser(user) });
});

workspaceRouter.post('/settings/password', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (user.passwordHash && !verifyPassword(currentPassword, user.passwordHash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128 || !newPassword.trim()) {
    res.status(400).json({ error: 'New password must be 8–128 characters and cannot be only spaces.' });
    return;
  }
  user.passwordHash = hashPassword(newPassword);
  user.passwordUpdatedAt = new Date().toISOString();
  const providers = new Set<'password' | 'google'>(user.authProviders || []);
  providers.add('password');
  user.authProviders = Array.from(providers);
  appendAuditLog(
    db,
    {
      actorUserId: user.id,
      actorEmail: user.email,
      event: 'password_changed',
      detail: 'User updated password from settings; prior sessions invalidated',
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  const rotatedToken = createSessionToken(user.id);
  setSessionCookie(req, res, rotatedToken);
  res.json({ ok: true, token: rotatedToken, user: toPublicUser(user) });
});

workspaceRouter.delete('/settings/account', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const uid = req.user!.id;
  const email = req.user!.email;

  db.users = db.users.filter((u) => u.id !== uid);
  db.businessProfiles = db.businessProfiles.filter((p) => p.userId !== uid);
  db.businessMemories = db.businessMemories.filter((m) => m.userId !== uid);
  delete db.healthInputs[uid];
  db.healthHistory = db.healthHistory.filter((h) => h.userId !== uid);
  db.conversations = db.conversations.filter((c) => c.userId !== uid);
  db.messages = db.messages.filter((m) => m.userId !== uid);
  db.savedItems = db.savedItems.filter((s) => s.userId !== uid);
  db.diagnoses = db.diagnoses.filter((d) => d.userId !== uid);
  db.strategies = db.strategies.filter((s) => s.userId !== uid);
  db.actionPlans = db.actionPlans.filter((a) => a.userId !== uid);
  db.goals = db.goals.filter((g) => g.userId !== uid);
  db.documents = db.documents.filter((d) => d.userId !== uid);
  db.imageAnalyses = db.imageAnalyses.filter((i) => i.userId !== uid);
  db.businessMetrics = db.businessMetrics.filter((m) => m.userId !== uid);
  db.competitors = db.competitors.filter((c) => c.userId !== uid);
  db.marketResearch = db.marketResearch.filter((r) => r.userId !== uid);
  db.socialConnections = db.socialConnections.filter((s) => s.userId !== uid);
  db.socialPosts = db.socialPosts.filter((p) => p.userId !== uid);
  db.brandKits = db.brandKits.filter((b) => b.userId !== uid);
  db.generatedVisuals = db.generatedVisuals.filter((v) => v.userId !== uid);
  db.feedbackItems = db.feedbackItems.filter((f) => f.userId !== uid);
  db.responseFeedback = db.responseFeedback.filter((r) => r.userId !== uid);
  db.notifications = db.notifications.filter((n) => n.userId !== uid);
  db.subscriptions = db.subscriptions.filter((s) => s.userId !== uid);
  appendAuditLog(
    db,
    {
      event: 'account_deleted',
      detail: `Account and associated workspace data permanently deleted (${email})`,
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// =========================================================================
// Voice Recorder Speech-to-Text Transcription (Gemini STT)
// =========================================================================
workspaceRouter.post('/voice/transcribe', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeTypeInput = sanitizeText(req.body?.mimeType, 80) || 'audio/webm';
    const dialect = sanitizeText(req.body?.dialect, 40) || 'en-NG';

    if (!rawBase64) {
      res.status(400).json({ error: 'Audio recording data is required.' });
      return;
    }

    const parsed = stripDataUrlPrefix(rawBase64);
    let mimeType = (parsed.mime || mimeTypeInput).split(';')[0].trim().toLowerCase();
    if (mimeType === 'video/webm' || mimeType === 'audio/x-matroska') {
      mimeType = 'audio/webm';
    }
    if (mimeType === 'video/mp4') {
      mimeType = 'audio/mp4';
    }
    const allowedAudioMimes = [
      'audio/webm',
      'audio/ogg',
      'audio/opus',
      'audio/mp4',
      'audio/m4a',
      'audio/x-m4a',
      'audio/mpeg',
      'audio/x-mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/x-wav',
      'audio/aac',
      'audio/flac',
      'audio/3gpp',
      'audio/amr',
    ];
    if (!allowedAudioMimes.includes(mimeType)) {
      res.status(400).json({ error: `Unsupported audio format (${mimeType}).` });
      return;
    }

    const buf = Buffer.from(parsed.base64, 'base64');
    if (buf.length < 64) {
      res.status(400).json({ error: 'Recording was too short. Speak clearly for a moment and try again.' });
      return;
    }
    if (buf.length > 8 * 1024 * 1024) {
      res.status(400).json({ error: 'Voice recording exceeds the 8 MB limit.' });
      return;
    }

    const requestedLang = typeof req.body?.language === 'string'
      ? (req.body.language.trim() as LanguageCode)
      : undefined;
    const result = await transcribeUserAudio({
      user: req.user!,
      audioBase64: parsed.base64,
      mimeType,
      dialect,
      language: requestedLang,
    });

    const db = loadDb();
    trackAnalyticsEvent(db, 'voice_transcribed', req.user!.id, { dialect }, false);
    saveDb(db);

    res.json({
      transcript: result.transcript,
      provider: result.provider,
      model: result.model,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to transcribe audio recording.');
  }
});

// =========================================================================
// Audible Executive Speech Synthesis (Gemini TTS)
// =========================================================================
workspaceRouter.post('/voice/speak', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const text = sanitizeText(req.body?.text, 4000);
    if (!text) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    const dialect = sanitizeText(req.body?.dialect, 40) || 'en-NG';
    const requestedLang =
      typeof req.body?.language === 'string' ? (req.body.language.trim() as LanguageCode) : undefined;
    const allowedVoices = ['Kore', 'Charon', 'Zephyr', 'Puck', 'Fenrir'] as const;
    const voiceRaw = sanitizeText(req.body?.voice, 24);
    const voice = (allowedVoices as readonly string[]).includes(voiceRaw)
      ? (voiceRaw as (typeof allowedVoices)[number])
      : 'Kore';

    const synth = await synthesizeCounselorSpeech({
      user: req.user!,
      text,
      dialect,
      language: requestedLang,
      voice,
    });

    res.json({
      audioBase64: synth.audioBase64,
      mimeType: synth.mimeType,
      provider: synth.provider,
      model: synth.model,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to synthesize speech audio.');
  }
});

// =========================================================================
// Dedicated Feedback Center & Inline AI Response Feedback
// =========================================================================
const VALID_FEEDBACK_CATEGORIES: FeedbackCategory[] = [
  'Bug Report',
  'AI Accuracy Issue',
  'Feature Request',
  'UI / Design Feedback',
  'Performance Issue',
  'Social Integration Feedback',
  'Billing / Subscription Issue',
  'General Experience',
];

workspaceRouter.get('/feedback', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const items = db.feedbackItems
    .filter((f) => f.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ feedback: items });
});

workspaceRouter.post('/feedback', (req: AuthenticatedRequest, res) => {
  try {
    const categoryRaw = sanitizeText(req.body?.category, 80) as FeedbackCategory;
    const category: FeedbackCategory = VALID_FEEDBACK_CATEGORIES.includes(categoryRaw)
      ? categoryRaw
      : 'General Experience';
    const featureArea = sanitizeText(req.body?.featureArea, 80) || 'General';
    const pageContext = sanitizeText(req.body?.pageContext, 120) || 'workspace';
    const title = sanitizeText(req.body?.title, 180);
    const description = sanitizeText(req.body?.description, 4000);
    const ratingRaw = req.body?.rating !== undefined && req.body?.rating !== null ? Number(req.body.rating) : null;
    const rating =
      ratingRaw !== null && !Number.isNaN(ratingRaw) ? Math.max(1, Math.min(5, Math.round(ratingRaw))) : null;

    if (!title || !description) {
      res.status(400).json({ error: 'Please provide both a short title and description for your feedback.' });
      return;
    }

    let attachmentName: string | undefined;
    let attachmentDataUrl: string | undefined;
    if (req.body?.attachmentBase64 && req.body?.attachmentName) {
      const safeAttachmentName = sanitizeText(req.body.attachmentName, 180);
      const validated = validateImageUpload({
        fileName: safeAttachmentName,
        mimeType: sanitizeText(req.body.attachmentMime, 80),
        base64Data: String(req.body.attachmentBase64),
      });
      if (validated.sizeBytes > 2.5 * 1024 * 1024) {
        res.status(400).json({ error: 'Feedback screenshot must be under 2.5 MB.' });
        return;
      }
      attachmentName = safeAttachmentName;
      attachmentDataUrl = `data:${validated.mimeType};base64,${validated.base64}`;
    }

    const now = new Date().toISOString();
    const inferredPriority =
      category === 'Billing / Subscription Issue' || category === 'Bug Report' ? 'high' : 'medium';

    const item: FeedbackItem = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      userEmail: req.user!.email,
      userName: req.user!.name,
      category,
      featureArea,
      pageContext,
      title,
      description,
      rating,
      attachmentName,
      attachmentDataUrl,
      status: 'new',
      priority: inferredPriority,
      adminNotes: '',
      createdAt: now,
      updatedAt: now,
    };

    const db = loadDb();
    db.feedbackItems.unshift(item);
    trackAnalyticsEvent(db, 'feedback_submitted', req.user!.id, { category }, false);
    saveDb(db);

    res.status(201).json({
      feedback: item,
      message: 'Thank you — your feedback was logged and sent straight to the Eminex product team.',
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to save your feedback.');
  }
});

workspaceRouter.post('/feedback/response', (req: AuthenticatedRequest, res) => {
  const conversationId = sanitizeText(req.body?.conversationId, 100);
  const messageId = sanitizeText(req.body?.messageId, 100);
  const rating = req.body?.rating === 'not_helpful' ? 'not_helpful' : 'helpful';
  const reason = sanitizeText(req.body?.reason, 1000);
  const feature = sanitizeText(req.body?.feature, 80) || 'counselor';

  if (!conversationId || !messageId) {
    res.status(400).json({ error: 'Conversation and message IDs are required.' });
    return;
  }

  const db = loadDb();
  const existingIdx = db.responseFeedback.findIndex(
    (r) => r.userId === req.user!.id && r.messageId === messageId
  );

  const entry: ResponseFeedback = {
    id: existingIdx !== -1 ? db.responseFeedback[existingIdx].id : crypto.randomUUID(),
    userId: req.user!.id,
    conversationId,
    messageId,
    rating,
    reason,
    feature,
    createdAt: new Date().toISOString(),
  };

  if (existingIdx !== -1) {
    db.responseFeedback[existingIdx] = entry;
  } else {
    db.responseFeedback.unshift(entry);
  }
  trackAnalyticsEvent(db, 'ai_response_rated', req.user!.id, { rating }, false);
  saveDb(db);
  res.status(201).json({ responseFeedback: entry });
});

