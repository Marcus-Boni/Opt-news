# 12 — Architecture Decision Records (ADRs)

## Modelo de ADR

```md
# ADR-XXXX — Título
- Status: Proposed | Accepted | Superseded | Rejected
- Data / autores:
- Contexto:
- Forças/requisitos:
- Opções consideradas:
- Decisão:
- Consequências positivas:
- Trade-offs/riscos:
- Critérios de reversão:
- Evidências (commits, benchmark, tests):
```

## ADR-0001 — Produto próprio, mecanismo reaproveitado

- **Status:** Accepted (decisão de produto).
- **Contexto:** Opt News requer experiência colaborativa e conhecimento organizacional que não fazem parte do núcleo de curadoria AIHOT.
- **Decisão:** construir produto e frontend próprios; reaproveitar seletivamente componentes de inteligência AIHOT, condicionado à auditoria técnica.
- **Consequência:** isolamento de domínio e adapter obrigatório; nenhuma imposição de manter o site/admin visual do upstream.
- **Revisão:** somente por decisão explícita da liderança de produto.

## ADR-0002 — Quatro pilares integrados

- **Status:** Accepted (decisão de produto).
- **Decisão:** notícias, comunidade, meetups e conhecimento aplicável fazem parte do escopo integral. Entregar iterativamente, com vertical slice mínimo de todos.
- **Consequência:** IDs/referências e eventos transversais desde o início.

## ADR-0003 — Reutilização técnica do AIHOT

- **Status:** **Accepted — Estratégia D (reimplementação guiada pelo AIHOT)**, por decisão do responsável em 2026-11-02, substituindo a recomendação A do spike.
- **Decisão aceita:** a inteligência de curadoria é construída **dentro** do Opt News (`apps/api/src/intelligence/`), em TypeScript, no esquema `content` do banco Opt News, usando o AIHOT (MIT, commit `6e0cfaf`) como referência e portando o que ele já resolveu: critérios e prompts de seleção (traduzidos para pt-BR), duas notas independentes com limiar por nível de fonte, supressão de ruído, regras contra alucinação, recibos de chamadas pagas com orçamento, proteção SSRF verificada na conexão, deduplicação por URL canônica e hash, arquivamento de itens antigos na primeira importação. Não há serviço AIHOT, nem chamada a `aihot.news`, nem código upstream vendorizado. Atribuição MIT em `NOTICE`.
- **Consequências:** um só produto e um só banco; o formato interno `PublishedStoryV1` passa a ser produzido pelo pipeline próprio; melhorias futuras do AIHOT entram por portabilidade manual e revisada; mais testes próprios são necessários.
- **Histórico da análise (mantido para rastreabilidade):** a recomendação original do spike foi a Estratégia A, descrita abaixo.
- **Recomendação original do spike:** Estratégia A, Go condicionado. Data: 2026-11-02.
- **Contexto:** spike S-001/S-002 no commit `6e0cfaf5533b5a43fbe07a81ed7e235cd189ef7a` (relatório em `docs/07-aihot-spike.md`).
- **Forças:** reaproveitar coleta/seleção/recibos sem herdar UX, auth pública ou esquema; atualização upstream frequente; dados internos nunca podem chegar ao motor.
- **Opções consideradas:** A serviço isolado; B pacote extraído; C fork seletivo; D reimplementação.
- **Decisão proposta:** A. O AIHOT roda sem alterações de código, em rede privada e banco próprio, com pacote de configuração Optsolv em `industry/`/`site/`. O Opt News lê **apenas** `GET /api/v1/selected/snapshot` e `/changes` e converte para `PublishedStoryV1` em `apps/api/src/content/aihot/` (ACL). Upsert idempotente por `(provider, upstreamId)` + hash de revisão; remoção vira `retracted`; `409` dispara novo snapshot com retirada do que sumiu.
- **Consequências positivas:** domínio Opt News independente do esquema do motor; motor pode cair sem afetar leitura/colaboração; troca de motor (D) sem tocar o domínio (`EngineFeed`).
- **Trade-offs/riscos:** um serviço a mais para operar; payload v1 não traz versão de modelo (C4); motor público por desenho exige isolamento de rede (C3); prompts e provedores padrão chineses (C1, C2).
- **Critérios de reversão:** contrato v1 removido/quebrado pelo upstream sem substituto; custo de manter o pacote pt-BR maior que reimplementar seleção; achado de segurança sem mitigação.
- **Evidências:** `apps/api/test/unit.test.ts` ("contract with the real engine"), `apps/api/test/sync.test.ts`, fixture `apps/api/test/fixtures/aihot-6e0cfaf-snapshot.json`.

## ADR-0004 — Monólito modular de negócio e workers

- **Status:** Proposed.
- **Contexto:** equipe pequena, domínio integrado, necessidade de agilidade/baixo custo.
- **Proposta:** API modular + worker(s) assíncronos + PostgreSQL; evitar microsserviços prematuros.
- **Validação:** deployment, custo, equipe e manutenção; comparar com motor isolado.

## ADR-0005 — Microsoft Entra ID como identidade corporativa

- **Status:** Proposed (alta aderência ao ecossistema da empresa).
- **Proposta:** OIDC/OAuth2, RBAC backend, tenant corporativo; armazenar somente IDs estáveis e perfil mínimo.
- **Pendente:** tenant/política, fluxos de login, onboarding/offboarding, autorização de app.

## ADR-0006 — Azure DevOps como plataforma operacional

- **Status:** Proposed (alinhamento operacional Optsolv).
- **Proposta:** código Opt News, pipelines e governança em Azure DevOps; upstream GitHub somente como dependência de referência.
- **Pendente:** organização/projeto, repositório, hospedagem, ambientes e política de aprovação.

## ADR-0007 — Busca primeiro por FTS no PostgreSQL

- **Status:** Proposed.
- **Proposta:** busca full-text com filtros/ACL; embeddings/híbrido só após medir relevância/latência, custo, classificação de dados.

## ADR-0008 — Governança de conteúdo externo

- **Status:** Accepted como princípio de segurança; detalhes legais pendentes.
- **Decisão:** não republicar textos integrais sem permissão; deixar fonte original e evidências; disponibilizar apenas o que a licença autoriza; revisão quando direitos incertos.

## ADR-0009 — Integrações externas não bloqueiam o núcleo

- **Status:** Proposed.
- **Proposta:** meetup e conhecimento funcionam com cadastro manual e documentos vinculados; Teams/Graph/SharePoint como extensões tolerantes a falha.
- **Consequência:** permite piloto antes de consentimentos e políticas Microsoft finalizados.
- **Validação (slice 01):** sessões são criadas manualmente com link Teams opcional validado (`https://*.teams.microsoft.com`); nenhuma chamada Graph.

## ADR-0010 — Sessão server-side (BFF) e login simulado fora de produção

- **Status:** Proposed. Data: 2026-11-02.
- **Contexto:** X-01/X-02 exigem SSO Entra e RBAC no backend; tenant e app registration ainda não existem (Q-04).
- **Decisão:** a API é o único cliente OIDC (fluxo authorization code + PKCE, cliente confidencial, quando Q-04 for resolvida). O navegador só recebe um cookie opaco `HttpOnly`, `SameSite=Lax`, `Secure` em produção; o banco guarda o hash SHA-256 do token (`identity.sessions`), expiração de 8 h e revogação. Mutações exigem `x-csrf-token` vinculado à sessão. Identidade por `(tenant_id, entra_oid)`. Sessão só vale enquanto o membro está `active` (offboarding imediato).
- **Enquanto Q-04 estiver aberta:** `AUTH_MODE=dev` com personas sintéticas do tenant `dev-tenant`; a configuração **recusa** `AUTH_MODE=dev` com `NODE_ENV=production`; `AUTH_MODE=entra` falha explicitamente até ser implementado.
- **Trade-offs:** sessão no banco custa uma consulta por requisição (aceitável no volume interno; cache depois de medir); tokens Entra nunca chegam ao navegador.
- **Evidências:** `apps/api/test/api.test.ts` ("authentication and session").

## ADR-0011 — Stack e convenções do monorepo (slice 01)

- **Status:** Proposed (valida PROP-001..004, PROP-008, PROP-009 em código local). Data: 2026-11-02.
- **Decisão:** npm workspaces (`packages/contracts`, `apps/api`, `apps/worker`, `apps/web`); Node 24 executando TypeScript diretamente (sem build do backend), TS 7 `strict` + `noUncheckedIndexedAccess`; Fastify 5; Zod 4; `postgres` (postgres.js) com SQL explícito e migrações `NNNN_nome.up.sql`/`.down.sql`; um banco com schemas por contexto (`identity`, `content`, `community`, `meetups`, `knowledge`, `ops`); outbox transacional e auditoria na mesma transação da mudança; pg-boss no worker (retry exponencial + dead letter `content.sync.dlq`); busca FTS `portuguese` com índices GIN; SPA Vite + React 19 + React Router 8 + Tailwind 4 servida pela própria API (sem SSR: app interno autenticado, sem SEO); Biome para lint/format; `node:test` para testes. Versões fixadas exatamente, alinhadas às já usadas pelo AIHOT e publicadas há mais de duas semanas.
- **Alternativas descartadas agora:** ORM (Prisma/Drizzle) — SQL explícito é suficiente e mantém o controle de consultas; SSR — sem benefício para app autenticado; microsserviços por pilar — ADR-0004.
- **Trade-offs:** sem gerador de cliente: o frontend importa os schemas Zod do pacote `@optnews/contracts`; o OpenAPI 3.1 é gerado desses mesmos schemas (`npm run openapi` → `docs/openapi-v1.json`, 27 operações).

## ADR-0012 — Contrato HTTP como pacote compartilhado

- **Status:** Proposed. Data: 2026-11-02.
- **Decisão:** `packages/contracts/src/index.ts` define schemas Zod e um mapa `endpoints` (método, caminho, params, query, body, resposta, acesso). A API registra cada rota a partir desse mapa (`apps/api/src/http/route.ts`): valida entrada, exige sessão/CSRF e usa o schema de resposta como **allowlist** de saída (campos não previstos são descartados). Erros em RFC 9457 com `requestId`.
- **Consequências:** frontend e API não divergem em tipos; mudanças quebrando contrato aparecem no typecheck; tipos do AIHOT nunca entram no pacote.

## ADR-0013 — Provedor de IA: Microsoft Foundry (`gpt-6-luna`) com Entra, sem ferramentas

**Status:** Aceita (2026-11-02, responsável: Marcus Boni). Resolve o provedor de Q-03; o teto mensal segue pendente.

**Contexto:** o pipeline (ADR-0003, estratégia D) precisa de um modelo real para pré-filtro, notas, redação pt-BR, agrupamento e briefing. O ecossistema da Optsolv é Azure.

**Decisão:**
- Implantação existente `gpt-6-luna` (versão 2026-09-22, SKU GlobalStandard) num recurso Azure AI Foundry já existente da Optsolv (brazilsouth; nome e assinatura ficam no `.env` local, fora do repositório), chamada pela API v1 de chat completions (`/openai/v1/chat/completions`). Nenhum recurso Azure foi criado ou alterado.
- **Autenticação só por Entra:** `DefaultAzureCredential` (az login local, identidade gerenciada no Azure); nenhuma chave em arquivo. O principal precisa do papel de dados *Cognitive Services OpenAI User* (ou *Azure AI User*) no recurso.
- **Sem web search, sem agente, sem tools:** o modelo só lê o material que o pipeline entrega; fontes continuam aprovadas, rastreáveis e protegidas pelo fetch contra SSRF; respostas reprodutíveis por recibo.
- **Saída estruturada estrita** (JSON Schema gerado dos schemas `OUTPUTS`; limites de tamanho e faixa continuam validados depois). Recusa e não-JSON → saída inválida (final); resposta cortada → erro com nova tentativa.
- **Resiliência:** até 4 tentativas em 408/429/5xx respeitando `retry-after(-ms)`, com backoff e jitter; timeout de 90 s. Permissão, implantação ausente, cota ou queda → `ProviderUnavailable`: a execução para e os itens esperam, sem gastar tentativas.
- **Cortes por modelo:** a escala de nota muda com o modelo; `foundry:gpt-6-luna` tem cortes próprios (T1 43, T1_5 47, T2 55), provisórios até a calibração com curadores (Q-10, doc 07 §6). Um modelo sem calibração usa os cortes do AIHOT. As telas de fontes mostram o corte do modelo ativo.
- **Nota editorial na escala de referência** (2026-11-02): a nota que o leitor vê é a média das duas notas multiplicada por `corte AIHOT do nível / corte do modelo no nível`, com teto 100 (`editorialScore` em `prompts.ts`). Uma notícia selecionada nunca aparece como "baixa", e notícias de modelos e níveis diferentes se ordenam juntas na home e no briefing. As notas brutas ficam no item, e é com elas que a curadoria e a calibração trabalham.
- **Custo:** recibos evitam pagar duas vezes; `MODEL_DAILY_CALL_LIMIT` é o teto diário; cada chamada registra tokens de entrada, saída e raciocínio no log (`model.call`).

**Consequências e riscos:**
- *GlobalStandard* pode processar fora do Brasil. Aceitável para notícias públicas e dados sintéticos; **não** enviar conteúdo interno ou de clientes sem DataZone/regional e aprovação.
- A implantação é compartilhada com o Painel Estratégico (mesma cota de tokens e mesma fatura). Recomendação: implantação própria `optnews-gpt-6-luna` ou tag de custo antes do piloto.
- Preço por token do `gpt-6-luna` não confirmado (a consulta de preços do Azure falhou); medir pelos logs na primeira semana.
- **Rollback:** `MODEL_PROVIDER=simulated`. Recibos de modelos diferentes não se misturam (o nome do provedor faz parte da chave).

## ADR-0014 — Ciclo de curadoria, indicações, leitura do artigo e coleta condicional

**Status:** Aceita (2026-11-02). Detalha NX-03, N-11 e Q-10 sem mudar ADR-0003, ADR-0008 ou ADR-0013.

**Decisão:**
- **Fila de curadoria** (`/api/v1/curation`, capacidade `moderate`): notícias em revisão (publicar ou retirar), indicações que o pipeline não conseguiu ler e as decisões do pipeline nos últimos 7 dias, das mais próximas do corte para as mais distantes. Cada ação gera auditoria; notícias retiradas ganham histórico e evento.
- **"Publicar mesmo assim":** o item volta para a fila com `forced_by` e passa pelo pré-filtro e pelo corte; o modelo ainda dá a nota e escreve. A publicação acontece na execução seguinte do worker; a leitura nunca chama o modelo.
- **Rótulos de calibração** (`content.curation_labels`): o curador diz "deveria publicar" ou "deveria ficar de fora". O rótulo guarda as notas, o status e o modelo do momento, então reprocessar não reescreve a amostra. A calibração mostra a concordância e, por nível de fonte, o corte que separa os rótulos. A sugestão é insumo para uma decisão humana: os cortes continuam no código (`thresholdsFor`), revisados por PR.
- **Indicações (N-11):** viram itens da fonte virtual `indicacoes` (tipo `submission`, nível T1_5, pausável) e são julgadas como qualquer item. Da página só se lê o que uma prévia de link mostra (Open Graph, título, descrição, data). Uma página que falha fica para o curador e não é tentada de novo. O status da indicação acompanha o veredito do pipeline.
- **Leitura do artigo** (`ARTICLE_READING`, **desligada**): quando ligada, o texto principal (até 6.000 caracteres) entra na nota e na redação, nunca no pré-filtro. Ele não é guardado nem exibido. A escala de nota muda, por isso o corte usa a chave `<modelo>+artigo`; sem calibração, valem os cortes do AIHOT, pensados para quem lê o artigo inteiro. Ligar depende do Q-02, porque o texto de terceiros vai para o provedor de IA.
- **Coleta condicional:** ETag e Last-Modified são reenviados. Uma resposta 304 não reprocessa nada, e os validadores só são gravados depois que os itens foram salvos.

**Alternativas descartadas:** ajuste automático dos cortes, porque com poucos rótulos ele oscilaria e esconderia a decisão; guardar o texto do artigo, vetado pela ADR-0008; Readability com DOM, que traria uma dependência pesada (o extrator por parágrafos fica marcado como `shortcut:`).

**Migração:** `0002_curation`, só aditiva. O `down` remove os rótulos e os vínculos e mantém a fonte `indicacoes` quando há itens que dependem dela.

## ADR-0015 — Fontes sem feed (páginas de listagem)

**Status:** Aceita (2026-11-02). Equivale ao tipo `web_list` do AIHOT (`packages/backend/src/sources/web-list.ts`, SHA `f88621f`), reimplementado sem dependência nova; não muda ADR-0008.

**Contexto:** sites oficiais importantes não publicam RSS (Anthropic em `/news`, Claude em `/blog`), e o AIHOT os coleta como lista web.

**Decisão:**
- Tipo de fonte `web_list`: o endereço da fonte é a página de listagem, e `link_prefix` diz quais links são artigos. O prefixo precisa ser do mesmo site da listagem e, por padrão, é o próprio endereço dela.
- De cada artigo **novo** lê-se só o que uma prévia de link mostra (Open Graph: título, descrição, data). O corpo da página não é guardado nem enviado ao modelo, a menos que `ARTICLE_READING` seja ligado (Q-02, ADR-0014).
- No máximo 10 páginas novas por execução e fonte: a primeira coleta se completa em algumas execuções. A leitura não para em artigos antigos, porque listagens abrem com destaques de qualquer data (anthropic.com/news começa por três destaques de outubro). Artigos antigos (mais de 72 h) são guardados como arquivados e não são lidos de novo.
- Páginas sem data ou sem título (categorias, páginas de entrada) são descartadas e contam como inválidas. Páginas que falham são tentadas de novo na próxima execução.
- A listagem não guarda ETag: mesmo sem mudanças, ela pode ter links que a execução anterior não leu por causa do limite de 10.
- Uma listagem sem nenhum link com o prefixo configurado é erro da fonte (layout mudou ou prefixo errado), visível no admin. Não é tratada como "nada novo", porque uma listagem sempre mostra artigos recentes.
- Tudo passa pelo mesmo fetch protegido (SSRF, tamanho, tempo) e pelo mesmo pipeline de pré-filtro, notas e corte.

**Alternativas descartadas:**
- **Jina Reader ou Exa** (o AIHOT usa como opção, e o Agent-Reach também): são serviços externos que receberiam os endereços coletados, então ficam fora sem aprovação.
- **Seletores CSS com cheerio:** trazem uma dependência e uma configuração por site; os metadados Open Graph bastam para as fontes atuais.
- **Sitemap:** o de claude.com não tem `lastmod`.
- **Agent-Reach como dependência:** o projeto é um kit de CLIs para agentes interativos. Os canais com login reaproveitam cookies do navegador, o que esbarra em credenciais e nos termos dos sites, e outros canais exigem chaves de terceiros. O que serve a um pipeline de servidor (YouTube, GitHub releases, Reddit) já tem RSS ou Atom nativo e entra como fonte `rss` comum.

**Migração:** `0003_web_list`, só aditiva (coluna `link_prefix` e o tipo no check). O `down` remove o prefixo e mantém o tipo `web_list` enquanto houver fontes dele, para que seus itens continuem rastreáveis.

## ADR-0016 — Banco publicado: Azure Database for PostgreSQL Flexible Server

**Status:** Aceita para dev/staging (2026-11-13). Produção continua dependendo de Q-05 (hospedagem, região e limites).

**Contexto:** o sistema sai do PostgreSQL local (Docker) rumo à publicação. O banco `opt-news` foi criado num Flexible Server de desenvolvimento da Optsolv que já existia (PostgreSQL 17, Burstable B1ms, Brazil South, TLS 1.2+ obrigatório, autenticação por senha e Entra). O servidor é **compartilhado** com bancos de outros sistemas, inclusive de produção.

**Decisão:**
- **Papel próprio.** A aplicação (API, worker, migrações e seed) conecta como `optnews_app`: dono só do banco `opt-news`, sem `CREATEDB`/`CREATEROLE`, limite de 40 conexões (pools: API 10, worker 4, pg-boss 10). `CONNECT` e `TEMPORARY` revogados de `PUBLIC` nesse banco. O admin do servidor nunca vai para `.env`, imagem ou configuração da aplicação. Um papel só, e não migrador + runtime separados, porque o pg-boss cria e migra o próprio esquema (`ops_jobs`) em tempo de execução.
- **Certificado verificado.** `sslmode=verify-full` é obrigatório para host remoto, com trava em `loadConfig`: o driver `postgres` trata `sslmode=require` como "cifrar e aceitar qualquer certificado". A cadeia do Azure já está no repositório de CAs do Node; nenhum arquivo de certificado é versionado.
- **Mesmas migrações.** `npm run db:migrate` e `db:seed` com o `DATABASE_URL` do papel; os objetos ficam com o dono certo desde o início. O seed continua sintético enquanto o login real (Q-04) e as fontes reais (Q-02) não forem aprovados.
- **Testes fora dele.** `TEST_DATABASE_URL` continua local: os testes apagam e recriam o esquema.
- **Segredo.** A senha do papel fica só no `.env` local (ignorado pelo git). No deploy, ela vai para o Key Vault — ou, de preferência, é substituída por autenticação Entra com identidade gerenciada (o servidor já aceita), quando a hospedagem (Q-05) existir.

**Riscos registrados (fora do escopo do Opt News, donos do servidor):** firewall com regra que libera todos os IPs e outra que libera qualquer serviço do Azure; servidor B1ms sem alta disponibilidade, sem backup geo-redundante, sem crescimento automático de disco e com retenção de 7 dias — adequado a dev/staging, não à produção. O papel herda `CONNECT` nos outros bancos via `PUBLIC`; revogar isso exige mexer nos bancos de outros sistemas.

**Alternativas descartadas:** usar o admin do servidor (daria acesso a todos os bancos do servidor); servidor dedicado agora (custo e dimensionamento dependem de Q-05/Q-17); Entra já nesta etapa (sem identidade gerenciada até existir a hospedagem).

**Rollback:** repor o `DATABASE_URL` local do `.env.example`. No servidor, restauração point-in-time (7 dias) para um novo servidor; `DROP DATABASE "opt-news"` e `DROP ROLE optnews_app` removem tudo do Opt News sem afetar os outros bancos.

## ADR-0017 — Login com conta Microsoft (Entra ID) e criação da conta no primeiro acesso

**Status:** Aceita (2026-11-13). Resolve a parte técnica de Q-04; Q-07 (quem é curador, organizador e admin) continua aberta.

**Contexto:** a publicação exige login real; `AUTH_MODE=dev` é recusado em produção. O schema já identificava membros por `(tenant_id, entra_oid)` e não guarda credenciais.

**Decisão:**
- **App registration "Opt News"** de tenant único (só contas da Optsolv), cliente confidencial, escopos `openid profile`, sem fluxo implícito. Claim opcional `acct` no id_token, para recusar convidados do tenant.
- **Fluxo authorization code + PKCE no servidor** (`/api/v1/auth/entra/login` e `/callback`). `state`, `nonce` e o verificador PKCE viajam num cookie `httpOnly` de 10 minutos, restrito ao caminho do fluxo. O código é trocado no servidor com o segredo do cliente.
- **id_token verificado** com `node:crypto`: RS256 contra as chaves do tenant, emissor, audiência, `tid`, `exp`/`nbf` (tolerância de 5 min) e `nonce`. Nenhum token é guardado: depois da validação, sobra só o membro e a nossa sessão de servidor (a mesma do login simulado, 8 h, cookie `httpOnly`).
- **Conta criada no primeiro login** (JIT): membro com o papel `member` e registro `member.created` na auditoria. O nome acompanha o Entra a cada login. Membro desativado continua barrado. Não guardamos e-mail (perfil mínimo).
- **Retorno seguro:** `returnTo` aceita só caminhos do próprio site, para não virar redirect aberto. Erros voltam para `/entrar?erro=<motivo>` sem detalhe técnico.
- `prompt=select_account`: depois de "Sair", o próximo login deixa escolher a conta, em vez de reentrar em silêncio.

**Alternativas descartadas:** MSAL ou `jose` (dependência nova para o que ~80 linhas com `node:crypto` cobrem, testadas); login no navegador com SPA e tokens no front (exporia tokens ao JavaScript); guardar refresh/access tokens (não chamamos o Graph).

**Pendências:** sem consentimento de admin do tenant, cada pessoa consente `openid profile` no primeiro login, se a política do tenant permitir. Segredo vence em 6 meses: renovar ou trocar por credencial federada da hospedagem. Uma tela de papéis substitui a concessão manual por SQL (README-dev).

**Rollback:** `AUTH_MODE=dev` fora de produção. Os membros criados permanecem, com autoria intacta; para cortar o acesso, `status = 'disabled'`.

## ADR-0018 — Publicação na Vercel (Build Output API, função única e cron)

**Status:** Substituída pela ADR-0020 (2026-12-13). A curadoria saiu da Vercel: o último deploy de produção foi publicado sem crons, e o site em opt-news.vercel.app ficou só como cópia sem coleta. Era Aceita (2026-11-13) como hospedagem inicial.

**Contexto:** a API é um servidor Fastify, e o worker é um processo que fica rodando, com pg-boss. A Vercel roda funções sob demanda e não documenta como compila TypeScript que importa outros arquivos com extensão `.ts`, que é o padrão do repositório; a comunidade relata falhas nesse caso. O banco é o Flexible Server da ADR-0016.

**Decisão:**
- **Build Output API v3.** `npm run build:vercel` gera `.vercel/output` (`tools/vercel-build.ts`):
  - o web compilado vai como arquivos estáticos;
  - a API vira **uma** função Node 24 (`api.func`), empacotada pelo rolldown que o Vite já usa, num arquivo único autocontido;
  - a Vercel só serve o que construímos, sem depender da compilação dela.
- **Função única** (`apps/api/src/vercel.ts`). Ela recebe `/api/*`, `/healthz` e `/readyz` com a URL original e passa ao Fastify (`app.server.emit("request")`, o padrão da documentação do Fastify para a Vercel). Fica na região `gru1` (São Paulo), perto do banco, com `maxDuration` de 300 s. `NODE_ENV=production` e `PLATFORM=vercel` vêm da config da função, não de variável manual.
- **Banco em ambiente serverless:** pool de 5 conexões por instância, e conexões ociosas fecham em 20 s. Instâncias pausadas não ficam segurando conexões contra o limite de 40 do papel.
- **Curadoria agendada:** a Vercel Cron chama `GET /api/cron/ingest` com `Authorization: Bearer <CRON_SECRET>`. A comparação é em tempo constante, e sem o segredo a rota responde como inexistente. Um advisory lock do Postgres impede duas execuções simultâneas, porque a Vercel pode entregar a chamada duas vezes. O código da execução (`intelligence/scheduled.ts`) é o mesmo do worker. O agendamento padrão é de hora em hora: o Hobby só aceita cron diário, mas até 100 por projeto, então o build declara 24 crons diários, um por hora (ver adendo de 2026-11-16); no Pro, `INGEST_SCHEDULE="*/15 * * * *"` no build.
- **Cabeçalhos:**
  - os estáticos recebem a mesma CSP e os mesmos cabeçalhos de segurança da API, mais HSTS;
  - `assets/` com hash recebe cache imutável e `index.html` recebe `no-cache`.
- **IP do cliente:** com `PLATFORM=vercel`, o Fastify confia no `X-Forwarded-For`, que a borda da Vercel sobrescreve com o IP real. É ele que conta no limite de requisições.
- **Migrações não rodam no deploy.** `npm run db:migrate` com o `DATABASE_URL` de produção é um passo explícito, feito antes do deploy. As migrações são aditivas, então a versão anterior continua compatível.

**Riscos e limites:**
- A saída da Vercel usa IPs dinâmicos. O firewall do banco só alcança a Vercel com a regra aberta que existe hoje (ADR-0016). Fechar essa regra exige IPs estáticos da Vercel (Pro, pago) ou mudar de hospedagem (Q-05).
- O plano Hobby limita cada cron a uma vez por dia, disparado em qualquer minuto da hora marcada, e a Vercel não repete uma execução que falhou.
- As fontes sintéticas apontam para `127.0.0.1` e são bloqueadas em produção. Conteúdo real depende de Q-02 (`npm run sources:real`).
- Deploys de preview não recebem variáveis de produção e falham na inicialização, de propósito.

**Alternativas descartadas:**
- Fastify "zero-config" da Vercel: exige que a raiz do projeto seja a API, o que tiraria o web do projeto.
- Arquivos em `api/` compilados pela Vercel: a compilação de imports `.ts` não é documentada.
- Vercel Services: em beta, e sem cron documentado.

**Rollback:** promover o deploy anterior no painel da Vercel ("Instant Rollback"). O banco não muda no deploy.

**Adendo (2026-11-13): conteúdo real em produção.**
- O banco de produção foi recriado só com a taxonomia (`db:seed:prod`), e as 24 fontes reais foram cadastradas.
- O modelo roda com uma identidade própria, "Opt News - Curadoria", separada do login. Ela só tem *Cognitive Services OpenAI User* no recurso do Foundry e entra por variáveis `AZURE_*`, lidas pelo `DefaultAzureCredential`.
- Cada execução hospedada tem orçamento de 240 s (`runIngest({ deadline })`): depois disso, nada novo começa, e o que sobrou fica pendente para a próxima. O worker local continua sem limite.
- **Limite conhecido:** no Hobby, uma execução diária processa cerca de 20 itens. A cobertura completa exige execuções mais frequentes (Pro ou um disparador externo).

**Adendo (2026-11-16): curadoria de hora em hora no Hobby.**
- **Problema visto em produção:** com uma execução por dia (06:2x em São Paulo), as notícias só mudavam uma vez por dia. Cada execução avaliava cerca de 17 itens em 240 s, e o resto esperava 24 h. No dia 16, 32 itens ficaram em `discovered`. O resumo diário era gerado às 06h para o dia que mal tinha começado, sem notícias, e nunca voltava ao dia anterior: só existia o de 13/11.
- **Decisão:**
  - o build declara 24 crons diários para `/api/cron/ingest`, um por hora (`0 H * * *`). A documentação da Vercel aceita vários crons no mesmo caminho;
  - a imprecisão de até 59 min pode encostar duas execuções, e o advisory lock pula a segunda;
  - toda execução atualiza o resumo de hoje e o de ontem. Uma notícia achada depois da meia-noite pode ter data do dia anterior. Lista igual reaproveita o recibo, sem custo.
- **Custo:** as chamadas de modelo continuam proporcionais aos itens novos, não ao número de execuções. Cada execução custa uma busca condicional por fonte (ETag/Last-Modified) e de 1 a 5 min de função, dentro da cota do Hobby.
- **Alternativas:**
  - Vercel Pro: cron a cada 15 min, 800 s de função, logs retidos. É o caminho se o uso comercial exigir sair do Hobby;
  - disparador externo (Azure Logic App ou Container Apps Job): exige recurso Azure novo, ficou para Q-05.
- **Rollback:** `INGEST_SCHEDULE="0 9 * * *"` no build volta ao cron único.

## ADR-0019 — Inteligência de 30 dias, saúde tipada e conectores multi-fonte oficiais/BYOK

- **Status:** Accepted (2026-11-29). Evolui `ADR-0003`, `ADR-0007`, `ADR-0014` e `ADR-0015` sem alterar `ADR-0008` (`summary_link`) nem `ADR-0013` (Foundry sem tools).
- **Contexto:** o Opt News cobria feeds RSS e `web_list` com corte de 72 h e briefing apenas diário, deixando lacunas em releases de código, papers científicos, sinais de comunidades técnicas/sociais e síntese contínua dos últimos 30 dias (`NX-13`, `E-002`, `N-07`, `N-09`).
- **Decisão:**
  1. **Motor de 30 dias e briefings periódicos (`weekly`, `monthly`):** implementa piso absoluto de confiança (`passesConfidenceFloor`) com estado vazio honesto (`nothing_solid` + `weakSignal`), diversidade MMR por história (`storyCap`), particionamento estrito de janela, decaimento temporal por recência e deltas período-contra-período por tópico (`/api/v1/radar` e `/api/v1/briefings`). Briefings periódicos incluem registros `executiveSummary` e `technicalHighlights` validados por `grounded()` sob JSON Schema estrito.
  2. **Corroboração e recall por entidades:** segunda fonte da mesma URL canônica grava `content.story_sightings` e soma evidência sem duplicar nem gastar modelo; `groupStory()` combina FTS de título com sobreposição de entidades técnicas (preservando `C++`, `C#`, `.NET`, `Node.js`) sob teto anti-buraco-negro (`MAX_EVENT_STORIES = 12`). Cards exibem sinal objetivo (`corroborated`, `single_source`, `thin_evidence`).
  3. **Memória organizacional ("Já discutido na Optsolv"):** busca FTS determinística com ACL (`findRelatedInternal`, custo zero de LLM) cruza notícias e o Radar de 30 dias com meetups, insights e debates internos anteriores.
  4. **Saúde tipada e resiliência HTTP:** `content.sources` grava `health_state` (`idle`, `ok`, `no_results`, `partial`, `rate_limited`, `auth_failed`, `payment_required`, `timeout`, `unreachable`, `schema_drift`, `error`) e `retry_after_at` (honrando `Retry-After` em segundos, HTTP-date RFC 7231/850/asctime e `x-ratelimit-reset`). `guardedFetch` remove headers de autenticação (`Authorization`, `x-api-key`, `Cookie`) em redirects cross-origin.
  5. **Conectores multi-fonte oficiais e BYOK (`connectors.ts`):** suporte isolado por ACL a `hackernews` (Algolia API), `arxiv` (Atom API com filtro de data antes do limite), `github_releases` (GitHub REST API), `reddit` (RSS oficial), `youtube` (Atom oficial de canal), `x_api` (X API v2 via `X_BEARER_TOKEN`) e `scrapecreators` (TikTok, Instagram e LinkedIn via `SCRAPECREATORS_API_KEY`). Todos passam pelo SSRF guard, mantêm política `summary_link` (sem texto integral nem transcrições) e nunca armazenam segredos no banco. Sem chave configurada no ambiente, conectores BYOK registram `auth_failed` sem efetuar chamadas de rede.
- **Alternativas descartadas:** acoplar o engine Python/Rust do `last30days-skill` (quebraria `ADR-0003`/`ADR-0011` e traria supply-chain externo); ler cookies de navegador ou usar o cliente GraphQL não oficial `bird-search` (contorna autenticação e viola `docs/09`); ranquear por curtidas/views sociais como verdade editorial (viola `docs/14`).
- **Migração:** `0004_intelligence_v2.up.sql` / `.down.sql` (estritamente aditiva e reversível).
- **Custos:** Radar 30d, sightings, memória interna e estado vazio honesto custam **zero** chamadas ao modelo; briefings semanal/mensal usam 1 chamada `period_briefing` com recibo idempotente; conectores BYOK ficam desligados por padrão até configuração explícita de chaves no ambiente e revisão `Q-02`.
- **Rollback:** `npm run db:rollback` reverte `0004_intelligence_v2`; pausar ou remover credenciais env desliga instantaneamente qualquer conector BYOK sem afetar leitura ou os 4 pilares.

## ADR-0020 — Ambiente DEV no Kubernetes da empresa (AKS)

**Status:** Aceita e no ar (2026-12-13, versão 1.0.0). Substitui a ADR-0018 (Vercel), cuja curadoria foi desligada no mesmo dia. Q-05 (hospedagem de produção) continua aberta.

**Contexto:** na Vercel (plano Hobby) a curadoria roda no máximo de hora em hora, por um cron que a Vercel não repete quando falha, dentro de uma função com teto de 300 s; os logs duram 1 h. O processo do worker com pg-boss (ADR-0011) não roda lá. A Optsolv publica seus sistemas internos num cluster AKS próprio, com build no Azure DevOps e imagens num Azure Container Registry, e o `AGENTS.md` pede Azure DevOps como destino operacional. Os ambientes de desenvolvimento ficam num namespace compartilhado, com cota, Pod Security `restricted`, NetworkPolicy e policies de admissão próprias.

**Decisão:**
- **Uma imagem, dois Deployments.** A mesma imagem (`Dockerfile`, não-root, `node:24-alpine`) roda a API, que serve o web compilado (`SERVE_WEB=true`), e o worker, com o pg-boss e o cron de 15 min (`INGEST_CRON`). O código é o mesmo em qualquer hospedagem: `PLATFORM=self`.
- **Migrações no deploy:** um initContainer roda `migrate.ts up` antes da API subir. Um advisory lock no `migrate.ts` serializa dois deploys simultâneos. As migrações continuam aditivas (voltar a imagem não desfaz migração).
- **Publicação por versão:** merge na `main` não publica. Uma tag `x.y.z` num commit da `main` dispara o pipeline YAML (lint, tipos, testes com Postgres descartável, build da imagem no registry, artefato com os manifestos), que recusa tag fora do formato ou fora da `main`. A imagem leva `<data.seq>-<x.y.z>`, e o `/healthz` responde a versão. Uma Release clássica aplica os manifestos e espera o rollout. É o mesmo modelo das outras aplicações da empresa.
- **Namespace compartilhado:** prioridade baixa obrigatória, UID numérico, sem privilégio, raiz somente leitura, sem token da API do Kubernetes, `terminationGracePeriodSeconds` ≤ 30. Exposição por `Ingress` padrão com o Traefik do cluster e HTTPS: `https://opt-news-dev.optsolv.com.br`.
- **Cota:** o namespace inteiro tem reserva (requests) de CPU e memória zero e um teto de limites para todos os sistemas juntos. O Opt News declara requests `0` e os limits definidos pelo administrador do cluster (API 100m/128Mi, worker 100m/192Mi, migração 250m/128Mi), com `--max-old-space-size` abaixo do limite de memória. A estratégia é `Recreate` e `revisionHistoryLimit: 3`, regras do namespace (atualizado em 14/12/2026).
- **Configuração:** o ConfigMap tem só valores não sensíveis. Banco, IDs do Entra, segredos e chaves BYOK vão para um Secret criado do `.env` local por script, sem passar pelo Git nem pelo Azure DevOps.
- **Modelo real:** `MODEL_PROVIDER=foundry`. O teto `MODEL_DAILY_CALL_LIMIT` continua valendo, e os recibos idempotentes (`content.model_receipts`) evitam chamada repetida.
- **Ambiente "como produção":** `NODE_ENV=production`, então valem as travas do `config.ts`: login Entra obrigatório, `WEB_ORIGIN` https e banco com `sslmode=verify-full`. O banco é o mesmo da ADR-0016.
- **Conexões:** o pg-boss usa 2 conexões (antes, o padrão de 10). API 10 + worker 4 + pg-boss 2 ficam dentro do limite de 40 do papel.
- **Keep-alive:** o Fastify mantém conexões ociosas por 95 s (o padrão é 72 s), acima dos 90 s em que o Traefik as reaproveita, para evitar 502 esporádico.
- **Infraestrutura fora do repositório público:** os manifestos, o pipeline e o guia de operação ficam em `devops/`, só no repositório interno do Azure DevOps. A cópia pública no GitHub recebe o resto.

**Riscos e limites:**
- O namespace é compartilhado e sem reserva de CPU e memória: sob pressão do nó, os pods do `dev` (prioridade baixa) são os primeiros a sair.
- Deploy com `Recreate` deixa o site alguns segundos fora do ar.
- Namespace compartilhado: quem o administra consegue ler o Secret. Para produção, namespace próprio e segredo em Key Vault.
- O IP do cliente que chega à API depende de como o LoadBalancer do Traefik repassa o tráfego. Se for o IP do nó, visitantes anônimos dividem o mesmo limite de requisições (membros logados contam por conta).

**Alternativas descartadas:**
- Continuar só na Vercel: cron limitado, sem worker de verdade e fora do Azure DevOps.
- Namespace próprio: o administrador concentra os ambientes de dev num só.
- Release em YAML (stage de deploy no mesmo pipeline): mais "como código", mas foge do padrão que a equipe opera nas outras aplicações.
- Migração como Job separado: mais um objeto e mais cota; o initContainer já bloqueia a subida quando a migração falha.

**Rollback:** Redeploy de um release anterior na Release do Azure DevOps (detalhes em `devops/README.md`, no repositório interno).

## ADR-0021 — Código em alta: GitHub Trending curado com histórico e dossiês de IA

- **Status:** Accepted (2026-12-13). Estende `ADR-0003`, `ADR-0011`, `ADR-0013` e `ADR-0019` preservando integralmente `ADR-0008` (`summary_link`) e os quatro pilares do Opt News.
- **Contexto:** times de engenharia acompanham `https://github.com/trending` diariamente para descobrir bibliotecas, agentes e ferramentas em ascensão, mas a página original é efêmera (sem histórico de dias anteriores), traz descrições curtas em inglês cheias de jargão e não conecta descobertas a discussões, meetups ou experimentos da Optsolv.
- **Decisão:**
  1. **Coleta protegida sem dependências novas (`github-trending.ts`):** parser HTML puro sobre `<article class="Box-row">` de `github.com/trending?since=daily|weekly|monthly` passando por `guardedFetch` (proteção SSRF na conexão, limite de tamanho, `Retry-After` e erro tipado `SchemaDriftError` caso o layout mude e retorne 0 repositórios). Também exposto como tipo de fonte `github_trending` no conector oficial (`connectors.ts`).
  2. **Política `summary_link` estrita (`ADR-0008`):** jamais baixa nem armazena README integral de terceiros; persiste apenas metadados públicos do ranking (nome canônico, descrição curta de 1 linha, linguagem, cor, estrelas totais e no período, forks, licença quando disponível e contribuidores públicos).
  3. **Histórico persistido e sinal de persistência:** tabelas aditivas `content.trending_repos`, `content.trending_snapshots` e `content.trending_editions` (`0005_github_trending`) preservam edições datadas no calendário de São Paulo, permitindo navegar no histórico, calcular variação de ranking (`rankDelta`, `Novo`) e destacar repositórios persistentes em múltiplos dias (sinal vs. pico de 1 dia).
  4. **Dossiê técnico em pt-BR com recibos e separação fato vs. IA:** novas tarefas `repo_brief` (saída estruturada: síntese, o que faz, por que está em alta, onde aplicar, boas práticas e cuidados) e `trending_digest` (panorama da edição validado por `grounded()`) rodam com `<conteudo_nao_confiavel>`, recibos idempotentes e teto diário no worker — nunca na requisição de leitura do usuário. Em dev/CI, o provedor simulado determinístico opera com custo zero e sem rede.
  5. **Ponte para os 4 pilares (`/trending`):** cada repositório exibe separadamente a descrição original do GitHub e o dossiê marcado com `IA`, mostra vínculo automático caso já exista notícia publicada no Opt News (por `canonical_url` com ACL), cruza temas com a Memória da Optsolv (`findRelatedInternal`, custo zero) e oferece ações diretas para indicar para Notícias (`N-11`), propor meetup pré-preenchido (`M-01`), registrar insight (`K-01`) ou copiar boletim em Markdown.
- **Alternativas descartadas:** depender de scrapers externos/APIs não oficiais de terceiros (risco de disponibilidade e governança); armazenar READMEs inteiros para resumir (viola `ADR-0008`); chamar LLM sob demanda ao abrir a tela (viola `docs/03-arquitetura.md` e eleva latência/custo).
- **Migração:** `0005_github_trending.up.sql` / `.down.sql` (estritamente aditiva e reversível).
- **Custos:** leituras em `/api/v1/trending` custam zero chamadas ao modelo; cada repositório novo consome no máximo 1 chamada `repo_brief` com recibo reutilizado enquanto os metadados não mudarem, e cada edição consome 1 chamada `trending_digest`. Coleta sob demanda via `POST /api/v1/trending/collect` (restrita a `moderate`) não realiza chamadas pagas com provedor externo (`dailyLimit: 0` quando `foundry`).
- **Rollback:** `npm run db:rollback` reverte `0005_github_trending` preservando fontes caso ainda possuam itens em `raw_items`.

## ADR-0022 — Coleta limitada, custo por tentativa e evidência por afirmação

**Estado** — Implementado localmente em 27/12/2026. Requisitos N-01, N-02, N-03, N-06, N-07, X-03, X-04, X-05, X-06 e X-08. Preserva as decisões 0003, 0008, 0013 e 0019.

**Contexto.** Dez páginas sem data conseguiam bloquear a décima primeira. Uma URL encontrada em dois feeds antes da publicação perdia a segunda descoberta. Conferir nomes e números no conjunto inteiro permitia atribuir a uma empresa o percentual de outra. A contagem de recibos não distinguia novas tentativas HTTP. Foram estudados [AIHOT](https://github.com/KKKKhazix/AIHOT/tree/fe1cbea25cb92106a0850d2481a4c79369d13aa7), [Horizon](https://github.com/Thysrael/Horizon/tree/c2b00e9049d86de8f06fce1f3ee86fb4183ff851) e [last30days](https://github.com/mvanhorn/last30days-skill/tree/d95277f2d684b4004383158cd71772e82dfd5cdb). As adaptações mantêm o worker próprio, PostgreSQL e processos atuais.

### Decisões

- **P0.** Cada listagem salva o cursor e as falhas por URL. Até dez novas páginas por passagem, espera inicial de cinco minutos que dobra até um dia, respeitando prazos maiores pedidos pelo servidor. O cursor avança depois da persistência. Uma descoberta adicional da URL canônica fica vinculada ao item bruto e aparece no detalhe publicado. Espelhos não aumentam o número de fontes do acontecimento. O valor legado `corroborated` significa cobertura por fontes distintas. Independência editorial exige verificação adicional.
- **P0.** Cada afirmação do briefing aponta para um item da edição. Nomes e números são verificados contra o trecho fornecido para aquele item. Referências inválidas são descartadas. As citações ficam em `content.briefings.meta.citations`, sem ampliar os campos públicos. O teste lexical não assegura que a interpretação está correta. A retirada de uma notícia continua removendo o panorama da leitura. Edições antigas só recebem essas referências ao serem regeneradas.
- **P0.** O banco reserva a chamada lógica e cada tentativa HTTP antes do envio. Uma transação curta serializa o orçamento, sem bloquear o banco durante a chamada. Uma resposta 429 permite novas tentativas contabilizadas. Interrupções, HTTP 408 e 5xx geram resultado desconhecido. Há uma única nova tentativa automática após 30 minutos e uma segunda incerteza exige conferência de cobrança. A auditoria cobre liberações automáticas e manuais.
- **P1.** A coleta agendada inicia até três fontes simultâneas, uma por hostname configurado em cada execução. Grava os itens na ordem de início. O limite não coordena execuções manuais ou destinos de redirecionamentos distintos. O log `content.ingest done` inclui `collection` com tentativas, falhas, resultados parciais, fontes vazias, respostas 304, itens adicionados, duplicatas e fontes adiadas. O Radar e os briefings preparam os tokens uma vez por candidato e atualizam as semelhanças somente em relação à última escolha.
- **P1.** A opção de administração `config.adaptiveCadence` começa desligada. RSS e listagens fora do nível T1 podem triplicar o intervalo após 14 dias sem novidades, limitado a 24 horas, e passar para uma vez por dia aos 30 dias. O intervalo manual continua sendo o mínimo. Uma falha não conta como silêncio e atividade restaura a frequência normal. [Desktop](evidencias/cadencia-1440.png) e [celular](evidencias/cadencia-390.png).
- **P2.** A mesma chamada de redação pode extrair organização, produto, ação, versão e data. Os campos literais precisam aparecer no material. A busca intercala candidatos por entidades e por texto. Dois lançamentos do mesmo produto com versões incompatíveis ficam separados. Um lançamento com organização, produto, versão, data explícita e título coincidentes pode ser agrupado diretamente. Os demais casos usam o modelo, com limite de cinco candidatos. As decisões ficam registradas. Correções publicadas voltam ao agrupamento e até dez pendências anteriores são retomadas por ciclo.
- **P2 e P3.** A dupla avaliação continua obrigatória. Nas 16 fixtures com notas válidas, a faixa de ±12 eliminaria cinco das 32 avaliações e publicaria o rumor de notas 88 e 40. A compactação INT8 preservou 99,38% dos cinco vizinhos mais próximos em 32 consultas sobre 256 vetores sintéticos de dimensão 256. Os bytes brutos caíram de 262.144 para 65.536. Isso mede fidelidade numérica. A adoção de embeddings depende de relevância em português, latência, custo e autorização de dados. Nenhum provedor vetorial foi habilitado.

### Operação, validação e reversão

Aplicar 0006 a 0009 com `npm run db:migrate` antes de atualizar o worker e a API. A migração 0006 só consegue reconstruir a última atividade conhecida de cada recibo anterior. O teto diário permanece em 500, conforme o dia do banco. Limites em janelas móveis de um minuto e uma hora são opcionais. O worker deixa de iniciar trabalho de ingestão após `INGEST_WORK_BUDGET_SECONDS` (720 por padrão), conclui o trabalho em andamento e atualiza os briefings. O prazo não interrompe chamadas em andamento nem reserva cota financeira.

Para conferir uma quarentena, consultar os recibos com estado `unknown` e `auto_released_at` preenchido, verificar a cobrança com o provedor e registrar o motivo sem dados sensíveis. O comando em [release-receipt.ts](../tools/release-receipt.ts) requer acesso operacional ao banco por `DATABASE_URL` e o identificador de um administrador ativo. O identificador é informado pelo operador. A auditoria também grava o usuário da sessão do banco. O comando libera uma tentativa futura, que pode gerar custo.

```text
node tools/release-receipt.ts --key <chave> --operator <uuid-admin> --billing charged|not-charged --reason "<motivo>"
```

Validação local em PostgreSQL 17 isolado, com dados sintéticos. Executar `npm test`, `npm run eval:intelligence`, `npm run lint`, `npm run typecheck`, `npm run build` e `npm run smoke` com a SPA servida. O contrato OpenAPI incorpora apenas o novo campo opcional da fonte. Os novos casos estão em `receipts.test.ts`, `collection-concurrency.test.ts`, `listing-cadence.test.ts`, `fact-grouping.test.ts` e `ingest.test.ts`.

Para reverter, parar os workers, reconciliar chamadas pendentes ou desconhecidas, salvar uma cópia do banco e da auditoria, reverter a aplicação e aplicar `npm run db:rollback` quatro vezes em janela controlada. A reversão remove fatos, pendências, descobertas brutas, cursores e tentativas. Recibos desconhecidos voltam a pendentes, com risco de cobrança repetida se o worker antigo for iniciado antes da conferência.

### Evidência local de 27/12/2026

| Verificação | Resultado |
|---|---|
| `npm test` | 186 de 186, incluindo reversão e reaplicação das migrações, corridas de recibos, espera por domínio e revisão de fatos |
| `npm run eval:intelligence` | 8 de 8, incluindo 7 afirmações sintéticas e os dois experimentos |
| `npm run typecheck` e `git diff --check` | Aprovados |
| `npm run lint` | Saída 0 com aviso de supressão ociosa e informe de configuração obsoleta. Estado local do OMX excluído da varredura |
| `npm run build` | Aprovado com aviso de fragmentos maiores que 500 kB |
| `npm run smoke` | 11 verificações passaram com a SPA compilada, incluindo login simulado e Radar |
| Administração | Salvamento HTTP 200 com persistência após recarregar. Sem excesso de largura em 390 e 1440 px |

Os testes usaram PostgreSQL 17 descartável e modelos simulados. Não houve chamada paga, alteração de banco compartilhado ou publicação. Custos reais, qualidade em corpus rotulado e latência do ambiente publicado permanecem sem medição.
