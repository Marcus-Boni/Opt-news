# Opt News — desenvolvimento local

Tudo roda na máquina: PostgreSQL em Docker, **feeds sintéticos** (fontes fictícias em RSS/Atom), curadoria automática com **modelo simulado** (sem chamada paga) e login **simulado** com personas. Nenhum serviço pago, tenant ou recurso Azure é usado.

## Requisitos

- Node.js ≥ 24.11 (executa TypeScript direto, sem build do backend)
- Docker (PostgreSQL 17)

## Primeira execução

```bash
npm install --ignore-scripts
```

```bash
cp .env.example .env
```

```bash
npm run db:up
```

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

Em terminais separados:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

Abra http://localhost:5173 e escolha uma persona. O seed já roda o pipeline de curadoria real sobre os feeds sintéticos.

### Coleta real via HTTP (opcional)

```bash
npm run dev:fake-feeds
```

```bash
npm run ingest:once
```

`ingest:once` coleta as fontes pelo fetch protegido (SSRF), avalia com o provedor simulado por regras, agrupa coberturas em acontecimentos e atualiza o briefing do dia. `POST http://127.0.0.1:4020/__control/advance` publica uma notícia nova e uma correção; `POST /__control/fail?source=vetor` derruba um feed. `npm run dev:worker` roda o agendamento pg-boss (retry exponencial, fila `content.ingest.dlq`).

**IA real (Foundry, ADR-0013):** com `az login` e o papel *Cognitive Services OpenAI User* no recurso Foundry aprovado (endpoint em `FOUNDRY_ENDPOINT` do `.env`), rode `npm run model:check` (3 chamadas com material sintético). Se passar, troque `MODEL_PROVIDER=foundry` no `.env` e rode `npm run ingest:once`. Sem chave: a autenticação é Entra. Voltar: `MODEL_PROVIDER=simulated`.

**Feeds reais (lista proposta para Q-02 em `tools/real-sources.ts`):** num banco separado, rode `DATABASE_URL=<banco> npm run sources:real`. O comando cadastra as 24 fontes públicas com auditoria e pausa as sintéticas, para os dois tipos não se misturarem. Depois rode o worker com `MODEL_PROVIDER=foundry` e `INGEST_PRIVATE_HOSTS=` vazio. Só título, trecho e link são guardados (ADR-0008). Sites sem RSS, como Anthropic e Claude, entram como página de listagem (`web_list`, ADR-0015). Rodar o comando de novo só cadastra as fontes que faltam.

**Apresentação (`/sobre`, pública):** a jornada de uma notícia em 3D (`apps/web/src/pages/journey.tsx` e `apps/web/src/journey/`); quem abre `/` sem sessão cai nela, o login (`/entrar`) aponta para ela e `/jornada` redireciona para ela. Funciona sem a API no ar.

**Curadoria (`/curadoria`, Diego ou Eva):** notícias em revisão, indicações com problema, decisões do pipeline com "publicar mesmo assim" e rótulos de calibração (ADR-0014). As indicações de link entram no pipeline pela fonte `indicacoes`. `ARTICLE_READING=true` faz o modelo ler o artigo, que nunca é guardado; fica desligado até o Q-02.

## Personas (tenant `dev-tenant`, sintéticas)

| Persona | Papéis | Para testar |
|---|---|---|
| Ana Ribeiro | member | leitura, comentário, proposta, voto, insight |
| Bruno Tavares | member | idem; responsável por sessão |
| Carla Mendes | member, organizer | decidir pautas, agendar e documentar meetups |
| Diego Faria | member, curator | moderação, itens em revisão, saúde das fontes, pausar/retomar fonte |
| Eva Lima | member, admin | tudo, inclusive cadastrar e editar fontes |
| Fábio Souza | visitor | só leitura (403 ao contribuir) |
| Gabi Rocha | member (desativada) | login recusado (offboarding) |

## Qualidade

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run build
```

```bash
npm run smoke
```

`npm test` usa `TEST_DATABASE_URL` (padrão `postgres://optnews:optnews@127.0.0.1:5433/optnews_test`); o nome do banco precisa terminar em `_test`, e cada arquivo de teste recria o esquema pelas migrações (down → up). `npm run openapi` regenera `docs/openapi-v1.json` a partir do contrato.

## Demo completa em containers

```bash
docker compose --profile app up --build
```

Sobe banco, feeds sintéticos, API servindo o web compilado em http://127.0.0.1:8080 e worker. A imagem é construída pelo `Dockerfile` da raiz.

## Banco publicado (Azure Database for PostgreSQL)

Decisão em [ADR-0016](docs/12-adrs.md). A aplicação usa um papel próprio, dono só do banco `opt-news`; o admin do servidor nunca vai para `.env` nem para a aplicação.

**1. Papel da aplicação (uma vez, pelo admin do servidor, conectado ao banco `opt-news`):**

```sql
CREATE ROLE optnews_app LOGIN NOINHERIT NOCREATEDB NOCREATEROLE CONNECTION LIMIT 40 PASSWORD '<senha aleatória forte>';
GRANT optnews_app TO <admin>;               -- PG16+: o admin precisa ser membro para transferir o banco
ALTER DATABASE "opt-news" OWNER TO optnews_app;
ALTER SCHEMA public OWNER TO optnews_app;   -- no Azure o public nasce de azure_pg_admin, sem CREATE para outros
REVOKE ALL ON DATABASE "opt-news" FROM PUBLIC;
```

Para rotacionar a senha: `ALTER ROLE optnews_app PASSWORD '<nova>'` e atualizar o segredo onde a aplicação o lê.

**2. `.env` aponta para o papel, com certificado verificado.** A config recusa host remoto sem `sslmode=verify-full`, porque o driver `postgres` com `sslmode=require` cifra mas aceita qualquer certificado.

```bash
DATABASE_URL=postgres://optnews_app:<senha>@<servidor>.postgres.database.azure.com:5432/opt-news?sslmode=verify-full
```

**3. Migrar e popular**, como o próprio papel (ele fica dono dos objetos):

```bash
npm run db:migrate
npm run db:seed
```

O seed é sintético (personas, taxonomia e fontes de `tools/fake-feeds`), igual ao local. O esquema `ops_jobs` do pg-boss é criado quando o worker sobe.

**Nunca** aponte `TEST_DATABASE_URL` para o servidor publicado: os testes apagam e recriam o esquema.

## Login com conta Microsoft (Entra ID)

Decisão em [ADR-0017](docs/12-adrs.md). Com `AUTH_MODE=entra`, a tela `/entrar` mostra "Entrar com a conta Microsoft". Só contas do tenant da Optsolv entram (convidados são recusados), e o perfil nasce no primeiro login com o papel `member`.

**App registration "Opt News"** (tenant único). Os ids ficam no `.env` e nas variáveis da hospedagem, nunca no repositório.

- Redirects: `http://localhost:5173/...` (Vite), `http://localhost:8080/...` (API servindo o web) e o endereço público, todos terminando em `/api/v1/auth/entra/callback`.
- Escopos `openid profile`; claim opcional `acct` no id_token (0 = membro, 1 = convidado).
- Segredo do cliente com validade de 6 meses. Renovar antes de vencer:

```bash
az ad app credential reset --id <client id> --append --display-name opt-news-api --end-date <AAAA-MM-DD>
```

Para cadastrar o endereço público quando ele existir, inclua **todos** os redirects (o comando substitui a lista):

```bash
az ad app update --id <client id> --web-redirect-uris http://localhost:5173/api/v1/auth/entra/callback http://localhost:8080/api/v1/auth/entra/callback https://<endereço público>/api/v1/auth/entra/callback
```

**Papéis:** todo mundo entra como `member`. Até existir uma tela de papéis, um admin concede outro papel direto no banco (fica auditado só pelo histórico do banco):

```sql
INSERT INTO identity.role_assignments (member_id, role)
SELECT id, 'admin' FROM identity.members WHERE display_name = '<Nome Sobrenome>' AND tenant_id = '<tenant>';
```

Para testar sem conflito com outro servidor na 3001/5173: `API_PORT=8080 SERVE_WEB=true WEB_ORIGIN=http://localhost:8080 npm run dev:api`, depois de `npm run build`.

## Publicação no Kubernetes (DEV)

No ar em https://opt-news-dev.optsolv.com.br. Decisão em [ADR-0020](docs/12-adrs.md).

Merge na `main` não publica nada. Quem publica é uma tag de versão `x.y.z` criada na `main`: o pipeline do Azure DevOps roda lint, tipos e testes, monta a imagem, e a Release aplica os manifestos no cluster. Os manifestos, o pipeline, o passo a passo, a operação e o rollback ficam em `devops/`, que existe só no repositório interno (Azure DevOps), não na cópia pública do GitHub.

## Publicação na Vercel

Substituída pelo Kubernetes (ADR-0020) em 13/12/2026: a produção da Vercel foi republicada sem crons e não coleta mais. Um novo `build:vercel` recoloca os crons. Decisão em [ADR-0018](docs/12-adrs.md). O projeto da Vercel aponta para a raiz do repositório, e o `vercel.json` manda rodar `npm run build:vercel`, que gera `.vercel/output`: site estático, uma função da API em `gru1` e o cron.

**Variáveis de ambiente (só Production):**

| Variável | Valor |
|---|---|
| `DATABASE_URL` | papel `optnews_app`, com `sslmode=verify-full` (ADR-0016) |
| `AUTH_MODE` | `entra` |
| `WEB_ORIGIN` | `https://<domínio do projeto>` |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | app registration "Opt News" (ADR-0017) |
| `CRON_SECRET` | aleatório, ≥ 32 caracteres: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `INGEST_SCHEDULE` (opcional) | `*/15 * * * *` no plano Pro; sem ela, o build declara 24 crons diários (de hora em hora, o máximo do Hobby) |
| `MODEL_PROVIDER`, `FOUNDRY_ENDPOINT`, `FOUNDRY_DEPLOYMENT` | `foundry` e o deployment aprovado (ADR-0013) |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | identidade "Opt News - Curadoria": só o papel *Cognitive Services OpenAI User* no recurso do Foundry |

`NODE_ENV` e `PLATFORM` vêm da config da função. Não as defina.

**Cada publicação:**

1. `npm run lint && npm run typecheck && npm test`.
2. Migrações no banco de produção, antes do deploy (são aditivas): `npm run db:migrate`.
3. Deploy pela CLI: `npm run build:vercel` e depois `npx vercel deploy --prebuilt --prod`. Não use `npx vercel build`: ele roda `npm ci`, que apaga o `node_modules` local.
4. Smoke: `node tools/smoke.ts https://<domínio>`. O passo de login simulado falha em produção, de propósito.

**Ambiente novo:** `npm run db:migrate`, depois `npm run db:seed:prod` (só a taxonomia, sem personas nem fontes sintéticas). Entre com a sua conta, conceda `admin` (SQL da seção do Entra) e rode `npm run sources:real`. A primeira coleta pode rodar daqui, sem limite de tempo: `MODEL_PROVIDER=foundry INGEST_PRIVATE_HOSTS= npm run ingest:once`.

**Primeira vez:** cadastre `https://<domínio>/api/v1/auth/entra/callback` nos redirects do app (comando na seção do Entra) e confira o login com uma conta da Optsolv.

**A curadoria está rodando?** No Hobby, a Vercel guarda log de função por só 1 h e não repete um cron que falhou. Por isso, o estado de verdade fica no banco:

- a tela de fontes (moderador) mostra a última tentativa, o último sucesso e os itens pendentes de cada fonte;
- `content.raw_items` com `status = 'discovered'` é a fila que ainda não foi avaliada;
- `content.model_receipts` mostra as chamadas de modelo por hora, e `content.briefings` mostra os resumos por dia.

Para rodar uma vez agora, sem esperar a hora: `npx vercel crons run /api/cron/ingest`. Para zerar uma fila grande sem o limite de 240 s: `MODEL_PROVIDER=foundry INGEST_PRIVATE_HOSTS= npm run ingest:once`, com o `.env` de produção.

**Para conferir o build sem a Vercel:** rode `npm run build:vercel` e importe `.vercel/output/functions/api.func/index.mjs` com as variáveis acima. O arquivo é autocontido.

## Mapa do código

| Caminho | O que é |
|---|---|
| `packages/contracts` | Contrato HTTP (Zod + mapa `endpoints`): fonte de verdade da API, do OpenAPI e dos tipos do web |
| `apps/api/src/intelligence` | Curadoria automática (portada do AIHOT, ver `NOTICE`): fetch protegido, RSS/Atom, prompts pt-BR, recibos e orçamento de modelo, pipeline |
| `apps/api/src/content` | Publicação (`PublishedStoryV1`), feed, detalhe, indicações, proteção de URL |
| `apps/api/src/{community,meetups,knowledge}` | Pilares de colaboração |
| `apps/api/src/identity` | Sessão server-side, CSRF e política de autorização |
| `apps/api/src/ops` | Auditoria e outbox transacional |
| `apps/api/src/db/migrations` | Migrações SQL `up`/`down` |
| `apps/worker` | Agendamento da coleta e curadoria (pg-boss) |
| `apps/web` | SPA React (Vite, React Router, Tailwind) |
| `tools/fixtures`, `tools/fake-feeds` | Fontes e itens sintéticos (inclui casos adversariais), modelo roteirizado para testes e servidor de feeds |

## Rollback

- Código: reverter o commit; não há estado fora do banco.
- Banco local: `npm run db:rollback` desfaz a última migração (a `0001` apaga todos os schemas do Opt News — só em ambiente local).
- Banco publicado: nada de `db:rollback` além da última migração aditiva; para voltar no tempo, restauração point-in-time do Azure (janela de 7 dias) para um **novo** servidor, e troca do `DATABASE_URL`. Para voltar ao banco local, basta repor o `DATABASE_URL` do `.env.example`.
- Coleta/modelo: se fontes ou o provedor falharem, o portal continua servindo o que já foi publicado; recibos evitam pagar duas vezes no reprocessamento.
