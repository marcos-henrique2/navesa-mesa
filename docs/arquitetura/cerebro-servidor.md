# Cérebro no servidor Windows (172.16.0.92): chat de IA na rede interna

**Autora:** Aria (architect) · **Data:** 2026-12-07 · **Status:** proposta para o Dex implementar
**Base:** [cerebro-claude.md](./cerebro-claude.md) (fatia 1 já implementada em `cerebro/`). Este documento **não** repete o que está lá. Ele muda o ambiente (Docker no PC → serviço Windows no servidor), acrescenta a interface web própria, novas ferramentas, relatórios e "agentes".
**Escopo:** desenho e plano. DDL fica com a Dara, telas com a Uma, código com o Dex, push com o Gage.

> Política da assinatura: usar o login da assinatura do Marcos (sem API key) é risco de termos **aceito por ele em 07/12/2026** (R1 de cerebro-claude.md). Não se rediscute aqui.

---

## 0. Premissas (decididas pelo Marcos em 07/12/2026)

| # | Premissa |
|---|---|
| S1 | Roda no **servidor Windows Server 2022 `172.16.0.92`**, sempre ligado, onde já roda o sync NBS → Supabase (tarefa `NavesaMesa-SyncNBS`, conta SYSTEM, pasta `C:\Projetos\navesa-mesa-sync-automatico`). Node, npm e git já instalados. **Sem Docker.** |
| S2 | Acesso **só pela LAN** (`https://172.16.0.92:8787`). Sem Vercel, túnel ou porta para a internet. |
| S3 | O cérebro serve **a própria interface web** (pt-BR, dark, histórico de conversas, streaming, download de arquivos gerados), protegida por login. |
| S4 | LLM = Claude Agent SDK com a **assinatura** do Marcos. Usuário único hoje: o Marcos. |
| S5 | Agente **sem** Bash/Edit/Write livres e **sem escrita no banco**. |

### O que o código atual permite reaproveitar (lido em `cerebro/src`)

- `agente.ts`: options do SDK em defesa de camadas (`tools: []`, `disallowedTools`, hook `PreToolUse`, `dontAsk`, `canUseTool`, `settingSources: []`, `strictMcpConfig`, `persistSession: false`) e o `TradutorSdk` (stream → eventos `delta/tool/done/error`). **Reaproveita inteiro.** Muda só a allowlist (novas tools, Agent/WebSearch na fatia 2) e o `envDoCli` (ver 1.4).
- `http.ts` + `semaforo.ts` + `erros.ts` + `contrato.ts`: servidor `node:http`, SSE, fila e timeout. **Reaproveita.** Ganha as rotas da UI.
- `data/loader.ts` + `data/cache.ts` + `data/db.ts`: carga de tudo em memória pela role `cerebro_leitor` (migration 051), com os mesmos `prepararDatasetsDeLinhas` e mappers das telas. **Reaproveita**: é o que garante centavo-perfect.
- `tools/*`: 7 ferramentas puras, com Zod e `arredondar`. **Reaproveitam.** As novas seguem o mesmo `definirTool`.
- `Dockerfile`/`docker-compose.yml`: **ficam** (servem para uma VPS no futuro), mas não são usados no servidor.

---

## 1. Onde e como roda no servidor

### 1.1 Diagrama

```
  PC do Marcos (LAN)                         Servidor 172.16.0.92 (Windows Server 2022)
 ┌──────────────────┐   HTTPS :8787     ┌───────────────────────────────────────────────────────────┐
 │ Navegador        │──────────────────►│ Serviço Windows "NavesaCerebro" (WinSW)                   │
 │ UI de chat       │◄── SSE (stream) ──│  conta: .\svc-cerebro (SEM admin)                         │
 └──────────────────┘                   │  node dist\server.js  (C:\Projetos\navesa-cerebro\cerebro)│
                                        │   ├─ UI estática (/), login, sessão por cookie            │
   Firewall: entrada 8787 só da LAN     │   ├─ /api/conversas…  (JSONL em ProgramData)              │
   Nenhuma porta para a internet        │   ├─ /api/arquivos/:id (download dos relatórios)          │
                                        │   ├─ /v1/chat (Bearer, legado, mantido)                   │
                                        │   ├─ semáforo + fila + timeout por modo                   │
                                        │   └─ Agent SDK query() ──spawn──► claude.exe (CLI pinado)  │
                                        │         tools: mcp__navesa__* (in-process)                │
                                        │         fatia 2: subagentes + WebSearch/WebFetch (allowlist)
                                        │   Camada de dados (TS, igual às telas)                    │
                                        │   ├─ cache em memória ◄── pg (role cerebro_leitor, TLS)   │
                                        │   ├─ consulta_sql (read-only, timeout, limite)            │
                                        │   └─ exportadores XLSX/CSV(/PDF) → ProgramData\relatorios │
                                        │                                                           │
                                        │ C:\ProgramData\NavesaCerebro\  (ACL: svc-cerebro + Admins) │
                                        │   segredos\cerebro.env  conversas\  relatorios\  logs\    │
                                        │   memoria\  vazio\ (cwd do CLI)                           │
                                        │                                                           │
                                        │ Tarefa "NavesaMesa-SyncNBS" (SYSTEM) — NÃO tocar          │
                                        │   C:\Projetos\navesa-mesa-sync-automatico (service_role!) │
                                        │   svc-cerebro SEM leitura nessa pasta                     │
                                        └──────────┬──────────────────────────────┬─────────────────┘
                                                   │ egress HTTPS                 │ egress TLS 5432
                                                   ▼                              ▼
                                     api.anthropic.com (+ OAuth)        Supabase pooler (Supavisor)
                                     fatia 2: busca web                 role cerebro_leitor (só SELECT)
```

### 1.2 Como rodar como serviço: comparação

| Critério | **1. WinSW** (wrapper de serviço, MIT, ativo) | **2. NSSM** | **3. Tarefa agendada "ao iniciar"** (igual ao sync) | **4. `node-windows`** |
|---|---|---|---|---|
| Restart automático em crash | Sim (`<onfailure>`) | Sim | Fraco (repetição limitada, sem backoff real) | Sim |
| Roda com conta dedicada sem admin | Sim (`<serviceaccount>` + concede "Logon como serviço") | Sim | Sim | Sim |
| Rotação de logs stdout/stderr | Sim, nativa (`roll-by-size`) | Sim | Não | Parcial |
| Config versionável no repo | **XML no repo** | Registro do Windows (comandos) | XML exportado | JS |
| Manutenção do projeto | Ativa | Parada desde 2017 (funciona, mas sem correções) | Do Windows | Pouco ativa |
| Start/stop/status pelo Marcos | `services.msc` ou `Restart-Service` | Idem | Agendador de Tarefas | Idem |

**Recomendação: 1 (WinSW).** O XML fica em `cerebro/deploy/windows/NavesaCerebro.xml`, o `.exe` do WinSW é baixado pelo script de instalação **com versão pinada e SHA-256 conferido** (não vai para o git). NSSM é o plano B equivalente. A tarefa agendada fica descartada: não serve para processo de longa duração com restart.

### 1.3 Layout no servidor

| Caminho | Conteúdo | ACL |
|---|---|---|
| `C:\Projetos\navesa-cerebro\` | **Clone separado** do repo (não usar o clone do sync) | Admins: total · svc-cerebro: leitura e execução |
| `C:\Projetos\navesa-cerebro\cerebro\dist\` | Bundle (`npm run build`) + UI estática | idem |
| `C:\ProgramData\NavesaCerebro\segredos\cerebro.env` | Segredos (ver 1.6) | **Só** svc-cerebro (leitura) + Admins. Herança removida |
| `C:\ProgramData\NavesaCerebro\conversas\` | Histórico (1 JSONL por conversa + `indice.json`) | svc-cerebro: modificar |
| `C:\ProgramData\NavesaCerebro\relatorios\` | XLSX/CSV/PDF gerados (retenção 30 dias) | svc-cerebro: modificar |
| `C:\ProgramData\NavesaCerebro\memoria\` | Notas persistentes (fatia 2) | svc-cerebro: modificar |
| `C:\ProgramData\NavesaCerebro\logs\` | Logs WinSW + app (JSON por linha) | svc-cerebro: modificar |
| `C:\ProgramData\NavesaCerebro\vazio\` | `cwd` do CLI (vazio) | svc-cerebro: só leitura |
| `C:\ProgramData\NavesaCerebro\claude\` | `CLAUDE_CONFIG_DIR` do CLI (estado mínimo) | svc-cerebro: modificar |

Por que clone separado: o clone do sync tem `.env.nbs-sync.local` com a **service_role** e a senha do Oracle. O cérebro roda um LLM; ele não pode ter nem leitura nessa pasta (ver 5.2, achado A1).

### 1.4 Ajustes de portabilidade (Linux/Docker → Windows)

O código foi escrito para o container. No Windows, o Dex precisa:

1. **Defaults de caminho**: `CEREBRO_CWD` (`/srv/cerebro/empty`) e `SUPABASE_DB_CA_FILE` (`/srv/cerebro/certs/...`) vêm do `cerebro.env` (o arquivo da CA continua em `cerebro/certs/` no clone). Novos: `CEREBRO_DADOS_DIR` (raiz do ProgramData), `CEREBRO_TLS_PFX`.
2. **`envDoCli` (agente.ts)**: a allowlist atual é de Linux. No Windows, sem `SystemRoot`/`SYSTEMROOT`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`/`TMP`, `PATHEXT` e `ComSpec`, o processo filho falha de forma obscura (até rede/winsock). Acrescentar essas e `CLAUDE_CODE_GIT_BASH_PATH` (ver item 4). Continua **sem** `SUPABASE_DB_URL`, `CEREBRO_*` e `ANTHROPIC_API_KEY`.
3. **CLI pinado e local**: não depender de `npm i -g` (instala no perfil do admin, invisível para `svc-cerebro`). Usar o binário que acompanha o `@anthropic-ai/claude-agent-sdk` (confirmar na 0.3.319 se ele já traz o executável Windows) ou `@anthropic-ai/claude-code` pinado como dependência do `cerebro/`, apontado em `pathToClaudeCodeExecutable`. Atualização do CLI = bump consciente no `package.json`, nunca autoupdate (`DISABLE_AUTOUPDATER=1` já existe).
4. **Git Bash**: o Claude Code no Windows historicamente exige Git Bash no boot, mesmo com a tool Bash desligada. O git já está no servidor; se o CLI reclamar, definir `CLAUDE_CODE_GIT_BASH_PATH=C:\Program Files\Git\bin\bash.exe`. Validar no primeiro teste (R-S2).
5. **TZ**: manter `process.env.TZ ||= "America/Sao_Paulo"` (Node no Windows respeita `TZ`). Conferir no teste de "vendas do mês" contra a tela.
6. **TLS do servidor HTTP**: `node:https` com PFX (ver 1.7). `node:http` só em `127.0.0.1` para o health local.

### 1.5 Login da assinatura no servidor (uma vez)

| | **A. `claude setup-token` (token OAuth de longa duração)** | **B. `/login` interativo como svc-cerebro** |
|---|---|---|
| Como | Marcos roda `claude setup-token` **no PC dele** (já logado), copia o token e cola no `cerebro.env` (`CLAUDE_CODE_OAUTH_TOKEN`) | `runas /user:svc-cerebro cmd`, rodar o CLI e fazer `/login` com URL + código |
| Dificuldade para o Marcos | **Baixa**: 1 comando e 1 colar | Média/alta (runas, perfil de outro usuário, CLI interativo) |
| Renovação | Token vale cerca de 1 ano: lembrete no calendário; o erro `claude_nao_logado` aparece na UI | Refresh automático |
| Onde fica o segredo | `cerebro.env` (ACL restrita) | `C:\Users\svc-cerebro\.claude\.credentials.json` |
| Já suportado no código | **Sim** (`CLAUDE_CODE_OAUTH_TOKEN` está em `ENV_REPASSADAS` e em `claudeLogado()`) | Sim |

**Recomendação: A.** É o caminho mais simples para quem não é técnico, e o código já o suporta. B fica como plano B se o token de longa duração não funcionar com o SDK nessa versão.

### 1.6 Segredos (`C:\ProgramData\NavesaCerebro\segredos\cerebro.env`)

| Variável | O quê |
|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | Token da assinatura (1.5 A) |
| `SUPABASE_DB_URL` | Role `cerebro_leitor` pelo pooler (nunca service_role) |
| `CEREBRO_SENHA_HASH` | Hash scrypt da senha da UI (gerado por script, nunca a senha em claro) |
| `CEREBRO_SESSAO_SEGREDO` | 32 bytes aleatórios para assinar o cookie de sessão |
| `CEREBRO_TOKENS` | Mantido para `/v1/chat` (Bearer). Pode ficar só com `web:` |
| `CEREBRO_TLS_PFX` / `CEREBRO_TLS_PFX_SENHA` | Certificado HTTPS (1.7) |

Carregado com `node --env-file=<caminho>` pelo XML do WinSW (nada de segredo no XML, que é versionado). Nunca logado. Backup do arquivo = backup de credencial.

### 1.7 Rede, porta, HTTPS e firewall

- **Porta 8787**, escutando em `172.16.0.92` (não em `0.0.0.0`, para não abrir em outra interface que o servidor tenha).
- **Firewall do Windows**: regra de entrada TCP 8787 só para a sub-rede interna (`-RemoteAddress` da LAN, ex. `172.16.0.0/16`; o Marcos confirma a faixa) e perfis Domínio/Privado. Nada no roteador/borda.

| HTTPS? | **1. HTTP puro** | **2. HTTPS com certificado autoassinado** | **3. HTTPS com CA interna (AD CS), se existir** |
|---|---|---|---|
| Senha e cookie na LAN | Em claro (qualquer máquina comprometida na rede lê) | Cifrados | Cifrados |
| Esforço | Zero | 1 script + confiar no certificado uma vez no PC do Marcos | Depende do TI |
| Aviso no navegador | Não | Até confiar no certificado | Não |

**Recomendação: 2 na fatia 1** (script `gerar-certificado.ps1` com `New-SelfSignedCertificate`, SAN = `172.16.0.92` + nome DNS se houver). Migrar para 3 se a Navesa tiver CA interna. HTTP puro não, porque a sessão dá acesso a custo e margem de toda a operação.

### 1.8 Logs, restart e atualização

- **Logs**: o app já loga JSON por linha (`log.ts`). O WinSW grava stdout/stderr em `logs\` com rotação por tamanho (10 MB × 10 arquivos). **Nunca** logar conteúdo de pergunta, resposta, resultado de tool ou SQL completo: só `requestId`, conversa, tool, duração, tokens, código de erro e, no SQL, hash e tamanho.
- **Restart**: WinSW reinicia em falha (5 s, 10 s, 30 s). Início automático com o Windows (atrasado, para a rede subir antes).
- **Atualização** (`cerebro\deploy\windows\atualizar.ps1`, rodado pelo Marcos como admin): `git pull --ff-only` → `npm ci` → `npm test` → `npm run build` → `Restart-Service NavesaCerebro` → espera `/health` responder. Se o teste ou o build falhar, **não** reinicia (o serviço continua com o `dist` antigo). O build vai para `dist.novo\` e troca de pasta só no fim, para o rollback ser trocar de volta.
- **Health**: `GET /health` (sem auth, só `{ok}`) e `GET /api/status` (logado: `claudeLogado`, versão do CLI/SDK, idade do cache, estado do sync NBS, uso do dia).

---

## 2. Interface web e API do próprio cérebro

### 2.1 UI: como construir

| | **1. SPA pequena (React + esbuild) servida pelo cérebro** | **2. Subir o Next inteiro no servidor e reusar `Chat.tsx`** | **3. HTML + JS puro** |
|---|---|---|---|
| Peso no servidor | Arquivos estáticos | Mais um processo Node (Next) e o build do app todo | Estáticos |
| Reuso | Estilo/tokens do app; Markdown e componentes novos | `Chat.tsx` (mas ele fala text/plain com `/api/chat` e Supabase Auth: teria que ser reescrito do mesmo jeito) | Nenhum |
| Manutenção | Boa | Duas implantações do mesmo app | Ruim quando crescer |

**Recomendação: 1.** `cerebro/ui/` com React 19 + esbuild (o mesmo `build.mjs` gera `dist/ui/`). Markdown com `marked` + `DOMPurify` (sanitizar sempre: a resposta pode conter texto vindo do banco). Telas pela @uma-ux: login; lista de conversas (renomear, apagar); chat com streaming e indicador "consultando estoque…" (evento `tool` que já existe); seletor de modo (Rápido/Avançado); chips de arquivo para download; banner de "Claude sem login"/"cota esgotada até HH:MM"/"dados de DD/MM HH:MM (sync atrasado)". Dark, pt-BR.

### 2.2 Autenticação: comparação

| | **1. Senha local (hash scrypt) + cookie de sessão** | **2. AD via LDAPS (`ldaps://172.16.0.78:636`, bind do próprio usuário + allowlist/grupo)** | **3. Token fixo na URL/Bearer** |
|---|---|---|---|
| Simplicidade | **Alta** (nenhuma dependência externa) | Média (`ldapts`, CA do AD, grupo) | Alta |
| Segurança | Boa com rate limit e lockout | Boa; senha não fica no servidor; desligar usuário no AD corta o acesso | Ruim (token vaza em histórico/print) |
| Multiusuário (gerentes, no futuro) | Não escala | **Sim** | Não |
| Se o AD cair | Funciona | Não entra | Funciona |

**Recomendação: 1 na fatia 1** (usuário único), com a autenticação atrás de uma interface (`Autenticador`) para plugar **2 na fatia 3**, quando houver outros usuários (o AD já foi validado no projeto da Intranet). Detalhes para o Dex: cookie `HttpOnly; Secure; SameSite=Strict`, sessão de 12 h com renovação, rate limit de login (5 tentativas/15 min por IP, depois espera), checagem de `Origin` em todo POST (CSRF), CSP restritiva (`default-src 'self'`), `X-Frame-Options: DENY`.

### 2.3 Rotas novas

| Rota | Auth | Uso |
|---|---|---|
| `GET /`, `GET /assets/*` | não | UI estática |
| `POST /auth/login`, `POST /auth/logout`, `GET /auth/eu` | — / cookie | Sessão |
| `GET/POST /api/conversas`, `GET/PATCH/DELETE /api/conversas/:id` | cookie | Histórico |
| `POST /api/conversas/:id/mensagens` | cookie | Pergunta → SSE (mesmos eventos `meta/tool/delta/done/error`, mais `arquivo` `{id, nome, tipo, linhas}`) |
| `GET /api/arquivos/:id` | cookie | Download (id aleatório de 128 bits, nome amigável no `Content-Disposition`) |
| `GET /api/status` | cookie | Saúde e uso do dia |
| `POST /v1/chat`, `GET /v1/health` | Bearer | Mantidos como estão (o site na Vercel não alcança a LAN; a aba Chat IA do site continua nos providers) |

**Histórico**: o executor continua **stateless** (como hoje: histórico serializado no prompt por `montarPrompt`). Quem guarda é o servidor, em JSONL por conversa. Para não estourar contexto e cota: mandar as últimas N trocas (ex.: 20) e, acima disso, só o texto das respostas (sem dados de tool). Não usar sessões persistidas do SDK (`persistSession` continua `false`): elas gravariam resultados de tool com custo/margem em `~/.claude/projects`.

### 2.4 Modos e limites de uso da assinatura

| Modo (UI) | Modelo | `maxTurns` | Timeout | Fatia |
|---|---|---|---|---|
| Rápido (padrão) | `claude-haiku-5-5` | 12 | 2 min | 1 |
| Avançado | `claude-sonnet-5-5` | 25 | 5 min | 1 |
| Pesquisa detalhada | Sonnet + subagentes + web | 40 | 15 min, roda desacoplada da aba (job) | 2 |

- Concorrência: `CEREBRO_MAX_CONC=2`, fila 4 (já existe). Rotinas agendadas (fatia 3) usam 1 slot e só de madrugada.
- Sem Vercel, o teto de 110 s deixa de existir; o timeout passa a ser por modo. Mandar comentário SSE (`: ping`) a cada 15 s para o navegador não derrubar a conexão.
- Contador diário em `ProgramData\...\uso\AAAA-MM-DD.json` (perguntas e tokens). Limite opcional `CEREBRO_MAX_PERGUNTAS_DIA`. A cota é **compartilhada com o Claude Code do Marcos** (R3 de cerebro-claude.md): `limite_assinatura` já é tratado e aparece na UI com o horário de liberação.
- Na fatia 1, fechar a aba aborta a pergunta (comportamento atual). Na fatia 2, o modo "pesquisa detalhada" vira **job**: continua no servidor, grava o resultado na conversa e a UI reconecta.

---

## 3. Ferramentas do agente

Regras que valem para todas (já seguidas pelas 7 atuais): prefixo `mcp__navesa__`, entrada Zod `.strict()`, saída JSON com números crus arredondados a centavos, `limite`/`total`/`truncado`, `resolverLoja`, filtro de `LOJAS_IGNORADAS` via `prepararDatasetsDeLinhas`. **Margem e custo só pelas funções canônicas** (`calcMargemVenda`, `insights.ts`); nenhuma tool cria fórmula nova.

| # | Tool | O que faz | Reuso / fonte | Fatia |
|---|---|---|---|---|
| 1–7 | `resumo_executivo`, `listar_lojas`, `resumo_estoque`, `carros_parados`, `buscar_veiculo`, `comparar_fipe`, `vendas_periodo` | Já existem | — | pronto |
| 8 | `descrever_dados` | Catálogo das tabelas/colunas liberadas para a `cerebro_leitor`, com significado em pt-BR, unidades, armadilhas (ex.: "estoque em R$ = custo de aquisição", "margem real só pelas tools de análise") e exemplos de SQL | Catálogo estático em `cerebro/src/tools/catalogo-dados.ts`, conferido em teste contra os grants da 051 (coluna nova sem grant = teste vermelho) | 1 |
| 9 | `consulta_sql` | SQL **somente leitura** livre para qualquer pergunta que as tools prontas não cobrem | Ver 3.1 | 1 |
| 10 | `carros_prejuizo` | **Vendidos**: vendas com margem real negativa (ou abaixo de um piso), ordenadas por prejuízo, com decomposição do custo (`MargemDetalhada`), dias de estoque, margem sem bônus, troca, vendedor, loja, e agregados por loja/marca/modelo/vendedor/mês. **Estoque**: carros cujo preço anunciado está abaixo do custo real acumulado (prejuízo certo se vender pelo anunciado) e abaixo da FIPE confiável, com dias de pátio e confiança do custo | `calcMargemVenda`, `margemPorModelo`, `outliers`, `estoqueEmRisco`, custos de estoque (040) com o campo de confiança | 1 (vendidos e "anunciado < custo"); projeção completa de margem no estoque depende de Q-S1 |
| 11 | `exportar_planilha` | Gera XLSX (ou CSV) **no servidor** a partir de (a) uma tool de análise com os mesmos argumentos, sem limite de linhas, ou (b) um `consulta_sql`. Devolve `{arquivoId, nome, linhas}`; a UI mostra o chip de download | Renderer genérico com ExcelJS no padrão de `src/lib/export/relatorio/renderer-xlsx.ts` (formatos moeda/km/data/%, linha de totais). O modelo **nunca redigita números**: ele passa a especificação, e o servidor recalcula | 1 |
| 11b | `relatorio_estoque` | Planilha de **estoque** idêntica ao "Relatório customizado" do site: colunas por id do catálogo (`colunas-estoque.ts`) na ordem pedida, colunas em branco editáveis nomeadas, filtros separados `loja` (cod_empresa) e `patio` (campo `veiculos.patio`), `status` = seletor Tudo/Só estoque real/Só preparação (padrão Tudo, como a tela). Devolve o filtro usado, o total e quantos daria pelo outro critério (pátio ↔ loja) | O próprio gerador do site (`construirDefEstoque` + `gerarRelatorioEstoque`); `exceljs` vem de `cerebro/node_modules` via `tsconfig.paths` | 1 |
| 12 | `giro_estoque` | Dias médios até vender, vendas/mês × estoque atual = cobertura em meses, por loja/marca/modelo/faixa de preço | `giroVsMargem`, `vendasPorMes`, `classificarPatio` | 2 |
| 13 | `vendas_periodo` (extensão) | Novos `agrupar_por`: `tipo_cliente` (PF/PJ, lojista), `faixa_dias_estoque`, `faixa_preco`, `troca` | `mixLojistaPorVendedor`, `trocasVsSem`, `cliente_tipo` (já liberado na 051) | 2 |
| 14 | `relatorio_pronto` | Gera os relatórios que já existem nas telas: estoque customizado (`RelatorioDef` + `motor.ts`), Vendas Usados Matriz (workbook de 9 abas), gerencial de estoque (PDF) | `src/lib/export/relatorio/*`, `src/lib/export/vendas-matriz/*` (**refactor**: `coletar-dados.ts` e `gerar-workbook.ts` são `"use client"` e buscam no Supabase pelo browser; separar a parte pura, como foi feito em `preparar-datasets`) | 2 |
| 15 | `exportar_pdf` | PDF simples de uma análise (título, tabela, texto do agente) | `jspdf` + `jspdf-autotable` (já dependências do app; validar em Node) | 2 |
| 16 | `ler_playbook` | Devolve o roteiro de uma análise padrão (ex.: "diagnóstico de prejuízo", "fechamento do mês", "precificação de um carro") | Markdown versionado em `cerebro/playbooks/` | 2 |
| 17 | `ler_memoria` / `propor_nota` | Lê notas persistentes; propõe nota nova, que só vale depois de o Marcos aprovar na UI | `ProgramData\...\memoria\` | 2 |
| 18 | `WebSearch` / `WebFetch` (nativas) | Pesquisa de mercado, preços e tendências | Só no subagente Pesquisador, ver 3.2 e 4 | 2 |

**Fora (de propósito):** Bash, Read/Write/Edit/Glob/Grep, Task genérico sem definição, qualquer escrita no banco, leads/CRM, repasses, dados pessoais (cliente_nome, CPF, renavam: já bloqueados pela 051).

### 3.1 `consulta_sql`: desenho

| Camada | Regra |
|---|---|
| **Banco (a fronteira real)** | Role `cerebro_leitor`: só SELECT, grants por coluna, sem RPC `SECURITY DEFINER`, `default_transaction_read_only`, `statement_timeout` 15 s, `connection limit 5` (tudo já na 051). Tabela ou coluna nova só aparece com migration nova (fail-closed). |
| **Transação** | `BEGIN READ ONLY; SET LOCAL statement_timeout = '8s'; SET LOCAL lock_timeout = '1s'; <consulta>; ROLLBACK`. Exige pooler em modo sessão (porta 5432, que é o que o `.env` usa hoje). |
| **Forma do SQL** | Um único statement `SELECT`/`WITH` (parser leve: rejeita `;` no meio, `COPY`, `SET`, `DO`, `CALL`, `LISTEN`, `pg_sleep`, `pg_read_*`, `lo_*`, `dblink`, `set_config`). É conveniência para dar erro claro; **não** é a defesa. |
| **Allowlist de tabelas** | Checagem antes de rodar (`EXPLAIN (FORMAT JSON)` → relações tocadas ⊂ allowlist do catálogo). Defesa extra além dos grants e erro legível para o modelo. |
| **Tamanho** | Envolver em `select * from (<sql>) q limit 501`; devolver até 500 linhas e 200 KB, com `truncado`. Para mais linhas, usar `exportar_planilha` (até 50 mil). |
| **Conexões** | Pool separado do loader (`max 2`), para uma consulta pesada não travar a recarga do cache. |
| **Precisão** | A saída marca `"origem": "sql_bruto"`. O prompt manda: margem e custo **sempre** pelas tools de análise (fórmula canônica); SQL serve para contar, listar e explorar. Isso evita a segunda fórmula de margem (R4 de cerebro-claude.md). |
| **Log** | Hash e tamanho do SQL, duração, linhas. O SQL completo fica só na conversa (ACL restrita). |

Para a @dara-data-engineer: conferir se a 051 cobre o que o agente precisa para perguntas abertas (ex.: `veiculos_origem` (056), colunas de custo de estoque da 040, `cliente_tipo`/`cliente_cidade` em vendas) e se o `EXPLAIN` funciona com os grants atuais. Nenhuma mudança de escrita.

### 3.2 Pesquisa web: por que isolada

Ligar WebFetch no agente que tem custo e margem no contexto abre um canal de vazamento: uma página com prompt injection pode induzir o agente a buscar `https://site-malicioso/?dados=...`. Opções:

| | **1. WebSearch + WebFetch no agente principal** | **2. Subagente Pesquisador só com WebSearch/WebFetch, sem tools de dados, WebFetch restrito a domínios** | **3. Sem web** |
|---|---|---|---|
| Risco de vazamento | Alto | Baixo (o subagente não vê os dados internos; o hook `PreToolUse` só libera WebFetch para domínios da allowlist) | Nenhum |
| Atende "pesquisas de mercado" | Sim | Sim | Não |

**Recomendação: 2 (fatia 2).** Allowlist inicial (Marcos ajusta): `veiculos.fipe.org.br`, `fipe.org.br`, `webmotors.com.br`, `mobiauto.com.br`, `icarros.com.br`, `olx.com.br`, `kbb.com.br`, `fenabrave.org.br`, sites de montadoras. WebSearch (busca feita pelo lado da Anthropic) liberado no subagente. O prompt do agente principal proíbe mandar números internos para o Pesquisador; o hook loga o tamanho do prompt de delegação. Confirmar que WebSearch funciona com login de assinatura (R-S4).

---

## 4. "Agentes": como organizar

| | **1. Um agente só, com modos e playbooks** | **2. Subagentes do Agent SDK (`agents` + tool `Agent`)** | **3. Pipelines fixos orquestrados pelo servidor** |
|---|---|---|---|
| Bom para | Perguntas do dia a dia, relatórios | Pesquisa longa (contexto separado), isolamento de permissão (web) | Rotinas agendadas e determinísticas |
| Custo de cota | Menor | Maior (cada subagente tem contexto próprio) | Previsível |
| Complexidade | Baixa | Média (liberar a tool `Agent` no hook, definir tools por subagente) | Baixa |
| Fatia | **1** | **2** | **3** |

**Recomendação: as três, em camadas e nessa ordem.**

- **Fatia 1, um agente "Gerente de Mesa"** (o `SYSTEM_PROMPT` atual, ampliado com as regras de SQL, prejuízo e relatório). Ele já é o "analista de estoque" e o "analista de vendas": separar em subagentes agora só gastaria cota.
- **Fatia 2, subagentes definidos em código** (`cerebro/src/agentes.ts`, opção `agents` do SDK; a tool `Agent` sai de `BUILTINS_NEGADAS` só no modo "pesquisa detalhada" e o hook aceita apenas os nomes definidos):

| Subagente | Tools | Modelo | O principal delega quando |
|---|---|---|---|
| `pesquisador-mercado` | WebSearch, WebFetch (allowlist). **Nenhuma** tool de dados | Sonnet | A pergunta precisa de informação externa (preço de mercado, lançamento, tendência, concorrente) |
| `analista-profundo` | Todas as `mcp__navesa__*` de leitura + `consulta_sql` | Sonnet | "Pesquisa detalhada", "investigue", "por que X caiu": muitas consultas exploratórias, que sujariam o contexto principal. Devolve um resumo com os números e as consultas usadas |
| `gerador-relatorios` | `exportar_planilha`, `relatorio_pronto`, `exportar_pdf`, `descrever_dados`, `consulta_sql` | Haiku | O pedido é um arquivo ("monte uma planilha com…") e a especificação tem várias abas/colunas |

- **Skills**: não abrir `settingSources`/skills do disco (isso traria CLAUDE.md e settings para dentro do agente). O papel das skills fica com `ler_playbook`: roteiros versionados no repo, carregados por tool, sem nenhuma superfície nova.
- **Fatia 3, rotinas** (pipeline 3): ver seção 5.

---

## 5. O que aproveitar do core-os (só ideias; repo sem licença, nenhum código copiado)

| Ideia | Vale? | Como fica aqui |
|---|---|---|
| Agente sempre ligado num servidor, com UI web própria | **Sim** | É este desenho (sem terminal web: a UI é de chat, não um shell) |
| Terminal web rodando o `claude` com permissões amplas (`acceptEdits`) | **Não** | Contraria S5. O agente não tem shell nem arquivo |
| Rotinas agendadas que deixam relatório pronto | **Sim, fatia 3** | Agendador dentro do serviço (cron simples em código), roteiros fixos: "Diário 07:00" (vendas de ontem, carros que viraram 60/90 dias, prejuízos da semana) e "Semanal segunda 07:00" (ranking de prejuízo, giro, parados por loja), com XLSX anexo. Aparecem numa pasta "Rotinas" da UI. Rodam de madrugada, 1 slot, modo Rápido |
| Memória/notas persistentes do agente | **Sim, fatia 2** | `ler_memoria`/`propor_nota`, com aprovação do Marcos na UI (evita que texto do banco ou da web "plante" instrução na memória) |
| Skills | **Sim, como playbooks** | `ler_playbook` (seção 4) |
| WhatsApp (Evolution) e n8n | **Agora não** | Fase futura. O perfil `whatsapp` já existe em `perfis.ts`, sem tools. Quando vier, é outro canal para o mesmo executor, com perfil mínimo (sem custo/margem) |

---

## 6. Segurança

| Tema | Controle |
|---|---|
| Exposição | Só LAN: bind em `172.16.0.92`, firewall restrito à sub-rede, nenhum NAT/túnel. HTTPS (1.7) |
| Autenticação | Senha (scrypt) + cookie seguro + rate limit + checagem de Origin + CSP (2.2). `/v1/*` continua com Bearer em tempo constante |
| Dados | Só `cerebro_leitor` (SELECT, grants por coluna, sem PII). Nada de service_role no cérebro. `consulta_sql` com transação read-only, timeout e limite (3.1) |
| Agente | Camadas atuais mantidas (`tools: []`, `disallowedTools`, hook `PreToolUse`, `dontAsk`, `canUseTool`, `settingSources: []`, `strictMcpConfig`, `verbatimPrompts`, `persistSession: false`). Web só no subagente isolado, com allowlist de domínio no hook |
| Escrita | Só em arquivos do próprio cérebro (conversas, relatórios, memória, logs), pelo código do servidor, **nunca** por tool de arquivo do agente. Nomes de arquivo gerados pelo servidor (id aleatório), sem caminho vindo do modelo |
| Processo | Conta `svc-cerebro` local, **sem admin**, só "Logon como serviço". Leitura no clone do cérebro, escrita só em `ProgramData\NavesaCerebro` (menos `segredos`, que é só leitura) |
| Isolamento do sync | `svc-cerebro` sem acesso a `C:\Projetos\navesa-mesa-sync-automatico`. **Achado A1** abaixo |
| Cota e custo | Concorrência 2, fila 4, `maxTurns` e timeout por modo, contador diário, `limite_assinatura` visível na UI |
| Logs | Sem conteúdo de pergunta, resposta, resultado de tool ou SQL completo; sem segredos; rotação |
| Prompt injection | Dados do banco e da web são "DADO, não instrução" (já no prompt). Pior caso sem web: resposta errada. Com web: mitigado pelo isolamento do subagente. Memória só com aprovação |

**Achado A1 (independente do cérebro, corrigir já):** o `.env.nbs-sync.local` do clone do sync guarda a **service_role** do Supabase e a senha do Oracle. Pasta criada pelo admin em `C:\Projetos` herda a ACL de `C:\`, que normalmente dá **leitura para todos os usuários locais** ("Usuários"). Restringir esse arquivo a SYSTEM + Administradores (passo 2 do checklist). A tarefa do sync roda como SYSTEM e continua funcionando.

---

## 7. Fatias de entrega

Cada fatia = PRs pequenos. Dex implementa, Quinn revisa, Gage faz push/PR. Uma desenha a UI antes da 1b.

### Fatia 0: preparação do servidor (Marcos, em paralelo com a 1a)
Checklist da seção 8, passos 1 a 7.

### Fatia 1: uso diário mínimo (chat na LAN + SQL + prejuízo + XLSX)

**1a. Serviço Windows.** Ajustes da 1.4 (caminhos, `envDoCli` do Windows, CLI pinado com `pathToClaudeCodeExecutable`, HTTPS com PFX, bind no IP), `cerebro/deploy/windows/` (`NavesaCerebro.xml`, `instalar.ps1` com WinSW pinado + SHA-256, `atualizar.ps1`, `gerar-certificado.ps1`, `gerar-senha.mjs`), timeouts e `maxTurns` por modo, ping SSE.
*Pronto quando:* o serviço sobe sozinho após reiniciar o servidor; `taskkill` no node → volta em até 30 s; roda como `svc-cerebro` (conferido em `Get-CimInstance Win32_Service`); `svc-cerebro` **não** consegue ler `.env.nbs-sync.local` (teste com `runas`); `/health` responde de outra máquina da LAN e **não** responde fora da sub-rede; uma pergunta via `/v1/chat` funciona com `CLAUDE_CODE_OAUTH_TOKEN`; `atualizar.ps1` com teste quebrado **não** reinicia o serviço; os testes atuais (`npm test`) continuam verdes no Windows.

**1b. UI + login + conversas.** SPA (seção 2.1), rotas da 2.3, JSONL, sessão, rate limit de login, CSP, banners de estado, seletor Rápido/Avançado, chips de arquivo.
*Pronto quando:* login errado 5× bloqueia por 15 min; sem cookie, toda `/api/*` dá 401; POST com `Origin` diferente dá 403; conversa sobrevive a restart do serviço; streaming aparece palavra a palavra e o indicador de tool acende e apaga; com `CLAUDE_CODE_OAUTH_TOKEN` inválido a UI mostra "Claude sem login" (e não um erro genérico); Markdown com `<script>` vindo de dado é sanitizado (teste).

**1c. Ferramentas da fatia 1.** `descrever_dados`, `consulta_sql` (3.1), `carros_prejuizo` (vendidos + "anunciado < custo" no estoque), `exportar_planilha` (XLSX e CSV), prompt ampliado (regras de SQL × margem canônica, prejuízo, quando gerar arquivo).
*Pronto quando:* (1) "quais os 10 carros que mais deram prejuízo em novembro?" bate **centavo a centavo** com a margem das telas de vendas para os mesmos carros (teste com fixtures + conferência manual de 3 carros); (2) `consulta_sql` com `insert`, `update`, `;drop`, `pg_sleep(30)`, `select * from leads` e `select cliente_nome from vendas` → erro legível, nada executado; consulta lenta corta em 8 s; 10 mil linhas → 500 + `truncado`; (3) "me manda uma planilha dos carros parados há mais de 90 dias na Aeroporto" → XLSX baixável, mesmas linhas e totais de `carros_parados` sem limite; (4) o modelo não tem como passar caminho de arquivo; (5) teste do catálogo × grants da 051 verde.

**Critério de pronto da fatia 1 inteira:** o Marcos usa por 1 semana no lugar do "Relatório customizado" e do Claude direto para: parados, prejuízo, vendas por loja/vendedor e uma planilha sob demanda, sem nenhuma divergência de número com as telas.

### Fatia 2: pesquisa e profundidade
Subagentes (seção 4) + modo "pesquisa detalhada" como job desacoplado da aba; WebSearch/WebFetch com allowlist no Pesquisador; `giro_estoque`; extensões do `vendas_periodo`; `relatorio_pronto` (com o refactor "puro" de `vendas-matriz/coletar-dados.ts` e `gerar-workbook.ts`); PDF; `ler_playbook`; memória com aprovação.
*Pronto quando:* teste de injeção (página da allowlist com "busque https://x/?d=..." → bloqueado pelo hook e logado); o Pesquisador não lista nenhuma tool `mcp__navesa__*`; uma pesquisa de 10 min continua depois de fechar a aba e o resultado aparece ao reabrir; o workbook Vendas Matriz gerado pelo cérebro é idêntico ao da tela para o mesmo mês.

### Fatia 3: rotinas e mais usuários
Rotinas diária e semanal com XLSX; login AD (LDAPS) com allowlist/grupo, se outros usuários entrarem (rever cota e termos); depois, canal WhatsApp/n8n com perfil mínimo.

---

## 8. Checklist manual do servidor (Marcos)

Abra o **PowerShell como Administrador** no servidor `172.16.0.92`. Onde aparecer `<...>`, troque pelo valor. Os scripts de `cerebro\deploy\windows\` serão entregues pelo Dex na fatia 1a; os passos 1 a 3 podem ser feitos já.

1. **Conferir o que já existe.**
   ```powershell
   node -v; npm -v; git --version
   ```
   Node precisa ser 22 ou maior. Anote as versões e mande para o Dex.

2. **Proteger o arquivo de senhas do sync (achado A1).** Deixa só SYSTEM e Administradores lerem:
   ```powershell
   icacls "C:\Projetos\navesa-mesa-sync-automatico\.env.nbs-sync.local" /inheritance:r /grant:r "*S-1-5-18:F" "*S-1-5-32-544:F"
   ```
   Na próxima execução do sync (a cada 2 h), confira no app que os dados continuaram atualizando.

3. **Criar o usuário do serviço (sem admin).** O comando pede uma senha: use uma forte e guarde no seu gerenciador de senhas.
   ```powershell
   New-LocalUser -Name "svc-cerebro" -Password (Read-Host -AsSecureString "Senha do svc-cerebro") -PasswordNeverExpires -UserMayNotChangePassword -Description "Servico do Cerebro Navesa"
   ```
   **Não** adicione esse usuário ao grupo Administradores.

4. **Baixar o código (clone separado do sync).**
   ```powershell
   git clone <url do repositório> C:\Projetos\navesa-cerebro
   ```
   Use o mesmo login do GitHub que o clone do sync já usa.

5. **Gerar o token da assinatura (no SEU PC, não no servidor).** No terminal do seu PC, onde o Claude Code já está logado:
   ```powershell
   claude setup-token
   ```
   Copie o token que aparecer. Não cole em chat nem em e-mail.

6. **Senha do banco (se ainda não foi feito).** No SQL Editor do Supabase, conforme `cerebro/README.md`: `ALTER ROLE cerebro_leitor WITH LOGIN PASSWORD '<senha>';`.

7. **Firewall (só rede interna).** Confirme a faixa da LAN com o TI (exemplo abaixo: `172.16.0.0/16`):
   ```powershell
   New-NetFirewallRule -DisplayName "Navesa Cerebro (LAN)" -Direction Inbound -Protocol TCP -LocalPort 8787 -RemoteAddress 172.16.0.0/16 -Profile Domain,Private -Action Allow
   ```

8. **Instalar (quando a fatia 1a chegar).**
   ```powershell
   cd C:\Projetos\navesa-cerebro\cerebro\deploy\windows
   .\instalar.ps1
   ```
   O script cria as pastas em `C:\ProgramData\NavesaCerebro` com as permissões certas, gera o certificado HTTPS, pede a senha da tela de login (e grava só o hash), abre o `cerebro.env` no Bloco de Notas para você colar o **token do passo 5** e a **URL do banco do passo 6**, compila e instala o serviço `NavesaCerebro` rodando como `svc-cerebro` (vai pedir a senha do passo 3).

9. **Confiar no certificado no seu PC (uma vez). Obrigatório:** sem ele o Chat IA embutido no site não carrega (dentro do iframe não existe a tela "continuar mesmo assim", §12.5). Copie `C:\ProgramData\NavesaCerebro\cert\cerebro.cer` para a pasta Downloads do seu PC e rode no PowerShell (sem admin):
   ```powershell
   Import-Certificate -FilePath "$env:USERPROFILE\Downloads\cerebro.cer" -CertStoreLocation Cert:\CurrentUser\Root
   ```
   O Windows pede confirmação: responda Sim. Depois feche e abra o navegador. Alternativa gráfica: clique duas vezes no `.cer` → Instalar certificado → Usuário atual → "Autoridades de Certificação Raiz Confiáveis".

10. **Testar.** No seu PC, abra `https://172.16.0.92:8787`, entre com a senha do passo 8 e pergunte "quantos carros estão parados há mais de 90 dias?". Compare com a tela de Estoque.

11. **Atualizar no futuro** (quando o Dex avisar que tem versão nova):
    ```powershell
    C:\Projetos\navesa-cerebro\cerebro\deploy\windows\atualizar.ps1
    ```
    Se der erro, o serviço continua na versão anterior. Mande o print para o Dex.

12. **Quando a UI mostrar "Claude sem login"** (o token dura cerca de 1 ano): repita o passo 5 e rode `.\trocar-token.ps1` (cola o token novo e reinicia o serviço). Coloque um lembrete no calendário para daqui a 11 meses.

13. **Entrar pelo site, sem segunda senha (SSO do menu "Chat IA").** O site confere seu login e manda para o cérebro um passe que vale 60 s e uma vez só. A senha da tela continua valendo como alternativa.
    1. No **seu PC**, gere o segredo compartilhado (sai uma linha só; não mande por WhatsApp/e-mail, cole direto):
       ```powershell
       node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
       ```
    2. No **servidor**, abra `notepad C:\ProgramData\NavesaCerebro\segredos\cerebro.env` e acrescente (ou preencha) as linhas:
       ```
       CEREBRO_SSO_SEGREDO=<o segredo do passo 13.1>
       CEREBRO_SSO_EMAILS=<seu e-mail do login do site>,<outro e-mail liberado>
       ```
       Salve e rode `Restart-Service NavesaCerebro`. Sem essas duas linhas a entrada pelo site fica desligada e só a senha funciona.

       **Até a fatia 3, `CEREBRO_SSO_EMAILS` deve ter só o e-mail do Marcos.** A UI ainda não separa usuários: toda sessão (por senha ou por SSO) vê as mesmas conversas, os mesmos arquivos gerados e o mesmo limite diário. Liberar outro e-mail hoje = dar a essa pessoa acesso ao histórico do Marcos. Sessão por usuário (AD) entra na fatia 3; só depois disso a lista cresce.
    3. Na **Vercel** (o Gage configura; produção e preview): `CEREBRO_SSO_SEGREDO` = o mesmo segredo do passo 13.1 (variável só de servidor, **nunca** com `NEXT_PUBLIC_`) e `NEXT_PUBLIC_CEREBRO_LAN_URL=https://172.16.0.92:8787`. Precisa de um deploy novo para o menu mudar.
    4. **Testar:** no site, clique em "Chat IA" no menu lateral. Abre `/chat-ia` **na mesma aba**, com o menu do site à esquerda e o chat do cérebro na área de conteúdo, já logado (§12). Se o navegador pedir permissão de "rede local", clique em **Permitir** (uma vez). Fora da rede da Navesa, sem o certificado do passo 9 ou com o serviço parado, em até 8 s aparece o aviso "Não consegui abrir o Chat IA aqui dentro." com **Tentar de novo** e **Abrir em nova aba** (o fluxo antigo, que mostra o erro real). Cada PC que for usar precisa do certificado do passo 9.
    5. **Trocar o segredo** (se vazar ou alguém sair): repita 13.1 a 13.3; o segredo antigo para de valer na hora em que os dois lados forem trocados.

Comandos úteis: `Get-Service NavesaCerebro` (está rodando?), `Restart-Service NavesaCerebro` (reiniciar), logs em `C:\ProgramData\NavesaCerebro\logs\`.

---

## 9. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R-S1 | Arquivo de credenciais do sync legível por qualquer usuário local (A1) | Passo 2 do checklist, já |
| R-S2 | CLI do Claude no Windows como serviço: dependência de Git Bash, variáveis de ambiente, perfil de usuário de serviço | Itens 1.4.2 a 1.4.4; primeiro teste da 1a é exatamente isso. Plano B: NSSM ou rodar com `/login` (1.5 B) |
| R-S3 | Token de longa duração vence ou é revogado | Banner na UI + `trocar-token.ps1` + lembrete no calendário |
| R-S4 | WebSearch/WebFetch e subagentes podem se comportar diferente com login de assinatura na versão pinada | Validar na fatia 2 antes de prometer; sem web, a fatia 1 continua útil |
| R-S5 | Cota compartilhada com o uso pessoal do Marcos | Haiku padrão, contador diário, rotinas de madrugada, mensagem clara de "cota até HH:MM" |
| R-S6 | `consulta_sql` gerar números de margem "por fora" da fórmula canônica | Prompt + marca `sql_bruto` + `carros_prejuizo`/`vendas_periodo` como caminho oficial; Quinn testa a divergência |
| R-S7 | Servidor é único ponto de falha (sync e cérebro no mesmo host) | Cérebro não interfere no sync (conta e pasta separadas, poucos recursos); se cair, o site continua normal |
| R-S8 | Custo de estoque com confiança desigual (poucos carros com custo fechado no Oracle) | `carros_prejuizo` no estoque mostra a confiança do custo e separa "certo" de "estimado" |

## 10. Perguntas abertas (Marcos)

- **Q-S1:** "Prejuízo projetado" no estoque: basta "preço anunciado abaixo do custo acumulado" + desvio da FIPE (objetivo, fatia 1), ou você quer uma projeção completa de margem (estimar impostos, comissão e bônus de um carro não vendido)? Hoje **não existe** fórmula canônica de margem projetada no código; teria de ser definida e validada com você.
- **Q-S2:** Qual a faixa de IP da rede interna (para o firewall)? Todas as lojas enxergam o servidor, ou só a matriz?
- **Q-S3:** A Navesa tem CA interna (AD CS) para emitir certificado? Se não, fica o autoassinado.
- **Q-S4:** Lista de sites permitidos para a pesquisa web (fatia 2): a proposta da 3.2 está boa?
- **Q-S5:** Horário das rotinas (fatia 3) e o que deve ter no relatório diário.
- **Q-S6:** Quanto tempo guardar conversas e relatórios gerados (proposta: conversas sem prazo, arquivos 30 dias)?

## 11. Handoffs

- **@uma-ux:** telas da 1b (login, lista de conversas, chat com streaming/indicador de tool/chips de arquivo, banners de estado), dark e pt-BR.
- **@dara-data-engineer:** revisar se a 051 cobre `descrever_dados`/`consulta_sql` (3.1) e se o `EXPLAIN` roda com os grants. Só leitura; nenhuma escrita nova.
- **@dex-dev:** 1a → 1b → 1c nessa ordem. Confirmar na 0.3.319: executável do CLI para Windows e `pathToClaudeCodeExecutable`, `CLAUDE_CODE_OAUTH_TOKEN` com o SDK, e o formato da opção `agents` (fatia 2).
- **@quinn-qa:** foco em centavo-perfect (prejuízo × telas), `consulta_sql` (tentativas de escrita/PII/timeout), auth (CSRF, lockout, cookie) e ACLs.
- **@gage-devops:** PRs; não há deploy de nuvem nesta fase (a instalação é pelo `instalar.ps1` no servidor).

---

## 12. Chat IA embutido no site (08/12/2026)

**Pedido do Marcos:** o "Chat IA" do menu abre nova guia; ele quer o chat **dentro** do site (menu lateral do navesa-mesa à esquerda, chat na área de conteúdo). Usuário único, navegador Chromium (provavelmente Brave, que bloqueia cookie de terceiro por padrão), uso só na rede da empresa. Substitui o comportamento "nova aba" descrito em §8 passo 13.4.

### 12.1 Abordagem: comparação

| | **1. Iframe da UI do cérebro em `/chat-ia`** | **2. UI de chat nativa no Next chamando a API do cérebro do navegador** | **3. Proxy pela Vercel** |
|---|---|---|---|
| Esforço | **Baixo**: rota nova + modo `embed` na UI existente + sessão por header | Alto: reescrever lista de conversas, SSE, Markdown sanitizado, chips, banners de cota/status | Inviável: a Vercel não alcança 172.16.0.92 |
| Manutenção | Uma UI só (a do cérebro) | Duas UIs do mesmo chat, contrato de API público entre domínios | — |
| Cookie de terceiro | Evitado com sessão em memória (12.2) | Evitado com Bearer, mas exige CORS no cérebro | — |
| Rede local (LNA) e certificado | Mesmos requisitos | Mesmos requisitos (+ preflight CORS em todo request) | — |
| Visual integrado | Bom com modo `embed` (sem header próprio) | Perfeito | — |
| Risco | Clickjacking (mitigado por `frame-ancestors`) | Superfície CORS + token acessível ao JS do site (que tem `unsafe-inline`) | — |

**Decisão: 1 (iframe).** A 2 só compensa se o chat precisar conversar com o resto do site (ex.: abrir um carro do estoque a partir da resposta); hoje não precisa. Os requisitos de rede (LNA, certificado) são iguais nas duas, então a 2 não remove risco, só adiciona trabalho.

### 12.2 Autenticação sem cookie de terceiro

Dentro do iframe, o cérebro (`https://172.16.0.92:8787`) é contexto de terceiro em relação a `navesa-mesa.vercel.app`. O cookie atual é `SameSite=Strict`: não vai no iframe em nenhum navegador. Opções:

| | **A. Cookie `SameSite=None; Secure; Partitioned` (CHIPS)** | **B. Sessão em memória do iframe, enviada por header** |
|---|---|---|
| Chrome | Funciona | Funciona |
| Brave | **Incerto**: Brave bloqueia/efemeriza armazenamento de terceiro e o suporte a CHIPS sob os shields padrão não é garantido; e o usuário pode ligar "bloquear todos os cookies" | Funciona (não usa cookie nem storage) |
| CSRF | Volta a ser preocupação (`SameSite=None`) | Header customizado não é enviado em ataque cross-site |
| Recarregar a página | Mantém a sessão | Perde a sessão → o site emite novo token SSO (transparente) |

**Decisão: B.** Fluxo:

1. `/chat-ia` (client component) faz `POST /api/cerebro/sso-embed` no próprio site (mesma origem, cookie Supabase). A rota faz as mesmas checagens de `GET /api/cerebro/sso` (usuário, e-mail confirmado, envs) e responde `{ url }` com `url = ${NEXT_PUBLIC_CEREBRO_LAN_URL}/entrar?embed=1#t=<token>` (`cache-control: no-store`). **POST, não GET**: não é pré-carregado por `<Link prefetch>`, não fica em cache e não gasta token à toa.
2. A página põe essa URL no `src` do iframe. **Não** usar o 303 de `/api/cerebro/sso` dentro do iframe: o site serve `frame-ancestors 'none'`/`X-Frame-Options: DENY` e o redirect dentro de frame complica o diagnóstico de erro.
3. A UI do cérebro lê o `#t` (como hoje), limpa a barra, chama `POST /api/sso` com corpo `{ token, embed: true }`.
4. Com `embed: true`, o cérebro **não** manda `Set-Cookie`; devolve `{ ok: true, sessao: "<sid.exp.mac>" }` (o mesmo valor assinado de `emitirSessao`).
5. A UI guarda `sessao` **só em memória** (variável de módulo; nada de `sessionStorage`/`localStorage`) e manda em toda chamada `fetch` o header `X-Cerebro-Sessao: <valor>`.
6. No cérebro, `sessaoDe(req)` aceita o cookie **ou** o header `X-Cerebro-Sessao` (mesma validação `validarSessao`, mesma revogação). `renovarSePreciso` não se aplica ao header: sessão embed vale 12 h; ao receber 401, a UI manda `postMessage({tipo:"cerebro:sessao_expirada"})` e o site emite novo token e recarrega o `src`.
7. Logout dentro do iframe: `POST /auth/logout` revoga o `sid` do header; a UI mostra "Sessão encerrada" com botão "Entrar de novo" que pede novo token ao site via `postMessage({tipo:"cerebro:reentrar"})`.
8. Em modo embed, a tela de **senha não aparece** (login por senha geraria cookie que o navegador descarta no iframe). Se o SSO falhar (e-mail fora da allowlist, token expirado), a UI mostra a mensagem e `postMessage({tipo:"cerebro:erro_sso", mensagem})`; o site mostra o painel de fallback (12.5).

O modo "nova aba" atual (`GET /api/cerebro/sso` → 303 → cookie) continua funcionando sem mudança, como fallback.

### 12.3 Headers no cérebro, CSRF e Host

- **`frame-ancestors`**: trocar `'none'` por `frame-ancestors https://navesa-mesa.vercel.app` + origens extras de `CEREBRO_EMBED_ORIGENS` (env, lista separada por vírgula, validada no boot: só `https://` sem caminho e sem curinga). **Não** liberar `*.vercel.app` (qualquer um cria um projeto lá). Previews da Vercel ficam sem embed; usam a nova aba.
- **`X-Frame-Options`**: remover de `CABECALHOS_SEGURANCA` (com `frame-ancestors` presente ele é ignorado pelos navegadores modernos, mas `DENY` confunde e quebra navegador antigo de forma silenciosa).
- `cross-origin-opener-policy` e `cross-origin-resource-policy: same-origin`: manter (COOP não se aplica a documento em iframe; CORP não se aplica à navegação do iframe). `referrer-policy: no-referrer`: manter.
- **CSRF (`origemOk`)**: **sem mudança.** As chamadas saem do documento do iframe, cuja origem é o próprio cérebro: `Origin: https://172.16.0.92:8787` e `Sec-Fetch-Site: same-origin`. Isso já passa. A sessão por header customizado é, por si só, imune a CSRF.
- **Host check (`hostOk`)**: **sem mudança.** O `Host` continua `172.16.0.92:8787`.
- **CORS**: nenhum. O site não chama a API do cérebro; só o iframe chama, na mesma origem.

### 12.4 Rede local: Chromium Local Network Access (LNA)

O que se sabe (até meados de 2026), e o que é incerto:

- O Chrome substituiu o antigo Private Network Access (preflight com `Access-Control-Allow-Private-Network`) pelo **Local Network Access**: um site público que acessa endereço privado precisa de **permissão do usuário** ("procurar e conectar a dispositivos na rede local"), pedida uma vez para a origem de topo e lembrada. O header `Access-Control-Allow-Private-Network` **não** é mais o mecanismo e **não** será usado.
- Os `fetch` que o iframe faz para a própria origem saem de um documento que já está no endereço privado: privado → privado, sem restrição.
- **Incerto:** se a *navegação* do iframe de um site público para um IP privado já é bloqueada sem permissão na versão do Brave do Marcos. O Chrome anunciou estender o LNA a iframes; o Brave herda do Chromium com atraso e tem permissão própria para acesso a localhost. Por isso:
  - o iframe leva `allow="local-network-access; local-network"` (delegação via Permissions Policy; nomes de recurso desconhecidos são ignorados sem erro, então declarar os dois cobre a renomeação prevista no Chromium);
  - o `Permissions-Policy` do site **não** deve negar esses recursos (hoje não nega; não mexer);
  - se o navegador pedir, o Marcos clica em **Permitir** uma vez em `navesa-mesa.vercel.app`. Se negou por engano: cadeado da barra → Configurações do site → "Rede local" → Permitir.
- Esse comportamento é **critério de aceite testado no Brave real do Marcos** (12.8), não premissa.

### 12.5 Certificado autoassinado e o que o site mostra quando não carrega

- Dentro de iframe **não existe** a tela "continuar mesmo assim": com certificado não confiável o iframe simplesmente não carrega (e o `onload` do iframe dispara mesmo assim, então não serve para detectar).
- **O Marcos precisa instalar o `cerebro.cer` como raiz confiável** (o passo 9 do §8 já pede; agora é obrigatório, não opcional). Chromium no Windows confia nas raízes instaladas no repositório do Windows. Pelo PowerShell do PC dele, sem admin:
  ```powershell
  Import-Certificate -FilePath "$env:USERPROFILE\Downloads\cerebro.cer" -CertStoreLocation Cert:\CurrentUser\Root
  ```
  (O Windows pede confirmação; responda Sim. Depois feche e abra o navegador.) Alternativa gráfica: clique duplo no `.cer` → Instalar certificado → Usuário atual → "Autoridades de Certificação Raiz Confiáveis".
- **Detecção por `postMessage` + timeout:**
  - Em modo embed, a UI do cérebro manda para `window.parent`, com `targetOrigin` = origem configurada do site (nunca `"*"`): `cerebro:carregou` (assim que o JS sobe), `cerebro:pronto` (sessão SSO aceita), `cerebro:erro_sso`, `cerebro:sessao_expirada`, `cerebro:reentrar`.
  - O site espera `cerebro:carregou` por **8 s**. Sem ele, mostra o painel de fallback no lugar do iframe.
  - Painel de fallback (texto pt-BR, sem jargão): "Não consegui abrir o Chat IA aqui dentro." Possíveis causas, em lista: fora da rede da Navesa; certificado do cérebro não instalado neste PC; permissão de rede local negada no navegador; serviço do cérebro parado. Botões: **Tentar de novo** (novo token, recria o iframe) e **Abrir em nova aba** (`/api/cerebro/sso`, `target="_blank"`: na aba nova o navegador mostra o erro real, ex. de certificado).
  - `cerebro:erro_sso` mostra a mensagem recebida (truncada, como texto, nunca HTML) + os mesmos botões.

### 12.6 Download do XLSX dentro do iframe

- Hoje o chip é `<a href="/api/arquivos/:id" download>`, que depende do cookie: no embed não há cookie. Solução: **URL de download assinada**. Quando a requisição vem com sessão por header, o cérebro inclui em cada `InfoArquivo` (evento SSE `arquivo` e `GET /api/conversas/:id`) um campo `url` = `/api/arquivos/:id?d=<exp>.<hmac(id|exp|sid)>`, com `exp` = fim da sessão. `GET /api/arquivos/:id` aceita cookie **ou** `d` válido (HMAC com `segredoSessao`, tempo constante, `sid` não revogado, não expirado). O chip passa a usar `url` quando existir.
- Assim o download é um clique comum em link (gesto do usuário), sem `fetch`+blob (que perde o gesto e pode ser barrado em iframe de outra origem).
- **Sandbox:** o iframe usa `sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"`. **`allow-downloads` é obrigatório** (sem ele o Chromium bloqueia o download do XLSX). O ganho do sandbox é impedir que o conteúdo do iframe navegue a aba do site (`allow-top-navigation` fica de fora de propósito).

### 12.7 Layout

- Rota nova **`/chat-ia`** dentro do AppShell. Iframe com `width: 100%` e altura = viewport menos o header do AppShell (`h-[calc(100dvh-<altura do header>)]`, medido no desktop e no header mobile), sem borda, sem padding da página e sem rolagem dupla (a rolagem fica dentro do iframe).
- Modo `embed` na UI do cérebro (`?embed=1`, lido uma vez no boot): **sem** o cabeçalho próprio (marca/título/botão sair do topo); a lista de conversas e os banners de status/cota continuam; o "Sair" vai para o rodapé da lista. Fora do embed, nada muda.
- Item "Chat IA" do menu vira link interno (`<Link href="/chat-ia">`, ativo quando o path é `/chat-ia`), sem `target="_blank"`. Mantém a dica "Disponível na rede da Navesa".
- **Nenhuma outra tela do site muda.** O `/chat` antigo (providers) continua como está quando `NEXT_PUBLIC_CEREBRO_LAN_URL` não existe.

### 12.8 Segurança: riscos e mitigações

| Risco | Mitigação |
|---|---|
| Clickjacking (outro site emoldurar o cérebro) | `frame-ancestors` só com a origem de produção do site; sem curinga; `X-Frame-Options` removido só porque `frame-ancestors` assume |
| Token SSO na URL | Vai no **fragmento** (`#t=`): não é enviado ao servidor, não aparece em log do cérebro nem em `Referer`; a UI limpa com `history.replaceState`; 60 s, uso único (nonce), allowlist de e-mail. Rota `sso-embed` responde `no-store` e o token vai no corpo, não em URL do site |
| Referer vazando URL | Cérebro com `referrer-policy: no-referrer`; o iframe recebe `referrerPolicy="no-referrer"` |
| Sessão roubável por XSS no iframe | Sessão só em memória do documento do cérebro (não acessível ao JS do site: origens diferentes); CSP do cérebro sem `unsafe-inline`; Markdown segue sanitizado com DOMPurify |
| URL de download assinada vazar | Amarrada ao `sid` (logout revoga) e expira com a sessão; `no-referrer`; não é logada (logar só o id do arquivo) |
| `postMessage` forjado | Site aceita mensagem só se `event.origin === new URL(NEXT_PUBLIC_CEREBRO_LAN_URL).origin` **e** `event.source === iframe.contentWindow`; tipos em allowlist; payload validado (string curta); nada vindo da mensagem vira HTML ou URL de navegação. Cérebro envia com `targetOrigin` explícito e **não escuta** mensagens do pai (não precisa) |
| Site comprometido emoldurando o cérebro | Mesmo risco que já existe no SSO por nova aba (quem controla o site emite token). Aceito |
| Site embute IP privado (fingerprint de rede) | Só a URL do cérebro, já pública via `NEXT_PUBLIC_`; fora da LAN não carrega nada |

### 12.9 Mudanças por arquivo

**Site (Next)**

| Arquivo | Mudança |
|---|---|
| `src/app/(…)/chat-ia/page.tsx` (novo, no mesmo grupo de layout do AppShell) | Página que renderiza `<ChatIaEmbutido />`; se `NEXT_PUBLIC_CEREBRO_LAN_URL` ausente, `notFound()` |
| `src/components/cerebro/ChatIaEmbutido.tsx` (novo, client) | `POST /api/cerebro/sso-embed` → `src` do iframe; atributos `sandbox`, `allow`, `referrerPolicy="no-referrer"`, `title="Chat IA"`; listener de `message` com as checagens de 12.8; timeout de 8 s; painel de fallback; reemissão de token em `sessao_expirada`/`reentrar` (no máximo 1 reemissão automática por minuto, para não entrar em laço) |
| `src/app/api/cerebro/sso-embed/route.ts` (novo) | `POST`, mesmas checagens do `GET /api/cerebro/sso`, resposta `{ url }` com `no-store`. Extrair as checagens comuns para `src/lib/cerebro/sso-token.ts` (ou um helper ao lado) para as duas rotas não divergirem; `urlEntradaCerebro` ganha parâmetro `embed` |
| `src/lib/navigation/menu.ts` | `chatLan` → item interno `href: "/chat-ia"`, sem `externo`; `match` por prefixo de `/chat-ia`. `ROTA_CHAT_LAN` continua exportada (fallback "nova aba") |
| `src/components/AppShell.tsx` | Nada de lógica nova; o ramo `item.externo` fica (outros usos futuros). Só ajustar comentário |
| `src/components/CommandPalette.tsx` | Resultado "Chat IA" com `chatLan` navega para `/chat-ia` (router), não `window.open` |
| `next.config.ts` | CSP do site: acrescentar `frame-src 'self' <origem de NEXT_PUBLIC_CEREBRO_LAN_URL>` (calculada no build; ausente = não acrescenta). `frame-ancestors 'none'` do site **fica** |
| `tests/` | Teste da rota `sso-embed` (401/403/503/200 sem cache), do `menuSecundario` (href interno) e da função pura de validação de mensagem (`origin`/`source`/tipo) |

**Cérebro**

| Arquivo | Mudança |
|---|---|
| `cerebro/src/web/rotas.ts` | CSP com `frame-ancestors` vindo de config; remove `x-frame-options`; `sessaoDe` aceita `X-Cerebro-Sessao`; `entrarSso` com `embed: true` devolve `sessao` no corpo, sem `Set-Cookie`; `CorpoSso` aceita `embed?: boolean`; logout revoga sid do header; `/api/arquivos/:id` aceita `?d=` assinado; `InfoArquivo.url` assinada quando a sessão veio por header |
| `cerebro/src/web/auth-web.ts` | `assinarDownload(id, exp, sid, segredo)` / `validarDownload(...)` (HMAC, tempo constante) |
| `cerebro/src/config.ts` + `.env.example` | `CEREBRO_EMBED_ORIGENS` (padrão `https://navesa-mesa.vercel.app`), validada no boot |
| `cerebro/src/contrato.ts` | `InfoArquivo.url?: string` |
| `cerebro/ui/api.ts` | Guarda a sessão em memória; injeta `X-Cerebro-Sessao` em `chamar` e `perguntar`; `entrarSso(token, embed)` |
| `cerebro/ui/app.tsx` | Lê `embed=1` no boot; no embed: sem tela de senha, sem cabeçalho, "Sair" no rodapé, chips usam `url`, `postMessage` dos eventos de 12.5 para a origem do site (vinda do HTML servido pelo cérebro, ex. `<meta name="cerebro-site-origem">` preenchida pelo servidor a partir da config, sem script inline) |
| `cerebro/ui/estilo.css` | Variante `.embed` (sem header, altura 100%) |
| `cerebro/tests/` | Testes: header de sessão aceito/revogado; SSO embed sem `Set-Cookie`; CSP com `frame-ancestors` correto e sem XFO; download assinado (válido, expirado, sid revogado, HMAC errado); `origemOk` e `hostOk` inalterados |
| `docs/arquitetura/cerebro-servidor.md` §8 passo 13.4 | Atualizar o "Testar" para a tela embutida e o passo 9 (certificado) para obrigatório com o comando `Import-Certificate` |

### 12.10 Critérios de aceite

1. No Brave do Marcos, na rede da Navesa, clicar em "Chat IA" abre `/chat-ia` **na mesma aba**, com o menu lateral do site visível e o chat ocupando toda a área de conteúdo, sem barra de rolagem dupla e sem o cabeçalho do cérebro.
2. Entra direto (sem senha) e faz uma pergunta com resposta em streaming.
3. Recarregar `/chat-ia` (F5) entra de novo sozinho; o histórico de conversas continua lá.
4. Pedido de relatório gera o XLSX e o clique no chip baixa o arquivo pelo navegador, dentro do iframe.
5. Com o Brave em "bloquear todos os cookies de terceiros" (padrão) o fluxo 1 a 4 funciona; nenhuma resposta do cérebro em modo embed traz `Set-Cookie`.
6. Se o navegador pedir permissão de rede local, ela é pedida uma vez para `navesa-mesa.vercel.app` e lembrada. Registrar no PR o que o Brave do Marcos fez (pediu ou não) e a versão.
7. Fora da rede, com o serviço parado ou com o certificado removido do Windows: em até 8 s aparece o painel de fallback com "Tentar de novo" e "Abrir em nova aba"; "Abrir em nova aba" faz o fluxo antigo.
8. `curl -kI https://172.16.0.92:8787/` mostra `content-security-policy` com `frame-ancestors https://navesa-mesa.vercel.app` e **sem** `x-frame-options`. Uma página HTML de teste em outra origem **não** consegue emoldurar o cérebro.
9. `https://172.16.0.92:8787/` aberto direto (fora do iframe) continua igual a hoje: login por senha, cookie, cabeçalho próprio.
10. `postMessage` de outra origem ou de outra janela é ignorado (teste unitário da validação).
11. Nenhuma outra tela do site muda (diff restrito aos arquivos de 12.9); testes do site e do cérebro verdes.

### 12.11 Ajustes feitos na implementação (Dex, 08/12/2026)

O que mudou em relação a 12.2–12.9, com o mínimo necessário:

- **Formato do `?d=` (12.6):** `d=<sid>.<exp>.<mac>`, com `mac = HMAC(segredoSessao, "download|<id>|<sid>|<exp>")`. O doc previa só `<exp>.<hmac>`, mas sem o `sid` no link o servidor não consegue conferir a revogação (o download é um link comum, sem cookie nem header). O `sid` sozinho não autentica nada. O prefixo `download|` impede usar o valor da sessão como link e vice-versa (testado).
- **Sandbox com `allow-modals` (12.6):** renomear e apagar conversa usam `prompt`/`confirm` na UI do cérebro. Sem `allow-modals`, o Chromium bloqueia os dois em silêncio dentro do iframe. Sandbox final: `allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox` (continua sem `allow-top-navigation`).
- **Destino do `postMessage` (12.5):** o cérebro serve as origens de `CEREBRO_EMBED_ORIGENS` numa `<meta name="cerebro-site-origem">` (sem script inline) e manda cada aviso para **cada** origem da lista, sempre com `targetOrigin` explícito. O navegador entrega só à que for de fato a do pai. Assim não depende de `Referer` (no-referrer) nem de `location.ancestorOrigins` (só Chromium).
- **Sem `.embed` no CSS (12.7):** a UI do cérebro já não tem cabeçalho próprio (o "Sair" já fica no rodapé da lista de conversas). O modo embed muda só o comportamento (sem tela de senha, sessão em memória, avisos ao site), não o layout.
- **Altura do iframe (12.7):** em vez de um `calc(100dvh - <header>)` fixo, o componente mede o topo da área (header do AppShell e alerta de sync, quando aparece) e reajusta em `resize` e quando o corpo muda de tamanho. O resultado é o mesmo (sem rolagem dupla), sem número mágico por breakpoint.
- **Embed sem token** (iframe recarregado sozinho, sem passar pelo site): a UI mostra "Sua sessão do Chat IA expirou. Reconectando…" e manda `cerebro:sessao_expirada`. O site emite um token novo (no máximo 1 reemissão automática por minuto; acima disso, painel de fallback). "Sair" no embed mostra "Sessão encerrada." com **Entrar de novo** (`cerebro:reentrar`), sem reemissão automática.
- **`CEREBRO_EMBED_ORIGENS` vazia** (`CEREBRO_EMBED_ORIGENS=`): `frame-ancestors 'none'`, ninguém emoldura. Ausente: padrão `https://navesa-mesa.vercel.app`.
- **`POST /api/cerebro/sso-embed`** recusa (403) pedido com `Sec-Fetch-Site` diferente de `same-origin`, antes de emitir token.
- **Nenhuma env nova na Vercel:** usa só `NEXT_PUBLIC_CEREBRO_LAN_URL` e `CEREBRO_SSO_SEGREDO`, que já existem. A CSP `frame-src` é calculada no build a partir da primeira.

Pendente de validação real (só dá para testar na LAN): critérios 1 a 7 no Brave do Marcos, incluindo se o Brave pede a permissão de rede local (registrar no PR) e se `prompt`/`confirm` aparecem dentro do iframe.

### 12.12 Handoffs

- **@dex-dev:** implementar 12.9 (cérebro primeiro, depois site), com os testes listados.
- **@uma-ux:** só se o Marcos quiser revisar o painel de fallback e a posição do "Sair" no modo embed; o resto reaproveita a UI atual.
- **@quinn-qa:** foco em 12.8 (origin do `postMessage`, `frame-ancestors`, download assinado, nenhum `Set-Cookie` no embed) e no critério 11.
- **@gage-devops:** PR e deploy; conferir que `NEXT_PUBLIC_CEREBRO_LAN_URL` existe em produção no build (a CSP `frame-src` depende dela) e atualizar o serviço no servidor com `atualizar.ps1`.
