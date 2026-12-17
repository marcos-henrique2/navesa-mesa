# Arquitetura — Relatórios salvos (planilhas vivas)

> Aria (Architect) · 10/12/2026 · Revisão 2 (substitui o "Controle diário do Pátio AEROPORTO", rev. 1 no commit `af4d738`).
> Escopo aprovado pelo Marcos em 10/12/2026: generalizar o controle do pátio em **relatórios salvos**. O "Pátio Aeroporto" é o primeiro deles.
> Status: **PROPOSTA**. Nada aplicado no banco. Próximos: Marcos (seção 12) → Dara (migration 060) → Uma → Dex.

## 0. Resumo

- **Relatório salvo = definição do relatório customizado que já existe** (`RelatorioDef` + filtros + colunas do catálogo + colunas preenchíveis), guardada no banco com nome. "Salvar como relatório" no modal do Estoque; lista **"Meus relatórios"**.
- **Abrir = grade viva.** Colunas do sistema são recalculadas na hora a partir do estoque atual (o que o sync trouxe). Colunas preenchíveis são editáveis inline pelos admins; cada valor é guardado por `(relatorio_id, chassi, coluna_id)` com trava otimista e histórico append-only com autor.
- **Carros = filtro salvo ∪ incluídos à mão − ocultados à mão.** Carro que sai do filtro vai para a seção **"Saíram"** com os valores guardados; se volta, os valores voltam com o selo **"voltou"**.
- **Export XLSX/PDF e imprimir** no layout atual do motor de relatório (`src/lib/export/relatorio/*`). O XLSX já existe; o PDF do motor é novo (jsPDF + autotable, já no projeto).
- **Feed "o que mudou" é global, por chassi, e não depende de relatório**: diff do estoque no fim de cada sync (`estoque_estado` + `estoque_evento`). Cada relatório só **filtra** o feed pelos seus carros.
- **AA vira dado do catálogo**: `aa_avaliacao` (import do XLS) alimenta colunas novas do catálogo ("Custo real (AA/NBS)", "Valoriza (AA/NBS)", "Custo total sem Forplan (AA/NBS)"), disponíveis para qualquer relatório.
- **RLS admin-only** em tudo (lista da 059), funcionando também antes da 059. Dois admins (D11 revisada).

Levantamento (só leitura, 10/12/2026): pátio AEROPORTO = 273 carros, 273 chassis, 11 placas com hífen, lojas 2/9/82/86/89/93. Banco 101 MB. `auth.users` = 1. `FonteRelatorio` já prevê `"patio"`, mas só `"estoque"` é implementada (`registry.ts`); `FiltroRelatorio` hoje é **só texto para a linha de meta**, não é executável.

## 1. Decisões de base

| # | Decisão | Alternativa descartada | Por quê |
|---|---|---|---|
| R1 | **Valor preenchível por `(relatorio_id, chassi, coluna_id)`** | Valor por `(chassi, rótulo)` compartilhado entre relatórios | Dois relatórios podem ter "Mínimo" com sentidos diferentes (mesa × diretor). Compartilhar é decisão futura e explícita (Q4) |
| R2 | **`coluna_id` = uuid estável dentro da definição** | Rótulo como chave | Renomear "Compre já" para "Compre por" não pode perder valores nem histórico |
| R3 | **Identidade do carro = chassi** | Placa | Igual à D2 da Mesa. Placa só para exibir e para casar com o AA e com a inclusão manual (normalizada: `regexp_replace(upper(placa),'[^A-Z0-9]','','g')`) |
| R4 | **Colunas do sistema não são gravadas por relatório** | Snapshot por relatório | Sempre atualizadas; o histórico delas vem do diff global (seção 7), uma vez só para todos os relatórios |
| R5 | **Filtro salvo executável, versionado, avaliado no client pela mesma função do Estoque** | Filtro em SQL | A semântica dos filtros mora hoje no hook do Estoque (`vState.filtered`). Duas implementações divergiriam. Extrair uma função pura `filtrarEstoque()` e usar nos dois lugares |
| R6 | **Escrita por RPC `SECURITY INVOKER` + histórico por trigger** | Server Actions / log no app | Padrão do repo (D5 da Mesa). Trigger garante que nenhum caminho grava sem histórico |
| R7 | **Não reusar `mesa_rodada`/`mesa_decisao`** | Rodada por dia | Rodada é lote fechado (gatilho D18 não aceita carro novo), não tem coluna livre. A ponte para publicação/conferência fica para depois (seção 11) |

## 2. Modelo de dados (forma; DDL da Dara, migration `060_relatorios_salvos.sql`)

Convenções da 057: dinheiro `numeric(12,2)`, `timestamptz default now()`, `*_por uuid default auth.uid()`, append-only com guardas de UPDATE/DELETE/TRUNCATE.

### 2.1 `relatorio_salvo`

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | uuid PK | Vai na URL `/relatorios/[id]` |
| `nome` | text NOT NULL | UNIQUE (lower(nome)) entre os não arquivados |
| `fonte` | text CHECK in (`estoque`) | Outras fontes depois |
| `definicao` | jsonb NOT NULL | Ver 2.2 |
| `versao` | int NOT NULL default 1 | Trava otimista na **edição da definição** (dois admins mexendo nas colunas) |
| `arquivado_em` | timestamptz NULL | Nunca DELETE físico: valores e histórico dependem dele |
| `criado_*`, `atualizado_*` | | |

`relatorio_salvo_evento` (append-only, trigger): cada mudança de definição (`antes`/`depois` jsonb, autor). Barato: definições mudam raramente.

### 2.2 `definicao` (jsonb, validada por zod no client e por CHECK de forma no banco)

```
{ schemaVersion: 1,
  filtros: { versao: 1, lojas?: int[], patios?: text[], marcas?: text[], situacoes?: text[],
             diasMin?, diasMax?, dataEntradaDe?, dataEntradaAte?, ... },   // só filtros "salváveis" (Q1)
  colunas: [ { tipo: "catalogo", key, params?, labelOverride? }
           | { tipo: "preenchivel", id: uuid, label, formato: "moeda"|"texto"|"numero", arquivada?: bool } ],
  ordenacao?: { key|id, dir },
  totais: { incluirTotais, incluirMedia } }
```

- `preenchivel` substitui `branco` do `ColunaSaida` atual: no export vira coluna de dado (com o valor) em vez de branco. `branco` continua existindo para o relatório não salvo.
- Remover coluna preenchível = `arquivada: true` (some da grade, valores e histórico ficam; dá para restaurar).
- Filtros que dependem de contexto da tela (flags, cautelar, "em repasse", margem com FIPE, modo prioridade) **não** entram na v1 do filtro salvo: o modal avisa "este filtro não é salvo". Ver Q1.

### 2.3 `relatorio_carro` (membros à mão)

| Coluna | Nota |
|---|---|
| `relatorio_id`, `chassi` | PK |
| `acao` | CHECK in (`incluir`, `ocultar`) |
| `placa` | Placa no momento da ação (exibição) |
| `criado_*` | |

Membros = `filtrarEstoque(veiculos_atual, filtros)` ∪ `incluir` − `ocultar`. Desfazer = DELETE da linha (gravado no histórico por trigger em `relatorio_carro_evento`, append-only). Incluir por placa: busca em `veiculos_atual` por `placa_norm`; placa fora do estoque atual é recusada ("não está no estoque") na v1.

### 2.4 `relatorio_valor` (estado atual por célula)

| Coluna | Tipo | Nota |
|---|---|---|
| `relatorio_id`, `chassi`, `coluna_id` | | PK |
| `valor_num` | numeric(12,2) NULL | `moeda` e `numero` (CHECK >= 0 só em `moeda`? ver Q5) |
| `valor_texto` | text NULL, length <= 1000 | `texto` |
| `versao` | int NOT NULL default 1 | Trava otimista |
| `atualizado_em`, `atualizado_por` | | |

Índice (`relatorio_id`, `chassi`). O formato vive na definição; a RPC confere que `coluna_id` existe na definição e grava no campo certo.

### 2.5 `relatorio_valor_evento` (histórico append-only, por trigger)

`id` identity, `relatorio_id`, `chassi`, `coluna_id`, `coluna_label` (rótulo no momento), `placa`, `antes_num`/`depois_num`, `antes_texto`/`depois_texto`, `origem` (`tela`, `sql`), `criado_em`, `criado_por`. Índices (`relatorio_id`, `chassi`, `coluna_id`, `id desc`) e (`relatorio_id`, `criado_em`).

### 2.6 `aa_avaliacao` + `aa_avaliacao_import` (sem mudança em relação à rev. 1)

`aa_avaliacao`: `aa_id` PK (idx 0), `data_avaliacao` (idx 3), `status` normalizado (idx 13), `placa`/`placa_norm` (idx 16), `valor_avaliado` (idx 20), `valor_top_dealer` (idx 36), `import_id`, `atualizado_em`. `aa_avaliacao_import`: `arquivo_sha256` UNIQUE, contagens, autor. Escrita pela RPC `aa_importar_avaliacoes(p jsonb)` (upsert por `aa_id`). Só essas 6 colunas entram no banco.

### 2.7 Diff global do estoque (seção 7): `estoque_estado`, `estoque_evento`, `estoque_diff_execucao`

### 2.8 Volume (banco free)

| Tabela | Estimativa |
|---|---|
| `relatorio_valor` | 273 carros × 4 colunas ≈ 1.100 linhas por relatório tipo Pátio |
| `relatorio_valor_evento` | < 5 MB/ano realista; ~30 MB/ano no pior caso (2 edições/carro/dia) |
| `estoque_estado` | ~1.100 linhas (estoque inteiro), < 300 KB |
| `estoque_evento` | < 100 eventos/dia no grupo → < 10 MB/ano |
| `aa_avaliacao` | milhares de linhas × ~150 B → < 2 MB |

## 3. Colunas do catálogo novas (AA)

Em `src/lib/export/colunas-estoque.ts` (catálogo do estoque). A linha (`VeiculoExportavel`) ganha `aa: AvaliacaoEscolhida | null`, resolvida uma vez por carro.

| Key | Rótulo | Regra |
|---|---|---|
| `custo_real_aa` | Custo real (AA/NBS) | AA (só com `valor_avaliado` > 0): `valor_avaliado`; senão `calcularCustoReal(valor_aquisicao, valoriza)` |
| `valoriza_aa` | Valoriza (AA/NBS) | AA: `max(0, valor_aquisicao − valor_avaliado)` (sem aquisição: `valor_top_dealer`); senão `valoriza` (TIPO 11) |
| `custo_total_sem_forplan_aa` | Custo total sem Forplan (AA/NBS) | `custo_real_aa + (custo_total − (valor_aquisicao − valoriza_nbs)) − custo_forplan` |
| `fonte_custo` | Fonte do custo | `AA` / `NBS` (no XLSX vira coluna; na grade, selo) |

**Escolha da avaliação** (`src/lib/aa/escolher-avaliacao.ts`, puro): por `placa_norm`, status com prioridade **UTILIZADO > REPASSE > AGUARDANDO MESA**; dentro do mesmo status, `data_avaliacao` mais recente (empate: maior `aa_id`). Nenhuma das três → NBS com selo. **Sem corte de 60 dias** (decisão do Marcos).

- FIPE: **hoje o relatório customizado é mais frouxo** — `VeiculosTable.tsx` (`fipePorChassi`) aceita qualquer item com `plausibilidadeVerificada`, sem checar `score ≥ 0,6` nem `fipe_referencia`. Para não mudar o relatório não salvo em silêncio, criar a coluna nova `fipe_confirmada` ("FIPE (confirmada)") com `isFipeConfirmado`, usada pelo Pátio Aeroporto; a `fipe` atual fica como está (Q11).
- Cálculo em **centavos inteiros** dentro dessas colunas (as existentes usam float; ver R5 nos riscos).
- **Teste de ouro:** o último XLSX manual "Pátio AEROPORTO" do Marcos como fixture; o relatório salvo "Pátio Aeroporto" exportado com os mesmos dados de entrada tem que bater ao centavo nas 273 linhas.

## 4. Fluxos

### 4.1 Salvar (Estoque)

`ConfigurarRelatorioEstoqueModal` ganha **"Salvar como relatório"** ao lado de "Gerar". Pede nome; mostra quais filtros da tela vão junto e quais não (2.2). As colunas em branco do modal viram `preenchivel` com formato escolhido (padrão `texto`; `moeda` se o rótulo contém "valor", "mínimo", "compre" — só sugestão). Chama `relatorio_salvar(p jsonb)` com `chave_idempotencia`. Único toque em `/veiculos`: um botão dentro do modal (sem redesenhar a tela, regra do PR #70; mockup da Uma antes).

### 4.2 Lista e grade

- `/relatorios`: "Meus relatórios" (nome, nº de carros agora, última edição e por quem, mudanças desde ontem). Item novo no menu lateral (não é a tela de Estoque).
- `/relatorios/[id]`: barra (nome, filtros, "dados do NBS de HH:MM", "AA importado em DD/MM"), feed recolhível (seção 7), grade (colunas na ordem da definição; preenchíveis com fundo amarelo como no XLSX), seção **"Saíram"** no fim, ações **Baixar Excel · Baixar PDF · Imprimir · Adicionar carro · Editar colunas e filtros · Arquivar**.
- Grade: TanStack Table (já usada no Estoque), sem virtualização até ~1.000 linhas.

### 4.3 "Saíram" e "voltou"

- **Saíram** = chassis com valores em `relatorio_valor` (ou `incluir` manual) que **não** são membros hoje. Mostra os valores guardados e o motivo, lido do `estoque_evento` mais recente do chassi: "vendido/saiu do estoque em DD/MM", "mudou de pátio para X em DD/MM". Sem dado de sistema atual (o carro não está em `veiculos_atual`): mostra placa/modelo do último `estoque_estado`.
- **Voltou** = membro hoje, com valores guardados, e há um `estoque_evento` de saída/mudança depois da última edição de valor. Selo "voltou em DD/MM · valores de DD/MM".
- Não existe tabela de membros por relatório: a pertinência é derivada (filtro + manuais) e o "quando saiu" vem do log global. Limite: se o **filtro** do relatório for editado, carros podem "sair" sem evento de estoque (o selo diz "saiu do filtro").

### 4.4 Edição de célula e concorrência

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | Último salva vence | Trivial | Perde valor em silêncio |
| 2 | **Trava otimista por célula** (recomendado) | Nunca sobrescreve sem saber; células diferentes nunca conflitam | Conflito pede decisão |
| 3 | Lock "Fulano está editando" | Evita conflito | Lock órfão; precisa de presença |

`relatorio_salvar_valor(relatorio_id, chassi, coluna_id, valor, versao_esperada)`: versão igual → grava e devolve a nova; diferente → não grava e devolve valor/autor/hora atuais; a célula fica laranja "Ana mudou para R$ 52.000 às 14:02 · [Manter o meu] [Usar o dela]". Valor igual → no-op sem evento. Validação na célula com `src/lib/mesa/limites.ts`/`validar.ts` (`PARECE_MILHAR` bloqueia; `ABAIXO_CUSTO`, `ACIMA_FIPE` avisam) **só** em colunas `moeda` marcadas como preço (Q6).

### 4.5 Export e impressão

- **XLSX:** `montarRelatorio` + `montarWorkbookRelatorio` (já extraído na Fatia 1 da Mesa) com a definição salva; preenchíveis saem como colunas de dado preenchidas, mesmo fundo amarelo. Mesmo título/meta de hoje ("Relatório <nome> · Filtros: …"). Seção "Saíram" fica fora do export padrão (opção "incluir saíram" na Fatia 1 se o Marcos quiser, Q7).
- **PDF:** `src/lib/export/relatorio/renderer-pdf.ts` novo, jsPDF + autotable (padrão de `relatorio-gerencial-estoque-pdf.ts`), paisagem, mesma ordem de colunas. É o que `SaidaFormato = "pdf"` já previa.
- **Imprimir:** abre o PDF numa aba e chama `print()`. Uma folha de estilo de impressão da grade daria layout diferente do PDF; um caminho só.

## 5. Pátio Aeroporto (primeiro relatório)

Criado pelo Marcos na tela (Q2; a 060 **não** tem seed). Definição: filtro `patios: ["AEROPORTO"]`; colunas **nesta ordem** (decisão do Marcos, 11/12/2026, revista em 17/12/2026: **Loja é opcional** — só entra se escolhida e, nesse caso, em 1º; **Placa é obrigatória**, logo depois da Loja ou em 1º sem Loja): **Loja · Placa** · Modelo · Ano/Modelo · KM · Dias parados · FIPE (confirmada) · Custo real sem valoriza (AA/NBS) · Valoriza (AA/NBS) · Custo total sem Forplan (AA/NBS) · **Valor mínimo** (moeda) · **Compre já** (moeda) · **Valor na Webmotors** (moeda) · **Observação** (texto).

**Para o Dex (ordem de colunas):** `ordenarColunasFixas` (definicao.ts) põe `loja` em 1º só se escolhida e `placa` logo depois (sempre presente); as demais seguem a escolha do usuário. Relatórios antigos com Loja salva não são migrados — a Loja sai pelo "Editar colunas". A ordem vive em `relatorio_salvo.definicao.colunas` (o banco não reordena nada).

## 6. RLS (antes e depois da 059)

Tabelas: `relatorio_salvo`, `relatorio_salvo_evento`, `relatorio_carro`, `relatorio_carro_evento`, `relatorio_valor`, `relatorio_valor_evento`, `aa_avaliacao`, `aa_avaliacao_import`, `estoque_estado`, `estoque_evento`, `estoque_diff_execucao`.

| Momento | Policies |
|---|---|
| 060 antes da 059 | `authenticated_all_access` `TO authenticated`, `(select auth.uid()) is not null` (forma da 054) |
| 059 aplicada | `perfil_select` + `perfil_admin_insert/update/delete` com `(select public.auth_is_admin())` (só admin, como `mesa_*`). Eventos e estado: só SELECT; escrita via trigger/função |

Garantia nas duas ordens: (1) a Dara acrescenta as 11 tabelas à lista admin-only da 059 (não aplicada, branch `feat/acesso-por-perfil`); (2) a 060 é idempotente e condicional (`to_regprocedure('public.auth_is_admin()')` + policy `perfil_select` presente em `mesa_rodada` → ramo admin; senão ramo atual). `cerebro_leitor`: SELECT em todas (igual A7 da Mesa). Views novas com `security_invoker = on`.

**Dois admins (D11 revisada), ordem obrigatória:**
1. Aplicar a **058** com `auth.users` = 1 (o seed aborta com 2 usuários e nenhum admin).
2. Criar a conta da 2ª pessoa no Dashboard (signup público desligado).
3. SQL Editor: `select public.admin_salvar_perfil('<e-mail>', 'admin', '<Nome>');`
4. Ensaio da 059 com teste novo: "2º admin lê e escreve `relatorio_valor`; vendedor de teste lê 0" → aplicar a **059**.
5. A 060 vai antes ou depois.

Autor nos históricos: `perfis.nome` (admin lê `perfis`). Antes da 058 não há nome legível pelo browser: mostrar "você"/"outro usuário".

## 7. Feed "o que mudou" (diff global do sync)

### 7.1 Opções

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | Diff entre snapshot atual e anterior de `veiculos` | Sem tabela nova | A 055 poda snapshots; snapshot parcial vira "saiu tudo"; não cobre FIPE nem AA |
| 2 | **Último estado visto por chassi + função de diff idempotente** (recomendado) | Independe de snapshot; cobre NBS, FIPE e AA; rodar 2× = 0 eventos | Uma tabela de ~1.100 linhas |
| 3 | Trigger em `veiculos` | Imediato | Trigger por linha no caminho pesado do sync (774 mil linhas) |
| 4 | Diff por relatório | Feed exato do relatório | Repete o trabalho por relatório; relatório criado hoje não teria passado |

### 7.2 Forma

- **`estoque_estado`** (PK `chassi`, estoque **inteiro**): `placa`, `cod_empresa`, `patio`, `modelo`, `no_estoque` bool, `valor_aquisicao`, `valoriza`, `custo_total`, as 8 categorias da 040 (`custo_revisoes`, `custo_forplan`, `custo_holdback`, `custo_acessorios`, `custo_adm`, `custo_impostos`, `custo_comissoes`, `custo_despesas_gerais`), `preco_venda`, `fipe_confirmada`, `aa_id`/`aa_valor_avaliado`/`aa_valor_top_dealer`, `visto_em`.
- **`estoque_evento`** (append-only): `id`, `chassi`, `placa`, `tipo` CHECK in (`entrou`, `saiu`, `mudou_patio`, `mudou_loja`, `campo`), `campo`, `antes`/`depois` numeric(12,2), `antes_texto`/`depois_texto` (pátio/loja), `origem` (`nbs`, `fipe`, `aa`), `execucao_id`, `criado_em`. Índices (`criado_em`), (`chassi`, `id desc`).
- **`estoque_diff_execucao`**: `id`, `criado_em`, `origem`, `snapshot_id` (sem FK), `eventos`, `alerta`. Alimenta o selo "dados do NBS de HH:MM".
- **`estoque_registrar_diff(p_origem text)`**: `SECURITY DEFINER`, `search_path=''`, EXECUTE só `service_role` e admin. Set-based, `IS DISTINCT FROM` em numeric (exato). `dias_patio` e `km` não são vigiados. Primeira execução só preenche o estado. **Guarda:** se o estoque atual vier com < 80% das linhas do estado, não grava `saiu` e marca `alerta`.
- FIPE confirmada no SQL: expressão equivalente a `isFipeConfirmado`; `tests/fipe-paridade.test.ts` fixa `FIPE_SCORE_MIN` dos dois lados.
- **Quem chama:** `scripts/sync-nbs/index.ts` uma vez no fim de `main()` (depois de veículos e FIPE; falha não derruba o sync, vai para `sync_log` com fonte `estoque_diff`); a RPC de import AA no fim (`origem='aa'`). Opcional: `pg_cron` a cada 2 h como rede (idempotente).
- Os eventos de **valor manual** já estão em `relatorio_valor_evento`.

### 7.3 Feed e destaque no relatório

- View `relatorio_feed` não é necessária: o client busca `estoque_evento` dos chassis membros (+ "Saíram") desde o corte e `relatorio_valor_evento` do relatório, e agrupa em `src/lib/relatorios/feed.ts` (puro).
- **Painel por categoria** (decidido): Entraram · Saíram · Custos (por categoria: "Revisões +R$ 850") · FIPE · AA · Valores alterados (por quem). Clique leva à linha.
- **Destaque na grade:** célula com evento desde o corte ganha fundo suave + tooltip "era X · por Y/NBS · HH:MM"; carro que entrou, selo "novo". Corte padrão **00:00 de ontem**; alternativa da Uma "desde a minha última visita" pendente (Q3). Se aprovada: `relatorio_visita(relatorio_id, user_id, visto_em)` (1 linha por pessoa por relatório, UPDATE ao abrir), custo desprezível.

### 7.4 Latência real

| Fonte | Latência |
|---|---|
| Edição do outro admin | ~1 s (Realtime `postgres_changes` em `relatorio_valor` filtrado por `relatorio_id`; respeita RLS) |
| Gastos, custo, entrada/saída do NBS | **até 2 h** (intervalo do sync, decidido) + duração do sync. Realtime em `estoque_diff_execucao` (INSERT) recarrega a grade |
| FIPE | quando o batch do sync roda (cota da API) |
| AA | quando alguém importa o XLS |

Realtime no free: 200 conexões, 2 milhões de mensagens/mês; dois usuários não chegam perto. Até a Fatia 2, a grade recarrega valores ao focar a aba e a cada 30 s.

## 8. Import AA

Botão "Importar avaliações do AA" na lista `/relatorios` (é dado global, não de um relatório). Parser puro `src/lib/aa/parser-avaliacoes.ts`: o XLS do AA é HTML disfarçado (ver `src/lib/parsers/auto-avaliar-ofertas-xls.ts`); colunas pelo **cabeçalho**, índices 0/3/13/16/20/36 só como conferência. Resumo antes de gravar (lidas, novas, atualizadas, carros do estoque afetados, "custo de N carros muda de NBS para AA"). Mesmo sha256 = no-op. No fim, chama `estoque_registrar_diff('aa')`. Selo "AA importado em DD/MM HH:MM", amarelo se > 1 dia.

## 9. Histórico "como estava em DD/MM" (Fatia 3)

Para cada (chassi, campo/coluna), último evento com `criado_em <= corte` (`DISTINCT ON`, coberto pelos índices), em `relatorio_valor_evento` (preenchíveis) e `estoque_evento` (sistema). Membros na data = chassis com `estoque_estado` reconstruído no corte que passam no filtro + manuais vigentes no corte (`relatorio_carro_evento`). Só vale a partir do primeiro diff: **ligar o diff no sync o quanto antes** (mesmo antes da Fatia 2) para acumular passado. Export XLSX "como estava em DD/MM" sai da mesma reconstrução.

## 10. Arquivos afetados

| Caminho | Mudança | Dono |
|---|---|---|
| `supabase/migrations/060_relatorios_salvos.sql` (novo) | Seção 2, 6, 7 | Dara |
| `supabase/migrations/059_rls_por_perfil.sql` + ensaio (branch acesso) | + 11 tabelas admin-only; teste do 2º admin | Dara |
| `docs/arquitetura/acesso-por-perfil.md` (branch acesso) | D11 → dois admins; ordem da seção 6 | Dara |
| `src/lib/export/relatorio/tipos.ts` | `ColunaSaida` + `{tipo:"preenchivel"}`; `FiltroEstoqueSalvo` | Dex |
| `src/lib/export/relatorio/motor.ts` | Resolve `preenchivel` com um mapa `(chassi, coluna_id) → valor` | Dex |
| `src/lib/export/relatorio/renderer-pdf.ts` (novo) | PDF do motor | Dex |
| `src/lib/export/colunas-estoque.ts` | 4 colunas AA + `fipe_confirmada` (seção 3) | Dex |
| `src/lib/inventory/filtrar-estoque.ts` (novo, puro) | Extraído do hook do Estoque; o Estoque passa a chamar daqui (sem mudança visual) | Dex |
| `src/lib/aa/` (novo): `parser-avaliacoes.ts`, `escolher-avaliacao.ts`, `queries.ts` | | Dex |
| `src/lib/relatorios/` (novo): `tipos.ts`, `definicao.ts` (zod), `membros.ts`, `feed.ts`, `historico.ts`, `queries.ts` (paginado como `mesa/paginar.ts`) | | Dex |
| `src/components/veiculos/ConfigurarRelatorioEstoqueModal.tsx` | Botão "Salvar como relatório" | Uma → Dex |
| `src/app/relatorios/page.tsx`, `src/app/relatorios/[id]/page.tsx` (novos) e `src/components/relatorios/*` | Lista e grade | Uma → Dex |
| `src/lib/navigation/menu.ts`, `src/components/icones-menu.ts` | Item "Relatórios" | Dex |
| `scripts/sync-nbs/index.ts` | `rpc('estoque_registrar_diff', {p_origem:'nbs'})` no fim | Dex; deploy no servidor via Gage |
| `src/lib/mesa/validar.ts`, `limites.ts` | Só exportar o que for reusado | Dex |
| `tests/*` | Ouro do Pátio (centavo), escolha AA, parser AA, `filtrarEstoque` = comportamento atual do Estoque, membros/saíram/voltou, trava otimista, paridade FIPE | Dex/Quinn |

Next 16: ler `node_modules/next/dist/docs/` sobre `params` assíncrono antes de criar `[id]`.

## 11. Fatias

| Fatia | Entrega | Pronto quando |
|---|---|---|
| **1** | 060 (relatórios, valores, carros manuais, históricos, RLS dupla; **`aa_avaliacao` e `estoque_*` já criadas** para não fazer 2 migrations); `filtrarEstoque` extraído; "Salvar como relatório"; `/relatorios` e grade editável com trava otimista; histórico por célula; incluir/ocultar carro por placa; "Saíram"/"voltou" (motivo genérico até o diff existir); export XLSX/PDF e imprimir; colunas AA no catálogo (caem em NBS + selo enquanto não há import) | Dois navegadores na mesma célula mostram o conflito; Estoque com o mesmo resultado de filtro de antes; ouro bate ao centavo nos carros de fonte NBS |
| **2** | Import AA; `estoque_registrar_diff` no sync e no import; feed por categoria; destaque; Realtime | Ouro bate nas 273 linhas; 2 syncs seguidos = 0 eventos; sync parcial não gera saídas; edição aparece no outro em ~1 s |
| **3** | "Como estava em DD/MM" (grade e XLSX); ponte para a Mesa (rodada a partir do relatório → publicar/conferência) | |

**Atenção:** com o AA só na Fatia 2, o "Pátio Aeroporto" da Fatia 1 **não bate** com o XLSX manual nos carros com avaliação AA (custo cai no NBS, com selo). Se o Marcos for largar o Excel manual já na Fatia 1, puxar o import AA para a Fatia 1 (Q8). Recomendo também ligar `estoque_registrar_diff` no sync **já na Fatia 1** (só a chamada; o feed vem na 2) para acumular histórico.

## 12. Decisões abertas para o Marcos

| # | Pergunta | Proposta |
|---|---|---|
| Q1 | Quais filtros do Estoque são salváveis na v1? | Loja, pátio, marca, situação, dias parado, data de entrada. Ficam de fora flags, cautelar, "em repasse", margem e modo prioridade (dependem de outros dados; entram depois sob demanda) |
| Q2 | "Pátio Aeroporto": seed na migration ou o Marcos cria na tela? | Criar na tela (testa o fluxo real) |
| Q3 | Destaque desde 00:00 de ontem ou "desde a minha última visita" (Uma)? | Última visita com fallback para 00:00 de ontem na primeira abertura; custo desprezível |
| Q4 | Valores preenchíveis são por relatório ou compartilhados entre relatórios com a mesma coluna? | Por relatório (R1). Compartilhar depois, se aparecer o caso |
| Q5 | Coluna `numero` aceita negativo? | Não na v1 (mesmo CHECK da moeda) |
| Q6 | Avisos de preço (abaixo do custo, acima da FIPE) valem em toda coluna `moeda` ou só nas marcadas "é preço de venda"? | Só nas marcadas (flag na coluna); "Webmotors" fica sem aviso de custo |
| Q7 | O export inclui a seção "Saíram"? | Não por padrão; checkbox no export |
| Q8 | O Excel manual será abandonado já na Fatia 1? | Se sim, o import AA sobe para a Fatia 1 |
| Q9 | A 2ª admin precisa ver tudo (vendas, leads, cérebro)? | Mantido "admin" por decisão; registrar que é acesso total |
| Q10 | Quem pode arquivar ou editar colunas de um relatório? | Qualquer admin, com histórico da definição |
| Q11 | A coluna FIPE do relatório customizado atual também passa a exigir a FIPE confirmada (score + referência)? | Sim, mas como mudança separada e avisada; na Fatia 1 só a coluna nova `fipe_confirmada` |

## 13. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R1 | Tabelas novas fora da lista da 059 → vendedor lê custos | Seção 6 (lista + 060 condicional) e teste no ensaio |
| R2 | Extrair `filtrarEstoque` do hook muda o resultado do Estoque | Teste de caracterização antes de extrair (mesmas entradas → mesma lista) |
| R3 | Filtro salvo deixa de bater quando o Estoque ganha filtro novo | `filtros.versao` + filtro desconhecido = erro visível na abertura do relatório, nunca ignorado em silêncio |
| R4 | Definição editada por um admin enquanto o outro edita células | `versao` na definição; célula de coluna arquivada recusa gravação com mensagem |
| R5 | Float nas colunas do catálogo desvia centavo | Colunas AA em centavos inteiros; ouro ao centavo; avaliar migrar as existentes (fora do escopo) |
| R6 | XLS do AA muda de layout | Colunas pelo cabeçalho; resumo antes de gravar |
| R7 | Import AA esquecido | Selo de data, amarelo > 1 dia |
| R8 | Sync parcial gera "saíram 200" | Guarda de 80% em `estoque_registrar_diff` |
| R9 | Expectativa de tempo real para gastos | Selo "NBS de HH:MM" sempre visível |
| R10 | `estoque_registrar_diff` é DEFINER e escreve | Sem parâmetro de dado, `search_path=''`, EXECUTE só `service_role`/admin |
| R11 | Seed da 058 aborta se a conta da 2ª admin existir antes | Ordem da seção 6 |
| R12 | Muitos relatórios grandes no free | 1 relatório de 1.000 carros × 10 colunas = 10 mil linhas de valor (~2 MB). Alerta se o banco passar de 350 MB |

## 14. Handoff

- **@dara-data-engineer:** seções 2, 6 e 7 (060), 059 (lista + ensaio do 2º admin), doc de acesso (D11).
- **@uma-ux:** "Salvar como relatório" no modal, `/relatorios`, grade (preenchíveis, conflito, histórico da célula, saíram/voltou, feed), import AA. Mockup aprovado antes do Dex (regra do PR #70).
- **@dex-dev:** caracterização + extração de `filtrarEstoque` primeiro; depois seções 3, 4, 8; ouro ao centavo.
- **@quinn-qa:** ouro, conflito em 2 navegadores, Estoque sem regressão de filtro, RLS nas duas ordens de migration.
