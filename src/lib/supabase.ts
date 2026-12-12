import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  clearSupabaseNetworkFailure,
  createNetworkPausedResponse,
  isAuthEndpoint,
  isOfflineBrowser,
  isSupabaseNetworkPaused,
  isTransientNetworkError,
  markSupabaseNetworkFailure,
} from './supabaseNetwork';

export {
  clearSupabaseNetworkFailure,
  isSupabaseNetworkPaused,
  isTransientNetworkError,
  markSupabaseNetworkFailure,
} from './supabaseNetwork';

export class SupabaseNotConfiguredError extends Error {
  constructor(
    message = 'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in environment variables.',
  ) {
    super(message);
    this.name = 'SupabaseNotConfiguredError';
  }
}

const rawUrl = (
  import.meta.env.VITE_SUPABASE_URL ??
  import.meta.env.NEXT_PUBLIC_SUPABASE_URL ??
  ''
).trim();
const rawAnonKey = (
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  ''
).trim();

function isValidHttpUrl(value: string): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = isValidHttpUrl(rawUrl) && rawAnonKey.length > 0;

const RETRYABLE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
let autoRefreshPausedByNetwork = false;

function pauseAutoRefreshForNetwork(): void {
  if (!supabase || autoRefreshPausedByNetwork) return;
  autoRefreshPausedByNetwork = true;
  void supabase.auth.stopAutoRefresh().catch(() => {});
}

function resumeAutoRefreshAfterRecovery(): void {
  if (!supabase || !autoRefreshPausedByNetwork) return;
  autoRefreshPausedByNetwork = false;
  void supabase.auth.startAutoRefresh().catch(() => {});
}

function isReplayableBody(body: BodyInit | null | undefined): boolean {
  if (body === undefined || body === null) return true;
  if (typeof body === 'string') return true;
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return true;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return true;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return true;
  return false;
}

const DEFAULT_REST_TIMEOUT_MS = 8_000;
const DEFAULT_MEDIA_OR_AUTH_TIMEOUT_MS = 14_000;

export async function resilientSupabaseFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (isOfflineBrowser() || isSupabaseNetworkPaused()) {
    return createNetworkPausedResponse();
  }

  const method = (
    init?.method ||
    (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
  ).toUpperCase();
  const isAuth = isAuthEndpoint(input);
  const canRetry = !isAuth && (RETRYABLE_METHODS.has(method) || isReplayableBody(init?.body));
  const maxAttempts = canRetry ? 2 : 1;
  const timeoutMs = isAuth || method === 'POST' ? DEFAULT_MEDIA_OR_AUTH_TIMEOUT_MS : DEFAULT_REST_TIMEOUT_MS;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const callerSignal = init?.signal;

    const onCallerAbort = () => {
      controller?.abort(callerSignal?.reason);
    };

    if (controller) {
      if (callerSignal?.aborted) {
        controller.abort(callerSignal.reason);
      } else if (callerSignal) {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error('Supabase request timeout'));
      }, timeoutMs);
    }

    try {
      const nextInit: RequestInit = {
        ...(init ? init : {}),
        ...(attempt > 0 ? { cache: 'no-store' } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      };
      const response = await fetch(input, nextInit);
      clearSupabaseNetworkFailure();
      resumeAutoRefreshAfterRecovery();
      return response;
    } catch (err) {
      const finalError = timedOut
        ? new Error('Supabase request timed out')
        : err;
      lastError = finalError;
      const isCallerAbort =
        !timedOut &&
        ((err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError') ||
          Boolean(callerSignal?.aborted));
      if (isCallerAbort) {
        throw err;
      }

      if (attempt >= maxAttempts - 1) {
        if (timedOut || isTransientNetworkError(finalError)) {
          markSupabaseNetworkFailure();
          pauseAutoRefreshForNetwork();
        }
        throw finalError;
      }

      await new Promise((resolve) => setTimeout(resolve, 150));
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed');
}

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        flowType: 'implicit',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        heartbeatIntervalMs: 30_000,
        reconnectAfterMs: (tries: number) => Math.min(30_000, 3_000 * Math.pow(2, tries)),
      },
      global: {
        fetch: resilientSupabaseFetch,
      },
    })
  : null;

if (typeof window !== 'undefined' && supabase) {
  window.addEventListener('online', () => {
    clearSupabaseNetworkFailure();
    resumeAutoRefreshAfterRecovery();
  });
}

export function getSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new SupabaseNotConfiguredError();
  }
  return supabase;
}

export async function getAccessToken(): Promise<string> {
  const client = getSupabaseClient();
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session?.access_token) {
    throw new Error('Authentication required. Please sign in.');
  }
  return session.access_token;
}
