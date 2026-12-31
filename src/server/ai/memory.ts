import crypto from 'node:crypto';
import type {
  ActionPlanItem,
  BusinessMemoryCategory,
  BusinessMemoryItem,
  BusinessMemorySource,
  BusinessProfile,
  EngagementAchievement,
  EngagementInsight,
  EngagementReminder,
  EngagementSnapshot,
  Goal,
  HealthDimensionInput,
  MemoryConsentCandidate,
  Strategy,
} from '../../shared/types.ts';
import {
  getOrCreateBusinessProfile,
  getUserHealthDimensions,
  loadDb,
  type DatabaseState,
  type StoredUser,
} from '../store.ts';

const SENSITIVE_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/, label: 'API key' },
  { regex: /\bsk-[0-9A-Za-z\-_]{16,}\b/i, label: 'API secret key' },
  { regex: /\bFLW(?:SECK|PUBK)(?:_TEST)?-[0-9A-Za-z\-]{10,}\b/i, label: 'Payment gateway key' },
  { regex: /\bgh[pousr]_[0-9A-Za-z]{20,}\b/, label: 'GitHub token' },
  { regex: /\bxox[baprs]-[0-9A-Za-z\-]{10,}\b/i, label: 'Workspace token' },
  { regex: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\b/, label: 'Authentication token' },
  { regex: /(?:^|[\s,;])(password|passcode|pin|secret_key|api_key|access_token|refresh_token|private_key)\s*[:=]\s*\S+/i, label: 'Credential or password' },
  { regex: /\b(?:4\d{3}|5[1-5]\d{2}|6011|3[47]\d{2})[ -]?\d{4}[ -]?\d{4}[ -]?\d{3,4}\b/, label: 'Payment card number' },
];

export function containsSensitiveCredentialData(text: string): { sensitive: boolean; reason?: string } {
  const sample = String(text || '');
  for (const rule of SENSITIVE_PATTERNS) {
    if (rule.regex.test(sample)) {
      return {
        sensitive: true,
        reason: `Business Memory cannot store ${rule.label.toLowerCase()}s, passwords, or security credentials.`,
      };
    }
  }
  return { sensitive: false };
}

export function normalizeTopicKey(raw: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'general';
}

export function upsertBusinessMemory(
  db: DatabaseState,
  userId: string,
  input: {
    category: BusinessMemoryCategory;
    topicKey?: string;
    title: string;
    content: string;
    source: BusinessMemorySource;
  }
): { item: BusinessMemoryItem; superseded: boolean } {
  const checkTitle = containsSensitiveCredentialData(input.title);
  if (checkTitle.sensitive) throw new Error(checkTitle.reason);
  const checkContent = containsSensitiveCredentialData(input.content);
  if (checkContent.sensitive) throw new Error(checkContent.reason);

  const topicKey = normalizeTopicKey(input.topicKey || input.title);
  const now = new Date().toISOString();

  // Supersede conflicting/older memory on same category & specific topicKey (e.g. location change Nigeria -> Ghana)
  if (topicKey !== 'general') {
    const existing = db.businessMemories.find(
      (m) => m.userId === userId && m.category === input.category && m.topicKey === topicKey
    );
    if (existing) {
      existing.title = input.title.trim().slice(0, 140);
      existing.content = input.content.trim().slice(0, 1200);
      existing.source = input.source;
      existing.updatedAt = now;
      return { item: existing, superseded: true };
    }
  }

  const item: BusinessMemoryItem = {
    id: crypto.randomUUID(),
    userId,
    category: input.category,
    topicKey,
    title: input.title.trim().slice(0, 140),
    content: input.content.trim().slice(0, 1200),
    source: input.source,
    createdAt: now,
    updatedAt: now,
  };
  db.businessMemories.unshift(item);
  return { item, superseded: false };
}

function tokenizeKeywords(text: string): string[] {
  const stopWords = new Set([
    'what',
    'when',
    'where',
    'which',
    'that',
    'this',
    'with',
    'from',
    'have',
    'your',
    'about',
    'should',
    'could',
    'would',
    'please',
    'help',
    'business',
    'need',
    'want',
    'make',
    'more',
  ]);
  return Array.from(
    new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w))
    )
  ).slice(0, 18);
}

function scoreRelevance(haystack: string, keywords: string[], preferredBoost = 0): number {
  const lower = haystack.toLowerCase();
  let score = preferredBoost;
  for (const kw of keywords) {
    if (lower.includes(kw)) score += 3;
  }
  return score;
}

export function retrieveRelevantBusinessMemory(params: {
  user: StoredUser;
  queryText?: string;
  taskMode?: 'counselor' | 'marketing' | 'sales' | 'operations' | 'diagnosis' | 'strategy' | 'visuals' | 'general';
  excludeConversationId?: string;
}): string {
  if (!params.user.preferences?.includeBusinessMemory) {
    return 'Business Memory personalization is turned OFF by user setting. Rely only on the current prompt and avoid assuming stored business context.';
  }

  const db = loadDb();
  const profile: BusinessProfile = getOrCreateBusinessProfile(db, params.user.id, false);
  const queryKeywords = tokenizeKeywords(params.queryText || '');
  const mode = params.taskMode || 'general';

  const lines: string[] = [];
  lines.push(`Founder: ${params.user.name || 'Founder'}`);
  if (profile.companyName) lines.push(`Company: ${profile.companyName}`);
  if (profile.industry) lines.push(`Industry: ${profile.industry}`);
  if (profile.location) lines.push(`Location: ${profile.location}`);
  if (profile.businessStage) lines.push(`Stage: ${profile.businessStage}`);
  if (profile.businessModel) lines.push(`Business Model: ${profile.businessModel}`);
  if (profile.targetMarket) lines.push(`Target Market: ${profile.targetMarket}`);
  if (profile.productsServices) lines.push(`Products/Services: ${profile.productsServices}`);
  if (profile.priorities) lines.push(`Current Priorities: ${profile.priorities}`);

  if (mode === 'marketing' || mode === 'visuals' || queryKeywords.some((k) => ['market', 'brand', 'social', 'ad', 'flyer', 'campaign'].includes(k))) {
    if (profile.marketingStrategy) lines.push(`Marketing Strategy: ${profile.marketingStrategy}`);
    if (profile.competitorsSummary) lines.push(`Competitors Summary: ${profile.competitorsSummary}`);
  } else {
    if (profile.goalsSummary) lines.push(`Stated Goals: ${profile.goalsSummary}`);
    if (profile.challengesSummary) lines.push(`Stated Challenges: ${profile.challengesSummary}`);
  }

  // Selective long-term saved memories (ranked by recency + query/task relevance)
  const userMemories = db.businessMemories
    .filter((m) => m.userId === params.user.id)
    .map((m) => {
      const modeBoost =
        (mode === 'strategy' && m.category === 'strategies') ||
        (mode === 'diagnosis' && m.category === 'challenges') ||
        (m.category === 'business' || m.category === 'preferences')
          ? 2
          : 0;
      const score = scoreRelevance(`${m.category} ${m.title} ${m.content}`, queryKeywords, modeBoost);
      return { item: m, score };
    })
    .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt))
    .slice(0, 8);

  if (userMemories.length > 0) {
    lines.push(
      `Saved Business Memories (Selected for Relevance):\n${userMemories
        .map(({ item }) => `- [${item.category}] ${item.title}: ${item.content}`)
        .join('\n')}`
    );
  }

  // Selective Goals
  const goals: Goal[] = db.goals
    .filter((g) => g.userId === params.user.id)
    .map((g) => ({
      item: g,
      score: scoreRelevance(`${g.category} ${g.title}`, queryKeywords, mode === 'strategy' ? 2 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt))
    .slice(0, 4)
    .map((x) => x.item);

  if (goals.length > 0) {
    lines.push(
      `Relevant Goals: ${goals
        .map((g) => `${g.title} (${g.currentValue}/${g.targetValue} ${g.unit})`)
        .join('; ')}`
    );
  }

  // Selective Strategies
  const strategies: Strategy[] = db.strategies
    .filter((s) => s.userId === params.user.id)
    .map((s) => ({
      item: s,
      score: scoreRelevance(`${s.category} ${s.title} ${s.objective}`, queryKeywords, mode === s.category ? 2 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt))
    .slice(0, 3)
    .map((x) => x.item);

  if (strategies.length > 0) {
    lines.push(`Relevant Strategies: ${strategies.map((s) => `${s.title} [${s.category}]`).join('; ')}`);
  }

  // Selective Incomplete Action Items
  const actions: ActionPlanItem[] = db.actionPlans
    .filter((a) => a.userId === params.user.id && a.status !== 'Completed')
    .map((a) => ({
      item: a,
      score: scoreRelevance(`${a.domain} ${a.task} ${a.description}`, queryKeywords, a.priority === 'High' ? 2 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt))
    .slice(0, 5)
    .map((x) => x.item);

  if (actions.length > 0) {
    lines.push(
      `Open Action Items: ${actions.map((a) => `${a.task} (${a.priority}, ${a.status})`).join('; ')}`
    );
  }

  // Health scores (include weak or matching dimensions cleanly)
  const health: HealthDimensionInput[] = getUserHealthDimensions(db, params.user.id, false).filter(
    (h) => h.score !== null
  );
  if (health.length > 0) {
    lines.push(
      `User-Entered Health Scores: ${health.map((h) => `${h.label}=${h.score}/100`).join(', ')}`
    );
  }

  const metrics = db.businessMetrics
    .filter((m) => m.userId === params.user.id)
    .sort((a, b) => b.period.localeCompare(a.period))
    .slice(0, 2);
  if (metrics.length > 0) {
    lines.push(
      `Recent Performance Metrics: ${metrics
        .map(
          (m) =>
            `${m.period}: rev=${m.revenue ?? 'n/a'}, exp=${m.expenses ?? 'n/a'}, profit=${m.profit ?? 'n/a'}, customers=${m.customersCount ?? 'n/a'}`
        )
        .join(' | ')}`
    );
  }

  // Cross-thread conversational continuity (strictly isolated to params.user.id)
  const priorConvs = db.conversations
    .filter((c) => c.userId === params.user.id && c.id !== params.excludeConversationId)
    .map((c) => {
      const threadMsgs = db.messages
        .filter((m) => m.conversationId === c.id && m.userId === params.user.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const lastUser = [...threadMsgs].reverse().find((m) => m.role === 'user');
      const lastAssistant = [...threadMsgs].reverse().find((m) => m.role === 'assistant');
      const snippetHaystack = `${c.title} ${lastUser?.content || ''} ${lastAssistant?.content || ''}`;
      return {
        conv: c,
        lastUser,
        lastAssistant,
        score: scoreRelevance(snippetHaystack, queryKeywords, 1),
      };
    })
    .filter((entry) => Boolean(entry.lastUser))
    .sort((a, b) => b.score - a.score || b.conv.updatedAt.localeCompare(a.conv.updatedAt))
    .slice(0, 3);

  if (priorConvs.length > 0) {
    lines.push(
      `Earlier Discussions (Reference Naturally When Relevant — Never Expose Other Users):\n${priorConvs
        .map((entry) => {
          const userSnippet = (entry.lastUser?.content || '').replace(/\s+/g, ' ').trim().slice(0, 140);
          const replySnippet = (entry.lastAssistant?.content || '')
            .replace(/[#*_`>]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 160);
          return `- "${entry.conv.title}" [${entry.conv.category}]: User asked "${userSnippet}"${replySnippet ? ` | Summary: ${replySnippet}` : ''}`;
        })
        .join('\n')}`
    );
  }

  return lines.join('\n');
}

export function safeBuildMemoryContext(params: {
  user: StoredUser;
  queryText?: string;
  taskMode?: 'counselor' | 'marketing' | 'sales' | 'operations' | 'diagnosis' | 'strategy' | 'visuals' | 'general';
  excludeConversationId?: string;
}): { contextText: string; memoryWarning?: string } {
  try {
    return { contextText: retrieveRelevantBusinessMemory(params) };
  } catch (err) {
    console.warn('[Memory] Safe memory fallback triggered:', err instanceof Error ? err.message : err);
    return {
      contextText:
        'Saved business memory context could not be retrieved for this turn. Answer using the current user message without inventing facts.',
      memoryWarning:
        "Eminex couldn't load your saved business context right now, but you can continue your conversation.",
    };
  }
}

export function extractMemoryConsentCandidates(
  db: DatabaseState,
  userId: string,
  userMessage: string
): MemoryConsentCandidate[] {
  const msg = String(userMessage || '').trim();
  if (msg.length < 18 || containsSensitiveCredentialData(msg).sensitive) {
    return [];
  }

  const candidates: MemoryConsentCandidate[] = [];
  const existing = db.businessMemories.filter((m) => m.userId === userId);

  // 1. Location / Expansion shift (supports superseding e.g. Nigeria -> Ghana)
  const locMatch = msg.match(
    /\b(?:expand(?:ing|ed)?|mov(?:ing|ed)|relocat(?:ing|ed)|launch(?:ing|ed)?|operat(?:ing|e))\s+(?:to|into|in)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/
  );
  if (locMatch?.[1]) {
    const place = locMatch[1].trim();
    const alreadyExact = existing.some(
      (m) => m.topicKey === 'operating_market' && m.content.toLowerCase().includes(place.toLowerCase())
    );
    if (!alreadyExact) {
      candidates.push({
        id: crypto.randomUUID(),
        category: 'business',
        topicKey: 'operating_market',
        title: 'Primary Operating Market / Expansion',
        content: `Operating / expanding market: ${place}`,
        promptQuestion: `Would you like me to remember "${place}" as your active business market for future conversations?`,
      });
    }
  }

  // 2. Concrete Revenue / Sales / Customer Goal
  const goalMatch = msg.match(
    /\b(?:goal|target|aim(?:ing)?|want to reach|trying to hit|grow to)\b[^.!?\n]{4,110}/i
  );
  if (goalMatch?.[0] && candidates.length < 2) {
    const snippet = goalMatch[0].trim().slice(0, 160);
    const alreadyExact = existing.some((m) => m.content.toLowerCase() === snippet.toLowerCase());
    if (!alreadyExact) {
      candidates.push({
        id: crypto.randomUUID(),
        category: 'goals',
        topicKey: 'stated_growth_goal',
        title: 'Key Business Target',
        content: snippet,
        promptQuestion: 'Would you like me to remember this business goal for future business conversations?',
      });
    }
  }

  // 3. Explicit Business Challenge / Bottleneck
  const challengeMatch = msg.match(
    /\b(?:struggling with|biggest challenge|main problem|bottleneck is|sales dropped|losing customers|churn is)\b[^.!?\n]{4,110}/i
  );
  if (challengeMatch?.[0] && candidates.length < 2) {
    const snippet = challengeMatch[0].trim().slice(0, 160);
    const alreadyExact = existing.some((m) => m.content.toLowerCase() === snippet.toLowerCase());
    if (!alreadyExact) {
      candidates.push({
        id: crypto.randomUUID(),
        category: 'challenges',
        topicKey: 'active_bottleneck',
        title: 'Active Business Bottleneck',
        content: snippet,
        promptQuestion: 'Would you like me to remember this business challenge for future conversations?',
      });
    }
  }

  // 4. User Communication / Advisory Preference
  const prefMatch = msg.match(
    /\b(?:i prefer|always keep|please respond|keep advice|focus on practical)\b[^.!?\n]{4,90}/i
  );
  if (prefMatch?.[0] && candidates.length < 2) {
    const snippet = prefMatch[0].trim().slice(0, 140);
    candidates.push({
      id: crypto.randomUUID(),
      category: 'preferences',
      topicKey: 'advisory_preference',
      title: 'Advisory Preference',
      content: snippet,
      promptQuestion: 'Would you like me to remember this preference for future business conversations?',
    });
  }

  return candidates.slice(0, 2);
}

export function getIncompleteActionContinuation(
  db: DatabaseState,
  userId: string
): { hasIncompletePlan: boolean; title?: string; prompt?: string } {
  const incomplete = db.actionPlans
    .filter((a) => a.userId === userId && a.status !== 'Completed')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  if (incomplete.length === 0) {
    return { hasIncompletePlan: false };
  }

  const latest = incomplete[0];
  const linkedStrategy = latest.strategyId
    ? db.strategies.find((s) => s.id === latest.strategyId && s.userId === userId)
    : undefined;
  const label = linkedStrategy?.title || latest.domain || latest.task.slice(0, 48);

  return {
    hasIncompletePlan: true,
    title: label,
    prompt: `Last time we created a ${label} action plan. Would you like to continue with it?`,
  };
}

export function generateEngagementSnapshot(
  db: DatabaseState,
  user: StoredUser
): EngagementSnapshot {
  const userId = user.id;
  const profile = getOrCreateBusinessProfile(db, userId, false);
  const actions = db.actionPlans.filter((a) => a.userId === userId);
  const openActionsList = actions.filter((a) => a.status !== 'Completed');
  const completedActionsList = actions.filter((a) => a.status === 'Completed');

  const goals = db.goals.filter((g) => g.userId === userId);
  const completedGoalsList = goals.filter((g) => g.targetValue > 0 && g.currentValue >= g.targetValue);
  const activeGoalsList = goals.filter((g) => !(g.targetValue > 0 && g.currentValue >= g.targetValue));

  const avgGoalProgressPct =
    goals.length > 0
      ? Math.round(
          goals.reduce((sum, g) => {
            if (g.targetValue <= 0) return sum;
            return sum + Math.min(100, Math.max(0, (g.currentValue / g.targetValue) * 100));
          }, 0) / goals.length
        )
      : null;

  const strategies = db.strategies.filter((s) => s.userId === userId);
  const diagnoses = db.diagnoses
    .filter((d) => d.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const conversations = db.conversations
    .filter((c) => c.userId === userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const metrics = db.businessMetrics
    .filter((m) => m.userId === userId)
    .sort((a, b) => b.period.localeCompare(a.period));

  const healthDims = getUserHealthDimensions(db, userId, false).filter((d) => d.score !== null);
  const healthHistory = db.healthHistory
    .filter((h) => h.userId === userId)
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  const healthScoreDelta =
    healthHistory.length >= 2 ? healthHistory[0].overallScore - healthHistory[1].overallScore : null;

  // 1. Daily Business Insights (strictly grounded in real user data)
  const dailyInsights: EngagementInsight[] = [];

  if (healthScoreDelta !== null) {
    dailyInsights.push({
      id: 'insight-health-delta',
      category: 'health',
      title:
        healthScoreDelta > 0
          ? `Business Health improved by +${healthScoreDelta} points`
          : healthScoreDelta < 0
            ? `Business Health dipped by ${healthScoreDelta} points`
            : 'Business Health score held steady',
      detail:
        healthScoreDelta > 0
          ? `Latest snapshot moved from ${healthHistory[1].overallScore} to ${healthHistory[0].overallScore}/100.`
          : healthScoreDelta < 0
            ? `Moved from ${healthHistory[1].overallScore} to ${healthHistory[0].overallScore}/100. Review weakest areas to stabilize momentum.`
            : `Remained at ${healthHistory[0].overallScore}/100 compared with your previous check-in.`,
      targetSection: 'health',
      actionLabel: 'Review Health',
    });
  }

  const weakestDim = [...healthDims].sort((a, b) => (a.score ?? 100) - (b.score ?? 100))[0];
  if (weakestDim && (weakestDim.score ?? 100) < 70 && dailyInsights.length < 3) {
    dailyInsights.push({
      id: `insight-weak-dim-${weakestDim.key}`,
      category: 'health',
      title: `Focus opportunity: ${weakestDim.label} (${weakestDim.score}/100)`,
      detail: `This is currently your lowest-rated area. Addressing one bottleneck here can unlock disproportionate progress.`,
      targetSection: 'diagnosis',
      actionLabel: 'Diagnose Area',
    });
  }

  if (metrics.length >= 2 && metrics[0].revenue !== null && metrics[1].revenue !== null && metrics[1].revenue > 0 && dailyInsights.length < 3) {
    const revDeltaPct = Math.round(((metrics[0].revenue - metrics[1].revenue) / metrics[1].revenue) * 100);
    dailyInsights.push({
      id: 'insight-revenue-trend',
      category: 'metrics',
      title: `Revenue ${revDeltaPct >= 0 ? 'up' : 'down'} ${Math.abs(revDeltaPct)}% vs previous period`,
      detail: `Comparing ${metrics[0].period} against ${metrics[1].period} based on your recorded metrics.`,
      targetSection: 'analytics',
      actionLabel: 'Open Analytics',
    });
  }

  if (openActionsList.length > 0 && dailyInsights.length < 3) {
    const highPriorityCount = openActionsList.filter((a) => a.priority === 'High').length;
    dailyInsights.push({
      id: 'insight-open-actions',
      category: 'action',
      title:
        highPriorityCount > 0
          ? `${highPriorityCount} high-priority action${highPriorityCount === 1 ? '' : 's'} ready to advance`
          : `${openActionsList.length} open action item${openActionsList.length === 1 ? '' : 's'} in motion`,
      detail: `Next up: "${openActionsList[0].task}"`,
      targetSection: 'actions',
      actionLabel: 'Open Actions',
    });
  }

  if (conversations.length > 0 && dailyInsights.length < 3) {
    const latestConv = conversations[0];
    dailyInsights.push({
      id: 'insight-continuity',
      category: 'continuity',
      title: `Pick up where you left off`,
      detail: `Recent thread: "${latestConv.title}"`,
      targetSection: 'counselor',
      actionLabel: 'Continue Chat',
    });
  }

  if (dailyInsights.length === 0) {
    dailyInsights.push({
      id: 'insight-starter',
      category: 'goal',
      title: profile.companyName ? `Build your baseline for ${profile.companyName}` : 'Set up your business baseline',
      detail: 'Log your first goal, run a business diagnosis, or update 3 health dimensions to unlock tailored daily insights.',
      targetSection: 'health',
      actionLabel: 'Set Health Baseline',
    });
  }

  // 2. Meaningful Achievement Recognition (ONLY earned milestones from real data)
  const achievements: EngagementAchievement[] = [];
  if (completedActionsList.length >= 1) {
    achievements.push({
      id: 'ach-actions-completed',
      title: completedActionsList.length >= 5 ? 'Execution Momentum' : 'First Action Completed',
      description: `You have completed ${completedActionsList.length} action plan item${completedActionsList.length === 1 ? '' : 's'}.`,
      metricLabel: `${completedActionsList.length} done`,
    });
  }
  if (completedGoalsList.length >= 1) {
    achievements.push({
      id: 'ach-goals-achieved',
      title: completedGoalsList.length >= 3 ? 'Goal Achiever' : 'Target Reached',
      description: `${completedGoalsList.length} business goal${completedGoalsList.length === 1 ? '' : 's'} reached 100% completion.`,
      metricLabel: `${completedGoalsList.length} reached`,
    });
  }
  if (healthScoreDelta !== null && healthScoreDelta > 0) {
    achievements.push({
      id: 'ach-health-up',
      title: 'Measurable Health Gain',
      description: `Your recorded Business Health Score improved since your last snapshot.`,
      metricLabel: `+${healthScoreDelta} pts`,
    });
  }
  if (strategies.length >= 1) {
    achievements.push({
      id: 'ach-strategy-built',
      title: 'Strategic Blueprint Ready',
      description: `You have ${strategies.length} saved business strateg${strategies.length === 1 ? 'y' : 'ies'} guiding execution.`,
      metricLabel: `${strategies.length} saved`,
    });
  }
  if (diagnoses.length >= 1 && achievements.length < 4) {
    achievements.push({
      id: 'ach-diagnosis-done',
      title: 'Root-Cause Clarity',
      description: `Completed ${diagnoses.length} structured business diagnos${diagnoses.length === 1 ? 'is' : 'es'}.`,
      metricLabel: `${diagnoses.length} saved`,
    });
  }

  // 3. Relevant Reminders Strictly Respecting User Consent Preferences
  const prefs = user.preferences?.notifications || {
    goalReminders: true,
    actionDeadlines: true,
    reviewReminders: true,
    subscriptionEvents: true,
  };
  const consentedReminders: EngagementReminder[] = [];

  if (prefs.actionDeadlines) {
    const dueActions = openActionsList
      .filter((a) => Boolean(a.deadline && a.deadline.trim()))
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .slice(0, 2);
    for (const a of dueActions) {
      consentedReminders.push({
        id: `rem-action-${a.id}`,
        type: 'action_deadline',
        title: a.task,
        detail: `${a.priority} priority · Status: ${a.status}`,
        dueDate: a.deadline,
        targetSection: 'actions',
      });
    }
  }

  if (prefs.goalReminders) {
    const trackedGoals = activeGoalsList
      .filter((g) => Boolean(g.deadline && g.deadline.trim()))
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .slice(0, 2);
    for (const g of trackedGoals) {
      const pct = g.targetValue > 0 ? Math.round((g.currentValue / g.targetValue) * 100) : 0;
      consentedReminders.push({
        id: `rem-goal-${g.id}`,
        type: 'goal_check_in',
        title: `Goal check-in: ${g.title}`,
        detail: `Current progress: ${g.currentValue}/${g.targetValue} ${g.unit} (${pct}%)`,
        dueDate: g.deadline,
        targetSection: 'goals',
      });
    }
  }

  if (prefs.reviewReminders) {
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    const lastHealthAt = healthHistory[0]?.recordedAt ? Date.parse(healthHistory[0].recordedAt) : null;
    if (lastHealthAt && Date.now() - lastHealthAt > fourteenDaysMs) {
      consentedReminders.push({
        id: 'rem-health-review',
        type: 'periodic_review',
        title: 'Periodic Business Health review',
        detail: 'It has been over two weeks since your last Health Score snapshot.',
        targetSection: 'health',
      });
    }
  }

  // 4. Contextual Suggested Prompts / Follow-ups
  const suggestedFollowUps: string[] = [];
  if (weakestDim && (weakestDim.score ?? 100) < 70) {
    suggestedFollowUps.push(`How can I improve my ${weakestDim.label.toLowerCase()} over the next 30 days?`);
  }
  if (openActionsList.length > 0) {
    suggestedFollowUps.push(`Help me execute "${openActionsList[0].task.slice(0, 60)}" step by step`);
  }
  if (diagnoses.length > 0) {
    suggestedFollowUps.push(`Turn my latest diagnosis into a focused weekly action plan`);
  }
  if (activeGoalsList.length > 0) {
    suggestedFollowUps.push(`What is the fastest realistic path toward "${activeGoalsList[0].title.slice(0, 50)}"?`);
  }
  if (profile.challengesSummary) {
    suggestedFollowUps.push(`Give me practical options to solve: ${profile.challengesSummary.slice(0, 55)}`);
  }

  const fallbacks = [
    'What should I prioritize this week to grow revenue?',
    'Help me diagnose why customer conversions slowed down.',
    'Create a practical 30-day marketing and outreach plan.',
  ];
  for (const fb of fallbacks) {
    if (suggestedFollowUps.length >= 3) break;
    if (!suggestedFollowUps.includes(fb)) suggestedFollowUps.push(fb);
  }

  return {
    dailyInsights: dailyInsights.slice(0, 3),
    achievements: achievements.slice(0, 4),
    consentedReminders: consentedReminders.slice(0, 4),
    suggestedFollowUps: Array.from(new Set(suggestedFollowUps)).slice(0, 3),
    progressSummary: {
      completedActions: completedActionsList.length,
      openActions: openActionsList.length,
      completedGoals: completedGoalsList.length,
      activeGoals: activeGoalsList.length,
      avgGoalProgressPct,
      healthScoreDelta,
    },
  };
}

