import { filterQuizConfigForActivePapers } from '../src/utils/quizConfig.ts';
import {
  authenticateRequest,
  isUserApproved,
  readQuizConfigFromDb,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from './_lib/vercelBackend.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  if (!auth.isAdmin) {
    const approved = await isUserApproved(auth.client, auth.uid);
    if (!approved) {
      sendJson(res, 403, { error: 'Approved verification status required to access quiz.' });
      return;
    }
  }

  const config = await readQuizConfigFromDb(auth.client);
  sendJson(res, 200, auth.isAdmin ? config : filterQuizConfigForActivePapers(config));
}
