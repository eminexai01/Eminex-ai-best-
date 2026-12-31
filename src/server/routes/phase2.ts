import crypto from 'node:crypto';
import { Router } from 'express';
import * as XLSX from 'xlsx';
import { canAccessFeature, getTierRateLimitPerMinute } from '../../shared/entitlements.ts';
import type {
  BusinessMetricEntry,
  CompetitorRecord,
  GeneratedVisual,
  MetricGranularity,
  SocialPlatform,
  VisualArtStyle,
  VisualAspectRatio,
  VisualCategory,
  VisualPlatformPreset,
  VisualRenderMode,
} from '../../shared/types.ts';
import { AIProviderError } from '../ai/provider.ts';
import {
  analyzeSocialProfile,
  analyzeUploadedImage,
  compareBusinessDocuments,
  explainBusinessAnalytics,
  generateSocialCalendar,
  generateSocialContent,
  generateVisualFlyerSpec,
  getTodayAiUsageCount,
  runCompetitorComparison,
  runDeGlobalKnowledgeAssistant,
  runMarketIntelligence,
} from '../ai/service.ts';
import { DEGLOBAL_OFFICIAL_CONTACTS } from '../deglobalSeed.ts';
import {
  FileValidationError,
  stripDataUrlPrefix,
  validateImageUpload,
} from '../files/extractor.ts';
import {
  createRateLimiter,
  requireAuth,
  sanitizeText,
  type AuthenticatedRequest,
} from '../security.ts';
import {
  getOrCreateBrandKit,
  loadDb,
  saveDb,
  toSafeSocialConnection,
  trackAnalyticsEvent,
  type StoredSocialConnection,
} from '../store.ts';

export const publicDeGlobalRouter = Router();
export const phase2Router = Router();
phase2Router.use(requireAuth);

const aiRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: (req) => getTierRateLimitPerMinute(req.user?.subscriptionTier),
  keyPrefix: 'phase2-ai',
});

const publicWidgetLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'deglobal-public',
});

function handleRouteError(res: any, err: unknown, fallback = 'Something went wrong. Please try again.') {
  if (err instanceof AIProviderError || err instanceof FileValidationError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error('Phase 2 route error:', err);
  res.status(500).json({ error: fallback });
}

function getAppBaseUrl(req: AuthenticatedRequest): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function getOAuthStateSecret(): Buffer {
  const raw = process.env.SESSION_SECRET?.trim() || loadDb().adminConfig.sessionSecretKey || 'eminex-oauth-state';
  return crypto.createHash('sha256').update(`oauth:${raw}`).digest();
}

function signOAuthState(payload: {
  userId: string;
  platform: SocialPlatform;
  codeVerifier?: string;
  exp: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getOAuthStateSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyOAuthState(
  token: string
): { userId: string; platform: SocialPlatform; codeVerifier?: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', getOAuthStateSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!decoded.userId || !decoded.platform || !decoded.exp || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

interface SocialPlatformConfig {
  configured: boolean;
  mode: 'direct_profile_and_share';
  requiredEnvVars: string[];
  dashboardUrl: string;
}

function getSocialOAuthConfig(platform: SocialPlatform): SocialPlatformConfig {
  const dashboardUrl =
    platform === 'facebook' || platform === 'instagram'
      ? 'https://www.facebook.com/'
      : platform === 'linkedin'
      ? 'https://www.linkedin.com/'
      : 'https://x.com/';
  return {
    configured: false,
    mode: 'direct_profile_and_share',
    requiredEnvVars: [],
    dashboardUrl,
  };
}

// =========================================================================
// 1. PUBLIC DE GLOBAL PORTAL & WEBSITE WIDGET (STRICTLY PUBLIC KB ONLY)
// =========================================================================
publicDeGlobalRouter.get('/deglobal/public-info', (_req, res) => {
  const db = loadDb();
  const publicItems = db.knowledgeBase
    .filter((k) => k.visibility === 'public')
    .map((k) => ({
      id: k.id,
      division: k.division,
      category: k.category,
      title: k.title,
      content: k.content,
      tags: k.tags,
      updatedAt: k.updatedAt,
    }));

  res.json({
    organization: 'DE Global Group',
    motto: DEGLOBAL_OFFICIAL_CONTACTS.motto,
    contacts: {
      phone1: DEGLOBAL_OFFICIAL_CONTACTS.phone1,
      phone2: DEGLOBAL_OFFICIAL_CONTACTS.phone2,
    },
    divisions: Array.from(new Set(publicItems.map((i) => i.division))),
    items: publicItems,
  });
});

publicDeGlobalRouter.post('/deglobal/public-assistant', publicWidgetLimiter, async (req, res) => {
  try {
    const question = sanitizeText(req.body?.question, 1500);
    if (!question) {
      res.status(400).json({ error: 'Please enter a question for the DE Global Assistant.' });
      return;
    }
    const result = await runDeGlobalKnowledgeAssistant({
      mode: 'public',
      question,
      divisionFilter: sanitizeText(req.body?.division, 120) || undefined,
    });
    res.json({
      answer: result.answer,
      referencedTitles: result.referencedTitles,
      officialContacts: DEGLOBAL_OFFICIAL_CONTACTS,
      aiPowered: result.aiPowered,
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to answer right now. Call 09166819337 or 07073621582.');
  }
});

publicDeGlobalRouter.get('/deglobal/widget.js', (req, res) => {
  const baseUrl = getAppBaseUrl(req as AuthenticatedRequest);
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(`(function(){
  if(window.__deGlobalWidgetMounted) return;
  window.__deGlobalWidgetMounted = true;
  var BASE = ${JSON.stringify(baseUrl)};
  var btn = document.createElement('button');
  btn.textContent = 'DE Global AI';
  btn.setAttribute('aria-label', 'Open DE Global Assistant');
  btn.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:99999;background:#0F172A;color:#F8FAFC;border:1px solid #3B82F6;border-radius:9999px;padding:10px 18px;font:600 13px system-ui,sans-serif;cursor:pointer;box-shadow:0 10px 25px rgba(0,0,0,0.35)';
  var panel = document.createElement('div');
  panel.style.cssText = 'display:none;position:fixed;right:20px;bottom:72px;width:340px;max-width:calc(100vw - 32px);background:#0B1220;color:#E2E8F0;border:1px solid #1E293B;border-radius:12px;z-index:99999;font:13px system-ui,sans-serif;overflow:hidden;box-shadow:0 20px 45px rgba(0,0,0,0.5)';
  panel.innerHTML = '<div style="padding:12px 14px;border-bottom:1px solid #1E293B;display:flex;justify-content:space-between;align-items:center"><div><strong style="color:#fff">DE Global Assistant</strong><div style="font-size:11px;color:#94A3B8">Global standard for Excellence.</div></div><button id="dgw-close" style="background:none;border:none;color:#94A3B8;font-size:18px;cursor:pointer">&times;</button></div><div id="dgw-log" style="padding:12px;max-height:260px;overflow-y:auto;font-size:12px;line-height:1.5"><div style="color:#94A3B8">Ask about Homes & Property, Healthcare, Forex Academy, or Painting & Interiors. Calls: 09166819337 / 07073621582</div></div><form id="dgw-form" style="padding:10px;border-top:1px solid #1E293B;display:flex;gap:6px"><input id="dgw-in" placeholder="Ask a question..." style="flex:1;background:#070B14;color:#fff;border:1px solid #334155;border-radius:8px;padding:8px 10px;font-size:12px"/><button type="submit" style="background:#2563EB;color:#fff;border:none;border-radius:8px;padding:8px 12px;font-size:12px;cursor:pointer">Send</button></form>';
  document.body.appendChild(btn);
  document.body.appendChild(panel);
  btn.onclick = function(){ panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; };
  panel.querySelector('#dgw-close').onclick = function(){ panel.style.display = 'none'; };
  var log = panel.querySelector('#dgw-log');
  var form = panel.querySelector('#dgw-form');
  var input = panel.querySelector('#dgw-in');
  form.onsubmit = function(e){
    e.preventDefault();
    var q = (input.value || '').trim();
    if(!q) return;
    input.value = '';
    var uDiv = document.createElement('div');
    uDiv.style.cssText = 'margin:8px 0;padding:8px 10px;background:#1E293B;border-radius:8px;color:#fff';
    uDiv.textContent = q;
    log.appendChild(uDiv);
    fetch(BASE + '/api/deglobal/public-assistant', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ question: q }) })
      .then(function(r){ return r.json(); })
      .then(function(d){
        var aDiv = document.createElement('div');
        aDiv.style.cssText = 'margin:8px 0;padding:8px 10px;background:#0F172A;border:1px solid #1E293B;border-radius:8px;white-space:pre-wrap';
        aDiv.textContent = d.answer || d.error || 'Call 09166819337 or 07073621582.';
        log.appendChild(aDiv);
        log.scrollTop = log.scrollHeight;
      })
      .catch(function(){
        var eDiv = document.createElement('div');
        eDiv.style.cssText = 'margin:8px 0;color:#FCA5A5';
        eDiv.textContent = 'Connection error. Please call 09166819337 or 07073621582.';
        log.appendChild(eDiv);
      });
  };
})();`);
});

// =========================================================================
// 2. SOCIAL OAUTH CALLBACK (PUBLIC REDIRECT TARGET WITH POSTMESSAGE)
// =========================================================================
function renderOAuthPopupResult(res: any, payload: { ok: boolean; platform: string; error?: string }) {
  const safeJson = JSON.stringify({ type: 'EMINEX_SOCIAL_OAUTH', ...payload });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Eminex Social Authorization</title></head>
  <body style="font-family:system-ui,sans-serif;background:#070B14;color:#F8FAFC;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;padding:24px;text-align:center">
    <div>
      <p style="font-size:15px;font-weight:600">${payload.ok ? 'Account connected safely.' : 'Authorization could not complete.'}</p>
      <p style="font-size:13px;color:#94A3B8">${payload.ok ? 'Returning to Eminex AI...' : String(payload.error || 'Please close this window and try again.')}</p>
    </div>
    <script>
      if (window.opener) {
        window.opener.postMessage(${safeJson}, '*');
        setTimeout(function(){ window.close(); }, 350);
      }
    </script>
  </body>
</html>`);
}

publicDeGlobalRouter.get(
  ['/social/oauth/:platform/callback', '/social/oauth/:platform/callback/'],
  async (req, res) => {
    const platform = String(req.params.platform || '').toLowerCase() as SocialPlatform;
    renderOAuthPopupResult(res, {
      ok: false,
      platform,
      error:
        'Social channels now connect directly by handle/URL and publish via one-click share launch without developer OAuth keys.',
    });
  }
);

// =========================================================================
// 3. MULTIMODAL DOCUMENT COMPARE & IMAGE VISION INTELLIGENCE
// =========================================================================
phase2Router.post('/documents/compare', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'documentIntelligence')) {
      res.status(403).json({ error: 'Document comparison requires Business, Professional, or Enterprise plan.' });
      return;
    }
    const ids: string[] = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.map((x: unknown) => String(x)).filter(Boolean).slice(0, 4)
      : [];
    if (ids.length < 2) {
      res.status(400).json({ error: 'Select at least 2 uploaded documents to compare.' });
      return;
    }
    const db = loadDb();
    const selected = ids
      .map((id) => db.documents.find((d) => d.id === id && d.userId === req.user!.id))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    if (selected.length < 2) {
      res.status(404).json({ error: 'At least 2 matching documents owned by your account are required.' });
      return;
    }

    const focus = sanitizeText(req.body?.focus, 1000);
    const result = await compareBusinessDocuments({
      user: req.user!,
      documents: selected,
      focus,
    });

    res.json({
      comparison: result.text,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

phase2Router.get('/images', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const images = db.imageAnalyses
    .filter((i) => i.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ images });
});

phase2Router.post('/images/analyze', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'imageIntelligence')) {
      res.status(403).json({ error: 'Image Intelligence is not enabled on your current plan.' });
      return;
    }
    const title = sanitizeText(req.body?.title, 180) || 'Uploaded Business Image';
    const fileName = sanitizeText(req.body?.fileName, 180) || 'image.png';
    const mimeType = sanitizeText(req.body?.mimeType, 80);
    const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
    const analysisGoal = sanitizeText(req.body?.analysisGoal, 1000);

    if (!base64Data) {
      res.status(400).json({ error: 'Please select a PNG, JPEG, or WEBP image to analyze.' });
      return;
    }

    const validated = validateImageUpload({ fileName, mimeType, base64Data });
    const structured = await analyzeUploadedImage({
      user: req.user!,
      title,
      mimeType: validated.mimeType,
      imageBase64: validated.base64,
      analysisGoal,
    });

    const record = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      title,
      fileName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      imageDataUrl: validated.dataUrl,
      analysisGoal,
      ...structured,
      createdAt: new Date().toISOString(),
    };

    const db = loadDb();
    db.imageAnalyses.unshift(record);
    if (db.imageAnalyses.length > 500) db.imageAnalyses.length = 500;
    trackAnalyticsEvent(db, 'image_analyzed', req.user!.id, { mimeType: validated.mimeType }, false);
    saveDb(db);

    res.status(201).json({
      image: record,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

phase2Router.delete('/images/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.imageAnalyses.findIndex((i) => i.id === req.params.id && i.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Image analysis not found.' });
    return;
  }
  db.imageAnalyses.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// =========================================================================
// 4. BUSINESS ANALYTICS & LIVE STATISTICS (NO FAKE DATA)
// =========================================================================
function parseNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[$,€£₦%\s,]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeMetricPeriod(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw > 20000 && raw < 100000) {
      const utcMs = Math.round((raw - 25569) * 86_400_000);
      const d = new Date(utcMs);
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
    return '';
  }
  const s = sanitizeText(raw, 40);
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return '';
}

function buildMetricEntry(
  userId: string,
  raw: Record<string, unknown>,
  source: 'manual' | 'csv_import'
): BusinessMetricEntry | null {
  const period = normalizeMetricPeriod(raw.period || raw.date || raw.month || raw.week);
  if (!period) return null;
  const granularityRaw = String(raw.granularity || 'monthly').toLowerCase();
  const granularity: MetricGranularity = ['daily', 'weekly', 'monthly', 'yearly'].includes(granularityRaw)
    ? (granularityRaw as MetricGranularity)
    : 'monthly';

  const revenue = parseNullableNumber(raw.revenue);
  const expenses = parseNullableNumber(raw.expenses);
  let profit = parseNullableNumber(raw.profit);
  if (profit === null && revenue !== null && expenses !== null) {
    profit = Math.round((revenue - expenses) * 100) / 100;
  }
  const salesCount = parseNullableNumber(raw.salesCount ?? raw.sales);
  const leadsCount = parseNullableNumber(raw.leadsCount ?? raw.leads);
  const customersCount = parseNullableNumber(raw.customersCount ?? raw.customers);
  let conversionRatePct = parseNullableNumber(raw.conversionRatePct ?? raw.conversion ?? raw.conversionRate);
  if (conversionRatePct === null && leadsCount && leadsCount > 0 && customersCount !== null) {
    conversionRatePct = Math.round((customersCount / leadsCount) * 1000) / 10;
  }
  const marketingSpend = parseNullableNumber(raw.marketingSpend ?? raw.marketing_spend ?? raw.adSpend);
  const socialEngagement = parseNullableNumber(raw.socialEngagement ?? raw.social_engagement);

  const hasAnyNumeric = [
    revenue,
    expenses,
    profit,
    salesCount,
    leadsCount,
    customersCount,
    conversionRatePct,
    marketingSpend,
    socialEngagement,
  ].some((v) => v !== null);
  if (!hasAnyNumeric) return null;

  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    userId,
    period,
    granularity,
    revenue,
    expenses,
    profit,
    salesCount,
    leadsCount,
    customersCount,
    conversionRatePct,
    marketingSpend,
    socialEngagement,
    notes: sanitizeText(raw.notes, 500),
    source,
    createdAt: now,
    updatedAt: now,
  };
}

phase2Router.get('/analytics/metrics', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const granularity = String(req.query.granularity || 'all').toLowerCase();
  const allUserMetrics = db.businessMetrics
    .filter((m) => m.userId === req.user!.id)
    .sort((a, b) => a.period.localeCompare(b.period));

  const filtered =
    granularity === 'all'
      ? allUserMetrics
      : allUserMetrics.filter((m) => m.granularity === granularity);

  const sumOrNull = (arr: Array<number | null>) => {
    const nums = arr.filter((v): v is number => typeof v === 'number');
    return nums.length > 0 ? Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100 : null;
  };
  const avgOrNull = (arr: Array<number | null>) => {
    const nums = arr.filter((v): v is number => typeof v === 'number');
    return nums.length > 0 ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null;
  };

  const healthDims = (db.healthInputs[req.user!.id] || []).filter((d) => d.score !== null);

  res.json({
    metrics: filtered,
    totalCount: allUserMetrics.length,
    summary: {
      totalRevenue: sumOrNull(filtered.map((m) => m.revenue)),
      totalExpenses: sumOrNull(filtered.map((m) => m.expenses)),
      totalProfit: sumOrNull(filtered.map((m) => m.profit)),
      totalSales: sumOrNull(filtered.map((m) => m.salesCount)),
      totalLeads: sumOrNull(filtered.map((m) => m.leadsCount)),
      totalCustomers: sumOrNull(filtered.map((m) => m.customersCount)),
      avgConversionPct: avgOrNull(filtered.map((m) => m.conversionRatePct)),
      totalMarketingSpend: sumOrNull(filtered.map((m) => m.marketingSpend)),
    },
    hasSufficientHealthData: healthDims.length >= 3 || filtered.length >= 2,
  });
});

phase2Router.post('/analytics/metrics', (req: AuthenticatedRequest, res) => {
  try {
    const entry = buildMetricEntry(req.user!.id, req.body || {}, 'manual');
    if (!entry) {
      res.status(400).json({
        error: 'Provide a valid period date (YYYY-MM-DD) and at least one real metric number.',
      });
      return;
    }

    const db = loadDb();
    const existingIdx = db.businessMetrics.findIndex(
      (m) => m.userId === req.user!.id && m.period === entry.period && m.granularity === entry.granularity
    );
    if (existingIdx !== -1) {
      entry.id = db.businessMetrics[existingIdx].id;
      entry.createdAt = db.businessMetrics[existingIdx].createdAt;
      db.businessMetrics[existingIdx] = entry;
    } else {
      db.businessMetrics.push(entry);
    }
    trackAnalyticsEvent(db, 'analytics_metric_saved', req.user!.id, { granularity: entry.granularity }, false);
    saveDb(db);

    res.status(201).json({ metric: entry });
  } catch (err) {
    handleRouteError(res, err);
  }
});

phase2Router.post('/analytics/import', (req: AuthenticatedRequest, res) => {
  try {
    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText.trim() : '';
    const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
    const granularity = sanitizeText(req.body?.granularity, 20) || 'monthly';

    if (!csvText && !base64Data) {
      res.status(400).json({ error: 'Provide a CSV, XLS, or XLSX file to import metrics.' });
      return;
    }

    let workbook: XLSX.WorkBook;
    if (base64Data) {
      const parsed = stripDataUrlPrefix(base64Data);
      const buf = Buffer.from(parsed.base64, 'base64');
      if (buf.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'Import file exceeds 5 MB limit.' });
        return;
      }
      workbook = XLSX.read(buf, { type: 'buffer', cellDates: true });
    } else {
      workbook = XLSX.read(csvText, { type: 'string', cellDates: true });
    }

    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) {
      res.status(400).json({ error: 'Spreadsheet has no readable rows.' });
      return;
    }
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
      defval: '',
    });

    const db = loadDb();
    let importedCount = 0;
    for (const rawRow of rows.slice(0, 365)) {
      const normalized: Record<string, unknown> = { granularity };
      for (const [rawKey, val] of Object.entries(rawRow)) {
        const k = rawKey.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (['period', 'date', 'day', 'week', 'month', 'year'].includes(k)) normalized.period = val;
        else if (k === 'granularity') normalized.granularity = val;
        else if (['revenue', 'salesrevenue', 'income', 'turnover'].includes(k)) normalized.revenue = val;
        else if (['expenses', 'cost', 'costs', 'spend'].includes(k)) normalized.expenses = val;
        else if (['profit', 'netprofit', 'margin'].includes(k)) normalized.profit = val;
        else if (['sales', 'salescount', 'orders', 'units'].includes(k)) normalized.salesCount = val;
        else if (['leads', 'leadscount', 'inquiries'].includes(k)) normalized.leadsCount = val;
        else if (['customers', 'customerscount', 'clients'].includes(k)) normalized.customersCount = val;
        else if (['conversion', 'conversionrate', 'conversionratepct'].includes(k)) normalized.conversionRatePct = val;
        else if (['marketingspend', 'adspend', 'marketing'].includes(k)) normalized.marketingSpend = val;
        else if (['socialengagement', 'engagement'].includes(k)) normalized.socialEngagement = val;
        else if (k === 'notes' || k === 'note') normalized.notes = val;
      }

      const entry = buildMetricEntry(req.user!.id, normalized, 'csv_import');
      if (entry) {
        const idx = db.businessMetrics.findIndex(
          (m) => m.userId === req.user!.id && m.period === entry.period && m.granularity === entry.granularity
        );
        if (idx !== -1) {
          entry.id = db.businessMetrics[idx].id;
          entry.createdAt = db.businessMetrics[idx].createdAt;
          db.businessMetrics[idx] = entry;
        } else {
          db.businessMetrics.push(entry);
        }
        importedCount += 1;
      }
    }

    if (importedCount === 0) {
      res.status(400).json({
        error: 'No valid metric rows detected. Include a "period" or "date" column and at least one numeric column (e.g. revenue, expenses, sales, leads, customers).',
      });
      return;
    }

    trackAnalyticsEvent(db, 'analytics_csv_imported', req.user!.id, { count: importedCount }, false);
    saveDb(db);
    res.status(201).json({ importedCount });
  } catch (err) {
    handleRouteError(res, err, 'Unable to parse uploaded spreadsheet.');
  }
});

phase2Router.delete('/analytics/metrics/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.businessMetrics.findIndex((m) => m.id === req.params.id && m.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Metric entry not found.' });
    return;
  }
  db.businessMetrics.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

phase2Router.post('/analytics/explain', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const metrics = db.businessMetrics.filter((m) => m.userId === req.user!.id);
    if (metrics.length === 0) {
      res.status(400).json({
        error: 'No business performance metrics have been recorded yet. Enter or import metrics first so Eminex can explain real trends.',
      });
      return;
    }
    const result = await explainBusinessAnalytics({
      user: req.user!,
      metrics,
      focusQuestion: sanitizeText(req.body?.focusQuestion, 1000),
    });
    res.json({
      explanation: result.text,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// =========================================================================
// 5. MARKET INTELLIGENCE & COMPETITOR INTELLIGENCE
// =========================================================================
phase2Router.get('/market-research', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const items = db.marketResearch
    .filter((r) => r.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ research: items });
});

phase2Router.post('/market-research', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'marketIntelligence')) {
      res.status(403).json({
        error: 'Market Intelligence requires Business (Growth), Pro, Expertise, or Enterprise plan.',
      });
      return;
    }
    const query = sanitizeText(req.body?.query, 1000);
    if (!query) {
      res.status(400).json({ error: 'Enter a market question, trend, or topic to research.' });
      return;
    }
    const sector = sanitizeText(req.body?.sector, 200);
    const region = sanitizeText(req.body?.region, 200);

    const output = await runMarketIntelligence({
      user: req.user!,
      query,
      sector,
      region,
    });

    const record = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      ...output,
      createdAt: new Date().toISOString(),
    };

    const db = loadDb();
    db.marketResearch.unshift(record);
    trackAnalyticsEvent(db, 'market_research_run', req.user!.id, undefined, false);
    saveDb(db);

    res.status(201).json({
      research: record,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

phase2Router.delete('/market-research/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.marketResearch.findIndex((r) => r.id === req.params.id && r.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Market research record not found.' });
    return;
  }
  db.marketResearch.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

phase2Router.get('/competitors', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const competitors = db.competitors
    .filter((c) => c.userId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ competitors });
});

phase2Router.post('/competitors', (req: AuthenticatedRequest, res) => {
  const name = sanitizeText(req.body?.name, 160);
  if (!name) {
    res.status(400).json({ error: 'Competitor name is required.' });
    return;
  }
  const now = new Date().toISOString();
  const comp: CompetitorRecord = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    name,
    websiteOrHandle: sanitizeText(req.body?.websiteOrHandle, 240),
    productsServices: sanitizeText(req.body?.productsServices, 800),
    positioning: sanitizeText(req.body?.positioning, 800),
    targetAudience: sanitizeText(req.body?.targetAudience, 500),
    marketingChannels: sanitizeText(req.body?.marketingChannels, 500),
    socialPresence: sanitizeText(req.body?.socialPresence, 500),
    strengths: sanitizeText(req.body?.strengths, 1000),
    weaknesses: sanitizeText(req.body?.weaknesses, 1000),
    createdAt: now,
    updatedAt: now,
  };
  const db = loadDb();
  db.competitors.unshift(comp);
  trackAnalyticsEvent(db, 'competitor_added', req.user!.id, undefined, false);
  saveDb(db);
  res.status(201).json({ competitor: comp });
});

phase2Router.put('/competitors/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const comp = db.competitors.find((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (!comp) {
    res.status(404).json({ error: 'Competitor profile not found.' });
    return;
  }
  const fields = [
    'name',
    'websiteOrHandle',
    'productsServices',
    'positioning',
    'targetAudience',
    'marketingChannels',
    'socialPresence',
    'strengths',
    'weaknesses',
  ] as const;
  for (const f of fields) {
    if (typeof req.body?.[f] === 'string') {
      const val = sanitizeText(req.body[f], 1000);
      if (f === 'name' && !val) continue;
      comp[f] = val;
    }
  }
  comp.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ competitor: comp });
});

phase2Router.delete('/competitors/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.competitors.findIndex((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Competitor not found.' });
    return;
  }
  db.competitors.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

phase2Router.post('/competitors/:id/analyze', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'marketIntelligence')) {
      res.status(403).json({
        error: 'Competitor Intelligence requires Business (Growth), Pro, Expertise, or Enterprise plan.',
      });
      return;
    }
    const db = loadDb();
    const comp = db.competitors.find((c) => c.id === req.params.id && c.userId === req.user!.id);
    if (!comp) {
      res.status(404).json({ error: 'Competitor profile not found.' });
      return;
    }
    const comparison = await runCompetitorComparison({
      user: req.user!,
      competitor: comp,
    });
    const freshDb = loadDb();
    const freshComp = freshDb.competitors.find((c) => c.id === comp.id && c.userId === req.user!.id);
    if (freshComp) {
      freshComp.latestAiComparison = comparison;
      freshComp.updatedAt = new Date().toISOString();
      saveDb(freshDb);
    }
    res.json({
      competitor: freshComp || { ...comp, latestAiComparison: comparison },
      comparison,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// =========================================================================
// 6. SOCIAL MEDIA INTELLIGENCE (OAUTH 2.0 + CONTENT ASSISTANT + CALENDAR)
// =========================================================================
phase2Router.get('/social/connections', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const connections = db.socialConnections
    .filter((c) => c.userId === req.user!.id)
    .map(toSafeSocialConnection);

  const baseUrl = getAppBaseUrl(req);
  const platforms: SocialPlatform[] = ['facebook', 'instagram', 'linkedin', 'x'];
  const platformStatus = platforms.map((platform) => {
    const cfg = getSocialOAuthConfig(platform);
    return {
      platform,
      configured: cfg.configured,
      requiredEnvVars: cfg.requiredEnvVars,
      dashboardUrl: cfg.dashboardUrl,
      callbackUrl: `${baseUrl}/api/social/oauth/${platform}/callback`,
    };
  });

  res.json({ connections, platformStatus });
});

phase2Router.get('/social/oauth/:platform/url', (req: AuthenticatedRequest, res) => {
  const platform = String(req.params.platform || '').toLowerCase() as SocialPlatform;
  const validPlatforms: SocialPlatform[] = ['facebook', 'instagram', 'linkedin', 'x'];
  if (!validPlatforms.includes(platform)) {
    res.status(400).json({ error: 'Unsupported platform.' });
    return;
  }

  const baseUrl = getAppBaseUrl(req);
  const redirectUri = `${baseUrl}/api/social/oauth/${platform}/callback`;
  const cfg = getSocialOAuthConfig(platform);

  res.json({
    configured: false,
    mode: cfg.mode,
    platform,
    requiredEnvVars: [],
    callbackUrl: redirectUri,
    dashboardUrl: cfg.dashboardUrl,
    setupMessage: `Direct ${platform.toUpperCase()} profile linking and one-click share launch work out of the box with no API keys required.`,
  });
});

phase2Router.post('/social/connections/:id/sync', async (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const conn = db.socialConnections.find(
      (c) => c.id === req.params.id && c.userId === req.user!.id
    );
    if (!conn || !conn.accessToken) {
      res.status(404).json({ error: 'Connected social account not found.' });
      return;
    }

    if (conn.platform === 'x') {
      const apiRes = await fetch(
        'https://api.x.com/2/users/me?user.fields=public_metrics,username,name',
        {
          headers: { Authorization: `Bearer ${conn.accessToken}` },
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (apiRes.ok) {
        const json = (await apiRes.json()) as any;
        const pm = json?.data?.public_metrics;
        if (pm) {
          conn.followers = typeof pm.followers_count === 'number' ? pm.followers_count : conn.followers;
          conn.syncNote = 'Synced live follower count from X API v2.';
        }
      } else {
        conn.syncNote = 'X token could not retrieve metrics; reconnect if expired.';
      }
    } else if (conn.platform === 'facebook' || conn.platform === 'instagram') {
      const pagesRes = await fetch(
        `https://graph.facebook.com/v20.0/me/accounts?fields=id,name,fan_count&access_token=${encodeURIComponent(
          conn.accessToken
        )}`,
        { signal: AbortSignal.timeout(10_000) }
      );
      if (pagesRes.ok) {
        const pagesJson = (await pagesRes.json()) as any;
        const page = pagesJson?.data?.[0];
        if (page) {
          if (typeof page.fan_count === 'number') conn.followers = page.fan_count;
          conn.syncNote = `Synced with Meta Page "${page.name}".`;
        } else {
          conn.syncNote = 'No linked Meta Business Page returned for this profile.';
        }
      }
    } else {
      conn.syncNote = 'LinkedIn profile connected. Analytics scopes depend on organization page permissions.';
    }

    conn.lastSyncedAt = new Date().toISOString();
    saveDb(db);
    res.json({ connection: toSafeSocialConnection(conn) });
  } catch (err) {
    handleRouteError(res, err, 'Unable to sync social account.');
  }
});

phase2Router.post('/social/connections/manual', (req: AuthenticatedRequest, res) => {
  const platform = String(req.body?.platform || '').toLowerCase() as SocialPlatform;
  if (!['facebook', 'instagram', 'linkedin', 'x'].includes(platform)) {
    res.status(400).json({ error: 'Choose Facebook, Instagram, LinkedIn, or X.' });
    return;
  }
  const rawHandle = sanitizeText(req.body?.accountHandle, 120).replace(/^@+/, '');
  const displayName = sanitizeText(req.body?.displayName, 140) || rawHandle;
  const profileUrl = sanitizeText(req.body?.profileUrl, 300);

  const parseOptionalMetric = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };
  const followers = parseOptionalMetric(req.body?.followers);
  const reach = parseOptionalMetric(req.body?.reach);
  const impressions = parseOptionalMetric(req.body?.impressions);
  const engagementRatePct = parseOptionalMetric(req.body?.engagementRatePct);

  if (!rawHandle && !profileUrl) {
    res.status(400).json({ error: 'Enter your public profile handle or URL.' });
    return;
  }

  const db = loadDb();
  const now = new Date().toISOString();
  const existing = db.socialConnections.find(
    (c) => c.userId === req.user!.id && c.platform === platform
  );

  const syncNote =
    'Connected directly via public handle & workspace tracking (no social API key required).';

  if (existing) {
    existing.accountHandle = rawHandle || existing.accountHandle;
    existing.displayName = displayName || existing.displayName;
    existing.profileUrl = profileUrl || existing.profileUrl;
    if (followers !== null) existing.followers = followers;
    if (reach !== null) existing.reach = reach;
    if (impressions !== null) existing.impressions = impressions;
    if (engagementRatePct !== null) existing.engagementRatePct = engagementRatePct;
    if (!existing.accessToken) {
      existing.verificationMethod = 'manual_handle';
      existing.syncNote = syncNote;
    }
    existing.lastSyncedAt = now;
    existing.status = 'connected';
    saveDb(db);
    res.json({ connection: toSafeSocialConnection(existing) });
    return;
  }

  const conn: StoredSocialConnection = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    platform,
    accountHandle: rawHandle || displayName,
    displayName: displayName || rawHandle,
    profileUrl: profileUrl || undefined,
    verificationMethod: 'manual_handle',
    status: 'connected',
    connectedAt: now,
    lastSyncedAt: now,
    followers,
    reach,
    impressions,
    engagementRatePct,
    syncNote,
  };
  db.socialConnections.unshift(conn);
  trackAnalyticsEvent(db, 'social_manual_added', req.user!.id, { platform }, false);
  saveDb(db);
  res.status(201).json({ connection: toSafeSocialConnection(conn) });
});

phase2Router.patch('/social/connections/:id/metrics', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const conn = db.socialConnections.find(
    (c) => c.id === req.params.id && c.userId === req.user!.id
  );
  if (!conn) {
    res.status(404).json({ error: 'Social profile not found.' });
    return;
  }
  const parseMetric = (val: unknown, current: number | null | undefined): number | null => {
    if (val === undefined) return current ?? null;
    if (val === null || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) && num >= 0 ? num : (current ?? null);
  };
  conn.followers = parseMetric(req.body?.followers, conn.followers);
  conn.reach = parseMetric(req.body?.reach, conn.reach);
  conn.impressions = parseMetric(req.body?.impressions, conn.impressions);
  conn.engagementRatePct = parseMetric(req.body?.engagementRatePct, conn.engagementRatePct);
  conn.lastSyncedAt = new Date().toISOString();
  conn.syncNote = 'Channel metrics updated manually in Eminex AI (no API key required).';
  saveDb(db);
  res.json({ connection: toSafeSocialConnection(conn) });
});

phase2Router.post('/social/connections/:id/analyze', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'socialIntelligence')) {
      res.status(403).json({
        error: 'Social Profile Intelligence requires Starter, Business (Growth), Pro, Expertise, or Enterprise plan.',
      });
      return;
    }
    const db = loadDb();
    const conn = db.socialConnections.find(
      (c) => c.id === req.params.id && c.userId === req.user!.id
    );
    if (!conn) {
      res.status(404).json({ error: 'Social profile not found.' });
      return;
    }

    const userNotes = sanitizeText(req.body?.userNotes, 2000);
    const analysis = await analyzeSocialProfile({
      user: req.user!,
      connection: toSafeSocialConnection(conn),
      userNotes,
    });

    const freshDb = loadDb();
    const target = freshDb.socialConnections.find((c) => c.id === conn.id && c.userId === req.user!.id);
    if (target) {
      target.latestAnalysis = analysis;
      saveDb(freshDb);
    }

    res.json({
      connection: toSafeSocialConnection(target || { ...conn, latestAnalysis: analysis }),
      analysis,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to analyze social profile.');
  }
});

phase2Router.delete('/social/connections/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.socialConnections.findIndex((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Connection not found.' });
    return;
  }
  db.socialConnections.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

phase2Router.get('/social/posts', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const posts = db.socialPosts
    .filter((p) => p.userId === req.user!.id)
    .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
  res.json({ posts });
});

phase2Router.post('/social/posts', async (req: AuthenticatedRequest, res) => {
  try {
    const platform = String(req.body?.platform || 'linkedin').toLowerCase() as SocialPlatform;
    if (!['facebook', 'instagram', 'linkedin', 'x'].includes(platform)) {
      res.status(400).json({ error: 'Unsupported social platform.' });
      return;
    }
    const title = sanitizeText(req.body?.title, 180) || `${platform.toUpperCase()} Post`;
    const content = sanitizeText(req.body?.content, 5000);
    if (!content) {
      res.status(400).json({ error: 'Post content is required.' });
      return;
    }
    const purpose = sanitizeText(req.body?.purpose, 300);
    const campaignGoal = sanitizeText(req.body?.campaignGoal, 300);
    const scheduledFor = sanitizeText(req.body?.scheduledFor, 40) || new Date().toISOString();
    const publishNow = Boolean(req.body?.publishNow);

    const db = loadDb();
    const now = new Date().toISOString();
    let status: 'draft' | 'scheduled' | 'published' | 'publish_failed' = req.body?.scheduledFor
      ? 'scheduled'
      : 'draft';
    let externalPostId: string | undefined;
    let errorReason: string | undefined;

    if (publishNow) {
      const conn = db.socialConnections.find(
        (c) => c.userId === req.user!.id && c.platform === platform && c.status === 'connected' && c.accessToken
      );
      if (!conn || !conn.accessToken) {
        res.status(400).json({
          error: `Connect your official ${platform.toUpperCase()} account via OAuth before publishing directly. You can still save as a Draft or Scheduled post.`,
        });
        return;
      }

      if (platform === 'x') {
        const pubRes = await fetch('https://api.x.com/2/tweets', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${conn.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: content.slice(0, 280) }),
          signal: AbortSignal.timeout(15_000),
        });
        const pubJson = (await pubRes.json()) as any;
        if (pubRes.ok && pubJson?.data?.id) {
          status = 'published';
          externalPostId = String(pubJson.data.id);
        } else {
          status = 'publish_failed';
          errorReason = pubJson?.detail || pubJson?.title || 'X API rejected publishing.';
        }
      } else if (platform === 'linkedin' && conn.accountId) {
        const pubRes = await fetch('https://api.linkedin.com/v2/ugcPosts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${conn.accessToken}`,
            'Content-Type': 'application/json',
            'X-Restli-Protocol-Version': '2.0.0',
          },
          body: JSON.stringify({
            author: `urn:li:person:${conn.accountId}`,
            lifecycleState: 'PUBLISHED',
            specificContent: {
              'com.linkedin.ugc.ShareContent': {
                shareCommentary: { text: content },
                shareMediaCategory: 'NONE',
              },
            },
            visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (pubRes.ok) {
          status = 'published';
          externalPostId = pubRes.headers.get('x-restli-id') || undefined;
        } else {
          status = 'publish_failed';
          errorReason = 'LinkedIn API declined post publishing.';
        }
      } else {
        status = 'publish_failed';
        errorReason = 'Direct publishing requires an active Page/Business publishing token for Meta.';
      }
    }

    const post = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      platform,
      title,
      content,
      purpose,
      campaignGoal,
      scheduledFor,
      status,
      externalPostId,
      errorReason,
      createdAt: now,
      updatedAt: now,
    };

    db.socialPosts.unshift(post);
    saveDb(db);
    res.status(201).json({ post });
  } catch (err) {
    handleRouteError(res, err);
  }
});

phase2Router.patch('/social/posts/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const post = db.socialPosts.find((p) => p.id === req.params.id && p.userId === req.user!.id);
  if (!post) {
    res.status(404).json({ error: 'Social post not found.' });
    return;
  }
  if (typeof req.body?.title === 'string') post.title = sanitizeText(req.body.title, 180);
  if (typeof req.body?.content === 'string') post.content = sanitizeText(req.body.content, 5000);
  if (typeof req.body?.scheduledFor === 'string') post.scheduledFor = sanitizeText(req.body.scheduledFor, 40);
  if (['draft', 'scheduled', 'published'].includes(req.body?.status)) post.status = req.body.status;
  post.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ post });
});

phase2Router.delete('/social/posts/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.socialPosts.findIndex((p) => p.id === req.params.id && p.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Social post not found.' });
    return;
  }
  db.socialPosts.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

phase2Router.post('/social/content/generate', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'socialIntelligence')) {
      res.status(403).json({
        error: 'Social Content Assistant requires Starter, Business (Growth), Pro, Expertise, or Enterprise plan.',
      });
      return;
    }
    const platform = String(req.body?.platform || 'linkedin').toLowerCase() as SocialPlatform;
    if (!['facebook', 'instagram', 'linkedin', 'x'].includes(platform)) {
      res.status(400).json({ error: 'Choose Facebook, Instagram, LinkedIn, or X.' });
      return;
    }
    const goal = sanitizeText(req.body?.goal, 400) || 'Brand visibility and inbound leads';
    const topic = sanitizeText(req.body?.topic, 1500);
    if (!topic) {
      res.status(400).json({ error: 'Describe the offer, insight, or topic for this post.' });
      return;
    }
    const generated = await generateSocialContent({
      user: req.user!,
      platform,
      goal,
      topic,
      tone: sanitizeText(req.body?.tone, 120),
    });
    res.json({
      generated,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

phase2Router.post('/social/calendar/generate', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!canAccessFeature(req.user!.subscriptionTier, 'socialIntelligence')) {
      res.status(403).json({
        error: 'Social Content Calendar requires Starter, Business (Growth), Pro, Expertise, or Enterprise plan.',
      });
      return;
    }
    const rawPlatforms = Array.isArray(req.body?.platforms) ? req.body.platforms : ['linkedin'];
    const valid = rawPlatforms
      .map((p: unknown) => String(p).toLowerCase())
      .filter((p: string): p is SocialPlatform => ['facebook', 'instagram', 'linkedin', 'x'].includes(p));
    const platforms: SocialPlatform[] = valid.length ? valid : ['linkedin'];
    const audience = sanitizeText(req.body?.audience, 400) || 'Target buyers and prospects';
    const goal = sanitizeText(req.body?.goal, 400) || 'Consistent authority and qualified leads';
    const frequency = sanitizeText(req.body?.frequency, 120) || '3 posts per week';
    const daysCount = Math.max(3, Math.min(14, Number(req.body?.daysCount || 7)));

    const items = await generateSocialCalendar({
      user: req.user!,
      platforms,
      audience,
      goal,
      daysCount,
      frequency,
    });

    const db = loadDb();
    const nowMs = Date.now();
    const created = items.map((item) => {
      const schedDate = new Date(nowMs + item.dayOffset * 86_400_000);
      schedDate.setHours(10, 0, 0, 0);
      return {
        id: crypto.randomUUID(),
        userId: req.user!.id,
        platform: item.platform,
        title: item.title,
        content: item.content,
        purpose: item.purpose,
        campaignGoal: item.campaignGoal,
        scheduledFor: schedDate.toISOString(),
        status: 'scheduled' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });

    db.socialPosts.unshift(...created);
    trackAnalyticsEvent(db, 'social_calendar_generated', req.user!.id, { count: created.length }, false);
    saveDb(db);

    res.status(201).json({
      posts: created,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// =========================================================================
// 7. DE GLOBAL PRIVATE INTELLIGENCE WORKSPACE (STRICT AUTHORIZATION)
// =========================================================================
function isDeGlobalAuthorized(req: AuthenticatedRequest): boolean {
  const u = req.user;
  if (!u) return false;
  return Boolean(u.deglobalAuthorized || u.role === 'admin' || u.role === 'super_admin');
}

phase2Router.get('/deglobal/workspace', (req: AuthenticatedRequest, res) => {
  if (!isDeGlobalAuthorized(req)) {
    res.status(403).json({
      error: 'DE Global Private Intelligence is restricted to authorized DE Global team members and administrators.',
    });
    return;
  }
  const db = loadDb();
  const division = sanitizeText(req.query.division, 120);
  const items = db.knowledgeBase.filter(
    (k) => !division || division === 'all' || k.division === division
  );
  res.json({
    organization: 'DE Global Group',
    motto: DEGLOBAL_OFFICIAL_CONTACTS.motto,
    contacts: DEGLOBAL_OFFICIAL_CONTACTS,
    divisions: Array.from(new Set(db.knowledgeBase.map((k) => k.division))),
    items,
  });
});

phase2Router.post('/deglobal/private-assistant', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    if (!isDeGlobalAuthorized(req)) {
      res.status(403).json({
        error: 'DE Global Private Intelligence requires explicit DE Global authorization.',
      });
      return;
    }
    const question = sanitizeText(req.body?.question, 3000);
    if (!question) {
      res.status(400).json({ error: 'Please enter a question or executive brief request.' });
      return;
    }
    const divisionFilter = sanitizeText(req.body?.division, 120) || undefined;
    const result = await runDeGlobalKnowledgeAssistant({
      mode: 'private',
      question,
      user: req.user!,
      divisionFilter,
    });
    res.json({
      answer: result.answer,
      referencedTitles: result.referencedTitles,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// =========================================================================
// 8. BRAND KIT (Logo, Colors, Tagline & Style Preferences)
// =========================================================================
phase2Router.get('/brand-kit', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const brandKit = getOrCreateBrandKit(db, req.user!.id);
  res.json({ brandKit });
});

phase2Router.put('/brand-kit', (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const kit = getOrCreateBrandKit(db, req.user!.id, false);
    if (typeof req.body?.brandName === 'string') kit.brandName = sanitizeText(req.body.brandName, 160);
    if (typeof req.body?.tagline === 'string') kit.tagline = sanitizeText(req.body.tagline, 240);
    if (typeof req.body?.primaryColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.primaryColor.trim())) {
      kit.primaryColor = req.body.primaryColor.trim();
    }
    if (typeof req.body?.secondaryColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.secondaryColor.trim())) {
      kit.secondaryColor = req.body.secondaryColor.trim();
    }
    if (typeof req.body?.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.accentColor.trim())) {
      kit.accentColor = req.body.accentColor.trim();
    }
    if (typeof req.body?.stylePreference === 'string') {
      kit.stylePreference = sanitizeText(req.body.stylePreference, 200);
    }
    if (typeof req.body?.contactInfo === 'string') {
      kit.contactInfo = sanitizeText(req.body.contactInfo, 240);
    }

    if (req.body?.clearLogo === true) {
      kit.logoDataUrl = '';
    } else if (req.body?.logoBase64 && req.body?.logoFileName) {
      const validated = validateImageUpload({
        fileName: sanitizeText(req.body.logoFileName, 160),
        mimeType: sanitizeText(req.body.logoMimeType, 80),
        base64Data: String(req.body.logoBase64),
      });
      if (validated.sizeBytes > 2.5 * 1024 * 1024) {
        res.status(400).json({ error: 'Logo file must be under 2.5 MB.' });
        return;
      }
      kit.logoDataUrl = `data:${validated.mimeType};base64,${validated.base64}`;
    }

    kit.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json({ brandKit: kit });
  } catch (err) {
    handleRouteError(res, err, 'Unable to update Brand Kit.');
  }
});

// =========================================================================
// 9. VISUAL & FLYER STUDIO (AI Concept Spec + Saved PNG Library)
// =========================================================================
const VALID_VISUAL_CATEGORIES: VisualCategory[] = [
  'Marketing Flyer',
  'Product Promotion',
  'Brand Awareness Graphic',
  'Social Media Post',
  'Discount / Offer Banner',
  'Business Event Flyer',
  'Launch Announcement',
  'Educational Carousel / Slide',
  'Quote / Brand Graphic',
  'Customer Testimonial Graphic',
  'Custom Prompt',
];

const VALID_VISUAL_PLATFORMS: VisualPlatformPreset[] = [
  'Instagram',
  'Facebook',
  'LinkedIn',
  'X',
  'WhatsApp',
  'Website',
  'General',
];

const VALID_ASPECT_RATIOS: VisualAspectRatio[] = ['1:1', '3:4', '4:3', '9:16', '16:9'];
const VALID_VISUAL_STYLES: VisualArtStyle[] = [
  'auto',
  'marketing_flyer',
  'product_showcase',
  'editorial_scene',
  'creative_illustration',
  'business_graphic',
  'portrait_frame',
];
const VALID_RENDER_MODES: VisualRenderMode[] = ['flyer_with_copy', 'clean_artwork'];

phase2Router.get('/visuals', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const visuals = db.generatedVisuals
    .filter((v) => v.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ visuals });
});

phase2Router.post('/visuals/generate', aiRateLimit, async (req: AuthenticatedRequest, res) => {
  try {
    const categoryRaw = sanitizeText(req.body?.category, 60) as VisualCategory;
    const category: VisualCategory = VALID_VISUAL_CATEGORIES.includes(categoryRaw)
      ? categoryRaw
      : 'Marketing Flyer';
    const platformRaw = sanitizeText(req.body?.platformPreset, 40) as VisualPlatformPreset;
    const platformPreset: VisualPlatformPreset = VALID_VISUAL_PLATFORMS.includes(platformRaw)
      ? platformRaw
      : 'Instagram';
    const aspectRaw = sanitizeText(req.body?.aspectRatio, 12) as VisualAspectRatio;
    const aspectRatio: VisualAspectRatio = VALID_ASPECT_RATIOS.includes(aspectRaw) ? aspectRaw : '1:1';
    const styleRaw = sanitizeText(req.body?.visualStyle, 40) as VisualArtStyle;
    const visualStyle: VisualArtStyle = VALID_VISUAL_STYLES.includes(styleRaw) ? styleRaw : 'auto';
    const modeRaw = sanitizeText(req.body?.renderMode, 30) as VisualRenderMode;
    const renderMode: VisualRenderMode = VALID_RENDER_MODES.includes(modeRaw)
      ? modeRaw
      : 'flyer_with_copy';
    const userPrompt = sanitizeText(req.body?.userPrompt, 1500);
    const diagnosisId = sanitizeText(req.body?.diagnosisId, 100) || undefined;

    if (!userPrompt) {
      res.status(400).json({ error: 'Describe the business goal or campaign message for this visual.' });
      return;
    }

    const db = loadDb();
    const brandKit = getOrCreateBrandKit(db, req.user!.id, false);
    const linkedDiagnosis = diagnosisId
      ? db.diagnoses.find((d) => d.id === diagnosisId && d.userId === req.user!.id)
      : undefined;

    const spec = await generateVisualFlyerSpec({
      user: req.user!,
      brandKit,
      category,
      platformPreset,
      aspectRatio,
      userPrompt,
      diagnosisProblem: linkedDiagnosis?.problemStatement,
      visualStyle,
      renderMode,
    });

    trackAnalyticsEvent(db, 'visual_spec_generated', req.user!.id, { category, platformPreset }, false);
    saveDb(db);

    res.json({
      spec,
      brandKit,
      dailyAiUsed: getTodayAiUsageCount(req.user!.id),
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to generate visual flyer specification.');
  }
});

phase2Router.post('/visuals', (req: AuthenticatedRequest, res) => {
  try {
    const categoryRaw = sanitizeText(req.body?.category, 60) as VisualCategory;
    const category: VisualCategory = VALID_VISUAL_CATEGORIES.includes(categoryRaw)
      ? categoryRaw
      : 'Marketing Flyer';
    const platformRaw = sanitizeText(req.body?.platformPreset, 40) as VisualPlatformPreset;
    const platformPreset: VisualPlatformPreset = VALID_VISUAL_PLATFORMS.includes(platformRaw)
      ? platformRaw
      : 'Instagram';
    const aspectRaw = sanitizeText(req.body?.aspectRatio, 12) as VisualAspectRatio;
    const aspectRatio: VisualAspectRatio = VALID_ASPECT_RATIOS.includes(aspectRaw) ? aspectRaw : '1:1';

    const userPrompt = sanitizeText(req.body?.userPrompt, 1500);
    const refinedPrompt = sanitizeText(req.body?.refinedPrompt, 2000) || userPrompt;
    const headline = sanitizeText(req.body?.headline, 120);
    const subheadline = sanitizeText(req.body?.subheadline, 240);
    const ctaText = sanitizeText(req.body?.ctaText, 60);
    const valuePoints = Array.isArray(req.body?.valuePoints)
      ? req.body.valuePoints.map((x: unknown) => sanitizeText(x, 120)).filter(Boolean).slice(0, 4)
      : [];
    const includeLogo = Boolean(req.body?.includeLogo);
    const diagnosisId = sanitizeText(req.body?.diagnosisId, 100) || undefined;
    const rawDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';

    if (!rawDataUrl) {
      res.status(400).json({ error: 'Rendered visual image data is required.' });
      return;
    }

    const validated = validateImageUpload({
      fileName: 'visual-studio.png',
      mimeType: 'image/png',
      base64Data: rawDataUrl,
    });
    if (validated.sizeBytes > 3.5 * 1024 * 1024) {
      res.status(400).json({ error: 'Rendered visual exceeds maximum 3.5 MB limit.' });
      return;
    }

    const visual: GeneratedVisual = {
      id: crypto.randomUUID(),
      userId: req.user!.id,
      category,
      platformPreset,
      aspectRatio,
      userPrompt,
      refinedPrompt,
      headline: headline || undefined,
      subheadline: subheadline || undefined,
      valuePoints: valuePoints.length ? valuePoints : undefined,
      ctaText: ctaText || undefined,
      imageDataUrl: `data:${validated.mimeType};base64,${validated.base64}`,
      mimeType: validated.mimeType,
      includeLogo,
      diagnosisId,
      createdAt: new Date().toISOString(),
    };

    const db = loadDb();
    db.generatedVisuals.unshift(visual);
    if (db.generatedVisuals.length > 2000) db.generatedVisuals.length = 2000;
    trackAnalyticsEvent(db, 'visual_saved', req.user!.id, { category, platformPreset }, false);
    saveDb(db);

    res.status(201).json({ visual });
  } catch (err) {
    handleRouteError(res, err, 'Unable to save visual asset.');
  }
});

phase2Router.delete('/visuals/:id', (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.generatedVisuals.findIndex(
    (v) => v.id === req.params.id && v.userId === req.user!.id
  );
  if (idx === -1) {
    res.status(404).json({ error: 'Visual asset not found.' });
    return;
  }
  db.generatedVisuals.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});


