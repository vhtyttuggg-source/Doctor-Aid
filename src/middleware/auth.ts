import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { isUserAdmin } from '../db/queries.ts';

export const ADMIN_EMAIL = 'blankdweb@gmail.com';
export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
  token: DecodedIdToken;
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

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (
      !decoded.uid ||
      !decoded.email ||
      decoded.email_verified !== true ||
      !ID_PATTERN.test(decoded.uid)
    ) {
      res.status(401).json({ error: 'Verified Google email is required' });
      return;
    }

    const dbAdmin = decoded.email === ADMIN_EMAIL ? true : await isUserAdmin(decoded.uid);

    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: true,
      isAdmin: dbAdmin,
      token: decoded,
    };
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};
