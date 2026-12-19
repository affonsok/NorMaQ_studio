import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { getConfig } from './config';
import { makeId, sha256 } from './security';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (pool) return pool;
  const cfg = getConfig();
  if (!cfg.databaseUrl) {
    throw new Error('[FAIL-CLOSED] DATABASE_URL não configurada.');
  }
  pool = new Pool({
    connectionString: cfg.databaseUrl,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDb(): Promise<boolean> {
  await query('SELECT 1');
  return true;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export interface AuditLogInput {
  actorId?: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  projectId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
}

/**
 * Grava evento append-only em audit_logs com encadeamento criptográfico (prev_hash -> entry_hash).
 * Pode participar de uma transação existente passando `client`.
 */
export async function recordAuditLog(input: AuditLogInput, client?: PoolClient): Promise<void> {
  const exec = client ? client.query.bind(client) : query;

  // Serializa cálculo da cadeia de hash dentro da transação com advisory lock
  if (client) {
    await client.query('SELECT pg_advisory_xact_lock(72491823)');
  }

  const prevRes = await exec<{ entry_hash: string }>(
    `SELECT entry_hash FROM audit_logs ORDER BY seq DESC LIMIT 1`
  );
  const prevHash = prevRes.rows[0]?.entry_hash || 'GENESIS';

  const id = makeId('aud');
  const timestamp = new Date().toISOString();
  const beforeJson = input.before !== undefined ? JSON.stringify(input.before) : null;
  const afterJson = input.after !== undefined ? JSON.stringify(input.after) : null;

  const entryHash = sha256(
    JSON.stringify({
      prevHash,
      id,
      timestamp,
      actorId: input.actorId || null,
      actorName: input.actorName,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      projectId: input.projectId || null,
      summary: input.summary,
      beforeJson,
      afterJson,
    })
  );

  await exec(
    `INSERT INTO audit_logs (
      id, timestamp, actor_id, actor_name, actor_role, action,
      entity_type, entity_id, project_id, summary,
      before_json, after_json, prev_hash, entry_hash
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14)`,
    [
      id,
      timestamp,
      input.actorId || null,
      input.actorName,
      input.actorRole,
      input.action,
      input.entityType,
      input.entityId,
      input.projectId || null,
      input.summary,
      beforeJson,
      afterJson,
      prevHash,
      entryHash,
    ]
  );
}
