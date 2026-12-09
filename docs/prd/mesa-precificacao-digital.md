# PRD — Mesa de Precificação Digital

> Autor: Morgan (PM) · 09/12/2026 · Status: **v3. Escopo revisto com as 5 respostas do Marcos** (a mesa vira um Excel de ida e volta)
> Próximo passo: River (story da Fatia 1) → Pax → Aria (formato/ID do XLSX) → Dara (tabelas da rodada) → Uma (mockup do ponto de entrada) → Dex → Quinn → Gage

## 1. Problema e outcome

**JTBD:** quando o gerente e o diretor precisam definir o preço de um lote de carros para o Auto Avaliar (AA), eles querem preencher os dois valores no mesmo formato que já conhecem, para que o Marcos publique sem redigitar e sem erro.

**Como funciona hoje (confirmado pelo Marcos, 09/12):**
- O Marcos gera o relatório impresso a partir dos filtros que o gerente e o diretor pedem (loja, pátio, marca, datas). As colunas são Placa, Modelo, Ano/Modelo, KM, Dias parado, Custo real sem valoriza, Valoriza e uma coluna em branco, "Preço de venda".
- **Os dois decidem juntos** e escrevem à mão os **dois** valores do AA, Mínimo e Compre por. Não há aprovação em etapas.
- **Não existe reunião nem tela compartilhada.** O Marcos trabalha sozinho; gerente e diretor nunca usam o sistema.
- O Marcos redigita no portal do AA, carro a carro. **Não há integração nem importação no AA.**

**Custos:** redigitação feita pelo único dev, erro de transcrição sem conferência (dígito trocado vira preço publicado) e decisão sem a régua real. Os carros que precisaram baixar o mínimo fecharam com **+4,9%** de lucro; os que venderam no primeiro preço, com **+14,3%** (9 de 16 baixaram).

**Decisão:** o papel vira um **Excel de ida e volta**. Gerente e diretor continuam fora do sistema.

**Outcome:** nenhuma digitação de preço vinda de papel, zero erro de transcrição e uma rodada mais curta. A partir da Fatia 2, menos cortes de preço.

### Métricas

| Métrica | Como medir | Baseline | Meta |
|---|---|---|---|
| Rodadas que voltaram por Excel, sem redigitar | rodadas com upload confirmado ÷ rodadas geradas | 0% | **100%** a partir da 2ª rodada |
| Erros de transcrição | decidido (upload) × `valor_minimo`/`valor_compre_por` do import `VeiculosEmOferta` | não medido | **0** não explicados |
| Tempo da rodada | geração do XLSX → upload → último "Já subi" (timestamps da própria rodada) | não medido (1ª rodada é a baseline) | −30% (a subida no AA segue manual) |
| Cortes de mínimo até vender (Fatia 2+) | reanúncios em `vendasAutoAvaliar.xlsx` | 9/16 baixaram, corte mediano −8,4% | < 6/16 |
| Aderência à sugestão (Fatia 2+) | decidido ÷ sugerido por carro | n/a | acompanhar, sem meta |

## 2. O que já existe (reaproveitar)

| Peça | Onde | Uso |
|---|---|---|
| Relatório customizado de estoque (filtros da tela + colunas escolhidas + colunas em branco) | `relatorio-estoque-customizado.ts` (ExcelJS), `ConfigurarRelatorioEstoqueModal.tsx`, `colunas-estoque.ts` | **Base do relatório da mesa** (Fatia 1A) |
| Menu "Relatório gerencial" da tela de Estoque | `VeiculosTable.tsx` | Ponto de entrada candidato. **Precisa de mockup aprovado** |
| Texto do anúncio para o AA | `gerar-anuncio.ts` | Lista de publicação (1C) |
| Import `VeiculosEmOferta.xls` + Conferência AA | `/repasses/importar`, `/conferencia-auto-avaliar` | Conferência (1D) |
| Motor Mínimo + Compre por (recuperar/girar) | `/precificar`, `sugerir-preco-repasse.ts` (só carros com `repasse_id`) | Coluna de sugestão (Fatia 2) |
| Story 3.1d (sugestão para qualquer carro do estoque) | `docs/stories/story-3.1d-*.md`, **não implementada** | Pré-requisito da Fatia 2 |
| Estatística de vendas do mesmo modelo | `estatisticas-modelo.ts` | Colunas "vendas de iguais" (Fatia 2) |
| Cérebro (agente na LAN) | `docs/arquitetura/cerebro-servidor.md` | Agentes (Fatia 4) |

**Fora de escopo, por decisão do Marcos:** login para gerente e diretor, API ou robô com o portal do AA, e mudança no layout de `/veiculos`.

## 3. Jornada atual × proposta

| # | Hoje | Proposta |
|---|---|---|
| 1 | Gerente/diretor pedem um recorte; Marcos filtra o Estoque e imprime | Marcos filtra o Estoque e clica em **"Gerar relatório da mesa"**. Sai um XLSX com as colunas de sempre e mais **Mínimo** e **Compre por** editáveis. A rodada fica gravada no banco |
| 2 | Os dois escrevem à mão no papel | Os dois preenchem o Excel juntos (PC deles, por e-mail ou pasta compartilhada) |
| 3 | Papel volta para o Marcos | O Excel volta para o Marcos |
| 4 | Marcos lê a letra e redigita | Marcos **sobe o Excel**. O sistema valida e mostra um resumo; ele confirma |
| 5 | Redigita no AA, em ordem aleatória | **Lista de publicação**: copiar por campo, texto do anúncio, "Já subi", contador e retomada |
| 6 | Ninguém confere | O próximo import do AA aponta divergências entre o publicado e o decidido |

## 4. Fatias

### Fatia 1 — Excel de ida e volta (sem IA) · Must

- **A. Relatório da mesa**
  - Usa os filtros da tela de Estoque e o mesmo gerador do Relatório customizado.
  - Colunas do Marcos: Placa, Modelo, Ano/Modelo, KM, Dias parado, Custo real sem valoriza, Valoriza.
  - Duas colunas editáveis: **Mínimo** e **Compre por**, destacadas e desbloqueadas. O resto da planilha fica protegido (sem senha forte; é só para evitar edição acidental).
  - O arquivo leva o **ID da rodada** e a **placa + chassi** de cada linha, numa aba `veryHidden` e numa coluna de ID oculta e protegida.
  - Cada geração grava uma rodada no banco com os carros incluídos e o custo daquele momento.
  - **Critério técnico obrigatório:** abrir, editar, salvar e reabrir no **Excel desktop** e no **Excel Online**. O ID tem que continuar lá e ser lido; validar também a ordenação e o filtro feitos pelo usuário, que reordenam as linhas.
- **B. Upload de volta**
  - Lê Mínimo e Compre por de cada carro, casando pelo ID, nunca pela posição da linha.
  - Valida:
    - valores vazios (o carro fica "sem decisão", não é erro);
    - Compre por menor que o Mínimo;
    - valor absurdo: Mínimo abaixo de X% do custo real ou acima de Y% da FIPE, com limites configuráveis a calibrar com a régua de 106,6%;
    - placa fora da rodada;
    - arquivo de outra rodada;
    - linha duplicada.
  - Mostra um resumo (OK, avisos, bloqueios) e grava só depois da confirmação, numa **tabela própria de decisões, sem CASCADE a partir de `repasses`**.
  - Um novo upload da mesma rodada substitui o anterior e guarda o histórico.
  - Campo opcional "Observação" por carro.
- **C. Lista de publicação**
  - Mostra os carros decididos, com botão de copiar por campo, texto do anúncio (`gerar-anuncio.ts`), "Já subi", contador de restantes e retomada.
  - Sem ordem fixa: segue a ordem do relatório, com filtro por loja e pátio.
- **D. Conferência**
  - O import seguinte do AA (`VeiculosEmOferta`) compara publicado × decidido e lista as divergências.
- **Ponto de entrada:** botão no menu "Relatório gerencial" do Estoque **ou** numa tela nova (`/mesa`). **Precisa de mockup aprovado antes de qualquer mudança visível em `/veiculos`.** Upload, lista e conferência ficam em tela própria.
- **OUT:** sugestão, FIPE nova, agentes, login de gerente e diretor, integração com o AA, "Decidido por" obrigatório.
- **Pronto quando:**
  - uma rodada real vai e volta por Excel sem nenhum preço redigitado;
  - todo carro decidido termina com "Já subi";
  - o import seguinte mostra 0 divergências não explicadas;
  - o arquivo sobrevive ao teste de edição desktop e Online.

### Fatia 2 — Sugestão pelo histórico no próprio Excel · Should
- **IN:**
  - Implementar a 3.1d.
  - Colunas de apoio, só leitura: FIPE (quando houver), vendas de iguais (preço médio e dias), **Mínimo e Compre por sugeridos** e banda p25–p75.
  - Gravar sugerido × decidido por carro.
- **Pronto quando:** 100% dos carros com histórico trazem a sugestão no arquivo e a aderência é medida por rodada.

### Fatia 3 — FIPE confiável · Should
- **IN:** resolver o erro 429 (fila e cache por chassi em `fipe_batch`) e usar a Ref. AA como âncora.
- **Pronto quando:** cobertura de FIPE ≥ 90% dos carros da rodada.
- **Tablet:** saiu de escopo, porque ninguém além do Marcos usa o sistema.

### Fatia 4 — Agentes (giro, mercado, precificador) · Could
- **IN:** tools no cérebro rodando **em lote ao gerar a rodada**. O resultado vai para o Supabase e entra no Excel como uma coluna "Justificativa" curta por carro.
- **OUT:** preço automático; chamada ao cérebro na hora da geração.
- **Pronto quando:** ≥ 80% dos carros trazem justificativa e a Fatia 2 já mediu a aderência.

## 5. Decisões do Marcos (09/12) e o que ainda está aberto

**Decidido:**
- Sem login para gerente e diretor.
- Subida no AA 100% manual.
- Decisão conjunta, sem aprovação em etapas.
- Os dois valores escritos no papel.
- Sem ordem fixa dos carros.
- Ninguém além do Marcos usa o sistema.

**Aberto (não bloqueia a Fatia 1):**
1. Os limites de "valor absurdo" no upload: qual porcentagem do custo e da FIPE o Marcos quer como aviso e qual como bloqueio.
2. Como o Excel circula: e-mail, pasta de rede ou pendrive. Isso define o risco de versões diferentes do arquivo.

## 6. Riscos e dependências

| Risco | Impacto | Mitigação |
|---|---|---|
| **Edição quebra a planilha** (apagam colunas, colam por cima, reordenam, salvam em .csv ou .xls) | Upload não casa os carros | ID numa aba `veryHidden` e numa coluna protegida; casar pelo ID, nunca pela posição; aceitar só .xlsx; erro claro dizendo qual linha falhou; teste desktop e Online como critério de pronto |
| **Versões diferentes do arquivo** (dois Excel da mesma rodada, ou rodada antiga reaproveitada) | Preço errado publicado | Cada geração tem um ID único, e o upload mostra a data da rodada; um segundo upload exige confirmação e substitui o anterior com histórico; avisar quando o custo do carro mudou desde a geração |
| **Gerente usa celular** | O Excel mobile protege mal e é difícil de editar; o arquivo pode voltar corrompido ou como foto | Orientar a preencher no PC; se o upload falhar, o Marcos digita os valores na tela de upload (fallback manual com a mesma validação); medir com que frequência isso acontece |
| Subida manual no AA é o gargalo | O ganho é na redigitação e na conferência, não na subida | Copiar por campo e retomada; medir o tempo da subida na 1ª rodada |
| Custo muda entre a geração e o upload (sync do NBS) | Validação feita contra um custo velho | Gravar o custo na rodada e comparar com o atual no upload |
| FIPE 429 | Coluna de FIPE vazia | A Fatia 1 não depende de FIPE; a Fatia 3 resolve |
| Cota da assinatura Claude e cérebro só na LAN | Agentes lentos ou inacessíveis | Lote ao gerar a rodada, resultado no Supabase |
| Repasses removidos pela frente "sumidos" (CASCADE) | Perda das decisões | Tabela própria, sem FK em cascata para `repasses` |
| Tela de Estoque intocável | — | Mockup aprovado antes de mexer no menu "Relatório gerencial"; o resto em tela própria |

**Não-objetivos:** preço decidido pela IA; integração, API ou robô com o AA; login para gerente e diretor; cortar carros por dias ou km; redesenhar `/veiculos`; escrever no NBS.
