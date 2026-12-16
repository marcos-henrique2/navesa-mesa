# Story 2.3 — Conferência Auto Avaliar: alimentação automática, desempenho dos anúncios e histórico por placa

> Épico 2 — **Importador Auto Avaliar** (mesma família da `story-2.2-sync-arquivo-veiculos-em-oferta.md`).
> **Não é uma aba nova.** É a **evolução da tela que já existe**: *Conferência Auto Avaliar* (menu Repasses ▾ →
> `/conferencia-auto-avaliar`). Tudo o que ela faz hoje continua exatamente igual; esta story **acrescenta**.
>
> **v1 (16/dez/2026)** — River (SM), a partir da conversa do Marcos com o coordenador e da leitura das duas exportações
> reais (somente leitura, nada copiado para o repo).
> **v2 (16/dez/2026)** — reescrita como evolução da Conferência (correção de escopo do Marcos) + coleta automática como
> **etapa do `sync-nbs`**, no mesmo ciclo de 2 h do estoque.
>
> **v3 (16/dez/2026)** — Pax (PO) registrou 5 decisões do Marcos: (1) todo seminovo da Loja Aeroporto deve estar
> anunciado → alerta "No estoque e não anunciado" (CA32 deixa de ser opcional); (2) "Compra" provavelmente é o custo →
> **verificação com dados** na 2.3a antes de usar em regra (CA49); (3) coleta só **08:00–18:00** (CA40); (4) "vence hoje"
> **não** é alerta (CA25); (5) os "8 Mínimo > Compre por" eram **Compre por vazio** → alerta "Anúncio sem Compre por"
> (CA48), e CA22 só vale com Compre por > 0. Q1, Q3, Q7, Q8 e Q15 (janela) respondidas.
>
> **Convenção de numeração:** ACs **CA1…CA49** (CA48–CA49 acrescentados na v3, sem renumerar) (CA de *Conferência Auto Avaliar*), para não colidir com as AC1–AC19 da
> 2.2. Riscos **R1…**, edge cases **E1…**, perguntas abertas **Q1…**.
>
> **Estado:** 🟢 **GO do `@pax-po` (9/10, 16/dez/2026)** para a **2.3a**; 2.3b segue condicionada ao ADR da Aria
> (Q17) e 2.3c à 059 + Q9/Q14. Fatiada em **2.3a / 2.3b / 2.3c** (ver "Fatiamento").

---

## Contexto

O Marcos publica todos os seminovos no **Auto Avaliar** (B2B de repasse). Toda semana ele baixa o relatório
*Veículos em Oferta* (`.xls`) e sobe na **Conferência Auto Avaliar**, que classifica cada placa contra o NBS em
**Vendido / Em estoque / Não encontrado** — a lista de **Vendidos** é a lista de carros que ele pode tirar do anúncio.
A tela é 100% leitura e não guarda nada.

O que falta: (1) a tela depende de upload manual semanal; (2) ela não mostra **desempenho** do anúncio
(visualizações, ofertas, dias, Mínimo × Compre por); (3) ela só enxerga o que **está** em oferta — não sabe quem
**saiu** da oferta e continua no estoque, nem a **história de preço** de cada placa. A API oficial ("Bint") é paga, sem
acesso, e só cobre avaliações — não serve. A fonte possível são duas exportações do portal: **Listagem de Anúncios** e
**Resultados Gerenciais**, com Status=Todos e inclusão nos últimos 30 dias.

### Valor de negócio
- **Sem upload semanal:** a conferência se atualiza sozinha a cada ciclo do sync, com o estoque do mesmo ciclo.
- **Carro parado sem anúncio:** placa que saiu da oferta e continua no estoque ("esqueceram de republicar?").
- **Preço que não performa:** zero visualização, oferta bem abaixo do **Mínimo**, carro com muitos dias, Mínimo acima
  do **Compre por** — hoje invisíveis.
- **Carro no estoque e nunca anunciado:** hoje todo seminovo da Loja Aeroporto deve estar no Auto Avaliar; os que
  faltam (geralmente sem foto) ficam visíveis com os dias desde a entrada.
- **Anúncio sem Compre por:** 8 carros no ar hoje sem preço de compra imediata.
- **Memória de preço:** quantas republicações e quantas mudanças de Compre por/Mínimo cada placa teve.

---

## A tela de hoje (verificado no código — é o contrato que esta story não pode quebrar)

| Peça | Arquivo | Comportamento atual |
|---|---|---|
| Página | `src/app/conferencia-auto-avaliar/page.tsx` | Título "Conferência Auto Avaliar"; subtítulo "Suba o relatório de Veículos em Oferta e veja quem já vendeu, quem ainda está no estoque e quem não foi encontrado — sem gravar nada." |
| Componente | `src/components/conferencia-auto-avaliar/ConferenciaAutoAvaliar.tsx` | Dropzone que aceita **só `.xls`** (HTML disfarçado); aviso "Só leitura… Nada é gravado"; **4 cards clicáveis que filtram** (Total no arquivo, Vendidos, Em estoque, Não encontrados); tabela **Placa · Loja · Marca/Modelo · Status · Detalhe da venda** (valor, data, cliente, vendedor); aviso amarelo sobre "Não encontrado" |
| Núcleo puro | `src/lib/conferencia-auto-avaliar/classificar.ts` | `entradasDoParse` junta a loja alvo **e** as outras lojas do arquivo; `classificarConferencia`: achou em `vendas` → **Vendido** (prioridade); senão achou em `veiculos_atual` → **Em estoque**; senão → **Não encontrado** |
| I/O | `src/lib/conferencia-auto-avaliar/queries.ts` | Lê `vendas` e `veiculos_atual` por placa normalizada (variantes com hífen, em lotes). **Nenhuma escrita** |
| Parser | `src/lib/parsers/auto-avaliar-ofertas-xls.ts` | Mesmo parser da Story 2.2; `LOJA_ALVO = "NAVESA - GO/MATRIZ"`; `MAX_LINHAS_ARQUIVO = 2000` |
| Testes | `tests/conferencia-auto-avaliar.test.ts`, `tests/auto-avaliar-ofertas-xls.test.ts` | Precedência vendido > estoque > não encontrado, junção de lojas, resumo |

**Observações sobre a regra atual (registradas, não alteradas):** a classificação **não** filtra por Loja nem exclui
**Preparação**, e o "Vendido" casa qualquer venda da placa em `vendas`, sem olhar a data. Isso é o comportamento que o
Marcos usa hoje e **fica como está** (CA1). As regras novas desta story (Grupo E) seguem o glossário — Loja, nunca
Pátio; Preparação nunca entra. Se o Marcos quiser alinhar a regra antiga, é outra decisão (Q10).

### Não confundir com `/repasses/importar`
`/repasses/importar` **grava**: sincroniza valores só dos carros marcados para repasse (`canal='auto_avaliar'`) pela RPC
`sincronizar_repasse_arquivo_auto_avaliar` (Story 2.2) e trata **Sumido** (migration 062, ADR 0001). Esta story **não
toca** `repasses`, nem aquela tela, nem aquela RPC (CA14).

---

## Evidência das exportações novas (levantada em 16/12/2026 — não refazer)

Arquivos (somente leitura, **contêm dado pessoal — não entram no repo**): `Listagem de Anúncios 1797445835626.xlsx` e
`Resultados Gerenciais 1797446088954.xlsx`, Status=Todos + inclusão de 16/11 09:03 a 16/12 12:09.

### Estrutura
| Fato | Medido |
|---|---|
| Linhas | **1.592** em cada arquivo; **1.592 IDs em comum** (`Anúncio` = `ID da Avaliação`), 0 duplicado, **0 placa divergente** no join |
| Colunas Listagem (16) | Anúncio, Anunciante, Placa, Dias em Estoque, Quantidade, Status, Veículos, Inclusão, Inicial, Validade, Compra, Mínimo, Compre Por, Fipe, Web, AAV |
| Colunas Resultados (31) | além das do briefing: `Grupo (Anunciantes)`, `Ano Mod` (sempre vazio), `Em Aberto` (sempre `0`), `Tipo` (sempre vazio) |
| Formato | `.xlsx` de verdade (zip) — **diferente** do `.xls` HTML que a tela aceita hoje |
| Células | **todas texto**, inclusive números e datas (`"135000.00"`, `"16/12/2026 12:09"`) |
| Números | **ponto decimal** (`135000.00`) — **não** pt-BR; `parseValorBR` não serve sem adaptação |
| Status | Listagem `Em Oferta` × Resultados `Em oferta` → comparar sem caixa |
| Loja | Listagem `NAVESA - GO/MATRIZ` (1.493) e `NAVESA - GO/GWM` (99); Resultados = o mesmo **+ " (Goiania/GO)"** |
| Redundância | `Compra`, `Mínimo`, `Compre Por`, Status iguais nos dois arquivos em **1.592/1.592** |
| Constantes | `Quantidade` sempre 1; `Laudo` e `CRV` sempre "Não"; `R$ Custos` preenchido em 58 |
| Participantes que visualizaram | preenchido em **1.144** linhas (nome, cidade, e-mail, telefones de lojistas) — **dado pessoal** |
| Razão Social do Comprador | 11 linhas |
| Volume | 1.592 linhas em 30 dias — **já perto do teto `MAX_LINHAS_ARQUIVO = 2000`** do parser atual |

### Comportamento do portal
| Fato | Medido | Consequência |
|---|---|---|
| Republicação | 182 placas, 1.592 anúncios (1 a 18 por placa); **nunca** duas Em oferta ao mesmo tempo na mesma placa | Estado atual = **anúncio mais recente da placa** |
| Estado atual | **122 Em oferta · 55 Suspenso · 5 Vendido** (Em oferta: 116 Matriz + 6 GWM) | as **122** são o equivalente ao *Veículos em Oferta* (CA8) |
| A exportação antiga só "Em oferta" | 122 linhas, mesmo cabeçalho, IDs contidos na nova | prova da equivalência; vira fixture |
| Intervalo entre republicações | 364 no mesmo dia, 594 no dia seguinte, cauda até 9 dias | republicar é rotina |
| Suspensos recentes | **23 dos 55** têm o último anúncio de hoje/ontem | "saiu da oferta" precisa de **carência** (CA26) |
| Validade | o anúncio vive **~8–10 h** (vence às 09:00 ou 18:00) | "vence hoje" marcaria quase todos → **decidido: não é alerta** (Q3, coordenador) |
| `Dias em Estoque` | **constante** na placa entre republicações; ex.: 141 numa placa cujo 1º anúncio na janela tem 30 dias | contagem do portal, origem desconhecida → Q2 |
| Visualizações | por anúncio, **zera** a cada republicação (máx. 126) | "zero visualização" olha **janela por placa** (hoje: 7 anúncios atuais com 0, mas só **1 placa** com 0 em 7 dias) |
| **Mínimo > Compre por** | **0** placas em oferta hoje com Compre por > 0; **51 anúncios / 28 placas** no mês | Q8 resolvida (v3): os "8 em oferta" do briefing têm **Compre por = 0 (vazio)** — RBL8G06, RCJ3B79, CFY1J51, SCJ0A79, RWD8F40, RKF6F00, SCS1G95, RBQ0F30 → alerta próprio "Anúncio sem Compre por" (CA48) |
| Ofertas | 42 anúncios com oferta no mês; **0** atingiu o Mínimo; hoje 6 placas com oferta a **72%–92% do Mínimo** | alerta tem caso real |
| Vendidos | 5, todos com Razão Social do Comprador e **sem** maior oferta → saíram pelo **Compre por** | coerente com a mecânica |
| Dias | 39 placas Em oferta com > 90 dias; 50 com > 60 | volume: precisa de ordenação |
| Preço | 133 das 1.410 transições mudaram Mínimo ou Compre por; **88 placas** com ≥1 mudança | histórico tem conteúdo |
| `Compra` | < Compre por em 1.368; > em 145; igual em 28 | Marcos (v3): **provavelmente o custo do carro** — não assumido; verificação por placa na 2.3a (CA49). Atenção: a migration 024 já documenta "R$ Compra" como **distinto** de `valor_aquisicao` (é o `valor_compra_repasse`) |

---

## Outras peças do repo a reaproveitar

| Peça | Onde | Uso nesta story |
|---|---|---|
| Importação de avaliações AA | `src/lib/aa/parser-avaliacoes.ts`, `lotes-import.ts`; `aa_avaliacao` (060); `docs/arquitetura/relatorios-salvos.md §8` | Padrões: colunas **pelo cabeçalho**, sha256 = no-op, selo "importado em DD/MM HH:MM" (amarelo > 1 dia). A `origem='aa'` do `estoque_registrar_diff` é **dessa** importação — não desta |
| Presença / Sumido | `src/lib/repasses/presenca-arquivo-auto-avaliar.ts`, ADR `docs/adr/0001-*` | Princípio: **ausência na exportação não é conclusão**. O termo **Sumido não é reusado** |
| `sync-nbs` + `sync_log` | `scripts/sync-nbs/index.ts`, migration `041` | Blocos VEÍCULOS → VENDAS → custos → MARKUP → DIFF → FIPE, cada um em `try/catch` com `gravarSyncLog(fonte, …)`; `fonte` **sem CHECK** — `auto_avaliar` entra sem migration (o tipo TS da função ganha o valor) |
| Interessados (CRM) | `src/lib/repasses/interessados.ts`, `InteressadosCRM.tsx` | Precedente de contato de lojista no banco — conferir a RLS dele antes de desenhar a de contatos |
| Perfis | `auth_is_admin()` (059, branch `feat/acesso-por-perfil`, pendente) | Bloqueia a parte de contatos (2.3c) |

---

## Glossário — proposta para `GLOSSARY.md` (aplicar na 2.3a)

Termos existentes a respeitar: **Auto Avaliar** (nunca "AA" em tela), **Compre por**, **Mínimo**, **Loja**, **Pátio**,
**Preparação**, **Consignado**, **Sumido**, **Lojista**, **Dias em estoque**.

Novos (o `@pax-po` valida):
- **Anúncio** — uma publicação do veículo no **Auto Avaliar**, com número do portal. O mesmo veículo tem vários.
  _Evitar:_ avaliação (o portal chama a coluna de "ID da Avaliação"), oferta (para o anúncio).
- **Republicação** — **Anúncio** novo do mesmo veículo depois do anterior. _Evitar:_ renovação.
- **Situação no Auto Avaliar** — status do **Anúncio** mais recente da placa (Em oferta, Esperando aprovação, Pendente,
  Inativo, Suspenso, Vendido). _Evitar:_ status (sozinho).
- **Fora de oferta** — veículo cujo **Anúncio** mais recente está Suspenso ou Inativo há mais que a carência. **Não é
  Sumido.**
- **Dias no Auto Avaliar** — a coluna "Dias em Estoque" do portal. **Não é** o **Dias em estoque** (NBS) até a Q2.
- **Coleta** — uma leitura das duas exportações (automática ou por upload), com data e hora.
- **Não anunciado** — veículo no estoque da **Loja**, fora de **Preparação**, sem nenhum **Anúncio** na janela da
  exportação. **Não é** Fora de oferta (que teve anúncio e saiu) nem Sumido.

---

## User Story

**Como** Marcos (admin da mesa), **eu quero** que a Conferência Auto Avaliar se atualize sozinha junto com o estoque e
me mostre, além de quem já vendeu, como cada anúncio está performando, quem saiu da oferta e o histórico de preço de
cada placa, **para** agir no mesmo dia sem baixar relatório nem abrir o portal placa por placa — sem perder nada do que
a tela já me entrega hoje.

---

## Acceptance Criteria

### Grupo 0 — O que já existe continua igual (todas as fatias)

1. **CA1** — GIVEN o upload do `.xls` *Veículos em Oferta* como hoje WHEN conferido THEN classificação, resumo, cards,
   filtros, colunas e textos são **idênticos** aos atuais: `classificarConferencia` e `entradasDoParse` não mudam de
   regra, e `tests/conferencia-auto-avaliar.test.ts` passa **sem edição**.
2. **CA2** — GIVEN a tela evoluída WHEN aberta THEN os 4 cards (**Total, Vendidos, Em estoque, Não encontrados**) e a
   lista de **Vendidos** (os que podem sair do anúncio) continuam presentes, clicáveis e com o mesmo significado; nada
   que é usado hoje sai (regra da repaginada).
3. **CA3** — GIVEN qualquer mudança visual nesta tela WHEN proposta THEN só é implementada com **mockup aprovado pelo
   Marcos**, com tema escuro (regra do PR #70). As colunas e alertas novos entram **ao lado** do que existe, nunca no
   lugar.
4. **CA4** — GIVEN o upload do `.xls` antigo WHEN feito THEN continua **só leitura** (nada gravado), com o aviso atual.

### Grupo A — Leitura das exportações novas (2.3a)

5. **CA5** — GIVEN a *Listagem de Anúncios* e os *Resultados Gerenciais* WHEN o parser novo (puro, separado do da 2.2)
   lê os dois THEN devolve uma linha por **Anúncio**, unindo `Anúncio` = `ID da Avaliação`, com: nº, loja, placa,
   veículo (marca/modelo/versão/ano fab./km/cor), situação, inclusão, início, validade, Dias no Auto Avaliar, Compra,
   Mínimo, Compre por, Fipe, Web, AAV, qtde de ofertas, maior oferta, visualizações, lojas que visualizaram.
   *(Ajuste pós-QA da 2.3a: a **razão social do comprador** não é lida na 2.3a — fica para a **2.3c**, junto com o
   tratamento de dado de lojista/LGPD. A coluna "Participantes que visualizaram" continua descartada na leitura.)*
6. **CA6** — GIVEN as colunas WHEN localizadas THEN **pelo nome do cabeçalho**, sem acento/caixa/espaço extra, nunca
   pela posição; GIVEN coluna obrigatória ausente THEN erro tipado `COLUNA_OBRIGATORIA_AUSENTE` em pt-BR com o nome
   dela. GIVEN o arquivo WHEN identificado THEN o sistema descobre **pelo cabeçalho** se é Listagem, Resultados ou o
   `.xls` antigo.
7. **CA7** — GIVEN dinheiro em texto com ponto decimal (`"135000.00"`) ou vazio THEN número ou `null`; **vazio e 0
   viram ausência** para Mínimo, Compre por, Fipe, Web, AAV e maior oferta; `Qtde Ofertas = 0` é zero real. Datas
   (`dd/mm/aaaa hh:mm`; `dd/mm/aaaa` + `h:mm:ss`) em **America/Sao_Paulo**; situação comparada sem caixa; loja
   comparada sem o sufixo " (Goiania/GO)". Teto de linhas **acima de 2.000** (sugestão: 20.000) com erro
   `ARQUIVO_GRANDE_DEMAIS` além disso.
8. **CA8** — **Equivalência com a conferência de hoje.** GIVEN as exportações novas WHEN alimentam a conferência THEN o
   universo de entrada de `classificarConferencia` é **uma entrada por placa cujo Anúncio mais recente está Em
   oferta** (de todas as lojas) — o mesmo universo do *Veículos em Oferta*. GIVEN a fixture real THEN esse universo
   tem **122 placas**, e são as mesmas 122 da exportação antiga só "Em oferta".
9. **CA9** — GIVEN a coluna *Participantes que visualizaram* WHEN o parser roda nas fatias 2.3a e 2.3b THEN é
   **descartada na leitura** (não chega ao estado da tela, ao banco, ao log, ao export). Só a 2.3c a trata (Grupo H).
10. **CA10** — GIVEN só um dos dois arquivos WHEN enviado THEN a tela diz qual falta e funciona com o que tem (Listagem
    sozinha: situação e preços; Resultados sozinho: visualizações e ofertas), marcada como **parcial** (Q12).

### Grupo B — Upload manual das exportações novas (2.3a)

11. **CA11** — GIVEN a Conferência WHEN o usuário solta arquivos no dropzone THEN ele aceita **o `.xls` antigo ou as
    duas `.xlsx` novas** (em qualquer ordem); com as novas, a tela mostra a conferência de sempre **mais** as colunas,
    alertas e grupos novos.
12. **CA12** — GIVEN uma exportação filtrada por um só status (ex.: a antiga só "Em oferta") WHEN enviada THEN aviso
    "esta exportação tem só a situação Em oferta — quem saiu da oferta não aparece" e os grupos que dependem de
    Suspenso/Vendido ficam vazios **com o motivo escrito**, nunca como "nenhum problema".

### Grupo C — Persistência e coleta (2.3b — decisão de Aria/Dara)

> A tela hoje não grava nada. **Três coisas exigem guardar dado:** (1) a coleta automática — o robô roda no servidor e
> a tela precisa ler o resultado; (2) histórico de preço além dos 30 dias da exportação; (3) contatos de lojistas.
> "Saiu da oferta" e o histórico **dentro de 30 dias** **não** exigem: saem da própria exportação (ela traz Suspensos e
> todos os anúncios da janela). A forma de guardar é decisão do `@aria-architect` + `@dara-data-engineer`; ver
> "Trade-off de persistência". Os critérios abaixo valem para qualquer opção.

13. **CA13** — GIVEN uma coleta gravada (automática ou upload) WHEN a Conferência é aberta THEN a tela já mostra a
    **última coleta**, sem upload, com **"Última atualização: DD/MM HH:MM (automática | manual)"**; GIVEN a última
    coleta com mais de 1 ciclo de atraso ou a última automática com erro THEN o selo fica amarelo/vermelho e diz o motivo
    (padrão "AA importado em", `relatorios-salvos.md` R7).
14. **CA14** — GIVEN qualquer gravação desta story THEN **nenhuma** escrita em `repasses`, `repasse_gastos`, `veiculos`,
    `vendas`, `aa_avaliacao`, `mesa_*`, `relatorio_*`; a RPC e a tela `/repasses/importar` não são tocadas.
15. **CA15** — GIVEN a mesma coleta gravada duas vezes THEN a segunda é inofensiva (idempotência por nº de anúncio e/ou
    hash do conteúdo).
16. **CA16** — GIVEN um anúncio que **não veio** numa coleta THEN nada sobre ele é alterado nem concluído (ausência não é
    afirmação — ADR 0001). GIVEN uma placa que saiu da janela de 30 dias THEN mantém a última situação conhecida com
    "visto pela última vez em …".
17. **CA17** — GIVEN o upload manual das exportações novas WHEN a persistência existir THEN o usuário escolhe
    **"Só conferir"** (como hoje, nada gravado) ou **"Conferir e salvar como coleta"**, com resumo antes de gravar
    (anúncios lidos, novos, com mudança, período coberto). Default: "Só conferir" — preserva o contrato "nada é
    gravado" de quem usa a tela hoje (Q13).
18. **CA18** — GIVEN tabelas novas WHEN criadas THEN `anon` não tem acesso (GRANT/RLS conferidos), e o vendedor não lê
    nada desta tela depois da 059 em produção.

### Grupo D — Colunas novas e alertas de desempenho (2.3a)

19. **CA19** — GIVEN as exportações novas WHEN conferidas THEN a tabela ganha (por placa, a partir do Anúncio mais
    recente): **Situação no Auto Avaliar**, Dias no Auto Avaliar, validade, Mínimo, Compre por, Fipe, Web, AAV,
    visualizações (anúncio atual e soma na janela), lojas que visualizaram, qtde de ofertas, maior oferta (com % do
    Mínimo), nº de Republicações e os selos de alerta. "Compra" só aparece como "Compra (portal)", sem regra, até a
    verificação da CA49 ser aceita pelo Marcos.
20. **CA20** — **Sem visualização:** GIVEN placa Em oferta cuja soma de visualizações nos últimos **N dias** (default 7,
    Q5) é 0 THEN selo "Sem visualização em N dias". Nunca dispara pelo anúncio do dia sozinho.
21. **CA21** — **Muitos dias:** GIVEN Dias no Auto Avaliar > 90 THEN selo "> 90 dias", e a tabela ordena por dias.
22. **CA22** — **Mínimo acima do Compre por:** GIVEN anúncio atual com Compre por **> 0** e Mínimo > Compre por THEN
    selo vermelho (regra: Mínimo ≤ Compre por). GIVEN Compre por vazio ou 0 THEN este selo **não** dispara (vale a CA48).
23. **CA23** — **Oferta × Mínimo:** GIVEN maior oferta < Mínimo THEN selo "Oferta a X% do Mínimo"; GIVEN maior oferta ≥
    Mínimo THEN selo positivo "Oferta atingiu o Mínimo".
24. **CA24** — **Aguardando o portal:** GIVEN situação Pendente ou Esperando aprovação THEN selo "Aguardando aprovação
    no Auto Avaliar" com há quanto tempo.
25. **CA25** — **Validade:** coluna **só informativa**, sem selo e sem alerta — decisão do coordenador (Q3): o anúncio
    dura ~8–10 h, "vence hoje" não é alerta. GIVEN qualquer anúncio THEN nenhum selo/alerta usa a validade.
    Alertas são **funções puras** com o "agora" como parâmetro e teste de fronteira (90 × 91 dias; carência exata).
48. **CA48** — **Anúncio sem Compre por** (v3, Q8): GIVEN placa cujo Anúncio mais recente está **Em oferta** com
    Compre por vazio ou 0 THEN selo vermelho "Anúncio sem Compre por" (o carro está no ar sem preço de venda imediata).
    GIVEN a fixture real THEN as 8 placas RBL8G06, RCJ3B79, CFY1J51, SCJ0A79, RWD8F40, RKF6F00, SCS1G95, RBQ0F30
    recebem o selo e **nenhuma** delas recebe o selo da CA22. (Coerente com CA7: 0 vira ausência; a ausência é o alerta.)

### Grupo E — Saiu da oferta e cruzamentos novos com o NBS (2.3a)

26. **CA26** — **Fora de oferta:** GIVEN placa cujo Anúncio mais recente está Suspenso ou Inativo há mais que a
    **carência** (default **2 dias úteis**, Q4) THEN ela entra num **grupo novo** "Fora de oferta" (card novo, ao lado
    dos 4 atuais). Dentro da carência: "Suspenso — aguardando republicação", sem alerta. (Evidência: 23 dos 55.)
27. **CA27** — **Fora de oferta e ainda no estoque:** GIVEN placa Fora de oferta presente no estoque do NBS
    (`veiculos_atual`), filtrado por **Loja** (nunca Pátio), **sem Preparação** THEN alerta "Fora de oferta e ainda no
    estoque — republicar?". Consignado entra com selo.
28. **CA28** — **Vendido no Auto Avaliar × NBS:** GIVEN placa com situação Vendido no Auto Avaliar THEN mostra "Venda
    registrada no NBS em DD/MM" ou "Vendido no Auto Avaliar, sem venda no NBS ainda" (amarelo após a carência da Q6).
29. **CA29** — **Vendido no NBS e ainda no ar:** já é o card **Vendidos** de hoje (CA2) — não é duplicado. A única
    adição é, para placas Em oferta, o selo da situação no Auto Avaliar ao lado.
30. **CA30** — GIVEN o mapeamento Anunciante do portal → **Loja** do NBS (`cod_empresa`) WHEN usado nos cruzamentos
    novos THEN vem de configuração explícita revisável, nunca de inferência por texto; Anunciante sem mapeamento →
    cruzamento daquela loja pulado com **aviso visível** (lição do R3 da 2.2).
31. **CA31** — GIVEN os cruzamentos WHEN exibidos THEN a tela mostra **as duas idades** ("estoque NBS de DD/MM HH:MM" e
    "Auto Avaliar de DD/MM HH:MM") e avisa se distam mais de 1 ciclo do sync (no upload manual isso é comum; com a
    coleta automática da 2.3b, as duas são do mesmo ciclo).
32. **CA32** — **No estoque e não anunciado** (obrigatório na 2.3a — Q7: hoje **todo** seminovo da Loja Aeroporto deve
    estar anunciado): GIVEN placa em `veiculos_atual` da **Loja** Aeroporto (`cod_empresa = 2`, nunca Pátio),
    **fora de Preparação** (`patio_eh_preparacao = false`), WHEN ela **não tem nenhum Anúncio** na janela da exportação
    (casamento por placa normalizada contra **todos** os Anunciantes) THEN alerta "No estoque e não anunciado" com
    **dias desde a entrada** (`data_entrada`, America/Sao_Paulo) e ordenação por esses dias (maior primeiro).
    GIVEN o texto do alerta THEN sugere a causa sem afirmar: "Sem foto? Confira antes de publicar." — nunca "sem foto"
    como fato (não há dado de foto). Consignado entra com selo. Placa com anúncio na janela que está Suspenso/Inativo
    **não** entra aqui — é CA26/CA27 (os dois grupos são mutuamente exclusivos). GIVEN só o `.xls` antigo (só Em oferta)
    THEN o grupo fica vazio com o motivo escrito (CA12). GIVEN a fixture THEN teste com placa de Aeroporto sem anúncio
    (entra), da mesma placa em Preparação (não entra), de outra Loja (não entra) e com anúncio Suspenso (vai para CA27).
49. **CA49** — **Verificação de "Compra" × custo** (v3, Q1 — **antes** de qualquer regra com Compra): GIVEN a
    Listagem real e o estoque do navesa-mesa WHEN a função pura de verificação compara, por placa normalizada, o
    `Compra` do Anúncio mais recente com `valor_aquisicao`, `custo_total` (`veiculos_atual`) e
    `repasses.valor_compra_repasse` (quando existir) THEN produz, para cada um dos três, um relatório com: placas
    comparadas, sem par, **iguais ao centavo**, dentro de ±1% e fora, mais as 10 maiores divergências. O resultado
    (números, sem dado pessoal) é registrado nesta story numa seção "Verificação de Compra". **Nenhuma regra, alerta
    ou rótulo de "custo"** usa Compra nesta story; a adoção vira decisão do Marcos com base na taxa medida. (Nota: a
    migration 024 e a 2.2 — 57/57 — indicam que "R$ Compra" = `valor_compra_repasse`, **distinto** de
    `valor_aquisicao`; a verificação confirma ou derruba isso.)

### Grupo F — Histórico de preço por placa (30 dias na 2.3a; além disso na 2.3b se a persistência acumular)

33. **CA33** — GIVEN uma placa WHEN o usuário abre o detalhe THEN vê a linha do tempo dos anúncios: nº, inclusão,
    validade, situação, Mínimo, Compre por, visualizações, ofertas, maior oferta — com destaque nas transições em que
    Mínimo ou Compre por mudou (de → para, R$ e %).
34. **CA34** — GIVEN a tabela THEN tem "Republicações" e "Mudanças de preço"; GIVEN a fixture real THEN 88 placas com ≥1
    mudança e 133 transições com mudança em 1.410.
35. **CA35** — GIVEN a persistência acumulando (opção B do trade-off) THEN o histórico **passa dos 30 dias** da
    exportação; senão, a tela diz "histórico dos últimos 30 dias" explicitamente.

### Grupo G — Coleta automática como etapa do `sync-nbs` (2.3b)

36. **CA36** — GIVEN a tarefa `NavesaMesa-SyncNBS` (`npm run sync-nbs`, a cada 2 h, 24 h/dia) WHEN roda **dentro da
    janela da CA40** THEN um bloco
    novo **AUTO AVALIAR** executa **depois de VEÍCULOS e VENDAS** e **antes** dos cruzamentos/diffs: login no portal,
    filtro Status=Todos + inclusão nos últimos 30 dias, download das duas exportações, gravação pela **mesma função**
    do upload "Conferir e salvar" (um só caminho de gravação, origem `automatica`).
37. **CA37** — GIVEN qualquer falha no bloco (login, layout, download, parse, timeout — sugestão 5 min) THEN **não
    derruba o sync** (os outros blocos seguem, como MARKUP/FIPE hoje), grava `sync_log` com `fonte='auto_avaliar'`,
    `status='erro'` e mensagem **sem segredo**, e a Conferência mostra o erro no selo (CA13). GIVEN 2 falhas seguidas
    THEN alerta ao Marcos (canal: Q11).
38. **CA38** — GIVEN a credencial THEN vem de arquivo de segredo **fora do repo** no servidor (padrão do
    `.env.nbs-sync.local`), nunca em log, `sync_log`, screenshot ou exceção; flags `--sem-auto-avaliar`,
    `--somente-auto-avaliar` e `--dry-run`, como os flags atuais.
39. **CA39** — GIVEN a mecânica THEN a escolha **endpoint interno de exportação × Playwright** é do `@aria-architect`
    (spike, ADR) e o bloco é **agnóstico de SO** (servidor atual Windows 172.16.0.92, compartilhado; migração planejada
    para Ubuntu): nada de caminho `C:\` nem dependência só de Windows.
40. **CA40** — **Janela 08:00–18:00** (decisão do Marcos, Q15): GIVEN um ciclo do sync que começa entre 08:00 e 18:00
    (America/Sao_Paulo, inclusive nas duas pontas) THEN o bloco AUTO AVALIAR roda; GIVEN um ciclo fora dela THEN o bloco
    pula registrando "pulado (fora da janela)" em `sync_log` — o resto do sync segue 24 h. A janela é configurável
    (default 08:00–18:00); teste de fronteira 07:59 × 08:00 e 18:00 × 18:01. A CA13 conta o atraso só dentro da janela
    (coleta das 18:00 não fica amarela à noite).
41. **CA41** — GIVEN mais de 5.000 anúncios na janela (limite do portal; hoje 1.592) THEN o bloco tenta dividir em duas
    janelas de 15 dias; se ainda falhar, erro visível.

### Grupo H — Contatos de lojistas (2.3c — só com 059 em produção)

42. **CA42** — GIVEN *Participantes que visualizaram* WHEN gravado THEN em tabela **separada**, RLS **admin-only**
    (`auth_is_admin()`), nunca visível a vendedor, nunca exportado por padrão, nunca enviado a serviço externo (inclui
    Chat IA/cérebro).
43. **CA43** — GIVEN vendedor ou `anon` WHEN consultam a tabela direto pela API THEN 0 linhas (teste com os dois
    perfis; precedentes: `veiculos_atual` SECURITY DEFINER e migration 026).
44. **CA44** — GIVEN o dado pessoal THEN retenção (Q9) e finalidade (Q14) registradas aqui antes do merge.

### Grupo I — Qualidade (todas as fatias)

45. **CA45** — Parser, equivalência (CA8), alertas e agrupamento por placa são **funções puras** com teste.
46. **CA46** — Fixtures em `tests/fixtures/` **ofuscadas** (placas, valores, nomes, participantes trocados), preservando
    cabeçalhos e formatos (texto com ponto decimal, datas, caixa do Status, sufixo da Loja) e cobrindo: placa com várias
    republicações e mudança de preço, Vendido, Suspenso dentro e fora da carência, Mínimo > Compre por (com Compre por
    > 0), Em oferta com Compre por = 0 e vazio, oferta abaixo do Mínimo, anúncio sem par no outro arquivo, placa de
    estoque Aeroporto sem anúncio (e a mesma em Preparação / em outra Loja).
47. **CA47** — Sem regressão em `/repasses`, `/repasses/importar`, importação de avaliações AA, Mesa e blocos existentes
    do `sync-nbs`; nenhum teste existente editado.

---

## Verificação de Compra (CA49 — medido em 16/12/2026 pelo Dex, 2.3a)

> Função pura `verificarCompra` (`src/lib/conferencia-auto-avaliar/verificar-compra.ts`), rodada **somente leitura**
> com a Listagem real (`Listagem de Anúncios 1797445835626.xlsx`, Compra do **Anúncio mais recente** de cada uma das
> 182 placas) contra o banco de produção no mesmo dia. Placa = estoque da empresa (sem dado pessoal).
> **Nenhuma regra, alerta ou rótulo de custo usa Compra** — a tela mostra só "Compra (portal)" no histórico.

| Referência | Placas com Compra | Comparadas | Sem par | Iguais ao centavo | Dentro de ±1% | Fora de ±1% |
|---|---|---|---|---|---|---|
| `veiculos_atual.valor_aquisicao` | 182 | 145 | 37 | **81 (55,9%)** | 0 | 64 |
| `veiculos_atual.custo_total` | 182 | 145 | 37 | **0** | 0 | 145 |
| `repasses.valor_compra_repasse` | 182 | **0** | 182 | — | — | — |
| *(extra)* `valor_aquisicao − valoriza` | 182 | 145 | 37 | **139 (95,9%)** | 0 | 6 |

- **Sem par (37):** placas da janela de 30 dias que não estão mais no estoque atual (vendidas/fora).
- **`repasses.valor_compra_repasse`:** a coluna está **vazia nas 68 linhas** de `repasses` (54 delas são placas da
  Listagem) — não há com o que comparar hoje.
- **10 maiores divergências × `valor_aquisicao`** (Compra − referência): PLY2G53 −30.000 (−22,2%) · RCH5E98 −30.000
  (−15,0%) · SDA4H30 −30.000 (−20,7%) · SDD5E10 −30.000 (−13,6%) · SDK8E98 −30.000 (−14,6%) · SDN8D26 −30.000
  (−14,0%) · QKM6A74 −25.000 (−11,1%) · RCK0I40 −25.000 (−17,9%) · SCE9H59 −25.000 (−11,9%) · SDG3H47 −25.000
  (−14,1%). Valores redondos, sempre Compra **menor** — padrão de bônus, não de erro.
- **10 maiores divergências × `custo_total`:** PMK6A00 −139.053,54 (−61,8%) · SDK1F50 −127.809,74 (−24,7%) · SDC8F10
  −88.572,94 (−22,2%) · SCY0J60 −77.757,16 (−23,4%) · RCC3C32 −71.844,71 (−25,5%) · SCI1J60 −68.686,16 (−19,1%) ·
  RCH1C80 −58.318,00 (−17,8%) · RCK2I20 −51.177,85 (−50,6%) · RKF6F00 −50.016,62 (−16,7%) · SCG9E90 −49.461,23
  (−19,4%). Compra nunca bate com o custo total.
- **Achado (medição extra, não pedida pela CA):** Compra = `valor_aquisicao − valoriza` ao centavo em **139/145**
  (Loja 86 GWM: 46/46; Loja 2 Aeroporto: 87/93). Ou seja, "Compra" do portal se comporta como o **Valor avaliado**
  (glossário: Valoriza = aquisição − Valor avaliado), não como o custo. As 6 que divergem: +20.000 (+23,0%),
  −16.000 (−6,5%), −9.708,74 (−5,3%), +5.000 (+4,3%), −5.000 (−4,2%), +5.000 (+3,6%).
- **Conclusão para o Marcos decidir:** "Compra" **não** é o custo do carro (0/145 com `custo_total`). É, em 96% dos
  casos, o valor de aquisição líquido do Valoriza. A adoção em regra continua fora desta story.

## Pendência — selo de Consignado (CA27, CA32, E14) — adiado, aguarda o Marcos

- A 2.3a **não** mostra o selo "Consignado" nos grupos "Fora de oferta" e "No estoque e não anunciado".
- Motivo: o estoque (`veiculos` / `veiculos_atual`) **não tem marcação de consignado**. Conferido em 16/12/2026:
  `descricao_situacao` vem nula nas 1.081 linhas de `veiculos_atual`. A marcação existe só em `vendas` (migration
  042), ou seja, só depois que o carro é vendido — não serve para carro em estoque.
- Os carros consignados entram normalmente nos grupos, sem selo. Nada é escondido.
- **Decisão do Marcos:** (a) aceitar sem selo; ou (b) trazer a marcação de consignado para o estoque no sync do NBS
  (precisa do `@dara-data-engineer` para a coluna e de confirmar de onde vem no NBS) e ligar o selo numa fatia seguinte.

---

## Trade-off de persistência (para `@aria-architect` + `@dara-data-engineer` decidirem)

| Opção | O que guarda | Ganha | Perde / custa |
|---|---|---|---|
| **0 — Nada (como hoje)** | — | Zero migration; contrato "nada é gravado" intacto | **Inviabiliza a coleta automática** (o robô não tem onde deixar o resultado); histórico limitado a 30 dias; nada de contatos |
| **A — Só a última coleta** (substitui a cada ciclo; tabela de anúncios da janela ou o arquivo bruto no Storage) | 1 coleta | Simples; habilita a coleta automática; "saiu da oferta" e histórico de 30 dias continuam saindo da própria exportação; volume fixo (~1.600 linhas) | Histórico **nunca** passa de 30 dias; não dá para responder "como estava semana passada"; arquivo bruto no Storage carrega os **participantes** (LGPD) se não for limpo antes |
| **B — Acumular por anúncio + eventos de mudança** (upsert por nº do anúncio; evento quando situação/preço/visualizações mudam) | todo anúncio já visto | Histórico ilimitado; "visto pela última vez"; base para indicadores (tempo médio até vender, efeito de baixar preço) | Mais DDL e lógica de evento; ~1.600 anúncios/mês + eventos (com coleta a cada 2 h, visualizações mudam muito → definir quais campos geram evento); retenção a decidir |

**Recomendação do River (não vinculante):** **B**, com evento só para mudança de **situação e preço** (visualizações e
ofertas guardam só o último valor por anúncio). É o que entrega o pedido "histórico de preço por placa" de verdade, e o
custo extra sobre A é pequeno quando feito junto com a coleta automática. A 2.3a **não depende** dessa decisão.

---

## Scope

### IN
1. Parser puro das duas exportações `.xlsx` + identificação do arquivo pelo cabeçalho.
2. Dropzone da Conferência aceitando o `.xls` antigo **ou** as duas `.xlsx` novas.
3. Universo equivalente ao *Veículos em Oferta* alimentando `classificarConferencia` sem mudar a regra (CA8).
4. Colunas e alertas de desempenho (inclui **Anúncio sem Compre por**, CA48); grupo **Fora de oferta**; cruzamentos
   novos com o NBS (CA27, CA28, **CA32 No estoque e não anunciado**, obrigatório).
4b. **Verificação de "Compra" × custo** por placa, com taxa de acerto registrada na story (CA49) — só medição.
5. Histórico de preço por placa (30 dias na 2.3a; ilimitado com persistência B).
6. Persistência (opção decidida por Aria/Dara) + bloco AUTO AVALIAR no `sync-nbs` + selo de última atualização.
7. Contatos de lojistas admin-only (2.3c, condicionada à 059).
8. Entradas novas no `GLOSSARY.md`.

### OUT (não vai ser feito agora)
- **Mudar a regra atual** de Vendido / Em estoque / Não encontrado (inclui filtro de Loja/Preparação na regra antiga) — Q10.
- **Remover** qualquer card, coluna, filtro ou o upload do `.xls` antigo.
- **Criar aba/rota nova** — tudo dentro de `/conferencia-auto-avaliar` (renomear título só se o Marcos pedir, Q16).
- **Tocar `/repasses/importar`**, a RPC da 2.2, `repasses` ou o tratamento de **Sumido**.
- **Ações no portal** (suspender, republicar, mudar preço, responder oferta). A coleta é só leitura.
- **API Bint.**
- **Lances detalhados** além de qtde e maior oferta.
- **Usar "Compra"** em regra, alerta ou rótulo de custo (só depois da CA49 + decisão do Marcos) e **usar Dias no Auto
  Avaliar como Dias em estoque** (Q2).
- **Alerta de validade / "vence hoje"** (decisão do coordenador, Q3).
- **Dado de foto** do veículo — o alerta da CA32 só sugere "sem foto?".
- **Ponte com a Mesa** (preço decidido × publicado) — outra story.
- **Notificação** de alertas de negócio (só falha da coleta é alertada).

---

## Dependências

### Stories / entregas
- **Conferência Auto Avaliar** (código atual, acima) — base desta story.
- **Story 2.2** + Fatia 3b (Sumido, 062, ADR 0001) — princípios e o que não tocar.
- **Importação de avaliações AA** (`src/lib/aa/`, `relatorios-salvos.md §8`) — padrões de hash e selo.
- **`sync-nbs`** + `sync_log` (041) + tarefa `NavesaMesa-SyncNBS` no servidor — hospedeiro da 2.3b.
- **059 / `auth_is_admin()`** (pendente) — bloqueia a 2.3c e a restrição a vendedor (CA18).

### Agentes / handoffs
- **`@pax-po`** — GO/NO-GO; glossário.
- **`@aria-architect`** — spike da coleta (endpoint × Playwright, sessão, detecção de mudança de layout, servidor
  compartilhado) + **decisão de persistência** (trade-off acima) → ADR. Pode começar em paralelo à 2.3a.
- **`@dara-data-engineer`** — DDL da opção escolhida, índices por placa normalizada, RLS, GRANTs, retenção.
- **`@uma-ux`** — mockup da **evolução** da tela (cards novos ao lado dos 4, colunas, selos, detalhe com linha do
  tempo), tema escuro, aprovado pelo Marcos antes do Dex.
- **`@dex-dev`**, **`@quinn-qa`** (foco: CA1, CA8, CA9, CA14, CA38, CA43), **`@gage-devops`** (PR + deploy do bloco no
  servidor, cópia `navesa-mesa-sync-automatico`, arquivo de segredo).

### Recursos externos
- Credencial do Marcos no portal (sem captcha/2FA, segundo ele), em arquivo de segredo no servidor.
- Disponibilidade do portal; limite de 5.000 anúncios por exportação.
- Se Playwright: navegador headless no servidor (Windows hoje, Ubuntu depois).
- Arquivos reais no Desktop do Marcos — fonte para fixtures ofuscadas, **nunca commitados**.

---

## Risk / Edge cases

### Riscos
- **R1 — Regressão na tela de uso real** ⚠️ ALTO. A Conferência é usada toda semana. **Mitigação:** CA1–CA4, teste
  atual sem edição, equivalência provada (CA8), mockup aprovado.
- **R2 — Portal muda layout/exportação** ⚠️ ALTO (2.3b). **Mitigação:** spike prefere endpoint; cabeçalho validado
  (CA6) vira erro visível, nunca dado errado; falha não derruba o sync (CA37); upload manual continua.
- **R3 — Credencial pessoal do Marcos num robô** ⚠️ ALTO (2.3b). Tudo sai no nome dele; troca de senha para a coleta;
  vazamento expõe o acesso dele. **Mitigação:** CA38; robô só leitura; Q15 (usuário só de consulta); runbook de troca.
- **R4 — LGPD: contatos de lojistas** ⚠️ ALTO. **Mitigação:** descarte na leitura até a 2.3c (CA9); tabela separada
  admin-only, retenção e finalidade (CA42–CA44); arquivo bruto no Storage (opção A) só sem a coluna.
- **R5 — Servidor compartilhado e migração para Ubuntu** ⚠️ MÉDIO. **Mitigação:** timeout, navegador fechado em
  `finally`, nada específico de Windows (CA39), segredo legível só pelo usuário do serviço.
- **R6 — 12 logins/dia com o usuário do Marcos** ⚠️ MÉDIO — pode derrubar a sessão dele no navegador ou parecer abuso.
  **Mitigação:** spike verifica sessão única/reuso de cookie; janela de horário (Q15/CA40).
- **R7 — "Fora de oferta" falso positivo** ⚠️ MÉDIO — suspender é o passo normal entre anúncios. **Mitigação:** carência
  (CA26), medida (23/55).
- **R8 — Cruzamento com dados de momentos diferentes** ⚠️ MÉDIO (upload manual). **Mitigação:** CA31; resolvido pela
  coleta automática.
- **R9 — Parser antigo no limite** ⚠️ BAIXO — 1.592 linhas contra `MAX_LINHAS_ARQUIVO = 2000`; o parser novo tem teto
  próprio (CA7) e o antigo não é alterado.
- **R10 — Divergência briefing × medição** ✅ RESOLVIDO (v3) — os "8" eram Compre por = 0; CA48 + CA22 com Compre por > 0.
- **R11 — "Compra" mal interpretado como custo** ⚠️ MÉDIO — o Marcos acha que é o custo; a 024 diz que é o custo-base
  do repasse, distinto de `valor_aquisicao`. Usar errado contamina margem (regra centavo-perfect). **Mitigação:** CA49
  mede antes; nada usa Compra em regra nesta story.
- **R12 — "No estoque e não anunciado" com falso positivo** ⚠️ MÉDIO — carro recém-entrado (dias de foto/preparo
  fora do pátio Preparação), placa com hífen/formato diferente, carro anunciado há > 30 dias sem republicar.
  **Mitigação:** placa normalizada (mesma regra da `queries.ts`); dias desde a entrada visíveis e ordenados; texto
  sugere a causa sem afirmar; exclusão de Preparação.

### Edge cases
1. **E1** — Dois anúncios da placa no mesmo minuto → desempate pelo maior nº de anúncio.
2. **E2** — Anúncio só em um dos arquivos → coleta parcial, campos faltantes vazios (CA10).
3. **E3** — Anúncio muda de situação entre coletas → atualiza (e gera evento na opção B).
4. **E4** — Placa sai da janela de 30 dias → mantém última situação (CA16).
5. **E5** — Placa vazia/inválida (não ocorreu) → fica fora do agrupamento, listada num aviso.
6. **E6** — Exportação filtrada por um status → aviso e grupos vazios com motivo (CA12).
7. **E7** — Situação desconhecida → aceita como "desconhecida" + aviso.
8. **E8** — Carro transferido Matriz → GWM e republicado → mesma placa; Loja = do anúncio mais recente.
9. **E9** — Vendido no Auto Avaliar e republicado depois (venda desfeita) → estado segue o anúncio mais recente.
10. **E10** — Duas Listagens e nenhum Resultados → identificado pelo cabeçalho; "faltou os Resultados Gerenciais".
11. **E11** — Upload manual durante a coleta automática → idempotente por nº de anúncio; a mais recente vence.
12. **E12** — `.xls` antigo e `.xlsx` novos no mesmo drop → recusa com mensagem "suba um tipo por vez".
13. **E13** — Placa Em oferta no Auto Avaliar e Vendida no NBS → card **Vendidos** de hoje (CA29), sem duplicar.
14. **E14** — Consignado → entra com selo; Preparação → fora dos cruzamentos novos.
15. **E15** — Duplo clique em "Conferir e salvar" → botão trava; segunda chamada inofensiva.

---

## Perguntas abertas (para o Marcos, salvo indicação)

| # | Pergunta | Default enquanto não responde | Bloqueia |
|---|---|---|---|
| Q1 | ✅ **Respondida (16/12):** "provavelmente é o custo do carro" — **não assumido**; verificação por placa na 2.3a (CA49) e só depois decidir uso em regra | "Compra (portal)", sem regra | uso em regra (fora desta story) |
| Q2 | **"Dias em Estoque"** do portal conta desde quando? (constante entre republicações; 141 numa placa com 1º anúncio na janela há 30 dias) | "Dias no Auto Avaliar"; alerta > 90 usa ele | nada |
| Q3 | ✅ **Respondida (16/12, coordenador):** "vence hoje" **não** é alerta; validade fica só como coluna informativa (CA25) | — | nada |
| Q4 | Carência do **Fora de oferta**: 2 dias úteis? | 2 dias úteis | nada |
| Q5 | Janela do **sem visualização**: 7 dias? | 7 dias | nada |
| Q6 | Carência de "Vendido no Auto Avaliar sem venda no NBS" | 3 dias úteis | nada |
| Q7 | ✅ **Respondida (16/12):** sim — hoje **todos** os seminovos da Loja Aeroporto devem estar anunciados; os que faltam costumam ser por falta de foto → CA32 obrigatória na 2.3a | — | nada |
| Q8 | ✅ **Respondida (16/12):** os 8 têm **Compre por = 0 (vazio)** (RBL8G06, RCJ3B79, CFY1J51, SCJ0A79, RWD8F40, RKF6F00, SCS1G95, RBQ0F30) → CA48; CA22 só com Compre por > 0 | — | nada |
| Q9 | **Retenção**: anúncios/eventos para sempre? contatos por quanto tempo? | anúncios: indefinido; contatos: 90 dias | 2.3c |
| Q10 | Quer alinhar a regra **antiga** (Vendido/Em estoque/Não encontrado) ao glossário — filtrar por Loja, tirar Preparação, olhar data da venda? | Não muda (CA1) | nada |
| Q11 | **Canal do alerta** de falha da coleta: selo na tela, e-mail ou cérebro? | selo + `sync_log` | parte de CA37 |
| Q12 | Upload aceita só um dos dois arquivos (parcial)? | aceita, marcado parcial | nada |
| Q13 | Upload manual das novas: default "Só conferir" ou "Conferir e salvar"? | "Só conferir" | nada |
| Q14 | **Finalidade** de guardar contatos de lojistas (prospecção? CRM de interessados?) | não guarda | 2.3c |
| Q15 | ✅ **Janela respondida (16/12):** robô só **08:00–18:00**, nos ciclos de 2 h do sync que caírem nela (CA40). **Ainda aberta:** dá para pedir ao Auto Avaliar um **usuário só de consulta**? | credencial do Marcos (R3) | nada |
| Q16 | Mudar o título/subtítulo da tela (hoje diz "Suba o relatório… sem gravar nada")? | mantém, ajustando só o necessário no mockup | nada |
| Q17 (Aria) | Endpoint interno × Playwright; sessão reaproveitável; opção de persistência 0/A/B | — | **2.3b** |

---

## Fatiamento (recomendação)

> Achado que muda a ordem: como a exportação nova já traz **todas** as situações e **todos** os anúncios de 30 dias,
> "saiu da oferta", cruzamentos e histórico de 30 dias **saem do arquivo, sem gravar nada** — dá para entregar o maior
> valor mantendo a tela 100% leitura, sem migration e sem esperar o spike do robô.

| Fatia | Entrega | CAs | Tamanho | Pronto quando |
|---|---|---|---|---|
| **2.3a — Upload das exportações novas, ainda só leitura** | Parser novo; dropzone aceita `.xls` antigo ou as duas `.xlsx`; equivalência (122 placas); colunas e alertas; Fora de oferta; cruzamentos novos; histórico de 30 dias; glossário | CA1–CA12, CA19–CA34, CA45–CA49 | **L** | `.xls` antigo dá resultado idêntico ao de hoje; as `.xlsx` reais dão 182/122/55/5, as mesmas 122 do *Veículos em Oferta*; as 8 placas da Q8 com "Anúncio sem Compre por"; lista "No estoque e não anunciado" conferida pelo Marcos; seção "Verificação de Compra" preenchida; participantes não aparecem em lugar nenhum; **nenhuma migration** |
| **2.3b — Persistência + coleta automática no `sync-nbs`** | ADR (spike + persistência); DDL; bloco AUTO AVALIAR; "Conferir e salvar"; tela abre com a última coleta; selo; histórico além de 30 dias (se B) | CA13–CA18, CA35–CA41, CA47 | **L** (endpoint) a **XL−** (Playwright) | 2 ciclos seguidos gravam coleta automática; falha simulada não derruba o sync e aparece no selo; nenhum segredo em log; nada escrito fora das tabelas novas |
| **2.3c — Contatos de lojistas** | Tabela separada admin-only | CA42–CA44 | **S/M** | Só com 059 em produção e Q9/Q14 respondidas; RLS testada com vendedor e `anon` = 0 linhas |

**Linha de corte da 2.3a (se apertar):** CA23 (oferta × Mínimo) e o detalhe com linha do tempo (CA33) podem ir para o
começo da 2.3b. **Não cortar:** CA1–CA4 (nada que existe muda), CA8 (equivalência), CA9 (descarte do dado pessoal).

---

## Complexity (T-shirt)

**XL no total — fatiada em L + L/XL− + S/M.**
Quatro superfícies: parser novo de um formato diferente do atual; evolução de uma tela **de uso real** sem quebrar o que
ela faz (o custo está na equivalência e no mockup, não no código); cruzamentos e histórico; e um robô contra portal de
terceiros, com credencial pessoal, num servidor compartilhado em migração de SO, que exige decidir persistência. O que
segura cada fatia: a 2.3a não grava nada; a regra antiga não muda; um só caminho de gravação para upload e robô.

---

## Definition of Done (por fatia)

- [ ] Código + testes verdes (`node --import tsx --test tests/*.test.ts`, suíte inteira)
- [ ] Typecheck (`tsc`) + lint clean, zero `any`, imports `@/`
- [ ] Testado no ambiente local com as exportações reais (sem commitar) e com o `.xls` antigo; números da seção
      Evidência reproduzidos
- [ ] Sem regressão: `tests/conferencia-auto-avaliar.test.ts` e `tests/auto-avaliar-ofertas-xls.test.ts` **sem edição**
- [ ] Mockup da evolução aprovado pelo Marcos **antes** da implementação, com tema escuro
- [ ] `grep` no diff: nenhuma escrita em `repasses`, `repasse_gastos`, `veiculos`, `vendas`, `aa_avaliacao`, `mesa_*`,
      `relatorio_*`; `/repasses/importar` e a RPC da 2.2 intocadas
- [ ] `grep` no parser: coluna de participantes não lida na 2.3a/2.3b
- [ ] Fixtures ofuscadas (CA46)
- [ ] `GLOSSARY.md` atualizado (2.3a)
- [ ] 2.3a: seção "Verificação de Compra" (CA49) preenchida com as taxas medidas, sem dado pessoal; nenhuma regra usa Compra
- [ ] 2.3a: `grep` — nenhum selo/alerta lê validade (CA25)
- [ ] 2.3b: ADR aprovado; GRANTs sem `anon`; flags funcionando; doc de operação (onde fica o segredo, como trocar a
      senha); deploy no servidor via `@gage-devops`
- [ ] 2.3c: teste de RLS com vendedor e `anon`; Q9 e Q14 registradas

---

## Handoff

1. **`@pax-po`** — GO/NO-GO, glossário e a ordem das fatias (2.3a sem gravar nada primeiro).
2. **`@aria-architect`** — spike da coleta + decisão de persistência (0/A/B) → ADR. Em paralelo à 2.3a.
3. **`@uma-ux`** — mockup da evolução da Conferência (tema escuro), aprovado pelo Marcos.
4. **`@dara-data-engineer`** — DDL/RLS da opção escolhida (2.3b) e contatos (2.3c).
5. **`@dex-dev`** → **`@quinn-qa`** → **`@gage-devops`**, por fatia.
