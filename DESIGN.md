# Opt News — sistema visual (identidade Optsolv)

> Fonte de verdade do visual do `apps/web`. Tokens em `apps/web/src/index.css`; componentes shadcn/ui em
> `apps/web/src/components/ui`; blocos do app em `apps/web/src/ui.tsx`. Superfície **Operate/Read**: um app de trabalho
> com leitura editorial — quem usa precisa saber onde tudo está antes de notar o estilo.

## Fontes da marca

A marca vem de `docs/marca/`: `optsolv_brand_system_master.md` (regras), `optsolv_brand_system_v1.json` (tokens),
`optsolv_brand_assets_manifest.json` (ativos) e `sobre-optsolv.json` (posicionamento e voz; interno, fora do repositório público). Ordem quando houver
conflito: ativo oficial → valor oficial de cor/tipografia → regra do Brand System → este documento. Regras marcadas
como **operacionais** no Brand System (proporção de cor, área livre, tamanhos mínimos) são provisórias da Optsolv,
não da agência. Este app não inventa cores, fontes, slogans ou símbolos: tons extras abaixo (fundos, estados, modo
escuro) são de interface e ficam marcados como tal.

## Identidade

- **Logo:** vetores oficiais (`Optsolv_Logo_RGB.pdf`) em `src/components/brand/optsolv.tsx`, sempre em
  `currentColor`: `OptsolvSymbol`, `OptsolvWordmark` e `OptsolvTagline` (horizontal com a assinatura). Fundo claro:
  versão laranja ou preta. Fundo escuro: versão **claro quente** (`text-warm-light`) ou branca para o logo completo;
  o símbolo isolado fica laranja em toda a interface (navegação e favicon), para um único padrão de marca. Mínimos: símbolo 24px,
  logo 120px, logo com assinatura 240px. Sem sombra, contorno, distorção ou recoloração.
- **Assinatura "tecnologia que impulsiona":** só como parte do logo oficial (`OptsolvTagline`); nunca redigitada.
- **Produto:** "Opt News" em Public Sans Bold, ao lado do símbolo (laranja, igual em toda a interface).
- **Movimento-assinatura:** o chevron do símbolo. A cadeia notícia → pauta → meetup → insight é desenhada com
  chevrons (`ChevronTrail`, exportado como `Trail` em `ui.tsx`); ao chegar, um impulso laranja percorre a cadeia.
- **Cadeia viva:** na notícia, "Caminho desta notícia" (`ValueChain`, `components/value-chain.tsx`) é o primeiro
  painel do trilho: as quatro etapas com o estado real (concluída: chevron laranja; em andamento: pulsa ao chegar;
  ainda não: tracejada) e, sob cada etapa, o que está ligado a ela (as pautas com estado e votos, os insights). O
  impulso laranja desce pelos conectores alcançados. Abaixo de 1280px, uma faixa de uma linha (`ChainStrip`) logo
  após as ações leva ao painel completo. A cadeia nunca fica entre o título e o resumo: a leitura vem primeiro. "Meetup" só diz "pauta selecionada":
  o detalhe da notícia não traz sessões, então a cadeia nunca afirma que um encontro aconteceu.
- **Grafismos oficiais:** no máximo um por tela, discreto (hoje só no painel do login, `public/brand/`).
- **Capa do Início:** a notícia de maior nota em tamanho de manchete (até 44px) numa superfície larga, com o campo de
  pontos do símbolo (`ChevronField`, carregado só aqui e no login) numa coluna ao lado, nunca sob o
  texto; some abaixo de 1024px. Ícones de
  interface são lucide; os ícones oficiais (PNG com fundo branco) não entram no app nem se misturam com lucide.

## Cor

Semântica da marca: **laranja = negócio, ação, decisão, resultado**; **roxo = tecnologia, IA, dados**; grafite e
preto = estrutura e texto; tons suaves = apoio. Proporção (regra operacional): 70–85% neutro, 10–20% de uma ênfase,
até 10% de apoio; laranja vivo e roxo vivo nunca competem na mesma região.

| Papel | Token (classe) | Claro | Escuro | Origem | Uso |
|---|---|---|---|---|---|
| Sinal de marca | `bg-brand` / `text-brand` | #FF4800 | #FF4800 | oficial (laranja vivo) | símbolo, ícone ativo, foco, seleção, chevrons, dados. **Nunca leva texto** |
| Ação preenchida | `bg-primary` / `text-primary-foreground` | #B22D09 / #FFFFFF | #C73D1B / #FFFFFF | oficial (laranja escuro) | botão principal e superfícies laranja com texto (6,4:1 e 5,1:1) |
| Texto laranja | `text-brand-text` | #B22D09 | #FF855A | oficial (laranja escuro / pêssego) | links e texto laranja (≥5,6:1) |
| Profundidade | `bg-depth` / `text-depth-foreground` | #271284 / #F1F1E3 | idem | oficial (roxo escuro / claro quente) | campo de conteúdo feito por IA (panorama do dia), 12:1 |
| IA | `text-ai` / `bg-ai-soft` | #743DFF / #EFE9FF | #A588FF / #231B3D | oficial (roxo vivo / lavanda) + fundo de interface | **só** para marcar texto gerado por máquina |
| Navegação | `bg-sidebar` | #353030 | #0F0C0C | oficial (grafite) / interface | barra lateral |
| Logo em fundo escuro | `text-warm-light` | #F1F1E3 | #F1F1E3 | oficial (claro quente) | logo completo com assinatura no login |
| Realce suave | `bg-brand-soft` | #FFE8DC | #33190D | interface | seleção, hover de destaque, badge `brand` |
| Fundo / superfície | `bg-background` / `bg-card` / `bg-popover` | #FAF8F5 / #FFFFFF / #FFFFFF | #141010 / #1C1717 / #221C1C (grafite quente em três profundidades, nunca preto puro) | interface | tela, superfícies elevadas, sobreposições |
| Texto | `text-foreground` / `text-muted-foreground` | #1B1514 / #66594F | #F1ECE7 / #A89B94 | interface | corpo, metadados (≥5,7:1) |
| Gráficos | `chart-1..5` | #FF4800 #743DFF #9E8477 #FF855A #271284 | idem | oficial | séries |
| Estados | `success`, `warning`, `destructive` | | | interface | só onde carregam significado |

**Regra do laranja:** é a cor de ação, por isso aparece em pontos com função, nunca como parede (nem como texto de
categoria, contagem de votos ou número de nota: esses são neutros; a nota leva laranja só na barrinha): no máximo **um**
botão primário por região, item ativo da navegação, foco, seleção e marcas de dado. Nada de barra lateral laranja,
seção inteira laranja ou texto branco sobre laranja. O panorama do dia é texto de IA, por isso fica no roxo escuro, e
seu único laranja é a ação "Ler o briefing completo". Em gráficos, as etapas ficam neutras e o laranja marca só o
resultado (no funil da curadoria, "Publicados"). Abas, seletores e botões de alternância ativos são neutros e sólidos (`SELECTED` em `ui.tsx`: `bg-foreground`); em filas de cartões as ações de decisão também ficam neutras (um laranja preenchido por região).

## Tipografia

Famílias oficiais, auto-hospedadas via Fontsource: **Public Sans** para tudo (400 corpo, 600 subtítulo e ênfase,
700 títulos e números-chave) e **Roboto Mono** com moderação, só para rótulos curtos e microdados: pontuação
editorial, versões de política/modelo, atalhos de teclado. Nunca mono em parágrafo. Fallback: Arial, Helvetica.
- Título de página: 32–44px, bold, tracking −0.035em, entra focando (desfoque de 8px a nítido, `data-title`). Manchete de notícia (detalhe): 36–44px, bold, −0.03em.
- Títulos de seção: 16px semibold. Corpo: 15–16px, leading 1.55, medida ≤ 70ch. Metadados: 12–13px.
- Sem rótulos minúsculos em caixa alta espaçada, sem eyebrow acima de título.
- Números: `tabular` (`font-variant-numeric: tabular-nums`) em contagens, notas e datas lado a lado.

## Componentes

shadcn/ui (Radix, estilo nova). Regras: `Button` com `data-icon` nos ícones; formulários com `FieldGroup` +
`Field` + `FieldLabel` + `FieldDescription`/`FieldError`; `Select` com `SelectGroup`; opções 2–7 em `ToggleGroup`;
avisos com `Alert`; vazio com `Empty`; carregamento com o esqueleto no formato do conteúdo (`Loading`/`Async` com `shape`: `rows`, `cards`, `article`,
`comments`; `lines` só para blocos pequenos); estados com `Badge`; `gap-*` em vez de
`space-*`; `size-*`; sem `dark:` manual (tokens já trocam de tema); classes condicionais com `cn()`.
Controles têm a altura do botão (36px: `Input`, `Select`, `InputGroup`, `Toggle`, abas). `CommandDialog` envolve o
conteúdo em `Command`. Textos de leitor de tela dos componentes estão em pt-BR ("Fechar", "Carregando").

Código de terceiros (`components/ui`, `components/charts`, `components/kokonutui`, `SplitText`, `CountUp`,
`styles/shadcn-base.css`) fica perto do original para facilitar atualização: o Biome não o formata e desliga só
regras de estilo e a11y que o upstream contraria (override em `biome.json`); `noExplicitAny` e
`noDangerouslySetInnerHtml` continuam valendo.

Blocos do app (`src/ui.tsx`): `Page` (título, subtítulo, ações, trilho lateral ≥1280px), `Section`, `Async`
(erro/carregando/vazio), `Pill` (Badge semântico), `AiTag`, `ProblemNote` (erro de ação, 409 com recarregar),
`Notice`, `Empty`, `Trail` (assinatura), `Facts`/`Fact`, `Time`, `ExternalLink`.

### Ícones e interação (DEC-002, X-07)

O desenho segue Lucide. Em `src/components/animate-ui/icons.tsx`, os gestos do
[Animate UI](https://animate-ui.com/docs/icons/get-started) foram adaptados para o ritmo do Opt News.
O mesmo componente desenha o destino na lateral, na barra inferior e na busca rápida.

| Uso | Comportamento |
| --- | --- |
| Navegação | Ícones de 20 px em linhas de 40 px na lateral e de 56 px na barra inferior. A agulha da bússola gira, o calendário preenche as datas e o livro revela o texto. A rota ativa mantém uma marca visível em repouso. |
| Busca, criação e avanço | `MotionButton` compõe o `Button` do shadcn. A lupa se desloca, o sinal de mais gira e a seta avança. O botão controla o gesto em toda a sua área. |
| Leitura e teclado | Metadados, resultados da busca e marcadores de IA ficam estáticos. O voto e a troca de tema mantêm o próprio movimento. Escape devolve o foco à origem da busca. Ao mudar de página, o foco vai para o conteúdo. |

Use `IconMotion` no controle que recebe o ponteiro e `tap` nas ações móveis. A animação termina em até
280 ms e respeita movimento reduzido. Preserve o rótulo do controle, `aria-hidden` no SVG decorativo e
`data-icon` nos botões. Ao incluir um destino, confira também a barra recolhida, o foco visível e os cinco
rótulos da barra inferior em 320 px. O registro `@animate-ui` está em `components.json`. Créditos em `NOTICE`.

Superfícies: uma elevação só, a utilidade `surface` (`bg-card` + aresta de 1px + sombra curta com deslocamento,
tokens `--elev-1`; `--elev-2` é o estado erguido; no escuro a aresta ganha um fio de luz no topo). `Card` do shadcn já
usa essa elevação. Raio 16px (`rounded-2xl`) em painéis e cartões, 24px (`rounded-3xl`) só na capa do Início e no
panorama. Blocos do trilho lateral (`Page` com `rail`, `[data-rail]`) viram painéis sozinhos. Nunca superfície dentro
de superfície; sem grade de cartões iguais com ícone em círculo colorido; sem texto em gradiente, sem emoji.

## Luz

O app é "rico com função": a profundidade vem de luz, não de enfeite. Três usos, todos nas cores da marca e com sua
semântica (laranja = ação, roxo = IA):
- **Luz ambiente:** o topo de cada página é banhado por laranja à esquerda e roxo à direita (`#conteudo::before`,
  força `--ambient`: 7% no claro, 11% no escuro, some em 460px). Nunca move um par de contraste.
- **Luz do ponteiro (spotlight):** `data-spotlight` em superfícies interativas faz uma poça de luz seguir o ponteiro
  fino e acende a aresta perto dele (`src/spotlight.ts`, um ouvinte só, variáveis no elemento sob o ponteiro).
  `data-spotlight="fill"` só a poça (linhas de lista: notícias, insights, busca); `data-spotlight="ai"` em roxo.
  Só em `(hover: hover) and (pointer: fine)`; nunca em bloco que não seja clicável.
- **Campo de IA:** o panorama (roxo profundo) tem a `aurora`, duas poças roxas que derivam devagar atrás do texto;
  parada sob movimento reduzido. A caixa "Por que foi selecionada" é roxa clara com aresta roxa (texto de máquina).
- **Vidro só com função:** o cabeçalho do app e a barra de filtros fixa de Explorar ficam translúcidos com desfoque,
  porque o conteúdo rola por baixo deles. Em nenhum outro lugar.
- **Botão principal:** gradiente vertical curto do laranja escuro para ele mesmo 10% mais escuro (o topo nunca fica
  mais claro que `--primary`, para manter 5,1:1 com o branco), fio de luz interno e sombra **neutra** curta (nada de
  brilho laranja). Desabilitado vira neutro (`bg-muted`), sem sombra. Pressionar encolhe para 0,97 (todos os botões).
- **Carregamento:** os esqueletos têm um brilho que passa (`.shimmer`), desligado sob movimento reduzido.

## Movimento

Uma gramática, uma função por ferramenta, tudo reduzido sob `prefers-reduced-motion` (`MotionConfig
reducedMotion="user"` na raiz, `reducedMotion()` em `src/motion.ts` e `@media (prefers-reduced-motion: no-preference)`
no CSS). Conteúdo sempre visível por padrão: animação só descreve de onde o elemento vem. Curva única expo-out
(`--ease-out-expo` / `EASE_OUT`); nunca `transition: all`, nunca elástico. Regra anticonflito: **um motor por
elemento**. CSS e Web Animations movem pelas propriedades independentes `translate`/`scale`; GSAP e motion movem por
`transform`. Quando duas coisas precisam mover o mesmo bloco (chegada e ímã), cada uma ganha seu invólucro.
- **CSS (`index.css`):** chegada da página (`data-reveal`: 8px, 500ms, cascata de 50ms entre irmãos via
  `sibling-index()`, teto de 300ms; roda quando o bloco monta, inclusive depois que os dados chegam, e nunca se
  repete); linhas de notícia que sobem com a rolagem (`data-row-in`, `animation-timeline: view()`; sem suporte, só
  aparecem); trilho de leitura laranja sob o cabeçalho nas páginas de leitura (notícia, acontecimento, briefing,
  meetup, insight; `animation-timeline: scroll(root)`, vazio quando a página não rola); estados declarativos (persona
  escolhida no login).
- **Web Animations (`el.animate`):** retornos curtos de controle: comentário novo, símbolo do estado vazio.
- **motion:** indicador ativo da navegação (`layoutId`), contador de votos que rola o dígito na direção da mudança
  (`RollingNumber`), ícone do botão de tema que gira entre sol e lua, `CountUp` (React Bits), `SmoothTab` (Kokonut
  UI) e `FunnelChart` (bklit).
- **GSAP:** coreografia de rolagem: impulso nos chevrons (`Trail`), SplitText do panorama e das legendas da
  apresentação, marca d'água do símbolo no panorama, botões que inclinam para o ponteiro (`useMagnetic`, só na
  apresentação).
- **Lenis:** rolagem suave do documento, movida pelo ticker do GSAP (um só laço de quadros com o ScrollTrigger),
  parada enquanto um modal trava a rolagem e realinhada (medida de novo) à posição do `ScrollRestoration` a cada rota.
- **Entre páginas (View Transitions, `src/link.tsx`):** todo `Link`/`NavLink` interno navega como transição. A moldura
  (barra lateral, cabeçalho) fica parada; a página antiga some em 140ms sobre a nova, cujos blocos fazem a própria
  chegada; a manchete da notícia aberta vira o título da página dela (`vt-story-title`, 380ms). Os `loader`s das
  rotas (`main.tsx`) pré-buscam os dados da página (`prime`/`settle` em `api.ts`, até 1,2s), então a página monta com
  conteúdo: a transição tem o que transformar e voltar cai na altura real da página.
- **Tema padrão:** escuro na primeira visita (vitrine da luz); "Seguir o sistema" fica salvo explicitamente. A
  `theme-color` acompanha o tema aplicado.
- **Troca de tema (momento-assinatura):** View Transition em que o tema novo entra da esquerda para a direita atrás
  de uma frente em chevron (`clip-path`, 700ms, classe `theme-sweep`). Disparada pelo botão sol/lua do cabeçalho ou
  pelo menu do usuário (que mantém "Seguir o sistema"). Sem suporte ou com movimento reduzido, troca na hora.
- **Becos sem saída (404, erro de exibição):** o símbolo oficial é revelado pela mesma frente em chevron
  (`symbol-reveal`), ao lado do título e das saídas. É o único grafismo dessas telas.

## Superfícies de apresentação

A apresentação (`/sobre`, pública) e o login (`/entrar`) são as telas de marca do produto; o resto do app é
superfície de trabalho. A apresentação é a jornada de uma notícia e tem regras próprias mais abaixo. Regras do
login:
- **Um grafismo protagonista:** o campo de pontos do símbolo (`components/chevron-field.tsx`; three.js só é carregado
  ali, na capa do Início e na apresentação). É o desenho oficial amostrado em pontos laranja sobre o grafite: condensa ao chegar,
  respira e cede ao ponteiro. Não é um símbolo novo (Brand System §7) e nunca leva texto por cima. Sob
  `prefers-reduced-motion` fica montado e parado; sem WebGL, entra o SVG do símbolo.
- **Fundo escuro forçado** (classe `dark`) no painel da marca, porque é o chão do logo em claro quente. O
  formulário segue o tema do app.
- **Tipografia maior:** nome do produto 40–60px no painel, mesmo tracking do app. Sem eyebrow, sem caixa alta, sem
  texto em gradiente.
- **Movimento:** a persona escolhida avança e as outras recuam enquanto a sessão abre (transição CSS do estado);
  desligado sob movimento reduzido. "Conhecer o Opt News" leva à apresentação.
- **Números (login e apresentação):** só propriedades do sistema (2 notas, 72 h, 1 fonte por notícia), nunca
  resultados ou métricas.

### A apresentação: a jornada de uma notícia (`/sobre`)

É a página de apresentação do produto, pública: é onde chega quem abre `/` sem sessão (endereços internos e a
saída da conta vão para o login) e para onde o login aponta. Substituiu a landing de seções (herói,
pilares, pipeline, números): o que aquela página dizia em blocos, esta mostra acontecendo. `/jornada`, o endereço
em que a jornada estreou, redireciona para `/sobre`. É a única superfície de **experiência** do produto: o
visitante está dentro da obra. Um plano-sequência em three.js, sempre sobre grafite (classe `dark`), em que **um só
corpo de pontos** é a notícia e a rolagem leva a câmera por sete atos: ruído → coleta → duas notas → redação →
curadoria → cadeia → símbolo. Código em `src/pages/journey.tsx` (legendas, HUD, coreografia) e `src/journey/`
(`stage.ts` o palco, `shaders.ts`, `formations.ts` as sete figuras, `svg-path.ts` a arte oficial como geometria,
`chapters.ts` o texto). No fim, um só chamado: "Entrar" (ou "Abrir o Opt News" para quem já tem sessão).

- **Um corpo, sete figuras.** 44 mil pontos (28 mil ou 16 mil em aparelhos mais modestos) com o mesmo índice em todas
  as figuras; o shader leva cada ponto de uma figura à seguinte no seu próprio compasso, pelo fluxo, e por isso a
  figura se desfaz e condensa em vez de deslizar. As figuras são geradas por semente (`formations.ts`, com teste).
- **Cor com a semântica da marca, mais estrita que no app.** Claro quente é a notícia crua; laranja vivo é o que o
  sistema selecionou ou alguém decidiu; **roxo só aparece enquanto a máquina escreve** (o ato da redação inteiro,
  fundo incluído) e na marca de IA da notícia no ato da curadoria. Fora disso a luz ambiente é laranja à esquerda e
  neutra à direita: aqui não vale a luz roxa do app, porque a própria legenda afirma que o roxo é só da IA.
- **Arte oficial, nunca redesenhada.** O símbolo final e os chevrons da cadeia são os caminhos de
  `components/brand/optsolv.tsx` amostrados em pontos; o trilho sob a rota são os mesmos chevrons extrudados. Nenhum
  símbolo novo, nenhum texto sobre o símbolo.
- **Sólidos:** só dois. O trilho de chevrons (grafite sempre um tom acima do chão, quase invisível em repouso; aquece
  em laranja sob o corpo enquanto o leitor viaja, some com a distância e sai de cena sob a máquina) e o núcleo do
  modelo no ato da redação (corpo escuro, aresta roxa, linhas de texto).
- **Legendas, não seções.** Cada ato é um `<section>` alto com um quadro fixo (`sticky`); o texto é HTML real (h1 no
  primeiro ato, h2 nos demais), sem painel atrás: o palco recebe o retângulo da legenda visível e **os próprios
  pontos recuam ali**, com borda suave (`uVeil` em `shaders.ts`), o que mantém o contraste acima de 4,5:1 sem
  desenhar caixa nenhuma; em telas estreitas, onde a legenda ocupa a base, um véu de grafite também sobe da borda
  inferior (`.journey-caption`). As legendas dos outros atos continuam na árvore de acessibilidade (só a opacidade
  muda); se o foco do teclado cai num controle de um ato fora da tela, a página leva o leitor até ele na hora. A
  legenda chega quando a figura assentou (título linha a linha por trás de máscara, o resto em cascata) e sai
  antes do corpo viajar: o trecho de transição fica sem texto, de propósito. O título do
  ato da IA é digitado (ScrambleText) e mantém o `aria-label` com o texto final. Título 44–84px, títulos dos atos
  32–52px. Em telas largas a figura alterna de lado e a legenda fica do outro; em telas estreitas a figura sobe e a
  legenda ocupa a base (a cadeia vira coluna).
- **Orientação:** a própria cadeia. Sete chevrons na borda inferior (≥1024px) sobre um véu como o do topo, o ato
  atual em laranja, cada um um botão que leva ao ato; no celular, o contador "3 / 7" no topo. O trilho de leitura laranja do app marca o avanço.
- **Interação-assinatura:** no ato da curadoria o visitante decide. A notícia chega sem laranja nenhum; Publicar
  (botão ou P) manda um anel pelo corpo e **deixa a moldura e a marca da fonte em laranja** (laranja = decisão), e
  assim ela segue para a cadeia; Retirar (R) a desfaz, ela se recompõe e perde a marca. É demonstração e a tela diz
  isso; as teclas só valem com a legenda do ato visível. No ato da redação a marca de IA aparece como amostra
  ("no app, o que a máquina escreve leva esta marca"), sem rotular o texto da própria página, que é de gente. Na
  cadeia, os quatro nomes seguem os chevrons projetados da cena e acendem quando o impulso passa. O ponteiro fino
  afasta os pontos próximos e, na curadoria, inclina a notícia.
- **Lente:** profundidade de campo nos pontos, bloom, franja de cor que abre com a velocidade, vinheta e grão;
  mapeamento de tom neutro, para o laranja da marca não desviar.
- **Custo sob controle:** três orçamentos (pontos, teto de pixels, bloom, MSAA) escolhidos pelo aparelho; se a taxa
  cair abaixo de ~27 quadros por 2 s (um navegador limitado a 30 fica como está), o palco reduz resolução, depois
  pontos, depois o bloom; para se um degrau não trouxe ganho e nunca sobe de volta. Quadros retidos pelo navegador
  (janela coberta) não contam. O palco tem a altura grande da tela (`lvh`), então a barra de endereço do celular não
  o redimensiona no meio da rolagem. O laço para com a aba oculta; tudo é liberado ao sair, inclusive se a montagem
  falhar no meio.
- **Movimento reduzido:** página comum, um ato por tela, sem rolagem suave nem legendas animadas; o palco desenha
  **um quadro parado por ato** (cadeia já acesa) e some o botão de pausa. **Sem WebGL** (ou contexto perdido): fundo
  estático com o símbolo oficial e a cadeia como lista. Com movimento, o botão de pausa no topo para o que se move
  sozinho (deriva dos pontos, inclinação pelo ponteiro, a seta de rolagem; WCAG 2.2.2); o que o leitor move rolando
  continua.

## Ritmo de trabalho

- **Conferir com a fonte** (`source-check.tsx`, lógica em `support.ts`): no resumo de IA, um interruptor transforma
  cada frase num trecho selecionável; o trecho que a própria fonte publicou no feed (`StoryDetail.sourceExcerpt`,
  ≤800 caracteres, ADR-0008) aparece abaixo com as palavras que sustentam a frase realçadas em `brand-soft`, e as
  frases que a fonte quase não sustenta ganham fundo roxo proporcional ao que a IA acrescentou. É comparação de
  palavras, dito na própria tela; nunca um selo de verdade. Desligado por padrão.
- **Publicar na Curadoria espera** (`UndoButton`, `components/undo-button.tsx`): Publicar (botão ou tecla P) abre
  6 s em que o tempo restante se esvazia na borda do botão e a linha fica em `brand-soft`; P de novo ou "Desfazer"
  cancela; só ao fim o pedido vai ao servidor. J/K movem o foco de verdade para a linha (lida como "2 de 5" pelo
  leitor de tela). Sair da página com publicação pendente pede confirmação (`holdUnload`).

- **Votar é um impulso:** a seta do botão sobe e assenta (Web Animations); pautas abertas ficam ordenadas por votos
  e a que muda de posição desliza até o novo lugar (motion `layout`, mola curta).
- **Linha do tempo do acontecimento:** o fio laranja entre as coberturas se desenha com a rolagem e cada ponto acende
  quando sua cobertura chega (`.thread`, `animation-timeline: view()`).
- **Prévia de notícia:** links de notícia em debates e pautas abrem um cartão com fonte, nota e resumo ao repousar o
  ponteiro (`StoryPreview`, 350ms, busca só ao abrir). Toque não tem prévia: o link abre a notícia.
- **Modo leitura:** na notícia, uma coluna central de 42rem, resumo em 21px e trilho oculto. O atalho
  `#caminho` revela o contexto abaixo da discussão sem apagar a preferência de leitura. Nas telas estreitas,
  a faixa da notícia mantém os quatro nomes completos sob os respectivos chevrons.
- **Explorar por dia:** em "Recentes" o feed é agrupado pelo dia de São Paulo ("Hoje", "Ontem", "Segunda-feira, 2 de
  novembro"), com o cabeçalho do dia fixo e opaco logo abaixo da barra de filtros (altura medida, `--filters-h`).
  Em "Relevância" não há grupos. A barra acompanha a largura da página. No celular o campo, o botão de busca
  e "Filtros" ficam na mesma linha. Tema, período e ordem ficam na folha inferior.
- **Leitura do feed (N-04, N-05, X-07):** "Manchetes" (`?vista=manchetes`) preserva a origem, a nota, a evidência,
  o estado editorial e os atalhos. "Resumos" mostra também o texto e sua marca de IA quando aplicável. Alternar
  a visualização conserva os filtros e as páginas já carregadas. Limpar filtros conserva a ordem e a visualização.
- **Temas e discussões (DEC-008, C-01, K-02):** a partir de 1280 px, um painel lateral mostra até cinco temas e
  três conversas. Abaixo disso, o mesmo painel pode ser expandido sobre a lista. A base de cálculo é a seleção
  carregada. Uma notícia conta uma vez por tema e pode ter vários temas. O comprimento da barra representa a
  fração de notícias com o tema. Empates mantêm a ordem do feed. Selecione o tema para filtrar ou remover o
  filtro. A contagem de comentários leva à discussão. Pautas e insights levam ao caminho da notícia.
- **Comunidade em conversas:** os comentários recentes se agrupam pelo que discutem (notícia, meetup, insight), com
  quantos, quando foi o último, quem participa e as duas falas mais recentes; o título de notícia tem prévia.
- **Conhecimento:** filtro por estado na URL (`?estado=`), com contagem, e a origem de cada insight na ordem da
  cadeia (Notícia › Pauta › Meetup). Abaixo de 640 px, o seletor de estado substitui o grupo de botões com as
  mesmas contagens. Um estado vazio permite voltar à lista completa. "Registrar insight" fica na barra da lista.
- **Dados de operação no tamanho do dado:** a coluna "7 dias" das fontes (itens coletados por dia, hoje em laranja) e
  o mapa "Atividade do time" (12 semanas, um quadrado por dia, cinco tons de laranja, totais ao lado). Números
  sempre nas dicas e no resumo para leitores de tela. Dados de `GET /api/v1/admin/activity` e `SourceStatus.week`.
- **Curadoria pelo teclado:** na fila "Em revisão", J/K movem, P publica, R abre a retirada (que confirma), O abre a
  notícia. Teclas não agem com campo, diálogo ou menu aberto, nem com modificadores. A linha ativa ganha aresta laranja.

## Feedback e ajuda

- **Desfazer em vez de "tem certeza?":** decisões reversíveis na tela (selecionar ou rejeitar pauta) aparecem na hora
  e só vão ao servidor quando o toast de 6s fecha sem "Desfazer" (`withUndo`, `src/undo.ts`). Sair da página com uma
  decisão pendente pede confirmação ao navegador. Ações destrutivas sem volta seguem com diálogo.
- **Vazio com próximo passo:** todo bloco vazio diz o que fazer e, quando há para onde ir, oferece um botão discreto
  (`NextStep`, via `emptyAction` do `Async`).
- **Toasts (Sonner):** só para o resultado de uma ação ("Pauta aberta para votação", "Alterações salvas"), com
  ação quando há próximo passo ("Ver em Meetups"). Superfície de cartão, ícone na cor semântica, ação no laranja de
  ação. Erros que pedem correção ficam **inline** junto do campo (`ProblemNote`), não em toast.
- **Tooltips:** um padrão só, `Hint` em `ui.tsx` (atraso 300ms, acima, máx. 16rem): data exata nos tempos
  relativos, o significado da marca IA e da pontuação, rótulo de botões só de ícone. Nunca é o único lugar de uma
  informação.
- **Campos:** todo campo tem rótulo visível e placeholder com exemplo terminando em "…". Data e hora usam
  `DateTimePicker` (Popover + Calendar + Select, pt-BR, horário de Brasília), nunca `input type="datetime-local"`.
- **Filtros de lista:** uma barra, uma decisão por controle (texto, `Select` de tema, `Select` de período, ordem);
  o que está ativo aparece como pílulas removíveis com "Limpar filtros". O campo de Explorar filtra só aquele feed;
  a Busca cobre notícias, meetups e insights.
- **Paleta (Ctrl K):** "Conteúdo" (até 6 notícias, insights e meetups da busca unificada, depois de 250ms sem
  digitar, com a marca IA quando o trecho é de máquina), "Pesquisar", "Ações" (Nova pauta, Registrar insight, trocar
  tema, conforme o papel) e "Ir para".
- **Celular:** barra inferior fixa e translúcida com Início e os quatro pilares (Explorar, Meetups, Comunidade,
  Conhecimento); o botão de menu do cabeçalho abre o resto. Respeita a área segura; toasts sobem acima dela. Diálogos viram folhas que sobem da borda inferior
  (`data-sheet`), exceto a paleta, que fica no alto por causa do teclado.
- **Números e textos do motor:** nota editorial sempre inteira (`formatScore`); motivos do pipeline na língua do time
  (`humanReason`), nunca ids de etapa ou códigos crus. Cadeias sempre na ordem notícia → pauta → meetup → insight.
- **Atualidade:** o que é de outro dia diz a idade (o panorama de ontem vira a faixa "Ainda não há panorama de hoje");
  no Início a notícia de maior nota abre a página, e o texto de IA vem depois dela.

## Acessibilidade

WCAG 2.2 AA: contraste verificado por script (todos os pares ≥ 4,5:1), foco visível laranja em tudo, navegação por
teclado, `aria-live` em resultados assíncronos, alvo de toque ≥ 36px. Landmarks: barra lateral em
`<nav aria-label="Principal">`, cabeçalho do app como banner (fora do `<main>`), `<main id="conteudo">` só com a
página, e "Pular para o conteúdo" leva a ele. Páginas de detalhe (acontecimento, briefing, meetup, insight, notícia)
têm trilha de volta (`crumbs` do `Page`). Títulos sem saltos de nível (h2 visível só a leitores onde a aba é o
título). Marca IA em todo texto de máquina, inclusive nos resultados da busca (`aiGenerated` no `SearchHit`).

## Voz da interface

Segue `docs/marca/sobre-optsolv.json`: direta, executiva, clara, sem jargão desnecessário. Nada de
"revolucionário", "disruptivo", "mágico" ou IA vaga: toda menção a IA diz o que ela fez (ex.: "Escrito por IA a partir
das 5 notícias listadas"). Fato, estimativa e geração por máquina ficam sempre distinguíveis (marca IA, pontuação
"indica prioridade, não certeza", proveniência). Isso espelha dois fundamentos do Método Optsolv que o produto já
pratica: curadoria humana sobre o que a IA produz e rastreabilidade de cada decisão até sua evidência. Escrever
"Optsolv" (nunca "OptSolv"); "optsolv" minúsculo só no próprio logo.
