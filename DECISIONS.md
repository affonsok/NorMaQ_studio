# DECISIONS.md — Decisões Arquiteturais

## 1. Runtime Unificado Full-Stack (Node 22 + Express + Vite React + `node:sqlite`)
- **Contexto:** A sondagem do ambiente confirmou `Node v22.24.0` com `node:sqlite` (`DatabaseSync`), `npm 10.9.9`, `bun 1.4.5` e `Python 3.11.2` **sem `pip3`** e **sem Docker daemon**. Além disso, a plataforma hospeda e exibe o applet em um único processo na porta `3000` (`tsx server.ts` em dev / `node server.ts` em produção).
- **Decisão:** Construir o backend completo em **TypeScript + Express** dentro de `server/` montado no mesmo processo da porta `3000`, usando **`node:sqlite` (`DatabaseSync`)** com persistência ACID em `./storage/normative.db` (foreign keys, índices e WAL), mantendo `docker-compose.yml` com **PostgreSQL + pgvector, Redis e MinIO** para implantação corporativa em nuvem brasileira (LGPD).
- **Benefício:** Zero falhas de instalação de dependências Python/nativas, preview ao vivo 100% funcional desde o primeiro segundo e testes automatizados determinísticos em milissegundos.

## 2. Autenticação JWT + RBAC em `node:crypto` puro
- **Contexto:** Evitar dependências externas com CVEs e garantir funcionamento offline imediato.
- **Decisão:** Implementar assinatura/validação JWT **HMAC-SHA256** e hash de senha **`scryptSync`** com salt aleatório e `timingSafeEqual` diretamente via `node:crypto`, usando `process.env.JWT_SECRET` (com fallback efêmero em memória caso não definido). Suportar login real e troca rápida de perfil em modo demonstração (`/api/v1/auth/demo-switch`), ambos emitindo tokens assinados e verificados no servidor.

## 3. Segurança em Crawlers de Sites e Conectores de API (SSRF Guard)
- **Contexto:** O Módulo 0 permite monitorar URLs externas e configurar conectores de API.
- **Decisão:** Validar esquemas (`http:`/`https:`) e bloquear endereços privados/loopback/metadata (`169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `localhost`/`127.0.0.1`), exceto para o próprio conector interno de demonstração identificado explicitamente pelo tipo `internal_mock` (que invoca o handler local em memória sem abrir fetch arbitrário para loopback).

## 4. Busca Híbrida e Motor de Auditoria Offline-First + Gemini Opcional
- **Contexto:** O Módulo 2 precisa funcionar 100% sem chave paga, mas enriquecer justificativas quando `GEMINI_API_KEY` estiver presente.
- **Decisão:** Implementar busca híbrida **BM25 + TF-IDF cosseno** (100% local e determinística), motor **QVscribe** determinístico (score 1–5) e auditor de conformidade por similaridade semântica + regras normativas/unidades/precedência. Quando `GEMINI_API_KEY` está configurada e o usuário aciona o enriquecimento por IA, chamar `ai.interactions.create` (`gemini-helium`) no servidor com schema JSON estrito e fallback transparente apenas via erro explícito caso a API falhe.
