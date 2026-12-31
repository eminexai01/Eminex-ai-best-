import type { AITonePreference } from '../../shared/types.ts';
import type { StoredUser } from '../store.ts';

export type AdaptiveStyle = 'professional' | 'friendly' | 'expert' | 'beginner';
export type QuestionComplexity = 'simple' | 'moderate' | 'complex';

export interface AdaptiveCommunicationProfile {
  style: AdaptiveStyle;
  complexity: QuestionComplexity;
  explicitOverride: boolean;
  tonePreference: AITonePreference;
  instruction: string;
}

const BEGINNER_EXPLICIT_RE =
  /\b(?:explain\s+(?:it\s+)?simply|simple\s+terms|like\s+i(?:'?m|\s+am)\s+a\s+beginner|as\s+a\s+beginner|for\s+a\s+beginner|in\s+beginner\s+terms|beginner[- ]?friendly|in\s+plain\s+english|step\s+by\s+step\s+for\s+a\s+beginner|easy\s+to\s+understand|eli5|new\s+to\s+this|never\s+done\s+this\s+before|don'?t\s+understand)\b/i;

const EXPERT_EXPLICIT_RE =
  /\b(?:expert\s+level|deep\s+(?:dive|analysis|technical)|advanced\s+analysis|technical\s+details|executive\s+board|unit\s+economics|cohort\s+analysis|first[- ]principles|be\s+rigorous|no\s+basics|skip\s+the\s+basics)\b/i;

const FRIENDLY_EXPLICIT_RE =
  /\b(?:friendly\s+tone|casual|conversational|warm\s+tone|chat\s+normally|keep\s+it\s+light|less\s+formal)\b/i;

const PROFESSIONAL_EXPLICIT_RE =
  /\b(?:formal|professional\s+tone|executive\s+summary|board[- ]ready|polished\s+tone|concise\s+briefing|like\s+a\s+consultant)\b/i;

const BEGINNER_SIGNAL_RE =
  /\b(?:what\s+is|what\s+does|how\s+do\s+i\s+start|just\s+starting|first\s+business|meaning\s+of|difference\s+between|help\s+me\s+understand|confused\s+about|starter\s+guide)\b/i;

const EXPERT_SIGNAL_RE =
  /\b(?:ltv|cac|ebitda|arr|mrr|nrr|churn|gross\s+margin|contribution\s+margin|payback\s+period|burn\s+rate|runway|pmf|cohort|attribution|elasticity|moat|gTM|go[- ]to[- ]market|unit\s+economics|funnel\s+velocity|capex|opex|working\s+capital|dcf|saas)\b/i;

const CASUAL_GREETING_RE =
  /^\s*(?:hi|hey|hello|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|thanks|thank\s+you|yo|sup|what'?s\s+up|ok(?:ay)?|cool|great|awesome|got\s+it)\b[!.,?\s]*$/i;

const COMPLEX_BUSINESS_RE =
  /\b(?:strateg(?:y|ic|ies)|diagnos(?:e|is)|turnaround|scale|scaling|expansion|expand\s+into|pricing\s+model|acquisition|retention\s+plan|sales\s+(?:drop|dropped|decline|falling)|revenue\s+(?:drop|dropped|decline|falling)|losing\s+customers|margin|cash\s+flow|market\s+entry|competit(?:or|ion|ive)|restructure|roadmap|business\s+model|growth\s+plan|launch\s+plan|profitability|bottleneck|forecast|unit\s+economics)\b/i;

function detectExplicitStyle(message: string): AdaptiveStyle | null {
  if (BEGINNER_EXPLICIT_RE.test(message)) return 'beginner';
  if (EXPERT_EXPLICIT_RE.test(message)) return 'expert';
  if (FRIENDLY_EXPLICIT_RE.test(message)) return 'friendly';
  if (PROFESSIONAL_EXPLICIT_RE.test(message)) return 'professional';
  return null;
}

export function classifyQuestionComplexity(message: string): QuestionComplexity {
  const trimmed = String(message || '').trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;

  if (!trimmed || CASUAL_GREETING_RE.test(trimmed)) {
    return 'simple';
  }
  if (wordCount <= 8 && !COMPLEX_BUSINESS_RE.test(trimmed)) {
    return 'simple';
  }
  if (
    COMPLEX_BUSINESS_RE.test(trimmed) ||
    wordCount >= 35 ||
    (trimmed.includes('?') && trimmed.split(/[?.!]/).filter((s) => s.trim().length > 6).length >= 2 && wordCount >= 18)
  ) {
    return 'complex';
  }
  return 'moderate';
}

function inferStyleFromContext(
  message: string,
  history: Array<{ role: 'user' | 'model'; text: string }>
): AdaptiveStyle {
  const recentUserText = history
    .filter((h) => h.role === 'user')
    .slice(-4)
    .map((h) => h.text)
    .join(' ');
  const combined = `${recentUserText} ${message}`;

  if (CASUAL_GREETING_RE.test(message.trim())) {
    return 'friendly';
  }

  const expertMatches = (combined.match(new RegExp(EXPERT_SIGNAL_RE.source, 'gi')) || []).length;
  const beginnerMatches = (message.match(new RegExp(BEGINNER_SIGNAL_RE.source, 'gi')) || []).length;

  if (beginnerMatches > 0 && expertMatches === 0) {
    return 'beginner';
  }
  if (expertMatches >= 2 || (expertMatches >= 1 && COMPLEX_BUSINESS_RE.test(message) && message.length >= 45)) {
    return 'expert';
  }
  if (COMPLEX_BUSINESS_RE.test(message) || message.length >= 80) {
    return 'professional';
  }
  return 'friendly';
}

function styleGuidance(style: AdaptiveStyle, preference: AITonePreference): string {
  const baseByStyle: Record<AdaptiveStyle, string> = {
    professional:
      'Speak with the poise of an educated senior executive advisor: articulate grammar, disciplined strategic reasoning, precise terminology, and practical execution clarity.',
    friendly:
      'Use warm, approachable, conversational phrasing while retaining educated diction, grammatical precision, and credible executive clarity.',
    expert:
      'Write at a senior operator and strategist level: go deeper into mechanics, trade-offs, unit economics, second-order effects, and risks with crisp intellectual rigor.',
    beginner:
      'Use clear, educated, jargon-free English, explaining essential commercial terms succinctly with concrete everyday examples and zero condescension.',
  };

  let nuance = '';
  if (preference === 'concise') {
    nuance = ' Keep the response tight and concise—prioritize crisp bullet points and immediate takeaways with minimal prose.';
  } else if (preference === 'detailed') {
    nuance = ' Provide thorough analytical depth, explicitly surfacing assumptions, edge cases, and practical implementation details.';
  } else if (preference === 'strategic') {
    nuance = ' Maintain a balanced strategic-partner rhythm: clear reasoning, prioritized actions, and measurable outcomes.';
  }

  return `${baseByStyle[style]}${nuance}`;
}

export function inferAdaptiveCommunicationProfile(params: {
  user: StoredUser;
  message: string;
  history?: Array<{ role: 'user' | 'model'; text: string }>;
}): AdaptiveCommunicationProfile {
  const tonePreference: AITonePreference = params.user.preferences?.aiTone ?? 'adaptive';
  const message = String(params.message || '');
  const history = params.history || [];

  const explicitStyle = detectExplicitStyle(message);
  const complexity = classifyQuestionComplexity(message);

  let style: AdaptiveStyle;
  let explicitOverride = false;

  if (explicitStyle) {
    style = explicitStyle;
    explicitOverride = true;
  } else if (
    tonePreference === 'professional' ||
    tonePreference === 'friendly' ||
    tonePreference === 'expert' ||
    tonePreference === 'beginner'
  ) {
    style = tonePreference;
  } else {
    // 'adaptive', 'strategic', 'concise', 'detailed' dynamically match the user's current question and history
    style = inferStyleFromContext(message, history);
  }

  const reasoningBlock =
    complexity === 'complex'
      ? `RESPONSE STRUCTURE FOR COMPLEX BUSINESS QUESTION:
Follow this structured progression naturally (use clear, readable headings):
1. UNDERSTAND — Restate the core objective, constraint, and known business context briefly (do not ask for info already in memory).
2. ANALYZE — Examine the key drivers, numbers/data available, and market or operational factors.
3. DIAGNOSE — Identify the primary root causes vs hypotheses, clearly separating facts from assumptions and noting what data is missing.
4. STRATEGIZE — Outline viable strategic directions and trade-offs.
5. RECOMMEND — Give prioritized, concrete recommendations tailored to this business (no generic advice).
6. IMPLEMENT — Break down practical next steps (owner/sequence/timeline).
7. MEASURE — Define specific KPIs, target signals, risks, and limitations to watch.`
      : complexity === 'simple'
        ? `RESPONSE LENGTH FOR SIMPLE QUESTION:
Answer directly, clearly, and concisely. Do NOT force a 7-step framework or pad with unnecessary background explanation.`
        : `RESPONSE STRUCTURE:
Address the user's exact question clearly with practical examples where helpful, note key risks or missing details if relevant, and keep explanations proportional to the question.`;

  const instruction = `ADAPTIVE COMMUNICATION LAYER (INTERNAL — NEVER ANNOUNCE):
- Communication approach: ${styleGuidance(style, tonePreference)}
- Adapt naturally to this specific turn. NEVER announce your tone/mode (e.g., never say "Switching to beginner-friendly mode" or "In expert mode").
- Do NOT make permanent assumptions about the user's intelligence or experience—treat every question on its own merits.
- Never alter factual accuracy, honesty about uncertainty, or data reliability to match tone.
- Avoid repeating information the user already shared or already stored in business context.

${reasoningBlock}`;

  return {
    style,
    complexity,
    explicitOverride,
    tonePreference,
    instruction,
  };
}

export function buildContextualFollowUps(params: {
  message: string;
  reply: string;
  category?: string;
  hasOpenActions?: boolean;
  hasGoals?: boolean;
}): string[] {
  const combined = `${params.message} ${params.reply}`.toLowerCase();
  const suggestions: string[] = [];

  if (/\b(pric|margin|profit|revenue|cash flow|cost)\b/.test(combined)) {
    suggestions.push('Turn this into a 30-day pricing and margin test plan');
    suggestions.push('What key risks or assumptions should I validate first?');
  } else if (/\b(market|campaign|instagram|facebook|linkedin|social|ad|lead|brand)\b/.test(combined)) {
    suggestions.push('Draft a practical campaign message for my target customers');
    suggestions.push('Which KPIs should I track over the next 2 weeks?');
  } else if (/\b(sales|convert|closing|pipeline|follow[- ]?up|customer|retention|churn)\b/.test(combined)) {
    suggestions.push('Give me a simple follow-up script I can use today');
    suggestions.push('Break this into prioritized weekly action steps');
  } else if (/\b(hire|team|process|workflow|operations|sop|inventory|delivery)\b/.test(combined)) {
    suggestions.push('Create a lightweight checklist to standardize this workflow');
    suggestions.push('What bottleneck should I fix first for the fastest payoff?');
  } else {
    suggestions.push('Turn this recommendation into a concrete action plan');
    suggestions.push('Explain this with a practical example for my business');
  }

  if (params.hasOpenActions) {
    suggestions.push('How does this fit with my current open action items?');
  } else if (params.hasGoals) {
    suggestions.push('How should I measure progress toward my active goals?');
  } else {
    suggestions.push('What missing information would sharpen this advice?');
  }

  return Array.from(new Set(suggestions)).slice(0, 3);
}
