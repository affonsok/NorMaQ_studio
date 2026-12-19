import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './server/config';
import { closeDb, pingDb } from './server/db';
import { registerImportRoutes } from './server/importRoutes';
import { closeRedis, createRateLimiter, pingRedis } from './server/redis';
import { registerCopilotRoutes } from './server/routesCopilot';
import { registerIntelligenceRoutes } from './server/routesIntelligence';
import { registerKnowledgeRoutes } from './server/routesKnowledge';
import { registerLifecycleRoutes } from './server/routesLifecycle';
import { registerRecurringRoutes } from './server/routesRecurring';
import { pingStorage } from './server/storage';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function createServer() {
  // Política Fail-Closed: em NODE_ENV=production, encerra imediatamente se qualquer variável obrigatória estiver ausente.
  // Em desenvolvimento sem infra configurada (ex.: preview), a UI sobe normalmente e todas as APIs permanecem fail-closed (503/401).
  const isProdBoot = (process.env.NODE_ENV || '').trim() === 'production';
  const cfg = loadConfig({ requireCore: isProdBoot });
  if (!cfg.isProd && (!cfg.databaseUrl || !cfg.redisUrl || !cfg.s3Endpoint || !cfg.jwtSecret)) {
    console.warn(
      '[NorMaQ] Executando em modo desenvolvimento sem infraestrutura completa (.env). As rotas /api/* e /health/ready permanecem fail-closed.'
    );
  }

  const app = express();
  if (cfg.trustProxy) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      contentSecurityPolicy: cfg.isProd ? undefined : false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (cfg.allowedOrigins.length === 0) {
          return callback(null, !cfg.isProd);
        }
        if (cfg.allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origem não autorizada pela política CORS: ${origin}`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.use(express.json({ limit: '25mb' }));

  // === HEALTHCHECKS (SEM RATE LIMIT / SEM AUTH) ===
  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok', service: 'normaq', env: cfg.nodeEnv });
  });

  app.get('/health/ready', async (_req, res) => {
    const checks: Record<string, boolean> = {
      postgres: false,
      redis: false,
      s3: false,
    };
    const errors: Record<string, string> = {};

    await Promise.all([
      pingDb()
        .then(() => {
          checks.postgres = true;
        })
        .catch((err) => {
          errors.postgres = err instanceof Error ? err.message : 'erro';
        }),
      pingRedis()
        .then(() => {
          checks.redis = true;
        })
        .catch((err) => {
          errors.redis = err instanceof Error ? err.message : 'erro';
        }),
      pingStorage()
        .then(() => {
          checks.s3 = true;
        })
        .catch((err) => {
          errors.s3 = err instanceof Error ? err.message : 'erro';
        }),
    ]);

    const ready = checks.postgres && checks.redis && checks.s3;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'degraded',
      checks,
      ...(ready ? {} : { errors }),
    });
  });

  // Rate limiting distribuído via Redis nas rotas de API
  app.use('/api', createRateLimiter({ prefix: 'rl:api' }));

  registerImportRoutes(app);
  registerKnowledgeRoutes(app);
  registerIntelligenceRoutes(app);
  registerLifecycleRoutes(app);
  registerRecurringRoutes(app);
  registerCopilotRoutes(app);

  // Qualquer rota /api/* ou /health/* desconhecida retorna JSON 404 (nunca cai no SPA fallback)
  app.use(['/api', '/health'], (_req, res) => {
    res.status(404).json({ error: 'Endpoint não encontrado.' });
  });

  if (!cfg.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const clientDir = path.resolve(__dirname, 'client');
    const fallbackDist = path.resolve(__dirname, 'dist/client');
    const staticDir = fs.existsSync(clientDir) ? clientDir : fallbackDist;

    if (!fs.existsSync(path.join(staticDir, 'index.html'))) {
      throw new Error(`[FAIL-CLOSED] Build do frontend não encontrado em "${staticDir}". Execute npm run build.`);
    }

    app.use(express.static(staticDir, { index: false }));
    app.get(/^(?!\/api\/|\/health\/).*/, (_req, res) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // Tratamento final de erros
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Server] Erro não tratado:', err.message);
    res.status(500).json({ error: cfg.isProd ? 'Erro interno do servidor.' : err.message });
  });

  const server = app.listen(cfg.port, '0.0.0.0', () => {
    console.log(`[NorMaQ] Servidor iniciado na porta ${cfg.port} (NODE_ENV=${cfg.nodeEnv}).`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[NorMaQ] Recebido ${signal}. Encerrando conexões...`);
    server.close(async () => {
      await Promise.allSettled([closeDb(), closeRedis()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

createServer().catch((err) => {
  console.error('[FAIL-CLOSED] Falha ao iniciar servidor:', err instanceof Error ? err.message : err);
  process.exit(1);
});
