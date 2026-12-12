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

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const nextInit: RequestInit =
        attempt > 0 ? { ...init, cache: 'no-store' } : init ? { ...init } : {};
      const response = await fetch(input, nextInit);
      clearSupabaseNetworkFailure();
      resumeAutoRefreshAfterRecovery();
      return response;
    } catch (err) {
      lastError = err;
      const isAbort =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError') ||
        init?.signal?.aborted;
      if (isAbort) {
        throw err;
      }

      if (attempt >= maxAttempts - 1) {
        if (isTransientNetworkError(err)) {
          markSupabaseNetworkFailure();
          pauseAutoRefreshForNetwork();
        }
        throw err;
      }

      await new Promise((resolve) => setTimeout(resolve, 150));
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
