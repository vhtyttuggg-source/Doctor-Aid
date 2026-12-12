import { isTrustedOriginHeader, validateMediaPayloadBytes } from '../../../src/utils/security.ts';
import {
  authenticateRequest,
  buildMediaFilename,
  getQueryParam,
  readRawBody,
  sendJson,
  SOUND_MIME_EXT,
  type ApiRequest,
  type ApiResponse,
} from '../../_lib/vercelBackend.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (!isTrustedOriginHeader(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'])) {
    sendJson(res, 403, { error: 'Untrusted request origin' });
    return;
  }

  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  if (!auth.isAdmin) {
    sendJson(res, 403, { error: 'Administrator access required' });
    return;
  }

  const rawContentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = SOUND_MIME_EXT[rawContentType];
  if (!ext) {
    sendJson(res, 415, { error: 'Unsupported audio file format' });
    return;
  }

  let bodyBuffer: Buffer;
  try {
    bodyBuffer = await readRawBody(req);
  } catch {
    sendJson(res, 413, { error: 'Audio file exceeds 15MB limit' });
    return;
  }

  if (bodyBuffer.length === 0) {
    sendJson(res, 400, { error: 'Empty sound payload' });
    return;
  }

  const byteCheck = validateMediaPayloadBytes('sound', rawContentType, bodyBuffer);
  if (!byteCheck.valid) {
    sendJson(res, 415, { error: byteCheck.error || 'Invalid uploaded audio file signature' });
    return;
  }

  const label = getQueryParam(req, 'label');
  const filename = buildMediaFilename('sound', ext, label);
  const id = `admin-sounds/${filename}`;
  const createdAt = new Date().toISOString();

  const { error } = await auth.client.from('media_files').insert({
    id,
    uid: 'admin-sounds',
    kind: 'sound',
    filename,
    mime_type: rawContentType === 'video/webm' ? 'audio/webm' : rawContentType,
    size_bytes: bodyBuffer.length,
    data_base64: bodyBuffer.toString('base64'),
    created_at: createdAt,
  });

  if (error) {
    sendJson(res, 500, {
      error:
        error.code === 'PGRST205'
          ? 'Supabase media_files table not found. Run updated supabase/schema.sql in Supabase SQL Editor.'
          : error.message || 'Failed to save sound in database',
    });
    return;
  }

  sendJson(res, 201, {
    id,
    uid: 'admin-sounds',
    filename,
    kind: 'sound',
    url: `/api/media/sounds/${filename}`,
    sizeBytes: bodyBuffer.length,
    createdAt,
  });
}
