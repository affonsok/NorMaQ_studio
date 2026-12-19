# PROJECT_STATE.md — Plataforma de Inteligência Normativa e Engenharia de Poços

> Memória persistente de execução autônoma. Última atualização: 2026-12-18 (concluído e verificado).

## Fase 0 — Descoberta e Fundação
- [x] Sondar ambiente (Node v22.24.0 + `node:sqlite`, npm 10.9.9, bun 1.4.5, Python 3.11 sem pip, sem Docker daemon, porta 3000 única gerenciada)
- [x] Dependências instaladas (`@tanstack/react-table`, `reactflow`, `cheerio`, `unpdf`)
- [x] Criar `DECISIONS.md` e `docker-compose.yml` (produção PostgreSQL+pgvector, Redis, MinIO)
- [x] Atualizar `.env.example` com variáveis de produção/LGPD (`DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `STORAGE_DIR`)

## Fase 1 — Banco de Dados, Auth RBAC, Audit Trail e Seed
- [x] Criar camada de banco de dados relacional (`server/db.ts`) com `node:sqlite` + WAL + foreign keys + migrações idempotentes
- [x] Criar módulo de autenticação JWT HMAC-SHA256 + hash `scrypt` + middleware RBAC (`server/auth.ts`)
- [x] Criar utilitário de Audit Trail imutável (`antes`/`depois`/autor/timestamp/hash SHA-256)
- [x] Criar script de seed idempotente realista (`server/seed.ts`):
  - Pastas `/01_Regulamentos_ANP`, `/02_Normas_Internas_N`, `/03_IOGP_JIP33`, `/04_Normas_API_ISO`, `/05_Editais_e_Propostas`
  - Normas com cláusulas ricas e referências cruzadas (`ANP-SGIP-2016` Rev. 1 & 2, `N-2752` Rev. B & C, `IOGP-JIP33-S-616`, `API-6A-21ED`, `ISO-10423`, `NACE-MR0175`)
  - Projeto ativo: `Poço Pré-Sal Búzios-07 — ANM 15.000 psi / Serviço Ácido H2S` (Fase 3: Licitação/Edital, BOM 4 equipamentos, 25 requisitos, 2 Baselines, evidências FAT/SIT)
  - Proposta de fornecedor com falhas propositais (cláusula vaga, conflito 10k vs 15k psi, mistura bar/psi, incompatibilidade NACE, norma obsoleta)
  - 1 Site monitorado + 1 Conector de API ativo apontando para `/api/v1/mock-external-standards`
  - 2 MOCs iniciais e alertas de atualização normativa

## Fase 2 — Módulo 0 (Knowledge Hub) + Pipeline IDP
- [x] Criar motor puro IDP (`server/idp.ts`): extração de PDF (`unpdf`), DOCX (`mammoth`), XLSX (`exceljs`), TXT/MD em cláusulas atômicas com `page`, `section`, `anchor_id`, `obligation` e citações cruzadas
- [x] Criar rotas de Pastas & Documentos (`GET/POST/PATCH/DELETE /api/v1/folders`, upload real em `./storage`, download, vigência, reprocessamento)
- [x] Criar Crawler seguro de sites monitorados (SSRF guard + exceção explícita apenas para endpoint interno controlado de demo, SHA-256 diff, log de execuções, alertas automáticos)
- [x] Criar Framework de Conectores de API + Mock Server embutido (`/api/v1/mock-external-standards`) com mapeamento JSONPath, testar conexão, sync manual e fallback em cache local
- [x] Criar Motor de Hierarquia de Precedência Normativa configurável (`GET/PUT /api/v1/precedence`)

## Fase 3 — Módulos 1 e 2 (Busca Híbrida, Redline Diff, Grafo, QVscribe & Compliance Engine)
- [x] Criar motor puro (`src/utils/normativeEngine.ts` + testes unitários `node:test` 30/30 verdes)
- [x] Criar rotas de Biblioteca, Busca Global (`Ctrl+K`), Hover Cards, Diff e Grafo de Impacto
- [x] Criar rotas do Estúdio de Auditoria + enriquecimento opcional via Gemini (server-side) + ações Human-in-the-Loop (`Aceitar`, `Abrir MOC`, `Falso Positivo` com justificativa)

## Fase 4 — Módulos 3, 4 e 5 (Requisitos, Rastreabilidade, Stage-Gates, MOC & Data Book)
- [x] APIs de Projetos, BOM, Requisitos (CRUD inline, filtros, ordenação), Matriz de Rastreabilidade Viva e `Suspect Links` automáticos quando norma pai muda
- [x] APIs de Baselines (congelar snapshot + comparar 2 baselines)
- [x] APIs de Stage-Gates (7 fases com checklist e cálculo real de % de completude) e submissão de evidências FAT/SIT
- [x] APIs de MOC (workflow completo, matriz de risco e assinatura eletrônica SHA-256)
- [x] Exportador de Data Book Regulatório ANP (HTML imprimível em PDF + CSV + JSON completo)

## Fase 5 — Frontend Completo (App Rail, Command Bar & 7 Módulos)
- [x] Design System corporativo técnico (`src/index.css`) e tipos compartilhados (`src/types/platform.ts`)
- [x] Shell principal: `AppRail`, `CommandBar` (`Ctrl+K` Busca Global, seletor de Poço, Baseline ativa, Sino de Alertas, Troca rápida RBAC / Login JWT)
- [x] Tela 1: **Central de Fontes & Conectores** (`KnowledgeHubView.tsx`)
- [x] Tela 2: **Workspace de Requisitos 3-Pane** (`RequirementsView.tsx` — BOM + Grade ordenável/editável / Documento / Matriz + Inspector 5 abas + Baselines)
- [x] Tela 3: **Estúdio de Auditoria Split-Screen** (`AuditStudioView.tsx` — 65/35 + score + filtros + HITL)
- [x] Tela 4: **Biblioteca Normativa & Comparador Visual** (`LibraryDiffView.tsx` — Redline Diff + Hover Cards + Grafo `React Flow`)
- [x] Tela 5: **Projetos, Ciclo de Vida (7 Stage-Gates), MOC & Data Book** (`LifecycleMocView.tsx`)
- [x] Tela 6/7: **Auditoria Imutável & Configurações** (`GovernanceView.tsx` + `DataImporterPanel` Excel/Word)

## Fase 6 — Verificação End-to-End, Autocorreção Final e Documentação
- [x] Testes unitários (`node:test`) dos motores puros (30/30 pass)
- [x] Testes de integração automatizados da API (29/29 checks verdes incluindo RBAC 403, SSRF 400, sync API, diff, grafo, audit HITL, MOC SHA-256, Data Book html/csv/json)
- [x] `tsc --noEmit` e `npm run build` com 0 erros
- [x] Verificação visual e funcional real no Chromium (`playwright-cli`) nas telas desktop `1440×900` e mobile `390×844` com 0 erros de console e correção dos ajustes de largura/alinhamento
- [x] `README.md` criado com guia de inicialização, Docker Compose e credenciais de demonstração
