# Mockups — Mesa de Precificação Digital (Fatia 1)

> Autora: Uma (UX) · 09/12/2026 · Status: **para aprovação do Marcos**
> Base: `docs/prd/mesa-precificacao-digital.md` (v3). Arquitetura em paralelo: `docs/arquitetura/mesa-precificacao.md` (Aria).
> Usuário único: Marcos, no PC, tema escuro. Gerente e diretor só veem o Excel.

## 0. Regras que valem para todas as telas

| Regra | Como fica |
|---|---|
| Tela de Estoque | **Só ganha 1 item** no menu "Relatório gerencial ▾". Nenhum botão, filtro, coluna ou KPI novo em `/veiculos`. |
| Telas novas | `/mesa`, `/mesa/[rodada]/upload`, `/mesa/[rodada]/publicar`, `/mesa/[rodada]/conferencia`. Mesmo `AppShell`, mesmas variáveis (`--bg-surface`, `--border-soft`, `--text-muted`, `--brand-700`). |
| Menu lateral | Item **"Mesa de precificação"** no grupo **Repasses**, acima de "Conferência Auto Avaliar". |
| Componentes reusados | `ExportDropdown`, modal no padrão de `ConfigurarRelatorioEstoqueModal`, `Skeleton`, `Toast` (`showSuccessToast`/`showErrorToast`), `Tooltip`, `SegmentedToggle`, cards de status de `ConferenciaAutoAvaliar`. Ícones Lucide. |
| Cores de status | Verde = OK/subido · Âmbar = aviso · Vermelho = bloqueio · Cinza = sem decisão. Sempre com **texto + ícone**, nunca só cor. |
| Valores | `R$ 48.900` (sem centavos na tela, com centavos no banco). Placa em fonte mono. |
| Uma ação primária por tela | Indicada com `[■ ...]` nos mockups. Secundárias com `[ ... ]`. |

Legenda: `[■ Botão]` primário (azul `--brand-700`) · `[ Botão ]` secundário · `⧉` copiar · `☐/☑` checkbox · `▾` menu.

---

## 1. Item no menu "Relatório gerencial" + modal "Relatório da mesa"

### 1a. Menu (único ponto alterado em `/veiculos`)

O `ExportDropdown` "Relatório gerencial" hoje tem XLSX, PDF e Excel consolidado. Entra **um quarto item**, separado por linha, com a mesma forma (`label` + `description`).

```
                         [📋 Imprimir conferência ▾] [📊 Relatório gerencial ▾] [📄 Relatório customizado]
                                                      ┌───────────────────────────────────────────┐
                                                      │ XLSX                                      │
                                                      │ Planilha com totalizadores                │
                                                      │ PDF                                       │
                                                      │ Versão com bloco resumo                   │
                                                      │ Excel consolidado (contabilidade)         │
                                                      │ Resumo, Estoque, Vendas e Custos — ...    │
                                                      ├───────────────────────────────────────────┤
                                                      │ Relatório da mesa                  (novo) │
                                                      │ Excel p/ gerente e diretor preencherem    │
                                                      │ Mínimo e Compre por                       │
                                                      └───────────────────────────────────────────┘
```

- Fica desabilitado nas mesmas condições do menu (0 carros filtrados).
- Não abre download direto: abre o modal 1b.

### 1b. Modal "Relatório da mesa"

Mesmo esqueleto do modal do Relatório customizado: overlay `bg-black/50`, caixa `max-w-2xl`, título `text-lg font-bold`, subtítulo `text-xs text-muted`, rodapé com Cancelar + primário à direita, ESC fecha.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Relatório da mesa                                                    [X] │
│ Gera o Excel para o gerente e o diretor preencherem. Cria uma rodada     │
│ nova em Mesa de precificação.                                            │
├──────────────────────────────────────────────────────────────────────────┤
│ FILTROS DA TELA DE ESTOQUE                              (só leitura)     │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ Loja: NAVESA FORD AEROPORTO   Status: Só estoque real               │ │
│ │ Marca: FORD, VW   Pátio: Aeroporto   Dias parado: 60 a —            │ │
│ │ Busca: —                                                            │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│  ▸ 23 carros vão para a planilha                                         │
│    Ajustar filtros? Feche e mude na tela de Estoque.                     │
│                                                                          │
│  ⚠ 2 carros já estão em outra rodada aberta (18/11). Vão entrar nesta   │
│    também; a mais nova vale no upload.          [ ver placas ]           │
│                                                                          │
│ COLUNAS FIXAS (sempre saem, nesta ordem)                                 │
│  ☑ Placa   ☑ Modelo   ☑ Ano/Modelo   ☑ KM   ☑ Dias parado               │
│  ☑ Custo real sem valoriza   ☑ Valoriza                                  │
│  ☑ Mínimo ▮ editável   ☑ Compre por ▮ editável                           │
│  (checkboxes travados, cinza; tooltip: "Coluna obrigatória da mesa")     │
│                                                                          │
│ ▸ COLUNAS EXTRAS (opcional)                       0 selecionadas         │
│   [🔍 Buscar coluna…]                                                    │
│   ▾ Veículo     ☐ Cor  ☐ Combustível  ☐ Chassi                          │
│   ▸ Custos      ☐ Custo de fábrica  ☐ Custo detalhado …                  │
│   ▸ Mercado     ☐ FIPE  ☐ Ref. AA                                        │
│   (mesma lista e grupos do Relatório customizado; extras entram          │
│    entre "Valoriza" e "Mínimo", só leitura)                              │
│                                                                          │
│  ☐ Incluir coluna "Observação" (editável, opcional)                      │
├──────────────────────────────────────────────────────────────────────────┤
│                                   [ Cancelar ]  [■ ⬇ Gerar e criar rodada]│
└──────────────────────────────────────────────────────────────────────────┘
```

**Depois de gerar:** download de `mesa-2026-12-09-R014.xlsx`, modal fecha, toast:

```
 ✓ Rodada R014 criada · 23 carros · mesa-2026-12-09-R014.xlsx baixado   [Abrir rodada →]
```

**Estados do modal**

| Estado | Comportamento |
|---|---|
| Carregando | Botão primário vira `⟳ Gerando…` desabilitado; Cancelar desabilitado; overlay não fecha por clique fora. |
| Vazio | Não acontece (item desabilitado com 0 carros). Se os filtros mudarem para 0 com o modal aberto: texto "Nenhum carro nos filtros atuais" e primário desabilitado. |
| Erro ao gravar rodada | Nada é baixado. Faixa vermelha no topo do modal: "Não consegui criar a rodada (sem conexão com o banco). Nada foi baixado." `[Tentar de novo]`. |
| Erro ao montar XLSX após gravar | Rodada fica com status "aguardando planilha" e o toast diz: "Rodada R014 criada, mas o arquivo falhou. Baixe de novo em Mesa de precificação." |
| Sucesso | Toast acima com link para `/mesa/R014`. |

Decisão de UX: **gerar = criar rodada**, num clique só. Não há "rascunho" de rodada; se ele gerar errado, exclui na `/mesa` (só enquanto "aguardando planilha").

---

## 2. Como fica o XLSX gerado

Mesma identidade do relatório customizado: faixa azul de título (`#1E40AF`), linha de meta cinza, cabeçalho colorido congelado, zebra, filtro em todas as colunas. **Mínimo e Compre por em amarelo**, mesmo tom das colunas em branco do relatório atual (`#FFFBEB`), com o cabeçalho também em amarelo mais forte (`#FDE68A`) e borda mais grossa, para ser impossível não ver onde escrever.

```
     A          B                    C          D         E        F              G          H            I            J (oculta)
   ┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 1 │            NAVESA — RELATÓRIO DA MESA · RODADA R014                    (fundo azul, texto branco)             │
   ├──────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 2 │ Data: 09/12/2026 | Loja: FORD AEROPORTO | Dias parado ≥ 60 | 23 veículos | Preencha só as colunas amarelas     │
   ├────────┬────────────────────┬──────────┬────────┬──────┬──────────────┬──────────┬════════════┬════════════┬───┤
 3 │ Placa  │ Modelo             │ Ano/Mod. │ KM     │ Dias │ Custo real   │ Valoriza ║  MÍNIMO    ║ COMPRE POR ║ID │
   │        │                    │          │        │parado│ sem valoriza │          ║  (R$) ✎    ║  (R$) ✎    ║   │
   ├────────┼────────────────────┼──────────┼────────┼──────┼──────────────┼──────────╬════════════╬════════════╬───┤
 4 │ ABC1D23│ KA SE 1.0          │ 2019/2020│ 68.412 │  97  │   41.230,00  │  2.500,00║░░░░░░░░░░░░║░░░░░░░░░░░░║…  │
 5 │ QWE4R56│ ECOSPORT FREESTYLE │ 2018/2019│ 91.004 │ 143  │   52.870,00  │      0,00║░ 55.000    ░║░ 58.900   ░║…  │
 6 │ RTY7U89│ RANGER XLS 2.2     │ 2020/2020│120.330 │  64  │  118.400,00  │  5.000,00║░░░░░░░░░░░░║░░░░░░░░░░░░║…  │
   │  …     │                    │          │        │      │              │          ║            ║            ║   │
26 │ ZXC0V12│ TERRITORY TITANIUM │ 2021/2022│ 44.120 │  61  │  139.900,00  │      0,00║░░░░░░░░░░░░║░░░░░░░░░░░░║…  │
   ├────────┴────────────────────┴──────────┴────────┴──────┴──────────────┴──────────╨────────────╨────────────╨───┤
28 │ Não apague linhas nem colunas. Pode ordenar e filtrar à vontade. Salve como .xlsx.  (rodapé cinza, itálico)     │
   └──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
   Aba "Mesa"  │  Aba "_id" (veryHidden, invisível no Excel)
```

| Elemento | Especificação |
|---|---|
| Colunas cinza (A–G e extras) | Protegidas (proteção sem senha forte). Clicar nelas: Excel mostra o aviso padrão de célula protegida. |
| Colunas amarelas | Desbloqueadas, formato `R$ #.##0` sem centavos, validação de dados "número inteiro ≥ 0" com mensagem de entrada: "Valor em reais, sem centavos". Célula vazia = sem decisão. |
| Observação (se marcada) | Também amarela, texto livre, à direita de Compre por. |
| Coluna ID | Oculta e protegida (chassi + id da linha). A aba `_id` guarda id da rodada. Detalhe técnico com a Aria. |
| Larguras | Mínimo/Compre por com 14 caracteres, para caber `R$ 139.900`. |
| Impressão | Paisagem, ajustar à largura, linhas 1–3 repetidas (igual ao customizado), para quem ainda quiser imprimir. |

---

## 3. `/mesa` — lista de rodadas

**Quem:** Marcos, logo depois de gerar, ou dias depois quando o Excel volta.
**Ação primária:** "Subir planilha preenchida" (abre seletor de arquivo; a rodada é lida do próprio arquivo).

```
┌ AppShell ─────────────────────────────────────────────────────────────────────────────────┐
│ Mesa de precificação                                       [■ ⬆ Subir planilha preenchida] │
│ Rodadas geradas pelo "Relatório da mesa" na tela de Estoque.                               │
│                                                                                            │
│ ┌─ Aguardando planilha ─┐ ┌─ Publicando ─┐ ┌─ Decididas ─┐ ┌─ Conferidas ─┐                │
│ │ 1                     │ │ 1            │ │ 0           │ │ 12           │  (cards filtro)│
│ └───────────────────────┘ └──────────────┘ └─────────────┘ └──────────────┘                │
│                                                                                            │
│ Rodada  Gerada em     Filtros                              Carros  Status                  │
│ ────────────────────────────────────────────────────────────────────────────────────────── │
│ R014    09/12 08:40   FORD AEROPORTO · ≥60 dias            23      ◷ Aguardando planilha   │
│                                                                    [⬇ Baixar de novo] [⋯]  │
│ R013    02/12 10:15   FORD AEROPORTO · FORD, VW            18      ▶ Publicando 11 de 16   │
│                                                                    ▓▓▓▓▓▓▓░░░  [Continuar →]│
│ R012    25/11 09:02   TODAS · ≥90 dias                     31      ✓ Conferida · 0 diverg. │
│ R011    18/11 14:30   FORD AEROPORTO                       22      ⚠ Conferida · 2 diverg. │
│                                                                    [Ver divergências →]    │
│ …                                                                                          │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

| Status | Ícone/cor | Ação na linha |
|---|---|---|
| Aguardando planilha | ◷ cinza | Baixar de novo · ⋯ (Subir esta rodada, Excluir rodada) |
| Decidida (upload confirmado, 0 subidos) | ● azul | **Publicar →** |
| Publicando x de y | ▶ azul + barra | **Continuar →** |
| Publicada, aguardando import do AA | ✓ verde claro | "Aguardando import do AA" (texto) |
| Conferida | ✓ verde ou ⚠ âmbar com nº de divergências | Ver conferência → |

- A linha inteira é clicável e abre a rodada no passo certo (upload, publicar ou conferência).
- `y` = carros **com decisão** (os "sem decisão" não entram na conta).
- Ordem: mais recente primeiro. Sem paginação até 50 rodadas.

**Estados**

| Estado | Tela |
|---|---|
| Carregando | Cards com `Skeleton` e 4 linhas-esqueleto na tabela. Botão primário já habilitado. |
| Vazio | Ícone de planilha, "Nenhuma rodada ainda." / "Gere a primeira na tela de Estoque: filtre os carros e use **Relatório gerencial ▾ → Relatório da mesa**." `[■ Ir para Estoque]` (vira a primária; o upload some). |
| Erro | Faixa vermelha: "Não consegui carregar as rodadas." `[Tentar de novo]`. Upload desabilitado com tooltip "Sem conexão com o banco". |

---

## 4. Upload e resumo de validação

Rota `/mesa/R014/upload`. Também aceita arrastar o arquivo na `/mesa` (o `UploadDropzone` existente).

### 4a. Antes de escolher o arquivo

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ← Mesa   Rodada R014 · 09/12 · FORD AEROPORTO · 23 carros                │
│                                                                          │
│  ┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┐   │
│    ⬆  Arraste o Excel preenchido aqui ou [■ Escolher arquivo]            │
│       Só .xlsx. O arquivo tem que ser desta rodada (R014).               │
│  └ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┘   │
│                                                                          │
│  Excel não voltou ou veio quebrado?  [ Digitar os valores aqui ]         │
│  (abre a mesma tabela 4b vazia, com as mesmas validações)                │
└──────────────────────────────────────────────────────────────────────────┘
```

### 4b. Resumo de validação (nada gravado ainda)

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ ← Mesa   Rodada R014 · mesa-2026-12-09-R014.xlsx (lido às 15:02)        [ Trocar arquivo ] │
│                                                                                            │
│ ┌─ ✓ OK ───┐ ┌─ ⚠ Avisos ─┐ ┌─ ⛔ Bloqueios ─┐ ┌─ ○ Sem decisão ─┐                           │
│ │ 17       │ │ 3          │ │ 2              │ │ 1               │   (cards filtram a tabela)│
│ └──────────┘ └────────────┘ └────────────────┘ └─────────────────┘                           │
│                                                                                            │
│ ⛔ Corrija os 2 bloqueios para confirmar. Avisos não impedem.                              │
│                                                                                            │
│ Placa    Modelo              Custo real   Mínimo        Compre por    Situação             │
│ ────────────────────────────────────────────────────────────────────────────────────────── │
│ QWE4R56  ECOSPORT FREESTYLE   52.870     [ 55.000 ]    [ 52.000 ]⛔  Compre por menor que  │
│                                                                      o Mínimo              │
│ JKL3M45  FIESTA SE 1.6        38.100     [  3.900 ]⛔  [ 42.500 ]    Mínimo 10% do custo.  │
│                                                                      Faltou um zero?       │
│ RTY7U89  RANGER XLS 2.2      118.400     [ 112.000]⚠   [ 124.900 ]   Mínimo 5% abaixo do   │
│                                                                      custo real            │
│ MNB6V54  KA SE 1.0            41.230     [ 47.000 ]⚠   [ 49.900 ]    Custo mudou desde a   │
│                                                                      geração: 39.900→41.230│
│ POI9U87  ECOSPORT SE          49.000     [ 62.000 ]⚠   [ 64.900 ]    Mínimo 118% da FIPE   │
│ ASD2F34  KA SEDAN             36.800     [        ]    [         ]   ○ Sem decisão (não    │
│                                                                      entra na publicação)  │
│ ABC1D23  KA SE 1.0 2020       41.230     [ 46.500 ]    [ 48.900 ]    ✓                     │
│ …                                                                                          │
│                                                                                            │
│ ▸ Problemas do arquivo (1)                                                                 │
│   ⚠ Linha 27: placa XYZ9K87 não é desta rodada. Ignorada.                                  │
│                                                                                            │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│ 20 carros serão gravados · 1 sem decisão              [ Cancelar ]  [■ Confirmar decisões] │
│                                                       (desabilitado: "Corrija 2 bloqueios")│
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Comportamento**
- Ordem da tabela: **bloqueios → avisos → sem decisão → OK**. O Marcos resolve de cima para baixo.
- Mínimo e Compre por são **inputs sempre editáveis** (mesmo nos OK). Revalida ao sair do campo; a linha muda de grupo e os cards atualizam (`aria-live`).
- Célula corrigida na tela ganha marca `✎ editado aqui` (tooltip mostra o valor original do Excel). Fica registrado na decisão.
- Coluna "Observação" aparece só se o Excel tiver; editável.
- Tab/Enter percorrem Mínimo → Compre por → próxima linha, para correção rápida pelo teclado.
- Barra inferior fixa (sticky) com o contador e a primária.

**Segundo upload da mesma rodada** (já decidida ou publicando): antes do resumo, um aviso âmbar fixo:

```
⚠ Esta rodada já tem decisões de 02/12 15:10. Confirmar vai SUBSTITUIR as decisões (o histórico fica guardado).
  4 carros mudaram de valor · 3 já foram marcados "Já subi" e vão voltar para "faltam".
```
O botão vira `[■ Substituir decisões]`.

**Erros que impedem ler o arquivo** (tela 4a fica, com faixa vermelha no lugar do dropzone):

| Caso | Mensagem |
|---|---|
| Não é .xlsx (.xls, .csv, foto) | "Esse arquivo é .csv. Peça para salvar como Pasta de Trabalho do Excel (.xlsx) ou digite os valores aqui." |
| Arquivo de outra rodada | "Este Excel é da rodada R011 (18/11), não da R014." `[Abrir R011]` `[Escolher outro]` |
| Sem ID / colunas apagadas | "Não achei a identificação da rodada. Alguém pode ter copiado os dados para um arquivo novo. Use o arquivo original ou digite os valores aqui." |
| Linhas duplicadas | Bloqueio por carro na tabela: "Placa aparece 2× (linhas 8 e 19). Escolha o valor:" com dois radio buttons. |

**Sucesso:** toast "Decisões da R014 gravadas · 20 carros" e vai direto para a lista de publicação (5).

**Carregando:** depois de escolher o arquivo, o dropzone vira "⟳ Lendo mesa-…xlsx…". Ao confirmar, primário vira `⟳ Gravando…` e a tabela fica somente leitura.

---

## 5. Lista de publicação

Rota `/mesa/R014/publicar`. **Uso real:** AA aberto numa aba (ou na outra metade da tela), esta lista na outra. O Marcos copia, alterna (`Alt+Tab`), cola, volta, marca "Já subi". Tudo foi pensado para **zero mouse desnecessário e zero rolagem para achar o próximo**.

### 5a. Layout (desktop, cabe em meia tela de 960px)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Mesa   Publicar rodada R014                                                │
│                                                                              │
│  FALTAM 9 de 20     ▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░  11 subidos                          │
│                                                                              │
│  [ Faltam (9) | Já subidos (11) | Todos (20) ]   Loja [Todas ▾] Pátio [Todos ▾]│
│  [🔍 Placa ou modelo…]                                                       │
│                                                                              │
│ ┌─ PRÓXIMO ─────────────────────────────────────────────────── 12 de 20 ───┐ │
│ │ QWE4R56 ⧉   ECOSPORT FREESTYLE 1.5 · 2018/2019 · 91.004 km · Aeroporto   │ │
│ │                                                                          │ │
│ │  1 Placa        QWE4R56         [⧉ Copiar]                               │ │
│ │  2 Mínimo       55.000          [⧉ Copiar]   (copia só números: 55000)   │ │
│ │  3 Compre por   58.900          [⧉ Copiar]                               │ │
│ │  4 Anúncio      FORD ECOSPORT FREESTYLE 1.5 2018/2019 - 91 mil km …      │ │
│ │                 ▸ ver texto completo                 [⧉ Copiar anúncio]  │ │
│ │                                                                          │ │
│ │  Obs. da mesa: "Trocar pneus antes de entregar"                          │ │
│ │                                                                          │ │
│ │                                         [■ ☑ Já subi — próximo  (Enter)] │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│  Depois deste                                                                │
│  ☐ RTY7U89  RANGER XLS 2.2       Mín 112.000   CP 124.900          [abrir]   │
│  ☐ MNB6V54  KA SE 1.0            Mín  47.000   CP  49.900          [abrir]   │
│  ☐ POI9U87  ECOSPORT SE          Mín  62.000   CP  64.900          [abrir]   │
│  …                                                                           │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Decisões de UX**
- **Um carro em foco por vez** (card grande "PRÓXIMO") + fila compacta embaixo. Ao marcar "Já subi", o card desliza para o próximo da fila; não há rolagem.
- Campos numerados **na ordem do formulário do AA**. A ordem proposta (Placa → Mínimo → Compre por → Anúncio) **precisa ser confirmada pelo Marcos** contra o formulário real.
- Copiar Mínimo/Compre por copia **só dígitos** (`55000`), sem `R$` nem ponto, para colar em campo numérico. A tela mostra formatado.
- Feedback de cópia: o botão vira `✓ Copiado` por 1,5 s e o campo copiado fica com borda verde até o próximo copiar (o Marcos sabe em que passo parou ao voltar da outra aba).
- O checkbox de cada linha da fila também marca "Já subi" direto, para quem sobe fora de ordem. "abrir" traz o carro para o card de foco.
- Desfazer: toast `RTY7U89 marcado como subido  [Desfazer]` por 5 s. Na aba "Já subidos", cada linha tem `[Desmarcar]`.
- **Retomada:** o estado é salvo no banco a cada clique. Ao voltar dias depois, a tela abre em "Faltam" com o primeiro pendente em foco e um aviso discreto: "Você parou em 11 de 20 em 02/12 16:40."
- Filtros de Loja e Pátio só aparecem se a rodada tiver mais de uma loja/pátio. Ordem padrão = ordem do relatório.

**Atalhos de teclado** (legenda num `?` no canto e no `title` dos botões)

| Tecla | Ação |
|---|---|
| `1` `2` `3` `4` | Copiar o campo correspondente do carro em foco |
| `Enter` | Já subi e ir para o próximo |
| `J` / `K` | Próximo / anterior sem marcar |
| `U` | Desfazer o último "Já subi" |

Atalhos ficam inativos quando o foco está no campo de busca.

### 5b. Texto do anúncio expandido

```
│  4 Anúncio  ┌──────────────────────────────────────────────────────────┐ │
│             │ FORD ECOSPORT FREESTYLE 1.5 2018/2019                    │ │
│             │ - 91.004 km                                              │ │
│             │ - IPVA: CONFIRME COM A MESA                              │ │
│             │ …                                                        │ │
│             └──────────────────────────────────────────────────────────┘ │
│             ⚠ Sem dados de IPVA/cautelar: carro não tem repasse aberto.  │
│                                              [⧉ Copiar anúncio]          │
```
Ponto para a Aria: `gerar-anuncio.ts` hoje recebe um `Repasse`. Carro do estoque sem repasse precisa de uma variante; o aviso acima aparece quando faltar dado.

**Estados**

| Estado | Tela |
|---|---|
| Carregando | Esqueleto do card de foco + 3 linhas de fila. Contador em `Skeleton`. |
| Rodada sem decisões ainda | "Esta rodada ainda não tem decisões." `[■ Subir planilha preenchida]`. |
| Filtro "Faltam" vazio (tudo subido) | Tela de sucesso: `✓ Todos os 20 carros foram subidos no Auto Avaliar.` / "Quando importar o VeiculosEmOferta.xls, a conferência mostra se bateu." `[■ Importar do AA]` (leva a `/repasses/importar`) `[ Voltar para Mesa ]`. |
| Busca sem resultado | "Nenhum carro com 'XYZ' nesta rodada." `[Limpar busca]`. |
| Erro ao salvar "Já subi" | O checkbox volta ao estado anterior, toast vermelho "Não salvou. Verifique a conexão." Card não avança. |
| Erro ao copiar (permissão do navegador) | O texto do campo fica selecionado e aparece "Use Ctrl+C". |

---

## 6. Conferência

Rota `/mesa/R014/conferencia`. Usa o import `VeiculosEmOferta` mais recente **posterior** ao upload da rodada. Visual dos cards e da tabela igual ao `ConferenciaAutoAvaliar`.

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ ← Mesa   Conferência R014 · contra o import do AA de 05/12 09:30         [ Reimportar AA ] │
│                                                                                            │
│ ┌─ ✓ Batem ─┐ ┌─ ⚠ Divergem ─┐ ┌─ ? Não achado no AA ─┐ ┌─ ○ Sem decisão ─┐                 │
│ │ 17        │ │ 2            │ │ 1                    │ │ 1               │                 │
│ └───────────┘ └──────────────┘ └──────────────────────┘ └─────────────────┘                 │
│                                                                                            │
│ Placa    Modelo            Campo        Decidido    Publicado no AA   Diferença  Ação      │
│ ────────────────────────────────────────────────────────────────────────────────────────── │
│ RTY7U89  RANGER XLS 2.2    Mínimo       112.000     121.000           +9.000 ⚠   [Explicar]│
│ MNB6V54  KA SE 1.0         Compre por    49.900      94.900          +45.000 ⚠   [Explicar]│
│ POI9U87  ECOSPORT SE       —             62.000/64.9 não está no AA      —    ?  [Explicar]│
│ ────────────────────────────────────────────────────────────────────────────────────────── │
│ ▸ 17 que batem (recolhido)                                                                 │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Mostra **só o campo que diverge**, com a diferença em reais. Dígito trocado (`49.900` × `94.900`) fica evidente lado a lado.
- `[Explicar]` abre um popover com motivos rápidos: "Corrigi no AA depois", "Gerente mudou por telefone", "Erro de digitação (vou corrigir)", "Outro…" + texto. Linha explicada fica cinza com o motivo, e sai da contagem de "não explicadas" (métrica do PRD).
- Status da rodada vira "Conferida · N divergências" quando não houver nenhuma divergência **não explicada**.

**Estados**

| Estado | Tela |
|---|---|
| Carregando | Cards e tabela em `Skeleton`. |
| Sem import do AA depois do upload | "Ainda não tem import do Auto Avaliar depois de 02/12 15:10." / "Baixe o VeiculosEmOferta.xls do portal e importe." `[■ Importar do AA]`. |
| 0 divergências | `✓ Tudo bate. 20 de 20 carros publicados com o valor decidido.` (verde) e a tabela recolhida. |
| Erro | Faixa vermelha "Não consegui comparar com o import do AA." `[Tentar de novo]`. |

---

## 7. Resumo de estados por tela

| Tela | Carregando | Vazio | Erro | Sucesso |
|---|---|---|---|---|
| 1. Modal | `⟳ Gerando…`, tudo travado | 0 carros → primário desabilitado | Faixa vermelha, nada baixado | Toast + link para a rodada |
| 2. XLSX | — | — | Erros do arquivo tratados no upload (4) | — |
| 3. `/mesa` | Skeleton cards + 4 linhas | "Nenhuma rodada ainda" + Ir para Estoque | Faixa + Tentar de novo | — |
| 4. Upload | `⟳ Lendo…` / `⟳ Gravando…` | Dropzone + "Digitar aqui" | Formato, rodada errada, sem ID, duplicada | Toast e vai para Publicar |
| 5. Publicação | Skeleton card + fila | Sem decisões / tudo subido (sucesso) / busca vazia | Rollback do checkbox, cópia manual | Tela "Todos subidos" |
| 6. Conferência | Skeleton | Sem import posterior | Faixa + Tentar de novo | "Tudo bate" |

## 8. Acessibilidade

- Contraste AA no tema escuro: amarelo de aviso usa `text-amber-400` sobre `bg-amber-950/30` (o mesmo par já usado em `ConferenciaAutoAvaliar`); status sempre com ícone + texto.
- Modais com `role="dialog"`, `aria-modal`, foco inicial no primeiro controle útil, ESC fecha, foco volta ao botão que abriu.
- Contadores (cards do upload, "Faltam x de y") em `aria-live="polite"`.
- Botões de copiar com `aria-label="Copiar Mínimo de QWE4R56"`.
- Inputs da validação com `aria-invalid` e `aria-describedby` apontando para a mensagem da linha.
- Atalhos de teclado não substituem botões; todos os botões são alcançáveis por Tab.

## 9. Responsivo

Uso real é PC, mas o layout de meia tela (960px) é requisito da tela 5. Abaixo de 768px as tabelas viram cards empilhados (padrão do `VeiculoCardMobile`), sem esforço extra.

## 10. Perguntas para o Marcos aprovar

1. **Menu:** "Relatório da mesa" como 4º item do "Relatório gerencial ▾", separado por linha. Aprova?
2. **Ordem dos campos no formulário do AA:** confirma Placa → Mínimo → Compre por → Anúncio? Tem mais algum campo que você digita (KM, cor, fotos)?
3. **Copiar Mínimo/Compre por** como só dígitos (`55000`). O campo do AA aceita assim?
4. **Card de foco + fila** (tela 5) ou prefere uma tabela simples com tudo visível?
5. **Excluir rodada:** só enquanto "aguardando planilha". OK?

## Handoff

- **@aria-architect:** status da rodada (5 estados acima), variante de `gerar-anuncio.ts` sem `Repasse`, "custo mudou desde a geração" no upload, conferência só contra import posterior ao upload, motivo de divergência gravado.
- **@dex-dev:** só depois do OK do Marcos nas perguntas 1–5.
