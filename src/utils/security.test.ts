import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkSlidingWindowRateLimit,
  isOwnedMediaPath,
  isTrustedOriginHeader,
  validateMediaPayloadBytes,
} from './security';

test('validateMediaPayloadBytes accepts genuine JPEG, PNG, WebM, and MP3 headers and rejects spoofed markup payloads', () => {
  const validJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.equal(validateMediaPayloadBytes('photo', 'image/jpeg', validJpeg).valid, true);

  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(validateMediaPayloadBytes('photo', 'image/png', validPng).valid, true);

  const validWebm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]);
  assert.equal(validateMediaPayloadBytes('recording', 'video/webm', validWebm).valid, true);

  const validMp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
  assert.equal(validateMediaPayloadBytes('sound', 'audio/mpeg', validMp3).valid, true);

  // Spoofed SVG/HTML script disguised as image/jpeg or audio/mpeg
  const spoofedSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(validateMediaPayloadBytes('photo', 'image/jpeg', spoofedSvg).valid, false);
  assert.equal(validateMediaPayloadBytes('sound', 'audio/mpeg', spoofedSvg).valid, false);

  // Mismatched binary bytes pretending to be PNG
  assert.equal(validateMediaPayloadBytes('photo', 'image/png', validJpeg).valid, false);
});

test('isOwnedMediaPath restricts submitted photo and recording URLs strictly to the caller uid and kind', () => {
  assert.equal(
    isOwnedMediaPath('/api/media/user_123/photo_verify_abc123.jpg', 'user_123', 'photo'),
    true,
  );
  assert.equal(
    isOwnedMediaPath('/api/media/user_123/recording_clip99.webm', 'user_123', 'recording'),
    true,
  );
  // Cross-user path or wrong kind or traversal rejected
  assert.equal(
    isOwnedMediaPath('/api/media/other_user/photo_verify_abc123.jpg', 'user_123', 'photo'),
    false,
  );
  assert.equal(
    isOwnedMediaPath('/api/media/user_123/recording_clip99.webm', 'user_123', 'photo'),
    false,
  );
  assert.equal(
    isOwnedMediaPath('/api/media/user_123/../other/photo_verify.jpg', 'user_123', 'photo'),
    false,
  );
});

test('isTrustedOriginHeader validates matching same-host or forwarded-host HTTP(S) origins and blocks foreign origins', () => {
  assert.equal(isTrustedOriginHeader(undefined, 'example.com'), true);
  assert.equal(isTrustedOriginHeader('https://example.com', 'example.com'), true);
  assert.equal(isTrustedOriginHeader('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(
    isTrustedOriginHeader('https://doctor-aid-xi.vercel.app', 'internal.vercel.local', 'doctor-aid-xi.vercel.app'),
    true,
  );
  assert.equal(isTrustedOriginHeader('https://evil.example', 'example.com', 'doctor-aid-xi.vercel.app'), false);
  assert.equal(isTrustedOriginHeader('null', 'example.com'), false);
});

test('checkSlidingWindowRateLimit enforces request thresholds within sliding windows', () => {
  const buckets = new Map<string, number[]>();
  const r1 = checkSlidingWindowRateLimit(buckets, 'ip:1', 2, 1000, 100);
  const r2 = checkSlidingWindowRateLimit(buckets, 'ip:1', 2, 1000, 200);
  const r3 = checkSlidingWindowRateLimit(buckets, 'ip:1', 2, 1000, 300);
  const r4 = checkSlidingWindowRateLimit(buckets, 'ip:1', 2, 1000, 1200);

  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSeconds >= 1);
  assert.equal(r4.allowed, true);
});
