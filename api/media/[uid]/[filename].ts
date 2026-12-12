import {
  authenticateRequest,
  FILENAME_PATTERN,
  getQueryParam,
  ID_PATTERN,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from '../../_lib/vercelBackend.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  const uid = getQueryParam(req, 'uid');
  const filename = getQueryParam(req, 'filename');

  if (!ID_PATTERN.test(uid) || !FILENAME_PATTERN.test(filename)) {
    sendJson(res, 400, { error: 'Invalid media path' });
    return;
  }

  if (auth.uid !== uid && !auth.isAdmin) {
    sendJson(res, 403, { error: 'Admin or owner permission required' });
    return;
  }

  const { data, error } = await auth.client
    .from('media_files')
    .select('mime_type, data_base64')
    .eq('uid', uid)
    .eq('filename', filename)
    .maybeSingle();

  if (error || !data) {
    sendJson(res, 404, { error: 'Media not found' });
    return;
  }

  const payload = Buffer.from((data as { data_base64: string }).data_base64, 'base64');
  res.statusCode = 200;
  res.setHeader('Content-Type', (data as { mime_type: string }).mime_type || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.end(payload);
}
