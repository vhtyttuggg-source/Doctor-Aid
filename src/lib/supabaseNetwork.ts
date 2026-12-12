export const SUPABASE_COOLDOWN_MS = 15_000;

const TRANSIENT_NETWORK_PATTERN =
  /failed to fetch|networkerror|network request failed|network|quic|name_not_resolved|connection_closed|connection_reset|internet_disconnected|timed out|err_timed_out|timeout|load failed|err_failed|supabase network temporarily unavailable/i;

let networkPausedUntil = 0;

export function extractRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof URL !== 'undefined' && input instanceof URL) return input.toString();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return String((input as { url?: string } | null | undefined)?.url ?? '');
}

export function isAuthEndpoint(input: RequestInfo | URL): boolean {
  return extractRequestUrl(input).includes('/auth/v1/');
}

export function isOfflineBrowser(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isTransientNetworkError(err: unknown): boolean {
  if (err == null) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return false;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') return false;
    return TRANSIENT_NETWORK_PATTERN.test(`${err.name} ${err.message}`);
  }
  if (typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '');
    return TRANSIENT_NETWORK_PATTERN.test(msg);
  }
  return TRANSIENT_NETWORK_PATTERN.test(String(err));
}

export function isSupabaseNetworkPaused(now = Date.now()): boolean {
  return now < networkPausedUntil;
}

export function getSupabaseCooldownRemainingMs(now = Date.now()): number {
  return Math.max(0, networkPausedUntil - now);
}

export function markSupabaseNetworkFailure(
  now = Date.now(),
  cooldownMs = SUPABASE_COOLDOWN_MS,
): number {
  const target = now + Math.max(0, cooldownMs);
  networkPausedUntil = Math.max(networkPausedUntil, target);
  return networkPausedUntil;
}

export function clearSupabaseNetworkFailure(): void {
  networkPausedUntil = 0;
}

export function createNetworkPausedResponse(
  reason = 'Supabase network temporarily unavailable',
): Response {
  return new Response(
    JSON.stringify({
      message: reason,
      error: 'network_paused',
      error_description: reason,
    }),
    {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'application/json' },
    },
  );
}
