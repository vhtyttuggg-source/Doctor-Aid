import type { User } from '@supabase/supabase-js';
import {
  getAccessToken,
  getSupabaseClient,
  isSupabaseConfigured,
  isSupabaseNetworkPaused,
  isTransientNetworkError,
} from '../lib/supabase';
import { isAdminEmail } from '../utils/bookGate';
import {
  DEFAULT_QUIZ_CONFIG,
  filterQuizConfigForActivePapers,
  validateAndNormalizeQuizConfig,
  type QuizConfig,
} from '../utils/quizConfig';
import { isOwnedMediaPath, validateMediaPayloadBytes } from '../utils/security';

export type AccessStatus = 'pending' | 'approved' | 'rejected' | 'blocked';

export interface AccessRequestDoc {
  uid: string;
  name: string;
  email: string;
  info: string;
  photoUrl: string;
  recordingUrl: string;
  status: AccessStatus;
  reviewedBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

interface AccessRequestRow {
  uid: string;
  name: string;
  email: string;
  info: string;
  photo_url: string;
  recording_url: string;
  status: AccessStatus;
  reviewed_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface CameraFeedbackEntry {
  id: string;
  errorName: string;
  reason: string;
  mediaDevicesAvailable: boolean;
  note: string;
  createdAt: string;
}

interface CameraFeedbackRow {
  id: string;
  error_name: string;
  reason: string;
  media_devices_available: boolean;
  note: string;
  created_at: string;
}

export interface UserDirectoryEntry {
  uid: string;
  email: string;
  isBlocked: boolean;
  blockedReason: string | null;
  blockedAt: string | null;
  createdAt: string | null;
}

export interface QuizSessionEntry {
  uid: string;
  userName: string;
  userEmail: string;
  cameraReady: boolean;
  status: 'in_progress' | 'completed' | 'timed_out' | 'blocked';
  currentQuestionIndex: number;
  totalQuestions: number;
  timerSecondsRemaining: number | null;
  startedAt: string;
  lastSeenAt: string;
}

export interface QuizCaptureCommand {
  id: string;
  targetUid: string;
  commandType: 'photo' | 'video';
  durationSeconds: number;
  status: 'pending' | 'capturing' | 'completed' | 'failed';
  requestedBy: string;
  resultMediaUrl: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AdminMediaItem {
  id: string;
  uid: string;
  filename: string;
  kind: 'photo' | 'recording' | 'sound';
  url: string;
  sizeBytes: number;
  createdAt: string;
}

const PHOTO_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const RECORDING_MIME_EXT: Record<string, string> = {
  'video/webm': '.webm',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
};

const SOUND_MIME_EXT: Record<string, string> = {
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

function generateClientFilename(
  kind: 'photo' | 'recording' | 'sound',
  ext: string,
  label = '',
): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const shortId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return slug ? `${kind}_${slug}_${shortId}${ext}` : `${kind}_${shortId}${ext}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read media bytes.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function parseMediaRoute(mediaUrl: string): { uid: string; filename: string } | null {
  const soundMatch = /^\/api\/media\/sounds\/([^/?#]+)$/.exec(mediaUrl);
  if (soundMatch) {
    return { uid: 'admin-sounds', filename: decodeURIComponent(soundMatch[1]) };
  }
  const userMatch = /^\/api\/media\/([^/?#]+)\/([^/?#]+)$/.exec(mediaUrl);
  if (userMatch) {
    return {
      uid: decodeURIComponent(userMatch[1]),
      filename: decodeURIComponent(userMatch[2]),
    };
  }
  return null;
}

function mapAccessRequestRow(row: AccessRequestRow): AccessRequestDoc {
  return {
    uid: row.uid,
    name: row.name,
    email: row.email,
    info: row.info,
    photoUrl: row.photo_url,
    recordingUrl: row.recording_url,
    status: row.status,
    reviewedBy: row.reviewed_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCameraFeedbackRow(row: CameraFeedbackRow): CameraFeedbackEntry {
  return {
    id: row.id,
    errorName: row.error_name,
    reason: row.reason,
    mediaDevicesAvailable: row.media_devices_available,
    note: row.note,
    createdAt: row.created_at,
  };
}

export async function syncUserProfile(uid: string, email: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('users')
    .upsert({ uid, email }, { onConflict: 'uid' });
  if (error) {
    throw new Error(error.message || 'Failed to sync user profile');
  }
}

export async function checkUserIsAdmin(user: User): Promise<boolean> {
  const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
  if (isAdminEmail(user.email, emailVerified)) {
    return true;
  }
  if (!isSupabaseConfigured) {
    return false;
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('admins')
    .select('uid')
    .eq('uid', user.id)
    .maybeSingle();

  if (error) {
    return false;
  }
  return Boolean(data);
}

async function uploadMediaItemInternal(
  kind: 'photo' | 'recording',
  blob: Blob,
  label?: string,
): Promise<AdminMediaItem> {
  const rawContentType = (blob.type || (kind === 'photo' ? 'image/jpeg' : 'video/webm'))
    .split(';')[0]
    .trim()
    .toLowerCase();
  const ext = kind === 'photo' ? PHOTO_MIME_EXT[rawContentType] || '.jpg' : RECORDING_MIME_EXT[rawContentType] || '.webm';

  const byteCheck = validateMediaPayloadBytes(
    kind,
    rawContentType,
    new Uint8Array(await blob.arrayBuffer()),
  );
  if (!byteCheck.valid) {
    throw new Error(byteCheck.error || `Invalid ${kind} file signature.`);
  }

  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const uid = session?.user?.id;

      if (uid) {
        const filename = generateClientFilename(kind, ext, kind === 'photo' ? label : '');
        const id = `${uid}/${filename}`;
        const createdAt = new Date().toISOString();
        const base64 = await blobToBase64(blob);

        const { error } = await supabase.from('media_files').insert({
          id,
          uid,
          kind,
          filename,
          mime_type: rawContentType,
          size_bytes: blob.size,
          data_base64: base64,
          created_at: createdAt,
        });

        if (!error) {
          return {
            id,
            uid,
            filename,
            kind,
            url: `/api/media/${uid}/${filename}`,
            sizeBytes: blob.size,
            createdAt,
          };
        }

        if (error.code !== 'PGRST205' && !isTransientNetworkError(error)) {
          throw new Error(error.message || `Failed to save ${kind}`);
        }
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error(`Failed to save ${kind}`);
      }
    }
  }

  const token = await getAccessToken();
  const query = label && kind === 'photo' ? `&label=${encodeURIComponent(label)}` : '';
  const res = await fetch(`/api/media/upload?kind=${kind}${query}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': rawContentType,
    },
    body: blob,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Failed to upload ${kind}`);
  }

  return (await res.json()) as AdminMediaItem;
}

export async function uploadMedia(
  kind: 'photo' | 'recording',
  blob: Blob,
  label?: string,
): Promise<string> {
  const item = await uploadMediaItemInternal(kind, blob, label);
  return item.url;
}

export async function uploadAdminPhoto(blob: Blob, label?: string): Promise<AdminMediaItem> {
  return uploadMediaItemInternal('photo', blob, label);
}

export async function fetchProtectedMediaObjectUrl(
  mediaUrl: string,
): Promise<string> {
  if (!mediaUrl.startsWith('/api/media/')) {
    throw new Error('Invalid media URL');
  }

  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    const parsed = parseMediaRoute(mediaUrl);
    if (parsed) {
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase
          .from('media_files')
          .select('mime_type, data_base64')
          .eq('uid', parsed.uid)
          .eq('filename', parsed.filename)
          .maybeSingle();

        if (!error && data) {
          const row = data as { mime_type: string; data_base64: string };
          return URL.createObjectURL(base64ToBlob(row.data_base64, row.mime_type));
        }
      } catch {
        // Fall back to same-origin /api/media route
      }
    }
  }

  const token = await getAccessToken();
  const res = await fetch(mediaUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    throw new Error('Failed to load protected media');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function fetchMyAccessRequest(uid: string): Promise<AccessRequestDoc | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('access_requests')
    .select('*')
    .eq('uid', uid)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Failed to load access status');
  }
  return data ? mapAccessRequestRow(data as AccessRequestRow) : null;
}

export async function submitAccessRequest(params: {
  uid: string;
  email: string;
  name: string;
  info: string;
  photoUrl: string;
  recordingUrl: string;
}): Promise<AccessRequestDoc> {
  const supabase = getSupabaseClient();
  const trimmedName = params.name.trim().slice(0, 100);
  const trimmedInfo = params.info.trim().slice(0, 500);

  if (
    !isOwnedMediaPath(params.photoUrl, params.uid, 'photo') ||
    !isOwnedMediaPath(params.recordingUrl, params.uid, 'recording')
  ) {
    throw new Error('Verification media paths must belong to your signed-in account.');
  }

  await syncUserProfile(params.uid, params.email);
  const existing = await fetchMyAccessRequest(params.uid);

  if (!existing) {
    const { data, error } = await supabase
      .from('access_requests')
      .insert({
        uid: params.uid,
        email: params.email,
        name: trimmedName,
        info: trimmedInfo,
        photo_url: params.photoUrl,
        recording_url: params.recordingUrl,
        status: 'pending',
      })
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Failed to submit verification request');
    }
    return mapAccessRequestRow(data as AccessRequestRow);
  }

  if (existing.status !== 'rejected') {
    throw new Error('Access request already exists and cannot be overwritten while pending or approved.');
  }

  const { data, error } = await supabase
    .from('access_requests')
    .update({
      name: trimmedName,
      info: trimmedInfo,
      photo_url: params.photoUrl,
      recording_url: params.recordingUrl,
      status: 'pending',
      updated_at: new Date().toISOString(),
    })
    .eq('uid', params.uid)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to resubmit verification request');
  }
  return mapAccessRequestRow(data as AccessRequestRow);
}

export async function fetchAllAccessRequests(): Promise<AccessRequestDoc[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('access_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(error.message || 'Failed to load access requests');
  }
  return ((data ?? []) as AccessRequestRow[]).map(mapAccessRequestRow);
}

export async function reviewAccessRequest(
  requestId: string,
  adminUid: string,
  decision: 'approved' | 'rejected' | 'blocked' | 'pending',
): Promise<AccessRequestDoc> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('access_requests')
    .update({
      status: decision,
      reviewed_by: adminUid,
      updated_at: new Date().toISOString(),
    })
    .eq('uid', requestId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to update status');
  }

  if (decision === 'approved') {
    await supabase
      .from('users')
      .update({
        is_blocked: false,
        blocked_reason: null,
        blocked_at: null,
        blocked_by: null,
      })
      .eq('uid', requestId);
  } else if (decision === 'blocked') {
    await supabase
      .from('users')
      .update({
        is_blocked: true,
        blocked_reason: 'Blocked by administrator',
        blocked_at: new Date().toISOString(),
        blocked_by: adminUid,
      })
      .eq('uid', requestId);
  }

  return mapAccessRequestRow(data as AccessRequestRow);
}

export async function blockUserAccount(
  uid: string,
  adminUid: string,
  reason = 'Blocked by administrator',
): Promise<void> {
  const supabase = getSupabaseClient();
  const now = new Date().toISOString();
  const cleanReason = reason.trim().slice(0, 300) || 'Blocked by administrator';

  const { error: userErr } = await supabase
    .from('users')
    .update({
      is_blocked: true,
      blocked_reason: cleanReason,
      blocked_at: now,
      blocked_by: adminUid,
    })
    .eq('uid', uid);

  if (userErr && userErr.code !== '42703' && userErr.code !== 'PGRST204') {
    throw new Error(userErr.message || 'Failed to block user');
  }

  const { error: reqErr } = await supabase
    .from('access_requests')
    .update({
      status: 'blocked',
      reviewed_by: adminUid,
      updated_at: now,
    })
    .eq('uid', uid);

  if (reqErr && reqErr.code !== 'PGRST116') {
    if (reqErr.message?.includes('access_requests_status_check')) {
      throw new Error('Run updated supabase/schema.sql in Supabase SQL Editor to enable user blocking.');
    }
    throw new Error(reqErr.message || 'Failed to update user access status to blocked');
  }

  await supabase
    .from('quiz_sessions')
    .update({ status: 'blocked', last_seen_at: now })
    .eq('uid', uid);
}

export async function unblockUserAccount(
  uid: string,
  adminUid: string,
): Promise<void> {
  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  const { error: userErr } = await supabase
    .from('users')
    .update({
      is_blocked: false,
      blocked_reason: null,
      blocked_at: null,
      blocked_by: null,
    })
    .eq('uid', uid);

  if (userErr && userErr.code !== '42703' && userErr.code !== 'PGRST204') {
    throw new Error(userErr.message || 'Failed to unblock user');
  }

  const { data: existingReq } = await supabase
    .from('access_requests')
    .select('status')
    .eq('uid', uid)
    .maybeSingle();

  if (existingReq && (existingReq as { status: AccessStatus }).status === 'blocked') {
    const { error: reqErr } = await supabase
      .from('access_requests')
      .update({
        status: 'pending',
        reviewed_by: adminUid,
        updated_at: now,
      })
      .eq('uid', uid);

    if (reqErr) {
      throw new Error(reqErr.message || 'Failed to unblock access request');
    }
  }

  await supabase
    .from('quiz_sessions')
    .delete()
    .eq('uid', uid);
}

export async function checkUserBlockedStatus(
  uid: string,
): Promise<{ blocked: boolean; reason: string | null }> {
  if (!isSupabaseConfigured) {
    return { blocked: false, reason: null };
  }
  const supabase = getSupabaseClient();

  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .select('is_blocked, blocked_reason')
    .eq('uid', uid)
    .maybeSingle();

  if (!userErr && userRow) {
    const row = userRow as { is_blocked?: boolean; blocked_reason?: string | null };
    if (row.is_blocked) {
      return {
        blocked: true,
        reason: row.blocked_reason || 'Your account has been blocked by an administrator.',
      };
    }
  }

  const { data: reqRow } = await supabase
    .from('access_requests')
    .select('status')
    .eq('uid', uid)
    .maybeSingle();

  if (reqRow && (reqRow as { status: string }).status === 'blocked') {
    return {
      blocked: true,
      reason: 'Your account has been blocked by an administrator.',
    };
  }

  return { blocked: false, reason: null };
}

export async function reportCameraBlockedFeedback(payload: {
  errorName: string;
  reason: string;
  mediaDevicesAvailable: boolean;
  note?: string;
}): Promise<void> {
  if (!isSupabaseConfigured) {
    return;
  }
  const supabase = getSupabaseClient();
  const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const { error } = await supabase.from('camera_feedback').insert({
    id,
    error_name: payload.errorName.trim().slice(0, 64) || 'UnknownError',
    reason: payload.reason.trim().slice(0, 300),
    media_devices_available: payload.mediaDevicesAvailable === true,
    note: (payload.note ?? '').trim().slice(0, 300),
  });

  if (error) {
    throw new Error(error.message || 'Failed to send camera feedback.');
  }
}

export async function fetchAllUsers(): Promise<UserDirectoryEntry[]> {
  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('users')
        .select('uid, email, is_blocked, blocked_reason, blocked_at, created_at')
        .order('created_at', { ascending: false })
        .limit(200);

      if (!error) {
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

      if (error.code === '42703' || error.code === 'PGRST204') {
        const { data: fallbackData, error: fallbackError } = await supabase
          .from('users')
          .select('uid, email, created_at')
          .order('created_at', { ascending: false })
          .limit(200);

        if (!fallbackError) {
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
      }

      if (!isTransientNetworkError(error)) {
        throw new Error(error.message || 'Failed to load users');
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error('Failed to load users');
      }
    }
  }

  const token = await getAccessToken();
  const res = await fetch('/api/admin/users', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to load users');
  }
  const payload = (await res.json()) as { users?: UserDirectoryEntry[] };
  return payload.users ?? [];
}

export async function fetchAdminUids(): Promise<string[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('admins').select('uid');
  if (error) {
    return [];
  }
  return ((data ?? []) as Array<{ uid: string }>).map((row) => row.uid);
}

export async function deleteAccessRequest(uid: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('access_requests').delete().eq('uid', uid);
  if (error) {
    throw new Error(error.message || 'Failed to remove access request');
  }
}

export async function fetchAdminMedia(): Promise<AdminMediaItem[]> {
  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('media_files')
        .select('id, uid, kind, filename, size_bytes, created_at')
        .order('created_at', { ascending: false })
        .limit(200);

      if (!error && Array.isArray(data)) {
        return (
          data as Array<{
            id: string;
            uid: string;
            kind: 'photo' | 'recording' | 'sound';
            filename: string;
            size_bytes: number;
            created_at: string;
          }>
        ).map((row) => ({
          id: row.id,
          uid: row.uid,
          filename: row.filename,
          kind: row.kind,
          url:
            row.kind === 'sound'
              ? `/api/media/sounds/${row.filename}`
              : `/api/media/${row.uid}/${row.filename}`,
          sizeBytes: row.size_bytes,
          createdAt: row.created_at,
        }));
      }

      if (error && error.code !== 'PGRST205' && !isTransientNetworkError(error)) {
        throw new Error(error.message || 'Failed to load media library');
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error('Failed to load media library');
      }
    }
  }

  const token = await getAccessToken();
  const res = await fetch('/api/admin/media', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to load media library');
  }
  const data = (await res.json()) as { items?: AdminMediaItem[] };
  return data.items ?? [];
}

export async function uploadAdminSound(file: Blob, label?: string): Promise<AdminMediaItem> {
  const rawContentType = (file.type || 'audio/mpeg').split(';')[0].trim().toLowerCase();
  const ext = SOUND_MIME_EXT[rawContentType];

  const byteCheck = validateMediaPayloadBytes(
    'sound',
    rawContentType,
    new Uint8Array(await file.arrayBuffer()),
  );
  if (!byteCheck.valid) {
    throw new Error(byteCheck.error || 'Unsupported audio file format.');
  }

  if (isSupabaseConfigured && ext && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const filename = generateClientFilename('sound', ext, label);
      const id = `admin-sounds/${filename}`;
      const createdAt = new Date().toISOString();
      const base64 = await blobToBase64(file);

      const { error } = await supabase.from('media_files').insert({
        id,
        uid: 'admin-sounds',
        kind: 'sound',
        filename,
        mime_type: rawContentType === 'video/webm' ? 'audio/webm' : rawContentType,
        size_bytes: file.size,
        data_base64: base64,
        created_at: createdAt,
      });

      if (!error) {
        return {
          id,
          uid: 'admin-sounds',
          filename,
          kind: 'sound',
          url: `/api/media/sounds/${filename}`,
          sizeBytes: file.size,
          createdAt,
        };
      }

      if (error.code !== 'PGRST205' && !isTransientNetworkError(error)) {
        throw new Error(error.message || 'Failed to upload sound');
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error('Failed to upload sound');
      }
    }
  }

  const token = await getAccessToken();
  const query = label ? `?label=${encodeURIComponent(label)}` : '';
  const res = await fetch(`/api/admin/sounds/upload${query}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': rawContentType,
    },
    body: file,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to upload sound');
  }

  return (await res.json()) as AdminMediaItem;
}

export async function deleteAdminMedia(uid: string, filename: string): Promise<void> {
  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase
        .from('media_files')
        .delete()
        .eq('uid', uid)
        .eq('filename', filename);

      if (!error) {
        if (uid === 'admin-sounds') {
          const targetUrl = `/api/media/sounds/${filename}`;
          const currentQuiz = await fetchQuizConfig({ forAdmin: true }).catch(() => null);
          if (currentQuiz && currentQuiz.timerSoundUrl === targetUrl) {
            await saveQuizConfig({
              title: currentQuiz.title,
              description: currentQuiz.description,
              timerEnabled: currentQuiz.timerEnabled,
              timerMode: currentQuiz.timerMode,
              timerSeconds: currentQuiz.timerSeconds,
              paperTimers: currentQuiz.paperTimers,
              activePapers: currentQuiz.activePapers,
              activePaperSlots: currentQuiz.activePaperSlots,
              timerSoundUrl: null,
              questions: currentQuiz.questions,
            }).catch(() => {});
          }
        }
        return;
      }

      if (error.code !== 'PGRST205' && !isTransientNetworkError(error)) {
        throw new Error(error.message || 'Failed to delete media file');
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error('Failed to delete media file');
      }
    }
  }

  const token = await getAccessToken();
  const res = await fetch(
    `/api/admin/media/${encodeURIComponent(uid)}/${encodeURIComponent(filename)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to delete media file');
  }
}

export async function fetchQuizConfig(options?: { forAdmin?: boolean }): Promise<QuizConfig> {
  const forAdmin = options?.forAdmin === true;

  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('quiz_configs')
        .select('config, updated_at')
        .eq('id', 'active')
        .maybeSingle();

      if (!error) {
        if (data && data.config) {
          const validation = validateAndNormalizeQuizConfig(data.config);
          if (validation.valid && validation.config) {
            const resolved: QuizConfig = {
              ...validation.config,
              updatedAt:
                typeof data.updated_at === 'string'
                  ? data.updated_at
                  : validation.config.updatedAt,
            };
            return forAdmin ? resolved : filterQuizConfigForActivePapers(resolved);
          }
        }
        return DEFAULT_QUIZ_CONFIG;
      }

      if (error.code !== 'PGRST205' && !isTransientNetworkError(error)) {
        throw new Error(error.message || 'Failed to load quiz configuration');
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error('Failed to load quiz configuration');
      }
    }
  }

  const token = await getAccessToken();
  const res = await fetch('/api/quiz', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to load quiz configuration');
  }
  const loaded = (await res.json()) as QuizConfig;
  return forAdmin ? loaded : filterQuizConfigForActivePapers(loaded);
}

export async function saveQuizConfig(config: Omit<QuizConfig, 'updatedAt'>): Promise<QuizConfig> {
  const payload: QuizConfig = {
    ...config,
    updatedAt: new Date().toISOString(),
  };

  if (isSupabaseConfigured && !isSupabaseNetworkPaused()) {
    try {
      const supabase = getSupabaseClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const { data, error } = await supabase
        .from('quiz_configs')
        .upsert(
          {
            id: 'active',
            config: payload,
            updated_by: session?.user?.id ?? null,
            updated_at: payload.updatedAt,
          },
          { onConflict: 'id' },
        )
        .select('updated_at')
        .single();

      if (!error) {
        return {
          ...payload,
          updatedAt: typeof data?.updated_at === 'string' ? data.updated_at : payload.updatedAt,
        };
      }

      if (error.code !== 'PGRST205' && !isTransientNetworkError(error)) {
        throw new Error(error.message || 'Failed to save quiz configuration');
      }
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        throw err instanceof Error ? err : new Error('Failed to save quiz configuration');
      }
    }
  }

  const token = await getAccessToken();
  const res = await fetch('/api/admin/quiz', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to save quiz configuration');
  }
  return (await res.json()) as QuizConfig;
}

export async function fetchCameraFeedback(): Promise<CameraFeedbackEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('camera_feedback')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) {
    throw new Error(error.message || 'Failed to load camera feedback');
  }
  return ((data ?? []) as CameraFeedbackRow[]).map(mapCameraFeedbackRow);
}

export async function upsertMyQuizSession(params: {
  uid: string;
  userName: string;
  userEmail: string;
  cameraReady: boolean;
  status: 'in_progress' | 'completed' | 'timed_out' | 'blocked';
  currentQuestionIndex: number;
  totalQuestions: number;
  timerSecondsRemaining: number | null;
}): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  const { error } = await supabase.from('quiz_sessions').upsert(
    {
      uid: params.uid,
      user_name: params.userName.trim().slice(0, 100) || params.userEmail,
      user_email: params.userEmail,
      camera_ready: params.cameraReady,
      status: params.status,
      current_question_index: Math.max(0, Math.floor(params.currentQuestionIndex)),
      total_questions: Math.max(0, Math.floor(params.totalQuestions)),
      timer_seconds_remaining:
        params.timerSecondsRemaining === null ? null : Math.max(0, Math.floor(params.timerSecondsRemaining)),
      last_seen_at: now,
    },
    { onConflict: 'uid' },
  );

  if (error && error.code !== 'PGRST205') {
    // Non-fatal heartbeat failure
  }
}

export async function fetchActiveQuizSessions(): Promise<QuizSessionEntry[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('*')
    .order('last_seen_at', { ascending: false })
    .limit(100);

  if (error) {
    if (error.code === 'PGRST205') return [];
    throw new Error(error.message || 'Failed to load live quiz sessions');
  }

  return (
    (data ?? []) as Array<{
      uid: string;
      user_name: string;
      user_email: string;
      camera_ready: boolean;
      status: 'in_progress' | 'completed' | 'timed_out' | 'blocked';
      current_question_index: number;
      total_questions: number;
      timer_seconds_remaining: number | null;
      started_at: string;
      last_seen_at: string;
    }>
  ).map((row) => ({
    uid: row.uid,
    userName: row.user_name,
    userEmail: row.user_email,
    cameraReady: Boolean(row.camera_ready),
    status: row.status,
    currentQuestionIndex: row.current_question_index,
    totalQuestions: row.total_questions,
    timerSecondsRemaining: row.timer_seconds_remaining,
    startedAt: row.started_at,
    lastSeenAt: row.last_seen_at,
  }));
}

function mapQuizCaptureCommand(row: {
  id: string;
  target_uid: string;
  command_type: 'photo' | 'video';
  duration_seconds: number;
  status: 'pending' | 'capturing' | 'completed' | 'failed';
  requested_by: string;
  result_media_url: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}): QuizCaptureCommand {
  return {
    id: row.id,
    targetUid: row.target_uid,
    commandType: row.command_type,
    durationSeconds: row.duration_seconds,
    status: row.status,
    requestedBy: row.requested_by,
    resultMediaUrl: row.result_media_url,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export async function createQuizCaptureCommand(params: {
  targetUid: string;
  requestedBy: string;
  commandType: 'photo' | 'video';
  durationSeconds?: number;
}): Promise<QuizCaptureCommand> {
  const supabase = getSupabaseClient();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `cmd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      : `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const durationSeconds = Math.max(2, Math.min(15, Math.floor(params.durationSeconds ?? 5)));

  const { data, error } = await supabase
    .from('quiz_capture_commands')
    .insert({
      id,
      target_uid: params.targetUid,
      command_type: params.commandType,
      duration_seconds: durationSeconds,
      status: 'pending',
      requested_by: params.requestedBy,
      created_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === 'PGRST205') {
      throw new Error(
        'Live quiz camera table not found. Run updated supabase/schema.sql in Supabase SQL Editor.',
      );
    }
    throw new Error(error.message || 'Failed to send camera capture command');
  }

  return mapQuizCaptureCommand(data as Parameters<typeof mapQuizCaptureCommand>[0]);
}

export async function fetchQuizCaptureCommands(targetUid?: string): Promise<QuizCaptureCommand[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = getSupabaseClient();
  let query = supabase
    .from('quiz_capture_commands')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(150);

  if (targetUid) {
    query = query.eq('target_uid', targetUid);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === 'PGRST205') return [];
    throw new Error(error.message || 'Failed to load capture commands');
  }

  return ((data ?? []) as Array<Parameters<typeof mapQuizCaptureCommand>[0]>).map(
    mapQuizCaptureCommand,
  );
}

export async function fetchMyPendingQuizCaptureCommands(uid: string): Promise<QuizCaptureCommand[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('quiz_capture_commands')
    .select('*')
    .eq('target_uid', uid)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(10);

  if (error) {
    if (error.code === 'PGRST205') return [];
    return [];
  }

  return ((data ?? []) as Array<Parameters<typeof mapQuizCaptureCommand>[0]>).map(
    mapQuizCaptureCommand,
  );
}

export async function updateQuizCaptureCommandStatus(
  id: string,
  patch: {
    status: 'pending' | 'capturing' | 'completed' | 'failed';
    resultMediaUrl?: string | null;
    errorMessage?: string | null;
  },
): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = getSupabaseClient();
  const updateBody: Record<string, unknown> = {
    status: patch.status,
  };
  if (patch.resultMediaUrl !== undefined) {
    updateBody.result_media_url = patch.resultMediaUrl;
  }
  if (patch.errorMessage !== undefined) {
    updateBody.error_message = patch.errorMessage;
  }
  if (patch.status === 'completed' || patch.status === 'failed') {
    updateBody.completed_at = new Date().toISOString();
  }

  const { error } = await supabase
    .from('quiz_capture_commands')
    .update(updateBody)
    .eq('id', id);

  if (error && error.code !== 'PGRST205') {
    throw new Error(error.message || 'Failed to update camera capture status');
  }
}
