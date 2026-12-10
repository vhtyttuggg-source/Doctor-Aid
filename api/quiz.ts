import {
  authenticateRequest,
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

  const config = await readQuizConfigFromDb(auth.client);
  sendJson(res, 200, config);
}
