# Arquitetura — Mesa de Precificação Digital, Fatia 1

> Aria (Architect) · 09/12/2026 · Base: `docs/prd/mesa-precificacao-digital.md` (v3)
> Escopo: **Fatia 1**: relatório da mesa em XLSX, upload de volta, entrada manual, lista de publicação e conferência com o `VeiculosEmOferta`.
> Próximos: **Dara** (seção 1 → migration `057_mesa_precificacao.sql`), **Uma** (nomes de tela da seção 5), **Dex**.

## 0. Decisões de base

| # | Decisão | Alternativa descartada | Por quê |
|---|---|---|---|
| D1 | **Tabelas próprias `mesa_*`, sem FK para `repasses`.** O vínculo com repasse é resolvido em tempo de leitura, por chassi. | FK `ON DELETE SET NULL` (padrão da 035) | Carro da mesa é **qualquer carro do estoque**, não só repasse. Sem FK, a frente dos "sumidos" (DELETE físico em `repasses`) não alcança nada da mesa. |
| D2 | **Identidade do carro = chassi** (placa só para exibição e fallback). | `veiculos.id` | `veiculos.id` muda a cada snapshot, e a retenção da 055 poda snapshots. |
| D3 | **Snapshot completo na geração** (custo, valoriza, FIPE, dados exibidos). | Recalcular do estoque atual | O custo muda com o sync do NBS. Sem o snapshot, ninguém sabe depois contra o que a decisão foi tomada. É a mesma lição da ADR-003 §2.3. |
| D4 | **Decisão append-only**, com uma linha `vigente` por carro. | Colunas de valor no item + tabela de log | Upload novo, digitação e correção viram todos o mesmo INSERT. O histórico sai de graça e não precisa de UPDATE em valor. |
| D5 | **Padrão de escrita do projeto:** parse e validação puros no client e uma RPC `SECURITY INVOKER` transacional, com payload JSONB. | Server Actions / route handlers | O repo não tem nenhum `"use server"`; os importadores do AA (025, 029, 036) seguem esse molde. Um padrão só, no repo de um dev só. |
| D6 | **Não reusar `repasse_precificacao_sugerida` nem `repasses.valor_subir`.** | Gravar decisão em `valor_subir` ou `valor_minimo`/`valor_compre_por` | `valor_subir` e a sugerida dependem de `repasse_id`, e a sugerida ainda tem CASCADE na 030 (corrigido para SET NULL na 035). `valor_minimo`/`valor_compre_por` de `repasses` são **o fato do portal**, escrito pelo import (ADR-002 §4.1); gravar intenção ali apagaria o que a conferência compara. A sugerida volta na Fatia 2, como coluna do item. |
| D7 | **Status da rodada derivado** (view), só `cancelada_em` gravado. | Coluna `status` mantida por RPC | Status gravado diverge das linhas; status derivado não. |

## 1. Modelo de dados (para a Dara)

Convenções: dinheiro em `numeric(12,2)` com `CHECK >= 0`; instantes em `timestamptz default now()` (sem `date`, conforme a 028); `criado_por uuid default auth.uid()`; placa normalizada com a mesma expressão dos índices da 025: `regexp_replace(upper(placa),'[^A-Z0-9]','','g')`. Migration idempotente.

### 1.1 `mesa_rodada`: uma por clique em "Relatório da mesa"

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | uuid PK default `gen_random_uuid()` | Vai no arquivo e é inadivinhável |
| `numero` | bigint `generated always as identity`, UNIQUE | "Rodada 12": rótulo humano e segmento da URL |
| `criado_em`, `criado_por` | | |
| `chave_idempotencia` | uuid NOT NULL UNIQUE | Gerada no client ao abrir o modal; um duplo clique não cria duas rodadas |
| `filtros` | jsonb NOT NULL | `{versao:1, loja, patio, extras:[{rotulo,valor}], tela:{…estado bruto dos filtros do Estoque}}` |
| `relatorio_def` | jsonb NOT NULL | `RelatorioDef` usado (colunas e ordem), para baixar de novo idêntico |
| `estoque_snapshot_id` | bigint NULL, **sem FK** | Snapshot de estoque usado; a 055 poda snapshots |
| `formato_arquivo` | smallint NOT NULL default 1 | Versão do layout do XLSX, lida pelo parser |
| `total_itens` | int NOT NULL CHECK > 0 | |
| `cancelada_em`, `cancelada_motivo` | timestamptz / text NULL | Rodada nunca é apagada |

### 1.2 `mesa_rodada_item`: o carro como estava na geração

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | bigint identity PK | **ID de linha** que vai para o XLSX |
| `rodada_id` | uuid NOT NULL FK → `mesa_rodada` **ON DELETE RESTRICT** | |
| `ordem` | int NOT NULL | Ordem da linha no relatório; UNIQUE (`rodada_id`, `ordem`) |
| `chassi` | text NOT NULL | UNIQUE (`rodada_id`, `chassi`) |
| `placa` | text NOT NULL | |
| `placa_norm` | text `generated always as (…) stored` | Índice (`rodada_id`, `placa_norm`) |
| `cod_empresa`, `loja_nome`, `patio` | int / text | |
| `marca`, `modelo`, `ano_fabricacao`, `ano_modelo`, `km`, `cor`, `dias_patio` | | Exatamente o que saiu no arquivo |
| `custo_entrada` | numeric(12,2) NULL | `valor_aquisicao` |
| `valoriza` | numeric(12,2) NULL | |
| `custo_real` | numeric(12,2) NULL | `calcularCustoReal()`, a **mesma função** do XLSX (precisão no centavo) |
| `fipe` | numeric(12,2) NULL | Ausência é dado; a Fatia 1 não depende de FIPE |
| `preco_venda` | numeric(12,2) NULL | |
| `veiculo_id_origem` | bigint NULL, sem FK | Só para auditoria |

Fatia 2 acrescenta `minimo_sugerido` e `compre_por_sugerido` aqui (a sugestão do momento da geração).

### 1.3 `mesa_upload`: cada aplicação confirmada (Excel ou digitação)

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | bigint identity PK | |
| `rodada_id` | uuid FK RESTRICT | |
| `chave_idempotencia` | uuid NOT NULL UNIQUE | Gerada no client ao abrir o resumo; protege do duplo clique e do retry de rede |
| `origem` | text CHECK in (`xlsx`, `manual`) | |
| `arquivo_nome`, `arquivo_sha256`, `arquivo_bytes` | text / text / int NULL | NULL quando `manual` |
| `rodada_no_arquivo` | uuid NULL | O que o arquivo dizia; NULL se a marca se perdeu |
| `casamento` | jsonb | `{por_id: n, por_placa: n, por_chassi: n}` |
| `limites` | jsonb NOT NULL | Os limites vigentes no momento (seção 3.4); números, não só o nome |
| `resumo` | jsonb NOT NULL | Contagens: ok, avisos, bloqueados, sem decisão, inalterados |
| `criado_em`, `criado_por` | | |

### 1.4 `mesa_decisao`: append-only, uma linha por versão da decisão

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | bigint identity PK | |
| `item_id` | bigint NOT NULL FK → `mesa_rodada_item` RESTRICT | |
| `rodada_id` | uuid NOT NULL | Denormalizado para filtrar e listar |
| `upload_id` | bigint NOT NULL FK → `mesa_upload` RESTRICT | Toda versão nasce de um upload ou de uma digitação |
| `origem` | text CHECK in (`xlsx`, `manual`) | Por linha: no resumo, uma linha corrigida à mão vira `manual` |
| `valor_minimo` | numeric(12,2) NULL CHECK >= 0 | |
| `valor_compre_por` | numeric(12,2) NULL CHECK >= 0 | |
| | CHECK (`valor_compre_por >= valor_minimo` quando ambos não nulos) | Guarda final do bloqueio da seção 3.3 |
| `observacao` | text NULL CHECK length <= 500 | |
| `custo_real_no_upload` | numeric(12,2) NULL | Custo **atual** quando gravou; comparado com o do item |
| `avisos` | jsonb NOT NULL default `'[]'` | Códigos dos avisos aceitos na confirmação |
| `vigente` | boolean NOT NULL default true | **UNIQUE parcial** (`item_id`) WHERE `vigente` |
| `publicado_em`, `publicado_por` | timestamptz / uuid NULL | "Já subi". Fica na **versão**: decisão nova volta para a lista como "valor mudou, subir de novo" |
| `criado_em`, `criado_por` | | |

As duas colunas de valor NULL significam "sem decisão" ou "decisão removida", e a linha é gravada. Uma só preenchida significa "incompleta": é gravada, mas não entra na lista de publicação.

**Guardas (trigger):** UPDATE só pode mexer em `vigente`, `publicado_em` e `publicado_por`. DELETE é proibido em `mesa_decisao`, `mesa_rodada_item` e `mesa_upload`. Valor nunca é reescrito: corrigir é inserir.

### 1.5 `mesa_conferencia` + `mesa_conferencia_item`: o vínculo com o import do AA

`mesa_conferencia`: `id` bigint PK, `rodada_id` FK RESTRICT, `arquivo_nome`, `arquivo_sha256`, `linhas_arquivo` int, `resumo` jsonb, `criado_em`, `criado_por`.

`mesa_conferencia_item`:

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | bigint PK | |
| `conferencia_id` | FK → `mesa_conferencia` RESTRICT | |
| `item_id` | FK → `mesa_rodada_item` RESTRICT | |
| `decisao_id` | bigint NULL FK → `mesa_decisao` | A versão comparada |
| `aa_valor_minimo`, `aa_valor_compre_por` | numeric(12,2) NULL | Como vieram do `VeiculosEmOferta` |
| `status` | text CHECK in (`ok`, `divergente`, `nao_esta_no_aa`, `no_aa_sem_ja_subi`, `sem_decisao`) | |
| `explicacao`, `explicado_em` | text / timestamptz NULL | Fecha a meta "0 divergências **não explicadas**" |

UNIQUE (`conferencia_id`, `item_id`).

### 1.6 Views e RLS

- `mesa_decisao_vigente`: `mesa_decisao WHERE vigente`.
- `mesa_rodada_resumo` (`security_invoker = on`, conforme a 012): por rodada, `total_itens`, `decididos` (os dois valores preenchidos), `incompletos`, `publicados`, `pendentes_publicacao`, `ultima_conferencia_em`, `divergencias_abertas` e o **status derivado**:
  `cancelada` › `aguardando_planilha` (nenhum upload) › `conferida` (há conferência e 0 divergências não explicadas na última) › `publicada` (decididos > 0 e pendentes = 0) › `publicando` (algum publicado) › `decidida`. Os nomes seguem os estados do mockup da Uma (o antigo `gerada` virou `aguardando_planilha`). A view também expõe `divergencias_total` e `pode_excluir`.
- **RLS:** em todas as tabelas `mesa_*`, o padrão do projeto, policy `authenticated_all_access` com `(select auth.uid()) is not null` (forma da 054). O `cerebro_leitor` (051) recebe **SELECT** nas 6 tabelas e nas 2 views já na Fatia 1, com a policy `cerebro_leitor_select` (pedido do Marcos, para os agentes lerem as decisões). Escrita e EXECUTE nas RPCs, nunca.

### 1.7 RPCs (todas `SECURITY INVOKER`, JSONB in/out, uma transação)

| RPC | Faz | Idempotência |
|---|---|---|
| `mesa_criar_rodada(p jsonb)` | INSERT rodada + itens; devolve `{rodada_id, numero, itens:[{id, ordem, chassi}]}` | `mesa_rodada.chave_idempotencia` já existe → devolve a rodada existente |
| `mesa_aplicar_decisoes(p jsonb)` | `SELECT … FOR UPDATE` na rodada; recusa rodada cancelada; checa se cada `item_id` pertence à rodada; revalida CHECKs; para cada item, **compara com a vigente** e só insere quando muda (valores ou observação); vira `vigente`; grava o `mesa_upload`; devolve as contagens | `chave_idempotencia` já existe → devolve o resultado gravado. O mesmo conteúdo reenviado com chave nova dá **0 alterações** (nenhuma decisão nova; o upload fica registrado com `resumo.inalterados = n`) |
| `mesa_marcar_publicado(p_decisao_id, p_publicado bool)` | Grava ou limpa `publicado_em`/`publicado_por`; só aceita a decisão vigente e completa | Natural |
| `mesa_registrar_conferencia(p jsonb)` | INSERT conferência + itens | Pelo `arquivo_sha256` + `rodada_id`: o mesmo arquivo na mesma rodada devolve a conferência existente |
| `mesa_explicar_divergencia(p_conf_item_id, p_texto)` | Grava `explicacao` e `explicado_em` | Natural |
| `mesa_cancelar_rodada(p_rodada_id, p_motivo)` | Grava `cancelada_em` | Natural |
| `mesa_excluir_rodada(p_rodada_id)` | DELETE físico da rodada e dos itens, **só** enquanto `aguardando_planilha` (sem upload, sem conferência, não cancelada). Depois disso, só cancelar | Rodada inexistente devolve `excluida: false` |

## 2. Geração do XLSX

### 2.1 Fluxo

1. No Estoque, o Marcos clica em **Relatório gerencial → Relatório da mesa**. Abre um modal de confirmação: "N carros · filtros: …".
2. O client monta as linhas a partir da **mesma lista `filtered`** que está na tela, calcula `custo_real` com `calcularCustoReal` e chama `mesa_criar_rodada`.
3. Com os `item_id` devolvidos, renderiza e baixa `Mesa_Rodada-012_2026-12-09.xlsx`.
4. "Baixar de novo", em `/mesa/[rodada]`, re-renderiza **do snapshot no banco**, nunca do estoque atual. Assim o arquivo é determinístico, e se o download falhar a rodada não se perde.

### 2.2 Reaproveitamento do gerador (`src/lib/export/relatorio/`)

- `renderer-xlsx.ts`: extrair `montarWorkbookRelatorio(montado, meta): ExcelJS.Workbook` e manter `renderRelatorioXLSX` como wrapper (sem mudança de comportamento; os testes atuais seguem verdes).
- `colunas-estoque.ts`: criar `CATALOGO_MESA` = catálogo do estoque + `mesa_linha_id`. O motor já é genérico em `Row`.
- Novo `src/lib/mesa/xlsx-mesa.ts`: monta o `RelatorioDef` da mesa, com `incluirTotais`/`incluirMedia` **false** (linha TOTAIS seria lida como carro), e **decora** o workbook (2.3–2.5).
- Colunas, na ordem: `ID` (oculta) · `Chassi` (oculta) · Placa · Modelo · Ano/Modelo · KM · Dias parado · Custo real · Valoriza · **Mínimo** · **Compre por** · Observação. As três últimas são colunas `branco`, com fundo amarelo e borda forte.

### 2.3 Como o ID sobrevive: opções

| Mecanismo | Ordenar/filtrar | Copiar linhas para outra pasta | Excel Online | Custo | Uso |
|---|---|---|---|---|---|
| 1. Aba `veryHidden` `_mesa` (rodada_id, número, data, formato, tabela id→placa→chassi) | ✔ (não é afetada) | ✖ se perde | ✔ preserva (a confirmar no teste) | Baixo | **Sim: identidade da rodada** |
| 2. Coluna oculta `ID` na mesma linha | ✔ anda junto com a linha | ✔ vai junto ao copiar linhas inteiras | ✔ | Baixo | **Sim: identidade da linha** |
| 3. Nomes definidos | ✔ | ✖ | Parcial | Médio (ExcelJS fraco) | Não: não acrescenta nada a 1+2 |
| 4. Planilha protegida, só Mínimo/Compre por desbloqueados | **✖ o Excel recusa ordenar** intervalo com célula bloqueada em planilha protegida | ✖ | ✔ | Baixo | Não nessa forma (viola o critério de ordenação do PRD) |

**Escolha: 1 + 2, com proteção leve.**
- **Proteção leve** (sem senha forte): planilha protegida com `autoFilter`, `sort`, `selectLockedCells` e `selectUnlockedCells` permitidos, e `formatColumns` **proibido** (impede reexibir as colunas ocultas). Ficam **bloqueados só o cabeçalho e o título** (linhas 1–3). As células de dados ficam desbloqueadas, senão a ordenação morre. Efeito: dá para ordenar e filtrar, não dá para apagar ou renomear cabeçalho nem reexibir o ID. Editar Placa ou Custo por engano não estraga nada: o parser usa o snapshot do banco e cruza placa × ID (seção 3.2).
- **Redundância barata:** o número da rodada também vai visível na linha de meta ("Rodada 12 · gerada 09/12/2026 14:30 · não altere as colunas ocultas") e em `workbook.keywords = "mesa:<uuid>"`.
- **A rodada também vem do contexto:** o upload acontece dentro de `/mesa/[rodada]`, então a marca do arquivo é **conferida**, não é a única fonte.
- Antes de qualquer UI, um **spike** do Dex confirma em arquivo real: (a) a ordenação com essa proteção no Excel desktop e no Online; (b) se o Online preserva o `veryHidden`. Se (a) falhar no Online, cair para "sem proteção" (o ID continua garantido pela opção 2).

### 2.4 Validação de dados no Excel

- Mínimo e Compre por: `dataValidation` tipo `decimal`, operador `between 0 e 5.000.000`, `allowBlank: true`, `showErrorMessage` com "Digite o valor em reais, só números (ex.: 45000)". Formato `"R$ "#,##0`.
- Observação: `textLength <= 500`.
- A validação do Excel **não pega colagem**. Por isso o parser revalida tudo, e ela vale só como ajuda.

### 2.5 Aceitar e recusar

Só `.xlsx`, até 5 MB e 2.000 linhas. `.xls`, `.csv`, `.ods` e foto recebem a mensagem "Salve como Pasta de Trabalho do Excel (.xlsx) ou digite os valores na tela".

## 3. Parser do upload (`src/lib/mesa/parser-upload.ts`, puro)

### 3.1 Leitura

1. Abre com ExcelJS. Acha a aba de dados **pelo cabeçalho**, não pelo nome nem pela posição: a primeira aba visível, nas 10 primeiras linhas, com os rótulos `Placa`, `Mínimo` e `Compre por`, sem acento e sem caixa. As colunas também são localizadas pelo rótulo, então mover coluna não quebra a leitura.
2. Lê a marca da rodada: a aba `_mesa`; se não houver, `workbook.keywords`; se não houver, a linha de meta "Rodada N".
3. Valor de célula: `number` → usa direto; `{formula, result}` → usa `result`; texto → parse BR (`45.000`, `45.000,00`, `R$ 45000`); qualquer outra coisa → bloqueio da linha "valor ilegível". Arredonda para centavo. Linha sem ID, sem placa e sem valores é ignorada em silêncio (linha em branco).

### 3.2 Casamento

Ordem por linha: **ID** (coluna oculta) → **placa_norm** na rodada → **chassi** (coluna oculta). Quando o ID existe, a placa da linha tem que bater com a do item. Se não bater, é bloqueio "ID e placa não conferem (linha colada por cima?)". O resumo mostra quantas linhas casaram por cada caminho.

### 3.3 Validações

| Código | Nível | Regra | Mensagem/ação |
|---|---|---|---|
| `ARQUIVO_OUTRA_RODADA` | **Bloqueio do arquivo** | Marca ≠ rodada da página | "Este arquivo é da Rodada 11 (02/12)." Link para a rodada 11 |
| `RODADA_CANCELADA` | Bloqueio do arquivo | | |
| `SEM_CABECALHO` | Bloqueio do arquivo | Não achou Placa/Mínimo/Compre por | Diz qual rótulo faltou |
| `SEM_MARCA_RODADA` | Aviso | Marca perdida (cópia para pasta nova) | "Casado por placa dentro da Rodada 12": exige marcar ciente |
| `DUPLICADO` | Aviso se os valores são iguais (colapsa); **bloqueio da linha** se são diferentes | Mesmo item em 2+ linhas | Mostra as duas linhas |
| `FORA_DA_RODADA` | Aviso; a linha é ignorada | Placa/ID que não existe na rodada | "Carro não estava na rodada; gere uma rodada nova para ele" |
| `VAZIO` | Informativo | Os dois vazios | "Sem decisão". Se havia vigente, vira "decisão removida" (aviso) |
| `INCOMPLETO` | Aviso | Só um dos dois preenchido | Gravado, mas fora da lista de publicação |
| `COMPRE_MENOR_MINIMO` | **Bloqueio da linha** | Compre por < Mínimo | |
| `VALOR_ILEGIVEL` / `NEGATIVO` | Bloqueio da linha | | |
| `PARECE_MILHAR` | Bloqueio da linha | Valor < R$ 1.000 | "45 é R$ 45.000?" Sem autocorreção |
| `ABAIXO_CUSTO` / `MUITO_ABAIXO_CUSTO` | Aviso / bloqueio | Ver 3.4 | |
| `ACIMA_CUSTO` / `MUITO_ACIMA_CUSTO` | Aviso / bloqueio | | |
| `ACIMA_FIPE` / `MUITO_ACIMA_FIPE` | Aviso / bloqueio | Só quando há FIPE | |
| `COMPRE_LONGE_MINIMO` | Aviso | Compre por / Mínimo acima do limite | |
| `CUSTO_MUDOU` | Aviso | \|custo atual − custo do snapshot\| ≥ R$ 1,00 | Mostra os dois custos. **A validação de faixa usa o custo atual** |
| `SAIU_DO_ESTOQUE` | Aviso | Chassi não está mais em `veiculos_atual` | Gravado, fora da lista de publicação |
| `EM_RODADA_MAIS_NOVA` | Aviso | O chassi está numa rodada não cancelada mais nova | |

Um bloqueio **de linha** não trava o arquivo. A linha fica vermelha no resumo, com campos para **corrigir ali mesmo** (a correção grava com `origem = 'manual'`) ou "não aplicar esta linha" (o carro mantém a decisão anterior). O botão Confirmar só habilita quando não há bloqueio de arquivo e cada linha bloqueada foi corrigida ou excluída.

### 3.4 Limites de "valor absurdo" (proposta; ponto em aberto 1 do PRD)

Em `src/lib/mesa/limites.ts` (constantes tipadas, versionadas e gravadas em `mesa_upload.limites`). São razões sobre o **custo real atual**:

| Limite | Aviso | Bloqueio | Racional |
|---|---|---|---|
| Mínimo / custo real | < 1,00 (prejuízo) ou > 1,40 | < 0,85 ou > 3,00 | Régua 106,6%. Abaixo de 85% ou acima de 3× é quase sempre dígito a mais ou a menos |
| Mínimo e Compre por / FIPE | > 1,00 | > 1,50 | Anúncio real fica em ~88% da FIPE |
| Compre por / Mínimo | > 1,20 | (sem bloqueio) | Régua real: mínimo ≈ 95–97% do compre por |
| Valor absoluto | | < R$ 1.000 | `PARECE_MILHAR` |

Sem custo real, as regras de custo viram o aviso `SEM_CUSTO_PARA_COMPARAR`. Na Fatia 1 os limites são editáveis no código; tela em `/configuracoes` só se o Marcos pedir.

### 3.5 Resumo, confirmação e gravação

- `/mesa/[rodada]/upload` mostra: arquivo, rodada do arquivo × rodada da página, data da geração, casamento (por ID/placa/chassi), contagens (OK · avisos · bloqueios · sem decisão · **inalterados** · **alterados vs vigente**, com "antes → depois") e a tabela por carro filtrável por nível.
- Na confirmação vai **um** `mesa_aplicar_decisoes` com a `chave_idempotencia` criada ao montar o resumo. Tudo ou nada.
- **Reenvio do mesmo arquivo:** o SHA-256 igual ao do último upload confirmado mostra o banner "Este arquivo já foi aplicado em 09/12 15:02 — nada mudou". Se o Marcos confirmar mesmo assim, a RPC grava 0 decisões. Quando o arquivo é **diferente** e há decisões vigentes, aparece o aviso "Substitui N decisões (histórico guardado)", que pede confirmação explícita (PRD, risco "versões").
- **Custo mudou:** só aviso, com os dois valores. A decisão grava `custo_real_no_upload`; o snapshot do item **não muda**.

### 3.6 Entrada manual (`/mesa/[rodada]/decidir`)

Grade com os carros da rodada (Placa, Modelo, Custo real, vigente atual), inputs de Mínimo, Compre por e Observação, e busca por placa. Usa **a mesma** `validarDecisoes()` do upload e grava pela mesma RPC com `origem = 'manual'` e sem arquivo. Uso típico: o gerente manda os valores pelo WhatsApp do celular e o Marcos digita. Também serve para corrigir um carro isolado depois do upload.

## 4. Lista de publicação e conferência

### 4.1 Lista (`/mesa/[rodada]/publicar`)

- **Entra:** decisão vigente completa, carro ainda em `veiculos_atual`. **Ordem:** `item.ordem` (a do relatório). **Filtros:** loja, pátio, "só pendentes".
- **Topo:** "Faltam 7 de 23", barra de progresso e retomada automática: abre rolado no primeiro pendente.
- **Card por carro**, na ordem do formulário do AA. Cada campo tem botão **Copiar** e mostra "copiado ✓".
  1. Placa
  2. Título `Modelo - AnoFab/AnoMod` (mesma regra do `formatAno`)
  3. Cor | KM
  4. **Mínimo** (só número, sem "R$", para colar no portal)
  5. **Compre por** (idem)
  6. **Texto do anúncio** completo (`gerarAnuncioRepasse`)
  7. Botão **Já subi** / "Desfazer"
  Carro com decisão nova depois de um "Já subi" aparece com o selo "valor mudou: subir de novo".
- **Anúncio para carro sem repasse:** `gerar-anuncio.ts` recebe um `Repasse`. Criar um adaptador `anuncioInputDeItemMesa(item, repasseAtivo | null)` em `src/lib/mesa/anuncio.ts`. Quando existe repasse ativo com o mesmo chassi, usa IPVA, documentação, cautelar e observações dele; quando não existe, passa esses campos como `null`, e o gerador já imprime "confirme com a mesa". Isso não muda o template aprovado. A observação da mesa **não** entra no anúncio (é nota interna).

### 4.2 Conferência (`/mesa/[rodada]/conferencia`)

- **Situação atual:** a `/conferencia-auto-avaliar` é 100% leitura e só cruza placa × vendas/estoque; `/repasses/importar` grava `repasses.valor_minimo/compre_por` só para repasses. Nenhuma das duas persiste o arquivo.
- **Proposta:** a tela da mesa recebe o **mesmo** `VeiculosEmOferta.xls` e reusa `parseAutoAvaliarOfertasXls` (que já entrega `valor_minimo` e `valor_compre_por` por linha da loja alvo). Uma função pura nova, `conferirMesa(linhasAA, itens, decisoesVigentes)` em `src/lib/mesa/conferir.ts`, casa por `placa_norm` e classifica:
  - `ok`: os dois valores iguais **ao centavo** (regra transversal 4, tolerância 0);
  - `divergente`: mostra decidido × publicado e a diferença;
  - `nao_esta_no_aa`: marcado "Já subi", mas ausente do arquivo;
  - `no_aa_sem_ja_subi`: está no AA, mas não foi marcado;
  - `sem_decisao`.
- Grava por `mesa_registrar_conferencia`. Cada divergência tem o campo "Explicar" (ex.: "baixei o mínimo por telefone"). A rodada só fica `conferida` quando não sobra divergência sem explicação.
- **Não** mexe na `/conferencia-auto-avaliar` nem na `/repasses/importar` na Fatia 1 (ponto em aberto 3).

## 5. Rotas, telas e arquivos

| Rota / peça | Tipo | Conteúdo |
|---|---|---|
| `VeiculosTable.tsx` → `MenuDropdown` "Relatório gerencial" | **Item novo**, 4º do menu: "Relatório da mesa · Excel com Mínimo e Compre por para preencher" | Único toque em `/veiculos`; **o layout não muda**. Depende do mockup da Uma aprovado (regra do PR #70) |
| `src/components/mesa/GerarRodadaModal.tsx` | Modal | Confirma N carros e filtros → `mesa_criar_rodada` → download → toast "Rodada 12 criada · abrir" |
| `menu.ts` (navegação lateral) | Link novo "Mesa" → `/mesa` | Não é a tela de Estoque |
| `/mesa` | page (client) | Lista de rodadas a partir de `mesa_rodada_resumo`: nº, data, filtros, carros, decididos, publicados, status, divergências |
| `/mesa/[rodada]` | page | Cabeçalho da rodada, carros (snapshot + vigente + publicado) e ações: Baixar de novo · Subir Excel · Digitar valores · Publicar · Conferir · Cancelar rodada |
| `/mesa/[rodada]/upload` | page | Seção 3.5 |
| `/mesa/[rodada]/decidir` | page | Seção 3.6 |
| `/mesa/[rodada]/publicar` | page | Seção 4.1 |
| `/mesa/[rodada]/conferencia` | page | Seção 4.2 |
| `[rodada]` | segmento | `mesa_rodada.numero`, por legibilidade. A URL não carrega segredo nenhum e o RLS protege |

Lib nova em `src/lib/mesa/`: `tipos.ts`, `xlsx-mesa.ts`, `parser-upload.ts`, `validar.ts`, `limites.ts`, `conferir.ts`, `anuncio.ts`, `queries.ts` (I/O, client Supabase). Puro e I/O ficam separados, como em `conferencia-auto-avaliar/`.

Arquivos que mudam: `src/lib/export/relatorio/renderer-xlsx.ts` (extração do workbook), `src/lib/export/colunas-estoque.ts` (`CATALOGO_MESA`), `src/components/VeiculosTable.tsx` (um item de menu), `src/lib/navigation/menu.ts` e `src/components/icones-menu.ts`, e mais `supabase/migrations/057_mesa_precificacao.sql` (Dara).

Next 16: todas as páginas client-side, como o resto do app. Ler `node_modules/next/dist/docs/` sobre `params` assíncrono em rotas dinâmicas antes de criar `[rodada]`.

## 6. Testes e critérios de aceite técnicos

Runner do projeto: `node --import tsx --test tests/*.test.ts`.

| Arquivo | Cobre |
|---|---|
| `tests/mesa-xlsx-roundtrip.test.ts` | Gera a rodada fake → `writeBuffer` → recarrega com ExcelJS → **simula a edição** → parseia. Cenários: (1) preencher valores; (2) **reordenar as linhas** fisicamente (inverter); (3) aplicar autoFilter escondendo linhas; (4) **remover a aba `_mesa`** e limpar `keywords` (cópia para pasta nova) → `SEM_MARCA_RODADA` + casamento por ID; (5) remover também a coluna ID → casamento por placa; (6) mover a coluna Mínimo de lugar; (7) valores como texto BR e como fórmula; (8) linha duplicada igual e diferente; (9) linha de carro estranho; (10) ID colado por cima (ID ≠ placa); (11) arquivo de outra rodada. Confere que o arquivo gerado tem as colunas ocultas, a aba `veryHidden`, a proteção com `sort`/`autoFilter` liberados e a validação em Mínimo e Compre por |
| `tests/mesa-validar.test.ts` | Matriz de limites (cada código da 3.3, nas bordas exatas: 0,85, 1,00, 1,40, 3,00, FIPE 1,00/1,50, R$ 999,99/1.000,00) e custo mudou |
| `tests/mesa-diff-vigente.test.ts` | Reenvio idêntico → 0 alterações; vazio sobre vigente → "removida"; corrigido no resumo → `origem='manual'` |
| `tests/mesa-conferir.test.ts` | Os 5 status; igualdade ao centavo; placa com e sem hífen |
| `tests/mesa-anuncio.test.ts` | Adaptador com e sem repasse ativo; o texto com repasse fica **idêntico** ao `gerarAnuncioRepasse` atual |
| `tests/relatorio-*` existentes | Seguem verdes depois da extração de `montarWorkbookRelatorio` (não regressão do Relatório customizado) |
| **Fixtures reais** `tests/fixtures/mesa/` | Arquivo gerado → aberto, editado (valores + ordenação + filtro), salvo no **Excel desktop** e no **Excel Online** → commitado → parseado no teste. É o critério obrigatório do PRD, transformado em teste de regressão |
| SQL (Dara, smoke no branch Supabase) | RPC rodada 2× com a mesma chave = mesmo estado; CHECK compre ≥ mínimo; DELETE em `mesa_decisao` aborta; `DELETE FROM repasses` não toca em nenhuma linha `mesa_*`; UNIQUE parcial de `vigente` |

**Pronto técnico da Fatia 1:**
1. As fixtures desktop e Online parseiam com 100% das linhas casadas **por ID**.
2. Upload confirmado duas vezes (duplo clique, retry ou mesmo arquivo) = mesmo estado no banco.
3. Nenhum caminho do código grava em `repasses` ou lê dele com FK.
4. `tsc` e lint limpos, sem `any`, imports com `@/`.
5. `/veiculos` sem mudança visual além do item de menu aprovado.

## Decisões aprovadas (Marcos, 09/12/2026)

| # | Decisão | Efeito |
|---|---|---|
| A1 | Coluna de custo da planilha = **"Custo Real (Entrada − Valoriza)"**, o `custo_real` do site (`calcularCustoReal`), mais a coluna **"Valoriza (ganhos indiretos)"** ao lado. | Fecha o ponto em aberto 1 da seção 7. `mesa_rodada_item.custo_real` e `valoriza` guardam os dois; os limites da 3.4 usam `custo_real`. |
| A2 | Item **"Relatório da mesa"** no menu **"Relatório gerencial"** do Estoque, como no mockup. | Seção 5 sem mudança. |
| A3 | Publicação com **um carro em destaque** (card de foco + fila), como no mockup. | Tela `/mesa/[rodada]/publicar`. |
| A4 | Limites de aviso e bloqueio **como propostos na 3.4**, calibráveis depois da 1ª rodada. | `src/lib/mesa/limites.ts`; os números vão gravados em `mesa_upload.limites`. |
| A5 | Ordem no formulário do Auto Avaliar: **Placa → Mínimo → Compre por → Anúncio**. Copiar Mínimo e Compre por **só dígitos**. | Card da 4.1. |
| A6 | Rodada só pode ser **excluída** enquanto estiver **"aguardando planilha"**. Depois, só cancelar. | RPC `mesa_excluir_rodada` e guardas de DELETE na 057 (seção 1.7). |
| A7 | `cerebro_leitor` com **SELECT** nas tabelas e views da mesa já na Fatia 1; escrita nunca. | Grants da 057 (seção 1.6). |

## Registro da Dara (migration 057)

- Arquivo: `supabase/migrations/057_mesa_precificacao.sql` (a 055 existe e ainda não foi aplicada em produção; a 057 não depende dela nem da 056).
- Dinheiro em `numeric(12,2)`, padrão do repo; as RPCs arredondam ao centavo e só aceitam número JSON (parse BR no client).
- `valoriza` e `custo_real` do item **sem** `CHECK >= 0`: são snapshot fiel do NBS, e um valor estranho não pode travar a geração da rodada.
- `mesa_conferencia` e `mesa_conferencia_item` também ficaram append-only (só `explicacao`/`explicado_em` mudam), e TRUNCATE foi revogado (pula os triggers).
- `mesa_aplicar_decisoes`: item sem vigente com linha vazia não grava nada. Mudança só de observação grava versão nova.
- Validada em PGlite (Postgres 17): aplicada 2x, RPCs idempotentes, guardas, RLS e grants de `anon`/`authenticated`/`cerebro_leitor`. Guarda estática em `tests/mesa-migration-057.test.ts`.
- `002_complete_schema.sql` não muda: ele cobre só o núcleo (estoque/vendas), e as features (repasses, leads, sync_log, cérebro) vivem só nas migrations numeradas.

## Desvios da Fatia 1 (Dex, 09/12/2026)

O que a implementação ajustou em relação a este doc e aos mockups, com o motivo.

| # | Onde | Desvio | Por quê |
|---|---|---|---|
| D1 | 2.x / XLSX | `CATALOGO_MESA` mora em `src/lib/mesa/xlsx-mesa.ts` e é montado sobre o **snapshot** (`ItemRodada`), não sobre o catálogo do estoque (`colunas-estoque.ts`). As colunas extras ficam limitadas aos campos do snapshot (loja, pátio, marca, cor, entrada, FIPE, preço de venda). | "Baixar de novo" tem que gerar o mesmo arquivo, mesmo com o estoque mudado. |
| D2 | XLSX | Sem linha de rodapé. A orientação ("preencha só as colunas amarelas") vai na linha de meta, no topo. | Ao ordenar, o rodapé entraria no meio dos dados. |
| D3 | XLSX × mockup | As células de dados ficam **desbloqueadas**; o mockup pedia as colunas cinzas protegidas. A proteção leve só impede mexer na estrutura (formatar colunas, inserir/apagar colunas). | O Excel não ordena nem filtra um intervalo que tenha células bloqueadas (arquitetura §2). |
| D4 | XLSX × mockup | As colunas ID e Chassi ficam ocultas em **A/B**, como na arquitetura (o mockup as punha no fim). | Usar a arquitetura. |
| D5 | XLSX | **Spike 2.3 não foi feito**: não há como testar nesta máquina a ordenação no Excel desktop/Online com proteção, nem se a aba `veryHidden` é preservada. Também não há fixtures reais do Excel. O round-trip roda em ExcelJS (`tests/mesa-xlsx-roundtrip.test.ts`, 13 cenários). | **Pendente de validação manual** antes da 1ª rodada real. Se a ordenação falhar, remover `protect()` em `montarWorkbookMesa`. |
| D6 | `/mesa` × mockup | 5 cards de status em vez de 4 (entra "Publicadas"). | Sem esse card, as rodadas publicadas e ainda não conferidas ficavam sem filtro. |
| D7 | Rotas | O segmento da URL é o número puro (`/mesa/14/...`); `R014` também é aceito. `/mesa/14` redireciona para o passo atual. | Simplicidade. |
| D8 | 3.6 | A entrada manual não tem rota própria (`/decidir`): é o botão **"Digitar os valores aqui"** dentro de `/mesa/[rodada]/upload`. Abre a mesma tabela, já **preenchida com as decisões vigentes**. | Com a tabela vazia, todo carro com decisão viraria `DECISAO_REMOVIDA`. Assim, uma correção pontual não apaga o resto. |
| D9 | 4.2 | A conferência usa o arquivo **enviado na própria página**, e não "o último import do AA". Só entram as linhas da loja alvo (`parse.linhas`). Uma decisão completa ainda não publicada e ausente do AA **não é gravada** (conta como `pendentes` no resumo). | Para que a conferência valha para aquele arquivo, de forma idempotente por sha256. Um carro na fila ainda não é divergência. |
| D10 | Conferência | O detalhe da divergência compara o valor do AA com a decisão **vigente** (a tela não carrega a decisão conferida). | Fica igual enquanto ninguém reenviar a planilha depois da conferência. Depois disso, é preciso conferir de novo. |
| D11 | `/veiculos` | O `ExportDropdown` ganhou dois campos opcionais: `separadorAntes` e `selo`. Eles servem só para o item novo e os itens existentes ficam iguais. | O selo "novo" e o separador do mockup. |
| D12 | `/mesa` | Excluir e cancelar usam `window.confirm`/`prompt`. | Mesmo padrão das ações destrutivas de repasses. Fica para trocar por modal se o Marcos pedir. |
| D13 | XLSX | Na geração, a data do nome do arquivo e da meta vem do relógio do client. No "baixar de novo", vem do `criado_em` do banco. | A rodada é criada e baixada no mesmo clique. A diferença é de segundos. |
| D14 | XLSX (QA M5) | Coluna visível **"Placa (conferência)"** logo à direita de Compre por, com a placa repetida. No upload, se ela não bater com a placa do carro casado, a linha fica **bloqueada** (`PLACA_CONFERENCIA_DIVERGE`); vazia gera aviso. Se o valor for redigitado na tela, a checagem sai daquela linha. **Limite:** quem ordenar SÓ a coluna Mínimo, sozinha, não é pego (a conferência não se move junto). Pega a ordenação das colunas amarelas em bloco, que é o caso comum. | O ID garante o carro, não o valor. Sem a coluna, os valores podiam trocar de carro sem nenhum sinal. |
| D15 | XLSX (QA LOW 3) | Mínimo e Compre por saem em `"R$ "#,##0`, e uma formatação condicional (`MOD(célula,1)<>0`) troca para `"R$ "#,##0.00` quando o valor tem centavos. A leitura continua ao centavo. | Não esconder centavos digitados nem arredondar sem avisar. |
| D16 | Upload (QA M2) | Se mais de uma aba visível tiver o cabeçalho da mesa, o parser devolve `VARIAS_ABAS` e a tela pergunta qual aba usar. | Antes, valia a primeira aba, em silêncio. |
| D17 | Upload (QA M4) | A chave de idempotência é refeita a cada edição na tela. `ja_aplicado` mostra "Este envio já tinha sido gravado… nada foi gravado em dobro" e segue para a publicação. | Depois de uma falha de rede, uma 2ª tentativa já editada não pode voltar "já aplicado" com os valores velhos. |
| D18 | 057 (QA LOW 1/4) | Gatilhos de INSERT: `mesa_rodada_item` só entra em rodada sem upload/conferência e não cancelada; `mesa_decisao` exige item e upload da mesma rodada. Em `mesa_aplicar_decisoes`, quando só a observação muda, a versão nova herda `publicado_em`/`publicado_por`. O selo "valor mudou: subir de novo" compara valores, não a observação. | Integridade também contra INSERT direto (as RPCs são SECURITY INVOKER e precisam do grant). Mudar uma nota interna não pode mandar o carro de volta para "faltam". |
| D19 | Leituras (QA H1) | Toda leitura que pode passar de 1000 linhas pagina com `.range()` e ordem estável (`src/lib/mesa/paginar.ts`), e só para na página vazia. | O `max-rows` do PostgREST truncava sem erro. |
| D20 | Geração / rotas (QA LOW 2/5) | Carro sem placa ou chassi fica de fora da rodada, com aviso no modal. Um segmento de URL malformado vira 404. | Um carro ruim não derruba a rodada; URL ruim não dá erro 500. |

## 7. Pontos em aberto

1. ~~"Custo real sem valoriza"~~ **Resolvido (A1):** é o `custo_real` (Entrada − Valoriza).
2. **Limites da 3.4:** aprovados como propostos (A4), a calibrar na 1ª rodada (aberto 1 do PRD).
3. **Conferência integrada ao import existente** (`/repasses/importar` mostra "Mesa: 3 divergências"): fica para depois da 1ª rodada real.
4. **Google Sheets / LibreOffice:** fora do critério. Se o Excel circular por um deles (aberto 2 do PRD), refazer o teste de fixtures.
5. **Spike 2.3:** se o Excel Online recusar ordenação com proteção leve, cair para "sem proteção". A decisão é do Dex, com base no arquivo real, e deve ser registrada aqui. **Ainda pendente (D5):** precisa de teste manual no Excel desktop e no Online.
