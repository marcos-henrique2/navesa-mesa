# PRD — Mesa de Precificação Digital

> Autor: Morgan (PM) · 09/12/2026 · Status: **rascunho, aguardando 5 respostas do Marcos** (seção 5)
> Próximo passo: River (story da Fatia 1) → Pax → Aria/Dara (usuários e papéis) → Uma (mockup da tela)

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
| Ciclo da rodada | abertura da rodada → carro aparecer no import do AA | não medido (medir na 1ª rodada) | −50% |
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

**Formato de importação do AA:** nada no repositório indica subida em lote. O projeto só **lê** arquivos do AA (ofertas e vendas). Até haver prova do contrário, a subida é **manual, carro a carro, no portal** (pergunta 3).

## 3. Jornada atual × proposta

| # | Hoje | Com a Mesa |
|---|---|---|
| 1 | Marcos gera e imprime o relatório de estoque | Marcos abre uma **rodada** em `/mesa` (tela nova, fora do Estoque) com filtro de loja/pátio. Os carros entram da base sincronizada com o NBS |
| 2 | Gerente e diretor escrevem o preço no papel | Gerente e diretor abrem a rodada no **PC** (tablet na Fatia 3). Carro a carro: Mínimo e Compre por, com custo real, dias de estoque, FIPE/Ref. AA e cautelar ao lado |
| 3 | Aprovação verbal | Status por carro: *pendente → proposto → aprovado* (dupla aprovação depende da pergunta 2) |
| 4 | Papel volta para o Marcos | Nada volta: a rodada aprovada já está no sistema |
| 5 | Marcos redigita no AA | Marcos abre a **lista de publicação**: preço aprovado, texto do anúncio e botão de copiar por carro, ou a planilha (se o AA aceitar lote) |
| 6 | Ninguém confere | Próximo import do `VeiculosEmOferta` marca automaticamente cada carro como *publicado igual* ou *divergente* |

## 4. Fatias

### Fatia 1 — Fim do papel (sem IA) · Must
- **IN:** rodada de precificação; lista de carros com contexto que já existe (custo real, valoriza, dias, FIPE/Ref. AA quando houver, classe A–E, cautelar); dois campos por carro (Mínimo, Compre por) com aviso quando o Mínimo fica abaixo do custo real; status e registro de quem decidiu e quando; lista de publicação com botão de copiar e texto do anúncio; conferência pós-publicação pelo import existente. Login individual para gerente e diretor (pergunta 1).
- **OUT:** sugestão de preço, tablet otimizado, agentes, integração automática com o AA, mudanças na tela `/veiculos`.
- **Pronto quando:** uma rodada real roda de ponta a ponta sem papel; o Marcos não digita nenhum preço que não veio da tela; o import seguinte mostra 0 divergências não explicadas.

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

1. **Login:** gerente e diretor terão login próprio no site (e-mail Supabase ou AD), ou só olham a tela com você operando?
2. **Aprovação:** é dupla (gerente propõe, diretor aprova) ou basta um dos dois? Quem tem a palavra final quando divergem?
3. **Subida no AA:** o portal aceita importar planilha/lote ou API, ou é sempre manual carro a carro? Se for manual, quantos carros por rodada e quanto tempo leva?
4. **Os dois preços:** no papel eles escrevem o Mínimo e o Compre por, ou um preço só, que você converte em dois? Se for um só, qual regra você usa?
5. **Onde e quando:** a mesa acontece na sala com PC ou andando no pátio (tablet)? É uma rodada só com todo o estoque ou por loja?

## 6. Riscos e dependências

| Risco | Impacto | Mitigação |
|---|---|---|
| **Contas de usuário:** hoje só o Marcos usa o site e não há papéis (o `proxy.ts` só checa se o usuário está logado) | Gerente e diretor veriam tudo, inclusive custos e configurações | Aria/Dara: papel mínimo (`mesa_decisor`) com RLS restrita à Mesa. Bloqueia a Fatia 1 |
| Limite da assinatura Claude (cérebro usa assinatura, não API) | A Fatia 4 rodando para o estoque inteiro pode estourar a cota | Lote noturno, cache por carro, só recalcular carro que mudou; a Fatia 4 não bloqueia nada antes dela |
| FIPE 429 | Contexto incompleto na Fatia 1, sugestão pior | A Fatia 1 mostra "sem FIPE" sem travar; a Fatia 3 resolve; Ref. AA prediz melhor que a FIPE |
| Cérebro só na LAN | Agentes inacessíveis no 4G do tablet ou fora da loja | Resultado dos agentes gravado no Supabase; a Mesa lê do banco, nunca chama o cérebro ao vivo |
| Repasses sendo removidos pela frente "sumidos" (CASCADE) | Perde histórico de decisões da Mesa | Decisões da Mesa em tabela própria, sem CASCADE a partir de `repasses` |
| Tela de Estoque intocável | — | Mesa em rota própria (`/mesa`). Nenhuma mudança em `/veiculos` |
| Adoção: diretor prefere papel | Sistema vazio | Fatia 1 tem que ser mais rápida que o papel: um carro por linha, Tab entre campos, nenhum clique extra |

**Não-objetivos:** preço definido pela IA sem humano; cortar carros por dias ou km (a Navesa sobe todos de propósito); redesenhar `/veiculos`; integração com o NBS de escrita.
