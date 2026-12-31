import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  Copy,
  ExternalLink,
  Link2,
  Lock,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import type {
  KnowledgeItem,
  PublicUser,
  SocialAccountConnection,
  SocialAnalysisReport,
  SocialPlatform,
  SocialPostDraft,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  Input,
  MarkdownView,
  Modal,
  Select,
  Tabs,
  TextArea,
  useToast,
} from '../ui/DesignSystem.tsx';

interface PlatformStatusInfo {
  platform: SocialPlatform;
  configured: boolean;
  requiredEnvVars: string[];
  dashboardUrl: string;
  callbackUrl: string;
}

export interface SocialVisualHandoff {
  title: string;
  topic: string;
  platform: SocialPlatform;
  imageUrl?: string;
}

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
};

function buildDirectShareUrl(platform: SocialPlatform, title: string, content: string): string {
  const combined = title && !content.startsWith(title) ? `${title}\n\n${content}` : content;
  if (platform === 'x') {
    return `https://x.com/intent/tweet?text=${encodeURIComponent(combined.slice(0, 280))}`;
  }
  if (platform === 'linkedin') {
    return `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(combined.slice(0, 2500))}`;
  }
  if (platform === 'facebook') {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://eminex.ai';
    return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(origin)}&quote=${encodeURIComponent(combined.slice(0, 2000))}`;
  }
  return 'https://www.instagram.com/';
}

// =========================================================================
// 1. SOCIAL MEDIA INTELLIGENCE (OAUTH 2.0 + MANUAL PROFILE + ANALYSIS + CONTENT)
// =========================================================================
export const SocialIntelligenceView: React.FC<{
  user?: PublicUser;
  preloadedVisual?: SocialVisualHandoff | null;
  onPreloadedVisualConsumed?: () => void;
  onNavigate?: (section: string) => void;
  onUsageBump: (used: number) => void;
}> = ({ user, preloadedVisual, onPreloadedVisualConsumed, onNavigate, onUsageBump }) => {
  const { notify } = useToast();
  const [tab, setTab] = useState<'assistant' | 'calendar' | 'queue'>('assistant');

  const [connections, setConnections] = useState<SocialAccountConnection[]>([]);
  const [posts, setPosts] = useState<SocialPostDraft[]>([]);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // Direct profile & metrics modal (zero-key)
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualPlatform, setManualPlatform] = useState<SocialPlatform>('instagram');
  const [manualHandle, setManualHandle] = useState('');
  const [manualDisplayName, setManualDisplayName] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const [manualFollowers, setManualFollowers] = useState('');
  const [manualEngagement, setManualEngagement] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  // Update channel metrics modal
  const [metricsConn, setMetricsConn] = useState<SocialAccountConnection | null>(null);
  const [editFollowers, setEditFollowers] = useState('');
  const [editReach, setEditReach] = useState('');
  const [editEngagement, setEditEngagement] = useState('');
  const [savingMetrics, setSavingMetrics] = useState(false);

  // Social profile analysis modal
  const [analyzingConn, setAnalyzingConn] = useState<SocialAccountConnection | null>(null);
  const [analysisNotes, setAnalysisNotes] = useState('');
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [activeAnalysis, setActiveAnalysis] = useState<{
    connection: SocialAccountConnection;
    report: SocialAnalysisReport;
  } | null>(null);

  // Content Assistant state
  const [platform, setPlatform] = useState<SocialPlatform>('linkedin');
  const [goal, setGoal] = useState('Drive inbound consultations and brand authority');
  const [topic, setTopic] = useState('');
  const [tone, setTone] = useState('Executive & clear');
  const [generatingCopy, setGeneratingCopy] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftPurpose, setDraftPurpose] = useState('');
  const [hookIdeas, setHookIdeas] = useState<string[]>([]);
  const [attachedVisualUrl, setAttachedVisualUrl] = useState<string | null>(null);
  const [scheduledFor, setScheduledFor] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString().slice(0, 16)
  );
  const [savingPost, setSavingPost] = useState(false);

  // Calendar Builder state
  const [calPlatforms, setCalPlatforms] = useState<SocialPlatform[]>(['linkedin', 'instagram']);
  const [calAudience, setCalAudience] = useState('');
  const [calGoal, setCalGoal] = useState('');
  const [calFrequency, setCalFrequency] = useState('3 posts per week');
  const [calDays, setCalDays] = useState(7);
  const [generatingCal, setGeneratingCal] = useState(false);

  const loadSocial = useCallback(() => {
    apiRequest<{ connections: SocialAccountConnection[]; platformStatus: PlatformStatusInfo[] }>(
      '/api/social/connections'
    )
      .then((res) => {
        setConnections(res.connections);
      })
      .catch(() => {});

    apiRequest<{ posts: SocialPostDraft[] }>('/api/social/posts')
      .then((res) => setPosts(res.posts))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadSocial();
  }, [loadSocial]);

  useEffect(() => {
    if (!preloadedVisual) return;
    setTab('assistant');
    setPlatform(preloadedVisual.platform);
    setDraftTitle(preloadedVisual.title);
    setTopic(preloadedVisual.topic);
    if (preloadedVisual.imageUrl) setAttachedVisualUrl(preloadedVisual.imageUrl);
    onPreloadedVisualConsumed?.();
  }, [preloadedVisual, onPreloadedVisualConsumed]);

  const openDirectConnect = (target: SocialPlatform) => {
    setManualPlatform(target);
    const existing = connections.find((c) => c.platform === target);
    setManualHandle(existing?.accountHandle || '');
    setManualDisplayName(existing?.displayName || '');
    setManualUrl(existing?.profileUrl || '');
    setManualFollowers(
      typeof existing?.followers === 'number' ? String(existing.followers) : ''
    );
    setManualEngagement(
      typeof existing?.engagementRatePct === 'number' ? String(existing.engagementRatePct) : ''
    );
    setManualModalOpen(true);
  };

  const handleNativeOrClipboardShare = async (
    targetPlatform: SocialPlatform,
    title: string,
    content: string
  ) => {
    const text = title && !content.startsWith(title) ? `${title}\n\n${content}` : content;
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Clipboard optional
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: title || PLATFORM_LABELS[targetPlatform], text });
        notify('Shared via device share sheet.', 'success');
        return;
      } catch {
        // User canceled native share or fallback to clipboard notice
      }
    }
    notify(`Caption copied for ${PLATFORM_LABELS[targetPlatform]}.`, 'info');
  };

  const generateCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;
    setGeneratingCopy(true);
    try {
      const res = await apiRequest<{
        generated: { title: string; content: string; purpose: string; hookIdeas: string[] };
        dailyAiUsed: number;
      }>('/api/social/content/generate', {
        method: 'POST',
        body: JSON.stringify({ platform, goal, topic, tone }),
        timeoutMs: 40_000,
      });
      setDraftTitle(res.generated.title);
      setDraftContent(res.generated.content);
      setDraftPurpose(res.generated.purpose);
      setHookIdeas(res.generated.hookIdeas || []);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      notify(err?.message || 'Unable to generate social content.', 'error');
    } finally {
      setGeneratingCopy(false);
    }
  };

  const saveOrSchedulePost = async (publishNow = false) => {
    if (!draftContent.trim()) return;
    setSavingPost(true);
    try {
      const res = await apiRequest<{ post: SocialPostDraft }>('/api/social/posts', {
        method: 'POST',
        body: JSON.stringify({
          platform,
          title: draftTitle || `${PLATFORM_LABELS[platform]} Post`,
          content: draftContent,
          purpose: draftPurpose,
          campaignGoal: goal,
          scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : undefined,
          publishNow,
        }),
      });
      setPosts((prev) => [res.post, ...prev]);
      notify(
        res.post.status === 'published'
          ? 'Published to connected social account.'
          : res.post.status === 'publish_failed'
          ? res.post.errorReason || 'Publish failed; saved to queue.'
          : 'Saved to Content Queue.',
        res.post.status === 'publish_failed' ? 'error' : 'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to save post.', 'error');
    } finally {
      setSavingPost(false);
    }
  };

  const generateCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingCal(true);
    try {
      const res = await apiRequest<{ posts: SocialPostDraft[]; dailyAiUsed: number }>(
        '/api/social/calendar/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            platforms: calPlatforms,
            audience: calAudience,
            goal: calGoal,
            frequency: calFrequency,
            daysCount: calDays,
          }),
          timeoutMs: 55_000,
        }
      );
      setPosts((prev) => [...res.posts, ...prev]);
      onUsageBump(res.dailyAiUsed);
      setTab('queue');
      notify(`Created ${res.posts.length} scheduled calendar posts.`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to generate content calendar.', 'error');
    } finally {
      setGeneratingCal(false);
    }
  };

  const handleAddManualProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualHandle.trim() && !manualUrl.trim()) return;
    setSavingManual(true);
    try {
      await apiRequest('/api/social/connections/manual', {
        method: 'POST',
        body: JSON.stringify({
          platform: manualPlatform,
          accountHandle: manualHandle,
          displayName: manualDisplayName || manualHandle,
          profileUrl: manualUrl,
          followers: manualFollowers.trim() ? Number(manualFollowers) : undefined,
          engagementRatePct: manualEngagement.trim() ? Number(manualEngagement) : undefined,
        }),
      });
      setManualModalOpen(false);
      setManualHandle('');
      setManualDisplayName('');
      setManualUrl('');
      setManualFollowers('');
      setManualEngagement('');
      loadSocial();
      notify(`Connected ${PLATFORM_LABELS[manualPlatform]} profile.`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save social profile.', 'error');
    } finally {
      setSavingManual(false);
    }
  };

  const handleUpdateChannelMetrics = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!metricsConn) return;
    setSavingMetrics(true);
    try {
      const res = await apiRequest<{ connection: SocialAccountConnection }>(
        `/api/social/connections/${metricsConn.id}/metrics`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            followers: editFollowers.trim() ? Number(editFollowers) : null,
            reach: editReach.trim() ? Number(editReach) : null,
            engagementRatePct: editEngagement.trim() ? Number(editEngagement) : null,
          }),
        }
      );
      setConnections((prev) => prev.map((x) => (x.id === metricsConn.id ? res.connection : x)));
      setMetricsConn(null);
      notify('Channel metrics updated.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update channel metrics.', 'error');
    } finally {
      setSavingMetrics(false);
    }
  };

  const runSocialAnalysis = async (conn: SocialAccountConnection, notes = '') => {
    setRunningAnalysis(true);
    try {
      const res = await apiRequest<{
        connection: SocialAccountConnection;
        analysis: SocialAnalysisReport;
        dailyAiUsed: number;
      }>(`/api/social/connections/${conn.id}/analyze`, {
        method: 'POST',
        body: JSON.stringify({ userNotes: notes }),
        timeoutMs: 45_000,
      });
      setConnections((prev) => prev.map((x) => (x.id === conn.id ? res.connection : x)));
      setActiveAnalysis({ connection: res.connection, report: res.analysis });
      setAnalyzingConn(null);
      setAnalysisNotes('');
      onUsageBump(res.dailyAiUsed);
      notify('Social profile analysis completed.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to analyze social profile.', 'error');
    } finally {
      setRunningAnalysis(false);
    }
  };

  const connectedForActivePlatform = connections.some(
    (c) => c.platform === platform && c.status === 'connected'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Social Media Intelligence & Content Engine
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Link your social channels directly by handle and metrics (no developer API keys required), analyze positioning, and launch posts directly to your feeds.
          </p>
        </div>
        <Tabs
          tabs={[
            { id: 'assistant', label: 'AI Content Assistant' },
            { id: 'calendar', label: 'Content Calendar' },
            { id: 'queue', label: `Queue (${posts.length})` },
          ]}
          activeTab={tab}
          onChange={(id) => setTab(id as any)}
        />
      </div>

      {/* Zero-Key Social Connection Strip */}
      <Card className="border-blue-500/20 bg-blue-600/5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Connect Your Social Channels (Zero-Key Direct Mode)
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Add your public social handle, URL, and current metrics directly — no Meta, LinkedIn, or X API keys or passwords needed. Draft with AI and launch posts in one click.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
            <span className="inline-flex items-center gap-1 font-mono text-slate-600 dark:text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              Account: {user?.email || 'Authenticated'}
            </span>
            {user?.verifiedPhone ? (
              <span className="inline-flex items-center gap-1 font-mono text-emerald-600 dark:text-emerald-300">
                <Phone className="h-3 w-3" />
                Verified Phone: {user.verifiedPhone}
              </span>
            ) : (
              onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Phone className="h-3 w-3" />
                  <span>Optional: Verify phone identity in Settings</span>
                </button>
              )
            )}
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => openDirectConnect('instagram')}>
          <Plus className="h-3.5 w-3.5" />
          <span>Link Social Channel</span>
        </Button>
      </Card>

      {/* Connected Social Accounts Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {(['facebook', 'instagram', 'linkedin', 'x'] as SocialPlatform[]).map((p) => {
          const conn = connections.find((c) => c.platform === p && c.status === 'connected');
          return (
            <Card key={p} padding="sm" className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  {PLATFORM_LABELS[p]}
                </span>
                <span
                  className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                    conn
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  {conn ? 'Linked' : 'Ready'}
                </span>
              </div>

              {conn ? (
                <div className="space-y-2 text-xs">
                  <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {conn.displayName} (@{conn.accountHandle})
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    Followers: {typeof conn.followers === 'number' ? conn.followers.toLocaleString() : 'Add count'}
                    {typeof conn.engagementRatePct === 'number' ? ` · ${conn.engagementRatePct}% eng.` : ''}
                  </p>
                  {conn.syncNote && (
                    <p className="text-[11px] text-slate-500 line-clamp-2">{conn.syncNote}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {conn.verificationMethod !== 'manual_handle' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={syncingId === conn.id}
                        onClick={async () => {
                          setSyncingId(conn.id);
                          try {
                            const r = await apiRequest<{ connection: SocialAccountConnection }>(
                              `/api/social/connections/${conn.id}/sync`,
                              { method: 'POST' }
                            );
                            setConnections((prev) =>
                              prev.map((x) => (x.id === conn.id ? r.connection : x))
                            );
                            notify('Channel stats synced.', 'info');
                          } catch (err: any) {
                            notify(err?.message || 'Unable to sync.', 'error');
                          } finally {
                            setSyncingId(null);
                          }
                        }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Sync</span>
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setMetricsConn(conn);
                          setEditFollowers(
                            typeof conn.followers === 'number' ? String(conn.followers) : ''
                          );
                          setEditReach(typeof conn.reach === 'number' ? String(conn.reach) : '');
                          setEditEngagement(
                            typeof conn.engagementRatePct === 'number'
                              ? String(conn.engagementRatePct)
                              : ''
                          );
                        }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Update Stats</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (conn.latestAnalysis) {
                          setActiveAnalysis({ connection: conn, report: conn.latestAnalysis });
                        } else {
                          setAnalyzingConn(conn);
                          setAnalysisNotes('');
                        }
                      }}
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{conn.latestAnalysis ? 'View Analysis' : 'Analyze'}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await apiRequest(`/api/social/connections/${conn.id}`, { method: 'DELETE' });
                        setConnections((prev) => prev.filter((x) => x.id !== conn.id));
                        notify('Disconnected account.', 'info');
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Link your handle &amp; optional metrics with zero API keys needed.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => openDirectConnect(p)}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Connect {PLATFORM_LABELS[p]}</span>
                  </Button>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {tab === 'assistant' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5">
            <form onSubmit={generateCopy} className="space-y-3.5">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Platform-Adapted AI Content Assistant
              </h2>
              <Select
                label="Target Platform"
                value={platform}
                onChange={(e) => setPlatform(e.target.value as SocialPlatform)}
                options={[
                  { value: 'linkedin', label: 'LinkedIn (B2B Authority)' },
                  { value: 'instagram', label: 'Instagram (Visual & Caption Hook)' },
                  { value: 'facebook', label: 'Facebook (Community & Offer)' },
                  { value: 'x', label: 'X / Twitter (Concise Takeaway)' },
                ]}
              />
              <Input
                label="Campaign Goal"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
              />
              <TextArea
                label="Topic, Offer, or Insight"
                rows={4}
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. Case study on how clear risk rules prevent beginner trading losses..."
              />
              <Input
                label="Tone Preference"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
              />
              <Button type="submit" className="w-full" loading={generatingCopy}>
                <Sparkles className="h-4 w-4" />
                <span>Generate Social Post</span>
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-7 space-y-4">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Editable Draft & Scheduling
            </h2>
            {attachedVisualUrl && (
              <div className="rounded-lg border border-blue-500/30 bg-blue-600/5 p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src={attachedVisualUrl}
                    alt="Attached visual creative"
                    className="h-14 w-14 rounded object-cover border border-slate-700"
                  />
                  <div className="text-xs">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Visual Asset Attached from Visual Studio
                    </p>
                    <p className="text-slate-500">Use Generate Social Post to write matching caption copy.</p>
                  </div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setAttachedVisualUrl(null)}>
                  Clear
                </Button>
              </div>
            )}
            <Input
              label="Post Title / Hook"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Generated or custom title..."
            />
            <TextArea
              label="Post Copy"
              rows={7}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder="Generated copy appears here ready for editing..."
            />
            {hookIdeas.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                <p className="font-semibold text-slate-900 dark:text-white">Alternative Hook Ideas</p>
                <ul className="list-disc ml-4 text-slate-600 dark:text-slate-300 space-y-0.5">
                  {hookIdeas.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
              <div className="w-full sm:w-56">
                <Input
                  label="Schedule Date & Time"
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={!draftContent.trim()}
                  loading={savingPost}
                  onClick={() => saveOrSchedulePost(false)}
                >
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Save to Calendar</span>
                </Button>
                {draftContent.trim() && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        handleNativeOrClipboardShare(platform, draftTitle, draftContent)
                      }
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy / Share</span>
                    </Button>
                    <a
                      href={buildDirectShareUrl(platform, draftTitle, draftContent)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        navigator.clipboard?.writeText(draftContent).catch(() => {});
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-medium transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Post to {PLATFORM_LABELS[platform]}</span>
                    </a>
                  </>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {tab === 'calendar' && (
        <Card className="max-w-3xl space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Generate AI Content Calendar
          </h2>
          <form onSubmit={generateCalendar} className="space-y-4">
            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Target Platforms
              </p>
              <div className="flex flex-wrap gap-3">
                {(['linkedin', 'instagram', 'facebook', 'x'] as SocialPlatform[]).map((p) => {
                  const checked = calPlatforms.includes(p);
                  return (
                    <label key={p} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) setCalPlatforms((prev) => [...prev, p]);
                          else if (calPlatforms.length > 1)
                            setCalPlatforms((prev) => prev.filter((x) => x !== p));
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>{PLATFORM_LABELS[p]}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Target Audience"
                required
                value={calAudience}
                onChange={(e) => setCalAudience(e.target.value)}
                placeholder="e.g. Property buyers & Diaspora investors"
              />
              <Input
                label="Campaign Goal"
                required
                value={calGoal}
                onChange={(e) => setCalGoal(e.target.value)}
                placeholder="e.g. Generate consultation calls"
              />
              <Input
                label="Posting Cadence"
                value={calFrequency}
                onChange={(e) => setCalFrequency(e.target.value)}
              />
              <Input
                label="Posts to Generate (3–14)"
                type="number"
                min={3}
                max={14}
                value={calDays}
                onChange={(e) => setCalDays(Number(e.target.value) || 7)}
              />
            </div>
            <Button type="submit" loading={generatingCal}>
              <Calendar className="h-4 w-4" />
              <span>Generate Content Calendar</span>
            </Button>
          </form>
        </Card>
      )}

      {tab === 'queue' && (
        <Card padding="none" className="overflow-x-auto">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Scheduled & Draft Social Posts ({posts.length})
            </h2>
          </div>
          {posts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No social posts queued yet. Use the AI Content Assistant or Content Calendar to create posts.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {posts.map((post) => (
                <div key={post.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className="rounded bg-blue-600/10 text-blue-600 dark:text-blue-300 px-2 py-0.5 uppercase">
                        {post.platform}
                      </span>
                      <span className="rounded border border-slate-300 dark:border-slate-700 px-2 py-0.5 uppercase text-slate-600 dark:text-slate-300">
                        {post.status}
                      </span>
                      <span className="text-slate-500">
                        {new Date(post.scheduledFor).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">{post.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                      {post.content}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-start">
                    <a
                      href={buildDirectShareUrl(post.platform, post.title, post.content)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        navigator.clipboard?.writeText(post.content).catch(() => {});
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Launch</span>
                    </a>
                    {post.status !== 'published' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiRequest<{ post: SocialPostDraft }>(
                            `/api/social/posts/${post.id}`,
                            {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'published' }),
                            }
                          );
                          setPosts((prev) => prev.map((x) => (x.id === post.id ? res.post : x)));
                          notify('Marked as published.', 'success');
                        }}
                        className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 cursor-pointer"
                      >
                        Mark Posted
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Delete post"
                      onClick={async () => {
                        await apiRequest(`/api/social/posts/${post.id}`, { method: 'DELETE' });
                        setPosts((prev) => prev.filter((x) => x.id !== post.id));
                        notify('Post removed.', 'info');
                      }}
                      className="text-slate-400 hover:text-red-500 p-1.5 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Direct Social Profile & Metrics Modal (Zero-Key) */}
      <Modal
        open={manualModalOpen}
        onClose={() => setManualModalOpen(false)}
        title="Connect Social Channel"
        subtitle="Link your public handle and optional metrics directly — no developer API keys needed."
      >
        <form onSubmit={handleAddManualProfile} className="space-y-3.5">
          <Select
            label="Platform"
            value={manualPlatform}
            onChange={(e) => setManualPlatform(e.target.value as SocialPlatform)}
            options={[
              { value: 'instagram', label: 'Instagram' },
              { value: 'facebook', label: 'Facebook' },
              { value: 'linkedin', label: 'LinkedIn' },
              { value: 'x', label: 'X (Twitter)' },
            ]}
          />
          <Input
            label="Public Handle / Username"
            required
            value={manualHandle}
            onChange={(e) => setManualHandle(e.target.value)}
            placeholder="e.g. eminexai (without @)"
          />
          <Input
            label="Page / Display Name"
            value={manualDisplayName}
            onChange={(e) => setManualDisplayName(e.target.value)}
            placeholder="e.g. Eminex Advisory Ltd"
          />
          <Input
            label="Profile URL (Optional)"
            value={manualUrl}
            onChange={(e) => setManualUrl(e.target.value)}
            placeholder="https://instagram.com/eminexai"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Current Followers (Optional)"
              type="number"
              min={0}
              value={manualFollowers}
              onChange={(e) => setManualFollowers(e.target.value)}
              placeholder="e.g. 2400"
            />
            <Input
              label="Engagement Rate % (Optional)"
              type="number"
              min={0}
              step={0.1}
              value={manualEngagement}
              onChange={(e) => setManualEngagement(e.target.value)}
              placeholder="e.g. 3.8"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setManualModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingManual}>
              Save Profile
            </Button>
          </div>
        </form>
      </Modal>

      {/* Update Channel Metrics Modal */}
      <Modal
        open={Boolean(metricsConn)}
        onClose={() => setMetricsConn(null)}
        title={`Update ${metricsConn ? PLATFORM_LABELS[metricsConn.platform] : ''} Stats`}
        subtitle="Keep your channel numbers current for AI profile analysis without OAuth keys."
      >
        <form onSubmit={handleUpdateChannelMetrics} className="space-y-3.5">
          <Input
            label="Followers"
            type="number"
            min={0}
            value={editFollowers}
            onChange={(e) => setEditFollowers(e.target.value)}
            placeholder="e.g. 2500"
          />
          <Input
            label="Monthly Reach (Optional)"
            type="number"
            min={0}
            value={editReach}
            onChange={(e) => setEditReach(e.target.value)}
            placeholder="e.g. 18000"
          />
          <Input
            label="Engagement Rate % (Optional)"
            type="number"
            min={0}
            step={0.1}
            value={editEngagement}
            onChange={(e) => setEditEngagement(e.target.value)}
            placeholder="e.g. 4.2"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setMetricsConn(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingMetrics}>
              Save Metrics
            </Button>
          </div>
        </form>
      </Modal>

      {/* Analyze Social Profile Prompt Modal */}
      <Modal
        open={Boolean(analyzingConn)}
        onClose={() => setAnalyzingConn(null)}
        title={`Analyze ${analyzingConn ? PLATFORM_LABELS[analyzingConn.platform] : ''} Profile`}
        subtitle="Eminex strictly separates confirmed profile metrics from AI inferences."
      >
        {analyzingConn && (
          <div className="space-y-3.5">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Analyzing <strong>{analyzingConn.displayName}</strong> (@{analyzingConn.accountHandle}). Optionally add context about recent posts, engagement, or goals:
            </p>
            <TextArea
              label="Optional Context or Recent Observations"
              rows={3}
              value={analysisNotes}
              onChange={(e) => setAnalysisNotes(e.target.value)}
              placeholder="e.g. Posting 2 reels/week, high views but low link clicks to WhatsApp..."
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAnalyzingConn(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                loading={runningAnalysis}
                onClick={() => runSocialAnalysis(analyzingConn, analysisNotes)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Run Social Analysis</span>
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Social Analysis Report Modal (Confirmed Data vs AI Inferences) */}
      <Modal
        open={Boolean(activeAnalysis)}
        onClose={() => setActiveAnalysis(null)}
        title={
          activeAnalysis
            ? `${PLATFORM_LABELS[activeAnalysis.connection.platform]} Social Analysis`
            : 'Social Analysis'
        }
        subtitle="Strict separation of confirmed channel facts vs AI strategic inferences."
      >
        {activeAnalysis && (
          <div className="space-y-4 text-xs max-h-[70vh] overflow-y-auto pr-1">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1.5">
              <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                Confirmed Data (Verified Account Context)
              </p>
              <ul className="list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                {activeAnalysis.report.confirmedData.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-purple-500/30 bg-purple-500/5 p-3 space-y-1.5">
              <p className="font-semibold text-purple-700 dark:text-purple-300">
                AI Inferences (Advisory Hypotheses — Not Live Telemetry)
              </p>
              <ul className="list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                {activeAnalysis.report.aiInferences.map((inf, i) => (
                  <li key={i}>{inf}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-1">
              <p className="font-semibold text-slate-900 dark:text-white">Audience & Positioning</p>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {activeAnalysis.report.audienceAndPositioning}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-semibold text-slate-900 dark:text-white">Content Strengths</p>
                <ul className="list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {activeAnalysis.report.contentStrengths.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-semibold text-slate-900 dark:text-white">Content Gaps</p>
                <ul className="list-disc ml-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {activeAnalysis.report.contentGaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 space-y-1">
              <p className="font-semibold text-blue-700 dark:text-blue-300">Recommended Next Actions</p>
              <ul className="list-disc ml-4 space-y-1 text-slate-700 dark:text-slate-200">
                {activeAnalysis.report.recommendedActions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const conn = activeAnalysis.connection;
                  setActiveAnalysis(null);
                  setAnalyzingConn(conn);
                }}
              >
                <RefreshCw className="h-3 w-3" />
                <span>Re-Analyze</span>
              </Button>
              <Button size="sm" onClick={() => setActiveAnalysis(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

// =========================================================================
// 2. DE GLOBAL KNOWLEDGE HUB + PUBLIC WEBSITE AI WIDGET SIMULATOR
// =========================================================================
export const DeGlobalHubView: React.FC<{
  user: PublicUser;
  onUsageBump: (used: number) => void;
}> = ({ user, onUsageBump }) => {
  const { notify } = useToast();
  const isAuthorized = Boolean(
    user.deglobalAuthorized || user.role === 'admin' || user.role === 'super_admin'
  );
  const [tab, setTab] = useState<'private' | 'public_widget'>(
    isAuthorized ? 'private' : 'public_widget'
  );

  // Authorized Private Workspace state
  const [divisionFilter, setDivisionFilter] = useState('all');
  const [privateItems, setPrivateItems] = useState<KnowledgeItem[]>([]);
  const [divisions, setDivisions] = useState<string[]>([]);
  const [privQuestion, setPrivQuestion] = useState('');
  const [privAnswer, setPrivAnswer] = useState<string | null>(null);
  const [privRefs, setPrivRefs] = useState<string[]>([]);
  const [askingPriv, setAskingPriv] = useState(false);

  // Public Website AI Widget Simulator state
  const [publicDivisions, setPublicDivisions] = useState<string[]>([]);
  const [pubQuestion, setPubQuestion] = useState('');
  const [pubHistory, setPubHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([
    {
      role: 'assistant',
      text: 'Welcome to DE Global Group ("Global standard for Excellence."). Ask me about DE Global Homes & Property Ltd, DE Global Healthcare, DE Global Forex Academy, or DE Global Painting & Interiors. Official telephone lines: 09166819337 | 07073621582.',
    },
  ]);
  const [askingPub, setAskingPub] = useState(false);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const embedSnippet = `<script src="${originUrl}/api/deglobal/widget.js" defer></script>`;

  useEffect(() => {
    apiRequest<{ divisions: string[] }>('/api/deglobal/public-info')
      .then((res) => setPublicDivisions(res.divisions || []))
      .catch(() => {});

    if (isAuthorized) {
      apiRequest<{ items: KnowledgeItem[]; divisions: string[] }>(
        `/api/deglobal/workspace?division=${encodeURIComponent(divisionFilter)}`
      )
        .then((res) => {
          setPrivateItems(res.items);
          setDivisions(res.divisions);
        })
        .catch(() => {});
    }
  }, [isAuthorized, divisionFilter]);

  const askPrivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!privQuestion.trim()) return;
    setAskingPriv(true);
    try {
      const res = await apiRequest<{
        answer: string;
        referencedTitles: string[];
        dailyAiUsed: number;
      }>('/api/deglobal/private-assistant', {
        method: 'POST',
        body: JSON.stringify({ question: privQuestion, division: divisionFilter }),
        timeoutMs: 35_000,
      });
      setPrivAnswer(res.answer);
      setPrivRefs(res.referencedTitles || []);
      onUsageBump(res.dailyAiUsed);
    } catch (err: any) {
      notify(err?.message || 'Unable to query DE Global private intelligence.', 'error');
    } finally {
      setAskingPriv(false);
    }
  };

  const askPublicWidget = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = pubQuestion.trim();
    if (!q) return;
    setPubQuestion('');
    setPubHistory((prev) => [...prev, { role: 'user', text: q }]);
    setAskingPub(true);
    try {
      const res = await apiRequest<{ answer: string }>('/api/deglobal/public-assistant', {
        method: 'POST',
        body: JSON.stringify({ question: q }),
        timeoutMs: 30_000,
      });
      setPubHistory((prev) => [...prev, { role: 'assistant', text: res.answer }]);
    } catch (err: any) {
      setPubHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err?.message || 'Unable to respond right now. Call 09166819337 or 07073621582.',
        },
      ]);
    } finally {
      setAskingPub(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            DE Global Group Intelligence Hub
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Motto: &ldquo;Global standard for Excellence.&rdquo; · Official Contacts:{' '}
            <span className="font-mono">09166819337</span> | <span className="font-mono">07073621582</span>
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'private', label: isAuthorized ? 'Private Intelligence' : 'Private Workspace (Locked)' },
            { id: 'public_widget', label: 'Public Website AI Widget' },
          ]}
          activeTab={tab}
          onChange={(id) => setTab(id as any)}
        />
      </div>

      {tab === 'private' ? (
        !isAuthorized ? (
          <EmptyState
            title="DE Global Private Intelligence Requires Team Authorization"
            description="Private DE Global strategies, cross-division workflows, and confidential documents are strictly isolated from public users. Ask your DE Global administrator to enable DE Global Access for your account."
            action={
              <Button variant="outline" onClick={() => setTab('public_widget')}>
                Try Public DE Global Website Assistant
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-blue-500" />
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Authorized DE Global AI Partner
                  </h2>
                </div>
                <Select
                  value={divisionFilter}
                  onChange={(e) => setDivisionFilter(e.target.value)}
                  options={[
                    { value: 'all', label: 'All Divisions' },
                    ...divisions.map((d) => ({ value: d, label: d })),
                  ]}
                />
              </div>

              <form onSubmit={askPrivate} className="space-y-3">
                <TextArea
                  label="Internal Question or Division Strategy Prompt"
                  rows={3}
                  required
                  value={privQuestion}
                  onChange={(e) => setPrivQuestion(e.target.value)}
                  placeholder="e.g. How can Homes & Property cross-refer buyers to Painting & Interiors?"
                />
                <Button type="submit" loading={askingPriv}>
                  <Sparkles className="h-4 w-4" />
                  <span>Ask Private Intelligence</span>
                </Button>
              </form>

              {privAnswer && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-4 space-y-2">
                  <MarkdownView content={privAnswer} />
                  {privRefs.length > 0 && (
                    <p className="text-[11px] font-mono text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">
                      Sources: {privRefs.join(' · ')}
                    </p>
                  )}
                </div>
              )}
            </Card>

            <Card className="lg:col-span-6 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Authorized Knowledge Base ({privateItems.length})
                </h2>
              </div>
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                {privateItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{item.title}</span>
                      <span
                        className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                          item.visibility === 'private'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                        }`}
                      >
                        {item.visibility}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-blue-500">
                      {item.division} · {item.category}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{item.content}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <Card className="space-y-3">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-blue-500" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  DE Global Public Website AI Icon
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Embed this floating AI icon on any DE Global public website. It retrieves <strong>strictly public</strong> DE Global Group knowledge entries and never exposes internal private documents.
              </p>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-3 space-y-2 text-xs">
                <p className="font-semibold text-slate-900 dark:text-white">Verified Public Divisions</p>
                <ul className="list-disc ml-4 text-slate-600 dark:text-slate-300 space-y-0.5">
                  {publicDivisions.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
                <div className="pt-2 flex items-center gap-2 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                  <Phone className="h-3.5 w-3.5 text-blue-500" />
                  <span>09166819337 | 07073621582</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Website Embed Script
                </p>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-2.5 font-mono text-[11px] break-all text-slate-700 dark:text-slate-200">
                  {embedSnippet}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard?.writeText(embedSnippet);
                    notify('Widget embed snippet copied.', 'success');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Embed Script</span>
                </Button>
              </div>
            </Card>
          </div>

          <Card padding="none" className="lg:col-span-7 flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-blue-500" />
                <div>
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    DE Global Public Assistant Preview
                  </p>
                  <p className="text-[11px] text-slate-500">Public knowledge layer only</p>
                </div>
              </div>
            </div>

            <div className="p-4 space-y-3 h-80 overflow-y-auto bg-slate-50/50 dark:bg-[#070B14]">
              {pubHistory.map((m, i) => (
                <div
                  key={i}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-[#0D1424] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <MarkdownView content={m.text} />
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={askPublicWidget}
              className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2"
            >
              <input
                value={pubQuestion}
                onChange={(e) => setPubQuestion(e.target.value)}
                placeholder="Ask about DE Global divisions, services, or contact lines..."
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs"
              />
              <Button type="submit" size="sm" loading={askingPub}>
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
};
