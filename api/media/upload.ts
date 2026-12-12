import { isTrustedOriginHeader, validateMediaPayloadBytes } from '../../src/utils/security.ts';
import {
  authenticateRequest,
  buildMediaFilename,
  getQueryParam,
  PHOTO_MIME_EXT,
  readRawBody,
  RECORDING_MIME_EXT,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/vercelBackend.ts';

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

  const kind = getQueryParam(req, 'kind');
  if (kind !== 'photo' && kind !== 'recording') {
    sendJson(res, 400, { error: 'Invalid media kind' });
    return;
  }

  const rawContentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = kind === 'photo' ? PHOTO_MIME_EXT[rawContentType] : RECORDING_MIME_EXT[rawContentType];
  if (!ext) {
    sendJson(res, 415, { error: 'Unsupported media content type' });
    return;
  }

  let bodyBuffer: Buffer;
  try {
    bodyBuffer = await readRawBody(req);
  } catch {
    sendJson(res, 413, { error: 'Media payload exceeds 15MB limit' });
    return;
  }

  if (bodyBuffer.length === 0) {
    sendJson(res, 400, { error: 'Empty media payload' });
    return;
  }

  const byteCheck = validateMediaPayloadBytes(kind, rawContentType, bodyBuffer);
  if (!byteCheck.valid) {
    sendJson(res, 415, { error: byteCheck.error || 'Invalid uploaded media signature' });
    return;
  }

  const label = kind === 'photo' ? getQueryParam(req, 'label') : '';
  const filename = buildMediaFilename(kind, ext, label);
  const id = `${auth.uid}/${filename}`;
  const createdAt = new Date().toISOString();

  const { error } = await auth.client.from('media_files').insert({
    id,
    uid: auth.uid,
    kind,
    filename,
    mime_type: rawContentType,
    size_bytes: bodyBuffer.length,
    data_base64: bodyBuffer.toString('base64'),
    created_at: createdAt,
  });

  if (error) {
    sendJson(res, 500, {
      error:
        error.code === 'PGRST205'
          ? 'Supabase media_files table not found. Run updated supabase/schema.sql in Supabase SQL Editor.'
          : error.message || 'Failed to save media to database',
    });
    return;
  }

  sendJson(res, 201, {
    id,
    uid: auth.uid,
    filename,
    kind,
    url: `/api/media/${auth.uid}/${filename}`,
    sizeBytes: bodyBuffer.length,
    createdAt,
  });
}
