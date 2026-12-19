import type { NextFunction, Request, Response } from 'express';
import Redis from 'ioredis';
import { getConfig } from './config';

let redisClient: Redis | null = null;

export function getRedis(): Redis {
  if (redisClient) return redisClient;
  const cfg = getConfig();
  if (!cfg.redisUrl) {
    throw new Error('[FAIL-CLOSED] REDIS_URL não configurada.');
  }
  redisClient = new Redis(cfg.redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
  });
  redisClient.on('error', (err) => {
    console.error('[Redis] Erro de conexão:', err.message);
  });
  return redisClient;
}

export async function pingRedis(): Promise<boolean> {
  const pong = await getRedis().ping();
  return pong === 'PONG';
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}

// === REFRESH TOKENS & ACCESS REVOCATION ===
const REFRESH_PREFIX = 'rt:';
const REVOKED_JTI_PREFIX = 'revoked_jti:';

export async function storeRefreshToken(jti: string, userId: string, ttlSeconds: number): Promise<void> {
  await getRedis().set(`${REFRESH_PREFIX}${jti}`, userId, 'EX', ttlSeconds);
}

export async function isRefreshTokenValid(jti: string): Promise<string | null> {
  return getRedis().get(`${REFRESH_PREFIX}${jti}`);
}

export async function revokeRefreshToken(jti: string): Promise<void> {
  await getRedis().del(`${REFRESH_PREFIX}${jti}`);
}

export async function revokeAccessJti(jti: string, ttlSeconds: number): Promise<void> {
  if (ttlSeconds > 0) {
    await getRedis().set(`${REVOKED_JTI_PREFIX}${jti}`, '1', 'EX', ttlSeconds);
  }
}

export async function isAccessJtiRevoked(jti: string): Promise<boolean> {
  const val = await getRedis().get(`${REVOKED_JTI_PREFIX}${jti}`);
  return val !== null;
}

// === RATE LIMITING VIA REDIS ===
export function createRateLimiter(options?: { prefix?: string; max?: number; windowSec?: number }) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cfg = getConfig();
      const max = options?.max ?? cfg.rateLimitMaxReq;
      const windowSec = options?.windowSec ?? cfg.rateLimitWindowSec;
      const prefix = options?.prefix || 'rl:global';
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const key = `${prefix}:${ip}`;

      const redis = getRedis();
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, windowSec);
      }

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - count)));

      if (count > max) {
        res.status(429).json({
          error: 'Limite de requisições excedido. Aguarde alguns instantes e tente novamente.',
        });
        return;
      }
      next();
    } catch (err) {
      console.error('[RateLimit] Falha Redis (fail-closed):', err instanceof Error ? err.message : err);
      res.status(503).json({ error: 'Serviço de controle de sessão temporariamente indisponível.' });
    }
  };
}

// === ASYNC JOB DISPATCH QUEUE ===
export async function enqueueJob(queueName: string, payload: Record<string, unknown>): Promise<void> {
  await getRedis().lpush(
    `job:${queueName}`,
    JSON.stringify({ ...payload, enqueuedAt: new Date().toISOString() })
  );
}
