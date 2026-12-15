# ADR 0001 — Sumido nunca é apagado automaticamente

- **Status:** aceita
- **Data:** 15/12/2026
- **Decisão de:** Marcos
- **Termos:** ver `GLOSSARY.md` ("Sumido", "Publicado no Auto Avaliar")

## Contexto

Um **Sumido** é o veículo que estava **Publicado no Auto Avaliar** e saiu do arquivo importado sem registro de venda. Sair do arquivo costuma ser venda, mas também é anúncio pausado, transferência de loja ou download incompleto.

O painel "Saíram do Auto Avaliar" da conferência do arquivo (`src/components/repasses/SumidosDoArquivoPainel.tsx`, desde o PR #17 de 12/08/2026) oferecia **Remover** em lote. Isso fazia `DELETE` físico em `repasses`, e o `ON DELETE CASCADE` levava junto `repasse_gastos`, `repasse_documentos`, `repasse_fotos` e `repasse_interessados`. Foi assim que a placa PRD2189 sumiu do banco de produção em agosto/2026. As migrations 033 e 035 só salvaram `lead_interesses` e os snapshots de precificação; o resto continuava indo embora.

## Decisão

1. Um Sumido **nunca é apagado** automaticamente nem em lote. Ele só fica **sinalizado para conferência**.
2. O sinal é a coluna `repasses.sumido_em` (migration 062): o instante em que alguém sinalizou o carro. `NULL` = não é Sumido.
3. No painel do arquivo, "Remover" virou **Sinalizar como Sumido**. "Marcar como vendido" continua sendo a ação principal.
4. O `/repasses` mostra os Sumidos aguardando conferência (faixa com "Ver só os Sumidos" e selo na linha). **Conferido** tira o sinal.
5. A remoção em lote do `/repasses` recusa a seleção que tiver Sumido, e `deleteRepasses` filtra `sumido_em IS NULL` no banco. A **remoção unitária com confirmação** continua possível e é o único caminho que apaga um Sumido.

## Consequências

- Nenhum dado de gasto, documento, foto ou interessado se perde por causa do arquivo do Auto Avaliar.
- Sumidos se acumulam até alguém conferir. Este é o custo aceito: carro sinalizado a mais é melhor do que repasse apagado.
- Quando o carro **reaparece** no arquivo do Auto Avaliar, `sumido_em` continua preenchido até alguém clicar **Conferido**. Nada limpa o sinal sozinho. Também é custo aceito: o sinal fica a mais até a conferência humana.
- A trava é da aplicação (tela + filtro na query), não do banco: um `DELETE` direto no SQL Editor ainda apaga. Bloquear no banco exigiria distinguir remoção unitária de lote, o que ficou fora desta decisão.
- A reconciliação automática da migration 045 continua rebaixando `subido` → `marcado` quando a placa some e não cruza com vendas. Ela nunca apagou nada e não foi alterada; ela também não grava `sumido_em`.
- A migration 062 precisa estar aplicada **antes** de publicar o front, que lê e filtra a coluna.
