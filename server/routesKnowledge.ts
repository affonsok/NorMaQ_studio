import * as cheerio from 'cheerio';
import type { Express } from 'express';
import path from 'node:path';
import type { AuthUser, UserRole } from '../src/types/platform';
import {
  type AuthedRequest,
  hashPassword,
  issueTokenPair,
  requireAuth,
  requireRoles,
  rotateRefreshToken,
  verifyPassword,
  verifyRefreshJwt,
} from './auth';
import { getConfig } from './config';
import { query, recordAuditLog, withTransaction } from './db';
import { extractDocumentToClauses } from './idp';
import { createRateLimiter, revokeAccessJti, revokeRefreshToken } from './redis';
import {
  assertSafeExternalUrl,
  computeDeterministicEmbedding,
  decryptSecret,
  encryptSecret,
  makeId,
  safeExternalFetch,
  sanitizeFileName,
  sha256,
  toPgVectorLiteral,
  validateUploadMagicBytes,
} from './security';
import { deletePrivateObject, getPrivateObject, putPrivateObject } from './storage';

const VALID_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'DIRETORIA_APROVADOR',
  'COMERCIAL_VENDAS',
  'ORCAMENTACAO_PROPOSTAS',
  'ENGENHARIA_PROJETO',
  'QUALIDADE_INSPECAO',
  'SUPRIMENTOS',
  'CDOC',
];

function resolveJsonPath(obj: unknown, dottedPath: string): unknown {
  const parts = dottedPath
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  let curr: unknown = obj;
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') return undefined;
    if (curr && typeof curr === 'object' && part in curr) {
      curr = (curr as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return curr;
}

async function upsertExternalDocument(params: {
  code: string;
  title: string;
  version: string;
  sourceGroup: string;
  sourceType: 'site' | 'api';
  validity: string;
  publishedAt: string;
  description: string;
  content: string;
  uploadedBy?: string | null;
}) {
  const now = new Date().toISOString();
  const folderRes = await query<{ id: string }>(
    `SELECT id FROM folders WHERE source_group = $1 ORDER BY precedence_rank ASC LIMIT 1`,
    [params.sourceGroup]
  );
  let folderId = folderRes.rows[0]?.id;
  if (!folderId) {
    const anyFolder = await query<{ id: string }>(`SELECT id FROM folders ORDER BY precedence_rank ASC LIMIT 1`);
    folderId = anyFolder.rows[0]?.id;
  }
  if (!folderId) {
    folderId = makeId('fld');
    const safeGrp = params.sourceGroup.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const rankRes = await query<{ rank: number }>(
      `SELECT rank FROM precedence_rules WHERE source_group = $1 LIMIT 1`,
      [params.sourceGroup]
    );
    await query(
      `INSERT INTO folders (id, name, path, parent_id, source_group, precedence_rank, description)
       VALUES ($1, $2, $3, NULL, $4, $5, $6)
       ON CONFLICT (path) DO NOTHING`,
      [folderId, params.sourceGroup, `/${safeGrp}`, params.sourceGroup, rankRes.rows[0]?.rank ?? 4, 'Pasta criada automaticamente por sincronização API.']
    );
    const check = await query<{ id: string }>(`SELECT id FROM folders WHERE path = $1 LIMIT 1`, [`/${safeGrp}`]);
    if (check.rows[0]?.id) folderId = check.rows[0].id;
  }

  const existingRes = await query<{ id: string; sha256: string; s3_key: string }>(
    `SELECT id, sha256, s3_key FROM documents WHERE code = $1 AND version = $2 LIMIT 1`,
    [params.code, params.version]
  );
  const existing = existingRes.rows[0];

  const buffer = Buffer.from(params.content, 'utf-8');
  const digest = sha256(buffer);
  const fileName = sanitizeFileName(`${params.code}_${params.version}.md`);
  const docId = existing?.id || makeId('doc');
  const s3Key = `documents/${docId}/${fileName}`;
  const validStatus = ['Vigente', 'Em Revisão', 'Obsoleta'].includes(params.validity) ? params.validity : 'Vigente';

  let isNewOrChanged = false;
  if (!existing || existing.sha256 !== digest) {
    await putPrivateObject({
      key: s3Key,
      body: buffer,
      contentType: 'text/markdown; charset=utf-8',
      metadata: { docCode: params.code, version: params.version },
    });

    const extraction = await extractDocumentToClauses(buffer, fileName, params.code).catch(() => ({
      clauses: [],
      pageCount: 1,
      rawText: params.content,
    }));

    await withTransaction(async (client) => {
      if (!existing) {
        await client.query(
          `INSERT INTO documents (
            id, folder_id, code, title, version, source_group, source_type, file_name,
            s3_key, mime_type, size_bytes, validity, index_status, sha256,
            is_reference, published_at, updated_at, description, uploaded_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'text/markdown',$10,$11,'indexado',$12,TRUE,$13,$14,$15,$16)`,
          [
            docId,
            folderId,
            params.code,
            params.title,
            params.version,
            params.sourceGroup,
            params.sourceType,
            fileName,
            s3Key,
            buffer.length,
            validStatus,
            digest,
            params.publishedAt || now.slice(0, 10),
            now,
            params.description,
            params.uploadedBy || null,
          ]
        );
      } else {
        await client.query(
          `UPDATE documents
           SET title = $1, s3_key = $2, sha256 = $3, size_bytes = $4, updated_at = $5,
               description = $6, source_type = $7, validity = $8
           WHERE id = $9`,
          [params.title, s3Key, digest, buffer.length, now, params.description, params.sourceType, validStatus, docId]
        );
        await client.query(`DELETE FROM clauses WHERE document_id = $1`, [docId]);
      }

      for (let i = 0; i < extraction.clauses.length; i++) {
        const c = extraction.clauses[i];
        const vec = toPgVectorLiteral(computeDeterministicEmbedding(`${params.code} ${c.title} ${c.text}`));
        await client.query(
          `INSERT INTO clauses (
            id, document_id, doc_code, doc_version, section, clause_number, title, text,
            page, anchor_id, obligation, cited_codes_json, units_found_json, numeric_specs_json, embedding
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15::vector)`,
          [
            `${docId}-c${i + 1}`,
            docId,
            params.code,
            params.version,
            c.section,
            c.clauseNumber,
            c.title,
            c.text,
            c.page,
            c.anchorId,
            c.obligation,
            JSON.stringify(c.citedCodes),
            JSON.stringify(c.unitsFound),
            JSON.stringify(c.numericSpecs),
            vec,
          ]
        );
      }
    });

    if (existing && existing.s3_key && existing.s3_key !== s3Key) {
      await deletePrivateObject(existing.s3_key).catch(() => {});
    }
    isNewOrChanged = true;
  }

  return { docId, isNewOrChanged };
}

export function registerKnowledgeRoutes(app: Express) {
  const loginLimiter = createRateLimiter({ prefix: 'rl:login', max: 15, windowSec: 60 });

  // === AUTENTICAÇÃO REAL (FAIL-CLOSED, SEM MODO DEMO) ===
  app.post('/api/v1/auth/login', loginLimiter, async (req, res) => {
    try {
      const { email, password } = (req.body || {}) as { email?: string; password?: string };
      if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Informe e-mail e senha.' });
        return;
      }

      const result = await query<{
        id: string;
        name: string;
        email: string;
        password_hash: string;
        role: UserRole;
        department: string;
        active: boolean;
      }>(
        `SELECT id, name, email, password_hash, role, department, active
         FROM users WHERE lower(email) = lower($1) LIMIT 1`,
        [email.trim()]
      );
      const row = result.rows[0];
      if (!row || !row.active) {
        res.status(401).json({ error: 'Credenciais inválidas.' });
        return;
      }
      const ok = await verifyPassword(password, row.password_hash);
      if (!ok) {
        res.status(401).json({ error: 'Credenciais inválidas.' });
        return;
      }

      const user: AuthUser = {
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role,
        department: row.department,
        active: true,
      };
      const pair = await issueTokenPair(user);

      await recordAuditLog({
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        entityType: 'user',
        entityId: user.id,
        summary: `Login autenticado realizado por ${user.email}.`,
      });

      res.json({
        accessToken: pair.accessToken,
        refreshToken: pair.refreshToken,
        expiresIn: pair.expiresIn,
        user,
      });
    } catch (err) {
      console.error('[Auth] Erro no login:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro interno durante autenticação.' });
    }
  });

  app.post('/api/v1/auth/refresh', loginLimiter, async (req, res) => {
    try {
      const { refreshToken } = (req.body || {}) as { refreshToken?: string };
      if (!refreshToken || typeof refreshToken !== 'string') {
        res.status(400).json({ error: 'refreshToken obrigatório.' });
        return;
      }
      const rotated = await rotateRefreshToken(refreshToken);
      if (!rotated) {
        res.status(401).json({ error: 'Refresh token inválido, expirado ou revogado.' });
        return;
      }
      res.json({
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        expiresIn: rotated.expiresIn,
        user: rotated.user,
      });
    } catch (err) {
      console.error('[Auth] Erro no refresh:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Falha ao renovar sessão.' });
    }
  });

  app.post('/api/v1/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { refreshToken } = (req.body || {}) as { refreshToken?: string };
      if (req.tokenPayload) {
        const ttl = Math.max(1, req.tokenPayload.exp - Math.floor(Date.now() / 1000));
        await revokeAccessJti(req.tokenPayload.jti, ttl);
      }
      if (refreshToken && typeof refreshToken === 'string') {
        const rp = verifyRefreshJwt(refreshToken);
        if (rp) await revokeRefreshToken(rp.jti);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('[Auth] Erro no logout:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao encerrar sessão.' });
    }
  });

  app.get('/api/v1/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  // === USUÁRIOS & RBAC ===
  app.get(
    '/api/v1/users',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'SUPRIMENTOS', 'CDOC']),
    async (_req, res) => {
      try {
        const result = await query<{
          id: string;
          name: string;
          email: string;
          role: UserRole;
          department: string;
          active: boolean;
        }>(`SELECT id, name, email, role, department, active FROM users ORDER BY name ASC`);
        res.json(result.rows);
      } catch (err) {
        console.error('[Users] Erro ao listar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao listar usuários.' });
      }
    }
  );

  app.post(
    '/api/v1/users',
    requireAuth,
    requireRoles(['SUPER_ADMIN']),
    async (req: AuthedRequest, res) => {
      try {
        const { name, email, password, role, department } = (req.body || {}) as {
          name?: string;
          email?: string;
          password?: string;
          role?: UserRole;
          department?: string;
        };
        const cleanName = String(name || '').trim().slice(0, 120);
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanRole: UserRole = role && VALID_ROLES.includes(role) ? role : 'ENGENHARIA_PROJETO';
        const cleanDept = String(department || 'Engenharia').trim().slice(0, 80);

        if (!cleanName || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
          res.status(400).json({ error: 'Informe nome completo e e-mail válido.' });
          return;
        }
        if (!password || password.length < 10) {
          res.status(400).json({ error: 'A senha deve possuir ao menos 10 caracteres.' });
          return;
        }
        if (cleanRole === 'SUPER_ADMIN' && req.user?.role !== 'SUPER_ADMIN') {
          res.status(403).json({ error: 'Apenas SUPER_ADMIN pode criar outro SUPER_ADMIN.' });
          return;
        }

        const hash = await hashPassword(password);
        const userId = makeId('usr');
        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO users (id, name, email, password_hash, role, department, active)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
            [userId, cleanName, cleanEmail, hash, cleanRole, cleanDept]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'USUARIO_CRIADO',
              entityType: 'user',
              entityId: userId,
              summary: `Usuário "${cleanEmail}" criado com perfil ${cleanRole}.`,
              after: { id: userId, email: cleanEmail, role: cleanRole, department: cleanDept },
            },
            client
          );
        });

        res.status(201).json({
          id: userId,
          name: cleanName,
          email: cleanEmail,
          role: cleanRole,
          department: cleanDept,
          active: true,
        });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          res.status(409).json({ error: 'Já existe uma conta cadastrada com esse e-mail.' });
          return;
        }
        console.error('[Users] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao cadastrar usuário.' });
      }
    }
  );

  // === PRECEDENCE HIERARCHY ===
  app.get('/api/v1/precedence', requireAuth, async (_req, res) => {
    try {
      const result = await query(
        `SELECT rank, source_group as "sourceGroup", label, description FROM precedence_rules ORDER BY rank ASC`
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[Precedence] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao carregar regras de precedência.' });
    }
  });

  app.put(
    '/api/v1/precedence',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      const { rules } = (req.body || {}) as {
        rules?: Array<{ sourceGroup: string }>;
      };
      if (!Array.isArray(rules) || rules.length === 0) {
        res.status(400).json({ error: 'Lista de precedência inválida.' });
        return;
      }
      try {
        const after = await withTransaction(async (client) => {
          const beforeRes = await client.query(
            `SELECT rank, source_group as "sourceGroup", label, description FROM precedence_rules ORDER BY rank ASC`
          );
          const existingRes = await client.query<{ source_group: string }>(
            `SELECT source_group FROM precedence_rules`
          );
          for (let i = 0; i < existingRes.rows.length; i++) {
            await client.query(`UPDATE precedence_rules SET rank = $1 WHERE source_group = $2`, [
              100 + i,
              existingRes.rows[i].source_group,
            ]);
          }
          for (let i = 0; i < rules.length; i++) {
            const grp = String(rules[i].sourceGroup);
            await client.query(`UPDATE precedence_rules SET rank = $1 WHERE source_group = $2`, [i + 1, grp]);
            await client.query(`UPDATE folders SET precedence_rank = $1 WHERE source_group = $2`, [i + 1, grp]);
          }
          const afterRes = await client.query(
            `SELECT rank, source_group as "sourceGroup", label, description FROM precedence_rules ORDER BY rank ASC`
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'PRECEDENCIA_ATUALIZADA',
              entityType: 'precedence_rules',
              entityId: 'global',
              summary: 'Ordem de hierarquia de precedência normativa atualizada.',
              before: beforeRes.rows,
              after: afterRes.rows,
            },
            client
          );
          return afterRes.rows;
        });
        res.json(after);
      } catch (err) {
        console.error('[Precedence] Erro ao atualizar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao atualizar precedência normativa.' });
      }
    }
  );

  // === FOLDERS CRUD ===
  app.get('/api/v1/folders', requireAuth, async (_req, res) => {
    try {
      const result = await query(`
        SELECT f.id, f.name, f.path, f.parent_id as "parentId", f.source_group as "sourceGroup",
               f.precedence_rank as "precedenceRank", f.description, f.created_at as "createdAt",
               (SELECT COUNT(*)::int FROM documents d WHERE d.folder_id = f.id) as "documentCount"
        FROM folders f
        ORDER BY f.precedence_rank ASC, f.name ASC
      `);
      res.json(result.rows);
    } catch (err) {
      console.error('[Folders] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar pastas.' });
    }
  });

  app.post(
    '/api/v1/folders',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      const { name, parentId, sourceGroup, description } = (req.body || {}) as {
        name?: string;
        parentId?: string | null;
        sourceGroup?: string;
        description?: string;
      };
      const cleanName = String(name || '').trim().slice(0, 80);
      if (!cleanName) {
        res.status(400).json({ error: 'Informe o nome da pasta.' });
        return;
      }
      try {
        let parentPath = '';
        if (parentId) {
          const parentRes = await query<{ path: string }>(`SELECT path FROM folders WHERE id = $1 LIMIT 1`, [parentId]);
          if (parentRes.rows[0]) parentPath = parentRes.rows[0].path;
        }
        const folderPath = `${parentPath}/${cleanName.replace(/[^a-zA-Z0-9_\-À-ÿ ]+/g, '_')}`;
        const grp = String(sourceGroup || 'API_ISO');
        const rankRes = await query<{ rank: number }>(
          `SELECT rank FROM precedence_rules WHERE source_group = $1 LIMIT 1`,
          [grp]
        );
        const rank = rankRes.rows[0]?.rank ?? 4;
        const id = makeId('fld');
        const now = new Date().toISOString();

        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO folders (id, name, path, parent_id, source_group, precedence_rank, description, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [id, cleanName, folderPath, parentId || null, grp, rank, String(description || ''), now]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'PASTA_CRIADA',
              entityType: 'folder',
              entityId: id,
              summary: `Pasta "${folderPath}" criada no Knowledge Hub.`,
              after: { id, name: cleanName, path: folderPath, sourceGroup: grp },
            },
            client
          );
        });

        res.status(201).json({
          id,
          name: cleanName,
          path: folderPath,
          parentId: parentId || null,
          sourceGroup: grp,
          precedenceRank: rank,
          description: String(description || ''),
          documentCount: 0,
          createdAt: now,
        });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          res.status(409).json({ error: 'Já existe uma pasta com esse caminho.' });
          return;
        }
        console.error('[Folders] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao criar pasta.' });
      }
    }
  );

  app.delete(
    '/api/v1/folders/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      try {
        const result = await withTransaction(async (client) => {
          const target = await client.query<{ id: string; path: string }>(
            `SELECT id, path FROM folders WHERE id = $1 LIMIT 1`,
            [req.params.id]
          );
          if (target.rows.length === 0) return null;
          const docsRes = await client.query<{ s3_key: string }>(
            `SELECT s3_key FROM documents WHERE folder_id = $1`,
            [req.params.id]
          );
          await client.query(`DELETE FROM folders WHERE id = $1`, [req.params.id]);
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'PASTA_REMOVIDA',
              entityType: 'folder',
              entityId: req.params.id,
              summary: `Pasta "${target.rows[0].path}" removida.`,
            },
            client
          );
          return docsRes.rows.map((d) => d.s3_key);
        });
        if (result === null) {
          res.status(404).json({ error: 'Pasta não encontrada.' });
          return;
        }
        for (const key of result) {
          if (key) await deletePrivateObject(key).catch(() => {});
        }
        res.json({ removed: req.params.id });
      } catch (err) {
        console.error('[Folders] Erro ao remover:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao remover pasta.' });
      }
    }
  );

  // === DOCUMENTS & IDP PIPELINE (S3 PRIVADO + PGVECTOR) ===
  app.get('/api/v1/documents', requireAuth, async (req, res) => {
    try {
      const folderId = req.query.folderId ? String(req.query.folderId) : null;
      const projectId = req.query.projectId ? String(req.query.projectId) : null;
      const projectFolderCode = req.query.projectFolderCode ? String(req.query.projectFolderCode) : null;
      const onlyRef = req.query.reference === 'true';
      const params: unknown[] = [];
      let sql = `
        SELECT d.id, d.folder_id as "folderId", d.project_id as "projectId",
               d.project_folder_code as "projectFolderCode", d.revision_label as "revisionLabel",
               d.code, d.title, d.version, d.source_group as "sourceGroup",
               d.source_type as "sourceType", d.file_name as "fileName", d.mime_type as "mimeType",
               d.size_bytes::int as "sizeBytes", d.validity, d.index_status as "indexStatus", d.sha256,
               d.is_reference as "isReference", d.published_at as "publishedAt", d.updated_at as "updatedAt",
               d.description, (d.s3_key IS NOT NULL AND length(d.s3_key) > 0) as "hasFile",
               (SELECT COUNT(*)::int FROM clauses c WHERE c.document_id = d.id) as "clauseCount"
        FROM documents d
        WHERE 1=1
      `;
      if (folderId) {
        params.push(folderId);
        sql += ` AND d.folder_id = $${params.length}`;
      }
      if (projectId) {
        params.push(projectId);
        sql += ` AND d.project_id = $${params.length}`;
      }
      if (projectFolderCode) {
        params.push(projectFolderCode);
        sql += ` AND d.project_folder_code = $${params.length}`;
      }
      if (onlyRef) {
        sql += ` AND d.is_reference = TRUE`;
      }
      sql += ` ORDER BY d.updated_at DESC, d.code ASC`;
      const result = await query(sql, params);
      res.json(result.rows);
    } catch (err) {
      console.error('[Documents] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar documentos.' });
    }
  });

  app.get('/api/v1/documents/:id/clauses', requireAuth, async (req, res) => {
    try {
      const result = await query<{
        id: string;
        document_id: string;
        doc_code: string;
        doc_version: string;
        section: string;
        clause_number: string;
        title: string;
        text: string;
        page: number;
        anchor_id: string;
        obligation: string;
        cited_codes_json: string[];
        units_found_json: string[];
        numeric_specs_json: string[];
      }>(`SELECT * FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC`, [req.params.id]);

      res.json(
        result.rows.map((r) => ({
          id: r.id,
          documentId: r.document_id,
          docCode: r.doc_code,
          docVersion: r.doc_version,
          section: r.section,
          clauseNumber: r.clause_number,
          title: r.title,
          text: r.text,
          page: r.page,
          anchorId: r.anchor_id,
          obligation: r.obligation,
          citedCodes: Array.isArray(r.cited_codes_json) ? r.cited_codes_json : [],
          unitsFound: Array.isArray(r.units_found_json) ? r.units_found_json : [],
          numericSpecs: Array.isArray(r.numeric_specs_json) ? r.numeric_specs_json : [],
        }))
      );
    } catch (err) {
      console.error('[Clauses] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao carregar cláusulas do documento.' });
    }
  });

  app.post(
    '/api/v1/documents/upload',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'SUPRIMENTOS', 'CDOC']),
    async (req: AuthedRequest, res) => {
      try {
        const {
          folderId,
          projectId,
          projectFolderCode,
          code,
          title,
          version,
          validity,
          description,
          fileName,
          contentBase64,
          rawText,
        } = (req.body || {}) as Record<string, string | undefined>;

        const folderRes = await query<{ id: string; source_group: string }>(
          `SELECT id, source_group FROM folders WHERE id = $1 LIMIT 1`,
          [String(folderId || '')]
        );
        const folder = folderRes.rows[0];
        if (!folder) {
          res.status(400).json({ error: 'Selecione uma pasta válida para o upload.' });
          return;
        }

        const safeFileName = sanitizeFileName(fileName || `${code || 'doc'}.txt`);
        const buffer = contentBase64
          ? Buffer.from(contentBase64, 'base64')
          : Buffer.from(String(rawText || ''), 'utf-8');

        const maxBytes = getConfig().maxUploadBytes;
        if (buffer.length === 0 || buffer.length > maxBytes) {
          res.status(400).json({
            error: `Arquivo vazio ou acima do limite permitido (${Math.round(maxBytes / 1024 / 1024)} MB).`,
          });
          return;
        }

        const magicCheck = validateUploadMagicBytes(buffer, safeFileName);
        if (!magicCheck.ok) {
          res.status(400).json({ error: magicCheck.error || 'Assinatura de arquivo inválida.' });
          return;
        }

        const docId = makeId('doc');
        const cleanProjId = projectId ? String(projectId).trim() : null;
        const cleanProjFolder = projectFolderCode ? String(projectFolderCode).trim() : null;
        const s3Key =
          cleanProjId && cleanProjFolder
            ? `projects/${cleanProjId}/${cleanProjFolder}/${docId}_${safeFileName}`
            : `documents/${docId}/${safeFileName}`;
        const docCode = String(code || path.basename(safeFileName, path.extname(safeFileName)))
          .toUpperCase()
          .slice(0, 60);
        const docVersion = String(version || 'Rev. 0').slice(0, 30);
        const docTitle = String(title || docCode).slice(0, 180);
        const docValidity = ['Vigente', 'Em Revisão', 'Obsoleta'].includes(String(validity))
          ? String(validity)
          : 'Vigente';
        const digest = sha256(buffer);
        const now = new Date().toISOString();

        await putPrivateObject({
          key: s3Key,
          body: buffer,
          contentType: magicCheck.mime,
          metadata: { docCode, version: docVersion, sha256: digest },
        });

        let extraction;
        try {
          extraction = await extractDocumentToClauses(buffer, safeFileName, docCode);
        } catch (extErr) {
          await deletePrivateObject(s3Key).catch(() => {});
          throw extErr;
        }

        const suspectCount = await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO documents (
              id, folder_id, project_id, project_folder_code, code, title, version, source_group, source_type, file_name,
              s3_key, mime_type, size_bytes, validity, index_status, sha256,
              is_reference, published_at, updated_at, description, uploaded_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pasta',$9,$10,$11,$12,$13,'indexado',$14,$15,$16,$17,$18,$19)`,
            [
              docId,
              folder.id,
              cleanProjId,
              cleanProjFolder,
              docCode,
              docTitle,
              docVersion,
              folder.source_group,
              safeFileName,
              s3Key,
              magicCheck.mime,
              buffer.length,
              docValidity,
              digest,
              folder.source_group !== 'FORNECEDOR' && !cleanProjId,
              now.slice(0, 10),
              now,
              String(description || ''),
              req.user?.id || null,
            ]
          );

          for (let i = 0; i < extraction.clauses.length; i++) {
            const c = extraction.clauses[i];
            const vec = toPgVectorLiteral(computeDeterministicEmbedding(`${docCode} ${c.title} ${c.text}`));
            await client.query(
              `INSERT INTO clauses (
                id, document_id, doc_code, doc_version, section, clause_number, title, text,
                page, anchor_id, obligation, cited_codes_json, units_found_json, numeric_specs_json, embedding
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15::vector)`,
              [
                `${docId}-c${i + 1}`,
                docId,
                docCode,
                docVersion,
                c.section,
                c.clauseNumber,
                c.title,
                c.text,
                c.page,
                c.anchorId,
                c.obligation,
                JSON.stringify(c.citedCodes),
                JSON.stringify(c.unitsFound),
                JSON.stringify(c.numericSpecs),
                vec,
              ]
            );
          }

          const upd = await client.query(
            `UPDATE requirements
             SET suspect_link = TRUE, suspect_reason = $1
             WHERE upper(source_doc_code) = upper($2) AND coalesce(source_doc_version, '') != $3`,
            [`Nova revisão "${docVersion}" indexada para ${docCode}.`, docCode, docVersion]
          );
          const changed = upd.rowCount ?? 0;

          if (changed > 0) {
            await client.query(
              `INSERT INTO alerts (id, kind, severity, title, detail, ref_code, read, created_at)
               VALUES ($1,'suspect_link','alta',$2,$3,$4,FALSE,$5)`,
              [
                makeId('alt'),
                `Nova revisão detectada: ${docCode} ${docVersion}`,
                `${changed} requisito(s) marcado(s) como Suspect Link para reavaliação.`,
                docCode,
                now,
              ]
            );
          }

          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'DOCUMENTO_INDEXADO',
              entityType: 'document',
              entityId: docId,
              summary: `Arquivo "${safeFileName}" (${docCode} ${docVersion}) salvo no S3 e indexado com ${extraction.clauses.length} cláusulas.`,
              after: { code: docCode, version: docVersion, clauses: extraction.clauses.length, sha256: digest.slice(0, 12) },
            },
            client
          );

          return changed;
        });

        res.status(201).json({
          id: docId,
          code: docCode,
          version: docVersion,
          clauseCount: extraction.clauses.length,
          pageCount: extraction.pageCount,
          sha256: digest,
          suspectLinksMarked: suspectCount,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao processar upload.';
        console.error('[Documents] Upload falhou:', msg);
        res.status(500).json({ error: msg });
      }
    }
  );

  app.patch(
    '/api/v1/documents/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      try {
        const { validity, title, version } = (req.body || {}) as {
          validity?: string;
          title?: string;
          version?: string;
        };
        const updated = await withTransaction(async (client) => {
          const cur = await client.query<{
            id: string;
            code: string;
            validity: string;
            title: string;
            version: string;
          }>(`SELECT id, code, validity, title, version FROM documents WHERE id = $1 LIMIT 1`, [req.params.id]);
          const target = cur.rows[0];
          if (!target) return null;

          const nextValidity =
            validity && ['Vigente', 'Em Revisão', 'Obsoleta'].includes(validity) ? validity : target.validity;
          const nextTitle = title ? String(title).slice(0, 180) : target.title;
          const nextVersion = version ? String(version).slice(0, 30) : target.version;

          await client.query(
            `UPDATE documents SET validity = $1, title = $2, version = $3, updated_at = NOW() WHERE id = $4`,
            [nextValidity, nextTitle, nextVersion, req.params.id]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'DOCUMENTO_ATUALIZADO',
              entityType: 'document',
              entityId: req.params.id,
              summary: `Metadados de ${target.code} atualizados (vigência: ${target.validity} → ${nextValidity}).`,
              before: { validity: target.validity, title: target.title, version: target.version },
              after: { validity: nextValidity, title: nextTitle, version: nextVersion },
            },
            client
          );
          return { id: req.params.id, validity: nextValidity, title: nextTitle, version: nextVersion };
        });

        if (!updated) {
          res.status(404).json({ error: 'Documento não encontrado.' });
          return;
        }
        res.json(updated);
      } catch (err) {
        console.error('[Documents] Erro ao atualizar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao atualizar documento.' });
      }
    }
  );

  app.post(
    '/api/v1/documents/:id/reprocess',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      try {
        const docRes = await query<{
          id: string;
          code: string;
          version: string;
          file_name: string;
          s3_key: string;
        }>(`SELECT id, code, version, file_name, s3_key FROM documents WHERE id = $1 LIMIT 1`, [req.params.id]);
        const doc = docRes.rows[0];
        if (!doc || !doc.s3_key) {
          res.status(404).json({ error: 'Objeto não encontrado no Object Storage para reprocessamento.' });
          return;
        }

        const buffer = await getPrivateObject(doc.s3_key);
        const extracted = await extractDocumentToClauses(buffer, doc.file_name, doc.code);

        await withTransaction(async (client) => {
          await client.query(`DELETE FROM clauses WHERE document_id = $1`, [doc.id]);
          for (let i = 0; i < extracted.clauses.length; i++) {
            const c = extracted.clauses[i];
            const vec = toPgVectorLiteral(computeDeterministicEmbedding(`${doc.code} ${c.title} ${c.text}`));
            await client.query(
              `INSERT INTO clauses (
                id, document_id, doc_code, doc_version, section, clause_number, title, text,
                page, anchor_id, obligation, cited_codes_json, units_found_json, numeric_specs_json, embedding
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15::vector)`,
              [
                `${doc.id}-c${i + 1}`,
                doc.id,
                doc.code,
                doc.version,
                c.section,
                c.clauseNumber,
                c.title,
                c.text,
                c.page,
                c.anchorId,
                c.obligation,
                JSON.stringify(c.citedCodes),
                JSON.stringify(c.unitsFound),
                JSON.stringify(c.numericSpecs),
                vec,
              ]
            );
          }
          await client.query(`UPDATE documents SET updated_at = NOW(), index_status = 'indexado' WHERE id = $1`, [doc.id]);
        });

        res.json({ id: doc.id, clauseCount: extracted.clauses.length });
      } catch (err) {
        console.error('[Documents] Reprocess falhou:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao reprocessar.' });
      }
    }
  );

  app.get('/api/v1/documents/:id/download', requireAuth, async (req, res) => {
    try {
      const docRes = await query<{ file_name: string; s3_key: string; mime_type: string }>(
        `SELECT file_name, s3_key, mime_type FROM documents WHERE id = $1 LIMIT 1`,
        [req.params.id]
      );
      const doc = docRes.rows[0];
      if (!doc || !doc.s3_key) {
        res.status(404).json({ error: 'Arquivo não encontrado.' });
        return;
      }
      const buffer = await getPrivateObject(doc.s3_key);
      res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(doc.file_name)}"`);
      res.send(buffer);
    } catch (err) {
      console.error('[Documents] Download falhou:', err instanceof Error ? err.message : err);
      res.status(404).json({ error: 'Arquivo indisponível no Object Storage.' });
    }
  });

  app.delete(
    '/api/v1/documents/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      try {
        const s3Key = await withTransaction(async (client) => {
          const cur = await client.query<{ id: string; code: string; s3_key: string }>(
            `SELECT id, code, s3_key FROM documents WHERE id = $1 LIMIT 1`,
            [req.params.id]
          );
          const doc = cur.rows[0];
          if (!doc) return undefined;
          await client.query(`DELETE FROM documents WHERE id = $1`, [doc.id]);
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'DOCUMENTO_REMOVIDO',
              entityType: 'document',
              entityId: doc.id,
              summary: `Documento ${doc.code} removido da biblioteca.`,
            },
            client
          );
          return doc.s3_key;
        });
        if (s3Key === undefined) {
          res.status(404).json({ error: 'Documento não encontrado.' });
          return;
        }
        if (s3Key) {
          await deletePrivateObject(s3Key).catch(() => {});
        }
        res.json({ removed: req.params.id });
      } catch (err) {
        console.error('[Documents] Remoção falhou:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao remover documento.' });
      }
    }
  );

  // === MONITORED SITES (ANTI-SSRF ESTRITO + HTTPS ONLY) ===
  app.get('/api/v1/sites', requireAuth, async (_req, res) => {
    try {
      const result = await query(`
        SELECT id, name, url, source_group as "sourceGroup", schedule_cron as "scheduleCron",
               last_checked_at as "lastCheckedAt", last_status as "lastStatus", last_hash as "lastHash",
               last_http_code as "lastHttpCode", last_message as "lastMessage", enabled
        FROM monitored_sites ORDER BY name ASC
      `);
      res.json(result.rows);
    } catch (err) {
      console.error('[Sites] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar sites monitorados.' });
    }
  });

  app.get('/api/v1/sites/:id/logs', requireAuth, async (req, res) => {
    try {
      const result = await query(
        `SELECT id, site_id as "siteId", checked_at as "checkedAt", http_code as "httpCode",
                sha256, changed, message
         FROM site_crawl_logs WHERE site_id = $1 ORDER BY checked_at DESC LIMIT 30`,
        [req.params.id]
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[Sites] Erro logs:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao carregar logs.' });
    }
  });

  app.post(
    '/api/v1/sites',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      const { name, url, sourceGroup, scheduleCron } = (req.body || {}) as Record<string, string | undefined>;
      const cleanName = String(name || '').trim().slice(0, 120);
      const cleanUrl = String(url || '').trim();
      if (!cleanName || !cleanUrl) {
        res.status(400).json({ error: 'Informe nome e URL HTTPS do site monitorado.' });
        return;
      }
      try {
        await assertSafeExternalUrl(cleanUrl);
      } catch (ssrfErr) {
        res.status(400).json({ error: ssrfErr instanceof Error ? ssrfErr.message : 'URL bloqueada.' });
        return;
      }

      try {
        const id = makeId('site');
        const grp = String(sourceGroup || 'ANP');
        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO monitored_sites (id, name, url, source_group, schedule_cron, last_status, last_message, enabled)
             VALUES ($1,$2,$3,$4,$5,'pendente','Aguardando primeira verificação.',TRUE)`,
            [id, cleanName, cleanUrl, grp, String(scheduleCron || '0 6 * * *')]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'SITE_MONITORADO_CRIADO',
              entityType: 'monitored_site',
              entityId: id,
              summary: `Monitoramento HTTPS cadastrado para "${cleanName}" (${cleanUrl}).`,
            },
            client
          );
        });
        res.status(201).json({ id, name: cleanName, url: cleanUrl, sourceGroup: grp, lastStatus: 'pendente' });
      } catch (err) {
        console.error('[Sites] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao cadastrar site.' });
      }
    }
  );

  app.post(
    '/api/v1/sites/:id/check',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'CDOC']),
    async (req, res) => {
      const siteRes = await query<{ id: string; name: string; url: string; source_group: string; last_hash: string | null }>(
        `SELECT id, name, url, source_group, last_hash FROM monitored_sites WHERE id = $1 LIMIT 1`,
        [req.params.id]
      );
      const site = siteRes.rows[0];
      if (!site) {
        res.status(404).json({ error: 'Site não encontrado.' });
        return;
      }

      const now = new Date().toISOString();
      try {
        const resp = await safeExternalFetch(site.url, { timeoutMs: 8000, maxRedirects: 3, maxBytes: 5 * 1024 * 1024 });
        const html = resp.body.toString('utf-8');
        const $ = cheerio.load(html);
        $('script, style, noscript').remove();
        const cleanText = $('body').text().replace(/\s+/g, ' ').trim();
        const bodyHash = sha256(cleanText);
        const changed = Boolean(site.last_hash) && site.last_hash !== bodyHash;
        const message = changed
          ? `Conteúdo alterado (HTTP ${resp.status}). Nova revisão pronta para triagem.`
          : `Página verificada (HTTP ${resp.status}) — hash inalterado.`;

        await withTransaction(async (client) => {
          await client.query(
            `UPDATE monitored_sites
             SET last_checked_at = $1, last_status = $2, last_hash = $3, last_http_code = $4, last_message = $5
             WHERE id = $6`,
            [now, changed ? 'alterado' : 'ok', bodyHash, resp.status, message, site.id]
          );
          await client.query(
            `INSERT INTO site_crawl_logs (id, site_id, checked_at, http_code, sha256, changed, message)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [makeId('clog'), site.id, now, resp.status, bodyHash, changed, message]
          );
          if (changed) {
            await client.query(
              `INSERT INTO alerts (id, kind, severity, title, detail, ref_code, read, created_at)
               VALUES ($1,'site_alterado','alta',$2,$3,$4,FALSE,$5)`,
              [makeId('alt'), `Atualização em "${site.name}"`, message, site.source_group, now]
            );
          }
        });

        res.json({ id: site.id, status: changed ? 'alterado' : 'ok', changed, sha256: bodyHash, httpCode: resp.status, message });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha de conexão';
        await query(
          `UPDATE monitored_sites SET last_checked_at = $1, last_status = 'erro', last_message = $2 WHERE id = $3`,
          [now, msg, site.id]
        ).catch(() => {});
        await query(
          `INSERT INTO site_crawl_logs (id, site_id, checked_at, http_code, sha256, changed, message)
           VALUES ($1,$2,$3,NULL,NULL,FALSE,$4)`,
          [makeId('clog'), site.id, now, msg]
        ).catch(() => {});
        res.status(502).json({ error: msg });
      }
    }
  );

  app.delete(
    '/api/v1/sites/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'CDOC']),
    async (req, res) => {
      try {
        await query(`DELETE FROM monitored_sites WHERE id = $1`, [req.params.id]);
        res.json({ removed: req.params.id });
      } catch (err) {
        console.error('[Sites] Erro ao remover:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao remover site.' });
      }
    }
  );

  // === API CONNECTORS (AES-256-GCM + ANTI-SSRF ESTRITO) ===
  app.get('/api/v1/connectors', requireAuth, async (_req, res) => {
    try {
      const result = await query(`
        SELECT id, name, connector_type as "connectorType", base_url as "baseUrl",
               auth_type as "authType", auth_header_name as "authHeaderName",
               (credential_secret_enc IS NOT NULL AND length(credential_secret_enc) > 0) as "hasCredential",
               (client_secret_enc IS NOT NULL AND length(client_secret_enc) > 0) as "hasClientSecret",
               tenant_id as "tenantId", client_id as "clientId",
               site_id as "siteId", drive_folder_path as "driveFolderPath",
               json_path_items as "jsonPathItems", source_group as "sourceGroup", schedule_cron as "scheduleCron",
               health_status as "healthStatus", last_sync_at as "lastSyncAt", last_item_count as "lastItemCount",
               last_message as "lastMessage", enabled
        FROM api_connectors ORDER BY name ASC
      `);
      res.json(result.rows);
    } catch (err) {
      console.error('[Connectors] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar conectores.' });
    }
  });

  app.post(
    '/api/v1/connectors',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      const {
        name,
        connectorType,
        baseUrl,
        authType,
        authHeaderName,
        credentialSecret,
        tenantId,
        clientId,
        clientSecret,
        siteId,
        driveFolderPath,
        jsonPathItems,
        sourceGroup,
        scheduleCron,
      } = (req.body || {}) as Record<string, string | undefined>;
      const cleanName = String(name || '').trim().slice(0, 120);
      const isSharePoint = connectorType === 'MICROSOFT_SHAREPOINT_GRAPH';
      const cleanUrl = isSharePoint
        ? String(baseUrl || 'https://graph.microsoft.com/v1.0').trim()
        : String(baseUrl || '').trim();
      if (!cleanName || !cleanUrl) {
        res.status(400).json({ error: 'Informe nome e URL HTTPS do conector.' });
        return;
      }
      if (isSharePoint && (!tenantId?.trim() || !clientId?.trim() || !siteId?.trim())) {
        res.status(400).json({
          error: 'Para Microsoft SharePoint Graph informe tenant_id, client_id e site_id.',
        });
        return;
      }
      try {
        await assertSafeExternalUrl(cleanUrl);
        if (isSharePoint && !new URL(cleanUrl).hostname.toLowerCase().endsWith('graph.microsoft.com')) {
          res.status(400).json({ error: 'Conector SharePoint deve apontar para https://graph.microsoft.com.' });
          return;
        }
      } catch (ssrfErr) {
        res.status(400).json({ error: ssrfErr instanceof Error ? ssrfErr.message : 'URL bloqueada.' });
        return;
      }

      try {
        const encryptedSecret =
          credentialSecret && credentialSecret.trim().length > 0 ? encryptSecret(credentialSecret.trim()) : null;
        const encryptedClientSecret =
          clientSecret && clientSecret.trim().length > 0 ? encryptSecret(clientSecret.trim()) : null;
        const id = makeId('conn');
        const safeAuth = isSharePoint
          ? 'bearer'
          : ['none', 'bearer', 'api_key', 'basic'].includes(String(authType))
          ? String(authType)
          : 'none';
        const safeType = isSharePoint ? 'MICROSOFT_SHAREPOINT_GRAPH' : 'GENERIC_REST';

        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO api_connectors (
              id, name, connector_type, base_url, auth_type, auth_header_name, credential_secret_enc,
              tenant_id, client_id, client_secret_enc, site_id, drive_folder_path,
              json_path_items, source_group, schedule_cron, health_status, last_message, enabled
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'desconhecido','Aguardando teste de conexão.',TRUE)`,
            [
              id,
              cleanName,
              safeType,
              cleanUrl,
              safeAuth,
              String(authHeaderName || 'Authorization').slice(0, 80),
              encryptedSecret,
              String(tenantId || '').trim().slice(0, 80),
              String(clientId || '').trim().slice(0, 80),
              encryptedClientSecret,
              String(siteId || '').trim().slice(0, 180),
              String(driveFolderPath || '/').trim().slice(0, 260),
              String(jsonPathItems || (isSharePoint ? 'value' : 'items')).slice(0, 120),
              String(sourceGroup || 'N_INTERNA'),
              String(scheduleCron || '0 */6 * * *'),
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'CONECTOR_CRIADO',
              entityType: 'api_connector',
              entityId: id,
              summary: `Conector ${safeType} "${cleanName}" cadastrado (${cleanUrl}) com credenciais AES-256-GCM.`,
            },
            client
          );
        });
        res.status(201).json({ id, name: cleanName, connectorType: safeType, baseUrl: cleanUrl, healthStatus: 'desconhecido' });
      } catch (err) {
        console.error('[Connectors] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao cadastrar conector.' });
      }
    }
  );

  app.post(
    '/api/v1/connectors/:id/test',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'CDOC']),
    async (req, res) => {
      const connRes = await query<{
        id: string;
        connector_type: string;
        base_url: string;
        auth_type: string;
        auth_header_name: string;
        credential_secret_enc: string | null;
        tenant_id: string;
        client_id: string;
        client_secret_enc: string | null;
        site_id: string;
        drive_folder_path: string;
        json_path_items: string;
      }>(`SELECT * FROM api_connectors WHERE id = $1 LIMIT 1`, [req.params.id]);
      const conn = connRes.rows[0];
      if (!conn) {
        res.status(404).json({ error: 'Conector não encontrado.' });
        return;
      }

      try {
        const headers: Record<string, string> = {};
        let targetUrl = conn.base_url;

        if (conn.connector_type === 'MICROSOFT_SHAREPOINT_GRAPH') {
          if (!conn.tenant_id || !conn.client_id || !conn.client_secret_enc || !conn.site_id) {
            throw new Error('Credenciais Entra ID ou site_id incompletos para SharePoint Graph.');
          }
          const secret = decryptSecret(conn.client_secret_enc);
          const tokResp = await fetch(
            `https://login.microsoftonline.com/${encodeURIComponent(conn.tenant_id)}/oauth2/v2.0/token`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({
                client_id: conn.client_id,
                client_secret: secret,
                scope: 'https://graph.microsoft.com/.default',
                grant_type: 'client_credentials',
              }).toString(),
            }
          );
          if (!tokResp.ok) throw new Error(`OAuth2 Entra ID falhou (HTTP ${tokResp.status}).`);
          const tokJson = (await tokResp.json()) as { access_token?: string };
          if (!tokJson.access_token) throw new Error('Token Microsoft Graph ausente.');
          headers.Authorization = `Bearer ${tokJson.access_token}`;
          const cleanPath = (conn.drive_folder_path || '/').replace(/^\/+|\/+$/g, '');
          targetUrl = cleanPath
            ? `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(conn.site_id)}/drive/root:/${cleanPath}:/children`
            : `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(conn.site_id)}/drive/root/children`;
        } else if (conn.credential_secret_enc && conn.auth_type !== 'none') {
          const plainSecret = decryptSecret(conn.credential_secret_enc);
          if (conn.auth_type === 'bearer') {
            headers.Authorization = `Bearer ${plainSecret}`;
          } else if (conn.auth_type === 'api_key') {
            headers[conn.auth_header_name || 'X-API-Key'] = plainSecret;
          } else if (conn.auth_type === 'basic') {
            headers.Authorization = `Basic ${Buffer.from(plainSecret).toString('base64')}`;
          }
        }

        const resp = await safeExternalFetch(targetUrl, {
          headers,
          timeoutMs: 10000,
          maxRedirects: 3,
          maxBytes: 5 * 1024 * 1024,
        });
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`HTTP ${resp.status} retornado pelo servidor remoto.`);
        }
        const data = JSON.parse(resp.body.toString('utf-8'));
        const items = resolveJsonPath(data, conn.connector_type === 'MICROSOFT_SHAREPOINT_GRAPH' ? 'value' : conn.json_path_items || 'items');
        const count = Array.isArray(items) ? items.length : 0;

        await query(`UPDATE api_connectors SET health_status = 'saudavel', last_message = $1 WHERE id = $2`, [
          `Teste OK — HTTP ${resp.status} (${count} itens mapeados).`,
          conn.id,
        ]);
        res.json({ ok: true, status: resp.status, itemCount: count });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha no teste';
        await query(`UPDATE api_connectors SET health_status = 'offline', last_message = $1 WHERE id = $2`, [
          msg,
          conn.id,
        ]).catch(() => {});
        res.status(502).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/v1/connectors/:id/sync',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'CDOC']),
    async (req: AuthedRequest, res) => {
      const connRes = await query<{
        id: string;
        name: string;
        connector_type: string;
        base_url: string;
        auth_type: string;
        auth_header_name: string;
        credential_secret_enc: string | null;
        tenant_id: string;
        client_id: string;
        client_secret_enc: string | null;
        site_id: string;
        drive_folder_path: string;
        json_path_items: string;
        source_group: string;
        cached_payload_json: unknown;
      }>(`SELECT * FROM api_connectors WHERE id = $1 LIMIT 1`, [req.params.id]);
      const conn = connRes.rows[0];
      if (!conn) {
        res.status(404).json({ error: 'Conector não encontrado.' });
        return;
      }

      const now = new Date().toISOString();
      try {
        const headers: Record<string, string> = {};
        let targetUrl = conn.base_url;

        if (conn.connector_type === 'MICROSOFT_SHAREPOINT_GRAPH') {
          if (!conn.tenant_id || !conn.client_id || !conn.client_secret_enc || !conn.site_id) {
            throw new Error('Credenciais Entra ID ou site_id incompletos.');
          }
          const secret = decryptSecret(conn.client_secret_enc);
          const tokResp = await fetch(
            `https://login.microsoftonline.com/${encodeURIComponent(conn.tenant_id)}/oauth2/v2.0/token`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({
                client_id: conn.client_id,
                client_secret: secret,
                scope: 'https://graph.microsoft.com/.default',
                grant_type: 'client_credentials',
              }).toString(),
            }
          );
          if (!tokResp.ok) throw new Error(`OAuth2 Entra ID falhou (HTTP ${tokResp.status}).`);
          const tokJson = (await tokResp.json()) as { access_token?: string };
          if (!tokJson.access_token) throw new Error('Token Microsoft Graph ausente.');
          headers.Authorization = `Bearer ${tokJson.access_token}`;
          const cleanPath = (conn.drive_folder_path || '/').replace(/^\/+|\/+$/g, '');
          targetUrl = cleanPath
            ? `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(conn.site_id)}/drive/root:/${cleanPath}:/children`
            : `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(conn.site_id)}/drive/root/children`;
        } else if (conn.credential_secret_enc && conn.auth_type !== 'none') {
          const plainSecret = decryptSecret(conn.credential_secret_enc);
          if (conn.auth_type === 'bearer') {
            headers.Authorization = `Bearer ${plainSecret}`;
          } else if (conn.auth_type === 'api_key') {
            headers[conn.auth_header_name || 'X-API-Key'] = plainSecret;
          } else if (conn.auth_type === 'basic') {
            headers.Authorization = `Basic ${Buffer.from(plainSecret).toString('base64')}`;
          }
        }

        const resp = await safeExternalFetch(targetUrl, {
          headers,
          timeoutMs: 12000,
          maxRedirects: 3,
          maxBytes: 5 * 1024 * 1024,
        });
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const json = JSON.parse(resp.body.toString('utf-8'));
        const resolved = resolveJsonPath(
          json,
          conn.connector_type === 'MICROSOFT_SHAREPOINT_GRAPH' ? 'value' : conn.json_path_items || 'items'
        );
        const rawItems = Array.isArray(resolved) ? (resolved as Array<Record<string, unknown>>) : [];

        let importedCount = 0;
        if (conn.connector_type === 'MICROSOFT_SHAREPOINT_GRAPH') {
          for (const item of rawItems.slice(0, 30)) {
            if (!item.file || !item.id || !item.name) continue;
            const fileName = sanitizeFileName(String(item.name));
            const ext = path.extname(fileName).toLowerCase();
            if (!['.pdf', '.docx', '.xlsx', '.txt', '.md', '.csv'].includes(ext)) continue;
            const eTag = String(item.eTag || '');
            const docCode = path.basename(fileName, ext).toUpperCase().slice(0, 60);

            const exists = await query<{ id: string }>(
              `SELECT id FROM documents WHERE code = $1 AND external_etag = $2 LIMIT 1`,
              [docCode, eTag]
            );
            if (exists.rows.length > 0 && eTag) continue;

            const dlUrl = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(conn.site_id)}/drive/items/${encodeURIComponent(String(item.id))}/content`;
            const fileResp = await safeExternalFetch(dlUrl, { headers, timeoutMs: 20000, maxBytes: 15 * 1024 * 1024 });
            if (fileResp.status >= 200 && fileResp.status < 300) {
              const magic = validateUploadMagicBytes(fileResp.body, fileName);
              if (!magic.ok) continue;
              const extracted = await extractDocumentToClauses(fileResp.body, fileName, docCode).catch(() => null);
              const contentText = extracted?.rawText || fileResp.body.toString('utf-8');
              const up = await upsertExternalDocument({
                code: docCode,
                title: String(item.name).slice(0, 180),
                version: String(item.lastModifiedDateTime || now).slice(0, 10),
                sourceGroup: conn.source_group || 'N_INTERNA',
                sourceType: 'api',
                validity: 'Vigente',
                publishedAt: String(item.lastModifiedDateTime || now).slice(0, 10),
                description: `Sincronizado do SharePoint (${conn.drive_folder_path || '/'})`,
                content: contentText,
                uploadedBy: req.user?.id || null,
              });
              if (eTag) {
                await query(`UPDATE documents SET external_etag = $1 WHERE id = $2`, [eTag, up.docId]).catch(() => {});
              }
              if (up.isNewOrChanged) importedCount += 1;
            }
          }
        } else {
          for (const item of rawItems.slice(0, 50)) {
            const code = String(item.code || item.id || '').trim().toUpperCase().slice(0, 60);
            const title = String(item.title || code).trim().slice(0, 180);
            const content = String(item.content || item.body || item.description || '').trim();
            if (!code || !content) continue;
            const result = await upsertExternalDocument({
              code,
              title,
              version: String(item.version || 'Rev. 1').slice(0, 30),
              sourceGroup: String(item.sourceGroup || conn.source_group || 'API_ISO'),
              sourceType: 'api',
              validity: String(item.validity || 'Vigente'),
              publishedAt: String(item.publishedAt || now.slice(0, 10)),
              description: String(item.description || `Sincronizado de ${conn.name}`),
              content,
              uploadedBy: req.user?.id || null,
            });
            if (result.isNewOrChanged) importedCount += 1;
          }
        }

        await withTransaction(async (client) => {
          await client.query(
            `UPDATE api_connectors
             SET health_status = 'saudavel', last_sync_at = $1, last_item_count = $2,
                 cached_payload_json = $3::jsonb, last_message = $4
             WHERE id = $5`,
            [
              now,
              rawItems.length,
              JSON.stringify(rawItems),
              `Sincronizado: ${rawItems.length} item(ns) lidos (${importedCount} novo(s)/atualizado(s)).`,
              conn.id,
            ]
          );
          await client.query(
            `INSERT INTO alerts (id, kind, severity, title, detail, ref_code, read, created_at)
             VALUES ($1,'api_sync','baixa',$2,$3,$4,FALSE,$5)`,
            [
              makeId('alt'),
              `Sincronização concluída: ${conn.name}`,
              `${rawItems.length} norma(s) verificada(s), ${importedCount} nova(s) ou atualizada(s).`,
              conn.source_group,
              now,
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'API_SINCRONIZADA',
              entityType: 'api_connector',
              entityId: conn.id,
              summary: `Conector "${conn.name}" sincronizado: ${rawItems.length} lido(s), ${importedCount} indexado(s).`,
            },
            client
          );
        });

        res.json({ ok: true, totalRead: rawItems.length, importedCount, usedCache: false });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao sincronizar';
        const hasCache = Boolean(conn.cached_payload_json);
        await query(`UPDATE api_connectors SET health_status = $1, last_message = $2 WHERE id = $3`, [
          hasCache ? 'degradado' : 'offline',
          hasCache ? `Offline — cache preservado (${msg}).` : msg,
          conn.id,
        ]).catch(() => {});
        res.status(502).json({ error: msg, usedCache: hasCache });
      }
    }
  );

  app.delete(
    '/api/v1/connectors/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR']),
    async (req, res) => {
      try {
        await query(`DELETE FROM api_connectors WHERE id = $1`, [req.params.id]);
        res.json({ removed: req.params.id });
      } catch (err) {
        console.error('[Connectors] Erro ao remover:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao remover conector.' });
      }
    }
  );

  // === ALERTS ===
  app.get('/api/v1/alerts', requireAuth, async (_req, res) => {
    try {
      const result = await query(
        `SELECT id, kind, severity, title, detail, ref_code as "refCode", read, created_at as "createdAt"
         FROM alerts ORDER BY created_at DESC LIMIT 40`
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[Alerts] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar alertas.' });
    }
  });

  app.post('/api/v1/alerts/:id/read', requireAuth, async (req, res) => {
    try {
      await query(`UPDATE alerts SET read = TRUE WHERE id = $1`, [req.params.id]);
      res.json({ ok: true });
    } catch (err) {
      console.error('[Alerts] Erro read:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao marcar alerta.' });
    }
  });

  app.post('/api/v1/alerts/read-all', requireAuth, async (_req, res) => {
    try {
      await query(`UPDATE alerts SET read = TRUE`);
      res.json({ ok: true });
    } catch (err) {
      console.error('[Alerts] Erro read-all:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao marcar alertas.' });
    }
  });
}
