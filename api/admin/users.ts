import {
  authenticateRequest,
  listUsersFromDb,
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

  try {
    const users = await listUsersFromDb(auth.client);
    sendJson(res, 200, { users });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Unable to load users.',
    });
  }
}
