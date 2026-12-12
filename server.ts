import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createSupabaseServerClient } from './src/lib/supabaseServer.ts';
import {
  ID_PATTERN,
  isCallerApprovedUser,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  DEFAULT_QUIZ_CONFIG,
  filterQuizConfigForActivePapers,
  validateAndNormalizeQuizConfig,
  type QuizConfig,
} from './src/utils/quizConfig.ts';
import {
  checkSlidingWindowRateLimit,
  isTrustedOriginHeader,
  validateMediaPayloadBytes,
} from './src/utils/security.ts';

const PORT = Number(process.env.PORT) || 3000;
const UPLOADS_DIR = path.resolve(process.cwd(), '.uploads');
const ADMIN_SOUNDS_DIR = path.resolve(UPLOADS_DIR, 'admin-sounds');
const DATA_DIR = path.resolve(process.cwd(), '.data');
const QUIZ_CONFIG_PATH = path.resolve(DATA_DIR, 'quiz-config.json');

const FILENAME_PATTERN = /^(photo|recording)_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|webm|mp4)$/;
const SOUND_FILENAME_PATTERN = /^sound_[a-zA-Z0-9_-]{1,80}\.(mp3|wav|ogg|webm|mp4|m4a|aac)$/;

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

const SOUND_MIME_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
  'video/webm': '.webm',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
};

const EXT_CONTENT_TYPE: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.user?.isAdmin) {
    res.status(403).json({ error: 'Administrator access required' });
    return;
  }
  next();
}

function getRequestSupabaseClient(req: Request) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  return token ? createSupabaseServerClient(token) : null;
}

function resolveUserFilePath(uid: string, filename: string): string | null {
  if (uid === 'admin-sounds' || !ID_PATTERN.test(uid) || !FILENAME_PATTERN.test(filename)) {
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

function resolveSoundFilePath(filename: string): string | null {
  if (!SOUND_FILENAME_PATTERN.test(filename)) {
    return null;
  }
  const filePath = path.resolve(ADMIN_SOUNDS_DIR, filename);
  if (!filePath.startsWith(ADMIN_SOUNDS_DIR + path.sep)) {
    return null;
  }
  return filePath;
}

async function readQuizConfigLocal(): Promise<QuizConfig> {
  try {
    const raw = await fs.promises.readFile(QUIZ_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    const validation = validateAndNormalizeQuizConfig(parsed);
    if (validation.valid && validation.config) {
      return validation.config;
    }
  } catch {
    // Fall back to default quiz config
  }
  return DEFAULT_QUIZ_CONFIG;
}

async function writeQuizConfigLocal(config: QuizConfig): Promise<void> {
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${QUIZ_CONFIG_PATH}.tmp`;
  await fs.promises.writeFile(tempPath, JSON.stringify(config, null, 2), 'utf8');
  await fs.promises.rename(tempPath, QUIZ_CONFIG_PATH);
}

interface MediaInventoryItem {
  id: string;
  uid: string;
  filename: string;
  kind: 'photo' | 'recording' | 'sound';
  url: string;
  sizeBytes: number;
  createdAt: string;
}

async function listLocalMediaItems(): Promise<MediaInventoryItem[]> {
  const items: MediaInventoryItem[] = [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(UPLOADS_DIR, { withFileTypes: true });
  } catch {
    return items;
  }

  for (const dirEntry of entries) {
    if (!dirEntry.isDirectory()) continue;
    const dirName = dirEntry.name;

    if (dirName === 'admin-sounds') {
      const files = await fs.promises.readdir(ADMIN_SOUNDS_DIR, { withFileTypes: true }).catch(() => []);
      for (const fileEntry of files) {
        if (!fileEntry.isFile() || !SOUND_FILENAME_PATTERN.test(fileEntry.name)) continue;
        const filePath = resolveSoundFilePath(fileEntry.name);
        if (!filePath) continue;
        const stat = await fs.promises.stat(filePath).catch(() => null);
        if (!stat) continue;
        items.push({
          id: `admin-sounds/${fileEntry.name}`,
          uid: 'admin-sounds',
          filename: fileEntry.name,
          kind: 'sound',
          url: `/api/media/sounds/${fileEntry.name}`,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        });
      }
      continue;
    }

    if (!ID_PATTERN.test(dirName)) continue;
    const userDir = path.resolve(UPLOADS_DIR, dirName);
    if (!userDir.startsWith(UPLOADS_DIR + path.sep)) continue;

    const files = await fs.promises.readdir(userDir, { withFileTypes: true }).catch(() => []);
    for (const fileEntry of files) {
      if (!fileEntry.isFile() || !FILENAME_PATTERN.test(fileEntry.name)) continue;
      const filePath = resolveUserFilePath(dirName, fileEntry.name);
      if (!filePath) continue;
      const stat = await fs.promises.stat(filePath).catch(() => null);
      if (!stat) continue;
      const kind = fileEntry.name.startsWith('photo_') ? 'photo' : 'recording';
      items.push({
        id: `${dirName}/${fileEntry.name}`,
        uid: dirName,
        filename: fileEntry.name,
        kind,
        url: `/api/media/${dirName}/${fileEntry.name}`,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    }
  }

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items;
}

async function startServer() {
  await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
  await fs.promises.mkdir(ADMIN_SOUNDS_DIR, { recursive: true });
  await fs.promises.mkdir(DATA_DIR, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const apiRateBuckets = new Map<string, number[]>();
  const uploadRateBuckets = new Map<string, number[]>();

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'display-capture=(), camera=(self), microphone=(self)');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

      if (
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
        !isTrustedOriginHeader(
          req.headers.origin,
          req.headers.host,
          req.headers['x-forwarded-host'],
        )
      ) {
        res.status(403).json({ error: 'Untrusted request origin' });
        return;
      }

      const clientKey = req.ip || 'unknown';
      const isUploadRoute =
        req.path === '/api/media/upload' || req.path === '/api/admin/sounds/upload';
      const limitCheck = isUploadRoute
        ? checkSlidingWindowRateLimit(uploadRateBuckets, `upload:${clientKey}`, 30, 60_000)
        : checkSlidingWindowRateLimit(apiRateBuckets, `api:${clientKey}`, 120, 60_000);
      if (!limitCheck.allowed) {
        res.setHeader('Retry-After', String(limitCheck.retryAfterSeconds));
        res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
        return;
      }
    }
    next();
  });

  app.get('/favicon.ico', (_req: Request, res: Response) => {
    const svgPath = path.resolve(process.cwd(), 'public', 'favicon.svg');
    if (fs.existsSync(svgPath)) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(svgPath);
      return;
    }
    res.status(204).end();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      status: 'ready',
      timestamp: new Date().toISOString(),
    });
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

      const byteCheck = validateMediaPayloadBytes(kind, rawContentType, req.body);
      if (!byteCheck.valid) {
        res.status(415).json({ error: byteCheck.error || 'Invalid uploaded media signature' });
        return;
      }

      const rawLabel = typeof req.query.label === 'string' && kind === 'photo' ? req.query.label : '';
      const slug = rawLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
      const shortId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
      const filename = slug ? `${kind}_${slug}_${shortId}${ext}` : `${kind}_${shortId}${ext}`;

      const filePath = resolveUserFilePath(user.uid, filename);
      if (!filePath) {
        res.status(400).json({ error: 'Invalid path' });
        return;
      }

      const createdAt = new Date().toISOString();
      const id = `${user.uid}/${filename}`;
      const sb = getRequestSupabaseClient(req);
      let savedToDb = false;

      if (sb) {
        try {
          const { error: dbErr } = await sb.from('media_files').insert({
            id,
            uid: user.uid,
            kind,
            filename,
            mime_type: rawContentType,
            size_bytes: req.body.length,
            data_base64: req.body.toString('base64'),
            created_at: createdAt,
          });
          if (!dbErr) {
            savedToDb = true;
          }
        } catch {
          // Fall back to local upload directory
        }
      }

      if (!savedToDb) {
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, req.body);
      }

      res.status(201).json({
        id,
        uid: user.uid,
        filename,
        kind,
        url: `/api/media/${user.uid}/${filename}`,
        sizeBytes: req.body.length,
        createdAt,
      });
    },
  );

  app.get('/api/media/sounds/:filename', requireAuth, async (req: AuthRequest, res: Response) => {
    const filename = String(req.params.filename || '');
    const filePath = resolveSoundFilePath(filename);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid sound path' });
      return;
    }

    const sb = getRequestSupabaseClient(req);
    if (sb) {
      try {
        const { data } = await sb
          .from('media_files')
          .select('mime_type, data_base64')
          .eq('uid', 'admin-sounds')
          .eq('filename', filename)
          .maybeSingle();
        if (data) {
          const buf = Buffer.from((data as { data_base64: string }).data_base64, 'base64');
          res.setHeader('Content-Type', (data as { mime_type: string }).mime_type || 'audio/mpeg');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('Pragma', 'no-cache');
          res.send(buf);
          return;
        }
      } catch {
        // Fall back to local sound directory
      }
    }

    try {
      await fs.promises.access(filePath, fs.constants.R_OK);
    } catch {
      res.status(404).json({ error: 'Sound not found' });
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = ext === '.webm' ? 'audio/webm' : EXT_CONTENT_TYPE[ext] || 'audio/mpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    res.sendFile(filePath);
  });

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

    const sb = getRequestSupabaseClient(req);
    if (sb) {
      try {
        const { data } = await sb
          .from('media_files')
          .select('mime_type, data_base64')
          .eq('uid', uid)
          .eq('filename', filename)
          .maybeSingle();
        if (data) {
          const buf = Buffer.from((data as { data_base64: string }).data_base64, 'base64');
          res.setHeader(
            'Content-Type',
            (data as { mime_type: string }).mime_type || 'application/octet-stream',
          );
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('Pragma', 'no-cache');
          res.send(buf);
          return;
        }
      } catch {
        // Fall back to local upload directory
      }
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
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    res.sendFile(filePath);
  });

  app.get('/api/quiz', requireAuth, async (req: AuthRequest, res: Response) => {
    const sb = getRequestSupabaseClient(req);
    const isAdmin = Boolean(req.user?.isAdmin);

    if (!isAdmin) {
      if (!sb || !(await isCallerApprovedUser(sb, req.user!.uid))) {
        res.status(403).json({ error: 'Approved verification status required to access quiz.' });
        return;
      }
    }

    let resolvedConfig: QuizConfig | null = null;
    if (sb) {
      try {
        const { data } = await sb
          .from('quiz_configs')
          .select('config, updated_at')
          .eq('id', 'active')
          .maybeSingle();
        if (data && data.config) {
          const validation = validateAndNormalizeQuizConfig(data.config);
          if (validation.valid && validation.config) {
            resolvedConfig = {
              ...validation.config,
              updatedAt:
                typeof data.updated_at === 'string' ? data.updated_at : validation.config.updatedAt,
            };
          }
        }
      } catch {
        // Fall back to local quiz config file
      }
    }

    if (!resolvedConfig) {
      resolvedConfig = await readQuizConfigLocal();
    }

    res.json(isAdmin ? resolvedConfig : filterQuizConfigForActivePapers(resolvedConfig));
  });

  app.put(
    '/api/admin/quiz',
    requireAuth,
    requireAdmin,
    express.json({ limit: '5mb' }),
    async (req: AuthRequest, res: Response) => {
      const validation = validateAndNormalizeQuizConfig(req.body);
      if (!validation.valid || !validation.config) {
        res.status(400).json({ error: validation.error || 'Invalid quiz configuration' });
        return;
      }

      const sb = getRequestSupabaseClient(req);
      let savedInDb = false;
      if (sb) {
        try {
          const { error: dbErr } = await sb.from('quiz_configs').upsert(
            {
              id: 'active',
              config: validation.config,
              updated_by: req.user!.uid,
              updated_at: validation.config.updatedAt,
            },
            { onConflict: 'id' },
          );
          if (!dbErr) {
            savedInDb = true;
          }
        } catch {
          // Fall back to local quiz config file
        }
      }

      if (!savedInDb) {
        await writeQuizConfigLocal(validation.config);
      }

      res.json(validation.config);
    },
  );

  app.get('/api/admin/users', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    const sb = getRequestSupabaseClient(req);
    if (!sb) {
      res.json({ users: [] });
      return;
    }

    const { data, error } = await sb
      .from('users')
      .select('uid, email, is_blocked, blocked_reason, blocked_at, created_at')
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      if (error.code === '42703' || error.code === 'PGRST204') {
        const { data: fallbackData, error: fallbackError } = await sb
          .from('users')
          .select('uid, email, created_at')
          .order('created_at', { ascending: false })
          .limit(200);

        if (fallbackError) {
          res.status(500).json({ error: fallbackError.message || 'Failed to load users' });
          return;
        }

        const users = (
          (fallbackData ?? []) as Array<{ uid: string; email: string; created_at: string | null }>
        ).map((row) => ({
          uid: row.uid,
          email: row.email,
          isBlocked: false,
          blockedReason: null,
          blockedAt: null,
          createdAt: row.created_at,
        }));
        res.json({ users });
        return;
      }

      res.status(500).json({ error: error.message || 'Failed to load users' });
      return;
    }

    const users = (
      (data ?? []) as Array<{
        uid: string;
        email: string;
        is_blocked?: boolean;
        blocked_reason?: string | null;
        blocked_at?: string | null;
        created_at: string | null;
      }>
    ).map((row) => ({
      uid: row.uid,
      email: row.email,
      isBlocked: Boolean(row.is_blocked),
      blockedReason: row.blocked_reason ?? null,
      blockedAt: row.blocked_at ?? null,
      createdAt: row.created_at,
    }));
    res.json({ users });
  });

  app.get('/api/admin/media', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    const sb = getRequestSupabaseClient(req);
    const mergedMap = new Map<string, MediaInventoryItem>();

    if (sb) {
      try {
        const { data, error } = await sb
          .from('media_files')
          .select('id, uid, kind, filename, size_bytes, created_at')
          .order('created_at', { ascending: false })
          .limit(200);
        if (!error && Array.isArray(data)) {
          for (const row of data as Array<{
            id: string;
            uid: string;
            kind: 'photo' | 'recording' | 'sound';
            filename: string;
            size_bytes: number;
            created_at: string;
          }>) {
            mergedMap.set(row.id, {
              id: row.id,
              uid: row.uid,
              filename: row.filename,
              kind: row.kind,
              url:
                row.kind === 'sound'
                  ? `/api/media/sounds/${row.filename}`
                  : `/api/media/${row.uid}/${row.filename}`,
              sizeBytes: row.size_bytes,
              createdAt: row.created_at,
            });
          }
        }
      } catch {
        // Fall back to local media inventory
      }
    }

    const localItems = await listLocalMediaItems();
    for (const item of localItems) {
      if (!mergedMap.has(item.id)) {
        mergedMap.set(item.id, item);
      }
    }

    const items = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    res.json({ items });
  });

  app.post(
    '/api/admin/sounds/upload',
    requireAuth,
    requireAdmin,
    express.raw({
      type: [
        'audio/mpeg',
        'audio/mp3',
        'audio/wav',
        'audio/x-wav',
        'audio/wave',
        'audio/ogg',
        'audio/webm',
        'video/webm',
        'audio/mp4',
        'audio/x-m4a',
        'audio/aac',
      ],
      limit: '15mb',
    }),
    async (req: AuthRequest, res: Response) => {
      const rawContentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const ext = SOUND_MIME_EXT[rawContentType];
      if (!ext) {
        res.status(415).json({ error: 'Unsupported audio file format' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Empty sound payload' });
        return;
      }

      const byteCheck = validateMediaPayloadBytes('sound', rawContentType, req.body);
      if (!byteCheck.valid) {
        res.status(415).json({ error: byteCheck.error || 'Invalid uploaded sound file signature' });
        return;
      }

      const rawLabel = typeof req.query.label === 'string' ? req.query.label : '';
      const slug = rawLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
      const shortId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
      const filename = slug ? `sound_${slug}_${shortId}${ext}` : `sound_${shortId}${ext}`;

      const filePath = resolveSoundFilePath(filename);
      if (!filePath) {
        res.status(400).json({ error: 'Invalid sound filename' });
        return;
      }

      const createdAt = new Date().toISOString();
      const id = `admin-sounds/${filename}`;
      const sb = getRequestSupabaseClient(req);
      let savedToDb = false;

      if (sb) {
        try {
          const { error: dbErr } = await sb.from('media_files').insert({
            id,
            uid: 'admin-sounds',
            kind: 'sound',
            filename,
            mime_type: rawContentType === 'video/webm' ? 'audio/webm' : rawContentType,
            size_bytes: req.body.length,
            data_base64: req.body.toString('base64'),
            created_at: createdAt,
          });
          if (!dbErr) {
            savedToDb = true;
          }
        } catch {
          // Fall back to local sounds directory
        }
      }

      if (!savedToDb) {
        await fs.promises.mkdir(ADMIN_SOUNDS_DIR, { recursive: true });
        await fs.promises.writeFile(filePath, req.body);
      }

      res.status(201).json({
        id,
        uid: 'admin-sounds',
        filename,
        kind: 'sound',
        url: `/api/media/sounds/${filename}`,
        sizeBytes: req.body.length,
        createdAt,
      });
    },
  );

  app.delete('/api/admin/media/:uid/:filename', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    const uid = String(req.params.uid || '');
    const filename = String(req.params.filename || '');

    const filePath =
      uid === 'admin-sounds'
        ? resolveSoundFilePath(filename)
        : resolveUserFilePath(uid, filename);

    if (!filePath) {
      res.status(400).json({ error: 'Invalid media target' });
      return;
    }

    let deletedAnywhere = false;
    const sb = getRequestSupabaseClient(req);
    if (sb) {
      try {
        const { error: dbErr } = await sb
          .from('media_files')
          .delete()
          .eq('uid', uid)
          .eq('filename', filename);
        if (!dbErr) {
          deletedAnywhere = true;
        }
      } catch {
        // Ignore DB delete failure and still delete local copy if present
      }
    }

    try {
      await fs.promises.unlink(filePath);
      deletedAnywhere = true;
    } catch {
      // File may only exist in Supabase DB
    }

    if (!deletedAnywhere) {
      res.status(404).json({ error: 'Media file not found' });
      return;
    }

    if (uid === 'admin-sounds') {
      const targetUrl = `/api/media/sounds/${filename}`;
      if (sb) {
        try {
          const { data } = await sb
            .from('quiz_configs')
            .select('config')
            .eq('id', 'active')
            .maybeSingle();
          if (data && data.config) {
            const parsed = validateAndNormalizeQuizConfig(data.config);
            if (parsed.valid && parsed.config && parsed.config.timerSoundUrl === targetUrl) {
              await sb
                .from('quiz_configs')
                .update({
                  config: {
                    ...parsed.config,
                    timerSoundUrl: null,
                    updatedAt: new Date().toISOString(),
                  },
                  updated_at: new Date().toISOString(),
                })
                .eq('id', 'active');
            }
          }
        } catch {
          // Non-fatal if DB unreachable
        }
      }
      const currentQuiz = await readQuizConfigLocal();
      if (currentQuiz.timerSoundUrl === targetUrl) {
        await writeQuizConfigLocal({
          ...currentQuiz,
          timerSoundUrl: null,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    res.json({ deleted: true });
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
