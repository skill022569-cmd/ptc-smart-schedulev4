import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AccountRole } from '@ptc/shared';

export interface AuthUser {
  accountId: string;
  username: string;
  role: AccountRole;
  staffId: string | null;
  studentId: string | null;
  isPublicGuest: boolean;
  /** 'admin' when an admin is viewing the site as `role`. */
  actualRole?: AccountRole;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const SAMPLE_SECRET = 'dev-practice-secret';
let jwtSecret: string | null = null;
/**
 * The repo is public, so its sample secret must never sign real logins: when JWT_SECRET is unset or still the
 * sample, derive a key from the private database URL instead (local dev without a database keeps the sample).
 */
const getJwtSecret = (): string =>
  (jwtSecret ??= (() => {
    const configured = process.env.JWT_SECRET;
    if (configured && configured !== SAMPLE_SECRET) return configured;
    const db = process.env.DATABASE_URL;
    return db ? createHash('sha256').update(`ptc-jwt|${db}`).digest('hex') : SAMPLE_SECRET;
  })());

export function signAuthToken(user: Omit<AuthUser, 'isPublicGuest'>): string {
  return jwt.sign(user, getJwtSecret(), { expiresIn: '7d' });
}

export function verifyAuthToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as Omit<AuthUser, 'isPublicGuest'>;
    return { ...decoded, isPublicGuest: false };
  } catch {
    return null;
  }
}

/** Roles an admin may "view as" (the role switch is for logged-in admins only). */
const VIEW_AS: AccountRole[] = ['admin', 'scheduler', 'teacher', 'student'];

/**
 * Everyone signs in: a request without a valid token has no user (the API router then answers 401 except for
 * the login/register routes). A logged-in admin may look at the site as another role via `x-demo-role`.
 */
export function attachAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const parsed = header?.startsWith('Bearer ') ? verifyAuthToken(header.slice(7).trim()) : null;
  if (parsed) {
    const viewAs = req.headers['x-demo-role'] as AccountRole | undefined;
    req.user = parsed.role === 'admin' && viewAs && VIEW_AS.includes(viewAs) ? { ...parsed, role: viewAs, actualRole: 'admin' } : parsed;
  }
  next();
}

export function requireRole(...allowed: AccountRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden for role ' + req.user.role });
      return;
    }
    next();
  };
}
