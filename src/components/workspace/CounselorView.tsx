import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Brain,
  Check,
  CheckSquare,
  Copy,
  Download,
  Edit2,
  Headphones,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PhoneOff,
  RefreshCw,
  Search,
  Send,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest, apiStreamRequest } from '../../lib/api.ts';
import {
  canAccessLanguage,
  getLanguageMeta,
  getVoiceLocaleForLanguage,
  SUPPORTED_LANGUAGES,
} from '../../shared/entitlements.ts';
import type {
  BusinessProfile,
  Conversation,
  LanguageCode,
  MemoryConsentCandidate,
  Message,
  PublicUser,
  SavedItem,
  VoiceDialect,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  MarkdownView,
  Modal,
  useToast,
} from '../ui/DesignSystem.tsx';
import { EMINEX_PRIMARY_LOGO_SRC } from '../ui/EminexLogo.tsx';

interface CounselorViewProps {
  user?: PublicUser;
  onUserUpdate?: (user: PublicUser) => void;
  profile: BusinessProfile;
  conversations: Conversation[];
  suggestedPrompts?: string[];
  initialPrompt?: string | null;
  onInitialPromptConsumed?: () => void;
  onConversationsChange: (convs: Conversation[]) => void;
  onActionCreated: () => void;
  onUsageBump: (used: number) => void;
}

type VoicePersona = 'Kore' | 'Charon' | 'Zephyr';

const VOICE_PERSONAS: Array<{ value: VoicePersona; label: string; tone: string }> = [
  { value: 'Kore', label: 'Kore · Executive Warm', tone: 'Measured & poised' },
  { value: 'Charon', label: 'Charon · Boardroom Deep', tone: 'Authoritative partner' },
  { value: 'Zephyr', label: 'Zephyr · Crisp Advisor', tone: 'Clear & articulate' },
];

const STARTER_PROMPTS = [
  'My sales are falling. Help me diagnose why and plan a 30-day recovery.',
  'Review our pricing and positioning against our target customers.',
  'Identify our top 3 operational bottlenecks and how to measure improvement.',
  'Design a practical customer acquisition plan for the next 60 days.',
];

const VOICE_DIALECTS: Array<{ value: VoiceDialect; label: string }> = [
  { value: 'en-NG', label: 'English (Nigeria)' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'en-ZA', label: 'English (South Africa)' },
  { value: 'en-KE', label: 'English (Kenya)' },
  { value: 'en-IN', label: 'English (India)' },
];

function cleanSpeechPreview(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1400);
}

function pickVoiceForLocale(targetLocale: string): SpeechSynthesisVoice | null {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;
    const lower = targetLocale.toLowerCase();
    const base = lower.split('-')[0];
    const preferredMatches = voices.filter(
      (v) => v.lang.toLowerCase() === lower || v.lang.toLowerCase().startsWith(base + '-')
    );
    const naturalVoice = preferredMatches.find((v) =>
      /(natural|neural|google|premium|samantha|daniel|serena|aria|jenny)/i.test(v.name)
    );
    return (
      naturalVoice ||
      voices.find((v) => v.lang.toLowerCase() === lower) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(base + '-')) ||
      voices.find((v) => v.lang.toLowerCase() === base) ||
      null
    );
  } catch {
    return null;
  }
}

export const CounselorView: React.FC<CounselorViewProps> = ({
  user,
  onUserUpdate,
  profile,
  conversations,
  suggestedPrompts,
  initialPrompt,
  onInitialPromptConsumed,
  onConversationsChange,
  onActionCreated,
  onUsageBump,
}) => {
  const { notify } = useToast();
  const [subTab, setSubTab] = useState<'chat' | 'saved'>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeConvId, setActiveConvId] = useState<string | null>(conversations[0]?.id ?? null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [input, setInput] = useState('');
  const [problemMode, setProblemMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Voice settings & Audible Gemini TTS state
  const [voiceDialect, setVoiceDialect] = useState<VoiceDialect>('en-NG');
  const [voicePersona, setVoicePersona] = useState<VoicePersona>('Kore');
  const [updatingLang, setUpdatingLang] = useState(false);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(true);
  const [speakingReply, setSpeakingReply] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingAudioMessageId, setLoadingAudioMessageId] = useState<string | null>(null);
  const [voiceStage, setVoiceStage] = useState<'idle' | 'recording' | 'transcribing'>('idle');

  const requestedLanguage = (user?.preferences?.language || 'en') as LanguageCode;
  const activeLanguage: LanguageCode = canAccessLanguage(
    user?.subscriptionTier,
    requestedLanguage,
    user?.role
  )
    ? requestedLanguage
    : 'en';
  const activeLanguageMeta = getLanguageMeta(activeLanguage);
  const activeSpeechLocale =
    activeLanguage === 'en' ? voiceDialect : getVoiceLocaleForLanguage(activeLanguage);
  const isAdminRole = user?.role === 'admin' || user?.role === 'super_admin';

  // Live voice conversation modal state
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [livePhase, setLivePhase] = useState<
    | 'connecting'
    | 'listening'
    | 'device_ready'
    | 'transcribing'
    | 'thinking'
    | 'speaking'
    | 'error'
  >('connecting');
  const [liveAudioLevel, setLiveAudioLevel] = useState(0);
  const [liveStatusNote, setLiveStatusNote] = useState('');
  const [liveLastUserText, setLiveLastUserText] = useState('');
  const [liveLastAiText, setLiveLastAiText] = useState('');
  const [liveErrorMsg, setLiveErrorMsg] = useState('');
  const [liveTextDraft, setLiveTextDraft] = useState('');

  // In-chat microphone permission prompt shown when entering the chat interface before chatting
  const [micPermissionPromptOpen, setMicPermissionPromptOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return !window.sessionStorage.getItem('eminex_chat_mic_decision');
    } catch {
      return true;
    }
  });
  const [requestingMicPermission, setRequestingMicPermission] = useState(false);

  // Inline response feedback & management state
  const [ratings, setRatings] = useState<Record<string, 'helpful' | 'not_helpful'>>({});
  const [feedbackReasonTarget, setFeedbackReasonTarget] = useState<Message | null>(null);
  const [feedbackReasonText, setFeedbackReasonText] = useState('');
  const [submittingRating, setSubmittingRating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageText, setEditingMessageText] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  // Business Memory consent & continuation
  const [memoryWarning, setMemoryWarning] = useState<string | null>(null);
  const [memoryCandidates, setMemoryCandidates] = useState<MemoryConsentCandidate[]>([]);
  const [savingCandidateId, setSavingCandidateId] = useState<string | null>(null);
  const [actionContinuation, setActionContinuation] = useState<{
    hasIncompletePlan: boolean;
    title?: string;
    prompt?: string;
  } | null>(null);
  const [continuationDismissed, setContinuationDismissed] = useState(false);
  const [suggestedFollowUps, setSuggestedFollowUps] = useState<string[]>([]);

  // Quick Action modal
  const [actionModalOpen, setActionModalOpen] = useState(false);
  const [actionTask, setActionTask] = useState('');
  const [actionNotes, setActionNotes] = useState('');
  const [savingAction, setSavingAction] = useState(false);

  // Refs
  const audioInputRef = useRef<HTMLInputElement>(null);
  const phoneMicCaptureRef = useRef<HTMLInputElement>(null);
  const messageTextareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const skipNextFetchConvIdRef = useRef<string | null>(null);
  const lastAutoPromptRef = useRef<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  // Audio playback refs (Gemini TTS WAV + Web Speech fallback)
  const ttsPlayerRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const speechTokenRef = useRef(0);

  // Quick inline dictation refs
  const dictateStreamRef = useRef<MediaStream | null>(null);
  const dictateRecorderRef = useRef<MediaRecorder | null>(null);
  const dictateChunksRef = useRef<Blob[]>([]);

  // Live voice conversation refs
  const liveModeRef = useRef(false);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveAudioCtxRef = useRef<AudioContext | null>(null);
  const liveAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveRecorderRef = useRef<MediaRecorder | null>(null);
  const liveChunksRef = useRef<Blob[]>([]);
  const liveRafRef = useRef<number | null>(null);
  const liveTurnTimeoutRef = useRef<number | null>(null);
  const liveSilenceSinceRef = useRef<number | null>(null);
  const liveSpeechDetectedRef = useRef(false);
  const liveSendNowRef = useRef<() => void>(() => {});

  const filteredConversations = conversations.filter(
    (c) => !searchQuery.trim() || c.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const activeConversation = conversations.find((c) => c.id === activeConvId) || null;

  useEffect(() => {
    if (!activeConvId && conversations.length > 0) {
      setActiveConvId(conversations[0].id);
    }
  }, [conversations, activeConvId]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    if (skipNextFetchConvIdRef.current === activeConvId) {
      skipNextFetchConvIdRef.current = null;
      return;
    }
    const controller = new AbortController();
    setLoadingMsgs(true);
    setError(null);
    setSuggestedFollowUps([]);
    stopSpeakingReply();
    apiRequest<{
      messages: Message[];
      actionContinuation?: { hasIncompletePlan: boolean; title?: string; prompt?: string };
    }>(`/api/conversations/${activeConvId}/messages`, {
      signal: controller.signal,
    })
      .then((res) => {
        setMessages(Array.isArray(res?.messages) ? res.messages.filter(Boolean) : []);
        if (res?.actionContinuation?.hasIncompletePlan) {
          setActionContinuation(res.actionContinuation);
        } else {
          setActionContinuation(null);
        }
      })
      .catch((err: any) => {
        if (!err?.isAbort) {
          setError(err?.message || 'Unable to load conversation.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMsgs(false);
      });
    return () => controller.abort();
  }, [activeConvId]);

  useEffect(() => {
    if (subTab === 'saved') {
      const controller = new AbortController();
      apiRequest<{ savedItems: SavedItem[] }>('/api/saved-items', { signal: controller.signal })
        .then((res) =>
          setSavedItems(Array.isArray(res?.savedItems) ? res.savedItems.filter(Boolean) : [])
        )
        .catch(() => {});
      return () => controller.abort();
    }
  }, [subTab]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: streamingReply ? 'auto' : 'smooth' });
  }, [messages.length, sending, streamingReply]);

  // Auto-resize composer textarea cleanly like ChatGPT
  useEffect(() => {
    const el = messageTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  // Pre-warm audio element on user interaction so spoken replies play audibly without autoplay blocking
  const unlockAudioPlayback = () => {
    if (typeof window === 'undefined') return;
    try {
      if (!ttsPlayerRef.current) {
        const audio = new Audio();
        audio.volume = 1.0;
        ttsPlayerRef.current = audio;
      } else {
        ttsPlayerRef.current.volume = 1.0;
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.getVoices();
      }
    } catch {
      // ignore
    }
  };

  function stopSpeakingReply() {
    speechTokenRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (ttsPlayerRef.current) {
      try {
        ttsPlayerRef.current.pause();
        ttsPlayerRef.current.currentTime = 0;
        ttsPlayerRef.current.onended = null;
        ttsPlayerRef.current.onerror = null;
      } catch {
        // ignore
      }
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    setSpeakingReply(false);
    setSpeakingMessageId(null);
    setLoadingAudioMessageId(null);
  }

  function speakViaWebSpeechFallback(rawText: string, messageId?: string, onDone?: () => void) {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setSpeakingReply(false);
        setSpeakingMessageId(null);
        onDone?.();
        return;
      }
      const cleanSpeech = cleanSpeechPreview(rawText);
      if (!cleanSpeech) {
        setSpeakingReply(false);
        setSpeakingMessageId(null);
        onDone?.();
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleanSpeech);
      utterance.lang = activeSpeechLocale;
      utterance.volume = 1.0;
      utterance.rate = 0.98;
      utterance.pitch = 1.0;
      const matchedVoice = pickVoiceForLocale(activeSpeechLocale);
      if (matchedVoice) utterance.voice = matchedVoice;
      utterance.onstart = () => {
        setSpeakingReply(true);
        if (messageId) setSpeakingMessageId(messageId);
      };
      utterance.onend = () => {
        setSpeakingReply(false);
        setSpeakingMessageId(null);
        onDone?.();
      };
      utterance.onerror = () => {
        setSpeakingReply(false);
        setSpeakingMessageId(null);
        onDone?.();
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeakingReply(false);
      setSpeakingMessageId(null);
      onDone?.();
    }
  }

  async function speakTextAudibly(
    rawText: string,
    options?: { messageId?: string; onDone?: () => void }
  ) {
    const cleanSpeech = cleanSpeechPreview(rawText);
    if (!cleanSpeech) {
      options?.onDone?.();
      return;
    }

    stopSpeakingReply();
    const token = ++speechTokenRef.current;
    const msgId = options?.messageId ?? null;
    if (msgId) setLoadingAudioMessageId(msgId);

    const controller = new AbortController();
    ttsAbortRef.current = controller;

    try {
      const res = await apiRequest<{
        audioBase64: string;
        mimeType: string;
        dailyAiUsed?: number;
      }>('/api/voice/speak', {
        method: 'POST',
        body: JSON.stringify({
          text: cleanSpeech,
          dialect: activeSpeechLocale,
          language: activeLanguage,
          voice: voicePersona,
        }),
        timeoutMs: 25_000,
        signal: controller.signal,
      });

      if (token !== speechTokenRef.current) return;
      if (typeof res.dailyAiUsed === 'number') {
        onUsageBump(res.dailyAiUsed);
      }

      if (!res?.audioBase64) {
        throw new Error('Empty audio payload');
      }

      const player = ttsPlayerRef.current || new Audio();
      ttsPlayerRef.current = player;
      player.volume = 1.0;
      player.src = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;

      setLoadingAudioMessageId(null);
      setSpeakingReply(true);
      if (msgId) setSpeakingMessageId(msgId);

      player.onended = () => {
        if (token !== speechTokenRef.current) return;
        setSpeakingReply(false);
        setSpeakingMessageId(null);
        options?.onDone?.();
      };
      player.onerror = () => {
        if (token !== speechTokenRef.current) return;
        speakViaWebSpeechFallback(cleanSpeech, msgId || undefined, options?.onDone);
      };

      await player.play();
    } catch (err: any) {
      if (token !== speechTokenRef.current || err?.isAbort) return;
      setLoadingAudioMessageId(null);
      speakViaWebSpeechFallback(cleanSpeech, msgId || undefined, options?.onDone);
    }
  }

  function speakReplyText(rawText: string, messageId?: string) {
    void speakTextAudibly(rawText, { messageId });
  }

  function speakForLiveTurn(rawText: string, onDone: () => void) {
    void speakTextAudibly(rawText, { onDone });
  }

  const handleConversationLanguageChange = async (nextLang: LanguageCode) => {
    if (!user) return;
    if (!canAccessLanguage(user.subscriptionTier, nextLang, user.role)) {
      const meta = getLanguageMeta(nextLang);
      notify(
        `${meta.name} requires the ${meta.minTier} plan or higher. Upgrade in Settings → Subscription.`,
        'info'
      );
      return;
    }
    setUpdatingLang(true);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          preferences: {
            ...user.preferences,
            language: nextLang,
          },
        }),
      });
      onUserUpdate?.(res.user);
      const meta = getLanguageMeta(nextLang);
      notify(`Conversation AI switched to ${meta.name} (${meta.nativeName}).`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to switch conversation language.', 'error');
    } finally {
      setUpdatingLang(false);
    }
  };

  const createNewConversation = async (): Promise<Conversation | null> => {
    try {
      const res = await apiRequest<{ conversation: Conversation }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ title: 'New Business Advisory', category: 'counselor' }),
      });
      const created = res?.conversation;
      if (!created?.id) {
        throw new Error('Unable to start conversation.');
      }
      skipNextFetchConvIdRef.current = created.id;
      const updated = [created, ...conversations];
      onConversationsChange(updated);
      setActiveConvId(created.id);
      setMessages([]);
      setSuggestedFollowUps([]);
      setStreamingReply('');
      setSubTab('chat');
      setMobileSidebarOpen(false);
      return created;
    } catch (err: any) {
      notify(err?.message || 'Unable to start conversation.', 'error');
      return null;
    }
  };

  const stopActiveGeneration = () => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
  };

  const sendMessage = async (
    textOverride?: string,
    forceNewThread = false,
    problemModeOverride?: boolean,
    options?: { skipAutoSpeak?: boolean }
  ): Promise<string | null> => {
    const content = (textOverride ?? input).trim();
    if (!content || sending) return null;

    unlockAudioPlayback();
    const useProblemMode = problemModeOverride ?? problemMode;
    let convId = forceNewThread ? null : activeConvId;
    let activeList = conversations;
    if (!convId) {
      const created = await createNewConversation();
      if (!created) return null;
      convId = created.id;
      activeList = [created, ...conversations];
    }

    setError(null);
    setLastFailedPrompt(null);
    setMemoryWarning(null);
    setSuggestedFollowUps([]);
    setStreamingReply('');
    setSending(true);

    const tempId = `temp-${Date.now()}`;
    const optimisticMsg: Message = {
      id: tempId,
      conversationId: convId,
      userId: profile.userId,
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    if (!textOverride) setInput('');

    const abortController = new AbortController();
    streamAbortRef.current = abortController;

    try {
      const res = await apiStreamRequest<{
        userMessage: Message;
        assistantMessage: Message;
        conversation: Conversation;
        dailyAiUsed: number;
        memoryWarning?: string;
        memoryCandidates?: MemoryConsentCandidate[];
        suggestedFollowUps?: string[];
      }>(`/api/conversations/${convId}/messages/stream`, {
        method: 'POST',
        body: JSON.stringify({ content, problemMode: useProblemMode }),
        timeoutMs: 45_000,
        signal: abortController.signal,
        onDelta: (chunk) => {
          setStreamingReply((prev) => prev + chunk);
        },
      });

      if (!res?.userMessage || !res?.assistantMessage || !res?.conversation) {
        throw new Error('Counselor returned an incomplete response. Please try again.');
      }

      setLastFailedPrompt(null);
      if (res.memoryWarning) setMemoryWarning(res.memoryWarning);
      if (Array.isArray(res.memoryCandidates) && res.memoryCandidates.length > 0) {
        setMemoryCandidates(res.memoryCandidates);
      }
      setSuggestedFollowUps(Array.isArray(res.suggestedFollowUps) ? res.suggestedFollowUps : []);

      const nextUserMsg = res.userMessage;
      const nextAssistantMsg = res.assistantMessage;
      const nextConv = res.conversation;

      setStreamingReply('');
      setMessages((prev) => [
        ...(Array.isArray(prev) ? prev : []).filter((m) => m && m.id !== tempId),
        nextUserMsg,
        nextAssistantMsg,
      ]);
      onConversationsChange(activeList.map((c) => (c.id === nextConv.id ? nextConv : c)));
      if (typeof res.dailyAiUsed === 'number') {
        onUsageBump(res.dailyAiUsed);
      }
      if (autoSpeakReplies && !options?.skipAutoSpeak) {
        speakReplyText(nextAssistantMsg.content, nextAssistantMsg.id);
      }
      return nextAssistantMsg.content;
    } catch (err: any) {
      setStreamingReply('');
      if (err?.isAbort) {
        setMessages((prev) => (Array.isArray(prev) ? prev : []).filter((m) => m && m.id !== tempId));
        if (!textOverride) setInput(content);
        return null;
      }
      setMessages((prev) => (Array.isArray(prev) ? prev : []).filter((m) => m && m.id !== tempId));
      if (!textOverride) setInput(content);
      setLastFailedPrompt(content);
      setError(err?.message || 'Unable to receive AI response. Your message has been preserved.');
      return null;
    } finally {
      if (streamAbortRef.current === abortController) {
        streamAbortRef.current = null;
      }
      setSending(false);
    }
  };

  const handleRegenerateResponse = async () => {
    if (!activeConvId || sending || regenerating) return;
    unlockAudioPlayback();
    setError(null);
    setStreamingReply('');
    setRegenerating(true);
    try {
      const res = await apiRequest<{
        messages: Message[];
        assistantMessage?: Message;
        conversation: Conversation;
        dailyAiUsed: number;
        memoryWarning?: string;
        suggestedFollowUps?: string[];
      }>(`/api/conversations/${activeConvId}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({ problemMode }),
        timeoutMs: 45_000,
      });
      setMessages(Array.isArray(res.messages) ? res.messages : []);
      if (res.memoryWarning) setMemoryWarning(res.memoryWarning);
      setSuggestedFollowUps(Array.isArray(res.suggestedFollowUps) ? res.suggestedFollowUps : []);
      if (typeof res.dailyAiUsed === 'number') onUsageBump(res.dailyAiUsed);
      onConversationsChange(conversations.map((c) => (c.id === res.conversation.id ? res.conversation : c)));
      if (autoSpeakReplies && res.assistantMessage?.content) {
        speakReplyText(res.assistantMessage.content, res.assistantMessage.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to regenerate response right now. Please try again.');
    } finally {
      setRegenerating(false);
    }
  };

  const handleSaveEditedMessage = async (messageId: string) => {
    const trimmed = editingMessageText.trim();
    if (!activeConvId || !trimmed || sending || regenerating) return;
    unlockAudioPlayback();
    setError(null);
    setSending(true);
    try {
      const res = await apiRequest<{
        messages: Message[];
        assistantMessage?: Message;
        conversation: Conversation;
        dailyAiUsed: number;
        memoryWarning?: string;
        memoryCandidates?: MemoryConsentCandidate[];
      }>(`/api/conversations/${activeConvId}/messages/${messageId}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: trimmed, problemMode }),
        timeoutMs: 45_000,
      });
      setMessages(Array.isArray(res.messages) ? res.messages : []);
      setEditingMessageId(null);
      setEditingMessageText('');
      if (res.memoryWarning) setMemoryWarning(res.memoryWarning);
      if (Array.isArray(res.memoryCandidates) && res.memoryCandidates.length > 0) {
        setMemoryCandidates(res.memoryCandidates);
      }
      if (typeof res.dailyAiUsed === 'number') onUsageBump(res.dailyAiUsed);
      onConversationsChange(conversations.map((c) => (c.id === res.conversation.id ? res.conversation : c)));
      if (autoSpeakReplies && res.assistantMessage?.content) {
        speakReplyText(res.assistantMessage.content, res.assistantMessage.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to update your message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleAcceptMemoryConsent = async (candidate: MemoryConsentCandidate) => {
    setSavingCandidateId(candidate.id);
    try {
      await apiRequest('/api/memories', {
        method: 'POST',
        body: JSON.stringify({
          category: candidate.category,
          topicKey: candidate.topicKey,
          title: candidate.title,
          content: candidate.content,
          source: 'chat_consent',
        }),
      });
      setMemoryCandidates((prev) => prev.filter((c) => c.id !== candidate.id));
      notify('Saved to your Business Memory.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save to Business Memory.', 'error');
    } finally {
      setSavingCandidateId(null);
    }
  };

  const handlePhoneAudioSelected = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || voiceStage === 'transcribing' || sending) return;
    if (file.size < 160) {
      if (liveModeRef.current) {
        setLivePhase('device_ready');
        setLiveStatusNote('Recording was too short — tap the microphone below to try again.');
      } else {
        notify('Voice note was too short. Please try again.', 'info');
      }
      return;
    }

    const inVoiceModal = liveModeRef.current;
    setVoiceStage('transcribing');
    if (inVoiceModal) {
      setLiveErrorMsg('');
      setLivePhase('transcribing');
      setLiveStatusNote('Understanding what you said...');
    }

    try {
      const base64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Unable to read selected voice note.'));
        reader.readAsDataURL(file);
      });
      const res = await apiRequest<{
        transcript: string;
        dailyAiUsed: number;
      }>('/api/voice/transcribe', {
        method: 'POST',
        body: JSON.stringify({
          audioBase64: base64,
          mimeType: (file.type || 'audio/mp4').split(';')[0],
          dialect: activeSpeechLocale,
          language: activeLanguage,
        }),
        timeoutMs: 45_000,
      });
      onUsageBump(res.dailyAiUsed);
      const clean = (res.transcript || '').trim();
      if (!clean) {
        if (inVoiceModal && liveModeRef.current) {
          setLivePhase('device_ready');
          setLiveStatusNote('No clear speech detected — tap the microphone to speak again or type below.');
        } else {
          notify('No clear speech detected in the voice note.', 'info');
        }
        return;
      }

      if (inVoiceModal && liveModeRef.current) {
        setLiveLastUserText(clean);
        setLivePhase('thinking');
        setLiveStatusNote('Eminex AI is preparing your written and spoken response...');
        const reply = await sendMessage(clean, false, undefined, { skipAutoSpeak: true });
        if (!liveModeRef.current) return;
        if (!reply) {
          setLiveLastAiText(
            'I received your voice message, but could not generate a reply right now. Tap the microphone or type below to retry.'
          );
          setLivePhase('device_ready');
          setLiveStatusNote('Ready — tap the microphone to speak again.');
          return;
        }
        setLiveLastAiText(reply);
        setLivePhase('speaking');
        setLiveStatusNote('Speaking clearly — tap Interrupt anytime to reply.');
        if (autoSpeakReplies) {
          speakForLiveTurn(reply, () => {
            if (liveModeRef.current) {
              setLivePhase(liveStreamRef.current?.active ? 'listening' : 'device_ready');
              setLiveStatusNote('Tap the microphone to record your next turn.');
              if (liveStreamRef.current?.active) startLiveListeningTurn();
            }
          });
        } else {
          setLivePhase(liveStreamRef.current?.active ? 'listening' : 'device_ready');
          setLiveStatusNote('Tap the microphone to record your next turn.');
          if (liveStreamRef.current?.active) startLiveListeningTurn();
        }
      } else {
        await sendMessage(clean);
      }
    } catch (err: any) {
      if (inVoiceModal && liveModeRef.current) {
        setLivePhase('device_ready');
        setLiveStatusNote(
          err?.message || 'Could not transcribe that recording. Tap the microphone to try again or type below.'
        );
      } else {
        notify(err?.message || 'Unable to transcribe voice note.', 'error');
      }
    } finally {
      setVoiceStage('idle');
    }
  };

  const openVoiceNoteUpload = () => {
    if (voiceStage !== 'idle' || sending) return;
    audioInputRef.current?.click();
  };

  const openPhoneMicRecorder = () => {
    if (voiceStage !== 'idle' || sending) return;
    phoneMicCaptureRef.current?.click();
  };

  // Inline composer microphone button: prompts browser permission directly when clicked!
  const toggleInlineMicDictation = async () => {
    unlockAudioPlayback();
    if (voiceStage === 'recording') {
      const rec = dictateRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
      return;
    }
    if (voiceStage === 'transcribing' || sending) return;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      openPhoneMicRecorder();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      dictateStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      dictateChunksRef.current = [];
      dictateRecorderRef.current = recorder;
      setVoiceStage('recording');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) dictateChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (dictateStreamRef.current) {
          dictateStreamRef.current.getTracks().forEach((t) => t.stop());
          dictateStreamRef.current = null;
        }
        dictateRecorderRef.current = null;
        const cleanMime = (recorder.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
        const blob = new Blob(dictateChunksRef.current, { type: cleanMime });
        if (blob.size < 250) {
          setVoiceStage('idle');
          notify('Recording was too short. Hold and speak clearly, then tap stop.', 'info');
          return;
        }
        setVoiceStage('transcribing');
        try {
          const base64: string = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Unable to read microphone audio.'));
            reader.readAsDataURL(blob);
          });
          const sttRes = await apiRequest<{ transcript: string; dailyAiUsed: number }>(
            '/api/voice/transcribe',
            {
              method: 'POST',
              body: JSON.stringify({
                audioBase64: base64,
                mimeType: cleanMime,
                dialect: activeSpeechLocale,
                language: activeLanguage,
              }),
              timeoutMs: 45_000,
            }
          );
          onUsageBump(sttRes.dailyAiUsed);
          const clean = (sttRes.transcript || '').trim();
          if (clean) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
            messageTextareaRef.current?.focus();
          } else {
            notify('No clear speech detected. Please try again.', 'info');
          }
        } catch (err: any) {
          notify(err?.message || 'Unable to transcribe audio.', 'error');
        } finally {
          setVoiceStage('idle');
        }
      };

      recorder.start(250);
    } catch (err: any) {
      const name = String(err?.name || '');
      setVoiceStage('idle');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        openPhoneMicRecorder();
        notify(
          'Live browser microphone is restricted in this frame — using device microphone capture instead.',
          'info'
        );
      } else {
        openPhoneMicRecorder();
      }
    }
  };

  function cleanupLiveAudioMonitors() {
    if (liveRafRef.current !== null) {
      cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    if (liveTurnTimeoutRef.current !== null) {
      window.clearTimeout(liveTurnTimeoutRef.current);
      liveTurnTimeoutRef.current = null;
    }
    liveSilenceSinceRef.current = null;
    liveSpeechDetectedRef.current = false;
    setLiveAudioLevel(0);
  }

  function endLiveVoiceConversation() {
    liveModeRef.current = false;
    cleanupLiveAudioMonitors();
    stopSpeakingReply();
    const rec = liveRecorderRef.current;
    liveRecorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (liveAudioCtxRef.current) {
      liveAudioCtxRef.current.close().catch(() => {});
      liveAudioCtxRef.current = null;
    }
    liveAnalyserRef.current = null;
    setLiveVoiceOpen(false);
    setLivePhase('connecting');
    setLiveStatusNote('');
    setLiveErrorMsg('');
    setLiveTextDraft('');
  }

  const startLiveListeningTurn = () => {
    if (!liveModeRef.current) return;
    const stream = liveStreamRef.current;
    if (!stream || !stream.active) {
      setLivePhase('device_ready');
      setLiveStatusNote('Tap Allow Microphone above or Record with Device Mic below.');
      return;
    }

    cleanupLiveAudioMonitors();
    stopSpeakingReply();

    const mimeType =
      typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      setLivePhase('device_ready');
      setLiveStatusNote('Tap the microphone below to record your voice turn directly.');
      return;
    }

    liveChunksRef.current = [];
    liveRecorderRef.current = recorder;
    setLivePhase('listening');
    setLiveStatusNote('Listening — speak naturally and Eminex AI will respond when you pause.');

    const triggerStop = () => {
      cleanupLiveAudioMonitors();
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
    };
    liveSendNowRef.current = triggerStop;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) liveChunksRef.current.push(ev.data);
    };

    recorder.onstop = async () => {
      cleanupLiveAudioMonitors();
      if (!liveModeRef.current) return;

      const hadSpeech = liveSpeechDetectedRef.current;
      const cleanMime = (recorder.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
      const blob = new Blob(liveChunksRef.current, { type: cleanMime });

      if (blob.size < 1200 && !hadSpeech) {
        setLiveStatusNote('Still listening — speak clearly, tap Send now, or type below.');
        window.setTimeout(() => {
          if (liveModeRef.current) startLiveListeningTurn();
        }, 250);
        return;
      }

      if (blob.size < 200) {
        setLiveStatusNote('Didn’t catch that clip — speak again or type below.');
        window.setTimeout(() => {
          if (liveModeRef.current) startLiveListeningTurn();
        }, 250);
        return;
      }

      setLivePhase('transcribing');
      setLiveStatusNote('Understanding what you said...');

      try {
        const base64: string = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read audio turn.'));
          reader.readAsDataURL(blob);
        });
        const sttRes = await apiRequest<{
          transcript: string;
          dailyAiUsed: number;
        }>('/api/voice/transcribe', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: base64,
            mimeType: cleanMime,
            dialect: activeSpeechLocale,
            language: activeLanguage,
          }),
          timeoutMs: 45_000,
        });
        onUsageBump(sttRes.dailyAiUsed);
        if (!liveModeRef.current) return;

        const clean = (sttRes.transcript || '').trim();
        if (!clean) {
          setLiveStatusNote('Didn’t catch clear speech — speak again or type below.');
          window.setTimeout(() => {
            if (liveModeRef.current) startLiveListeningTurn();
          }, 350);
          return;
        }

        setLiveLastUserText(clean);
        setLivePhase('thinking');
        setLiveStatusNote('Eminex AI is preparing an executive response...');

        const reply = await sendMessage(clean, false, undefined, { skipAutoSpeak: true });
        if (!liveModeRef.current) return;

        if (!reply) {
          setLiveLastAiText(
            'I received your prompt, but could not generate a reply right now. Please tap Send now or type your question below.'
          );
          setLiveStatusNote('Ready — speak again or send a message below.');
          window.setTimeout(() => {
            if (liveModeRef.current) startLiveListeningTurn();
          }, 600);
          return;
        }

        setLiveLastAiText(reply);
        setLivePhase('speaking');
        setLiveStatusNote('Speaking audibly — tap Interrupt anytime to reply.');

        if (autoSpeakReplies) {
          speakForLiveTurn(reply, () => {
            if (liveModeRef.current) {
              startLiveListeningTurn();
            }
          });
        } else {
          window.setTimeout(() => {
            if (liveModeRef.current) startLiveListeningTurn();
          }, 400);
        }
      } catch (err: any) {
        if (!liveModeRef.current) return;
        const msg = String(err?.message || 'Could not process voice turn.');
        const lower = msg.toLowerCase();
        if (
          lower.includes('no clear speech') ||
          lower.includes('too short') ||
          lower.includes('hold and speak')
        ) {
          setLiveStatusNote('Didn’t catch enough audio yet — speak clearly again, or type your prompt below.');
          window.setTimeout(() => {
            if (liveModeRef.current) startLiveListeningTurn();
          }, 350);
          return;
        }
        setLivePhase('device_ready');
        setLiveStatusNote(msg || 'Tap the microphone below to record your next turn.');
      }
    };

    try {
      recorder.start(250);
    } catch {
      try {
        recorder.start();
      } catch {
        setLivePhase('device_ready');
        setLiveStatusNote('Tap the microphone below to record your voice note directly.');
        return;
      }
    }

    const analyser = liveAnalyserRef.current;
    if (analyser) {
      const dataArray = new Uint8Array(analyser.fftSize);
      const startedAt = Date.now();

      const monitor = () => {
        if (!liveModeRef.current || recorder.state === 'inactive') return;
        analyser.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const norm = (dataArray[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        setLiveAudioLevel(Math.min(100, Math.round(rms * 320)));

        const now = Date.now();
        if (rms > 0.038) {
          liveSpeechDetectedRef.current = true;
          liveSilenceSinceRef.current = null;
        } else if (liveSpeechDetectedRef.current && now - startedAt >= 900) {
          if (liveSilenceSinceRef.current === null) {
            liveSilenceSinceRef.current = now;
          } else if (now - liveSilenceSinceRef.current >= 1650) {
            triggerStop();
            return;
          }
        } else if (now - startedAt >= 16_000) {
          setLiveStatusNote('Tap "Send now" when finished, keep speaking, or type below.');
        }

        liveRafRef.current = requestAnimationFrame(monitor);
      };
      liveRafRef.current = requestAnimationFrame(monitor);
    }

    liveTurnTimeoutRef.current = window.setTimeout(() => {
      triggerStop();
    }, 90_000);
  };

  const sendLiveTextTurn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    unlockAudioPlayback();
    const prompt = liveTextDraft.trim();
    if (!prompt || sending) return;
    setLiveTextDraft('');
    cleanupLiveAudioMonitors();
    stopSpeakingReply();
    const activeRec = liveRecorderRef.current;
    liveRecorderRef.current = null;
    if (activeRec && activeRec.state !== 'inactive') {
      try {
        activeRec.onstop = null;
        activeRec.stop();
      } catch {
        // ignore
      }
    }
    setLiveErrorMsg('');
    setLiveLastUserText(prompt);
    setLivePhase('thinking');
    setLiveStatusNote('Eminex AI is preparing an executive response...');
    const reply = await sendMessage(prompt, false, undefined, { skipAutoSpeak: true });
    if (!liveModeRef.current) return;
    if (!reply) {
      setLiveLastAiText('I could not generate a response right now. Please try sending your prompt again.');
      setLiveStatusNote('Ready — tap the microphone or type below.');
      if (liveStreamRef.current?.active) {
        startLiveListeningTurn();
      } else {
        setLivePhase('device_ready');
      }
      return;
    }
    setLiveLastAiText(reply);
    setLivePhase('speaking');
    setLiveStatusNote('Speaking audibly — tap Interrupt anytime to reply.');
    if (autoSpeakReplies) {
      speakForLiveTurn(reply, () => {
        if (!liveModeRef.current) return;
        if (liveStreamRef.current?.active) {
          startLiveListeningTurn();
        } else {
          setLivePhase('device_ready');
          setLiveStatusNote('Tap the microphone to reply by voice.');
        }
      });
    } else if (liveStreamRef.current?.active) {
      startLiveListeningTurn();
    } else {
      setLivePhase('device_ready');
      setLiveStatusNote('Tap the microphone to reply by voice.');
    }
  };

  // On-demand microphone request: ALWAYS triggers navigator.mediaDevices.getUserMedia
  // right when the user clicks to converse with Eminex AI!
  const requestLiveMicrophoneAccess = async () => {
    if (sending || voiceStage === 'transcribing') return;
    unlockAudioPlayback();
    stopSpeakingReply();
    setLiveErrorMsg('');
    setLiveStatusNote('Allow microphone access in your browser prompt to converse live with Eminex AI...');
    setLivePhase('connecting');
    setLiveVoiceOpen(true);
    liveModeRef.current = true;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setLivePhase('device_ready');
      setLiveStatusNote(
        `Browser live streaming isn't available here — tap Record Voice Note or upload an audio clip in ${activeLanguageMeta.name}.`
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!liveModeRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      liveStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        await ctx.resume().catch(() => {});
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        liveAudioCtxRef.current = ctx;
        liveAnalyserRef.current = analyser;
      }

      startLiveListeningTurn();
    } catch (err: any) {
      if (!liveModeRef.current) return;
      const errName = String(err?.name || '');
      const denied = errName === 'NotAllowedError' || errName === 'PermissionDeniedError';
      setLivePhase('device_ready');
      setLiveStatusNote(
        denied
          ? 'Microphone access was blocked or dismissed. Allow microphone access in your browser bar and tap Retry Allow Mic, or use Record Voice Note below.'
          : 'Could not open live microphone. Tap Retry Allow Mic or record a voice note below.'
      );
    }
  };

  const handleAcceptChatMicrophone = async () => {
    if (requestingMicPermission) return;
    unlockAudioPlayback();
    setRequestingMicPermission(true);
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        try {
          window.sessionStorage.setItem('eminex_chat_mic_decision', 'accepted');
        } catch {
          // ignore
        }
        setMicPermissionPromptOpen(false);
        notify('Microphone access accepted. Voice chat and dictation are ready.', 'success');
      } else {
        try {
          window.sessionStorage.setItem('eminex_chat_mic_decision', 'accepted');
        } catch {
          // ignore
        }
        setMicPermissionPromptOpen(false);
        notify('You can now chat with Eminex AI or upload voice notes.', 'info');
      }
    } catch {
      try {
        window.sessionStorage.setItem('eminex_chat_mic_decision', 'accepted');
      } catch {
        // ignore
      }
      setMicPermissionPromptOpen(false);
      notify(
        'Voice mode enabled. Tap the microphone or Talk button to speak or record a voice clip.',
        'info'
      );
    } finally {
      setRequestingMicPermission(false);
    }
  };

  const handleRejectChatMicrophone = () => {
    try {
      window.sessionStorage.setItem('eminex_chat_mic_decision', 'rejected');
    } catch {
      // ignore
    }
    setMicPermissionPromptOpen(false);
  };

  const startLiveVoiceConversation = async () => {
    if (sending || voiceStage === 'transcribing') return;
    setLiveLastUserText('');
    setLiveLastAiText('');
    await requestLiveMicrophoneAccess();
  };

  const interruptAndSpeak = () => {
    stopSpeakingReply();
    if (!liveModeRef.current) return;
    if (liveStreamRef.current?.active) {
      startLiveListeningTurn();
    } else {
      void requestLiveMicrophoneAccess();
    }
  };

  useEffect(() => {
    return () => {
      liveModeRef.current = false;
      streamAbortRef.current?.abort();
      ttsAbortRef.current?.abort();
      if (liveRafRef.current !== null) cancelAnimationFrame(liveRafRef.current);
      if (liveTurnTimeoutRef.current !== null) window.clearTimeout(liveTurnTimeoutRef.current);
      if (dictateRecorderRef.current && dictateRecorderRef.current.state !== 'inactive') {
        try {
          dictateRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (dictateStreamRef.current) {
        dictateStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (liveRecorderRef.current && liveRecorderRef.current.state !== 'inactive') {
        try {
          liveRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (liveStreamRef.current) {
        liveStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (liveAudioCtxRef.current) {
        liveAudioCtxRef.current.close().catch(() => {});
      }
      if (ttsPlayerRef.current) {
        try {
          ttsPlayerRef.current.pause();
        } catch {
          // ignore
        }
      }
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // ignore
      }
    };
  }, []);

  const submitResponseFeedback = async (
    msg: Message,
    rating: 'helpful' | 'not_helpful',
    reason = ''
  ) => {
    setSubmittingRating(true);
    try {
      await apiRequest('/api/feedback/response', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: msg.conversationId,
          messageId: msg.id,
          rating,
          reason,
          feature: problemMode ? 'counselor_problem_mode' : 'counselor',
        }),
      });
      setRatings((prev) => ({ ...prev, [msg.id]: rating }));
      setFeedbackReasonTarget(null);
      setFeedbackReasonText('');
      notify(
        rating === 'helpful'
          ? 'Thanks! Marked response as helpful.'
          : 'Feedback logged. This helps Eminex improve advisory quality.',
        'info'
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to save response feedback.', 'error');
    } finally {
      setSubmittingRating(false);
    }
  };

  useEffect(() => {
    const prompt = initialPrompt?.trim();
    if (!prompt || lastAutoPromptRef.current === prompt) return;
    lastAutoPromptRef.current = prompt;
    onInitialPromptConsumed?.();
    void sendMessage(prompt, true);
  }, [initialPrompt]);

  const handleRename = async (id: string) => {
    if (!renameText.trim()) {
      setRenamingId(null);
      return;
    }
    try {
      const res = await apiRequest<{ conversation: Conversation }>(`/api/conversations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: renameText.trim() }),
      });
      onConversationsChange(conversations.map((c) => (c.id === id ? res.conversation : c)));
      setRenamingId(null);
    } catch (err: any) {
      notify(err?.message || 'Unable to rename conversation.', 'error');
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await apiRequest(`/api/conversations/${id}`, { method: 'DELETE' });
      const next = conversations.filter((c) => c.id !== id);
      onConversationsChange(next);
      if (activeConvId === id) {
        setActiveConvId(next[0]?.id ?? null);
      }
      notify('Conversation deleted.', 'info');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete conversation.', 'error');
    }
  };

  const copyMessage = async (msg: Message) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1800);
    } catch {
      notify('Unable to copy text.', 'error');
    }
  };

  const saveInsight = async (msg: Message) => {
    try {
      const firstLine = msg.content.split('\n').find((l) => l.trim()) || 'Counselor Insight';
      await apiRequest('/api/saved-items', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'counselor',
          title: firstLine.replace(/^#+\s*/, '').slice(0, 120),
          content: msg.content,
          tags: ['counselor'],
        }),
      });
      notify('Response saved to Insights.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save response.', 'error');
    }
  };

  const exportThreadMarkdown = () => {
    if (!activeConversation || messages.length === 0) return;
    const md = [
      `# ${activeConversation.title}`,
      `Exported: ${new Date().toISOString()}`,
      '',
      ...messages.map((m) => `### ${m.role === 'user' ? 'Founder' : 'Eminex AI'}\n\n${m.content}\n`),
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eminex-${activeConversation.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const createActionFromAdvice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAction(true);
    try {
      await apiRequest('/api/action-plans', {
        method: 'POST',
        body: JSON.stringify({
          task: actionTask,
          notes: actionNotes,
          priority: 'High',
          status: 'Not started',
          domain: 'general',
        }),
      });
      setActionModalOpen(false);
      setActionTask('');
      setActionNotes('');
      onActionCreated();
      notify('Added to Action Plans.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to create action item.', 'error');
    } finally {
      setSavingAction(false);
    }
  };

  const renderSidebarBody = () => (
    <div className="flex h-full flex-col">
      <div className="p-3 space-y-2.5 border-b border-slate-200/80 dark:border-slate-800/80">
        <button
          type="button"
          onClick={() => void createNewConversation()}
          className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0D1422] px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-blue-500/60 transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <MessageSquarePlus className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span>New chat</span>
          </span>
          <span className="text-[10px] font-normal text-slate-400">Eminex AI</span>
        </button>

        <div className="flex rounded-lg bg-slate-100 dark:bg-[#070B14] p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => setSubTab('chat')}
            className={`flex-1 rounded-md py-1.5 transition-colors cursor-pointer ${
              subTab === 'chat'
                ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Chats
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('saved');
              setMobileSidebarOpen(false);
            }}
            className={`flex-1 rounded-md py-1.5 transition-colors cursor-pointer ${
              subTab === 'saved'
                ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Saved Insights
          </button>
        </div>

        {subTab === 'chat' && (
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats..."
              aria-label="Search conversations"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filteredConversations.length === 0 ? (
          <p className="py-8 px-3 text-center text-xs text-slate-500 dark:text-slate-400">
            No conversations yet. Start a new chat above.
          </p>
        ) : (
          filteredConversations.map((conv) => {
            const active = conv.id === activeConvId && subTab === 'chat';
            return (
              <div
                key={conv.id}
                className={`group rounded-lg px-2.5 py-2 transition-colors ${
                  active
                    ? 'bg-slate-200/75 dark:bg-slate-800/90 text-slate-900 dark:text-white'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                }`}
              >
                {renamingId === conv.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleRename(conv.id);
                    }}
                  >
                    <input
                      autoFocus
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={() => void handleRename(conv.id)}
                      className="w-full rounded border border-blue-500 bg-white dark:bg-[#070B14] px-2 py-1 text-xs"
                    />
                  </form>
                ) : (
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSubTab('chat');
                        setActiveConvId(conv.id);
                        setMobileSidebarOpen(false);
                      }}
                      className="flex-1 flex items-center gap-2 text-left min-w-0 cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate text-xs font-medium">{conv.title}</span>
                    </button>
                    <div className="flex items-center gap-0.5 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        aria-label="Rename conversation"
                        onClick={() => {
                          setRenamingId(conv.id);
                          setRenameText(conv.title);
                        }}
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                      >
                        <Edit2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={() => void handleDeleteConversation(conv.id)}
                        className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {profile.companyName && (
        <div className="p-3 border-t border-slate-200/80 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400 truncate">
          Grounded in <span className="font-medium text-slate-700 dark:text-slate-200">{profile.companyName}</span>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative flex h-[calc(100vh-8.5rem)] min-h-[580px] w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A101D]">
      {/* Desktop ChatGPT-Style History Sidebar */}
      {sidebarOpen && (
        <aside className="hidden lg:flex w-64 xl:w-72 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#070B14]">
          {renderSidebarBody()}
        </aside>
      )}

      {/* Mobile Drawer Sidebar */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-slate-50 dark:bg-[#070B14] border-r border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="flex items-center justify-between px-3 pt-3">
              <span className="font-display text-xs font-bold uppercase tracking-wider text-slate-500">
                Counselor Threads
              </span>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close chat history"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderSidebarBody()}
          </aside>
        </div>
      )}

      {/* Main ChatGPT-Style Canvas */}
      <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-[#0A101D]">
        {/* Minimal Top Header */}
        <header className="flex items-center justify-between gap-2 px-3 sm:px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open chat threads"
              className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Hide chat sidebar' : 'Show chat sidebar'}
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <img
                src={EMINEX_PRIMARY_LOGO_SRC}
                alt="Eminex AI"
                className="h-6 w-6 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
              <span className="truncate font-display text-sm font-semibold text-slate-900 dark:text-white">
                {subTab === 'saved'
                  ? 'Saved Insights'
                  : activeConversation?.title || 'Eminex AI'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {subTab === 'chat' && (
              <>
                <button
                  type="button"
                  onClick={() => setProblemMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    problemMode
                      ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-500/50'
                  }`}
                >
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {problemMode ? 'Deep Diagnosis' : 'Diagnose'}
                  </span>
                </button>

                {user && (
                  <select
                    aria-label="Conversation AI language"
                    disabled={updatingLang}
                    value={activeLanguage}
                    onChange={(e) => void handleConversationLanguageChange(e.target.value as LanguageCode)}
                    className="max-w-[130px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1422] px-2 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => {
                      const unlocked = canAccessLanguage(user.subscriptionTier, l.code, user.role);
                      return (
                        <option key={l.code} value={l.code} disabled={!unlocked}>
                          {l.nativeName}
                          {unlocked ? '' : ` · ${l.minTier}`}
                        </option>
                      );
                    })}
                  </select>
                )}

                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={exportThreadMarkdown}
                    title="Export conversation as Markdown"
                    aria-label="Export conversation"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-500/50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="hidden md:inline">Export</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void createNewConversation()}
                  title="Start new chat"
                  aria-label="New chat"
                  className="lg:hidden inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </header>

        {subTab === 'saved' ? (
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 max-w-4xl mx-auto w-full space-y-4">
            {savedItems.length === 0 ? (
              <EmptyState
                title="No saved insights yet"
                description="Bookmark important AI recommendations inside any Counselor chat to review them here."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {savedItems.map((item) => (
                  <Card key={item.id} className="flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </h3>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/api/saved-items/${item.id}`, { method: 'DELETE' });
                              setSavedItems((prev) => prev.filter((x) => x.id !== item.id));
                              notify('Saved insight removed.', 'info');
                            } catch (err: any) {
                              notify(err?.message || 'Unable to remove saved insight.', 'error');
                            }
                          }}
                          aria-label="Delete saved insight"
                          className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {item.sourceType} · {new Date(item.createdAt).toLocaleDateString()}
                      </p>
                      <div className="mt-3 max-h-60 overflow-y-auto pr-1">
                        <MarkdownView content={item.content} />
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Scrollable Message Thread */}
            <div className="flex-1 overflow-y-auto">
              <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 space-y-6">
                {memoryWarning && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
                    <span>{memoryWarning}</span>
                    <button
                      type="button"
                      onClick={() => setMemoryWarning(null)}
                      className="text-amber-700 dark:text-amber-300 hover:opacity-80 cursor-pointer"
                      aria-label="Dismiss memory notice"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {error && (
                  <ErrorBanner
                    message={error}
                    onRetry={lastFailedPrompt ? () => void sendMessage(lastFailedPrompt) : undefined}
                  />
                )}

                {loadingMsgs ? (
                  <LoadingSkeleton rows={4} />
                ) : messages.length === 0 && !sending && !streamingReply ? (
                  <div className="py-6 sm:py-10 flex flex-col items-center text-center space-y-7">
                    {actionContinuation?.hasIncompletePlan &&
                      !continuationDismissed &&
                      actionContinuation.prompt && (
                        <div className="w-full text-left rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              Action Plan Continuation
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {actionContinuation.prompt}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              onClick={() => {
                                setContinuationDismissed(true);
                                void sendMessage(
                                  `Yes, let's continue my ${actionContinuation.title} action plan and review what to do next.`
                                );
                              }}
                            >
                              Continue Plan
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setContinuationDismissed(true)}
                            >
                              Not now
                            </Button>
                          </div>
                        </div>
                      )}

                    <div className="space-y-3 max-w-xl">
                      <div className="mx-auto h-12 w-12 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm">
                        <img
                          src={EMINEX_PRIMARY_LOGO_SRC}
                          alt="Eminex AI"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                        What business challenge can we solve today?
                      </h1>
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        {profile.companyName
                          ? `Counseling ${profile.companyName} with instant strategic depth and audible executive voice.`
                          : 'Ask anything—from pricing and sales recovery to operations, strategy, or live voice advisory.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={voiceStage === 'transcribing' || sending}
                        onClick={() => void startLiveVoiceConversation()}
                      >
                        <Headphones className="h-4 w-4" />
                        <span>Converse by Voice</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={voiceStage === 'transcribing' || sending}
                        loading={voiceStage === 'transcribing'}
                        onClick={openVoiceNoteUpload}
                      >
                        <Upload className="h-4 w-4" />
                        <span>Upload Voice Note</span>
                      </Button>
                    </div>

                    <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                      {Array.from(new Set([...(suggestedPrompts || []), ...STARTER_PROMPTS]))
                        .slice(0, 4)
                        .map((p, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              const shouldDiagnose =
                                idx === 0 ||
                                p.toLowerCase().includes('diagnos') ||
                                p.toLowerCase().includes('solve');
                              setProblemMode(shouldDiagnose);
                              void sendMessage(p, false, shouldDiagnose);
                            }}
                            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1422] p-4 text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-200 hover:border-blue-500/60 hover:bg-white dark:hover:bg-[#11192A] transition-colors cursor-pointer"
                          >
                            {p}
                          </button>
                        ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isLastAssistant = m.role === 'assistant' && idx === messages.length - 1;
                    const isEditingThis = m.role === 'user' && editingMessageId === m.id;
                    const isSpeakingThis = speakingReply && speakingMessageId === m.id;
                    const isLoadingAudioThis = loadingAudioMessageId === m.id;

                    if (m.role === 'user') {
                      return (
                        <div key={m.id} className="group flex flex-col items-end">
                          <div className="max-w-[85%] sm:max-w-[75%] rounded-3xl bg-slate-100 dark:bg-slate-800 px-4 py-2.5 text-slate-900 dark:text-slate-100">
                            {isEditingThis ? (
                              <div className="space-y-2 min-w-[240px]">
                                <textarea
                                  rows={3}
                                  value={editingMessageText}
                                  onChange={(e) => setEditingMessageText(e.target.value)}
                                  className="w-full rounded-xl border border-blue-400 bg-white dark:bg-[#070B14] text-slate-900 dark:text-slate-100 px-3 py-2 text-xs focus:outline-none"
                                />
                                <div className="flex justify-end gap-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setEditingMessageId(null);
                                      setEditingMessageText('');
                                    }}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    size="sm"
                                    loading={sending}
                                    onClick={() => void handleSaveEditedMessage(m.id)}
                                  >
                                    Update &amp; Send
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <p className="text-sm whitespace-pre-wrap leading-relaxed">{m.content}</p>
                            )}
                          </div>
                          {!isEditingThis && !String(m.id).startsWith('temp-') && (
                            <div className="mt-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMessageId(m.id);
                                  setEditingMessageText(m.content);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                              >
                                <Edit2 className="h-3 w-3" />
                                <span>Edit</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    }

                    // ChatGPT-style unboxed open-canvas AI response
                    return (
                      <div key={m.id} className="group flex items-start gap-3 sm:gap-4">
                        <div className="h-7 w-7 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 mt-0.5 bg-slate-900">
                          <img
                            src={EMINEX_PRIMARY_LOGO_SRC}
                            alt="Eminex AI"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="flex-1 min-w-0 space-y-2.5">
                          <div className="text-slate-800 dark:text-slate-100 leading-relaxed">
                            <MarkdownView content={m.content} />
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 pt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <button
                              type="button"
                              onClick={() => void copyMessage(m)}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              title="Copy response"
                            >
                              {copiedId === m.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>{copiedId === m.id ? 'Copied' : 'Copy'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (isSpeakingThis || isLoadingAudioThis) {
                                  stopSpeakingReply();
                                } else {
                                  unlockAudioPlayback();
                                  speakReplyText(m.content, m.id);
                                }
                              }}
                              className={`inline-flex items-center gap-1 cursor-pointer ${
                                isSpeakingThis || isLoadingAudioThis
                                  ? 'text-blue-600 dark:text-blue-400 font-medium'
                                  : 'hover:text-slate-900 dark:hover:text-white'
                              }`}
                              title="Listen to Eminex AI speak this response"
                            >
                              {isLoadingAudioThis ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : isSpeakingThis ? (
                                <Square className="h-3 w-3 fill-current" />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {isLoadingAudioThis
                                  ? 'Preparing voice...'
                                  : isSpeakingThis
                                  ? 'Stop voice'
                                  : 'Listen'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void saveInsight(m)}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <Bookmark className="h-3.5 w-3.5" />
                              <span>Save</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setActionTask('');
                                setActionNotes(m.content.slice(0, 600));
                                setActionModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <CheckSquare className="h-3.5 w-3.5" />
                              <span>Action</span>
                            </button>

                            {isLastAssistant && (
                              <button
                                type="button"
                                disabled={regenerating || sending}
                                onClick={() => void handleRegenerateResponse()}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white disabled:opacity-50 cursor-pointer"
                              >
                                <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                                <span>{regenerating ? 'Regenerating...' : 'Regenerate'}</span>
                              </button>
                            )}

                            <span className="h-3 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

                            <button
                              type="button"
                              aria-label="Mark helpful"
                              onClick={() => void submitResponseFeedback(m, 'helpful')}
                              className={`p-0.5 cursor-pointer ${
                                ratings[m.id] === 'helpful'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'hover:text-emerald-500'
                              }`}
                            >
                              <ThumbsUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Mark not helpful"
                              onClick={() => {
                                setFeedbackReasonTarget(m);
                                setFeedbackReasonText('');
                              }}
                              className={`p-0.5 cursor-pointer ${
                                ratings[m.id] === 'not_helpful'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'hover:text-amber-500'
                              }`}
                            >
                              <ThumbsDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}

                {/* Real-time streaming AI text turn */}
                {sending && streamingReply && (
                  <div className="flex items-start gap-3 sm:gap-4" aria-live="polite">
                    <div className="h-7 w-7 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 mt-0.5 bg-slate-900">
                      <img
                        src={EMINEX_PRIMARY_LOGO_SRC}
                        alt="Eminex AI"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0 text-slate-800 dark:text-slate-100 leading-relaxed">
                      <MarkdownView content={streamingReply} />
                    </div>
                  </div>
                )}

                {/* Immediate Three-Dot Thinking Indicator prior to first streamed token */}
                {(sending || regenerating) && !streamingReply && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="counselor-typing-indicator"
                    className="flex items-start gap-3 sm:gap-4"
                  >
                    <div className="h-7 w-7 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 mt-0.5 bg-slate-900">
                      <img
                        src={EMINEX_PRIMARY_LOGO_SRC}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="flex items-center gap-3 pt-1.5">
                      <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
                        <span className="h-2 w-2 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.3s]" />
                        <span className="h-2 w-2 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.15s]" />
                        <span className="h-2 w-2 rounded-full bg-blue-500 animate-bounce" />
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {regenerating
                          ? 'Generating updated perspective'
                          : problemMode
                          ? 'Diagnosing your business problem'
                          : 'Thinking'}
                      </span>
                    </div>
                  </div>
                )}

                {suggestedFollowUps.length > 0 && messages.length > 0 && !sending && !regenerating && (
                  <div className="pt-1 flex flex-wrap gap-2">
                    {suggestedFollowUps.map((followUp) => (
                      <button
                        key={followUp}
                        type="button"
                        onClick={() => void sendMessage(followUp)}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1422] px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:border-blue-500/60 transition-colors cursor-pointer text-left"
                      >
                        {followUp}
                      </button>
                    ))}
                  </div>
                )}

                {memoryCandidates.length > 0 && (
                  <div className="space-y-2">
                    {memoryCandidates.map((cand) => (
                      <div
                        key={cand.id}
                        className="rounded-2xl border border-blue-500/30 bg-blue-600/5 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <Brain className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              {cand.promptQuestion}
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                              {cand.title}: {cand.content}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            loading={savingCandidateId === cand.id}
                            onClick={() => void handleAcceptMemoryConsent(cand)}
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Remember</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setMemoryCandidates((prev) => prev.filter((c) => c.id !== cand.id))
                            }
                          >
                            Not now
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div ref={endRef} />
              </div>
            </div>

            {/* Bottom-Docked ChatGPT-Style Floating Composer */}
            <div className="px-3 sm:px-6 pb-4 pt-2 bg-gradient-to-t from-white via-white to-white/80 dark:from-[#0A101D] dark:via-[#0A101D] dark:to-[#0A101D]/80">
              <div className="max-w-3xl mx-auto w-full space-y-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                  }}
                  className="rounded-3xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0D1422] px-3.5 py-2.5 shadow-sm focus-within:border-blue-500/70 transition-colors"
                >
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/*,.m4a,.mp3,.ogg,.opus,.wav,.webm,.3gp"
                    onChange={handlePhoneAudioSelected}
                    className="hidden"
                    aria-label="Upload voice note"
                  />
                  <input
                    ref={phoneMicCaptureRef}
                    type="file"
                    accept="audio/*"
                    capture
                    onChange={handlePhoneAudioSelected}
                    className="hidden"
                    aria-label="Record with phone microphone"
                  />

                  <textarea
                    ref={messageTextareaRef}
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void sendMessage();
                      }
                    }}
                    placeholder={
                      voiceStage === 'recording'
                        ? 'Listening... tap mic again to transcribe into your message'
                        : problemMode
                        ? 'Describe your business problem — or tap Talk to speak directly...'
                        : 'Message Eminex AI...'
                    }
                    className="w-full max-h-[180px] resize-none bg-transparent px-1 py-1 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={openVoiceNoteUpload}
                        disabled={voiceStage === 'transcribing' || sending}
                        title="Upload voice note (VN)"
                        aria-label="Upload voice note"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Paperclip className="h-4 w-4" />
                      </button>

                      <select
                        aria-label="Advisor voice persona"
                        value={voicePersona}
                        onChange={(e) => setVoicePersona(e.target.value as VoicePersona)}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200"
                      >
                        {VOICE_PERSONAS.map((v) => (
                          <option key={v.value} value={v.value}>
                            {v.label}
                          </option>
                        ))}
                      </select>

                      {activeLanguage === 'en' && (
                        <select
                          aria-label="Voice dialect"
                          value={voiceDialect}
                          onChange={(e) => setVoiceDialect(e.target.value as VoiceDialect)}
                          className="hidden sm:inline-block rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          {VOICE_DIALECTS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (autoSpeakReplies) {
                            stopSpeakingReply();
                            setAutoSpeakReplies(false);
                          } else {
                            unlockAudioPlayback();
                            setAutoSpeakReplies(true);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200 hover:border-blue-500/60 transition-colors cursor-pointer"
                        aria-label={autoSpeakReplies ? 'Mute auto voice replies' : 'Enable auto voice replies'}
                      >
                        {autoSpeakReplies ? (
                          <Volume2 className={`h-3.5 w-3.5 ${speakingReply ? 'text-blue-500' : ''}`} />
                        ) : (
                          <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span className="hidden sm:inline">
                          {autoSpeakReplies ? 'Voice on' : 'Muted'}
                        </span>
                      </button>

                      {speakingReply && (
                        <button
                          type="button"
                          onClick={stopSpeakingReply}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-600/10 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 cursor-pointer"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          <span>Stop audio</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleInlineMicDictation()}
                        disabled={voiceStage === 'transcribing' || sending}
                        aria-label={voiceStage === 'recording' ? 'Stop dictation' : 'Dictate with microphone'}
                        title="Dictate message with your microphone"
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                          voiceStage === 'recording'
                            ? 'bg-red-600 text-white animate-pulse'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                        }`}
                      >
                        {voiceStage === 'transcribing' ? (
                          <RefreshCw className="h-4 w-4 animate-spin" />
                        ) : voiceStage === 'recording' ? (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Mic className="h-4 w-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void startLiveVoiceConversation()}
                        disabled={voiceStage === 'transcribing' || sending}
                        aria-label="Start live voice conversation"
                        title="Open live voice conversation with Eminex AI"
                        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 text-xs font-medium text-slate-800 dark:text-slate-100 hover:border-blue-500 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Headphones className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Talk</span>
                      </button>

                      {sending ? (
                        <button
                          type="button"
                          onClick={stopActiveGeneration}
                          aria-label="Stop response"
                          title="Stop generating"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
                        >
                          <Square className="h-3.5 w-3.5 fill-current" />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={!input.trim()}
                          aria-label="Send message"
                          title="Send message"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 transition-colors cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </form>
                <p className="text-center text-[11px] text-slate-400 dark:text-slate-500">
                  Eminex AI speaks in {activeLanguageMeta.name} ({voicePersona}) · Verify financial decisions before execution.
                </p>
              </div>
            </div>
          </>
        )}
      </div>

      {/* In-Chat Microphone Permission Gate (Accept or Reject before using the chat) */}
      <Modal
        open={micPermissionPromptOpen}
        onClose={handleRejectChatMicrophone}
        title="Microphone Access Permission"
        subtitle="Allow microphone access to speak with Eminex AI, or reject to continue with text chat."
      >
        <div
          data-testid="counselor-mic-permission-prompt"
          className="space-y-4 py-1 text-center"
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-600/10 text-blue-600 dark:text-blue-400">
            <Mic className="h-7 w-7" />
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Eminex AI can listen to your voice prompts and reply audibly in this chat interface. Choose whether to accept or reject microphone access before starting.
          </p>
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={requestingMicPermission}
              onClick={handleRejectChatMicrophone}
              data-testid="counselor-mic-reject"
            >
              Reject
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={requestingMicPermission}
              onClick={() => void handleAcceptChatMicrophone()}
              data-testid="counselor-mic-accept"
            >
              <Mic className="h-4 w-4" />
              <span>Accept Microphone</span>
            </Button>
          </div>
        </div>
      </Modal>

      {/* Live Voice Conversation Modal (On-Demand Mic Permission + Gemini TTS Audible Replies) */}
      <Modal
        open={liveVoiceOpen}
        onClose={endLiveVoiceConversation}
        title="Voice Conversation with Eminex AI"
        subtitle="Speak naturally — microphone permission is requested on demand and replies are spoken clearly."
      >
        <div className="w-full min-w-0 py-2 sm:py-3 flex flex-col items-center text-center space-y-4 sm:space-y-5 overflow-hidden">
          {(() => {
            const isMicReady = livePhase === 'device_ready' || livePhase === 'error';
            const handleCenterMicTap = () => {
              unlockAudioPlayback();
              if (livePhase === 'listening') {
                liveSendNowRef.current();
              } else if (livePhase === 'speaking') {
                interruptAndSpeak();
              } else if (isMicReady) {
                void requestLiveMicrophoneAccess();
              }
            };
            return (
              <>
                <div className="relative flex items-center justify-center h-24 w-24 sm:h-28 sm:w-28 shrink-0">
                  <div
                    className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                      livePhase === 'listening'
                        ? 'bg-blue-500/20'
                        : livePhase === 'speaking'
                        ? 'bg-emerald-500/20'
                        : isMicReady
                        ? 'bg-blue-500/15'
                        : 'bg-slate-400/15'
                    }`}
                    style={{
                      transform:
                        livePhase === 'listening'
                          ? `scale(${1 + Math.min(0.45, liveAudioLevel / 180)})`
                          : livePhase === 'speaking'
                          ? 'scale(1.16)'
                          : 'scale(1)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleCenterMicTap}
                    disabled={
                      livePhase === 'connecting' ||
                      livePhase === 'transcribing' ||
                      livePhase === 'thinking'
                    }
                    aria-label={
                      livePhase === 'listening'
                        ? 'Send current voice turn'
                        : livePhase === 'speaking'
                        ? 'Interrupt and speak'
                        : 'Allow microphone to speak'
                    }
                    className={`relative z-10 h-16 w-16 sm:h-20 sm:w-20 rounded-full flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer disabled:cursor-default ${
                      livePhase === 'listening' || isMicReady
                        ? 'bg-blue-600 hover:bg-blue-500 text-white'
                        : livePhase === 'speaking'
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-slate-800 text-white'
                    }`}
                  >
                    {livePhase === 'speaking' ? (
                      <Volume2 className="h-7 w-7 sm:h-8 sm:w-8" />
                    ) : livePhase === 'transcribing' ||
                      livePhase === 'thinking' ||
                      livePhase === 'connecting' ? (
                      <RefreshCw className="h-6 w-6 sm:h-7 sm:w-7 animate-spin" />
                    ) : (
                      <Mic className="h-7 w-7 sm:h-8 sm:w-8" />
                    )}
                  </button>
                </div>

                <div className="w-full max-w-full min-w-0 space-y-1.5 px-1">
                  <div className="flex items-center justify-center gap-2">
                    <p className="font-display text-base font-semibold text-slate-900 dark:text-white break-words">
                      {livePhase === 'connecting' && 'Requesting microphone permission...'}
                      {livePhase === 'listening' && 'Listening...'}
                      {livePhase === 'device_ready' && 'Allow Microphone or Record Clip'}
                      {livePhase === 'transcribing' && 'Transcribing your voice'}
                      {livePhase === 'thinking' && 'Eminex AI is thinking'}
                      {livePhase === 'speaking' && 'Eminex AI is speaking...'}
                      {livePhase === 'error' && 'Tap Microphone to Speak'}
                    </p>
                    {(livePhase === 'transcribing' ||
                      livePhase === 'thinking' ||
                      livePhase === 'connecting') && (
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.3s]" />
                        <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.15s]" />
                        <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-bounce" />
                      </span>
                    )}
                  </div>
                  <p className="w-full text-xs text-slate-500 dark:text-slate-400 leading-relaxed break-words">
                    {livePhase === 'error' ? liveErrorMsg || liveStatusNote : liveStatusNote}
                  </p>
                  {user && (
                    <div className="w-full min-w-0 pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
                      <select
                        aria-label="Live voice language"
                        disabled={updatingLang}
                        value={activeLanguage}
                        onChange={(e) =>
                          void handleConversationLanguageChange(e.target.value as LanguageCode)
                        }
                        className="w-full sm:w-auto max-w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs text-slate-700 dark:text-slate-200 truncate"
                      >
                        {SUPPORTED_LANGUAGES.map((l) => {
                          const unlocked = canAccessLanguage(
                            user.subscriptionTier,
                            l.code,
                            user.role
                          );
                          return (
                            <option key={l.code} value={l.code} disabled={!unlocked}>
                              {l.nativeName} ({l.name})
                              {unlocked ? '' : ` — ${l.minTier}`}
                            </option>
                          );
                        })}
                      </select>
                      <select
                        aria-label="Live voice persona"
                        value={voicePersona}
                        onChange={(e) => setVoicePersona(e.target.value as VoicePersona)}
                        className="w-full sm:w-auto max-w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs text-slate-700 dark:text-slate-200 truncate"
                      >
                        {VOICE_PERSONAS.map((v) => (
                          <option key={v.value} value={v.value}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      {isAdminRole && (
                        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                          All languages unlocked
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {(liveLastUserText || liveLastAiText) && (
                  <div className="w-full min-w-0 max-h-56 overflow-y-auto space-y-2 text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-3 text-xs break-words">
                    {liveLastUserText && (
                      <div>
                        <span className="font-semibold text-slate-500 dark:text-slate-400">
                          You:{' '}
                        </span>
                        <span className="text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words">
                          {liveLastUserText}
                        </span>
                      </div>
                    )}
                    {liveLastAiText && (
                      <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800">
                        <span className="font-semibold text-blue-600 dark:text-blue-400 block mb-1">
                          Eminex AI (Written &amp; Spoken):
                        </span>
                        <div className="text-slate-700 dark:text-slate-200 break-words">
                          <MarkdownView content={liveLastAiText} />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <form
                  onSubmit={sendLiveTextTurn}
                  className="w-full min-w-0 flex items-center gap-2 pt-1"
                >
                  <input
                    type="text"
                    value={liveTextDraft}
                    onChange={(e) => setLiveTextDraft(e.target.value)}
                    placeholder="Or type a message..."
                    className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!liveTextDraft.trim() || sending}
                    className="shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Send</span>
                  </Button>
                </form>

                <div className="w-full flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-2 pt-1">
                  {livePhase === 'listening' && (
                    <Button type="button" onClick={() => liveSendNowRef.current()}>
                      <Send className="h-4 w-4" />
                      <span>Send now</span>
                    </Button>
                  )}
                  {livePhase === 'speaking' && (
                    <Button type="button" onClick={interruptAndSpeak}>
                      <Mic className="h-4 w-4" />
                      <span>Interrupt &amp; speak</span>
                    </Button>
                  )}
                  {isMicReady && (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => void requestLiveMicrophoneAccess()}
                      >
                        <Mic className="h-4 w-4" />
                        <span>Retry Allow Mic</span>
                      </Button>
                      <Button type="button" variant="outline" onClick={openPhoneMicRecorder}>
                        <Mic className="h-4 w-4" />
                        <span>Record Device Mic</span>
                      </Button>
                      <Button type="button" variant="outline" onClick={openVoiceNoteUpload}>
                        <Upload className="h-4 w-4" />
                        <span>Upload Audio</span>
                      </Button>
                    </>
                  )}
                  <Button type="button" variant="danger" onClick={endLiveVoiceConversation}>
                    <PhoneOff className="h-4 w-4" />
                    <span>End</span>
                  </Button>
                </div>
              </>
            );
          })()}
        </div>
      </Modal>

      <Modal
        open={Boolean(feedbackReasonTarget)}
        onClose={() => setFeedbackReasonTarget(null)}
        title="Tell Eminex What Could Be Better"
        subtitle="Your feedback helps improve accuracy, tone, and business relevance."
      >
        <div className="space-y-4">
          <textarea
            rows={3}
            value={feedbackReasonText}
            onChange={(e) => setFeedbackReasonText(e.target.value)}
            placeholder="Optional: e.g. Too generic, missed my industry context, or unclear next steps..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFeedbackReasonTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              loading={submittingRating}
              onClick={() =>
                feedbackReasonTarget &&
                void submitResponseFeedback(feedbackReasonTarget, 'not_helpful', feedbackReasonText)
              }
            >
              Submit Feedback
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={actionModalOpen}
        onClose={() => setActionModalOpen(false)}
        title="Convert Advice into Action Plan Task"
      >
        <form onSubmit={createActionFromAdvice} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Action Task Title
            </label>
            <input
              required
              value={actionTask}
              onChange={(e) => setActionTask(e.target.value)}
              placeholder="e.g. Audit top 20 lost sales leads from last quarter"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Context Notes
            </label>
            <textarea
              rows={4}
              value={actionNotes}
              onChange={(e) => setActionNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3.5 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setActionModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingAction}>
              Save to Action Plans
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
