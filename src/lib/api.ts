let inMemoryToken: string | null = null;
let onUnauthorizedCallback: ((err: ApiError) => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: ((err: ApiError) => void) | null): void {
  onUnauthorizedCallback = handler;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  isAbort?: boolean;
  constructor(message: string, status: number, isAbort = false, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.isAbort = isAbort;
  }
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiRequest<T = any>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { timeoutMs = 25_000, signal: externalSignal, ...fetchOptions } = options;

  const headers = new Headers(fetchOptions.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new ApiError('Request cancelled', 0, true);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
      credentials: 'include',
    });
  } catch (err: any) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    if (timedOut) {
      throw new ApiError('The request timed out. Please check your connection and try again.', 408);
    }
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      throw new ApiError('Request cancelled', 0, true);
    }
    throw new ApiError('Unable to reach Eminex servers. Please check your connection.', 0);
  }

  clearTimeout(timer);
  if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);

  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      'Something went wrong. Please try again.';
    const code = data && typeof data.code === 'string' ? data.code : undefined;
    const apiErr = new ApiError(message, response.status, false, code);
    if (
      response.status === 401 &&
      path !== '/api/auth/me' &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/signup') &&
      onUnauthorizedCallback
    ) {
      onUnauthorizedCallback(apiErr);
    }
    throw apiErr;
  }

  if (response.status === 204) {
    return {} as T;
  }

  if (data === null || typeof data !== 'object') {
    throw new ApiError(
      'Received an unexpected or empty response from the server. Please try again.',
      response.status || 502
    );
  }

  return data as T;
}

export async function apiStreamRequest<T = any>(
  path: string,
  options: ApiRequestOptions & {
    onDelta?: (chunk: string) => void;
  } = {}
): Promise<T> {
  const { timeoutMs = 45_000, signal: externalSignal, onDelta, ...fetchOptions } = options;

  const headers = new Headers(fetchOptions.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new ApiError('Request cancelled', 0, true);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
      credentials: 'include',
    });
  } catch (err: any) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    if (timedOut) {
      throw new ApiError('The request timed out. Please check your connection and try again.', 408);
    }
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      throw new ApiError('Request cancelled', 0, true);
    }
    throw new ApiError('Unable to reach Eminex servers. Please check your connection.', 0);
  }

  if (!response.ok) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    const text = await response.text().catch(() => '');
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      'Something went wrong. Please try again.';
    const code = data && typeof data.code === 'string' ? data.code : undefined;
    const apiErr = new ApiError(message, response.status, false, code);
    if (response.status === 401 && onUnauthorizedCallback) {
      onUnauthorizedCallback(apiErr);
    }
    throw apiErr;
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !response.body) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    const data = await response.json();
    return data as T;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: T | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx: number;
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        const lines = block.split('\n');
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          let evt: any;
          try {
            evt = JSON.parse(jsonStr);
          } catch {
            continue;
          }
          if (evt.type === 'delta' && typeof evt.chunk === 'string') {
            onDelta?.(evt.chunk);
          } else if (evt.type === 'done') {
            finalPayload = evt as T;
          } else if (evt.type === 'error') {
            throw new ApiError(evt.error || 'Stream error', 502);
          }
        }
      }
    }
  } catch (err: any) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    if (err instanceof ApiError) throw err;
    if (timedOut) {
      throw new ApiError('The request timed out. Please check your connection and try again.', 408);
    }
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      throw new ApiError('Request cancelled', 0, true);
    }
    throw new ApiError(err?.message || 'Stream interrupted. Please try again.', 502);
  }

  clearTimeout(timer);
  if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);

  if (!finalPayload) {
    throw new ApiError('Response stream closed before completion. Please try again.', 502);
  }
  return finalPayload;
}
