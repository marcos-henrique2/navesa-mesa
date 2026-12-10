# Arquitetura — Controle diário do Pátio AEROPORTO

> Aria (Architect) · 10/12/2026 · Base: decisões do Marcos de 10/12/2026 e o XLSX manual "Relatório Pátio AEROPORTO".
> Status: **PROPOSTA**. Nada foi aplicado no banco. Próximos: Marcos (seção 10) → Dara (migration 060) → Uma (tela) → Dex.

## 0. Resumo

- **Tabela viva por chassi, não rodada.** O controle do pátio é uma planilha contínua; a Mesa (057) é um lote fechado por rodada. Forçar o pátio em `mesa_rodada` quebra: carro que entra no meio do dia não pode entrar numa rodada que já tem upload (gatilho D18), e `mesa_decisao` não tem Webmotors.
- **Só as 4 colunas manuais são gravadas.** As 10 calculadas (FIPE, custos, dias…) são lidas na hora de `veiculos_atual` + `fipe_batch` + `aa_avaliacao`, pela **mesma** função TS da tela e do Excel.
- **Histórico = log de eventos por célula**, escrito por trigger. "Como estava ontem" é reconstruído do log. Nada de snapshot diário.
- **Mudanças do sync também viram eventos** (seção 7A): ao fim de cada sync, uma função SQL compara o estoque atual do pátio com uma tabela de **último estado visto** (~273 linhas) e grava só o que mudou (entrou, saiu, custo, valoriza, FIPE, AA). Isso alimenta o feed "o que mudou hoje" e o destaque na tabela.
- **"Tempo real", honesto:** edições manuais entre os dois usuários aparecem em ~1 s (Supabase Realtime). Gastos, entradas e saídas só chegam quando o NBS sincroniza (**a cada 2 h**); entre um sync e outro, a tela mostra "dados do NBS de HH:MM".
- **Concorrência = trava otimista por célula** (`versao`). Duas pessoas em células diferentes do mesmo carro nunca conflitam; na mesma célula, a segunda recebe "Fulano mudou para X às 14:02".
- **Reuso da Mesa:** rota e menu dentro de `/mesa`, `limites.ts`/`validar.ts`, parse BR de valor, motor de relatório XLSX e, na Fatia 3, a ponte "mandar para publicação" que cria uma rodada e reusa publicar/conferência.
- **AA entra por import do XLS na própria tela**, numa tabela `aa_avaliacao` (upsert por ID do AA). Sem API.
- **2º admin:** aplicar a 058 **antes** de criar a conta dele (o seed da 058 aborta com 2 usuários), depois `admin_salvar_perfil(...,'admin',...)`. As tabelas novas entram na lista da 059.

Levantamento (só leitura, 10/12/2026): `veiculos_atual where patio='AEROPORTO'` = 273 linhas, 273 chassis distintos, 0 sem placa, **11 placas com hífen**, lojas 2, 9, 82, 86, 89, 93. Banco 101 MB. `auth.users` = 1. Nenhuma tabela de avaliação do AA no banco.

## 1. Decisões de base

| # | Decisão | Alternativa descartada | Por quê |
|---|---|---|---|
| P1 | **Tabelas próprias `patio_*`** com estado atual por célula | Reusar `mesa_rodada`/`mesa_decisao` com uma rodada por dia | Ver seção 4. Rodada diária copia ~273 itens por dia, carrega o valor de ontem à força e não aceita carro novo depois do primeiro upload |
| P2 | **Identidade = chassi** (igual à D2 da Mesa) | Placa | Placa muda (Mercosul) e vem com hífen; chassi não. Placa só para exibir e para casar com o AA (que não tem chassi) |
| P3 | **Calculadas não são gravadas** | Snapshot diário das 14 colunas | 273 × 14 por dia é desperdício no plano free; o custo já tem histórico nos snapshots de `veiculos`. Cada evento manual guarda `custo_real` e `fipe` do momento (contexto barato) |
| P4 | **Cálculo em TS puro, em centavos inteiros** (`src/lib/patio/linha.ts`) | View SQL | Reusa `calcularCustoReal` e `isFipeConfirmado` (fonte única; a view duplicaria `FIPE_SCORE_MIN`). Centavos inteiros = sem erro de float. Tela e XLSX chamam a mesma função |
| P5 | **Escrita por RPC `SECURITY INVOKER`** (padrão D5 da Mesa) | Server Actions | O repo não tem `"use server"`; a RLS faz a guarda |
| P6 | **Log escrito por trigger**, não pela RPC | Log escrito no app | Nenhum caminho (RPC, SQL Editor, import) grava valor sem histórico |

## 2. Modelo de dados (forma; o DDL é da Dara, migration `060_controle_patio.sql`)

Convenções da 057: dinheiro `numeric(12,2)`, `timestamptz default now()`, `*_por uuid default auth.uid()`, `placa_norm = regexp_replace(upper(placa),'[^A-Z0-9]','','g')` (resolve `PRJ-0991`).

### 2.1 `patio_valor`: estado atual, uma linha por (chassi, campo)

| Coluna | Tipo | Nota |
|---|---|---|
| `chassi` | text NOT NULL | PK (`chassi`, `campo`) |
| `campo` | text CHECK in (`minimo`, `compre_ja`, `webmotors`, `observacao`) | Uma linha por célula: a trava otimista é por célula |
| `valor_num` | numeric(12,2) NULL CHECK >= 0 | Os 3 valores em reais |
| `valor_texto` | text NULL CHECK length <= 500 | Observação |
| | CHECK: `observacao` usa só `valor_texto`; os outros só `valor_num` | |
| `versao` | int NOT NULL default 1 | +1 a cada mudança |
| `atualizado_em`, `atualizado_por` | | |

Valor NULL = célula apagada (a linha fica, o log registra). Sem CHECK `compre_ja >= minimo` no banco: com edição por célula, a ordem de digitação travaria a pessoa no meio. Vira aviso na tela (seção 6).

### 2.2 `patio_valor_evento`: log append-only (o histórico)

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | bigint identity PK | Ordem total |
| `chassi`, `campo` | | Índice (`chassi`, `campo`, `id desc`) |
| `placa` | text | Placa do momento (busca no histórico) |
| `antes_num`, `depois_num` | numeric(12,2) NULL | |
| `antes_texto`, `depois_texto` | text NULL | |
| `origem` | text CHECK in (`tela`, `xlsx`, `sql`) | `xlsx` reservado (seção 8) |
| `custo_real_momento`, `fipe_momento` | numeric(12,2) NULL | Contexto: contra qual custo/FIPE a pessoa decidiu |
| `criado_em`, `criado_por` | | Índice em `criado_em` |

Guardas: trigger AFTER INSERT/UPDATE em `patio_valor` grava o evento (só se o valor mudou). UPDATE/DELETE/TRUNCATE proibidos no log (mesmo padrão da 057).

**Volume:** ~150 B por evento com índices. Pior caso, 273 carros × 2 edições/dia = ~550 eventos/dia ≈ 30 MB/ano. Realista: < 5 MB/ano. Sem retenção na Fatia 1.

### 2.3 `aa_avaliacao` + `aa_avaliacao_import`: dados do relatório de avaliações do AA

`aa_avaliacao`

| Coluna | Origem no XLS | Nota |
|---|---|---|
| `aa_id` | idx 0 `ID` | **PK** (o ID do AA é estável; reimport atualiza status) |
| `data_avaliacao` | idx 3 | `timestamptz` |
| `status` | idx 13 | text, normalizado (upper, sem acento) |
| `placa`, `placa_norm` | idx 16 | `placa_norm` gerada; índice (`placa_norm`, `data_avaliacao desc`) |
| `valor_avaliado` | idx 20 | numeric(12,2) |
| `valor_top_dealer` | idx 36 | numeric(12,2) |
| `import_id` | | último import que tocou a linha |
| `atualizado_em` | | |

`aa_avaliacao_import`: `id`, `arquivo_nome`, `arquivo_sha256` UNIQUE (mesmo arquivo = no-op), `linhas_lidas`, `inseridas`, `atualizadas`, `criado_em`, `criado_por`.

Escrita pela RPC `aa_importar_avaliacoes(p jsonb)` (upsert por `aa_id`). Só as 6 colunas: nada de nome de cliente/CPF do arquivo entra no banco.

### 2.4 Chave: carro que sai e volta

- Sai do pátio (vendido, transferido para outro pátio): some da tela porque a tela parte de `veiculos_atual where patio='AEROPORTO'`. `patio_valor` e o log **ficam**.
- Volta (mesmo chassi): os valores antigos reaparecem com o selo **"voltou ao pátio · valores de DD/MM"**. Decisão aberta Q3: manter (proposta) ou limpar.
- Troca de placa: nada muda (chave é chassi).

### 2.5 RLS (precisa funcionar antes e depois da 059)

| Momento | Policies em `patio_valor`, `patio_valor_evento`, `aa_avaliacao`, `aa_avaliacao_import` |
|---|---|
| 060 aplicada **antes** da 058/059 | `authenticated_all_access` `TO authenticated` com `(select auth.uid()) is not null` (forma da 054) |
| 059 aplicada | `perfil_select` e `perfil_admin_insert/update/delete`, todos `(select public.auth_is_admin())` (**A** = só admin, como `mesa_*`) |

As tabelas da seção 7A (`patio_estado`, `patio_sync_evento`, `patio_sync_execucao`) seguem a mesma regra, só com SELECT (escrita só pela função). Como garantir: (1) a Dara **acrescenta as tabelas `patio_*`/`aa_*` à lista da 059** (ainda não aplicada, na branch `feat/acesso-por-perfil`), para a 059 trocar a policy como faz com `mesa_*`; (2) a 060 é idempotente e escolhe o ramo: `if to_regprocedure('public.auth_is_admin()') is not null and exists(policy perfil_select em mesa_rodada)` → cria as policies admin; senão → `authenticated_all_access`. Assim a ordem 060→059 e 059→060 dão o mesmo resultado. `cerebro_leitor`: SELECT nas 4 (igual A7 da Mesa). Escrita e EXECUTE nunca.

## 3. Cálculo das colunas (`src/lib/patio/linha.ts`, puro, centavos inteiros)

Entrada: linha de `veiculos_atual` (patio = 'AEROPORTO'), `fipe_batch` por chassi, avaliação AA escolhida, `patio_valor` do chassi.

| Coluna do XLSX | Regra |
|---|---|
| Placa | `placa` exibida como veio; casamento sempre por `placa_norm` |
| Loja | nome da loja por `cod_empresa` (mesmo mapa do relatório atual) |
| Modelo, Ano/Modelo, KM, Dias parados | `modelo`, `ano_fabricacao/ano_modelo` (`formatAno`), `km`, `dias_patio` |
| FIPE | `preco_fipe` só se `isFipeConfirmado` (score ≥ 0,6, `plausibilidade_verificada`, `fipe_referencia` não nula); senão vazio |
| Fonte do custo | **AA** se existe avaliação da placa com status ∈ {UTILIZADO, REPASSE, AGUARDANDO MESA}; senão **NBS** |
| Custo real | AA: `valor_avaliado`. NBS: `valor_aquisicao − valoriza` (`calcularCustoReal`) |
| Valoriza | AA: `valor_top_dealer`. NBS: `valoriza` (TIPO 11) |
| Custo total sem Forplan | `custo_real + (custo_total − (valor_aquisicao − valoriza_nbs)) − custo_forplan` |
| Mínimo, Compre já, Webmotors, Observação | `patio_valor` |

Escolha da avaliação AA quando a placa tem mais de uma: a de `data_avaliacao` mais recente entre as de status válido (empate: maior `aa_id`). Avaliação anterior a `data_entrada − 60 dias` vira aviso "avaliação antiga" e **não** é usada (placa de carro que já passou pela casa antes). Ver Q2.

A tela mostra a fonte (selo AA/NBS) por linha. Sem `valor_aquisicao` e sem AA → custo vazio, nunca negativo.

**Teste de ouro:** a Dex pega o último XLSX manual do Marcos, fixa os dados de entrada do mesmo dia em fixture e exige igualdade ao centavo nas 273 linhas (`tests/patio-linha.test.ts`).

## 4. Reuso da Mesa: o que reusar e o que não

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | **Rodada diária** em `mesa_rodada` + `mesa_decisao` (+ coluna Webmotors) | Zero tabela nova de valor; publicação/conferência de graça | Uma rodada por dia com 273 itens copiados (~100 mil itens/ano); carro novo no meio do dia não entra (gatilho da 057); decisão é por item da rodada, então "o valor do carro" fica espalhado em N rodadas; o fluxo da Mesa é Excel→upload, não edição simultânea na tela |
| 2 | **Tabelas `patio_*` próprias, reuso de código e ponte para a Mesa** (recomendado) | Modelo certo para planilha viva; histórico por célula; não mexe na 057 (já em produção) | Mínimo/Compre por existem em dois lugares (controle × rodada). Resolvido pela ponte: o controle é o rascunho vivo, a rodada é o lote publicado |
| 3 | Estender `mesa_decisao` para aceitar item sem rodada | Uma tabela só de decisão | Quebra os gatilhos e a view de status da 057; risco alto numa feature que acabou de entrar |

**Recomendação: 2.** Reusa:
- **Menu e rota:** `/mesa/patio` dentro de "Mesa" (aba "Controle do pátio" ao lado de "Rodadas"). Não toca `/veiculos`.
- **`src/lib/mesa/limites.ts` e `validar.ts`:** os mesmos avisos (`PARECE_MILHAR`, `ABAIXO_CUSTO`, `COMPRE_MENOR_MINIMO`…) por célula, contra o custo real da linha.
- **Parse BR de valor** do `parser-upload.ts` (extrair para função pública se ainda não for).
- **Motor de relatório** (`montarRelatorio` + `montarWorkbookRelatorio`) com um `CATALOGO_PATIO` sobre `LinhaPatio`.
- **Ponte (Fatia 3):** botão "Mandar para publicação": cria rodada com os carros que têm Mínimo e Compre já preenchidos (`mesa_criar_rodada`), aplica os valores (`mesa_aplicar_decisoes`, `origem='manual'`) e cai em `/mesa/[rodada]/publicar` e na conferência existentes. A Mesa continua sendo o único lugar de "Já subi" e conferência.

## 5. Concorrência (dois editando a mesma célula)

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | Último a salvar vence | Trivial | Perde valor em silêncio (o log mostra, mas ninguém vê na hora) |
| 2 | **Trava otimista por célula** (recomendado) | Nunca sobrescreve sem saber; barato | Conflito pede uma decisão da pessoa |
| 3 | Lock pessimista ("Fulano está editando") | Evita o conflito | Lock órfão quando a aba fecha; precisa de presença |

Fluxo (opção 2): a tela guarda `versao` de cada célula. Ao sair da célula (blur/Enter), chama `patio_salvar_celula(chassi, campo, valor, versao_esperada)`:
- `versao` igual → grava, `versao+1`, devolve a linha nova.
- diferente → **não grava**; devolve o valor atual, quem e quando. A célula fica laranja: "Ana mudou para R$ 52.000 às 14:02 · [Manter o meu] [Usar o dela]". "Manter o meu" reenvia com a versão nova.
- Valor igual ao atual → no-op (sem evento).

Atualização da tela dos dois: Fatia 1 recarrega `patio_valor` (só ~1.100 linhas pequenas) ao focar a aba e a cada 30 s. Fatia 2 troca por **Supabase Realtime** (`postgres_changes` em `patio_valor`, respeita RLS), com destaque de 2 s na célula que o outro mudou.

## 6. Validação na tela

Por célula, com `validar.ts`: bloqueio (`VALOR_ILEGIVEL`, `NEGATIVO`, `PARECE_MILHAR` < R$ 1.000) não salva; aviso salva e pinta a célula (`ABAIXO_CUSTO`, `ACIMA_FIPE`, `COMPRE_MENOR_MINIMO` entre as duas células). Webmotors sem regra de custo (é referência de mercado), só bloqueios de formato. Valores ao centavo, sem autocorreção.

## 7. Histórico ("como estava ontem" e "o que mudou")

- **Por célula:** clique no ícone de relógio → lista de eventos (antes → depois, quem, quando, custo do momento).
- **Visão "Em DD/MM às HH:MM"** (Fatia 3): para cada (chassi, campo), o último evento com `criado_em <= corte` (`DISTINCT ON`, coberto pelo índice), tanto em `patio_valor_evento` (manuais) quanto em `patio_sync_evento` (brutos do NBS/FIPE/AA, a partir da data em que a 060 entrou). O XLSX "como estava em DD/MM" sai da mesma reconstrução.
- **"O que mudou desde…"** e entradas/saídas: seção 7A.

## 7A. Mudanças vindas do sync (gastos, entrada/saída, custo, FIPE)

### Opções

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | Diff entre o snapshot atual e o anterior de `veiculos` | Sem tabela de estado | A 055 poda snapshots; snapshot vazio/parcial (R2 da 052) gera "saiu tudo"; não cobre FIPE nem AA (outras tabelas) |
| 2 | **Tabela de último estado visto + função de diff idempotente** (recomendado) | Independe de snapshot e retenção; cobre NBS, FIPE e AA na mesma passada; rodar 2× = 0 eventos novos | Uma tabela pequena a mais |
| 3 | Snapshot diário das 14 colunas | Consulta trivial | 273 × 14 por dia, maior parte repetida; não dá o "quem/quando" intradiário |
| 4 | Trigger em `veiculos` | Imediato | `veiculos` recebe ~273+ INSERT por sync de todas as lojas (774 mil linhas): trigger por linha no caminho quente do sync |

### Forma (Dara, na mesma 060)

- **`patio_estado`** (PK `chassi`): último valor **bruto** visto de cada campo vigiado: `no_patio` bool, `placa`, `cod_empresa`, `valor_aquisicao`, `valoriza`, `custo_total`, as 8 categorias da 040 (`custo_revisoes`, `custo_forplan`, `custo_holdback`, `custo_acessorios`, `custo_adm`, `custo_impostos`, `custo_comissoes`, `custo_despesas_gerais`), `preco_venda`, `fipe_confirmada` (numeric, só quando confirmada), `aa_id`/`aa_valor_avaliado`/`aa_valor_top_dealer`, `visto_em`. ~273–400 linhas.
- **`patio_sync_evento`** (append-only): `id`, `chassi`, `placa`, `tipo` CHECK in (`entrou`, `saiu`, `campo`), `campo` NULL, `antes`, `depois` numeric(12,2), `origem` (`nbs`, `fipe`, `aa`), `execucao_id`, `criado_em`. Índices (`criado_em`), (`chassi`, `id desc`).
- **`patio_sync_execucao`**: `id`, `iniciado_em`, `snapshot_id` (sem FK), `eventos`, `origem`. Serve para o selo "dados do NBS de HH:MM".
- **`patio_registrar_diff(p_origem text)`**: `SECURITY DEFINER`, `search_path=''`, EXECUTE só para `service_role` e admin. Set-based (um `INSERT … SELECT` por tipo de mudança, sem loop): compara `veiculos_atual where patio='AEROPORTO'` + `fipe_batch` + `aa_avaliacao` com `patio_estado`, grava eventos e atualiza o estado. Comparação com `IS DISTINCT FROM` em `numeric` (exato ao centavo; dias_patio e km **não** são vigiados, mudariam todo dia sem informação).
- Primeira execução: só preenche `patio_estado`, sem eventos (evita 273 "entrou" falsos).
- **Guarda contra sync ruim:** se o estoque atual do pátio vier com < 50% das linhas do estado, a função **não grava saídas** e registra `execucao` com alerta (snapshot parcial não pode gerar "saiu 200 carros").

**Quem chama:** o sync NBS (`scripts/sync-nbs/index.ts`, `service_role`) uma vez ao final de `main()`, depois de veículos e FIPE; a RPC de import do AA ao final do import (`origem='aa'`). Opcional: `pg_cron` a cada 2 h como rede de segurança (idempotente, então não duplica).

**FIPE confirmada no SQL:** a regra de `isFipeConfirmado` vira uma expressão SQL nesta função. Duplicação consciente: `tests/patio-fipe-paridade.test.ts` fixa `FIPE_SCORE_MIN = 0.6` dos dois lados.

**Volume:** gastos e custo mudam poucas vezes por carro por semana; entradas/saídas, alguns por dia. Estimativa: < 100 eventos/dia ≈ < 5 MB/ano. Estado: < 100 KB.

### Feed "o que mudou hoje" e destaque na tabela

- View `patio_feed` (`security_invoker = on`): `UNION ALL` de `patio_sync_evento` e `patio_valor_evento` com colunas comuns (`quando`, `chassi`, `placa`, `tipo`, `campo`, `antes`, `depois`, `quem` — NULL = sistema/NBS).
- **Painel** no topo de `/mesa/patio`, recolhível, com período (hoje · desde ontem · 7 dias): contadores "Entraram 3 · Saíram 2 · Custos subiram 5 (+R$ 4.320) · Valores alterados 12" e a lista agrupada por carro ("ABC1D23 · custo total 48.200 → 49.050 (revisões +850) · NBS 14:00"; "Mínimo 52.000 → 51.000 · Ana 15:12"). Clique leva à linha.
- **Destaque na tabela:** célula com evento desde o corte (padrão: 00:00 de ontem) ganha fundo suave e tooltip "era X · por Y · HH:MM". Carro que entrou: selo "novo"; carros que saíram no período: seção "saíram do pátio" no fim da grade (vêm do estado/eventos, já não estão em `veiculos_atual`).
- O destaque é calculado no client a partir dos eventos do período (algumas centenas de linhas), sem coluna nova.

### Latência real ("tempo real")

| Fonte | Latência | Como chega na tela |
|---|---|---|
| Edição manual do outro usuário | ~1 s | Realtime `postgres_changes` em `patio_valor` (respeita RLS) |
| Gastos, custo, entrada/saída (NBS) | **até 2 h** (intervalo do sync) + duração do sync | Realtime em `patio_sync_execucao` (INSERT) dispara recarga da grade; selo "NBS de HH:MM" |
| FIPE | quando o batch FIPE do sync roda (cota da API, nem todo carro por ciclo) | Igual ao NBS |
| AA | quando alguém importa o XLS | Igual, no fim do import |

Não dá para ser mais rápido que o sync sem mexer no sync (rodar a cada 15–30 min aumentaria carga no Oracle do NBS e na cota FIPE). Fica como decisão Q7. Realtime no plano free: 200 conexões e 2 milhões de mensagens/mês, muito acima de 2 usuários.

## 8. Import AA e export XLSX

**Import AA** (Fatia 1b): botão "Importar avaliações do AA" na própria tela. Parser puro `src/lib/patio/parser-aa-avaliacoes.ts`: o XLS do AA é **HTML disfarçado** (como o `VeiculosEmOferta`, ver `src/lib/parsers/auto-avaliar-ofertas-xls.ts`); reusar a mesma leitura. Localiza colunas **pelo cabeçalho**, com os índices 0/3/13/16/20/36 só como conferência (se o AA mudar o layout, erro claro em vez de número errado). Resumo antes de gravar: lidas, novas, atualizadas, placas do pátio afetadas, "custo mudou de NBS para AA em N carros". Mesmo arquivo (sha256) = no-op. Selo na tela: "Avaliações do AA: importadas em DD/MM HH:MM" (amarelo se > 1 dia).

**Export XLSX** (Fatia 1a): botão "Baixar Excel" gera o mesmo layout de hoje ("Relatório Pátio AEROPORTO", 14 colunas na ordem do pedido, título/meta igual ao renderer atual), com as 4 colunas manuais **preenchidas** com o valor atual. Opcional: exportar "como estava em DD/MM" (Fatia 2). Excel de volta (upload) **fica fora**: a tela é a entrada; se o Marcos quiser, reusa o casamento por chassi/placa do `parser-upload.ts` com `origem='xlsx'`.

## 9. Impacto em acesso por perfil (branch `feat/acesso-por-perfil`, 058/059 não aplicadas)

- **D11 muda** para "dois admins". O guarda "não rebaixar o último admin ativo" continua certo. Atualizar a tabela §11 do doc de acesso.
- **Ordem obrigatória para o 2º admin:**
  1. Aplicar a **058** com `auth.users` = 1 (o seed escolhe o único usuário; com 2 usuários e nenhum admin ele **aborta**).
  2. Criar a conta da pessoa no Dashboard (Authentication → Users, signup público desligado).
  3. SQL Editor: `select public.admin_salvar_perfil('<e-mail>', 'admin', '<Nome>');` (passa no `auth_exigir_admin` como `postgres`).
  4. Ensaio da 059 (acrescentar T: "2º admin vê `patio_valor` e escreve; vendedor de teste vê 0") → aplicar **059**.
  5. A 060 pode ir antes ou depois (seção 2.5).
- Se a pessoa precisar entrar **antes** da 058: trocar o seed da 058 por `admin_salvar_perfil` por e-mail para os dois (a Dara ajusta; o arquivo não guarda e-mail, então o e-mail vai no SQL Editor).
- **Atenção:** admin vê tudo (vendas, leads, chat do cérebro, configurações). Se a intenção é só o pátio, o certo é um papel `mesa` (check em `perfis.papel` já prevê isso). Ver Q1.
- `criado_por`/`atualizado_por` mostram o nome via `perfis.nome` (admin lê todas as linhas de `perfis`). Antes da 058, mostrar o e-mail não dá (sem acesso a `auth.users` pelo browser): mostrar "você" / "outro usuário" até a 058.

## 10. Decisões abertas para o Marcos

| # | Pergunta | Proposta |
|---|---|---|
| Q1 | A 2ª pessoa precisa ver **tudo** (vendas, leads, cérebro) ou só a Mesa/pátio? | Se só a Mesa: papel novo `mesa` (as policies `patio_*`/`mesa_*` aceitam `admin` ou `mesa`). Se tudo: admin, como decidido |
| Q2 | AA: qual avaliação vale quando a placa tem várias? | A mais recente com status válido, descartando a de antes de `data_entrada − 60 dias` |
| Q3 | Carro que sai e volta ao pátio: mantém os valores antigos? | Mantém, com selo "voltou · valores de DD/MM" |
| Q4 | "Valoriza" do AA é o próprio "Valor Top Dealer" ou a diferença Top Dealer − Avaliado? | Conferir com 1 carro do XLSX manual antes do Dex começar (o teste de ouro trava isso) |
| Q5 | O feed deve vigiar `preco_venda` e as 8 categorias de custo separadas, ou só `custo_total`? | Categorias separadas (o feed diz "revisões +850", não só "custo +850"); o custo do armazenamento é o mesmo |
| Q6 | Observação: uma por carro (sobrescreve) ou comentários datados? | Uma por carro, com histórico pelo log |
| Q7 | 2 h de atraso do NBS é aceitável, ou vale encurtar o sync só para o pátio? | Manter 2 h no início; se incomodar, um sync leve só de `patio='AEROPORTO'` a cada 30 min, sem FIPE (decisão com o Gage, roda no servidor) |
| Q8 | Destaque "mudou" padrão desde quando? | Desde 00:00 de ontem (cobre o "o que mudou desde a última vez que olhei" do dia a dia) |

## 11. Fatias

| Fatia | Entrega | Pronto quando |
|---|---|---|
| **1a (MVP)** | Migration 060 (`patio_valor`, `patio_valor_evento`, trigger, `patio_salvar_celula`, RLS dupla); `/mesa/patio` com a grade dos 273 carros (só NBS como fonte de custo, selo "NBS"), edição das 4 colunas com trava otimista, histórico por célula, export XLSX no modelo atual | Teste de ouro bate ao centavo nos carros com fonte NBS; dois navegadores editando a mesma célula mostram o conflito |
| **1b** | `aa_avaliacao` + import do XLS do AA na tela; fonte AA/NBS por linha | Teste de ouro bate nas 273 linhas. **Go-live = 1a + 1b** (sem o AA os custos divergem do relatório de hoje) |
| **2 (tempo real)** | `patio_estado` + `patio_sync_evento` + `patio_registrar_diff` chamada no fim do sync e do import AA; feed "o que mudou hoje"; destaque na grade; seção "saíram do pátio"; Realtime em `patio_valor` e `patio_sync_execucao` | Dois syncs seguidos sem mudança = 0 eventos; sync com snapshot parcial não gera saídas; edição de um usuário aparece no outro em ~1 s |
| 3 | "Como estava em DD/MM" (tela e XLSX); ponte para a Mesa (publicação/conferência) | |

Recomendo subir a 060 já com as tabelas da Fatia 2 (`patio_estado`, `patio_sync_evento`, `patio_sync_execucao`) e ligar o diff no sync **no mesmo dia** da 1a: o histórico do NBS só existe a partir da primeira execução; quanto antes, mais "ontem" haverá para comparar.

## 12. Arquivos afetados

| Caminho | Mudança | Dono |
|---|---|---|
| `supabase/migrations/060_controle_patio.sql` (novo) | Seção 2 | Dara |
| `supabase/migrations/059_rls_por_perfil.sql` (branch acesso) | + 4 tabelas na lista admin-only; teste no ensaio | Dara |
| `docs/arquitetura/acesso-por-perfil.md` (branch acesso) | D11 → dois admins; ordem do §9 | Aria/Dara |
| `src/lib/patio/` (novo): `tipos.ts`, `linha.ts` (puro), `aa.ts` (escolha da avaliação), `parser-aa-avaliacoes.ts` (puro), `xlsx-patio.ts`, `historico.ts` (reconstrução por corte), `queries.ts` (I/O, paginado como `mesa/paginar.ts`) | | Dex |
| `src/app/mesa/patio/page.tsx` (novo) e componentes em `src/components/mesa/patio/` | Tela | Uma → Dex |
| `src/app/mesa/page.tsx` | Aba/link "Controle do pátio" | Dex |
| `src/lib/mesa/validar.ts`, `parser-upload.ts` | Só exportar as funções reusadas (sem mudar comportamento) | Dex |
| `scripts/sync-nbs/index.ts` | Uma chamada `rpc('patio_registrar_diff', {p_origem:'nbs'})` ao final de `main()` (falha não derruba o sync; grava em `sync_log` com fonte nova `patio_diff`) | Dex; deploy no servidor via Gage |
| `src/lib/patio/feed.ts` (puro) | Agrupa eventos por carro e calcula o destaque por célula | Dex |
| `src/lib/export/relatorio/*` | Nenhuma mudança (usa `montarWorkbookRelatorio` já extraído) | — |
| `tests/patio-*.test.ts` | Ouro (centavo), escolha AA, parser AA, trava otimista, reconstrução de histórico | Dex/Quinn |

## 13. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R1 | Tabelas novas aplicadas antes da 059 e esquecidas na lista dela → vendedor lê custo do pátio | §2.5: entrar na lista da 059 **e** 060 condicional; T no ensaio da 059 |
| R2 | AA muda o layout do XLS e o custo vira outro número sem erro | Colunas pelo cabeçalho, índices só como conferência; resumo antes de gravar |
| R3 | AA desatualizado (import esquecido) → custo NBS/AA velho | Selo de data do último import, amarelo > 1 dia |
| R4 | Placa reaproveitada liga o carro à avaliação errada | Corte de 60 dias (Q2) + selo AA mostra a data da avaliação |
| R5 | Float em JS desvia centavo | `linha.ts` em centavos inteiros; teste de ouro |
| R6 | Seed da 058 aborta se a conta do 2º admin for criada antes | Ordem do §9 |
| R7 | Mínimo/Compre por em dois lugares (controle × rodada) divergem | A rodada é sempre criada **a partir** do controle (Fatia 3); a conferência compara com a rodada |
| R9 | Sync parcial (Oracle cai no meio) gera "saíram 200 carros" no feed | Guarda de 50% na `patio_registrar_diff` (seção 7A) |
| R10 | Expectativa de "tempo real" para gastos | Selo "NBS de HH:MM" sempre visível; texto honesto na tela (Q7) |
| R11 | `patio_registrar_diff` é DEFINER e escreve | Sem parâmetros de dado, `search_path=''`, EXECUTE só `service_role`/admin (guarda `auth_exigir_admin()` quando houver JWT) |
| R8 | `veiculos_atual` sem a correção R2 da 059 pode cair num snapshot antigo | Não afeta admin; depois da 059 usa `estoque_snapshot_atual_id()` |

## 14. Handoff

- **@dara-data-engineer:** seção 2 (060), §2.5 e a edição da 059; ensaio com o 2º admin.
- **@uma-ux:** grade do pátio (14 colunas, 4 editáveis, selo AA/NBS, conflito, histórico da célula), import AA. Mockup aprovado antes do Dex (regra do PR #70).
- **@dex-dev:** seções 3, 5, 6, 8; teste de ouro primeiro.
- **@quinn-qa:** ouro ao centavo, conflito em 2 navegadores, RLS nas duas ordens de migration.
