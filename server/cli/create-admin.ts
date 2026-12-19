import { hashPassword } from '../auth';
import { loadConfig } from '../config';
import { closeDb, recordAuditLog, withTransaction } from '../db';
import { makeId } from '../security';

function parseArg(flag: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) {
    return String(process.argv[idx + 1]).trim();
  }
  return '';
}

async function main() {
  loadConfig({ requireCore: false });
  if (!process.env.DATABASE_URL || !String(process.env.DATABASE_URL).trim()) {
    throw new Error('[FAIL-CLOSED] DATABASE_URL não definida para criar o SUPER_ADMIN.');
  }

  const name = parseArg('--name') || String(process.env.ADMIN_NAME || '').trim();
  const email = (parseArg('--email') || String(process.env.ADMIN_EMAIL || '').trim()).toLowerCase();
  const password = parseArg('--password') || String(process.env.ADMIN_PASSWORD || '');
  const department = parseArg('--department') || String(process.env.ADMIN_DEPARTMENT || 'Governança TI').trim();

  if (!name || !email || !password) {
    throw new Error(
      'Uso: npm run create-admin -- --name "Nome" --email "admin@empresa.com" --password "SENHA_FORTE" (ou variáveis ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD).'
    );
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error('E-mail inválido.');
  }
  if (password.length < 10) {
    throw new Error('A senha do SUPER_ADMIN deve possuir ao menos 10 caracteres.');
  }

  const passwordHash = await hashPassword(password);
  const userId = makeId('usr');

  try {
    const result = await withTransaction(async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1`,
        [email]
      );
      if (existing.rows.length > 0) {
        const existingId = existing.rows[0].id;
        await client.query(
          `UPDATE users SET name = $1, password_hash = $2, role = 'SUPER_ADMIN', department = $3, active = TRUE WHERE id = $4`,
          [name, passwordHash, department, existingId]
        );
        await recordAuditLog(
          {
            actorId: existingId,
            actorName: 'CLI create-admin',
            actorRole: 'SUPER_ADMIN',
            action: 'SUPER_ADMIN_ATUALIZADO',
            entityType: 'user',
            entityId: existingId,
            summary: `Conta SUPER_ADMIN "${email}" atualizada via CLI.`,
          },
          client
        );
        return { id: existingId, created: false };
      }

      await client.query(
        `INSERT INTO users (id, name, email, password_hash, role, department, active)
         VALUES ($1, $2, $3, $4, 'SUPER_ADMIN', $5, TRUE)`,
        [userId, name, email, passwordHash, department]
      );
      await recordAuditLog(
        {
          actorId: userId,
          actorName: 'CLI create-admin',
          actorRole: 'SUPER_ADMIN',
          action: 'SUPER_ADMIN_CRIADO',
          entityType: 'user',
          entityId: userId,
          summary: `Primeiro usuário SUPER_ADMIN "${email}" criado via CLI.`,
        },
        client
      );
      return { id: userId, created: true };
    });

    console.log(
      `[create-admin] ${result.created ? 'Criado' : 'Atualizado'} com sucesso: ${email} (id=${result.id}, role=SUPER_ADMIN)`
    );
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error('[create-admin] Falha:', err instanceof Error ? err.message : err);
  process.exit(1);
});
