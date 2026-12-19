# NorMaQ — Plataforma de Inteligência Normativa e Auditoria de Requisitos

Plataforma corporativa pronta para implantação em servidor Linux com **Docker**, **PostgreSQL 16 + pgvector**, **Redis 7** e **Object Storage S3-compatível** (MinIO, Backblaze B2 ou AWS S3).

## Arquitetura de Produção
- **Runtime**: Node.js 22 (build puro em `dist/`, sem `tsx` em produção).
- **Frontend**: React/Vite compilado em `dist/client`, servido pelo Express com fallback SPA (excluindo `/api/*` e `/health/*`).
- **Banco de Dados**: PostgreSQL 16 com `pgvector` (busca híbrida semântica + `tsvector` GIN), migrações versionadas em `migrations/` (`001_*.sql` e `002_eto_copilot_evolution.sql`) e `audit_logs` imutável com cadeia de hash SHA-256 + trigger bloqueando `UPDATE`/`DELETE`.
- **Cache/Sessões**: Redis 7 para refresh tokens revogáveis, blacklist de `jti` e rate limiting distribuído.
- **Armazenamento**: Bucket S3 privado com criptografia de credenciais de conectores e provedores de IA via AES-256-GCM.
- **Segurança Fail-Closed**: Sem modo demo, sem seeds automáticos e sem fallback de autenticação. Variáveis obrigatórias ausentes impedem o boot em `NODE_ENV=production`.

## Operação Industrial ETO, Pasta = Projeto e Ecossistema Microsoft
- **Escopo Global vs. Escopo Projeto**: biblioteca normativa, base de questões recorrentes e administração ficam no escopo global; cada projeto é carregado sob demanda com 7 subpastas automáticas no PostgreSQL e no S3 (`01_Comercial_e_Vendas` até `07_DataBook_e_Entrega`).
- **Fluxo ETO e 8 Papéis RBAC**: `SUPER_ADMIN`, `DIRETORIA_APROVADOR`, `COMERCIAL_VENDAS`, `ORCAMENTACAO_PROPOSTAS`, `ENGENHARIA_PROJETO`, `QUALIDADE_INSPECAO`, `SUPRIMENTOS` e `CDOC`, distribuídos em 7 Stage-Gates industriais com conferência Gate 2 (Comercial x Técnica), congelamento imutável Gate 3 (Baseline Rev. 0 com SHA-256 + assinatura eletrônica), revisões multi-ano (1 a 5 anos) e 3 tipos de desvio (`CONCESSAO_TECNICA`, `RNC_INTERNA_FORNECEDOR`, `ADITIVO_PRAZO_VALOR`).
- **Base de Questões Recorrentes**: memória técnica global indexada com `pgvector` + `tsvector` GIN, alertas automáticos durante auditorias e conversão direta de achados/desvios em cartões reutilizáveis.
- **Microsoft Copilot, Azure OpenAI, SharePoint & Entra ID**: roteador `AIProviderRouter` com 5 modos e validador determinístico pós-LLM, conector nativo `MICROSOFT_SHAREPOINT_GRAPH`, SSO OIDC opcional (`ENTRA_*`) e plugin Copilot somente leitura (`/api/v1/copilot-plugin/manifest.json` e `openapi.json`).

## Implantação Rápida com Docker Compose

1. **Configure as variáveis de ambiente**:
   ```bash
   cp .env.example .env
   ```
   Edite `.env` e substitua todas as senhas/chaves. Para gerar segredos fortes:
   ```bash
   openssl rand -hex 32
   ```

2. **Suba a stack completa**:
   ```bash
   docker compose up -d --build
   ```
   O serviço `minio-init` cria automaticamente o bucket privado definido em `S3_BUCKET`.

3. **Execute as migrações do banco** (inclui `002_eto_copilot_evolution.sql`):
   ```bash
   docker compose exec app npm run migrate
   ```

4. **Crie o primeiro usuário `SUPER_ADMIN`**:
   ```bash
   docker compose exec app npm run create-admin -- \
     --name "Administrador NorMaQ" \
     --email "admin@suaempresa.com.br" \
     --password "SUA_SENHA_FORTE_MIN_10_CHARS"
   ```

5. **Verifique os endpoints de saúde**:
   - Liveness: `GET /health/live`
   - Readiness (PostgreSQL + Redis + S3): `GET /health/ready`

## Implantação com Serviços Externos (RDS / Redis Gerenciado / Backblaze B2 / AWS S3)
Defina `DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` e `S3_FORCE_PATH_STYLE` (use `false` para AWS S3 padrão) no `.env` e inicie apenas a aplicação:
```bash
docker compose up -d --no-deps --build app
docker compose exec app npm run migrate
docker compose exec app npm run create-admin
```

## Scripts Disponíveis
- `npm run build`: compila frontend (`dist/client`), servidor (`dist/server.js`) e CLIs (`dist/cli/*.js`).
- `npm start`: inicia o servidor de produção em Node 22 puro.
- `npm run migrate`: aplica migrações SQL pendentes em `migrations/`.
- `npm run create-admin`: cria ou promove o usuário `SUPER_ADMIN` inicial.
- `npm run lint`: validação de tipos TypeScript (`tsc --noEmit`).
