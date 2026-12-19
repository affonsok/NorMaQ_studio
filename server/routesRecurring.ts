import type { Express } from 'express';
import type { RecurringCardStatus, RecurringCategory, RecurringMatchAlert } from '../src/types/platform';
import { type AuthedRequest, requireAuth, requireRoles } from './auth';
import { query, recordAuditLog, withTransaction } from './db';
import { computeDeterministicEmbedding, makeId, toPgVectorLiteral } from './security';

const VALID_CATEGORIES: RecurringCategory[] = [
  'COMERCIAL_PRAZO',
  'ORCAMENTO_CUSTO',
  'NORMA_TECNICA',
  'SOLDAGEM_MATERIAIS',
  'PINTURA_END',
  'DATABOOK_QUALIDADE',
  'DESVIO_ACEITO',
];

const VALID_STATUSES: RecurringCardStatus[] = ['RASCUNHO', 'HOMOLOGADO', 'OBSOLETO'];

/**
 * Consulta híbrida (pgvector + tsvector GIN) sobre cartões HOMOLOGADOS da Memória Técnica Global.
 * Usada automaticamente pelo Estúdio de Auditoria para alertar sobre questões recorrentes.
 */
export async function findRecurringMatchesForText(
  text: string,
  limit = 3
): Promise<RecurringMatchAlert[]> {
  const cleaned = String(text || '').trim();
  if (cleaned.length < 10) return [];
  const qVec = toPgVectorLiteral(computeDeterministicEmbedding(cleaned));

  const res = await query<{
    id: string;
    titulo: string;
    categoria: RecurringCategory;
    parecer_validado: string;
    impacto_tipico_prazo: string;
    impacto_tipico_custo: string;
    vezes_reutilizado: number;
    score: number;
  }>(
    `SELECT id, titulo, categoria, parecer_validado, impacto_tipico_prazo, impacto_tipico_custo,
            vezes_reutilizado,
            (
              COALESCE(ts_rank_cd(tsv, plainto_tsquery('portuguese', $1)), 0) * 4.0 +
              CASE WHEN embedding IS NOT NULL THEN (1.0 - (embedding <=> $2::vector)) * 3.0 ELSE 0 END
            ) AS score
     FROM recurring_knowledge_cards
     WHERE status = 'HOMOLOGADO'
       AND (
         tsv @@ plainto_tsquery('portuguese', $1)
         OR (embedding IS NOT NULL AND (1.0 - (embedding <=> $2::vector)) > 0.34)
       )
     ORDER BY score DESC
     LIMIT $3`,
    [cleaned.slice(0, 600), qVec, limit]
  );

  return res.rows
    .filter((r) => Number(r.score || 0) >= 0.9)
    .map((r) => ({
      cardId: r.id,
      titulo: r.titulo,
      categoria: r.categoria,
      parecerValidado: r.parecer_validado,
      impactoTipicoPrazo: r.impacto_tipico_prazo,
      impactoTipicoCusto: r.impacto_tipico_custo,
      vezesReutilizado: Number(r.vezes_reutilizado || 0),
      score: Number(Number(r.score || 0).toFixed(2)),
    }));
}

export function registerRecurringRoutes(app: Express) {
  app.get('/api/v1/recurring', requireAuth, async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const categoria = String(req.query.categoria || '').trim();
      const status = String(req.query.status || '').trim();

      const params: unknown[] = [];
      let scoreExpr = '0::float';
      let where = 'WHERE 1=1';

      if (categoria && VALID_CATEGORIES.includes(categoria as RecurringCategory)) {
        params.push(categoria);
        where += ` AND categoria = $${params.length}`;
      }
      if (status && VALID_STATUSES.includes(status as RecurringCardStatus)) {
        params.push(status);
        where += ` AND status = $${params.length}`;
      }
      if (q) {
        const qVec = toPgVectorLiteral(computeDeterministicEmbedding(q));
        params.push(q);
        const qIdx = params.length;
        params.push(qVec);
        const vecIdx = params.length;
        params.push(`%${q}%`);
        const likeIdx = params.length;
        scoreExpr = `(
          COALESCE(ts_rank_cd(tsv, plainto_tsquery('portuguese', $${qIdx})), 0) * 4.0 +
          CASE WHEN embedding IS NOT NULL THEN (1.0 - (embedding <=> $${vecIdx}::vector)) * 3.0 ELSE 0 END +
          CASE WHEN lower(titulo) LIKE lower($${likeIdx}) OR lower(cliente_referencia) LIKE lower($${likeIdx}) THEN 1.5 ELSE 0 END
        )`;
        where += ` AND (
          tsv @@ plainto_tsquery('portuguese', $${qIdx})
          OR lower(titulo) LIKE lower($${likeIdx})
          OR lower(cliente_referencia) LIKE lower($${likeIdx})
          OR lower(parecer_validado) LIKE lower($${likeIdx})
          OR (embedding IS NOT NULL AND (1.0 - (embedding <=> $${vecIdx}::vector)) > 0.25)
        )`;
      }

      const result = await query(
        `SELECT id, titulo, categoria, cliente_referencia as "clienteReferencia",
                normas_relacionadas as "normasRelacionadas",
                pergunta_ou_clausula_gatilho as "perguntaOuClausulaGatilho",
                parecer_validado as "parecerValidado",
                impacto_tipico_prazo as "impactoTipicoPrazo",
                impacto_tipico_custo as "impactoTipicoCusto",
                status, projeto_origem_id as "projetoOrigemId",
                origem_tipo as "origemTipo", origem_ref_id as "origemRefId",
                criado_por as "criadoPor", aprovado_por as "aprovadoPor",
                aprovado_at as "aprovadoAt", vezes_reutilizado as "vezesReutilizado",
                ${scoreExpr} as "similarityScore",
                created_at as "createdAt", updated_at as "updatedAt"
         FROM recurring_knowledge_cards
         ${where}
         ORDER BY ${q ? '"similarityScore" DESC,' : ''} vezes_reutilizado DESC, updated_at DESC
         LIMIT 120`,
        params
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[Recurring] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao consultar questões recorrentes.' });
    }
  });

  app.post(
    '/api/v1/recurring',
    requireAuth,
    requireRoles([
      'SUPER_ADMIN',
      'DIRETORIA_APROVADOR',
      'COMERCIAL_VENDAS',
      'ORCAMENTACAO_PROPOSTAS',
      'ENGENHARIA_PROJETO',
      'QUALIDADE_INSPECAO',
      'SUPRIMENTOS',
      'CDOC',
    ]),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const titulo = String(body.titulo || '').trim().slice(0, 180);
        const categoria = String(body.categoria || 'NORMA_TECNICA') as RecurringCategory;
        const gatilho = String(body.perguntaOuClausulaGatilho || '').trim().slice(0, 4000);
        const parecer = String(body.parecerValidado || '').trim().slice(0, 6000);

        if (!titulo || !gatilho || !parecer) {
          res.status(400).json({ error: 'Informe título, pergunta/cláusula gatilho e parecer validado.' });
          return;
        }
        if (!VALID_CATEGORIES.includes(categoria)) {
          res.status(400).json({ error: 'Categoria inválida.' });
          return;
        }

        const normasArr = Array.isArray(body.normasRelacionadas)
          ? body.normasRelacionadas.map((n) => String(n).trim()).filter(Boolean)
          : String(body.normasRelacionadas || '')
              .split(/[,;]+/)
              .map((n) => n.trim())
              .filter(Boolean);

        const canAutoHomologate = ['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'QUALIDADE_INSPECAO'].includes(req.user!.role);
        const desiredStatus: RecurringCardStatus =
          body.status === 'HOMOLOGADO' && canAutoHomologate ? 'HOMOLOGADO' : 'RASCUNHO';

        const id = makeId('rkc');
        const embedText = `${titulo} ${normasArr.join(' ')} ${gatilho} ${parecer}`;
        const embedding = toPgVectorLiteral(computeDeterministicEmbedding(embedText));

        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO recurring_knowledge_cards (
              id, titulo, categoria, cliente_referencia, normas_relacionadas,
              pergunta_ou_clausula_gatilho, parecer_validado,
              impacto_tipico_prazo, impacto_tipico_custo, status,
              projeto_origem_id, origem_tipo, origem_ref_id,
              criado_por, aprovado_por, aprovado_at, embedding
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::vector)`,
            [
              id,
              titulo,
              categoria,
              String(body.clienteReferencia || '').trim().slice(0, 120),
              normasArr,
              gatilho,
              parecer,
              String(body.impactoTipicoPrazo || '').trim().slice(0, 120),
              String(body.impactoTipicoCusto || '').trim().slice(0, 120),
              desiredStatus,
              body.projetoOrigemId ? String(body.projetoOrigemId) : null,
              String(body.origemTipo || 'MANUAL').slice(0, 40),
              body.origemRefId ? String(body.origemRefId) : null,
              req.user!.name,
              desiredStatus === 'HOMOLOGADO' ? req.user!.name : null,
              desiredStatus === 'HOMOLOGADO' ? new Date().toISOString() : null,
              embedding,
            ]
          );

          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'QUESTAO_RECORRENTE_CRIADA',
              entityType: 'recurring_knowledge_card',
              entityId: id,
              projectId: body.projetoOrigemId ? String(body.projetoOrigemId) : null,
              summary: `Questão recorrente "${titulo}" (${categoria}) criada como ${desiredStatus}.`,
              after: { id, titulo, categoria, status: desiredStatus },
            },
            client
          );
        });

        res.status(201).json({ id, titulo, categoria, status: desiredStatus });
      } catch (err) {
        console.error('[Recurring] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao salvar questão recorrente.' });
      }
    }
  );

  app.patch(
    '/api/v1/recurring/:id/status',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      try {
        const nextStatus = String((req.body || {}).status || '') as RecurringCardStatus;
        if (!VALID_STATUSES.includes(nextStatus)) {
          res.status(400).json({ error: 'Status inválido (RASCUNHO, HOMOLOGADO ou OBSOLETO).' });
          return;
        }
        const now = new Date().toISOString();
        const upd = await withTransaction(async (client) => {
          const cur = await client.query<{ titulo: string; status: string }>(
            `SELECT titulo, status FROM recurring_knowledge_cards WHERE id = $1 LIMIT 1`,
            [req.params.id]
          );
          if (cur.rows.length === 0) return null;
          await client.query(
            `UPDATE recurring_knowledge_cards
             SET status = $1,
                 aprovado_por = CASE WHEN $1 = 'HOMOLOGADO' THEN $2 ELSE aprovado_por END,
                 aprovado_at = CASE WHEN $1 = 'HOMOLOGADO' THEN $3::timestamptz ELSE aprovado_at END,
                 updated_at = NOW()
             WHERE id = $4`,
            [nextStatus, req.user!.name, now, req.params.id]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'QUESTAO_RECORRENTE_STATUS',
              entityType: 'recurring_knowledge_card',
              entityId: req.params.id,
              summary: `Status de "${cur.rows[0].titulo}": ${cur.rows[0].status} → ${nextStatus}.`,
            },
            client
          );
          return cur.rows[0];
        });
        if (!upd) {
          res.status(404).json({ error: 'Questão recorrente não encontrada.' });
          return;
        }
        res.json({ id: req.params.id, status: nextStatus });
      } catch (err) {
        console.error('[Recurring] Erro status:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao atualizar status.' });
      }
    }
  );

  app.post('/api/v1/recurring/:id/reuse', requireAuth, async (req, res) => {
    try {
      const upd = await query<{ vezes_reutilizado: number }>(
        `UPDATE recurring_knowledge_cards
         SET vezes_reutilizado = vezes_reutilizado + 1, updated_at = NOW()
         WHERE id = $1
         RETURNING vezes_reutilizado`,
        [req.params.id]
      );
      if (upd.rows.length === 0) {
        res.status(404).json({ error: 'Questão não encontrada.' });
        return;
      }
      res.json({ id: req.params.id, vezesReutilizado: Number(upd.rows[0].vezes_reutilizado) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao contabilizar reutilização.' });
    }
  });
}
