import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config';
import { closeDb, getPool } from '../db';

async function main() {
  loadConfig({ requireCore: false });
  if (!process.env.DATABASE_URL || !String(process.env.DATABASE_URL).trim()) {
    throw new Error('[FAIL-CLOSED] DATABASE_URL não definida para executar migrations.');
  }

  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Diretório de migrations não encontrado em: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    console.log('[migrate] Nenhuma migration SQL encontrada.');
    return;
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await client.query<{ version: string }>(`SELECT version FROM schema_migrations`);
    const applied = new Set(appliedRes.rows.map((r) => r.version));

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[migrate] Ignorada (já aplicada): ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      console.log(`[migrate] Aplicando: ${file}...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [file]);
        await client.query('COMMIT');
        count += 1;
        console.log(`[migrate] OK: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    console.log(`[migrate] Concluído. ${count} nova(s) migration(s) aplicada(s).`);
  } finally {
    client.release();
    await closeDb();
  }
}

main().catch((err) => {
  console.error('[migrate] Falha:', err instanceof Error ? err.message : err);
  process.exit(1);
});
