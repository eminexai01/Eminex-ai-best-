import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';
import type { AIProviderName } from '../../shared/types.ts';

export interface AIGenerateRequest {
  systemInstruction: string;
  prompt: string;
  history?: { role: 'user' | 'model'; text: string }[];
  inlineParts?: Array<{ mimeType: string; data: string }>;
  useGoogleSearch?: boolean;
  model?: string;
  responseSchema?: Schema;
  responseMimeType?: 'application/json' | 'text/plain';
  lowLatency?: boolean;
  timeoutMs?: number;
}

export interface AIGenerateResult {
  text: string;
  provider: AIProviderName;
  model: string;
  inputTokens: number;
  outputTokens: number;
  groundingSources?: Array<{ title: string; url: string }>;
}

export interface STTTranscribeRequest {
  audioBase64: string;
  mimeType: string;
  dialect?: string;
  languageName?: string;
  contextHint?: string;
}

export interface STTTranscribeResult {
  transcript: string;
  provider: AIProviderName;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface STTProvider {
  readonly name: AIProviderName;
  isConfigured(): boolean;
  transcribe(req: STTTranscribeRequest): Promise<STTTranscribeResult>;
}

export interface TTSSynthesizeRequest {
  text: string;
  voice?: 'Kore' | 'Charon' | 'Zephyr' | 'Puck' | 'Fenrir';
  language?: string;
  style?: string;
}

export interface TTSSynthesizeResult {
  audioBase64: string;
  mimeType: string;
  provider: AIProviderName;
  model: string;
}

export interface TTSProvider {
  readonly name: AIProviderName;
  isConfigured(): boolean;
  synthesize(req: TTSSynthesizeRequest): Promise<TTSSynthesizeResult>;
}

export interface AIProvider {
  readonly name: AIProviderName;
  isConfigured(): boolean;
  generate(req: AIGenerateRequest): Promise<AIGenerateResult>;
  generateStream?(
    req: AIGenerateRequest,
    onDelta: (chunk: string) => void
  ): Promise<AIGenerateResult>;
}

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const FAST_CHAT_GEMINI_MODEL = 'gemini-helium';
const FALLBACK_GEMINI_MODEL = 'gemini-helium';
const DEFAULT_STT_MODEL = 'gemini-3.5-transcribe';
const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const DEFAULT_AI_TIMEOUT_MS = 35_000;

// Centralized module-scope singleton clients powered by one server API key configuration
let cachedCoreAi: GoogleGenAI | null = null;
let cachedCoreApiKey: string | undefined;

function isValidGeminiApiKey(key: string | undefined): boolean {
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.trim().length > 0);
}

function getCoreAiClient(): GoogleGenAI {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!cachedCoreAi || cachedCoreApiKey !== key) {
    cachedCoreApiKey = key;
    cachedCoreAi = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedCoreAi;
}

// Dedicated module-scope v1beta client for audio transcription (SDK 3.x defaults to v1).
let cachedAudioAi: GoogleGenAI | null = null;
let cachedAudioApiKey: string | undefined;

function getAudioAiClient(): GoogleGenAI {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!cachedAudioAi || cachedAudioApiKey !== key) {
    cachedAudioApiKey = key;
    cachedAudioAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAi;
}

export interface CentralizedApiConfigStatus {
  configured: boolean;
  provider: AIProviderName;
  architecture: 'centralized_single_gateway';
  models: {
    primary: string;
    fastChat: string;
    fallback: string;
    speechToText: string;
    textToSpeech: string;
  };
  powersAllSubscriptions: true;
}

export function getCentralizedApiConfigStatus(): CentralizedApiConfigStatus {
  return {
    configured: isValidGeminiApiKey(process.env.GEMINI_API_KEY),
    provider: 'gemini',
    architecture: 'centralized_single_gateway',
    models: {
      primary: DEFAULT_GEMINI_MODEL,
      fastChat: FAST_CHAT_GEMINI_MODEL,
      fallback: FALLBACK_GEMINI_MODEL,
      speechToText: DEFAULT_STT_MODEL,
      textToSpeech: DEFAULT_TTS_MODEL,
    },
    powersAllSubscriptions: true,
  };
}

export function extractInteractionText(interaction: any): string {
  const direct = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
  if (direct) return direct;
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const collected: string[] = [];
  for (const step of steps) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          collected.push(block.text.trim());
        }
      }
    }
  }
  return collected.join(' ').trim();
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new AIProviderError(
          'The AI advisory request took too long to respond. Please try again with a slightly shorter prompt.',
          504
        )
      );
    }, timeoutMs);

    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export class GeminiAIProvider implements AIProvider {
  readonly name: AIProviderName = 'gemini';

  isConfigured(): boolean {
    return isValidGeminiApiKey(process.env.GEMINI_API_KEY);
  }

  private createClient(): GoogleGenAI {
    return getCoreAiClient();
  }

  async generate(req: AIGenerateRequest): Promise<AIGenerateResult> {
    if (!this.isConfigured()) {
      throw new AIProviderError(
        'AI service is not configured yet. Please check GEMINI_API_KEY in Settings > Secrets.',
        503
      );
    }

    const ai = this.createClient();
    const requestedModel = req.model || DEFAULT_GEMINI_MODEL;
    const paidRestrictedModels = new Set([
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-4-argon',
      'gemini-3-pro-image',
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-lite-image',
      'gemini-omni-1.2-flash',
      'genie-4',
      'lyria-3-clip-preview',
      'lyria-3-pro-preview',
    ]);
    let model = paidRestrictedModels.has(requestedModel) ? DEFAULT_GEMINI_MODEL : requestedModel;
    const timeoutMs = req.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;

    const config: Record<string, unknown> = {
      systemInstruction: req.systemInstruction,
    };

    if (req.useGoogleSearch) {
      config.tools = [{ googleSearch: {} }];
    } else {
      if (req.responseMimeType) {
        config.responseMimeType = req.responseMimeType;
      }
      if (req.responseSchema) {
        config.responseSchema = req.responseSchema;
        config.responseMimeType = 'application/json';
      }
    }

    if (req.lowLatency) {
      config.thinkingConfig = {
        thinkingLevel:
          model === FAST_CHAT_GEMINI_MODEL ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
      };
    }

    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const callPromise = (async () => {
          if (req.history && req.history.length > 0 && (!req.inlineParts || req.inlineParts.length === 0)) {
            const chat = ai.chats.create({
              model,
              config,
              history: req.history.map((turn) => ({
                role: turn.role,
                parts: [{ text: turn.text }],
              })),
            });
            return chat.sendMessage({ message: req.prompt });
          }

          if (req.inlineParts && req.inlineParts.length > 0) {
            const parts = [
              ...req.inlineParts.map((p) => ({
                inlineData: { mimeType: p.mimeType, data: p.data },
              })),
              { text: req.prompt },
            ];
            return ai.models.generateContent({
              model,
              contents: [{ role: 'user', parts }],
              config,
            });
          }

          return ai.models.generateContent({
            model,
            contents: req.prompt,
            config,
          });
        })();

        const attemptTimeoutMs =
          model !== FALLBACK_GEMINI_MODEL
            ? Math.min(timeoutMs, req.lowLatency ? 12_000 : 18_000)
            : timeoutMs;
        const response = await withTimeout(callPromise, attemptTimeoutMs);
        const text = (response.text ?? '').trim();
        if (!text) {
          throw new AIProviderError('The AI model returned an empty response. Please try again.', 502);
        }

        const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const groundingSources: Array<{ title: string; url: string }> = [];
        const seenUrls = new Set<string>();
        for (const chunk of rawChunks as Array<{ web?: { uri?: string; title?: string } }>) {
          const url = chunk?.web?.uri;
          if (url && !seenUrls.has(url)) {
            seenUrls.add(url);
            groundingSources.push({
              title: chunk.web?.title || url,
              url,
            });
          }
        }

        const usage = response.usageMetadata;
        return {
          text,
          provider: 'gemini',
          model,
          inputTokens: usage?.promptTokenCount ?? Math.ceil(req.prompt.length / 4),
          outputTokens: usage?.candidatesTokenCount ?? Math.ceil(text.length / 4),
          groundingSources: groundingSources.length ? groundingSources : undefined,
        };
      } catch (err: unknown) {
        lastError = err;
        const isTimeout = err instanceof AIProviderError && err.statusCode === 504;
        const info = classifyGeminiError(err);

        if (config.thinkingConfig && info.status === 400) {
          delete config.thinkingConfig;
          continue;
        }
        if (
          model !== FALLBACK_GEMINI_MODEL &&
          !info.isAuth &&
          (isTimeout ||
            info.isNotFound ||
            info.isQuotaExhausted ||
            info.isRateLimit ||
            info.status === 503 ||
            info.status === 500)
        ) {
          console.warn(
            `[AI] Model ${model} unavailable (${isTimeout ? 'timeout' : info.status || 'error'}), falling back to ${FALLBACK_GEMINI_MODEL}`
          );
          model = FALLBACK_GEMINI_MODEL;
          continue;
        }
        if (
          model !== DEFAULT_GEMINI_MODEL &&
          model !== FALLBACK_GEMINI_MODEL &&
          info.isAuth
        ) {
          model = DEFAULT_GEMINI_MODEL;
          continue;
        }
        if (isTimeout) {
          break;
        }
        if (info.retryable && attempt < maxAttempts) {
          const jitter = Math.floor(Math.random() * 250);
          const delayMs = Math.min(5000, 900 * Math.pow(2, attempt - 1) + jitter);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        break;
      }
    }

    throw normalizeProviderError(lastError, 'guidance');
  }

  async transcribe(req: STTTranscribeRequest): Promise<STTTranscribeResult> {
    if (!this.isConfigured()) {
      throw new AIProviderError(
        'Voice transcription service is not configured yet. Please check GEMINI_API_KEY in Settings > Secrets.',
        503
      );
    }

    const audioAi = getAudioAiClient();
    const normalizedMime = (req.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    const langNote = req.languageName
      ? `The speaker is likely speaking in ${req.languageName}${req.dialect ? ` (locale: ${req.dialect})` : ''}, or English. Transcribe faithfully in the exact language spoken without translating.`
      : req.dialect
      ? `The speaker may speak with a ${req.dialect} accent/cadence or local phrasing.`
      : 'The speaker may speak in English, Nigerian Pidgin, Hausa, Yoruba, Igbo, French, Swahili, Arabic, Amharic, or another language. Transcribe faithfully in the exact language spoken.';
    const prompt = `Transcribe the spoken audio verbatim into clear text, whether it is a brief greeting, everyday question, voice note, or business discussion.
${langNote}
Preserve names, product names, numbers, and natural phrasing cleanly. Return only the spoken words without commentary, timestamps, or speaker tags.${
      req.contextHint ? `\nContext hint: ${req.contextHint}` : ''
    }`;

    const tryTranscribe = async (modelName: string) => {
      return withTimeout(
        audioAi.interactions.create({
          model: modelName,
          input: [
            {
              type: 'audio',
              data: req.audioBase64,
              mime_type: normalizedMime,
            },
            {
              type: 'text',
              text: prompt,
            },
          ],
          store: false,
        } as any),
        35_000
      );
    };

    const modelsToTry = [DEFAULT_STT_MODEL, DEFAULT_GEMINI_MODEL, 'gemini-helium'];
    let lastError: unknown;

    for (const modelName of modelsToTry) {
      try {
        const interaction = await tryTranscribe(modelName);
        const transcript = extractInteractionText(interaction);
        if (!transcript) {
          throw new AIProviderError(
            'No clear speech was detected in the recording. Please try speaking closer to your microphone.',
            422
          );
        }
        const usage = (interaction as any)?.usage;
        return {
          transcript,
          provider: 'gemini',
          model: modelName,
          inputTokens: usage?.total_input_tokens ?? Math.ceil(req.audioBase64.length / 40),
          outputTokens: usage?.total_output_tokens ?? Math.ceil(transcript.length / 4),
        };
      } catch (err) {
        if (err instanceof AIProviderError && err.statusCode === 422) {
          throw err;
        }
        lastError = err;
        const info = classifyGeminiError(err);
        console.warn(
          `[AI][STT] Model ${modelName} failed (status=${info.status || 'unknown'}, mime=${normalizedMime}): ${info.rawMessage.slice(0, 220)}`
        );
        // Stop immediately on invalid API key (403); otherwise fall through to next multimodal model
        if (info.isAuth) {
          break;
        }
      }
    }

    throw normalizeProviderError(lastError, 'transcription');
  }

  async generateStream(
    req: AIGenerateRequest,
    onDelta: (chunk: string) => void
  ): Promise<AIGenerateResult> {
    if (!this.isConfigured()) {
      throw new AIProviderError(
        'AI service is not configured yet. Please check GEMINI_API_KEY in Settings > Secrets.',
        503
      );
    }

    const ai = this.createClient();
    const model = req.model || FAST_CHAT_GEMINI_MODEL;
    const thinkingLevel =
      model === FAST_CHAT_GEMINI_MODEL
        ? req.lowLatency
          ? 'minimal'
          : 'low'
        : 'low';

    const input: any =
      req.history && req.history.length > 0
        ? [
            ...req.history.map((turn) => ({
              type: turn.role === 'user' ? 'user_input' : 'model_output',
              content: [{ type: 'text', text: turn.text }],
            })),
            { type: 'user_input', content: [{ type: 'text', text: req.prompt }] },
          ]
        : req.prompt;

    try {
      const stream = (await withTimeout(
        ai.interactions.create({
          model,
          input,
          system_instruction: req.systemInstruction,
          generation_config: {
            thinking_level: thinkingLevel,
          },
          stream: true,
          store: false,
        } as any),
        req.timeoutMs ?? 20_000
      )) as unknown as AsyncIterable<any>;

      let fullText = '';
      let inputTokens = Math.ceil(req.prompt.length / 4);
      let outputTokens = 0;

      for await (const event of stream) {
        if (
          event?.event_type === 'step.delta' &&
          event?.delta?.type === 'text' &&
          typeof event.delta.text === 'string' &&
          event.delta.text.length > 0
        ) {
          fullText += event.delta.text;
          onDelta(event.delta.text);
        } else if (event?.event_type === 'interaction.completed' && event?.interaction) {
          const usage = event.interaction.usage;
          if (usage?.total_input_tokens) inputTokens = Number(usage.total_input_tokens);
          if (usage?.total_output_tokens) outputTokens = Number(usage.total_output_tokens);
          if (!fullText) {
            const fallbackText = extractInteractionText(event.interaction);
            if (fallbackText) {
              fullText = fallbackText;
              onDelta(fallbackText);
            }
          }
        }
      }

      const trimmed = fullText.trim();
      if (!trimmed) {
        throw new AIProviderError('Empty streamed interaction response', 502);
      }

      return {
        text: trimmed,
        provider: 'gemini',
        model,
        inputTokens,
        outputTokens: outputTokens || Math.ceil(trimmed.length / 4),
      };
    } catch (streamErr) {
      // If streaming already emitted partial output, do not duplicate; otherwise fall back smoothly to unary generate
      const info = classifyGeminiError(streamErr);
      if (info.isAuth) {
        throw normalizeProviderError(streamErr, 'guidance');
      }
      const res = await this.generate({
        ...req,
        model: req.model || FAST_CHAT_GEMINI_MODEL,
        lowLatency: true,
      });
      if (res.text) {
        onDelta(res.text);
      }
      return res;
    }
  }

  async synthesize(req: TTSSynthesizeRequest): Promise<TTSSynthesizeResult> {
    if (!this.isConfigured()) {
      throw new AIProviderError(
        'Voice synthesis service is not configured yet. Please check GEMINI_API_KEY in Settings > Secrets.',
        503
      );
    }

    const audioAi = getAudioAiClient();
    const spokenText = req.text.trim().slice(0, 2400);
    if (!spokenText) {
      throw new AIProviderError('Text is required to generate spoken audio.', 400);
    }

    const voice = req.voice || 'Kore';
    const language = req.language || 'en-US';
    const style =
      req.style ||
      'Articulate, poised, educated senior executive business advisor speaking audibly, warmly, and persuasively with refined diction and natural cadence.';

    try {
      const interaction = await withTimeout(
        audioAi.interactions.create({
          model: DEFAULT_TTS_MODEL,
          input: [
            {
              type: 'text',
              text: spokenText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language,
                voice,
              },
            ],
          },
          store: false,
        } as any),
        22_000
      );

      const audio = (interaction as any)?.output_audio;
      if (!audio?.data) {
        throw new AIProviderError('No spoken audio was returned by the TTS engine.', 502);
      }

      return {
        audioBase64: String(audio.data),
        mimeType: String(audio.mime_type || 'audio/wav'),
        provider: 'gemini',
        model: DEFAULT_TTS_MODEL,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      throw normalizeProviderError(err, 'guidance');
    }
  }
}

export class AIProviderError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 500, options?: ErrorOptions) {
    super(message, options);
    this.statusCode = statusCode;
  }
}

function classifyGeminiError(err: unknown): {
  status: number;
  isQuotaExhausted: boolean;
  isRateLimit: boolean;
  isAuth: boolean;
  isNotFound: boolean;
  retryable: boolean;
  rawMessage: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();
  const sdkStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;

  const isAuth =
    sdkStatus === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('api key not valid');

  const isNotFound = sdkStatus === 404 || lower.includes('not_found');

  const isQuotaExhausted =
    lower.includes('exceeded your current quota') ||
    lower.includes('check your plan and billing') ||
    lower.includes('limit: 0');

  const isRateLimit =
    !isQuotaExhausted &&
    (sdkStatus === 429 || lower.includes('resource_exhausted') || lower.includes('429'));

  const isTransientServer =
    sdkStatus === 503 ||
    sdkStatus === 500 ||
    lower.includes('unavailable') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed');

  return {
    status: sdkStatus,
    isQuotaExhausted,
    isRateLimit,
    isAuth,
    isNotFound,
    retryable: isRateLimit || isTransientServer,
    rawMessage,
  };
}

function normalizeProviderError(
  err: unknown,
  context: 'guidance' | 'transcription' = 'guidance'
): AIProviderError {
  if (err instanceof AIProviderError) return err;
  const info = classifyGeminiError(err);

  if (info.isAuth) {
    console.warn('[AI] Gemini API key verification failed (403).');
    return new AIProviderError(
      'AI API key could not be verified. Please check GEMINI_API_KEY in Settings > Secrets.',
      403,
      { cause: err }
    );
  }
  if (info.isQuotaExhausted) {
    console.warn('[AI] Gemini API quota exhausted (429 RESOURCE_EXHAUSTED).');
    return new AIProviderError(
      'Gemini API quota has been exceeded for the configured key. Upgrade your plan or select a billing-enabled Gemini API key in Settings > Secrets.',
      429,
      { cause: err }
    );
  }
  if (info.isRateLimit) {
    console.warn('[AI] Gemini API rate limit reached (429).');
    return new AIProviderError(
      'AI service rate limit is temporarily busy. Please wait a few seconds and try again.',
      429,
      { cause: err }
    );
  }
  if (info.isNotFound) {
    console.warn('[AI] Gemini model endpoint returned 404.');
    return new AIProviderError(
      'The configured AI model is temporarily unavailable. Please try again shortly.',
      502,
      { cause: err }
    );
  }

  console.warn('[AI] Upstream Gemini request failed:', info.rawMessage.slice(0, 240));
  if (context === 'transcription') {
    if (
      info.rawMessage.toLowerCase().includes('unsupported') ||
      info.rawMessage.toLowerCase().includes('mime')
    ) {
      return new AIProviderError(
        'This audio format could not be processed directly. Try Record with Phone Mic or type your message below.',
        400,
        { cause: err }
      );
    }
    return new AIProviderError(
      'Voice transcription hit a temporary issue. Tap Try Live Voice Again or type your message below.',
      502,
      { cause: err }
    );
  }
  return new AIProviderError(
    'Something went wrong generating AI guidance. Please try again.',
    502,
    { cause: err }
  );
}

const singletonGeminiProvider = new GeminiAIProvider();

export function getAIProvider(preferred: AIProviderName = 'gemini'): AIProvider {
  switch (preferred) {
    case 'gemini':
    default:
      return singletonGeminiProvider;
  }
}

export function getSTTProvider(preferred: AIProviderName = 'gemini'): STTProvider {
  switch (preferred) {
    case 'gemini':
    default:
      return singletonGeminiProvider;
  }
}

export function getTTSProvider(preferred: AIProviderName = 'gemini'): TTSProvider {
  switch (preferred) {
    case 'gemini':
    default:
      return singletonGeminiProvider;
  }
}

