import type { User } from '@supabase/supabase-js';
import { getAccessToken, getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';
import { isAdminEmail } from '../utils/bookGate';
import type { QuizConfig } from '../utils/quizConfig';

export type AccessStatus = 'pending' | 'approved' | 'rejected';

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

export async function uploadMedia(
  kind: 'photo' | 'recording',
  blob: Blob,
): Promise<string> {
  const token = await getAccessToken();
  const contentType =
    blob.type || (kind === 'photo' ? 'image/jpeg' : 'video/webm');
  const res = await fetch(`/api/media/upload?kind=${kind}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
    },
    body: blob,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Failed to upload ${kind}`);
  }

  const data = (await res.json()) as { url: string };
  return data.url;
}

export async function fetchProtectedMediaObjectUrl(
  mediaUrl: string,
): Promise<string> {
  if (!mediaUrl.startsWith('/api/media/')) {
    throw new Error('Invalid media URL');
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
  decision: 'approved' | 'rejected',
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
  return mapAccessRequestRow(data as AccessRequestRow);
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

export interface UserDirectoryEntry {
  uid: string;
  email: string;
  createdAt: string | null;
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

export async function fetchAllUsers(): Promise<UserDirectoryEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('users')
    .select('uid, email, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) {
    throw new Error(error.message || 'Failed to load users');
  }

  return ((data ?? []) as Array<{ uid: string; email: string; created_at: string | null }>).map(
    (row) => ({
      uid: row.uid,
      email: row.email,
      createdAt: row.created_at,
    }),
  );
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
  const token = await getAccessToken();
  const contentType = file.type || 'audio/mpeg';
  const query = label ? `?label=${encodeURIComponent(label)}` : '';
  const res = await fetch(`/api/admin/sounds/upload${query}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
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

export async function fetchQuizConfig(): Promise<QuizConfig> {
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
  return (await res.json()) as QuizConfig;
}

export async function saveQuizConfig(config: Omit<QuizConfig, 'updatedAt'>): Promise<QuizConfig> {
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
