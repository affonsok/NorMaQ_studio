-- Migration 001: NorMaQ Poços — PostgreSQL 16 + pgvector Production Schema

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'SUPER_ADMIN',
    'Administrador',
    'Engenheiro de Poço',
    'Auditor de Compliance',
    'Aprovador Técnico',
    'Fornecedor'
  )),
  department TEXT NOT NULL DEFAULT 'Engenharia',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS precedence_rules (
  rank INTEGER PRIMARY KEY,
  source_group TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL
);

INSERT INTO precedence_rules (rank, source_group, label, description) VALUES
  (1, 'ANP', '1. Regulamentos ANP (SGIP)', 'Resoluções mandatórias da Agência Nacional do Petróleo.'),
  (2, 'N_INTERNA', '2. Normas Internas (N-)', 'Padrões técnicos corporativos da operadora.'),
  (3, 'JIP33', '3. IOGP JIP33', 'Especificações suplementares globais de aquisição.'),
  (4, 'API_ISO', '4. API / ISO / ASME / NACE', 'Normas internacionais de projeto, ensaio e materiais.'),
  (5, 'FORNECEDOR', '5. Proposta do Fornecedor', 'Documentos técnicos submetidos na licitação/fornecimento.')
ON CONFLICT (source_group) DO NOTHING;

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  source_group TEXT NOT NULL,
  precedence_rank INTEGER NOT NULL DEFAULT 4,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  version TEXT NOT NULL,
  source_group TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('pasta', 'site', 'api')),
  file_name TEXT NOT NULL,
  s3_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  validity TEXT NOT NULL CHECK (validity IN ('Vigente', 'Em Revisão', 'Obsoleta')),
  index_status TEXT NOT NULL DEFAULT 'indexado' CHECK (index_status IN ('indexado', 'processando', 'erro')),
  sha256 TEXT NOT NULL,
  is_reference BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  description TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_folder ON documents(folder_id);
CREATE INDEX IF NOT EXISTS idx_documents_code ON documents(code, version);

CREATE TABLE IF NOT EXISTS clauses (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  doc_code TEXT NOT NULL,
  doc_version TEXT NOT NULL,
  section TEXT NOT NULL,
  clause_number TEXT NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 1,
  anchor_id TEXT NOT NULL,
  obligation TEXT NOT NULL CHECK (obligation IN ('mandatoria', 'recomendacao', 'informativa')),
  cited_codes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  units_found_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  numeric_specs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  embedding vector(128),
  tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('portuguese', coalesce(doc_code, '') || ' ' || coalesce(title, '') || ' ' || coalesce(text, ''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clauses_document ON clauses(document_id);
CREATE INDEX IF NOT EXISTS idx_clauses_tsv ON clauses USING GIN(tsv);
CREATE INDEX IF NOT EXISTS idx_clauses_embedding ON clauses USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS monitored_sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  source_group TEXT NOT NULL,
  schedule_cron TEXT NOT NULL DEFAULT '0 6 * * *',
  last_checked_at TIMESTAMPTZ,
  last_status TEXT NOT NULL DEFAULT 'pendente',
  last_hash TEXT,
  last_http_code INTEGER,
  last_message TEXT NOT NULL DEFAULT 'Aguardando primeira verificação.',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS site_crawl_logs (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES monitored_sites(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  http_code INTEGER,
  sha256 TEXT,
  changed BOOLEAN NOT NULL DEFAULT FALSE,
  message TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_crawl_logs_site ON site_crawl_logs(site_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS api_connectors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  auth_type TEXT NOT NULL CHECK (auth_type IN ('none', 'bearer', 'api_key', 'basic')),
  auth_header_name TEXT NOT NULL DEFAULT 'Authorization',
  credential_secret_enc TEXT,
  json_path_items TEXT NOT NULL DEFAULT 'items',
  source_group TEXT NOT NULL,
  schedule_cron TEXT NOT NULL DEFAULT '0 */6 * * *',
  health_status TEXT NOT NULL DEFAULT 'desconhecido',
  last_sync_at TIMESTAMPTZ,
  last_item_count INTEGER NOT NULL DEFAULT 0,
  cached_payload_json JSONB,
  last_message TEXT NOT NULL DEFAULT 'Aguardando teste de conexão.',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  ref_code TEXT NOT NULL DEFAULT '',
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  field TEXT NOT NULL DEFAULT '',
  well_name TEXT NOT NULL DEFAULT '',
  operator TEXT NOT NULL DEFAULT '',
  water_depth_m INTEGER NOT NULL DEFAULT 0,
  pressure_psi INTEGER NOT NULL DEFAULT 0,
  service_class TEXT NOT NULL DEFAULT '',
  current_stage INTEGER NOT NULL DEFAULT 1 CHECK (current_stage BETWEEN 1 AND 7),
  active_baseline_id TEXT,
  linked_groups_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_level TEXT NOT NULL DEFAULT 'editor' CHECK (access_level IN ('owner', 'editor', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS bom_equipment (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES bom_equipment(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  discipline TEXT NOT NULL DEFAULT 'Submarino',
  criticality TEXT NOT NULL DEFAULT 'Médio',
  supplier TEXT NOT NULL DEFAULT '',
  material_class TEXT NOT NULL DEFAULT '',
  pressure_rating_psi INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Em Projeto',
  UNIQUE (project_id, code)
);

CREATE TABLE IF NOT EXISTS requirements (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  equipment_id TEXT REFERENCES bom_equipment(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Geral',
  obligation TEXT NOT NULL DEFAULT 'mandatoria',
  status TEXT NOT NULL DEFAULT 'CONFORME',
  quality_score NUMERIC(3,1) NOT NULL DEFAULT 4.0,
  source_clause_id TEXT REFERENCES clauses(id) ON DELETE SET NULL,
  source_doc_code TEXT,
  source_doc_version TEXT,
  source_clause_number TEXT,
  supplier_claim TEXT NOT NULL DEFAULT '',
  verification_method TEXT NOT NULL DEFAULT 'FAT',
  suspect_link BOOLEAN NOT NULL DEFAULT FALSE,
  suspect_reason TEXT,
  owner TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, code)
);
CREATE INDEX IF NOT EXISTS idx_requirements_project ON requirements(project_id);

CREATE TABLE IF NOT EXISTS requirement_evidence (
  id TEXT PRIMARY KEY,
  requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  file_name TEXT NOT NULL DEFAULT '',
  s3_key TEXT,
  submitted_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Em Revisão',
  notes TEXT NOT NULL DEFAULT '',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS baselines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  requirement_count INTEGER NOT NULL DEFAULT 0,
  snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS audit_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  document_name TEXT NOT NULL,
  baseline_id TEXT REFERENCES baselines(id) ON DELETE SET NULL,
  executed_by TEXT NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  overall_quality_score NUMERIC(3,1) NOT NULL DEFAULT 0,
  compliance_rate INTEGER NOT NULL DEFAULT 0,
  total_clauses INTEGER NOT NULL DEFAULT 0,
  conforming_count INTEGER NOT NULL DEFAULT 0,
  non_conforming_count INTEGER NOT NULL DEFAULT 0,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  ambiguous_count INTEGER NOT NULL DEFAULT 0,
  ai_enriched BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS audit_findings (
  id TEXT PRIMARY KEY,
  audit_run_id TEXT NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
  clause_index INTEGER NOT NULL,
  status TEXT NOT NULL,
  score_qualidade NUMERIC(3,1) NOT NULL,
  nivel_confianca NUMERIC(4,3) NOT NULL,
  trecho_documento_usuario TEXT NOT NULL,
  pagina INTEGER NOT NULL DEFAULT 1,
  ancora_id TEXT NOT NULL,
  norma_referencia_codigo TEXT,
  norma_referencia_versao TEXT,
  norma_referencia_clausula TEXT,
  norma_referencia_texto TEXT,
  norma_referencia_origem TEXT,
  norma_precedencia_rank INTEGER,
  justificativa_tecnica TEXT NOT NULL,
  sugestao_correcao TEXT NOT NULL,
  issues_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  decision TEXT NOT NULL DEFAULT 'pendente',
  decision_note TEXT,
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  linked_moc_id TEXT,
  ai_enriched BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS stage_gate_checks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage_number INTEGER NOT NULL CHECK (stage_number BETWEEN 1 AND 7),
  label TEXT NOT NULL,
  owner_role TEXT NOT NULL,
  required BOOLEAN NOT NULL DEFAULT TRUE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  evidence_note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mocs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
  requirement_code TEXT,
  norm_ref TEXT NOT NULL,
  justification TEXT NOT NULL,
  mitigation_plan TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('Baixo', 'Médio', 'Alto', 'Crítico')),
  impact_cost TEXT NOT NULL DEFAULT 'A estimar',
  impact_schedule TEXT NOT NULL DEFAULT 'A estimar',
  status TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  signature_hash TEXT,
  conditions TEXT
);

-- === IMMUTABLE APPEND-ONLY AUDIT LOGS WITH HASH CHAIN ===
CREATE TABLE IF NOT EXISTS audit_logs (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  project_id TEXT,
  summary TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_project ON audit_logs(project_id);

CREATE OR REPLACE FUNCTION prevent_audit_logs_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs é imutável (append-only): operação % bloqueada.', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_logs_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_delete ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_delete
  BEFORE DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_logs_mutation();
