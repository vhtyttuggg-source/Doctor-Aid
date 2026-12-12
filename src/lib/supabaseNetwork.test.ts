import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSupabaseNetworkFailure,
  createNetworkPausedResponse,
  extractRequestUrl,
  getSupabaseCooldownRemainingMs,
  isAuthEndpoint,
  isSupabaseNetworkPaused,
  isTransientNetworkError,
  markSupabaseNetworkFailure,
} from './supabaseNetwork';

test('isTransientNetworkError identifies DNS, QUIC, connection closed, and offline errors', () => {
  assert.equal(isTransientNetworkError(new TypeError('Failed to fetch')), true);
  assert.equal(isTransientNetworkError(new Error('net::ERR_NAME_NOT_RESOLVED')), true);
  assert.equal(isTransientNetworkError(new Error('net::ERR_CONNECTION_CLOSED')), true);
  assert.equal(isTransientNetworkError(new Error('net::ERR_QUIC_PROTOCOL_ERROR')), true);
  assert.equal(isTransientNetworkError(new Error('Supabase request timed out')), true);
  assert.equal(
    isTransientNetworkError({ message: 'Supabase network temporarily unavailable' }),
    true,
  );
  assert.equal(isTransientNetworkError(new Error('Invalid JWT signature')), false);
  assert.equal(isTransientNetworkError(null), false);

  const abortErr = new Error('The operation was aborted.');
  abortErr.name = 'AbortError';
  assert.equal(isTransientNetworkError(abortErr), false);
});

test('isAuthEndpoint detects Supabase auth routes from strings, URLs, and Requests', () => {
  assert.equal(
    isAuthEndpoint('https://example.supabase.co/auth/v1/token?grant_type=refresh_token'),
    true,
  );
  assert.equal(
    isAuthEndpoint(new URL('https://example.supabase.co/auth/v1/user')),
    true,
  );
  assert.equal(
    isAuthEndpoint(new Request('https://example.supabase.co/rest/v1/quiz_configs')),
    false,
  );
  assert.equal(extractRequestUrl('https://example.supabase.co/rest/v1/users').includes('/rest/v1/'), true);
});

test('cooldown circuit breaker pauses during window and clears on recovery', () => {
  clearSupabaseNetworkFailure();
  assert.equal(isSupabaseNetworkPaused(1_000), false);
  assert.equal(getSupabaseCooldownRemainingMs(1_000), 0);

  markSupabaseNetworkFailure(1_000, 15_000);
  assert.equal(isSupabaseNetworkPaused(1_000), true);
  assert.equal(isSupabaseNetworkPaused(15_999), true);
  assert.equal(getSupabaseCooldownRemainingMs(6_000), 10_000);
  assert.equal(isSupabaseNetworkPaused(16_000), false);

  markSupabaseNetworkFailure(20_000, 15_000);
  assert.equal(isSupabaseNetworkPaused(20_500), true);
  clearSupabaseNetworkFailure();
  assert.equal(isSupabaseNetworkPaused(20_500), false);
});

test('createNetworkPausedResponse returns 503 JSON response', async () => {
  const res = createNetworkPausedResponse('Offline cooldown');
  assert.equal(res.status, 503);
  const json = (await res.json()) as { error?: string; message?: string };
  assert.equal(json.error, 'network_paused');
  assert.equal(json.message, 'Offline cooldown');
});
