import { sendJson, type ApiRequest, type ApiResponse } from './_lib/vercelBackend.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    status: 'ready',
    timestamp: new Date().toISOString(),
  });
}
