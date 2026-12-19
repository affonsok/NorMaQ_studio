import 'dotenv/config';

export interface AppConfig {
  nodeEnv: string;
  isProd: boolean;
  port: number;
  trustProxy: boolean;
  databaseUrl: string;
  redisUrl: string;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3ForcePathStyle: boolean;
  jwtSecret: string;
  jwtRefreshSecret: string;
  encryptionMasterKey: string;
  allowedOrigins: string[];
  geminiApiKey: string | null;
  azureOpenaiEndpoint: string | null;
  azureOpenaiDeployment: string | null;
  azureOpenaiEmbeddingDeployment: string | null;
  azureOpenaiApiVersion: string;
  azureOpenaiApiKey: string | null;
  copilotStudioTokenEndpoint: string | null;
  copilotStudioDirectLineSecret: string | null;
  entraTenantId: string | null;
  entraClientId: string | null;
  entraClientSecret: string | null;
  entraRedirectUri: string | null;
  entraGroupRoleMapJson: string | null;
  maxUploadBytes: number;
  rateLimitWindowSec: number;
  rateLimitMaxReq: number;
}

const REQUIRED_IN_PROD = [
  'DATABASE_URL',
  'REDIS_URL',
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY',
  'S3_SECRET_KEY',
  'JWT_SECRET',
  'ENCRYPTION_MASTER_KEY',
] as const;

let cachedConfig: AppConfig | null = null;

function readEnv(key: string): string {
  return String(process.env[key] || '').trim();
}

export function loadConfig(options?: { requireCore?: boolean }): AppConfig {
  const nodeEnv = readEnv('NODE_ENV') || 'development';
  const isProd = nodeEnv === 'production';
  const enforceStrict = isProd || Boolean(options?.requireCore);

  const missing: string[] = [];
  for (const key of REQUIRED_IN_PROD) {
    if (!readEnv(key)) missing.push(key);
  }

  if (enforceStrict && missing.length > 0) {
    throw new Error(
      `[FAIL-CLOSED] Variáveis de ambiente obrigatórias ausentes: ${missing.join(', ')}. Configure o arquivo .env antes de iniciar o servidor.`
    );
  }

  const jwtSecret = readEnv('JWT_SECRET');
  const encryptionMasterKey = readEnv('ENCRYPTION_MASTER_KEY');

  if (enforceStrict && jwtSecret.length < 32) {
    throw new Error('[FAIL-CLOSED] JWT_SECRET deve possuir ao menos 32 caracteres.');
  }
  if (enforceStrict && encryptionMasterKey.length < 32) {
    throw new Error('[FAIL-CLOSED] ENCRYPTION_MASTER_KEY deve possuir ao menos 32 caracteres.');
  }

  const originsRaw = readEnv('ALLOWED_ORIGINS');
  const allowedOrigins = originsRaw
    ? originsRaw.split(',').map((o) => o.trim()).filter(Boolean)
    : [];

  cachedConfig = {
    nodeEnv,
    isProd,
    port: Number(readEnv('PORT')) || 3000,
    trustProxy: readEnv('TRUST_PROXY') === 'true' || isProd,
    databaseUrl: readEnv('DATABASE_URL'),
    redisUrl: readEnv('REDIS_URL'),
    s3Endpoint: readEnv('S3_ENDPOINT'),
    s3Region: readEnv('S3_REGION') || 'us-east-1',
    s3Bucket: readEnv('S3_BUCKET'),
    s3AccessKey: readEnv('S3_ACCESS_KEY'),
    s3SecretKey: readEnv('S3_SECRET_KEY'),
    s3ForcePathStyle: readEnv('S3_FORCE_PATH_STYLE') !== 'false',
    jwtSecret,
    jwtRefreshSecret: readEnv('JWT_REFRESH_SECRET') || `${jwtSecret}:refresh`,
    encryptionMasterKey,
    allowedOrigins,
    geminiApiKey: readEnv('GEMINI_API_KEY') || null,
    azureOpenaiEndpoint: readEnv('AZURE_OPENAI_ENDPOINT') || null,
    azureOpenaiDeployment: readEnv('AZURE_OPENAI_DEPLOYMENT') || null,
    azureOpenaiEmbeddingDeployment: readEnv('AZURE_OPENAI_EMBEDDING_DEPLOYMENT') || null,
    azureOpenaiApiVersion: readEnv('AZURE_OPENAI_API_VERSION') || '2024-10-21',
    azureOpenaiApiKey: readEnv('AZURE_OPENAI_API_KEY') || null,
    copilotStudioTokenEndpoint: readEnv('COPILOT_STUDIO_TOKEN_ENDPOINT') || null,
    copilotStudioDirectLineSecret: readEnv('COPILOT_STUDIO_DIRECT_LINE_SECRET') || null,
    entraTenantId: readEnv('ENTRA_TENANT_ID') || null,
    entraClientId: readEnv('ENTRA_CLIENT_ID') || null,
    entraClientSecret: readEnv('ENTRA_CLIENT_SECRET') || null,
    entraRedirectUri: readEnv('ENTRA_REDIRECT_URI') || null,
    entraGroupRoleMapJson: readEnv('ENTRA_GROUP_ROLE_MAP_JSON') || null,
    maxUploadBytes: (Number(readEnv('MAX_UPLOAD_MB')) || 15) * 1024 * 1024,
    rateLimitWindowSec: Number(readEnv('RATE_LIMIT_WINDOW_SEC')) || 60,
    rateLimitMaxReq: Number(readEnv('RATE_LIMIT_MAX_REQ')) || 180,
  };

  return cachedConfig;
}

export function getConfig(): AppConfig {
  return cachedConfig || loadConfig({ requireCore: false });
}
