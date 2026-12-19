-- Migration 002: NorMaQ — Operação Industrial ETO, Pastas de Projeto, Memória Recorrente e Ecossistema Microsoft Copilot
-- Idempotente e compatível com PostgreSQL 16 + pgvector.

-- 1. Atualização de RBAC ETO em users (migrando perfis legados com segurança)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;

UPDATE users SET role = CASE role
  WHEN 'Administrador' THEN 'SUPER_ADMIN'
  WHEN 'Aprovador Técnico' THEN 'DIRETORIA_APROVADOR'
  WHEN 'Engenheiro de Poço' THEN 'ENGENHARIA_PROJETO'
  WHEN 'Auditor de Compliance' THEN 'QUALIDADE_INSPECAO'
  WHEN 'Fornecedor' THEN 'SUPRIMENTOS'
  ELSE role
END
WHERE role IN ('Administrador', 'Aprovador Técnico', 'Engenheiro de Poço', 'Auditor de Compliance', 'Fornecedor');

ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (
  'SUPER_ADMIN',
  'DIRETORIA_APROVADOR',
  'COMERCIAL_VENDAS',
  'ORCAMENTACAO_PROPOSTAS',
  'ENGENHARIA_PROJETO',
  'QUALIDADE_INSPECAO',
  'SUPRIMENTOS',
  'CDOC'
));

-- 2. Metadados ETO e pasta raiz S3 em projects
ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_name TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS sales_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS commercial_value NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'BRL';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS contracted_deadline TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS contract_duration_years INTEGER NOT NULL DEFAULT 1 CHECK (contract_duration_years BETWEEN 1 AND 5);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS folder_prefix_s3 TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS status_prazo TEXT NOT NULL DEFAULT 'NO_PRAZO' CHECK (status_prazo IN ('NO_PRAZO', 'ATENCAO', 'ATRASADO', 'EM_REVISAO'));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS revisions_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS ai_provider_override_id TEXT;

UPDATE projects
SET folder_prefix_s3 = 'projects/' || code || '/'
WHERE folder_prefix_s3 = '';

UPDATE projects
SET client_name = operator
WHERE client_name = '' AND operator <> '';

-- 3. 7 Subpastas automáticas por Projeto ("Pasta = Projeto")
CREATE TABLE IF NOT EXISTS project_folder_nodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_code TEXT NOT NULL CHECK (folder_code IN (
    '01_Comercial_e_Vendas',
    '02_Especificacoes_e_Revisoes',
    '03_Engenharia_e_BOM',
    '04_Suprimentos_e_Subfornecedores',
    '05_Qualidade_PIT_e_Inspecao',
    '06_Desvios_RNC_e_Aditivos',
    '07_DataBook_e_Entrega'
  )),
  display_name TEXT NOT NULL,
  target_module TEXT NOT NULL,
  s3_prefix TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  doc_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, folder_code)
);
CREATE INDEX IF NOT EXISTS idx_project_folder_nodes_project ON project_folder_nodes(project_id, sort_order);

-- Vínculo opcional de documentos a um projeto e sua subpasta
ALTER TABLE documents ADD COLUMN IF NOT EXISTS project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS project_folder_code TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS external_etag TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS revision_label TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_documents_project_folder ON documents(project_id, project_folder_code);

-- 4. Gate 2 (Conferência Comercial x Técnica) e Gate 3 (Baseline Contratual Rev. 0 imutável)
CREATE TABLE IF NOT EXISTS commercial_baselines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  gate_number INTEGER NOT NULL CHECK (gate_number IN (2, 3)),
  version_label TEXT NOT NULL DEFAULT 'Rev. 0',
  offered_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'BRL',
  negotiated_deadline TEXT NOT NULL DEFAULT '',
  contracted_deadline_days INTEGER NOT NULL DEFAULT 0,
  promised_scope TEXT NOT NULL DEFAULT '',
  technical_scope_summary TEXT NOT NULL DEFAULT '',
  hidden_costs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  schedule_conflicts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposal_qualifications_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  snapshot_hash TEXT,
  signed_by TEXT,
  signed_role TEXT,
  signed_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_commercial_baselines_project ON commercial_baselines(project_id, gate_number, created_at DESC);

-- 5. Controle de Revisões Multi-Ano (1 a 5 anos) — impacto contra Revisão Anterior e Baseline Rev. 0
CREATE TABLE IF NOT EXISTS revision_impact_assessments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  year_number INTEGER NOT NULL DEFAULT 1 CHECK (year_number BETWEEN 1 AND 5),
  revision_label TEXT NOT NULL,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  previous_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  baseline_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  baseline_id TEXT REFERENCES commercial_baselines(id) ON DELETE SET NULL,
  impacto_tecnico TEXT NOT NULL DEFAULT '',
  impacto_prazo_dias INTEGER NOT NULL DEFAULT 0,
  impacto_financeiro_estimado NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'BRL',
  gera_aditivo_contratual BOOLEAN NOT NULL DEFAULT FALSE,
  diff_vs_previous_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  diff_vs_baseline_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  linked_addendum_moc_id TEXT,
  assessed_by TEXT NOT NULL,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rev_impact_project ON revision_impact_assessments(project_id, year_number, assessed_at DESC);

-- 6. Evolução de MOC para Desvios, RNC e Aditivos
ALTER TABLE mocs ADD COLUMN IF NOT EXISTS record_type TEXT NOT NULL DEFAULT 'CONCESSAO_TECNICA'
  CHECK (record_type IN ('CONCESSAO_TECNICA', 'RNC_INTERNA_FORNECEDOR', 'ADITIVO_PRAZO_VALOR'));
ALTER TABLE mocs ADD COLUMN IF NOT EXISTS linked_diff_id TEXT REFERENCES revision_impact_assessments(id) ON DELETE SET NULL;
ALTER TABLE mocs ADD COLUMN IF NOT EXISTS impact_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mocs ADD COLUMN IF NOT EXISTS impact_value NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE mocs ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'BRL';
ALTER TABLE mocs ADD COLUMN IF NOT EXISTS source_origin TEXT NOT NULL DEFAULT '';

-- 7. Base de Conhecimento de Questões Recorrentes (Memória Técnica Global com pgvector + tsvector)
CREATE TABLE IF NOT EXISTS recurring_knowledge_cards (
  id TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  categoria TEXT NOT NULL CHECK (categoria IN (
    'COMERCIAL_PRAZO',
    'ORCAMENTO_CUSTO',
    'NORMA_TECNICA',
    'SOLDAGEM_MATERIAIS',
    'PINTURA_END',
    'DATABOOK_QUALIDADE',
    'DESVIO_ACEITO'
  )),
  cliente_referencia TEXT NOT NULL DEFAULT '',
  normas_relacionadas TEXT[] NOT NULL DEFAULT '{}',
  pergunta_ou_clausula_gatilho TEXT NOT NULL,
  parecer_validado TEXT NOT NULL,
  impacto_tipico_prazo TEXT NOT NULL DEFAULT '',
  impacto_tipico_custo TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'RASCUNHO' CHECK (status IN ('RASCUNHO', 'HOMOLOGADO', 'OBSOLETO')),
  projeto_origem_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  origem_tipo TEXT NOT NULL DEFAULT 'MANUAL',
  origem_ref_id TEXT,
  criado_por TEXT NOT NULL,
  aprovado_por TEXT,
  aprovado_at TIMESTAMPTZ,
  vezes_reutilizado INTEGER NOT NULL DEFAULT 0,
  embedding vector(128),
  tsv tsvector GENERATED ALWAYS AS (
    to_tsvector(
      'portuguese',
      coalesce(titulo, '') || ' ' ||
      coalesce(cliente_referencia, '') || ' ' ||
      coalesce(pergunta_ou_clausula_gatilho, '') || ' ' ||
      coalesce(parecer_validado, '')
    )
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rkc_status ON recurring_knowledge_cards(status, categoria);
CREATE INDEX IF NOT EXISTS idx_rkc_tsv ON recurring_knowledge_cards USING GIN(tsv);
CREATE INDEX IF NOT EXISTS idx_rkc_embedding ON recurring_knowledge_cards USING hnsw (embedding vector_cosine_ops);

-- 8. Provedores de IA & Microsoft Copilot (segredos criptografados em AES-256-GCM)
CREATE TABLE IF NOT EXISTS ai_provider_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN (
    'DETERMINISTIC_ONLY',
    'AZURE_OPENAI',
    'COPILOT_STUDIO',
    'GEMINI',
    'OPENAI_COMPATIBLE'
  )),
  endpoint TEXT NOT NULL DEFAULT '',
  deployment_name TEXT NOT NULL DEFAULT '',
  embedding_deployment_name TEXT NOT NULL DEFAULT '',
  api_version TEXT NOT NULL DEFAULT '2024-10-21',
  auth_mode TEXT NOT NULL DEFAULT 'api_key' CHECK (auth_mode IN ('none', 'api_key', 'entra_client_credentials', 'direct_line_secret')),
  tenant_id TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  api_key_enc TEXT,
  client_secret_enc TEXT,
  model_name TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_test_status TEXT NOT NULL DEFAULT 'nao_testado',
  last_test_message TEXT NOT NULL DEFAULT '',
  last_test_at TIMESTAMPTZ,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_provider_default ON ai_provider_configs(is_default, enabled);

-- 9. Extensão de api_connectors para Microsoft SharePoint / Graph API
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS connector_type TEXT NOT NULL DEFAULT 'GENERIC_REST'
  CHECK (connector_type IN ('GENERIC_REST', 'MICROSOFT_SHAREPOINT_GRAPH'));
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT '';
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS client_secret_enc TEXT;
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS site_id TEXT NOT NULL DEFAULT '';
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS drive_folder_path TEXT NOT NULL DEFAULT '';
ALTER TABLE api_connectors ADD COLUMN IF NOT EXISTS last_delta_token TEXT;

-- 10. Usuários Entra ID (suporte SSO OIDC opcional)
ALTER TABLE users ADD COLUMN IF NOT EXISTS external_subject TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS identity_provider TEXT NOT NULL DEFAULT 'local';
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_external_subject ON users(external_subject) WHERE external_subject IS NOT NULL;
