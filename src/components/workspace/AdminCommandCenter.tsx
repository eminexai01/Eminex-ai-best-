import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Edit2,
  ExternalLink,
  FileAudio,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { SUPPORTED_COUNTRIES, SUPPORTED_LANGUAGES } from '../../shared/entitlements.ts';
import type {
  LanguageCode,
  SiteAsset,
  SiteAssetCategory,
  SiteAssetVisibility,
  SiteConfig,
  TaxNewsReport,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  Input,
  LoadingSkeleton,
  Modal,
  Select,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

const CATEGORY_OPTIONS: Array<{ value: SiteAssetCategory; label: string }> = [
  { value: 'hero_banner', label: 'Hero Banner' },
  { value: 'logo', label: 'Logo / Brand Mark' },
  { value: 'gallery', label: 'Website Gallery Image' },
  { value: 'audio', label: 'Audio / Voice Clip' },
  { value: 'document', label: 'Document / PDF / Deck' },
  { value: 'knowledge', label: 'Knowledge / Training File' },
  { value: 'config', label: 'Data / JSON / Config' },
  { value: 'general', label: 'General Asset' },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function renderAssetIcon(mime: string) {
  if (mime.startsWith('image/')) return <ImageIcon className="h-4 w-4 text-blue-500" />;
  if (mime.startsWith('audio/')) return <FileAudio className="h-4 w-4 text-emerald-500" />;
  if (mime.startsWith('video/')) return <Film className="h-4 w-4 text-purple-500" />;
  return <FileText className="h-4 w-4 text-amber-500" />;
}

export const SiteControlPanel: React.FC<{ onConfigSaved?: (config: SiteConfig) => void }> = ({
  onConfigSaved,
}) => {
  const { notify } = useToast();
  const [config, setConfig] = useState<SiteConfig | null>(null);
  const [assets, setAssets] = useState<SiteAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [taxLookupCountry, setTaxLookupCountry] = useState('NG');
  const [researchingTax, setResearchingTax] = useState(false);
  const [taxNewsReport, setTaxNewsReport] = useState<TaxNewsReport | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, assetRes] = await Promise.all([
        apiRequest<{ config: SiteConfig }>('/api/admin/site/config'),
        apiRequest<{ assets: SiteAsset[] }>('/api/admin/assets?visibility=public'),
      ]);
      setConfig(cfgRes.config);
      if (cfgRes.config?.taxCountry) {
        setTaxLookupCountry(cfgRes.config.taxCountry);
      }
      setAssets(assetRes.assets || []);
    } catch (err: any) {
      notify(err?.message || 'Unable to load website settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleResearchLatestTax = async (applyImmediately = false) => {
    setResearchingTax(true);
    try {
      const res = await apiRequest<{ report: TaxNewsReport; config?: SiteConfig }>(
        '/api/admin/tax/research-latest',
        {
          method: 'POST',
          body: JSON.stringify({
            country: taxLookupCountry,
            applyToConfig: applyImmediately,
          }),
          timeoutMs: 40_000,
        }
      );
      setTaxNewsReport(res.report);
      if (res.config) {
        setConfig(res.config);
        onConfigSaved?.(res.config);
        notify(
          `Applied ${res.config.taxRatePercent}% (${res.config.taxLabel}) from latest tax news.`,
          'success'
        );
      } else {
        notify(`Loaded latest tax news for ${res.report.countryName}.`, 'info');
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to fetch latest tax news right now.', 'error');
    } finally {
      setResearchingTax(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ config: SiteConfig }>('/api/admin/site/config', {
        method: 'PATCH',
        body: JSON.stringify(config),
      });
      setConfig(res.config);
      onConfigSaved?.(res.config);
      notify('Website configuration saved and published.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save website configuration.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !config) return <LoadingSkeleton rows={6} />;

  const publicImages = assets.filter((a) => a.mimeType.startsWith('image/'));

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Shield className="h-4 w-4 text-blue-500" />
              <span>Website Branding & Landing Page Controls</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Update your live landing page copy, branding, logo, and hero banner from one place.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <Globe className="h-3 w-3" />
            All {SUPPORTED_LANGUAGES.length} Languages Unlocked for Admin
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input
            label="Website / Brand Name"
            value={config.siteName}
            onChange={(e) => setConfig({ ...config, siteName: e.target.value })}
            placeholder="Eminex AI"
          />
          <Input
            label="Brand Tagline"
            value={config.tagline}
            onChange={(e) => setConfig({ ...config, tagline: e.target.value })}
            placeholder="Your AI Business Partner"
          />
          <Input
            label="Support Email"
            type="email"
            value={config.supportEmail}
            onChange={(e) => setConfig({ ...config, supportEmail: e.target.value })}
            placeholder="support@yourdomain.com"
          />
          <Select
            label="Default Website Language"
            value={config.defaultLanguage}
            onChange={(e) => setConfig({ ...config, defaultLanguage: e.target.value as LanguageCode })}
            options={SUPPORTED_LANGUAGES.map((l) => ({
              value: l.code,
              label: `${l.nativeName} (${l.name})`,
            }))}
          />
        </div>

        <Input
          label="Hero Headline"
          value={config.heroHeadline}
          onChange={(e) => setConfig({ ...config, heroHeadline: e.target.value })}
        />
        <TextArea
          label="Hero Subheadline"
          rows={3}
          value={config.heroSubheadline}
          onChange={(e) => setConfig({ ...config, heroSubheadline: e.target.value })}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Input
              label="Custom Logo URL (optional)"
              value={config.logoUrl}
              onChange={(e) => setConfig({ ...config, logoUrl: e.target.value })}
              placeholder="/api/site/assets/.../file or https://..."
            />
            {publicImages.length > 0 && (
              <Select
                label="Or pick an uploaded logo"
                value=""
                onChange={(e) => e.target.value && setConfig({ ...config, logoUrl: e.target.value })}
                options={[
                  { value: '', label: 'Select from Uploads...' },
                  ...publicImages.map((img) => ({ value: img.url, label: img.title })),
                ]}
              />
            )}
          </div>
          <div className="space-y-1.5">
            <Input
              label="Custom Hero Banner URL (optional)"
              value={config.heroBannerUrl}
              onChange={(e) => setConfig({ ...config, heroBannerUrl: e.target.value })}
              placeholder="/api/site/assets/.../file or https://..."
            />
            {publicImages.length > 0 && (
              <Select
                label="Or pick an uploaded hero image"
                value=""
                onChange={(e) => e.target.value && setConfig({ ...config, heroBannerUrl: e.target.value })}
                options={[
                  { value: '', label: 'Select from Uploads...' },
                  ...publicImages.map((img) => ({ value: img.url, label: img.title })),
                ]}
              />
            )}
          </div>
        </div>

        <Input
          label="Footer Note (optional)"
          value={config.footerNote}
          onChange={(e) => setConfig({ ...config, footerNote: e.target.value })}
          placeholder="Optional custom note shown in website footer"
        />
      </Card>

      <Card className="p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-blue-500" />
          <span>Announcement Banner, Maintenance & Global AI Instructions</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={config.announcementEnabled}
                onChange={(e) => setConfig({ ...config, announcementEnabled: e.target.checked })}
              />
              <span>Show Site-Wide Announcement Banner</span>
            </label>
            <Input
              label="Announcement Text"
              value={config.announcementText}
              onChange={(e) => setConfig({ ...config, announcementText: e.target.value })}
              placeholder="e.g. Welcome to Eminex AI — voice chat now supports 9 languages!"
            />
            <Select
              label="Banner Style"
              value={config.announcementTone}
              onChange={(e) =>
                setConfig({
                  ...config,
                  announcementTone: e.target.value as 'info' | 'success' | 'warning',
                })
              }
              options={[
                { value: 'info', label: 'Info (Blue)' },
                { value: 'success', label: 'Success (Green)' },
                { value: 'warning', label: 'Notice (Amber)' },
              ]}
            />
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={config.maintenanceMode}
                onChange={(e) => setConfig({ ...config, maintenanceMode: e.target.checked })}
              />
              <span>Enable Maintenance Notice</span>
            </label>
            <TextArea
              label="Maintenance Message"
              rows={3}
              value={config.maintenanceMessage}
              onChange={(e) => setConfig({ ...config, maintenanceMessage: e.target.value })}
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={config.taxEnabled !== false}
                onChange={(e) => setConfig({ ...config, taxEnabled: e.target.checked })}
              />
              <span>Apply Transaction Tax &amp; VAT on Every Checkout</span>
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Added transparently alongside Flutterwave processing fees
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Tax Label"
              value={config.taxLabel ?? 'Transaction Tax & VAT'}
              onChange={(e) => setConfig({ ...config, taxLabel: e.target.value })}
              placeholder="Transaction Tax & VAT"
            />
            <Input
              label="Tax Rate (%)"
              type="number"
              min={0}
              max={30}
              step={0.1}
              disabled={config.taxEnabled === false}
              value={String(config.taxRatePercent ?? 7.5)}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                setConfig({
                  ...config,
                  taxRatePercent: Number.isFinite(parsed) ? Math.min(30, Math.max(0, parsed)) : 0,
                });
              }}
            />
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <Select
                  label="Verify Current Tax Rate From Latest News (No API Key Env Needed)"
                  value={taxLookupCountry}
                  onChange={(e) => setTaxLookupCountry(e.target.value)}
                  options={SUPPORTED_COUNTRIES.map((c) => ({
                    value: c.code,
                    label: `${c.name} (${c.code})`,
                  }))}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={researchingTax}
                onClick={() => handleResearchLatestTax(false)}
              >
                <Search className="h-3.5 w-3.5" />
                <span>Check Latest Tax News</span>
              </Button>
              <Button
                type="button"
                size="sm"
                loading={researchingTax}
                onClick={() => handleResearchLatestTax(true)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Check &amp; Apply Rate</span>
              </Button>
            </div>

            {config.taxNewsSummary && !taxNewsReport && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Last news check ({config.taxCountry || 'NG'}): {config.taxNewsSummary}
              </p>
            )}

            {taxNewsReport && (
              <div className="rounded-lg border border-blue-500/25 bg-blue-600/5 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {taxNewsReport.countryName} — {taxNewsReport.effectiveStatus}
                  </span>
                  {taxNewsReport.recommendedRatePercent !== null && (
                    <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                      Detected Rate: {taxNewsReport.recommendedRatePercent}%
                    </span>
                  )}
                </div>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {taxNewsReport.summary}
                </p>
                {taxNewsReport.headlines.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Live Tax News Headlines
                    </p>
                    <ul className="space-y-1">
                      {taxNewsReport.headlines.slice(0, 3).map((h, idx) => (
                        <li key={idx} className="text-[11px] flex items-start gap-1.5">
                          <ExternalLink className="h-3 w-3 mt-0.5 shrink-0 text-blue-500" />
                          <a
                            href={h.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {h.title}
                          </a>
                          <span className="text-slate-400 shrink-0">({h.source})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {taxNewsReport.recommendedRatePercent !== null && (
                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setConfig({
                          ...config,
                          taxEnabled: true,
                          taxRatePercent: taxNewsReport.recommendedRatePercent!,
                          taxLabel: taxNewsReport.recommendedTaxLabel || config.taxLabel,
                          taxCountry: taxNewsReport.country,
                          taxNewsSummary: taxNewsReport.summary.slice(0, 600),
                          taxNewsCheckedAt: taxNewsReport.checkedAt,
                        })
                      }
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Use {taxNewsReport.recommendedRatePercent}% in Form</span>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <TextArea
          label="Global AI Behavior Instructions (Applies to Eminex AI across all conversations)"
          rows={4}
          value={config.aiGlobalDirective}
          onChange={(e) => setConfig({ ...config, aiGlobalDirective: e.target.value })}
          placeholder="Optional guidance for how Eminex AI should advise, greet, or emphasize key offers, tone, or rules across the entire platform."
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {config.updatedByEmail
              ? `Last updated by ${config.updatedByEmail} · ${new Date(config.updatedAt).toLocaleString()}`
              : 'Ready to save website updates'}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reload</span>
            </Button>
            <Button type="submit" loading={saving}>
              <Check className="h-3.5 w-3.5" />
              <span>Save Website Settings</span>
            </Button>
          </div>
        </div>
      </Card>
    </form>
  );
};

export const WebsiteUploadsPanel: React.FC<{ onAssetApplied?: () => void }> = ({ onAssetApplied }) => {
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [assets, setAssets] = useState<SiteAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Upload options
  const [uploadCategory, setUploadCategory] = useState<SiteAssetCategory>('gallery');
  const [uploadVisibility, setUploadVisibility] = useState<SiteAssetVisibility>('public');
  const [uploadDescription, setUploadDescription] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [visFilter, setVisFilter] = useState('all');

  // Edit modal
  const [editing, setEditing] = useState<SiteAsset | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (catFilter !== 'all') params.set('category', catFilter);
      if (visFilter !== 'all') params.set('visibility', visFilter);
      if (search.trim()) params.set('q', search.trim());
      const res = await apiRequest<{ assets: SiteAsset[] }>(
        `/api/admin/assets?${params.toString()}`
      );
      setAssets(res.assets || []);
    } catch (err: any) {
      notify(err?.message || 'Unable to load website uploads.', 'error');
    } finally {
      setLoading(false);
    }
  }, [catFilter, notify, search, visFilter]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets]);

  const handleFilesUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const MAX_FILES = 12;
    if (files.length > MAX_FILES) {
      notify(`Please upload up to ${MAX_FILES} files per batch.`, 'info');
      return;
    }

    setUploading(true);
    try {
      const prepared: Array<{
        originalName: string;
        mimeType: string;
        dataBase64: string;
        category: SiteAssetCategory;
        visibility: SiteAssetVisibility;
        description: string;
      }> = [];

      for (const file of files) {
        if (file.size > 15 * 1024 * 1024) {
          notify(`"${file.name}" exceeds the 15 MB limit and was skipped.`, 'error');
          continue;
        }
        const dataBase64 = await readFileAsDataUrl(file);
        prepared.push({
          originalName: file.name,
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
          category: uploadCategory,
          visibility: uploadVisibility,
          description: uploadDescription.trim(),
        });
      }

      if (prepared.length === 0) return;

      const res = await apiRequest<{
        assets: SiteAsset[];
        errors: Array<{ name: string; error: string }>;
      }>('/api/admin/assets', {
        method: 'POST',
        body: JSON.stringify({ files: prepared }),
        timeoutMs: 90_000,
      });

      if (res.assets.length > 0) {
        setAssets((prev) => [...res.assets, ...prev]);
        setUploadDescription('');
        notify(`Uploaded ${res.assets.length} file(s) to the website library.`, 'success');
      }
      if (res.errors?.length > 0) {
        res.errors.forEach((e) => notify(`${e.name}: ${e.error}`, 'error'));
      }
    } catch (err: any) {
      notify(err?.message || 'Upload failed. Please check file sizes and types.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleCopyUrl = async (asset: SiteAsset) => {
    try {
      const fullUrl = `${window.location.origin}${asset.url}`;
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(asset.id);
      setTimeout(() => setCopiedId(null), 1800);
      notify('Asset URL copied to clipboard.', 'success');
    } catch {
      notify(`Asset path: ${asset.url}`, 'info');
    }
  };

  const handleApplyToSite = async (asset: SiteAsset, target: 'heroBannerUrl' | 'logoUrl') => {
    if (asset.visibility !== 'public') {
      notify('Make this asset Public first before using it on the website.', 'info');
      return;
    }
    try {
      await apiRequest('/api/admin/site/config', {
        method: 'PATCH',
        body: JSON.stringify({ [target]: asset.url }),
      });
      onAssetApplied?.();
      notify(
        target === 'heroBannerUrl'
          ? 'Applied as the website Hero Banner.'
          : 'Applied as the website Logo.',
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to apply asset to site.', 'error');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      const res = await apiRequest<{ asset: SiteAsset }>(`/api/admin/assets/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editing.title,
          description: editing.description,
          category: editing.category,
          visibility: editing.visibility,
        }),
      });
      setAssets((prev) => prev.map((a) => (a.id === res.asset.id ? res.asset : a)));
      setEditing(null);
      notify('Asset details updated.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update asset.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (asset: SiteAsset) => {
    try {
      await apiRequest(`/api/admin/assets/${asset.id}`, { method: 'DELETE' });
      setAssets((prev) => prev.filter((a) => a.id !== asset.id));
      notify(`Removed "${asset.title}".`, 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete asset.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Upload className="h-4 w-4 text-blue-500" />
            <span>Multi-File Website Upload Library</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Upload images, logos, hero banners, audio clips, videos, PDFs, Office documents, TXT, CSV, JSON, or ZIP packs (up to 12 files per batch, 15 MB each).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Select
            label="Category"
            value={uploadCategory}
            onChange={(e) => setUploadCategory(e.target.value as SiteAssetCategory)}
            options={CATEGORY_OPTIONS}
          />
          <Select
            label="Visibility"
            value={uploadVisibility}
            onChange={(e) => setUploadVisibility(e.target.value as SiteAssetVisibility)}
            options={[
              { value: 'public', label: 'Public Website Asset' },
              { value: 'private', label: 'Private (Admin Only)' },
            ]}
          />
          <Input
            label="Note / Description (optional)"
            value={uploadDescription}
            onChange={(e) => setUploadDescription(e.target.value)}
            placeholder="Where this asset will be used"
          />
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) handleFilesUpload(e.dataTransfer.files);
          }}
          className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
            dragActive
              ? 'border-blue-500 bg-blue-500/10'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,audio/*,video/mp4,video/webm,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md,.json,.zip"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) handleFilesUpload(e.target.files);
              e.target.value = '';
            }}
          />
          <Upload className="h-7 w-7 mx-auto text-blue-500 mb-2" />
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Drag and drop multiple files here, or choose files from your phone or computer
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            PNG, JPG, WebP, GIF, MP3, WAV, M4A, MP4, PDF, DOCX, XLSX, PPTX, TXT, CSV, MD, JSON, ZIP
          </p>
          <div className="mt-3">
            <Button
              type="button"
              loading={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploading ? 'Uploading files...' : 'Select Files to Upload'}</span>
            </Button>
          </div>
        </div>
      </Card>

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-end gap-3 justify-between">
          <div className="flex flex-wrap items-end gap-2 flex-1">
            <div className="min-w-[190px] flex-1">
              <Input
                label="Search Uploads"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title or filename..."
              />
            </div>
            <Select
              label="Category"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              options={[{ value: 'all', label: 'All Categories' }, ...CATEGORY_OPTIONS]}
            />
            <Select
              label="Visibility"
              value={visFilter}
              onChange={(e) => setVisFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'public', label: 'Public' },
                { value: 'private', label: 'Private' },
              ]}
            />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={loadAssets}>
            <Search className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>
        </div>

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : assets.length === 0 ? (
          <EmptyState
            title="No uploaded files yet"
            description="Upload logos, hero banners, audio clips, PDFs, or brand materials above to manage every file for Eminex AI."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {assets.map((asset) => {
              const isImage = asset.mimeType.startsWith('image/');
              const isAudio = asset.mimeType.startsWith('audio/');
              return (
                <div
                  key={asset.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] overflow-hidden flex flex-col"
                >
                  {isImage ? (
                    <div className="h-36 bg-slate-100 dark:bg-slate-900 overflow-hidden flex items-center justify-center">
                      <img
                        src={asset.url}
                        alt={asset.title}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    </div>
                  ) : isAudio ? (
                    <div className="p-3 bg-slate-50 dark:bg-slate-900/60 flex flex-col gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                        {renderAssetIcon(asset.mimeType)}
                        <span className="truncate">{asset.originalName}</span>
                      </div>
                      <audio controls preload="none" src={asset.url} className="w-full h-8" />
                    </div>
                  ) : (
                    <div className="h-20 px-4 bg-slate-50 dark:bg-slate-900/60 flex items-center gap-2.5">
                      {renderAssetIcon(asset.mimeType)}
                      <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                        {asset.originalName}
                      </span>
                    </div>
                  )}

                  <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {asset.title}
                        </p>
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium shrink-0 ${
                            asset.visibility === 'public'
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {asset.visibility === 'public' ? (
                            <Globe className="h-2.5 w-2.5" />
                          ) : (
                            <Lock className="h-2.5 w-2.5" />
                          )}
                          {asset.visibility}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {CATEGORY_OPTIONS.find((c) => c.value === asset.category)?.label || asset.category}{' '}
                        · {formatBytes(asset.sizeBytes)}
                      </p>
                      {asset.description && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                          {asset.description}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5 pt-1">
                      {isImage && asset.visibility === 'public' && (
                        <div className="flex gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => handleApplyToSite(asset, 'heroBannerUrl')}
                            className="flex-1 text-[10px]"
                          >
                            Set as Hero
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => handleApplyToSite(asset, 'logoUrl')}
                            className="flex-1 text-[10px]"
                          >
                            Set as Logo
                          </Button>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopyUrl(asset)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
                            title="Copy URL"
                          >
                            {copiedId === asset.id ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>Copy URL</span>
                          </button>
                          <a
                            href={asset.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:border-blue-500"
                            title="Open file"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditing(asset)}
                            className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                            title="Edit details"
                          >
                            <Edit2 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(asset)}
                            className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 p-1 text-rose-500 hover:border-rose-500 cursor-pointer"
                            title="Delete asset"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit Uploaded Asset"
        subtitle="Update asset label, website category, or public/private visibility."
      >
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <Input
              label="Title"
              value={editing.title}
              onChange={(e) => setEditing({ ...editing, title: e.target.value })}
              required
            />
            <TextArea
              label="Description"
              rows={2}
              value={editing.description}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Category"
                value={editing.category}
                onChange={(e) =>
                  setEditing({ ...editing, category: e.target.value as SiteAssetCategory })
                }
                options={CATEGORY_OPTIONS}
              />
              <Select
                label="Visibility"
                value={editing.visibility}
                onChange={(e) =>
                  setEditing({ ...editing, visibility: e.target.value as SiteAssetVisibility })
                }
                options={[
                  { value: 'public', label: 'Public Website' },
                  { value: 'private', label: 'Private (Admin Only)' },
                ]}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingEdit}>
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
