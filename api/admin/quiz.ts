import { validateAndNormalizeQuizConfig } from '../../src/utils/quizConfig.ts';
import { isTrustedOriginHeader } from '../../src/utils/security.ts';
import {
  authenticateRequest,
  readRawBody,
  sendJson,
  writeQuizConfigToDb,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/vercelBackend.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'PUT') {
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

  let parsed: unknown;
  try {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      parsed = req.body;
    } else {
      const raw = await readRawBody(req, 5 * 1024 * 1024);
      parsed = JSON.parse(raw.toString('utf8'));
    }
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON request body' });
    return;
  }

  const validation = validateAndNormalizeQuizConfig(parsed);
  if (!validation.valid || !validation.config) {
    sendJson(res, 400, { error: validation.error || 'Invalid quiz configuration' });
    return;
  }

  try {
    const saved = await writeQuizConfigToDb(auth.client, auth.uid, validation.config);
    sendJson(res, 200, saved);
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Unable to save quiz configuration.',
    });
  }
}
