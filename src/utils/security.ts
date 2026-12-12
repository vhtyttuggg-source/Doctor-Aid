export type ValidatedMediaKind = 'photo' | 'recording' | 'sound';

const VALID_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function startsWithAscii(bytes: Uint8Array, ascii: string, offset = 0): boolean {
  if (bytes.length < offset + ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function matchesHeaderBytes(bytes: Uint8Array, expected: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function containsDangerousMarkupPrefix(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 512);
  let text = '';
  for (let i = 0; i < sampleLen; i++) {
    const code = bytes[i];
    if (code === 0) continue;
    text += String.fromCharCode(code);
  }
  const normalized = text.trimStart().toLowerCase();
  return (
    normalized.startsWith('<!doctype') ||
    normalized.startsWith('<html') ||
    normalized.startsWith('<script') ||
    normalized.startsWith('<svg') ||
    normalized.startsWith('<?xml') ||
    normalized.startsWith('javascript:') ||
    normalized.includes('<script') ||
    normalized.includes('<svg')
  );
}

export function validateMediaPayloadBytes(
  kind: ValidatedMediaKind,
  rawMimeType: string,
  bytes: Uint8Array,
): { valid: boolean; error?: string } {
  const mime = rawMimeType.split(';')[0].trim().toLowerCase();
  if (!bytes || bytes.length === 0) {
    return { valid: false, error: 'Empty media payload.' };
  }

  if (containsDangerousMarkupPrefix(bytes)) {
    return { valid: false, error: 'Rejected unsafe markup inside uploaded media payload.' };
  }

  if (kind === 'photo') {
    if (mime === 'image/jpeg') {
      return matchesHeaderBytes(bytes, [0xff, 0xd8, 0xff])
        ? { valid: true }
        : { valid: false, error: 'Uploaded JPEG content does not match image/jpeg signature.' };
    }
    if (mime === 'image/png') {
      return matchesHeaderBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        ? { valid: true }
        : { valid: false, error: 'Uploaded PNG content does not match image/png signature.' };
    }
    if (mime === 'image/webp') {
      return startsWithAscii(bytes, 'RIFF', 0) && startsWithAscii(bytes, 'WEBP', 8)
        ? { valid: true }
        : { valid: false, error: 'Uploaded WebP content does not match image/webp signature.' };
    }
    return { valid: false, error: 'Unsupported photo content type.' };
  }

  if (kind === 'recording') {
    if (mime === 'video/webm' || mime === 'audio/webm') {
      return matchesHeaderBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])
        ? { valid: true }
        : { valid: false, error: 'Uploaded WebM recording does not match WebM signature.' };
    }
    if (mime === 'video/mp4') {
      return startsWithAscii(bytes, 'ftyp', 4)
        ? { valid: true }
        : { valid: false, error: 'Uploaded MP4 recording does not match MP4 signature.' };
    }
    return { valid: false, error: 'Unsupported recording content type.' };
  }

  // kind === 'sound'
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') {
    const hasId3 = startsWithAscii(bytes, 'ID3', 0);
    const hasMp3Sync = bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    return hasId3 || hasMp3Sync
      ? { valid: true }
      : { valid: false, error: 'Uploaded MP3 file does not match MP3 audio signature.' };
  }
  if (mime === 'audio/wav' || mime === 'audio/x-wav' || mime === 'audio/wave') {
    return startsWithAscii(bytes, 'RIFF', 0) && startsWithAscii(bytes, 'WAVE', 8)
      ? { valid: true }
      : { valid: false, error: 'Uploaded WAV file does not match RIFF/WAVE signature.' };
  }
  if (mime === 'audio/ogg') {
    return startsWithAscii(bytes, 'OggS', 0)
      ? { valid: true }
      : { valid: false, error: 'Uploaded OGG file does not match OggS signature.' };
  }
  if (mime === 'audio/webm' || mime === 'video/webm') {
    return matchesHeaderBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])
      ? { valid: true }
      : { valid: false, error: 'Uploaded WebM audio does not match WebM signature.' };
  }
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a') {
    return startsWithAscii(bytes, 'ftyp', 4)
      ? { valid: true }
      : { valid: false, error: 'Uploaded M4A/MP4 audio does not match ISO BMFF signature.' };
  }
  if (mime === 'audio/aac') {
    const hasAdts = bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0;
    const hasAdif = startsWithAscii(bytes, 'ADIF', 0);
    const hasFtyp = startsWithAscii(bytes, 'ftyp', 4);
    return hasAdts || hasAdif || hasFtyp
      ? { valid: true }
      : { valid: false, error: 'Uploaded AAC audio does not match AAC signature.' };
  }

  return { valid: false, error: 'Unsupported audio file format.' };
}

export function isOwnedMediaPath(
  mediaUrl: string,
  uid: string,
  kind: 'photo' | 'recording',
): boolean {
  if (!mediaUrl || !VALID_UID_PATTERN.test(uid)) {
    return false;
  }
  const extPattern = kind === 'photo' ? '(jpg|jpeg|png|webp)' : '(webm|mp4)';
  const prefix = `/api/media/${uid}/`;
  if (!mediaUrl.startsWith(prefix)) {
    return false;
  }
  const filename = mediaUrl.slice(prefix.length);
  const filenamePattern = new RegExp(`^${kind}_[a-zA-Z0-9_-]{1,80}\\.${extPattern}$`);
  return filenamePattern.test(filename);
}

function extractCandidateHosts(headerValue: string | string[] | undefined): string[] {
  if (!headerValue) return [];
  const rawList = Array.isArray(headerValue) ? headerValue : [headerValue];
  const hosts: string[] = [];
  for (const raw of rawList) {
    for (const part of raw.split(',')) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) {
        hosts.push(cleaned);
      }
    }
  }
  return hosts;
}

export function isTrustedOriginHeader(
  originHeader: string | undefined,
  hostHeader: string | string[] | undefined,
  forwardedHostHeader?: string | string[] | undefined,
): boolean {
  if (!originHeader || !originHeader.trim()) {
    return true;
  }
  const candidateHosts = [
    ...extractCandidateHosts(hostHeader),
    ...extractCandidateHosts(forwardedHostHeader),
  ];
  if (candidateHosts.length === 0) {
    return false;
  }
  try {
    const parsed = new URL(originHeader.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const originHost = parsed.host.toLowerCase();
    return candidateHosts.includes(originHost);
  } catch {
    return false;
  }
}

export function checkSlidingWindowRateLimit(
  buckets: Map<string, number[]>,
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const cutoff = nowMs - windowMs;
  if (buckets.size > 5000) {
    for (const [entryKey, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        buckets.delete(entryKey);
      } else {
        buckets.set(entryKey, fresh);
      }
    }
  }

  const existing = buckets.get(key) ?? [];
  const activeTimestamps = existing.filter((ts) => ts > cutoff);

  if (activeTimestamps.length >= maxRequests) {
    buckets.set(key, activeTimestamps);
    const oldest = activeTimestamps[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  activeTimestamps.push(nowMs);
  buckets.set(key, activeTimestamps);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - activeTimestamps.length),
    retryAfterSeconds: 0,
  };
}
