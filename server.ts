import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  getAccessRequestByUid,
  getOrCreateUser,
  insertCameraFeedback,
  listAccessRequests,
  listRecentCameraFeedback,
  updateAccessRequestStatus,
  upsertAccessRequestForUser,
} from './src/db/queries.ts';
import { ID_PATTERN, requireAuth, type AuthRequest } from './src/middleware/auth.ts';

const PORT = Number(process.env.PORT) || 3000;
const UPLOADS_DIR = path.resolve(process.cwd(), '.uploads');

const FILENAME_PATTERN = /^(photo|recording)_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|webm|mp4)$/;
const PHOTO_URL_PATTERN = /^\/api\/media\/([a-zA-Z0-9_-]+)\/photo_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;
const RECORDING_URL_PATTERN = /^\/api\/media\/([a-zA-Z0-9_-]+)\/recording_[a-zA-Z0-9_-]+\.(webm|mp4)$/;

const PHOTO_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const RECORDING_MIME_EXT: Record<string, string> = {
  'video/webm': '.webm',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
};

const EXT_CONTENT_TYPE: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

function resolveUserFilePath(uid: string, filename: string): string | null {
  if (!ID_PATTERN.test(uid) || !FILENAME_PATTERN.test(filename)) {
    return null;
  }
  const userDir = path.resolve(UPLOADS_DIR, uid);
  if (!userDir.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  const filePath = path.resolve(userDir, filename);
  if (!filePath.startsWith(userDir + path.sep)) {
    return null;
  }
  return filePath;
}

async function startServer() {
  await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.get('/api/auth/session', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      await getOrCreateUser(user.uid, user.email);
      res.json({
        uid: user.uid,
        email: user.email,
        isAdmin: user.isAdmin,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to verify session';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/access-requests/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      await getOrCreateUser(user.uid, user.email);
      const record = await getAccessRequestByUid(user.uid);
      res.json({ request: record });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load access status';
      res.status(500).json({ error: message });
    }
  });

  app.post(
    '/api/access-requests',
    requireAuth,
    express.json({ limit: '16kb' }),
    async (req: AuthRequest, res: Response) => {
      const user = req.user!;
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({ error: 'Invalid access request payload' });
        return;
      }

      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
      const info = typeof body.info === 'string' ? body.info.trim().slice(0, 500) : '';
      const photoUrl = typeof body.photoUrl === 'string' ? body.photoUrl.trim() : '';
      const recordingUrl = typeof body.recordingUrl === 'string' ? body.recordingUrl.trim() : '';

      if (!name || name.length > 100) {
        res.status(400).json({ error: 'Name must be between 1 and 100 characters' });
        return;
      }
      if (!info || info.length > 500) {
        res.status(400).json({ error: 'Info must be between 1 and 500 characters' });
        return;
      }

      const photoMatch = PHOTO_URL_PATTERN.exec(photoUrl);
      if (!photoMatch || photoUrl.length > 300 || photoMatch[1] !== user.uid) {
        res.status(400).json({ error: 'Invalid photoUrl for authenticated user' });
        return;
      }

      const recordingMatch = RECORDING_URL_PATTERN.exec(recordingUrl);
      if (!recordingMatch || recordingUrl.length > 300 || recordingMatch[1] !== user.uid) {
        res.status(400).json({ error: 'Invalid recordingUrl for authenticated user' });
        return;
      }

      try {
        const result = await upsertAccessRequestForUser({
          uid: user.uid,
          email: user.email,
          name,
          info,
          photoUrl,
          recordingUrl,
        });
        res.status(result.created ? 201 : 200).json({ request: result.record });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to submit access request';
        if (message.includes('cannot be overwritten')) {
          res.status(409).json({ error: message });
          return;
        }
        res.status(500).json({ error: message });
      }
    },
  );

  app.get('/api/admin/access-requests', requireAuth, async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Admin permission required' });
      return;
    }

    try {
      const requests = await listAccessRequests(50);
      res.json({ requests });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load access requests';
      res.status(500).json({ error: message });
    }
  });

  app.patch(
    '/api/admin/access-requests/:requestId',
    requireAuth,
    express.json({ limit: '4kb' }),
    async (req: AuthRequest, res: Response) => {
      const user = req.user!;
      if (!user.isAdmin) {
        res.status(403).json({ error: 'Admin permission required' });
        return;
      }

      const requestId = String(req.params.requestId || '');
      if (!ID_PATTERN.test(requestId)) {
        res.status(400).json({ error: 'Invalid request ID' });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      const decision = body?.status;
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ error: 'Decision must be approved or rejected' });
        return;
      }

      try {
        const updated = await updateAccessRequestStatus({
          requestId,
          adminUid: user.uid,
          decision,
        });
        if (!updated) {
          res.status(404).json({ error: 'Access request not found' });
          return;
        }
        res.json({ request: updated });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to update access request';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/camera-feedback',
    express.json({ limit: '16kb' }),
    async (req: Request, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({ error: 'Invalid feedback payload' });
        return;
      }

      const errorName =
        typeof body.errorName === 'string' ? body.errorName.trim().slice(0, 64) : 'UnknownError';
      const reason =
        typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
      const mediaDevicesAvailable = body.mediaDevicesAvailable === true;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

      if (!reason) {
        res.status(400).json({ error: 'Feedback reason is required' });
        return;
      }

      try {
        const entry = await insertCameraFeedback({
          errorName,
          reason,
          mediaDevicesAvailable,
          note,
        });
        res.status(201).json({ ok: true, id: entry.id });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to save camera feedback';
        res.status(500).json({ error: message });
      }
    },
  );

  app.get('/api/camera-feedback', requireAuth, async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Admin permission required' });
      return;
    }

    try {
      const recent = await listRecentCameraFeedback(30);
      res.json({ feedback: recent });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load camera feedback';
      res.status(500).json({ error: message });
    }
  });

  app.post(
    '/api/media/upload',
    requireAuth,
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'video/webm', 'audio/webm', 'video/mp4'],
      limit: '15mb',
    }),
    async (req: AuthRequest, res: Response) => {
      const user = req.user!;
      const kind = req.query.kind;
      if (kind !== 'photo' && kind !== 'recording') {
        res.status(400).json({ error: 'Invalid media kind' });
        return;
      }

      const rawContentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const ext = kind === 'photo' ? PHOTO_MIME_EXT[rawContentType] : RECORDING_MIME_EXT[rawContentType];
      if (!ext) {
        res.status(415).json({ error: 'Unsupported media content type' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Empty media payload' });
        return;
      }

      const filename = `${kind}_${crypto.randomUUID().replace(/-/g, '')}${ext}`;
      const filePath = resolveUserFilePath(user.uid, filename);
      if (!filePath) {
        res.status(400).json({ error: 'Invalid path' });
        return;
      }

      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.writeFile(filePath, req.body);

      res.status(201).json({
        url: `/api/media/${user.uid}/${filename}`,
      });
    },
  );

  app.get('/api/media/:uid/:filename', requireAuth, async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const uid = String(req.params.uid || '');
    const filename = String(req.params.filename || '');
    if (user.uid !== uid && !user.isAdmin) {
      res.status(403).json({ error: 'Admin or owner permission required' });
      return;
    }

    const filePath = resolveUserFilePath(uid, filename);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid media path' });
      return;
    }

    try {
      await fs.promises.access(filePath, fs.constants.R_OK);
    } catch {
      res.status(404).json({ error: 'Media not found' });
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = EXT_CONTENT_TYPE[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(filePath);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
