import {
  authenticateRequest,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/vercelBackend.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  if (!auth.isAdmin) {
    sendJson(res, 403, { error: 'Administrator access required' });
    return;
  }

  const { data, error } = await auth.client
    .from('media_files')
    .select('id, uid, kind, filename, size_bytes, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) {
    if (error.code === 'PGRST205') {
      sendJson(res, 200, { items: [] });
      return;
    }
    sendJson(res, 500, { error: error.message || 'Failed to load media inventory' });
    return;
  }

  const items = (
    (data ?? []) as Array<{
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

  sendJson(res, 200, { items });
}
