import type { Request, Response, NextFunction } from 'express';
import {
  createSupabaseServerClient,
  SupabaseServerNotConfiguredError,
} from '../lib/supabaseServer.ts';

export const ADMIN_EMAIL = 'blankdweb@gmail.com';
export const ADMIN_EMAILS = ['blankdweb@gmail.com', 'vhtyttuggg@gmail.com'] as const;
export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

export interface AuthRequest extends Request {
  user?: VerifiedUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  let client;
  try {
    client = createSupabaseServerClient(token);
  } catch (error) {
    if (error instanceof SupabaseServerNotConfiguredError) {
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: 'Unable to initialize auth verification' });
    return;
  }

  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) {
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
    return;
  }

  const user = data.user;
  if (!user.id || !user.email || !ID_PATTERN.test(user.id)) {
    res.status(401).json({ error: 'Valid authenticated email account is required' });
    return;
  }

  const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
  let isAdmin =
    emailVerified &&
    (ADMIN_EMAILS as readonly string[]).includes(user.email.trim().toLowerCase());
  if (!isAdmin) {
    const { data: adminRows } = await client
      .from('admins')
      .select('uid')
      .eq('uid', user.id)
      .limit(1);
    isAdmin = Array.isArray(adminRows) && adminRows.length > 0;
  }

  req.user = {
    uid: user.id,
    email: user.email,
    emailVerified: true,
    isAdmin,
  };
  next();
};
