import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser, UserRole } from '../src/types/platform';
import { getConfig } from './config';
import { query } from './db';
import { isAccessJtiRevoked, isRefreshTokenValid, revokeRefreshToken, storeRefreshToken } from './redis';

const BCRYPT_COST = 12;
export const ACCESS_TTL_SECONDS = 15 * 60; // 15 min
export const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 dias

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;
  return bcrypt.compare(password, storedHash);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8');
}

export interface JwtPayload {
  sub: string;
  jti: string;
  typ: 'access' | 'refresh';
  email: string;
  name: string;
  role: UserRole;
  department: string;
  iat: number;
  exp: number;
}

function signToken(payload: JwtPayload, secret: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

function verifyToken(token: string, secret: string, expectedType: 'access' | 'refresh'): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest()
    );
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(base64UrlDecode(payloadB64)) as JwtPayload;
    if (payload.typ !== expectedType) return null;
    if (!payload.jti || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function issueTokenPair(user: AuthUser): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}> {
  const cfg = getConfig();
  if (!cfg.jwtSecret || cfg.jwtSecret.length < 32) {
    throw new Error('[FAIL-CLOSED] JWT_SECRET ausente ou inválida.');
  }
  const now = Math.floor(Date.now() / 1000);
  const accessJti = crypto.randomUUID();
  const refreshJti = crypto.randomUUID();

  const accessToken = signToken(
    {
      sub: user.id,
      jti: accessJti,
      typ: 'access',
      email: user.email,
      name: user.name,
      role: user.role,
      department: user.department,
      iat: now,
      exp: now + ACCESS_TTL_SECONDS,
    },
    cfg.jwtSecret
  );

  const refreshToken = signToken(
    {
      sub: user.id,
      jti: refreshJti,
      typ: 'refresh',
      email: user.email,
      name: user.name,
      role: user.role,
      department: user.department,
      iat: now,
      exp: now + REFRESH_TTL_SECONDS,
    },
    cfg.jwtRefreshSecret
  );

  await storeRefreshToken(refreshJti, user.id, REFRESH_TTL_SECONDS);

  return { accessToken, refreshToken, expiresIn: ACCESS_TTL_SECONDS };
}

export function verifyAccessJwt(token: string): JwtPayload | null {
  const cfg = getConfig();
  if (!cfg.jwtSecret) return null;
  return verifyToken(token, cfg.jwtSecret, 'access');
}

export function verifyRefreshJwt(token: string): JwtPayload | null {
  const cfg = getConfig();
  if (!cfg.jwtRefreshSecret) return null;
  return verifyToken(token, cfg.jwtRefreshSecret, 'refresh');
}

export async function rotateRefreshToken(refreshToken: string): Promise<{
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
} | null> {
  const payload = verifyRefreshJwt(refreshToken);
  if (!payload) return null;

  const storedUserId = await isRefreshTokenValid(payload.jti);
  if (!storedUserId || storedUserId !== payload.sub) return null;

  await revokeRefreshToken(payload.jti);

  const res = await query<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
    department: string;
    active: boolean;
  }>(`SELECT id, name, email, role, department, active FROM users WHERE id = $1 LIMIT 1`, [payload.sub]);

  const row = res.rows[0];
  if (!row || !row.active) return null;

  const user: AuthUser = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    department: row.department,
    active: true,
  };
  const pair = await issueTokenPair(user);
  return { user, ...pair };
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  tokenPayload?: JwtPayload;
}

/**
 * Middleware fail-closed: exige Authorization: Bearer <access_token> válido e não revogado.
 * NÃO existe fallback de usuário padrão ou modo demonstração.
 */
export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Autenticação obrigatória.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyAccessJwt(token);
    if (!payload) {
      res.status(401).json({ error: 'Token de acesso inválido ou expirado.' });
      return;
    }

    const revoked = await isAccessJtiRevoked(payload.jti);
    if (revoked) {
      res.status(401).json({ error: 'Sessão revogada. Faça login novamente.' });
      return;
    }

    req.user = {
      id: payload.sub,
      name: payload.name,
      email: payload.email,
      role: payload.role,
      department: payload.department,
      active: true,
    };
    req.tokenPayload = payload;
    next();
  } catch (err) {
    console.error('[Auth] Erro ao validar sessão:', err instanceof Error ? err.message : err);
    res.status(503).json({ error: 'Falha ao validar sessão no servidor.' });
  }
}

export function isGlobalAdmin(role?: UserRole): boolean {
  return role === 'SUPER_ADMIN';
}

export function requireRoles(allowed: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    if (isGlobalAdmin(req.user.role) || allowed.includes(req.user.role)) {
      next();
      return;
    }
    res.status(403).json({
      error: `Acesso restrito. O perfil "${req.user.role}" não possui permissão para esta operação.`,
    });
  };
}

/**
 * Controle anti-IDOR por projeto: permite SUPER_ADMIN / Administrador ou membros explícitos em project_members.
 */
export function requireProjectAccess(paramName = 'id', allowedLevels?: Array<'owner' | 'editor' | 'viewer'>) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Autenticação necessária.' });
        return;
      }
      if (isGlobalAdmin(req.user.role)) {
        next();
        return;
      }
      const projectId = String(req.params[paramName] || '');
      if (!projectId) {
        res.status(400).json({ error: 'Identificador do projeto ausente.' });
        return;
      }
      const membership = await query<{ access_level: 'owner' | 'editor' | 'viewer' }>(
        `SELECT access_level FROM project_members WHERE project_id = $1 AND user_id = $2 LIMIT 1`,
        [projectId, req.user.id]
      );
      const row = membership.rows[0];
      if (!row) {
        res.status(403).json({ error: 'Sem permissão de acesso a este projeto.' });
        return;
      }
      if (allowedLevels && !allowedLevels.includes(row.access_level)) {
        res.status(403).json({ error: 'Nível de acesso insuficiente neste projeto.' });
        return;
      }
      next();
    } catch (err) {
      console.error('[Auth] Erro ao verificar acesso ao projeto:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro interno ao validar permissões.' });
    }
  };
}

export async function verifyProjectIdAccess(user: AuthUser, projectId: string): Promise<boolean> {
  if (isGlobalAdmin(user.role)) return true;
  const res = await query(`SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2 LIMIT 1`, [
    projectId,
    user.id,
  ]);
  return (res.rowCount ?? 0) > 0;
}
