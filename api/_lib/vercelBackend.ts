import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_QUIZ_CONFIG,
  validateAndNormalizeQuizConfig,
  type QuizConfig,
} from '../../src/utils/quizConfig.ts';

export const ADMIN_EMAILS = ['blankdweb@gmail.com', 'vhtyttuggg@gmail.com'] as const;
export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
export const FILENAME_PATTERN = /^(photo|recording)_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|webm|mp4)$/;
export const SOUND_FILENAME_PATTERN = /^sound_[a-zA-Z0-9_-]{1,80}\.(mp3|wav|ogg|webm|mp4|m4a|aac)$/;
export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

export const PHOTO_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export const RECORDING_MIME_EXT: Record<string, string> = {
  'video/webm': '.webm',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
};

export const SOUND_MIME_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
  'video/webm': '.webm',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
};

export interface ApiRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => void;
}

export interface AuthContext {
  uid: string;
  email: string;
  isAdmin: boolean;
  client: SupabaseClient;
}

function getSupabaseEnv(): { url: string; anonKey: string } {
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.VITE_SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    '';
  const anonKey =
    process.env.SUPABASE_ANON_KEY?.trim() ||
    process.env.VITE_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';
  if (!url || !anonKey) {
    throw new Error('Supabase server environment variables are not configured.');
  }
  return { url, anonKey };
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.end(JSON.stringify(payload));
}

export function getQueryParam(req: ApiRequest, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery;
  if (Array.isArray(fromQuery) && fromQuery.length > 0) return fromQuery[0] ?? '';
  const url = new URL(req.url || '/', 'http://localhost');
  return url.searchParams.get(key) ?? '';
}

export async function readRawBody(req: ApiRequest, maxBytes = MAX_MEDIA_BYTES): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw new Error('Payload too large');
    }
    return req.body;
  }
  if (typeof req.body === 'string') {
    const buf = Buffer.from(req.body, 'utf8');
    if (buf.length > maxBytes) {
      throw new Error('Payload too large');
    }
    return buf;
  }
  if (req.body && typeof req.body === 'object') {
    const buf = Buffer.from(JSON.stringify(req.body), 'utf8');
    if (buf.length > maxBytes) {
      throw new Error('Payload too large');
    }
    return buf;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function authenticateRequest(
  req: ApiRequest,
  res: ServerResponse,
): Promise<AuthContext | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    sendJson(res, 401, { error: 'Authentication required' });
    return null;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    sendJson(res, 401, { error: 'Authentication required' });
    return null;
  }

  let env: { url: string; anonKey: string };
  try {
    env = getSupabaseEnv();
  } catch (err) {
    sendJson(res, 503, { error: err instanceof Error ? err.message : 'Supabase not configured' });
    return null;
  }

  const client = createClient(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  let user: import('@supabase/supabase-js').User | null = null;
  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) {
      sendJson(res, 401, { error: 'Unauthorized: Invalid token' });
      return null;
    }
    user = data.user;
  } catch {
    sendJson(res, 503, { error: 'Authentication service temporarily unavailable' });
    return null;
  }

  if (!user.id || !user.email || !ID_PATTERN.test(user.id)) {
    sendJson(res, 401, { error: 'Valid authenticated email account is required' });
    return null;
  }

  const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
  let isAdmin =
    emailVerified &&
    (ADMIN_EMAILS as readonly string[]).includes(user.email.trim().toLowerCase());

  if (!isAdmin) {
    try {
      const { data: adminRows } = await client
        .from('admins')
        .select('uid')
        .eq('uid', user.id)
        .limit(1);
      isAdmin = Array.isArray(adminRows) && adminRows.length > 0;
    } catch {
      isAdmin = false;
    }
  }

  if (!isAdmin) {
    let isBlocked = false;
    try {
      const { data: userRow, error: userErr } = await client
        .from('users')
        .select('is_blocked')
        .eq('uid', user.id)
        .maybeSingle();
      if (!userErr && userRow && Boolean((userRow as { is_blocked?: boolean }).is_blocked)) {
        isBlocked = true;
      }
    } catch {
      // Ignore optional schema mismatch
    }

    if (!isBlocked) {
      try {
        const { data: reqRow, error: reqErr } = await client
          .from('access_requests')
          .select('status')
          .eq('uid', user.id)
          .maybeSingle();
        if (!reqErr && reqRow && (reqRow as { status?: string }).status === 'blocked') {
          isBlocked = true;
        }
      } catch {
        // Ignore optional schema mismatch
      }
    }

    if (isBlocked) {
      sendJson(res, 403, { error: 'Account access is restricted by an administrator.' });
      return null;
    }
  }

  return {
    uid: user.id,
    email: user.email,
    isAdmin,
    client,
  };
}

export async function isUserApproved(client: SupabaseClient, uid: string): Promise<boolean> {
  try {
    const { data, error } = await client
      .from('access_requests')
      .select('status')
      .eq('uid', uid)
      .maybeSingle();

    if (error || !data) {
      return false;
    }
    return (data as { status?: string }).status === 'approved';
  } catch {
    return false;
  }
}

export async function readQuizConfigFromDb(client: SupabaseClient): Promise<QuizConfig> {
  const { data, error } = await client
    .from('quiz_configs')
    .select('config, updated_at')
    .eq('id', 'active')
    .maybeSingle();

  if (!error && data && data.config) {
    const validation = validateAndNormalizeQuizConfig(data.config);
    if (validation.valid && validation.config) {
      return {
        ...validation.config,
        updatedAt: typeof data.updated_at === 'string' ? data.updated_at : validation.config.updatedAt,
      };
    }
  }
  return DEFAULT_QUIZ_CONFIG;
}

export async function writeQuizConfigToDb(
  client: SupabaseClient,
  uid: string,
  config: QuizConfig,
): Promise<QuizConfig> {
  const { data, error } = await client
    .from('quiz_configs')
    .upsert(
      {
        id: 'active',
        config,
        updated_by: uid,
        updated_at: config.updatedAt,
      },
      { onConflict: 'id' },
    )
    .select('updated_at')
    .single();

  if (error) {
    throw new Error(error.message || 'Failed to persist quiz configuration in database.');
  }

  return {
    ...config,
    updatedAt: typeof data?.updated_at === 'string' ? data.updated_at : config.updatedAt,
  };
}

export async function listUsersFromDb(client: SupabaseClient) {
  const { data, error } = await client
    .from('users')
    .select('uid, email, is_blocked, blocked_reason, blocked_at, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) {
    if (error.code === '42703' || error.code === 'PGRST204') {
      const { data: fallbackData, error: fallbackError } = await client
        .from('users')
        .select('uid, email, created_at')
        .order('created_at', { ascending: false })
        .limit(200);

      if (fallbackError) {
        throw new Error(fallbackError.message || 'Failed to load users');
      }

      return (
        (fallbackData ?? []) as Array<{ uid: string; email: string; created_at: string | null }>
      ).map((row) => ({
        uid: row.uid,
        email: row.email,
        isBlocked: false,
        blockedReason: null,
        blockedAt: null,
        createdAt: row.created_at,
      }));
    }
    throw new Error(error.message || 'Failed to load users');
  }

  return (
    (data ?? []) as Array<{
      uid: string;
      email: string;
      is_blocked?: boolean;
      blocked_reason?: string | null;
      blocked_at?: string | null;
      created_at: string | null;
    }>
  ).map((row) => ({
    uid: row.uid,
    email: row.email,
    isBlocked: Boolean(row.is_blocked),
    blockedReason: row.blocked_reason ?? null,
    blockedAt: row.blocked_at ?? null,
    createdAt: row.created_at,
  }));
}

export function buildMediaFilename(
  kind: 'photo' | 'recording' | 'sound',
  ext: string,
  label = '',
): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const shortId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return slug ? `${kind}_${slug}_${shortId}${ext}` : `${kind}_${shortId}${ext}`;
}
