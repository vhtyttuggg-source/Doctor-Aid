import { authFetch } from '../lib/firebase';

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

export interface AuthSessionInfo {
  uid: string;
  email: string;
  isAdmin: boolean;
}

export async function fetchAuthSession(): Promise<AuthSessionInfo> {
  const res = await authFetch('/api/auth/session');
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to verify session');
  }
  return (await res.json()) as AuthSessionInfo;
}

export async function uploadMedia(
  kind: 'photo' | 'recording',
  blob: Blob,
): Promise<string> {
  const contentType =
    blob.type || (kind === 'photo' ? 'image/jpeg' : 'video/webm');
  const res = await authFetch(`/api/media/upload?kind=${kind}`, {
    method: 'POST',
    headers: {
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
  const res = await authFetch(mediaUrl);
  if (!res.ok) {
    throw new Error('Failed to load protected media');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function fetchMyAccessRequest(): Promise<AccessRequestDoc | null> {
  const res = await authFetch('/api/access-requests/me');
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to load access status');
  }
  const data = (await res.json()) as { request: AccessRequestDoc | null };
  return data.request ?? null;
}

export async function submitAccessRequest(params: {
  name: string;
  info: string;
  photoUrl: string;
  recordingUrl: string;
}): Promise<AccessRequestDoc> {
  const res = await authFetch('/api/access-requests', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name.trim().slice(0, 100),
      info: params.info.trim().slice(0, 500),
      photoUrl: params.photoUrl,
      recordingUrl: params.recordingUrl,
    }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to submit verification request');
  }

  const data = (await res.json()) as { request: AccessRequestDoc };
  return data.request;
}

export async function fetchAllAccessRequests(): Promise<AccessRequestDoc[]> {
  const res = await authFetch('/api/admin/access-requests');
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to load access requests');
  }
  const data = (await res.json()) as { requests?: AccessRequestDoc[] };
  return data.requests ?? [];
}

export async function reviewAccessRequest(
  requestId: string,
  decision: 'approved' | 'rejected',
): Promise<AccessRequestDoc> {
  const res = await authFetch(`/api/admin/access-requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: decision }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to update status');
  }

  const data = (await res.json()) as { request: AccessRequestDoc };
  return data.request;
}

export interface CameraFeedbackEntry {
  id: string;
  errorName: string;
  reason: string;
  mediaDevicesAvailable: boolean;
  note: string;
  createdAt: string;
}

export async function reportCameraBlockedFeedback(payload: {
  errorName: string;
  reason: string;
  mediaDevicesAvailable: boolean;
  note?: string;
}): Promise<void> {
  const res = await fetch('/api/camera-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error('Failed to send camera feedback to backend.');
  }
}

export async function fetchCameraFeedback(): Promise<CameraFeedbackEntry[]> {
  const res = await authFetch('/api/camera-feedback');
  if (!res.ok) {
    throw new Error('Failed to load camera feedback');
  }
  const data = (await res.json()) as { feedback?: CameraFeedbackEntry[] };
  return data.feedback ?? [];
}
