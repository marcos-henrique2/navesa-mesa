# PRD — Mesa de Precificação Digital

> Autor: Morgan (PM) · 09/12/2026 · Status: **rascunho v2** (já com as respostas do Marcos sobre login e subida no AA; restam as perguntas da seção 5)
> Próximo passo: River (story da Fatia 1) → Pax → Dara (tabela da rodada) → Uma (mockup da tela)

## 1. Problema e outcome

**JTBD:** quando o estoque inteiro vai para o Auto Avaliar, o gerente e o diretor querem decidir o preço de cada carro olhando os números certos, para que o carro saia rápido sem perder margem, e sem que alguém precise redigitar o que eles decidiram.

**Hoje:** o Marcos imprime o relatório de estoque, o gerente e o diretor escrevem o preço à mão, e o Marcos redigita tudo no Auto Avaliar (AA). Isso traz três custos:
- **Tempo:** a mesa depende de papel físico e da agenda das duas pessoas. A redigitação, carro a carro, fica com o único dev.
- **Erro:** a transcrição papel → AA não tem conferência. Um dígito trocado vira preço publicado.
- **Decisão cega:** no papel não aparecem a régua real (mínimo vendido = **106,6% do custo real**, n=16), o histórico do carro nem o custo de errar o preço. Os carros que precisaram baixar o mínimo fecharam com **+4,9%** de lucro; os que venderam no primeiro preço, com **+14,3%** (9 dos 16 baixaram).

**Outcome:** zerar a redigitação e o papel, encurtar o ciclo "relatório → carro publicado" e, a partir da Fatia 2, reduzir os cortes de preço.

### Métricas (todas medíveis com dados que já existem)

| Métrica | Como medir | Baseline | Meta |
|---|---|---|---|
| Carros da mesa com preço decidido no sistema | decisões gravadas ÷ carros da rodada | 0% (papel) | **100%** em 2 rodadas |
| Erro de transcrição | preço aprovado × `valor_minimo`/`valor_compre_por` do import `VeiculosEmOferta` (Conferência AA) | não medido | **0 divergências** não explicadas |
| Ciclo da rodada | abertura da rodada → último "Já subi" (timestamps da própria Mesa) | não medido (medir na 1ª rodada) | −30% (a subida segue manual) |
| Cortes de mínimo até vender (Fatia 2+) | reanúncios do `vendasAutoAvaliar.xlsx` | 9/16 baixaram, corte mediano −8,4% | < 6/16 |
| Aderência à sugestão (Fatia 2+) | aprovado ÷ sugerido, já registrado em `repasse_precificacao_sugerida` | n/a | acompanhar, sem meta |

## 2. O que já existe (não duplicar)

| Peça | Onde | Reuso na Mesa |
|---|---|---|
| Motor de sugestão Mínimo + Compre por, modos recuperar/girar | `/precificar`, `src/lib/pricing/sugerir-preco-repasse.ts` (só carros com `repasse_id`; fora do menu) | **Motor da Fatia 2**, sem reescrever |
| Snapshot append-only da sugestão | `repasse_precificacao_sugerida` (mig. 030/032) | Auditoria "sugerido × aprovado" |
| Story 3.1d (precificar qualquer carro do estoque) | `docs/stories/story-3.1d-*.md`, **não implementada** | Pré-requisito da Fatia 2 para carros fora de repasses |
| Campos manuais e planilha pré-preenchida | `/repasses` (`valor_subir`), `relatorio-repasse-xlsx.ts` | Base da saída da Fatia 1 |
| Texto do anúncio para o campo de observação do AA | `gerar-anuncio.ts` | Entra na saída da Fatia 1 |
| Import do AA (`VeiculosEmOferta.xls`) + Conferência | `/repasses/importar`, `/conferencia-auto-avaliar` | Fecha o ciclo: confere o que foi publicado contra o que foi aprovado |
| Estatística de vendas do mesmo modelo | `estatisticas-modelo.ts` | Contexto "vendas parecidas" (Fatia 2) |
| Relatório customizado com colunas em branco | modal da tela de Estoque | É o papel de hoje. A Mesa o substitui |
| Cérebro (agente na LAN, tools de estoque/vendas/prejuízo) | `docs/arquitetura/cerebro-servidor.md` | Casa dos agentes da Fatia 4 |

**Subida no AA (confirmado pelo Marcos, 09/12):** não há integração nem importação. A subida é **manual, carro a carro, no portal**, e não dá para acelerar muito. O projeto só **lê** arquivos do AA (ofertas e vendas). Por isso a Fatia 1 otimiza a digitação manual. **Fora de escopo: API, robô ou automação de navegador no portal.**

**Usuários (confirmado pelo Marcos, 09/12):** gerente e diretor **não terão login** por enquanto. Só o Marcos usa o site. Ele opera a Mesa no login dele, projetando a tela, sentando junto com eles ou entregando o PC/tablet já logado.

## 3. Jornada atual × proposta

| # | Hoje | Com a Mesa |
|---|---|---|
| 1 | Marcos gera e imprime o relatório de estoque | Marcos abre uma **rodada** em `/mesa` (tela nova, fora do Estoque) com filtro de loja/pátio. Os carros entram da base sincronizada com o NBS |
| 2 | Gerente e diretor escrevem o preço no papel | Marcos opera a rodada no login dele (projetada ou no PC/tablet junto com eles). Carro a carro: Mínimo e Compre por, com custo real, dias de estoque, FIPE/Ref. AA e cautelar ao lado |
| 3 | Aprovação verbal | Status por carro *pendente → aprovado* e campo **"Decidido por"** (Gerente / Diretor / Ambos), declarativo, sem autenticação. Fluxo de dupla aprovação depende da pergunta 1 |
| 4 | Papel volta para o Marcos | Nada volta: a rodada aprovada já está no sistema |
| 5 | Marcos redigita no AA a partir do papel (letra à mão, ordem aleatória) | Marcos abre a **lista de publicação**: carros na ordem de digitação, campos **na mesma ordem do formulário do AA**, um botão de copiar por campo e o texto do anúncio pronto. Marca **"Já subi"** a cada carro e vê quantos faltam |
| 6 | Ninguém confere | Próximo import do `VeiculosEmOferta` marca automaticamente cada carro como *publicado igual* ou *divergente* |

## 4. Fatias

### Fatia 1 — Fim do papel (sem IA) · Must
- **IN:**
  - Rodada de precificação operada pelo Marcos, no login dele.
  - Lista de carros com o contexto que já existe (custo real, valoriza, dias, FIPE/Ref. AA quando houver, classe A–E, cautelar).
  - Dois campos por carro (Mínimo, Compre por), com aviso quando o Mínimo fica abaixo do custo real. Navegação por teclado (Tab/Enter), legível projetada.
  - Campo "Decidido por" (Gerente / Diretor / Ambos) e observação livre; data/hora gravadas automaticamente.
  - **Lista de publicação** feita para digitação manual: ordem de subida fixa, campos na ordem do formulário do AA, copiar por campo, texto do anúncio (`gerar-anuncio.ts`), marcador "Já subi" com contador de restantes. Retomável: fechar e voltar no dia seguinte sem perder o ponto.
  - Conferência pós-publicação pelo import `VeiculosEmOferta` existente (aprovado × publicado).
- **OUT:** login para gerente/diretor; sugestão de preço; tablet otimizado; agentes; **qualquer integração, API ou robô com o AA**; mudanças na tela `/veiculos`.
- **Pronto quando:** uma rodada real roda de ponta a ponta sem papel; o Marcos não digita nenhum preço que não veio da tela; todo carro aprovado termina marcado "Já subi"; o import seguinte mostra 0 divergências não explicadas.

### Fatia 2 — Sugestão pelo histórico · Should
- **IN:** implementar a 3.1d (sugestão para qualquer carro do estoque); mostrar a sugestão do motor de `/precificar` ao lado dos campos (o humano decide, a sugestão só fica visível); "vendas parecidas" (mesmo modelo: margem, dias, preço do mínimo final no AA); snapshot sugerido × aprovado.
- **OUT:** FIPE em tempo real, dados de mercado web.
- **Pronto quando:** 100% dos carros com histórico exibem a sugestão e a banda p25–p75; a aderência fica registrada por carro.

### Fatia 3 — FIPE/repasse confiável + tablet · Should
- **IN:** resolver a FIPE 429 (fila/cache por chassi em `fipe_batch`); Ref. AA como âncora primária; layout de tablet para a rodada (com mockup da Uma).
- **Pronto quando:** cobertura de FIPE ≥ 90% dos carros da rodada; uma rodada inteira feita no tablet.

### Fatia 4 — Agentes (giro, mercado, precificador) · Could
- **IN:** tools no cérebro: giro/dias parados, mercado web, e o precificador que junta tudo e escreve uma justificativa curta por carro, rodando **em lote antes da rodada** (pré-computado, não sob demanda).
- **OUT:** preço automático sem aprovação humana.
- **Pronto quando:** a justificativa aparece em ≥ 80% dos carros e a Fatia 2 já mostrou aderência medida (sem dado de aderência, não há como saber se o agente melhora algo).

## 5. Perguntas para o Marcos (só ele responde)

> Já respondidas em 09/12: sem login para gerente/diretor; subida no AA 100% manual, sem integração.

1. **Aprovação:** basta um dos dois decidir, ou o diretor sempre confirma o que o gerente propôs? Quem tem a palavra final quando divergem?
2. **Os dois preços:** no papel eles escrevem o Mínimo e o Compre por, ou um preço só, que você converte em dois? Se for um só, qual regra você usa?
3. **Formulário do AA:** em que ordem aparecem os campos que você digita (placa, km, Mínimo, Compre por, observação...)? Um print da tela de cadastro basta.
4. **Ordem de subida:** você sobe por loja, por pátio, por data de entrada ou na ordem do relatório?
5. **Onde e quando:** a mesa é na sala (projetor/PC) ou andando no pátio (tablet)? É uma rodada com o estoque todo ou uma por loja?

## 6. Riscos e dependências

| Risco | Impacto | Mitigação |
|---|---|---|
| **Sem login para gerente/diretor** (decisão do Marcos) | "Decidido por" é declarativo, não é prova de autoria; quem pega o PC logado vê o site inteiro | Aceito por ora. Marcos sempre presente na operação; histórico grava data/hora e valor anterior de cada mudança. Contas e papéis viram fatia própria quando houver pedido |
| **Subida manual no AA é o gargalo** | O ganho de tempo da Fatia 1 vem da redigitação e da conferência, não da subida em si | Medir o tempo da subida na 1ª rodada; lista na ordem do formulário e copiar por campo reduzem o atrito |
| Limite da assinatura Claude (cérebro usa assinatura, não API) | A Fatia 4 rodando para o estoque inteiro pode estourar a cota | Lote noturno, cache por carro, só recalcular carro que mudou; a Fatia 4 não bloqueia nada antes dela |
| FIPE 429 | Contexto incompleto na Fatia 1, sugestão pior | A Fatia 1 mostra "sem FIPE" sem travar; a Fatia 3 resolve; Ref. AA prediz melhor que a FIPE |
| Cérebro só na LAN | Agentes inacessíveis no 4G do tablet ou fora da loja | Resultado dos agentes gravado no Supabase; a Mesa lê do banco, nunca chama o cérebro ao vivo |
| Repasses sendo removidos pela frente "sumidos" (CASCADE) | Perde histórico de decisões da Mesa | Decisões da Mesa em tabela própria, sem CASCADE a partir de `repasses` |
| Tela de Estoque intocável | — | Mesa em rota própria (`/mesa`). Nenhuma mudança em `/veiculos` |
| Adoção: diretor prefere papel | Sistema vazio | Fatia 1 tem que ser mais rápida que o papel: um carro por linha, Tab entre campos, nenhum clique extra |

**Não-objetivos:** preço definido pela IA sem humano; integração, API ou robô com o Auto Avaliar; login para gerente e diretor (por ora); cortar carros por dias ou km (a Navesa sobe todos de propósito); redesenhar `/veiculos`; integração com o NBS de escrita.
