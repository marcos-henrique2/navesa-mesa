# Sync FIPE — token e cota da API

## Onde colocar o token

No servidor que roda o sync (`npm run sync-nbs`), no arquivo **`.env.nbs-sync.local`**
da raiz do projeto (o mesmo que já tem Oracle + Supabase; é carregado por
`scripts/sync-nbs/conexao-oracle.ts`). Variável:

```
FIPE_API_TOKEN=<token gerado em https://fipe.api.br/register>
```

- **Só no sync.** Nunca em `.env.local` da Vercel e nunca com prefixo `NEXT_PUBLIC_`:
  o browser (botão "Buscar FIPE" e drawer de revisão) continua na v1 sem token.
- Sem a variável, o sync continua funcionando como antes (v1, cota anônima).

## O que muda com o token

| | Sem token | Com token (plano gratuito) |
|---|---|---|
| API | v1 `parallelum.com.br/fipe/api/v1` | v2 `fipe.parallelum.com.br/api/v2` |
| Autenticação | — | header `X-Subscription-Token` |
| Cota | 500 req/24h | 1.000 req/24h |

A v2 só é usada com token porque a documentação só descreve o token para ela.
Os códigos de referência são os mesmos nas duas (`340` = `dezembro/2026`), então
as linhas já gravadas em `fipe_batch` continuam válidas.

## Como o sync economiza cota

- **Cache em disco** entre as rodadas: `scripts/sync-nbs/fipe-cache.local.json`
  (marcas, modelos, anos e preços por referência; podado na virada do mês).
- **Retentativa 1x/dia**: carro que falhou hoje na referência corrente (sem match,
  score baixo, preço implausível) só é tentado de novo no dia seguinte. As falhas
  que não geram linha no banco ficam em `scripts/sync-nbs/fipe-tentativas.local.json`.
- **Ritmo** de ~1 requisição real a cada 1,1s (~55/min).
- **429**: a rodada para na hora, grava o que já obteve e registra `status='erro'`
  no `sync_log` com a mensagem. O restante volta na próxima rodada.

Os dois arquivos `*.local.json` são só cache: apagar é seguro (custa uma rebusca).

## Revalidação dos confirmados

A cada rodada, as linhas FIPE já confirmadas dos carros em estoque são conferidas
com o matcher atual (listas de modelos do cache). Linha que o matcher não sustenta
é reprocessada e, sem match seguro, sai do relatório (score 0 = revogado).

- **Teto de divergência**: se mais de 30% das linhas conferidas (amostra mínima de
  20) divergirem, a revalidação é **suspensa** — nada é reprocessado nem rebaixado —
  e a rodada grava `status='erro'` no `sync_log` com o motivo. A causa provável é a
  fonte (códigos de modelo v1 × v2, lista de modelos incompleta), não o matcher.
- **Forçar**: depois de conferir que a divergência é real (ex.: correção grande do
  matcher), rode uma vez com `FIPE_REVALIDAR_FORCAR=1` no ambiente do sync para
  aplicar a revalidação mesmo acima do teto. Não deixe a variável fixa.
- **Ano vizinho**: quando a FIPE não tem o ano-modelo do carro, o sync pode gravar o
  preço do ano ±1 (mesmo combustível) só como revisão (`plausibilidade_verificada =
  false`): aparece no drawer, fica fora do relatório até alguém confirmar.
