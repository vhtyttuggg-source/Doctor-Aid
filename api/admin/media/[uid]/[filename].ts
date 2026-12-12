import { isTrustedOriginHeader } from '../../../../src/utils/security.ts';
import {
  authenticateRequest,
  FILENAME_PATTERN,
  getQueryParam,
  ID_PATTERN,
  readQuizConfigFromDb,
  sendJson,
  SOUND_FILENAME_PATTERN,
  writeQuizConfigToDb,
  type ApiRequest,
  type ApiResponse,
} from '../../../_lib/vercelBackend.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'DELETE') {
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

  const uid = getQueryParam(req, 'uid');
  const filename = getQueryParam(req, 'filename');

  const validTarget =
    uid === 'admin-sounds'
      ? SOUND_FILENAME_PATTERN.test(filename)
      : ID_PATTERN.test(uid) && FILENAME_PATTERN.test(filename);

  if (!validTarget) {
    sendJson(res, 400, { error: 'Invalid media target' });
    return;
  }

  const { error } = await auth.client
    .from('media_files')
    .delete()
    .eq('uid', uid)
    .eq('filename', filename);

  if (error) {
    sendJson(res, 500, { error: error.message || 'Failed to delete media file' });
    return;
  }

  if (uid === 'admin-sounds') {
    const targetUrl = `/api/media/sounds/${filename}`;
    const currentQuiz = await readQuizConfigFromDb(auth.client);
    if (currentQuiz.timerSoundUrl === targetUrl) {
      await writeQuizConfigToDb(auth.client, auth.uid, {
        ...currentQuiz,
        timerSoundUrl: null,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
  }

  sendJson(res, 200, { deleted: true });
}
