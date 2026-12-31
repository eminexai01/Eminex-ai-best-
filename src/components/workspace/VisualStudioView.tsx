import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Maximize2,
  Palette,
  RefreshCw,
  Save,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { t } from '../../shared/i18n.ts';
import type {
  BrandKit,
  GeneratedVisual,
  PublicUser,
  SocialPlatform,
  VisualArtStyle,
  VisualAspectRatio,
  VisualCategory,
  VisualConceptSpec,
  VisualPlatformPreset,
  VisualRenderMode,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  Input,
  LoadingSkeleton,
  Select,
  Tabs,
  useToast,
} from '../ui/DesignSystem.tsx';
import type { SocialVisualHandoff } from './SocialAndDeGlobalViews.tsx';

export interface VisualPrefillRequest {
  category: VisualCategory;
  platformPreset: VisualPlatformPreset;
  prompt: string;
  diagnosisId?: string;
}

interface GenerationTurn {
  id: string;
  prompt: string;
  category: VisualCategory;
  platformPreset: VisualPlatformPreset;
  aspectRatio: VisualAspectRatio;
  visualStyle: VisualArtStyle;
  renderMode: VisualRenderMode;
  includeLogo: boolean;
  diagnosisId?: string;
  status: 'generating' | 'revealing' | 'done' | 'error';
  stageIndex: number;
  spec?: VisualConceptSpec;
  previewDataUrl?: string;
  errorMessage?: string;
  savedToLibrary?: boolean;
  createdAt: string;
}

const VISUAL_CATEGORIES: VisualCategory[] = [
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

const PLATFORM_PRESETS: VisualPlatformPreset[] = [
  'Instagram',
  'Facebook',
  'LinkedIn',
  'X',
  'WhatsApp',
  'Website',
  'General',
];

const VISUAL_STYLE_OPTIONS: Array<{ value: VisualArtStyle; label: string }> = [
  { value: 'auto', label: 'Smart Style' },
  { value: 'editorial_scene', label: 'Editorial Scene' },
  { value: 'product_showcase', label: 'Product Studio' },
  { value: 'marketing_flyer', label: 'Marketing Promo' },
  { value: 'creative_illustration', label: 'Creative Illustration' },
  { value: 'business_graphic', label: 'Business Graphic' },
  { value: 'portrait_frame', label: 'Portrait Studio' },
];

const RENDER_MODE_OPTIONS: Array<{ value: VisualRenderMode; label: string }> = [
  { value: 'flyer_with_copy', label: 'Visual + Copy' },
  { value: 'clean_artwork', label: 'Pure Artwork' },
];

const ASPECT_DIMENSIONS: Record<
  VisualAspectRatio,
  { width: number; height: number; label: string; shortLabel: string; frameClass: string }
> = {
  '1:1': {
    width: 1080,
    height: 1080,
    label: '1:1 Square (1080×1080)',
    shortLabel: '1:1 Square',
    frameClass: 'aspect-square max-w-[430px]',
  },
  '3:4': {
    width: 1080,
    height: 1440,
    label: '3:4 Portrait Flyer (1080×1440)',
    shortLabel: '3:4 Portrait',
    frameClass: 'aspect-[3/4] max-w-[360px]',
  },
  '4:3': {
    width: 1200,
    height: 900,
    label: '4:3 Presentation Card (1200×900)',
    shortLabel: '4:3 Card',
    frameClass: 'aspect-[4/3] max-w-[460px]',
  },
  '9:16': {
    width: 1080,
    height: 1920,
    label: '9:16 Story / Status (1080×1920)',
    shortLabel: '9:16 Story',
    frameClass: 'aspect-[9/16] max-w-[290px]',
  },
  '16:9': {
    width: 1280,
    height: 720,
    label: '16:9 Banner / Header (1280×720)',
    shortLabel: '16:9 Banner',
    frameClass: 'aspect-video max-w-[520px]',
  },
};

const GENERATION_STAGES = [
  {
    title: 'Creating image',
    detail: 'Interpreting prompt and brand identity',
  },
  {
    title: 'Composing visual layout',
    detail: 'Balancing typography, focal hierarchy & aspect ratio',
  },
  {
    title: 'Refining lighting & details',
    detail: 'Rendering high-DPI PNG asset',
  },
];

const STARTER_IDEAS: Array<{
  title: string;
  prompt: string;
  category: VisualCategory;
  platformPreset: VisualPlatformPreset;
  aspectRatio: VisualAspectRatio;
}> = [
  {
    title: 'Seasonal discount flyer',
    prompt: 'Promote a 20% Q2 consultation & audit offer for growing SMEs with a direct booking CTA.',
    category: 'Discount / Offer Banner',
    platformPreset: 'Instagram',
    aspectRatio: '1:1',
  },
  {
    title: 'Executive product launch',
    prompt: 'Announce our new enterprise service tier built to cut onboarding time in half.',
    category: 'Launch Announcement',
    platformPreset: 'LinkedIn',
    aspectRatio: '16:9',
  },
  {
    title: 'WhatsApp flash offer story',
    prompt: 'Create an urgent 48-hour weekend promo graphic optimized for mobile WhatsApp Status.',
    category: 'Product Promotion',
    platformPreset: 'WhatsApp',
    aspectRatio: '9:16',
  },
  {
    title: 'Client credibility spotlight',
    prompt: 'Showcase measurable customer ROI and why teams trust our advisory approach.',
    category: 'Customer Testimonial Graphic',
    platformPreset: 'Facebook',
    aspectRatio: '3:4',
  },
];

function mapPresetToSocialPlatform(preset: VisualPlatformPreset): SocialPlatform {
  if (preset === 'Instagram') return 'instagram';
  if (preset === 'Facebook') return 'facebook';
  if (preset === 'X') return 'x';
  return 'linkedin';
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
) {
  const srcW = img.naturalWidth || 1000;
  const srcH = img.naturalHeight || 1000;
  const scale = Math.max(targetW / srcW, targetH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (targetW - drawW) / 2;
  const dy = (targetH - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function drawStudioMicroGrain(ctx: CanvasRenderingContext2D, w: number, h: number, alpha = 0.025) {
  const tile = document.createElement('canvas');
  tile.width = 96;
  tile.height = 96;
  const tctx = tile.getContext('2d');
  if (!tctx) return;
  const imgData = tctx.createImageData(96, 96);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const shade = (i * 37) % 255;
    data[i] = shade;
    data[i + 1] = shade;
    data[i + 2] = shade;
    data[i + 3] = Math.round(255 * alpha);
  }
  tctx.putImageData(imgData, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.save();
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}

async function renderFlyerToCanvas(
  canvas: HTMLCanvasElement,
  params: {
    spec: VisualConceptSpec;
    brandKit: BrandKit;
    aspectRatio: VisualAspectRatio;
    includeLogo: boolean;
    category: VisualCategory;
    renderMode?: VisualRenderMode;
  }
): Promise<string> {
  const { spec, brandKit, aspectRatio, includeLogo, category } = params;
  const effectiveRenderMode: VisualRenderMode =
    params.renderMode || spec.renderMode || 'flyer_with_copy';
  const dims = ASPECT_DIMENSIONS[aspectRatio];
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const w = dims.width;
  const h = dims.height;
  const pad = Math.round(w * 0.075);
  const primary = brandKit.primaryColor || '#2563EB';
  const secondary = brandKit.secondaryColor || '#0F172A';
  const accent = brandKit.accentColor || '#10B981';
  const isLightBg = spec.layoutStyle === 'minimal_editorial';

  // Layer 1: Atmospheric Studio Base
  if (isLightBg && effectiveRenderMode === 'flyer_with_copy') {
    const lightGrad = ctx.createLinearGradient(0, 0, w, h);
    lightGrad.addColorStop(0, '#F8FAFC');
    lightGrad.addColorStop(1, '#E2E8F0');
    ctx.fillStyle = lightGrad;
    ctx.fillRect(0, 0, w, h);
  } else {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, secondary);
    grad.addColorStop(1, '#060A13');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Layer 2: Gemini 4 Custom Sanitized Artwork SVG Scene
  let hasArtworkScene = false;
  if (spec.artworkSvg && spec.artworkSvg.includes('<svg')) {
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(spec.artworkSvg)}`;
    const artImg = await loadImageElement(svgUrl);
    if (artImg) {
      ctx.save();
      ctx.globalAlpha =
        effectiveRenderMode === 'clean_artwork'
          ? 1
          : isLightBg
          ? 0.24
          : 0.92;
      drawImageCover(ctx, artImg, w, h);
      ctx.restore();
      hasArtworkScene = true;
    }
  }

  if (!hasArtworkScene) {
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(w * 0.85, h * 0.18, w * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(w * 0.12, h * 0.9, w * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Layer 3: Optical Vignette + Fine Studio Micro-Grain
  const vignette = ctx.createRadialGradient(
    w * 0.5,
    h * 0.45,
    w * 0.22,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.78
  );
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(
    1,
    isLightBg && effectiveRenderMode === 'flyer_with_copy'
      ? 'rgba(15,23,42,0.08)'
      : 'rgba(3,7,18,0.42)'
  );
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  drawStudioMicroGrain(ctx, w, h, 0.022);

  // Pure Artwork Mode: Clean full-bleed output (+ optional discreet corner logo watermark)
  if (effectiveRenderMode === 'clean_artwork') {
    if (includeLogo && brandKit.logoDataUrl) {
      const logoImg = await loadImageElement(brandKit.logoDataUrl);
      if (logoImg) {
        const box = Math.round(Math.min(w, h) * 0.075);
        const lx = w - pad - box;
        const ly = h - pad - box;
        drawRoundedRect(ctx, lx, ly, box, box, 14);
        ctx.save();
        ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fillRect(lx, ly, box, box);
        ctx.drawImage(logoImg, lx, ly, box, box);
        ctx.restore();
      }
    }
    return canvas.toDataURL('image/png');
  }

  // Layer 4: Readability Scrim & Accent Trim for Flyer + Copy Mode
  if (isLightBg) {
    ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = secondary;
    ctx.fillRect(0, 0, w, Math.round(h * 0.022));
    ctx.fillStyle = primary;
    ctx.fillRect(0, Math.round(h * 0.022), Math.round(w * 0.36), Math.round(h * 0.008));
  } else {
    const scrim = ctx.createLinearGradient(0, 0, w * 0.9, h);
    scrim.addColorStop(0, 'rgba(6, 10, 20, 0.78)');
    scrim.addColorStop(0.55, 'rgba(6, 10, 20, 0.56)');
    scrim.addColorStop(1, 'rgba(6, 10, 20, 0.42)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);

    if (spec.layoutStyle === 'bold_promo') {
      ctx.fillStyle = primary;
      ctx.fillRect(0, 0, Math.round(w * 0.022), h);
    }
  }

  const headingColor = isLightBg ? '#0F172A' : '#FFFFFF';
  const bodyColor = isLightBg ? '#334155' : '#E2E8F0';
  const mutedColor = isLightBg ? '#64748B' : '#CBD5E1';

  let cursorY = pad;
  let brandOffsetX = pad;
  if (includeLogo && brandKit.logoDataUrl) {
    const logoImg = await loadImageElement(brandKit.logoDataUrl);
    if (logoImg) {
      const box = Math.round(Math.min(w, h) * 0.085);
      drawRoundedRect(ctx, pad, cursorY, box, box, 14);
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(pad, cursorY, box, box);
      ctx.drawImage(logoImg, pad, cursorY, box, box);
      ctx.restore();
      brandOffsetX = pad + box + 18;
    }
  }

  ctx.fillStyle = headingColor;
  ctx.font = `700 ${Math.round(w * 0.026)}px Inter, system-ui, sans-serif`;
  ctx.fillText(
    (brandKit.brandName || 'EMINEX BUSINESS').toUpperCase(),
    brandOffsetX,
    cursorY + Math.round(w * 0.028)
  );

  if (brandKit.tagline) {
    ctx.fillStyle = mutedColor;
    ctx.font = `500 ${Math.round(w * 0.018)}px Inter, system-ui, sans-serif`;
    ctx.fillText(brandKit.tagline.slice(0, 56), brandOffsetX, cursorY + Math.round(w * 0.056));
  }

  const badgeLabel = (spec.badgeText || category).toUpperCase().slice(0, 28);
  ctx.font = `700 ${Math.round(w * 0.017)}px monospace`;
  const badgeWidth = Math.min(w * 0.36, ctx.measureText(badgeLabel).width + 32);
  const badgeX = w - pad - badgeWidth;
  drawRoundedRect(ctx, badgeX, cursorY + 4, badgeWidth, Math.round(w * 0.04), 8);
  ctx.fillStyle = primary;
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(badgeLabel, badgeX + 16, cursorY + Math.round(w * 0.03));

  cursorY += Math.round(Math.min(w, h) * 0.13);

  const headlineSize = aspectRatio === '16:9' ? Math.round(w * 0.048) : Math.round(w * 0.062);
  ctx.fillStyle = headingColor;
  ctx.font = `800 ${headlineSize}px "Plus Jakarta Sans", Inter, system-ui, sans-serif`;
  const headlineLines = wrapTextLines(ctx, spec.headline || 'Grow With Confidence', w - pad * 2).slice(
    0,
    3
  );
  for (const line of headlineLines) {
    ctx.fillText(line, pad, cursorY);
    cursorY += Math.round(headlineSize * 1.18);
  }

  cursorY += Math.round(h * 0.015);

  const subSize = Math.round(w * 0.026);
  ctx.fillStyle = bodyColor;
  ctx.font = `400 ${subSize}px Inter, system-ui, sans-serif`;
  const subLines = wrapTextLines(ctx, spec.subheadline || '', w - pad * 2).slice(0, 3);
  for (const line of subLines) {
    ctx.fillText(line, pad, cursorY);
    cursorY += Math.round(subSize * 1.38);
  }

  cursorY += Math.round(h * 0.025);

  const points = (spec.valuePoints || []).filter(Boolean).slice(0, 3);
  if (points.length > 0 && cursorY < h - pad * 2.3) {
    const pointSize = Math.round(w * 0.022);
    const panelHeight = Math.min(
      h - cursorY - pad * 2.1,
      points.length * Math.round(pointSize * 2.1) + 34
    );
    if (panelHeight > 70) {
      drawRoundedRect(ctx, pad, cursorY, w - pad * 2, panelHeight, 16);
      ctx.fillStyle = isLightBg ? 'rgba(255,255,255,0.88)' : 'rgba(15, 23, 42, 0.56)';
      ctx.fill();
      ctx.strokeStyle = isLightBg ? '#E2E8F0' : 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 2;
      ctx.stroke();

      let py = cursorY + Math.round(pointSize * 1.7);
      for (const pt of points) {
        if (py > cursorY + panelHeight - 16) break;
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(pad + 28, py - Math.round(pointSize * 0.32), 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = headingColor;
        ctx.font = `500 ${pointSize}px Inter, system-ui, sans-serif`;
        const ptLines = wrapTextLines(ctx, pt, w - pad * 2 - 72).slice(0, 1);
        ctx.fillText(ptLines[0] || pt, pad + 48, py);
        py += Math.round(pointSize * 2.0);
      }
    }
  }

  const footerY = h - pad - Math.round(w * 0.065);
  const ctaText = (spec.ctaText || 'Get Started Today').slice(0, 36);
  ctx.font = `700 ${Math.round(w * 0.022)}px Inter, system-ui, sans-serif`;
  const ctaW = Math.min(w * 0.45, ctx.measureText(ctaText).width + 52);
  const ctaH = Math.round(w * 0.058);
  drawRoundedRect(ctx, pad, footerY, ctaW, ctaH, 10);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.fillStyle = '#070B14';
  ctx.fillText(ctaText, pad + 26, footerY + Math.round(ctaH * 0.64));

  const contact = (spec.contactLine || brandKit.contactInfo || '').trim();
  if (contact) {
    ctx.fillStyle = mutedColor;
    ctx.font = `500 ${Math.round(w * 0.019)}px monospace`;
    const contactLines = wrapTextLines(ctx, contact, w - pad * 2 - ctaW - 24).slice(0, 2);
    let cy = footerY + Math.round(ctaH * 0.45);
    for (const cLine of contactLines) {
      const tw = ctx.measureText(cLine).width;
      ctx.fillText(cLine, w - pad - tw, cy);
      cy += Math.round(w * 0.025);
    }
  }

  return canvas.toDataURL('image/png');
}

function fileToDataUrl(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        dataUrl: String(reader.result || ''),
        mimeType: file.type || 'image/png',
      });
    reader.onerror = () => reject(new Error('Failed to read logo file.'));
    reader.readAsDataURL(file);
  });
}

const DiffusionPlaceholder: React.FC<{
  aspectRatio: VisualAspectRatio;
  stageIndex: number;
  brandKit: BrandKit | null;
}> = ({ aspectRatio, stageIndex, brandKit }) => {
  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const primary = brandKit?.primaryColor || '#2563EB';
  const accent = brandKit?.accentColor || '#10B981';
  const progressWidth = stageIndex === 0 ? '34%' : stageIndex === 1 ? '68%' : '92%';

  return (
    <div
      className={`relative w-full ${dims.frameClass} overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-100 dark:bg-[#0B1221] shadow-sm select-none`}
      role="status"
      aria-live="polite"
      aria-label={GENERATION_STAGES[stageIndex]?.title || 'Generating visual'}
    >
      {/* Multi-layered latent diffusion aura inspired by ChatGPT / Gemini */}
      <div
        className="absolute -top-1/4 -left-1/4 h-[85%] w-[85%] rounded-full blur-3xl animate-eminex-aura-a"
        style={{
          background: `radial-gradient(circle, ${primary}88 0%, rgba(99, 102, 241, 0.45) 48%, transparent 75%)`,
        }}
      />
      <div
        className="absolute -bottom-1/4 -right-1/4 h-[85%] w-[85%] rounded-full blur-3xl animate-eminex-aura-b"
        style={{
          background: `radial-gradient(circle, ${accent}77 0%, rgba(56, 189, 248, 0.42) 52%, transparent 78%)`,
        }}
      />
      <div
        className="absolute inset-0 opacity-60 dark:opacity-50"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(168, 85, 247, 0.24), transparent 62%)',
        }}
      />

      {/* Frosted glass veil & subtle fine grain */}
      <div className="absolute inset-0 backdrop-blur-2xl bg-white/30 dark:bg-[#070B14]/35" />
      <div
        className="absolute inset-0 opacity-[0.06] dark:opacity-[0.09] pointer-events-none"
        style={{
          backgroundImage:
            'radial-gradient(rgba(15,23,42,0.7) 0.75px, transparent 0.75px)',
          backgroundSize: '12px 12px',
        }}
      />

      {/* Composited diagonal light sweep */}
      <div className="absolute inset-y-0 -left-1/2 w-1/2 animate-eminex-shimmer pointer-events-none bg-gradient-to-r from-transparent via-white/45 dark:via-white/15 to-transparent" />

      {/* Center focal emblem + progressive stage bar */}
      <div className="relative z-10 flex h-full w-full flex-col items-center justify-center p-6 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-white/75 dark:bg-slate-900/75 border border-white/80 dark:border-slate-700/80 shadow-sm backdrop-blur-md">
          <Sparkles className="h-5 w-5 text-blue-600 dark:text-sky-400 animate-spin [animation-duration:5s]" />
        </div>
        <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          {GENERATION_STAGES[stageIndex]?.title || 'Creating image'}
        </p>
        <p className="mt-1 max-w-[240px] text-xs text-slate-600 dark:text-slate-300">
          {GENERATION_STAGES[stageIndex]?.detail || 'Synthesizing composition'}
        </p>

        {/* Sleek diffusion progress hairline */}
        <div className="mt-4 h-1 w-36 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/15">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-400 transition-[width] duration-700 ease-out"
            style={{ width: progressWidth }}
          />
        </div>
      </div>
    </div>
  );
};

export const VisualStudioView: React.FC<{
  user: PublicUser;
  preloadedPrompt?: VisualPrefillRequest | null;
  onPreloadedConsumed?: () => void;
  onSendToSocial: (handoff: SocialVisualHandoff) => void;
  onUsageBump: (used: number) => void;
}> = ({ user, preloadedPrompt, onPreloadedConsumed, onSendToSocial, onUsageBump }) => {
  const { notify } = useToast();
  const lang = user.preferences?.language;

  const [tab, setTab] = useState<'studio' | 'brandkit' | 'library'>('studio');
  const [brandKit, setBrandKit] = useState<BrandKit | null>(null);
  const [visuals, setVisuals] = useState<GeneratedVisual[]>([]);
  const [loading, setLoading] = useState(true);

  // Composer controls
  const [category, setCategory] = useState<VisualCategory>('Marketing Flyer');
  const [platformPreset, setPlatformPreset] = useState<VisualPlatformPreset>('Instagram');
  const [aspectRatio, setAspectRatio] = useState<VisualAspectRatio>('1:1');
  const [visualStyle, setVisualStyle] = useState<VisualArtStyle>('auto');
  const [renderMode, setRenderMode] = useState<VisualRenderMode>('flyer_with_copy');
  const [includeLogo, setIncludeLogo] = useState(true);
  const [userPrompt, setUserPrompt] = useState('');
  const [diagnosisId, setDiagnosisId] = useState<string | undefined>(undefined);
  const [generating, setGenerating] = useState(false);

  // Conversational session stream
  const [turns, setTurns] = useState<GenerationTurn[]>([]);
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null);
  const [savingTurnId, setSavingTurnId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    title: string;
    subtitle?: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Brand Kit form state
  const [kitForm, setKitForm] = useState({
    brandName: '',
    tagline: '',
    primaryColor: '#2563EB',
    secondaryColor: '#0F172A',
    accentColor: '#10B981',
    stylePreference: 'Clean modern executive',
    contactInfo: '',
  });
  const [savingKit, setSavingKit] = useState(false);

  const loadData = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      Promise.all([
        apiRequest<{ brandKit: BrandKit }>('/api/brand-kit', { signal }),
        apiRequest<{ visuals: GeneratedVisual[] }>('/api/visuals', { signal }),
      ])
        .then(([kitRes, visRes]) => {
          setBrandKit(kitRes.brandKit);
          setKitForm({
            brandName: kitRes.brandKit.brandName || '',
            tagline: kitRes.brandKit.tagline || '',
            primaryColor: kitRes.brandKit.primaryColor || '#2563EB',
            secondaryColor: kitRes.brandKit.secondaryColor || '#0F172A',
            accentColor: kitRes.brandKit.accentColor || '#10B981',
            stylePreference: kitRes.brandKit.stylePreference || 'Clean modern executive',
            contactInfo: kitRes.brandKit.contactInfo || '',
          });
          setVisuals(visRes.visuals || []);
        })
        .catch((err: any) => {
          if (!err?.isAbort) notify(err?.message || 'Unable to load Visual Studio.', 'error');
        })
        .finally(() => setLoading(false));
    },
    [notify]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  useEffect(() => {
    if (!preloadedPrompt) return;
    setTab('studio');
    setCategory(preloadedPrompt.category);
    setPlatformPreset(preloadedPrompt.platformPreset);
    setUserPrompt(preloadedPrompt.prompt);
    setDiagnosisId(preloadedPrompt.diagnosisId);
    onPreloadedConsumed?.();
    setTimeout(() => promptInputRef.current?.focus(), 60);
  }, [preloadedPrompt, onPreloadedConsumed]);

  useEffect(() => {
    if (turns.length > 0) {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [turns.length, generating]);

  const runGeneration = async (override?: {
    prompt: string;
    category: VisualCategory;
    platformPreset: VisualPlatformPreset;
    aspectRatio: VisualAspectRatio;
    visualStyle?: VisualArtStyle;
    renderMode?: VisualRenderMode;
    includeLogo: boolean;
    diagnosisId?: string;
  }) => {
    const activePrompt = (override?.prompt ?? userPrompt).trim();
    const activeCategory = override?.category ?? category;
    const activePlatform = override?.platformPreset ?? platformPreset;
    const activeAspect = override?.aspectRatio ?? aspectRatio;
    const activeStyle = override?.visualStyle ?? visualStyle;
    const activeMode = override?.renderMode ?? renderMode;
    const activeLogo = override?.includeLogo ?? includeLogo;
    const activeDiagnosisId = override?.diagnosisId ?? diagnosisId;

    if (!activePrompt) {
      notify('Describe what your flyer or visual should promote.', 'error');
      return;
    }
    if (generating) return;

    const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newTurn: GenerationTurn = {
      id: turnId,
      prompt: activePrompt,
      category: activeCategory,
      platformPreset: activePlatform,
      aspectRatio: activeAspect,
      visualStyle: activeStyle,
      renderMode: activeMode,
      includeLogo: activeLogo,
      diagnosisId: activeDiagnosisId,
      status: 'generating',
      stageIndex: 0,
      createdAt: new Date().toISOString(),
    };

    setTurns((prev) => [...prev, newTurn]);
    if (!override) setUserPrompt('');
    setGenerating(true);

    const startMs = Date.now();
    const stage1Timer = window.setTimeout(() => {
      setTurns((prev) =>
        prev.map((item) =>
          item.id === turnId && item.status === 'generating'
            ? { ...item, stageIndex: 1 }
            : item
        )
      );
    }, 800);
    const stage2Timer = window.setTimeout(() => {
      setTurns((prev) =>
        prev.map((item) =>
          item.id === turnId && item.status === 'generating'
            ? { ...item, stageIndex: 2 }
            : item
        )
      );
    }, 1700);

    try {
      const res = await apiRequest<{
        spec: VisualConceptSpec;
        brandKit: BrandKit;
        dailyAiUsed: number;
      }>('/api/visuals/generate', {
        method: 'POST',
        body: JSON.stringify({
          category: activeCategory,
          platformPreset: activePlatform,
          aspectRatio: activeAspect,
          visualStyle: activeStyle,
          renderMode: activeMode,
          userPrompt: activePrompt,
          diagnosisId: activeDiagnosisId,
        }),
        timeoutMs: 50_000,
      });

      setBrandKit(res.brandKit);
      onUsageBump(res.dailyAiUsed);

      let dataUrl = '';
      if (canvasRef.current) {
        dataUrl = await renderFlyerToCanvas(canvasRef.current, {
          spec: res.spec,
          brandKit: res.brandKit,
          aspectRatio: activeAspect,
          includeLogo: activeLogo,
          category: activeCategory,
          renderMode: activeMode,
        });
      }

      // Ensure the user sees the progressive stage smoothly even if the API returns very fast
      const elapsed = Date.now() - startMs;
      if (elapsed < 950) {
        setTurns((prev) =>
          prev.map((item) => (item.id === turnId ? { ...item, stageIndex: 2 } : item))
        );
        await new Promise((r) => setTimeout(r, 950 - elapsed));
      }

      window.clearTimeout(stage1Timer);
      window.clearTimeout(stage2Timer);

      setTurns((prev) =>
        prev.map((item) =>
          item.id === turnId
            ? {
                ...item,
                status: 'revealing',
                stageIndex: 2,
                spec: res.spec,
                previewDataUrl: dataUrl,
              }
            : item
        )
      );

      window.setTimeout(() => {
        setTurns((prev) =>
          prev.map((item) =>
            item.id === turnId && item.status === 'revealing'
              ? { ...item, status: 'done' }
              : item
          )
        );
      }, 650);
    } catch (err: any) {
      window.clearTimeout(stage1Timer);
      window.clearTimeout(stage2Timer);
      const message = err?.message || 'Unable to generate visual flyer concept.';
      setTurns((prev) =>
        prev.map((item) =>
          item.id === turnId
            ? { ...item, status: 'error', errorMessage: message }
            : item
        )
      );
      notify(message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGeneration();
  };

  const handlePromptKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (userPrompt.trim() && !generating) {
        void runGeneration();
      }
    }
  };

  const handleUpdateTurnSpec = async (
    turnId: string,
    updater: (prev: GenerationTurn) => GenerationTurn
  ) => {
    let updatedTurn: GenerationTurn | undefined;
    setTurns((prev) =>
      prev.map((item) => {
        if (item.id !== turnId) return item;
        updatedTurn = updater(item);
        return updatedTurn;
      })
    );

    if (updatedTurn?.spec && brandKit && canvasRef.current) {
      const nextUrl = await renderFlyerToCanvas(canvasRef.current, {
        spec: updatedTurn.spec,
        brandKit,
        aspectRatio: updatedTurn.aspectRatio,
        includeLogo: updatedTurn.includeLogo,
        category: updatedTurn.category,
        renderMode: updatedTurn.renderMode,
      });
      if (nextUrl) {
        setTurns((prev) =>
          prev.map((item) =>
            item.id === turnId
              ? { ...item, previewDataUrl: nextUrl, savedToLibrary: false }
              : item
          )
        );
      }
    }
  };

  const handleSaveTurnVisual = async (turn: GenerationTurn) => {
    if (!turn.spec || !turn.previewDataUrl) return;
    setSavingTurnId(turn.id);
    try {
      const res = await apiRequest<{ visual: GeneratedVisual }>('/api/visuals', {
        method: 'POST',
        body: JSON.stringify({
          category: turn.category,
          platformPreset: turn.platformPreset,
          aspectRatio: turn.aspectRatio,
          userPrompt: turn.prompt,
          refinedPrompt: turn.spec.refinedBrief,
          headline: turn.spec.headline,
          subheadline: turn.spec.subheadline,
          valuePoints: turn.spec.valuePoints,
          ctaText: turn.spec.ctaText,
          includeLogo: turn.includeLogo,
          diagnosisId: turn.diagnosisId,
          imageDataUrl: turn.previewDataUrl,
        }),
      });
      setVisuals((prev) => [res.visual, ...prev]);
      setTurns((prev) =>
        prev.map((item) =>
          item.id === turn.id ? { ...item, savedToLibrary: true } : item
        )
      );
      notify('Visual saved to your Library.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save flyer.', 'error');
    } finally {
      setSavingTurnId(null);
    }
  };

  const handleDownloadPng = (dataUrl: string, name: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    a.click();
  };

  const handleSaveBrandKit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKit(true);
    try {
      const res = await apiRequest<{ brandKit: BrandKit }>('/api/brand-kit', {
        method: 'PUT',
        body: JSON.stringify(kitForm),
      });
      setBrandKit(res.brandKit);
      notify('Brand Kit saved.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save Brand Kit.', 'error');
    } finally {
      setSavingKit(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      notify('Logo file must be under 2.5 MB.', 'error');
      return;
    }
    try {
      const { dataUrl, mimeType } = await fileToDataUrl(file);
      const res = await apiRequest<{ brandKit: BrandKit }>('/api/brand-kit', {
        method: 'PUT',
        body: JSON.stringify({
          logoBase64: dataUrl,
          logoFileName: file.name,
          logoMimeType: mimeType,
        }),
      });
      setBrandKit(res.brandKit);
      notify('Brand logo uploaded.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to upload logo.', 'error');
    }
  };

  const handleClearLogo = async () => {
    try {
      const res = await apiRequest<{ brandKit: BrandKit }>('/api/brand-kit', {
        method: 'PUT',
        body: JSON.stringify({ clearLogo: true }),
      });
      setBrandKit(res.brandKit);
      notify('Brand logo removed.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to clear logo.', 'error');
    }
  };

  const handleDeleteVisual = async (id: string) => {
    try {
      await apiRequest(`/api/visuals/${id}`, { method: 'DELETE' });
      setVisuals((prev) => prev.filter((v) => v.id !== id));
      notify('Visual deleted.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete visual.', 'error');
    }
  };

  if (loading && !brandKit) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <ImageIcon className="h-5 w-5 text-blue-500 shrink-0" />
            <span>{t(lang, 'nav.visuals')}</span>
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Prompt-first AI image studio grounded in your Brand Kit and Business Memory.
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'studio', label: 'Image Studio' },
            { id: 'brandkit', label: 'Brand Kit' },
            { id: 'library', label: `Saved Library (${visuals.length})` },
          ]}
          activeTab={tab}
          onChange={(id) => setTab(id as any)}
        />
      </div>

      {/* Hidden offscreen canvas used to render high-DPI PNG assets */}
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

      {tab === 'studio' && (
        <div className="flex flex-col min-h-[calc(100vh-14rem)] justify-between gap-6">
          {/* Conversation / Generation Stream */}
          {turns.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-6 sm:py-10">
              <div className="w-full max-w-2xl text-center space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600/15 via-indigo-500/15 to-emerald-500/15 border border-blue-500/20 dark:border-sky-400/20">
                  <Sparkles className="h-6 w-6 text-blue-600 dark:text-sky-400" />
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Create a visual with Eminex AI
                </h2>
                <p className="mx-auto max-w-lg text-sm text-slate-600 dark:text-slate-400">
                  Describe the campaign, promotion, or graphic you want. Every asset renders directly in your brand colors with optional logo placement.
                </p>
              </div>

              <div className="mt-7 grid w-full max-w-2xl grid-cols-1 sm:grid-cols-2 gap-2.5">
                {STARTER_IDEAS.map((idea) => (
                  <button
                    key={idea.title}
                    type="button"
                    onClick={() => {
                      setCategory(idea.category);
                      setPlatformPreset(idea.platformPreset);
                      setAspectRatio(idea.aspectRatio);
                      setUserPrompt(idea.prompt);
                      promptInputRef.current?.focus();
                    }}
                    className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424] p-3.5 text-left transition-colors hover:border-blue-400 dark:hover:border-blue-500/60 hover:bg-slate-50/70 dark:hover:bg-[#111B30] cursor-pointer"
                  >
                    <p className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                      {idea.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {idea.prompt}
                    </p>
                    <p className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-500">
                      {idea.platformPreset} · {idea.aspectRatio}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-8 pb-2">
              {turns.map((turn) => {
                const dims = ASPECT_DIMENSIONS[turn.aspectRatio];
                const isEditing = editingTurnId === turn.id;
                const isReady = turn.status === 'revealing' || turn.status === 'done';

                return (
                  <div key={turn.id} className="space-y-4">
                    {/* User Prompt Bubble */}
                    <div className="flex justify-end">
                      <div className="max-w-xl rounded-2xl rounded-br-sm bg-slate-900 dark:bg-[#17233B] text-white px-4 py-3 border border-slate-800 dark:border-slate-700/80 shadow-xs">
                        <p className="text-sm leading-relaxed whitespace-pre-wrap">{turn.prompt}</p>
                        <p className="mt-1.5 font-mono text-[11px] text-slate-300 dark:text-slate-400">
                          {turn.category} · {turn.platformPreset} · {turn.aspectRatio}
                        </p>
                      </div>
                    </div>

                    {/* Assistant Image Generation Response */}
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0D1424]">
                        <Sparkles
                          className={`h-4 w-4 text-blue-600 dark:text-sky-400 ${
                            turn.status === 'generating'
                              ? 'animate-spin [animation-duration:3s]'
                              : ''
                          }`}
                        />
                      </div>

                      <div className="flex-1 min-w-0 space-y-3">
                        {/* Progressive Status / Result Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 min-h-[32px]">
                          <div className="text-xs">
                            {turn.status === 'generating' ? (
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {GENERATION_STAGES[turn.stageIndex]?.title || 'Creating image'}
                                <span className="text-slate-500 dark:text-slate-400 font-normal">
                                  {' · '}
                                  {GENERATION_STAGES[turn.stageIndex]?.detail}
                                </span>
                              </span>
                            ) : turn.status === 'error' ? (
                              <span className="font-medium text-red-600 dark:text-red-400">
                                Generation interrupted
                              </span>
                            ) : (
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                Generated visual · {dims.width}×{dims.height} PNG ·{' '}
                                {turn.spec?.layoutStyle === 'minimal_editorial'
                                  ? 'Editorial Light'
                                  : turn.spec?.layoutStyle === 'bold_promo'
                                  ? 'Bold Promo'
                                  : 'Executive Dark'}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Stage 1: Diffusion Frame while Generating */}
                        {turn.status === 'generating' && (
                          <DiffusionPlaceholder
                            aspectRatio={turn.aspectRatio}
                            stageIndex={turn.stageIndex}
                            brandKit={brandKit}
                          />
                        )}

                        {/* Error State */}
                        {turn.status === 'error' && (
                          <div className="max-w-lg rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-sm text-red-800 dark:text-red-200 flex items-center justify-between gap-3">
                            <span>{turn.errorMessage || 'Unable to generate image.'}</span>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                runGeneration({
                                  prompt: turn.prompt,
                                  category: turn.category,
                                  platformPreset: turn.platformPreset,
                                  aspectRatio: turn.aspectRatio,
                                  visualStyle: turn.visualStyle,
                                  renderMode: turn.renderMode,
                                  includeLogo: turn.includeLogo,
                                  diagnosisId: turn.diagnosisId,
                                })
                              }
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Retry</span>
                            </Button>
                          </div>
                        )}

                        {/* Stage 2 & 3: Progressive Blur-to-Sharp Reveal & Final Image Card */}
                        {isReady && turn.previewDataUrl && turn.spec && (
                          <div className="space-y-3">
                            <div
                              className={`group relative w-full ${dims.frameClass} overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#070B14] shadow-md`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxImage({
                                    src: turn.previewDataUrl!,
                                    title: turn.spec?.headline || turn.category,
                                    subtitle: `${turn.platformPreset} · ${turn.aspectRatio} · ${dims.width}×${dims.height}`,
                                  })
                                }
                                className="block w-full h-full text-left cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                aria-label={`Inspect ${turn.spec.headline}`}
                              >
                                <img
                                  src={turn.previewDataUrl}
                                  alt={turn.spec.headline}
                                  className={`h-full w-full object-contain transition-[filter,transform,opacity] duration-700 ease-out ${
                                    turn.status === 'revealing'
                                      ? 'blur-[18px] scale-[1.03] opacity-75'
                                      : 'blur-0 scale-100 opacity-100'
                                  }`}
                                />
                              </button>

                              {/* Subtle top-right hover tools like ChatGPT / Gemini */}
                              {turn.status === 'done' && (
                                <div className="absolute top-3 right-3 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({
                                        src: turn.previewDataUrl!,
                                        title: turn.spec?.headline || turn.category,
                                        subtitle: `${turn.platformPreset} · ${turn.aspectRatio}`,
                                      })
                                    }
                                    aria-label="Expand image"
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950/75 text-white backdrop-blur-md hover:bg-slate-900 cursor-pointer"
                                  >
                                    <Maximize2 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDownloadPng(
                                        turn.previewDataUrl!,
                                        turn.spec?.headline || turn.category
                                      )
                                    }
                                    aria-label="Download PNG"
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950/75 text-white backdrop-blur-md hover:bg-slate-900 cursor-pointer"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Action Strip */}
                            {turn.status === 'done' && (
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    handleDownloadPng(
                                      turn.previewDataUrl!,
                                      turn.spec?.headline || turn.category
                                    )
                                  }
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  <span>Download PNG</span>
                                </Button>

                                <Button
                                  size="sm"
                                  variant={turn.savedToLibrary ? 'secondary' : 'outline'}
                                  loading={savingTurnId === turn.id}
                                  disabled={Boolean(turn.savedToLibrary)}
                                  onClick={() => handleSaveTurnVisual(turn)}
                                >
                                  {turn.savedToLibrary ? (
                                    <Check className="h-3.5 w-3.5" />
                                  ) : (
                                    <Save className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {turn.savedToLibrary ? 'Saved to Library' : 'Save to Library'}
                                  </span>
                                </Button>

                                <Button
                                  size="sm"
                                  onClick={() =>
                                    onSendToSocial({
                                      title: turn.spec!.headline,
                                      topic: `${turn.spec!.headline} — ${turn.spec!.subheadline}\n\nKey highlights:\n${turn.spec!.valuePoints
                                        .map((v) => `• ${v}`)
                                        .join('\n')}\n\nCTA: ${turn.spec!.ctaText}`,
                                      platform: mapPresetToSocialPlatform(turn.platformPreset),
                                      imageUrl: turn.previewDataUrl!,
                                    })
                                  }
                                >
                                  <Share2 className="h-3.5 w-3.5" />
                                  <span>Use in Social Content</span>
                                </Button>

                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={generating}
                                  onClick={() =>
                                    runGeneration({
                                      prompt: turn.prompt,
                                      category: turn.category,
                                      platformPreset: turn.platformPreset,
                                      aspectRatio: turn.aspectRatio,
                                      visualStyle: turn.visualStyle,
                                      renderMode: turn.renderMode,
                                      includeLogo: turn.includeLogo,
                                      diagnosisId: turn.diagnosisId,
                                    })
                                  }
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  <span>Regenerate</span>
                                </Button>

                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    setEditingTurnId(isEditing ? null : turn.id)
                                  }
                                >
                                  <SlidersHorizontal className="h-3.5 w-3.5" />
                                  <span>{isEditing ? 'Hide Adjustments' : 'Adjust Copy & Style'}</span>
                                </Button>
                              </div>
                            )}

                            {/* Inline Copy & Layout Adjustments Panel */}
                            {isEditing && turn.status === 'done' && turn.spec && (
                              <Card padding="sm" className="max-w-xl space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                                    Live Copy & Style Adjustments
                                  </p>
                                  <div className="flex items-center gap-3">
                                    <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={turn.renderMode === 'clean_artwork'}
                                        onChange={(e) =>
                                          void handleUpdateTurnSpec(turn.id, (prev) => ({
                                            ...prev,
                                            renderMode: e.target.checked
                                              ? 'clean_artwork'
                                              : 'flyer_with_copy',
                                          }))
                                        }
                                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                      />
                                      <span>Pure Artwork Only</span>
                                    </label>
                                    <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={turn.includeLogo}
                                        onChange={(e) =>
                                          void handleUpdateTurnSpec(turn.id, (prev) => ({
                                            ...prev,
                                            includeLogo: e.target.checked,
                                          }))
                                        }
                                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                      />
                                      <span>Show Brand Logo</span>
                                    </label>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <Input
                                    label="Headline"
                                    value={turn.spec.headline}
                                    onChange={(e) =>
                                      void handleUpdateTurnSpec(turn.id, (prev) => ({
                                        ...prev,
                                        spec: { ...prev.spec!, headline: e.target.value },
                                      }))
                                    }
                                  />
                                  <Input
                                    label="CTA Button Text"
                                    value={turn.spec.ctaText}
                                    onChange={(e) =>
                                      void handleUpdateTurnSpec(turn.id, (prev) => ({
                                        ...prev,
                                        spec: { ...prev.spec!, ctaText: e.target.value },
                                      }))
                                    }
                                  />
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <Input
                                    label="Subheadline"
                                    value={turn.spec.subheadline}
                                    onChange={(e) =>
                                      void handleUpdateTurnSpec(turn.id, (prev) => ({
                                        ...prev,
                                        spec: { ...prev.spec!, subheadline: e.target.value },
                                      }))
                                    }
                                  />
                                  <Select
                                    label="Layout Style"
                                    value={turn.spec.layoutStyle}
                                    onChange={(e) =>
                                      void handleUpdateTurnSpec(turn.id, (prev) => ({
                                        ...prev,
                                        spec: {
                                          ...prev.spec!,
                                          layoutStyle: e.target.value as VisualConceptSpec['layoutStyle'],
                                        },
                                      }))
                                    }
                                    options={[
                                      { value: 'executive_split', label: 'Executive Midnight Gradient' },
                                      { value: 'bold_promo', label: 'Bold Promo Accent Bar' },
                                      { value: 'minimal_editorial', label: 'Clean Editorial Light' },
                                    ]}
                                  />
                                </div>
                              </Card>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={streamEndRef} />
            </div>
          )}

          {/* Floating ChatGPT / Gemini Style Prompt Composer */}
          <form
            onSubmit={handleSubmitForm}
            className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 dark:border-slate-700/90 bg-white/95 dark:bg-[#0D1424]/95 backdrop-blur-md shadow-lg p-3 sm:p-4 space-y-3"
          >
            <textarea
              ref={promptInputRef}
              rows={2}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              onKeyDown={handlePromptKeyDown}
              placeholder="Describe the flyer, promo banner, or visual you want to generate..."
              aria-label="Image generation prompt"
              className="w-full resize-none bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/90">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Visual Category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as VisualCategory)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  {VISUAL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Platform Preset"
                  value={platformPreset}
                  onChange={(e) => setPlatformPreset(e.target.value as VisualPlatformPreset)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  {PLATFORM_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Aspect Ratio"
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as VisualAspectRatio)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 font-mono text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  {(Object.keys(ASPECT_DIMENSIONS) as VisualAspectRatio[]).map((ratio) => (
                    <option key={ratio} value={ratio}>
                      {ASPECT_DIMENSIONS[ratio].shortLabel}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Visual Style"
                  value={visualStyle}
                  onChange={(e) => setVisualStyle(e.target.value as VisualArtStyle)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  {VISUAL_STYLE_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Composition Mode"
                  value={renderMode}
                  onChange={(e) => setRenderMode(e.target.value as VisualRenderMode)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  {RENDER_MODE_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  aria-pressed={includeLogo}
                  onClick={() => setIncludeLogo((v) => !v)}
                  className={`h-9 inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    includeLogo
                      ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <span>{includeLogo ? 'Logo On' : 'Logo Off'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                {turns.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={generating}
                    onClick={() => {
                      setTurns([]);
                      setEditingTurnId(null);
                    }}
                  >
                    New Canvas
                  </Button>
                )}

                <button
                  type="submit"
                  disabled={generating || !userPrompt.trim()}
                  aria-label={generating ? 'Generating image' : 'Generate visual'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                >
                  {generating ? (
                    <span
                      className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowUp className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {tab === 'brandkit' && (
        <Card className="space-y-5 max-w-3xl">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <Palette className="h-4 w-4 text-blue-500" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Brand Identity Kit
            </h2>
          </div>

          <form onSubmit={handleSaveBrandKit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Brand Display Name"
                value={kitForm.brandName}
                onChange={(e) => setKitForm({ ...kitForm, brandName: e.target.value })}
                placeholder="Acme Advisory"
              />
              <Input
                label="Brand Tagline"
                value={kitForm.tagline}
                onChange={(e) => setKitForm({ ...kitForm, tagline: e.target.value })}
                placeholder="Precision Growth for Modern Teams"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Primary Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={kitForm.primaryColor}
                    onChange={(e) => setKitForm({ ...kitForm, primaryColor: e.target.value })}
                    className="h-9 w-12 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                  />
                  <span className="font-mono text-xs">{kitForm.primaryColor}</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Background / Secondary
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={kitForm.secondaryColor}
                    onChange={(e) => setKitForm({ ...kitForm, secondaryColor: e.target.value })}
                    className="h-9 w-12 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                  />
                  <span className="font-mono text-xs">{kitForm.secondaryColor}</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Accent / CTA Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={kitForm.accentColor}
                    onChange={(e) => setKitForm({ ...kitForm, accentColor: e.target.value })}
                    className="h-9 w-12 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                  />
                  <span className="font-mono text-xs">{kitForm.accentColor}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Visual Style Preference"
                value={kitForm.stylePreference}
                onChange={(e) => setKitForm({ ...kitForm, stylePreference: e.target.value })}
              />
              <Input
                label="Flyer Contact Line (Website / Phone / Handle)"
                value={kitForm.contactInfo}
                onChange={(e) => setKitForm({ ...kitForm, contactInfo: e.target.value })}
                placeholder="hello@company.com · +234 800 000 0000"
              />
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Brand Logo (PNG / JPG / WEBP, max 2.5 MB)
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {brandKit?.logoDataUrl && (
                  <img
                    src={brandKit.logoDataUrl}
                    alt="Brand logo"
                    className="h-12 w-12 rounded-lg object-contain border border-slate-200 dark:border-slate-700 bg-white p-1"
                  />
                )}
                <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs cursor-pointer hover:border-blue-500">
                  <Upload className="h-3.5 w-3.5 text-blue-500" />
                  <span>{brandKit?.logoDataUrl ? 'Replace Logo' : 'Upload Logo'}</span>
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                    onChange={handleLogoUpload}
                    className="sr-only"
                  />
                </label>
                {brandKit?.logoDataUrl && (
                  <Button type="button" size="sm" variant="ghost" onClick={handleClearLogo}>
                    Clear Logo
                  </Button>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" loading={savingKit}>
                <CheckCircle2 className="h-4 w-4" />
                <span>Save Brand Kit</span>
              </Button>
            </div>
          </form>
        </Card>
      )}

      {tab === 'library' && (
        <div className="space-y-4">
          {visuals.length === 0 ? (
            <EmptyState
              title="No saved visuals yet"
              description="Generate a visual in the Image Studio tab and click Save to Library to keep it here."
              action={
                <Button size="sm" onClick={() => setTab('studio')}>
                  Create First Visual
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {visuals.map((v) => (
                <Card key={v.id} className="space-y-3 flex flex-col justify-between">
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxImage({
                          src: v.imageDataUrl,
                          title: v.headline || v.category,
                          subtitle: `${v.platformPreset} · ${v.aspectRatio}`,
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#070B14] overflow-hidden flex items-center justify-center p-2 cursor-zoom-in"
                    >
                      <img
                        src={v.imageDataUrl}
                        alt={v.headline || v.category}
                        className="max-h-56 w-auto rounded object-contain"
                      />
                    </button>
                    <div>
                      <p className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {v.headline || v.category}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {v.platformPreset} · {v.aspectRatio} ·{' '}
                        {new Date(v.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownloadPng(v.imageDataUrl, v.headline || v.category)}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>PNG</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          onSendToSocial({
                            title: v.headline || v.category,
                            topic: v.refinedPrompt || v.userPrompt,
                            platform: mapPresetToSocialPlatform(v.platformPreset),
                            imageUrl: v.imageDataUrl,
                          })
                        }
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Social</span>
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Delete visual"
                      onClick={() => handleDeleteVisual(v.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Image Lightbox (ChatGPT / Gemini inspect view) */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 backdrop-blur-md p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.title}
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="flex items-center justify-between gap-4 pb-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold truncate">{lightboxImage.title}</p>
              {lightboxImage.subtitle && (
                <p className="font-mono text-xs text-slate-400">{lightboxImage.subtitle}</p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleDownloadPng(lightboxImage.src, lightboxImage.title)}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download PNG</span>
              </Button>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image preview"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 flex items-center justify-center min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              className="max-h-full max-w-full rounded-xl object-contain shadow-2xl border border-slate-800"
            />
          </div>
        </div>
      )}
    </div>
  );
};
