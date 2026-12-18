# Acesso por perfil (admin × vendedor)

> Documento de arquitetura. Autora: Aria (architect). Data: 10/12/2026.
> Status: **DECIDIDO** (decisões do Marcos registradas na seção 11 em 10/12/2026). SQL escrito pela Dara (058, 059, rollbacks e ensaio; ver §13). Nada aplicado no banco ainda.
> Próximos passos: Dara (DDL e policies) → Dex (proxy, tela de usuários, guarda nas rotas) → Quinn → Gage.

---

## 0. Resumo executivo

- **A barreira de verdade é o RLS.** O app lê quase tudo **direto do browser** (`getSupabase()` com a anon key e o JWT do usuário, depois filtra no `inventoryStore`). Não existe camada de servidor entre a tela e o banco. Portanto qualquer restrição feita só na tela é contornável com o DevTools. Hoje um usuário logado, qualquer que seja, consegue até **apagar todas as vendas**: `src/lib/data/vendas.ts:150` faz `delete().neq("chassi","__never__")` e a policy `authenticated_all_access` permite.
- **Dois papéis**: `admin` e `vendedor`, guardados numa tabela nova `perfis` (fonte da verdade) e espelhados em `auth.users.app_metadata.papel` (só para o proxy decidir rotas sem ir ao banco).
- **Escopo do vendedor**: estoque = `cod_empresa ∈ lojas do perfil` (aceita **mais de uma loja**, porque 7 vendedores já venderam em 2 ou 3 lojas); vendas = `vendedor_codigo = perfil.vendedor_codigo`. O `vendedor_codigo` é **global e estável** (ver §2.3), então não precisa de chave composta com a loja.
- **Policies separadas por comando**: SELECT com escopo (`auth_is_admin() OR escopo`), INSERT/UPDATE/DELETE **só admin**. No MVP o vendedor é somente leitura.
- **Funções helper** `SECURITY DEFINER STABLE` (`auth_papel()`, `auth_is_admin()`, `auth_lojas()`, `auth_vendedor_codigo()`, `auth_chassis_visiveis()`) chamadas no padrão `(select fn())`, que é avaliado uma vez por consulta (mesmo padrão da 054).
- **Funções `cerebro_leitor` e `service_role` não mudam**: as policies novas são `TO authenticated`; o cérebro tem policies próprias (`cerebro_leitor_select USING true`) e o sync usa `service_role` (BYPASSRLS).
- **Migração em 4 fases**, com ensaio completo dentro de `BEGIN … ROLLBACK` no SQL Editor antes de valer, e o perfil do Marcos gravado **antes** de qualquer policy restritiva.

---

## 1. Estado atual (levantado em 10/12/2026, só leitura)

| Item | Achado |
|---|---|
| Usuários em `auth.users` | 1 (Marcos), `app_metadata` = `{provider: email}`; nenhum papel |
| Policies | `authenticated_all_access` (ALL, `(select auth.uid()) is not null`) em quase tudo; `mesa_*` com a mesma policy mas `TO public`; `cerebro_leitor_select` (SELECT, `USING true`) em 17 objetos |
| Views | `veiculos_atual`, `veiculos_origem`, `mesa_decisao_vigente`, `mesa_rodada_resumo`: todas `security_invoker = on` (corrigido na 012), então **respeitam o RLS das tabelas base** |
| Rotas de API Next | `/api/chat`, `/api/cerebro/sso`, `/api/cerebro/sso-embed`. **Nenhuma usa service_role**: todas usam `createClient()` de `@/lib/supabase/server` (anon + cookie) e só checam `getUser()` |
| service_role | Usado só fora do Next: `scripts/sync-nbs/*`, `scripts/backup-veiculos.ts` (serviço Node do sync NBS) |
| Proxy | `src/proxy.ts` (Next 16), redireciona para `/login` quem não tem sessão, sem noção de papel |
| `lojas`, `vendedores` | **Tabelas vazias (0 linhas)**. Não dá pra usar FK para elas hoje |
| Lojas no estoque atual | 2, 3, 9, 26, 29, 31, 32, 35, 52, 54, 61, 71, 82, 86, 87, 89, 91, 93 |

---

## 2. Modelo de dados

### 2.1 Tabela `perfis` (forma dos dados; o DDL fica com a Dara)

| Coluna | Tipo | Regra |
|---|---|---|
| `user_id` | uuid PK, FK `auth.users(id) on delete cascade` | 1 perfil por usuário |
| `papel` | text, `check (papel in ('admin','vendedor'))` | Check em vez de enum: acrescentar `gerente`/`diretor` depois é só trocar o check |
| `nome` | text not null | Exibição |
| `vendedor_codigo` | text null | Obrigatório quando `papel='vendedor'` (check). Igual ao `vendas.vendedor_codigo` (ex.: `AJROSA54`) |
| `ativo` | boolean not null default true | Desativar = `false` (corta os dados na hora, ver §6) |
| `criado_em`, `criado_por`, `atualizado_em`, `atualizado_por` | auditoria | |

### 2.2 Vínculo usuário → loja(s)

Os dados mostram vendedor em mais de uma loja (AJROSA54 nas 52 e 9; JCASTRO52 nas 52, 8 e 9). Um gerente futuro também terá várias lojas.

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | `perfis.cod_empresa int` (uma loja) | Simples | Não atende os 7 vendedores multi-loja; trava gerente |
| 2 | **`perfis.cod_empresas int[] not null default '{}'`** | Uma linha por usuário; `= any(...)` no RLS é direto; a tela de admin salva tudo de uma vez | Sem FK (mas `lojas` está vazia de qualquer jeito); validar no check (`cardinality>0` para vendedor) |
| 3 | Tabela `perfil_lojas(user_id, cod_empresa)` | Normalizado; FK quando `lojas` for populada | Uma tabela e um join a mais; a tela precisa de diff de linhas |

**Recomendação: opção 2.** O helper `auth_lojas()` esconde a forma: se um dia virar a opção 3, só o helper muda e as policies não.

### 2.3 `vendedor_codigo` é a chave certa?

Verificado em `vendas` (3.890 linhas):

| Teste | Resultado |
|---|---|
| Código com mais de um nome | 0 |
| Código com mais de um CPF | 0 |
| CPF com mais de um código | 0 |
| Venda sem `vendedor_codigo` | 0 |
| Código presente em mais de uma loja | 7 (mesma pessoa vendendo em lojas diferentes) |
| `vendedor_cpf` nulo ou vazio | 45 |

Conclusão: o `vendedor_codigo` é o **login do NBS**, global ao grupo e 1:1 com o CPF. **Usar o `vendedor_codigo` sozinho**, sem a loja. O escopo de vendas fica `vendedor_codigo = X` e **não** filtra por `cod_empresa`: o vendedor vê as vendas dele em qualquer loja, que é o comportamento certo para "vendas em que ele é o vendedor". Não usar o CPF como chave, porque há 45 nulos.

Cuidado: `vendedor_recebeu` difere de `vendedor_codigo` em 3.620 vendas. É outro papel no NBS (quem recebeu ou avaliou o carro). **O escopo usa só `vendedor_codigo`** (ver a decisão D3 em §11).

### 2.4 Tabela `vendedores`

Está vazia e tem CPF. Se for populada, o vendedor só lê a própria linha. Para a tela de admin escolher o vendedor, usar `select distinct vendedor_codigo, vendedor_nome from vendas` (admin lê tudo).

---

## 3. Resolução de papel e escopo (helpers no banco)

### 3.1 Opções

| # | Opção | Prós | Contras |
|---|---|---|---|
| A | **Helpers SQL `SECURITY DEFINER STABLE` que leem `perfis` por `auth.uid()`** | Revogação imediata (desativou, a próxima query já vem vazia); uma fonte da verdade; sem configuração de Auth | Um lookup por consulta (barato com `(select fn())`: InitPlan, uma vez só) |
| B | Custom Access Token Hook colocando papel e lojas no JWT | Zero lookup no RLS | O JWT vale até 1 h depois de desativar ou trocar de loja; mais uma peça no Auth; precisa de refresh forçado |
| C | `app_metadata` lido no RLS via `auth.jwt()` | Simples | Mesmo problema de defasagem do B; duas fontes da verdade |

**Recomendação: A para o RLS.** Para o proxy, que precisa decidir rota a cada request, usar o espelho `app_metadata.papel` (§5.1). O `getUser()` que o proxy já chama consulta o Auth server e devolve o `app_metadata` **atual**, sem a defasagem do JWT.

### 3.2 Helpers (assinatura e semântica; implementação com a Dara)

Todas: `language sql`, `stable`, `security definer`, `set search_path = ''`, `revoke execute from public, anon` e `grant execute to authenticated`. Todas devolvem "nada" (null, false ou array vazio) quando o perfil não existe ou `ativo = false`: **falha fechada**.

| Função | Retorno | Regra |
|---|---|---|
| `auth_papel()` | text | `papel` do perfil ativo de `auth.uid()`, senão null |
| `auth_is_admin()` | boolean | `coalesce(auth_papel() = 'admin', false)` |
| `auth_lojas()` | int[] | `cod_empresas` do perfil ativo, senão `'{}'` |
| `auth_vendedor_codigo()` | text | `vendedor_codigo` do perfil ativo, senão null |
| `auth_chassis_visiveis()` | text[] | Chassis do **estoque atual** com `cod_empresa = any(auth_lojas())` **∪** chassis de `vendas` com `vendedor_codigo = auth_vendedor_codigo()`. Admin não usa (as policies fazem curto-circuito no `auth_is_admin()`) |
| `estoque_snapshot_atual_id()` | bigint | Último `estoque_snapshots.id` que tem linhas em `veiculos`, calculado **sem RLS** (ver o risco R2) |

Padrão de uso nas policies (obrigatório, por performance):

```sql
using ( (select auth_is_admin()) or cod_empresa = any((select auth_lojas())::integer[]) )
```

O **cast `::integer[]` / `::text[]` é obrigatório** quando a função devolve array: sem ele, `col = any((select fn()))` é lido como `ANY(subquery)` e dá `ERROR 42883: operator does not exist: integer = integer[]`. Com o cast, o plano mostra `cod_empresa = ANY ((InitPlan n).col1)`, avaliado uma vez (conferido com EXPLAIN no remoto em 10/12/2026).

`SECURITY DEFINER` aqui é seguro porque as funções só leem a linha do próprio `auth.uid()` ou derivam dela. Nenhuma aceita parâmetro.

---

## 4. Estratégia de RLS por objeto (schema `public`, completo)

Legenda: **A** = só admin (SELECT e escrita). **E-loja** = SELECT se `cod_empresa = any(auth_lojas())`. **E-chassi** = SELECT se `chassi = any(auth_chassis_visiveis())`. **E-vend** = SELECT se `vendedor_codigo = auth_vendedor_codigo()`. **L** = SELECT livre para `authenticated`. Em toda tabela, as **escritas (INSERT/UPDATE/DELETE) ficam só para admin**, salvo indicação. A policy `cerebro_leitor_select` **não é tocada** em lugar nenhum.

### 4.1 Tabelas

| Tabela | Linhas | Vendedor (SELECT) | Observação |
|---|---|---|---|
| `veiculos` | ~774 mil | **E-loja** | Inclui snapshots históricos da loja (ver o risco R4). Índices `idx_veiculos_snapshot` e `idx_veiculos_loja` já existem; a Dara avalia um composto `(snapshot_id, cod_empresa)` |
| `veiculos_origem_cache` | 3,9 mil | **E-chassi** | **Não** usar `cod_empresa` aqui: é a loja de **origem**, e um carro transferido da 2 para a 71 sumiria para o vendedor da 71 |
| `custos_estoque_detalhado` | 1,9 mil | **E-loja** | Tem `cod_empresa` e `placa` |
| `estoque_snapshots` | 665 | **L** | Só metadados (`total_veiculos` e `total_lojas` do grupo vazam um número agregado, o que é aceitável) |
| `vendas` | 3,9 mil | **E-vend** | Índice `idx_vendas_vendedor` existe. Escrita só admin: fecha o `delete()` total do browser |
| `custos_detalhados` | 4,3 mil | `placa` ∈ placas das vendas visíveis | Sem `chassi` nem `cod_empresa`; casar por placa normalizada (igual a `idx_vendas_placa_norm`). A Dara decide entre subquery `exists` em `vendas` (já filtrada pelo RLS) ou um helper `auth_placas_visiveis()` |
| `cautelar` | 1,2 mil | **E-chassi** | |
| `fipe_batch` | 1,3 mil | **E-chassi** | Escrita: ver D6 |
| `fipe_cache` | – | **L** | Tabela FIPE de referência (dado público, sem escopo). Escrita: ver D6 |
| `preco_alvo` | – | **E-chassi** | |
| `reprecificacao_sugerida` | – | **E-chassi** | |
| `veiculos_flags` | – | **E-chassi** | Escrita (promoção, brinde): só admin no MVP (D5) |
| `kpi_snapshots` | – | **A** | KPIs agregados de **todas as lojas** |
| `chat_messages` | – | **A** | **Não tem `user_id`**: o histórico é compartilhado. O vendedor não acessa o chat |
| `lojas` | 0 | **L** | Catálogo (nome e cidade) |
| `vendedores` | 0 | Só a própria linha (`codigo = auth_vendedor_codigo()`) | Tem CPF |
| `sync_log` | 2,8 mil | **L** | O rodapé do `AppShell` (`useIndicadorSync`) lê. Sem dado de negócio |
| `markup_piloto_debug` | – | **A** | Debug |
| `repasses`, `repasse_documentos`, `repasse_fotos`, `repasse_gastos`, `repasse_interessados`, `repasse_precificacao_sugerida` | – | **A** (proposta, D4) | Operação de repasse (Auto Avaliar). `repasses` tem `loja_origem` se um dia quiser abrir por loja |
| `leads`, `lead_interesses` | – | **A** | CRM de lojistas, com WhatsApp e telefone |
| `mesa_rodada`, `mesa_rodada_item`, `mesa_upload`, `mesa_decisao`, `mesa_conferencia`, `mesa_conferencia_item` | – | **A** | Trocar também `TO public` → `TO authenticated` |
| `convite_confirmacoes` | 51 | **não mexer** | Feature à parte (convite público, insert anon). Fora do escopo |
| `perfis` (nova) | – | Só a própria linha; admin lê todas | **Nenhuma policy de escrita**: só via função admin (§6) |
| `sugestoes_preco` | legado | n/a | Não existe no remoto |

### 4.2 Views (todas `security_invoker`, então herdam o RLS das tabelas)

| View | Efeito para o vendedor | Ação |
|---|---|---|
| `veiculos_atual` | Filtrada pelo RLS de `veiculos` | **Trocar** o subselect "último snapshot com linhas" por `estoque_snapshot_atual_id()` (risco R2) |
| `veiculos_origem` | Filtrada pelo RLS de `veiculos_origem_cache` | Nenhuma |
| `mesa_decisao_vigente`, `mesa_rodada_resumo` | Vazias (base admin-only) | Nenhuma |

Regra para views novas: **sempre `security_invoker = on`** (já é convenção desde a 012; vale reforçar no checklist da Dara).

### 4.3 Funções e RPCs

| Função | Tipo | Exposta a | Risco | Ação |
|---|---|---|---|---|
| `fila_disparo_whatsapp(int)` | **SECURITY DEFINER** | authenticated | **Vaza leads e telefones ignorando RLS** | Guarda `if not auth_is_admin() then raise exception` no início |
| `marcar_lead_contatado(...)` | **SECURITY DEFINER** | authenticated | Escreve em leads ignorando RLS | Mesma guarda |
| `repasses_congela_desfecho_nos_snapshots`, `veiculos_origem_cache_trg_*`, `convite_lock`, `convite_checa_limite` | DEFINER, `returns trigger` | – | Não dá pra chamar via RPC | Nenhuma (opcional: `revoke execute from anon, authenticated`, por higiene) |
| `veiculos_origem_cache_recalcular`, `..._reconciliar` | DEFINER | só service_role | – | Nenhuma |
| `convite_excluir`, `convite_painel`, `convite_vagas` | DEFINER | anon e authenticated | Feature de convite, fora do escopo | Não mexer (há uma guarda por código no próprio desenho) |
| `mesa_*` (criar, aplicar, cancelar, excluir, registrar, marcar, explicar) | INVOKER | authenticated | RLS admin-only já barra | Guarda explícita `auth_is_admin()`, como defesa em profundidade e para dar mensagem clara |
| `importar_*`, `sincronizar_repasse_arquivo_auto_avaliar*`, `importar_vendas_concluidas_auto_avaliar*` | INVOKER | authenticated (**3 também a anon**) | RLS barra | Guarda `auth_is_admin()` + `revoke execute from anon` em `importar_interessados_repasse`, `importar_interesses_repasse` e `importar_repasse_auto_avaliar` (ficaram de fora da 026) |
| `aa_*`, `mesa_num`, `mesa_texto`, `hoje_brasilia` | IMMUTABLE/STABLE, sem tabela | – | Nenhum | Nenhuma |
| Helpers novos (§3.2) | DEFINER | authenticated | Só leem o próprio perfil | `revoke from public, anon` |

### 4.4 Papéis especiais

| Papel | Impacto | Garantia |
|---|---|---|
| `service_role` (sync NBS, backup) | Nenhum: `BYPASSRLS = true` | Não precisa de mudança |
| `cerebro_leitor` | Nenhum: tem policy própria `USING true` e GRANTs próprios; as policies novas são `TO authenticated` | Não dropar nem alterar `cerebro_leitor_select`. Teste T7 em §8 |
| `anon` | Continua sem nada (exceto `convite_*`) | |

### 4.5 Inventário real de 18/12/2026 (Dara, só SELECT no remoto) e o que a 059 faz

Estado do banco: 058, 060–065 aplicadas (063 registrada em `schema_migrations` 20261216124354);
46 tabelas em `public`, todas com RLS ligado; 35 `authenticated_all_access` (29 TO authenticated
+ 6 `mesa_*` TO public); 29 `cerebro_leitor_select`; 2 admins ativos em `perfis`; anon sem nenhum
grant em `public` fora de `convite_*` (tabelas, sequences e funções).

| Objeto | Achado | O que a 059 faz |
|---|---|---|
| 46 tabelas de `public` | todas cobertas pelo `cfg` da 059 (fora `perfis`, da 058, e `convite_confirmacoes`, outro app) | `perfil_select` + `perfil_admin_*`; ensaio S5 prova que nenhuma ficou de fora |
| `aa_avaliacao_vigente`, `mesa_decisao_vigente`, `mesa_rodada_resumo`, `veiculos_origem`, `veiculos_atual` | todas `security_invoker` | herdam o RLS das tabelas; `veiculos_atual` recriada com as 31 colunas e o ACL de hoje |
| `relatorio_privado` / `relatorio_visita_propria_*` | RESTRICTIVE | intocadas (a 059 só mexe nas PERMISSIVE) |
| `estoque_registrar_diff`, `relatorio_purgar_lixeira` | DEFINER, EXECUTE para authenticated | já têm guarda: `relatorio_exigir_admin()` → `auth_exigir_admin()` (42501). Ensaio T6k/T6l |
| `relatorio_*` (RPCs), `aa_importar_avaliacoes`, `importar_*`, `sincronizar_*`, `mesa_*` | INVOKER | RLS de quem chama; ensaio T6j chama todas como vendedor e o T16 prova 0 linhas gravadas |
| `fipe_batch_protege_manual` e demais funções de trigger | sem EXECUTE para authenticated/anon (063) | nada (ensaio S9) |
| `podar_snapshots_veiculos`, `veiculos_origem_cache_*` | só postgres/service_role | nada (ensaio S10/T6m) |
| **TRUNCATE para authenticated em 25 tabelas** | TRUNCATE ignora RLS | **revogado** (+ default ACL do postgres em public). O rollback NÃO devolve |
| importadores sem anon | 063 já revogou | revoke da 059 vira no-op; o rollback só devolve anon se a 063 NÃO estiver no ar |
| `convite_excluir/painel/vagas` | DEFINER, anon+authenticated | fora do escopo (outro app) |

---

## 5. Proteção de rotas no Next 16

Princípio (doc do Next 16, `01-app/02-guides/authentication.md`): o proxy faz a checagem **otimista** (redireciona e esconde); a checagem **definitiva** fica perto do dado. Aqui, "perto do dado" significa o **RLS** para as leituras do browser e uma **guarda no servidor** para as rotas que falam com serviços fora do RLS (cérebro, LLM).

### 5.1 Proxy (`src/proxy.ts`)

- Ler `app_metadata.papel` das claims que o `getClaims()` já devolve em `updateSession` (desde o PR #93 o proxy valida o JWT sem ir ao Auth server), sem query extra. Estender o retorno de `updateSession` com `papel`. Mudança de papel só chega ao proxy e ao menu no próximo refresh do token (até 1h); revogação imediata fica com o RLS e o `exigirPapel`.
- **Falha fechada**: sem papel → tratar como sem acesso (página `/sem-acesso`, que deixa sair da conta). Por isso o Marcos precisa receber `papel=admin` no `app_metadata` na Fase 1 (§7).
- Lista de rotas **só para admin** (prefixos). Vendedor → redirect para `/` (páginas) ou **403 JSON** (`/api/*`):

| Rota | Motivo |
|---|---|
| `/configuracoes` (inclui a futura `/configuracoes/usuarios`) | Configurações |
| `/upload` | Importação manual (escreve veiculos e vendas) |
| `/lojas` | Painel comparativo de todas as lojas |
| `/insights`, `/analise` | Painéis legados de todas as lojas |
| `/vendas-usados-matriz` | Painel executivo da Matriz |
| `/mesa` (e `/mesa/*`) | Mesa de precificação |
| `/conferencia-auto-avaliar` | Operação do Auto Avaliar |
| `/repasses` (e `/repasses/*`) | Repasse (proposta, D4) |
| `/leads` (e `/leads/*`) | CRM de lojistas |
| `/precificar` | Fora do menu, mas existe; opera repasses |
| `/chat`, `/chat-ia` | Chat IA (o cérebro lê tudo via `cerebro_leitor`) |
| `/api/chat`, `/api/cerebro/*` | Idem |

- Rotas **liberadas** ao vendedor: `/` (Visão geral), `/veiculos`, `/veiculos/[chassi]`, `/vendas`, `/vendas/[chassi]`, mais `/login` e `/sem-acesso`.
- Implementação recomendada: uma lista **allowlist** por papel em `src/lib/auth/rotas.ts`, pura e testável como `menu.ts`. Allowlist em vez de denylist: rota nova nasce bloqueada para o vendedor até alguém liberar.

### 5.2 Guarda no servidor (defesa em profundidade)

Helper `exigirPapel("admin")` em `src/lib/auth/papel.ts` (`server-only`). Ele chama `rpc("auth_papel")` com o client do servidor (fonte da verdade = tabela, não o metadata) e devolve 401/403. Usar em:

| Arquivo | Por quê |
|---|---|
| `src/app/api/chat/route.ts` (GET e POST) | Encaminha para LLM e cérebro, que leem dados sem o RLS do usuário |
| `src/app/api/cerebro/sso/route.ts` | Emite token de SSO para o cérebro (o `cerebro_leitor` vê todas as lojas) |
| `src/app/api/cerebro/sso-embed/route.ts` | Idem |
| Futuras Server Actions de usuários (§6) | Server Action é endpoint POST público: precisa checar dentro |

Hoje **nenhuma rota do Next usa service_role**. A tela de usuários (§6) será a primeira; ela tem de ser `server-only` e checar admin **antes** de instanciar o client admin.

### 5.3 Menu e UI

- `menu.ts`: `MENU_PRINCIPAL` e `menuSecundario` recebem o papel e filtram pela mesma allowlist do proxy (uma fonte só). O vendedor vê Visão geral, Estoque e Minhas vendas. Desde o menu plano (15/12) o item "Vendas" leva ao painel por loja; para o vendedor ele cai na `alternativa` "Minhas vendas" (`/vendas`).
- Ctrl+K (`CommandPalette`): mesma filtragem.
- Botões de escrita nas telas liberadas (flag de promoção, preço-alvo, cautelar, FIPE, exportar para a mesa) escondidos para o vendedor. O RLS barraria de qualquer jeito, mas sem isso ele veria um erro.
- `LOJAS_IGNORADAS` (loja 29) continua no front, como está. **Não** colocar a loja 29 no RLS: é regra de apresentação, e o admin pode precisar do dado bruto.

### 5.4 Auditoria das rotas depois do rebase sobre a main de 18/12/2026

Desde 17/12 `/vendas` (lista de todas as lojas) virou redirect para o painel por loja (`/vendas-usados-matriz?loja=`). O painel mostra uma loja por aba, ranking de vendedores, Play Plan e reconciliação, e deixa trocar de loja: **o vendedor não abre o painel**. Para ele, `/vendas` deixou de redirecionar e mostra **Minhas vendas** (`src/components/MinhasVendas.tsx`): as vendas que o RLS devolve (só as dele, `vendedor_codigo`, de qualquer loja), com busca, valor, margem, selo de consignado e link para o detalhe. Somente leitura, sem exportação no MVP.

| Rota | Vendedor | Observação |
|---|---|---|
| `/` | Abre | Sem RepassesWidget; cabeçalho "Sua loja"; atalho "Minhas vendas"; ação de alerta que leva a rota proibida (ex.: painel de Vendas) some |
| `/veiculos` | Abre | Estoque da loja (RLS), com custo/valoriza/margem/FIPE e exportações. Sem FIPE em lote, repasse em lote, Relatório da mesa e "Salvar como relatório". Faixa, selo e filtro de consignados: só leitura, liberados |
| `/veiculos/[chassi]` | Abre | Sem "Marcar pra subir", cautelar e flags só leitura, sem preço-alvo/reprecificação |
| `/vendas` | Abre (Minhas vendas) | Admin continua redirecionado ao painel |
| `/vendas/[chassi]` | Abre | "Voltar" leva a `/vendas` (o admin volta para a aba da loja no painel) |
| `/vendas-usados-matriz` | Bloqueia → `/` | Painel por loja com abas (`?loja=`), Play Plan, ranking |
| `/relatorios`, `/relatorios/[id]` | Bloqueia → `/` | Relatórios salvos (060): tabelas só admin na 059 |
| `/repasses/*`, `/precificar`, `/mesa/*`, `/conferencia-auto-avaliar`, `/leads/*` | Bloqueia → `/` | D4 |
| `/configuracoes`, `/upload`, `/lojas`, `/insights`, `/analise` | Bloqueia → `/` | Configurações e painéis de todas as lojas |
| `/chat`, `/chat-ia` | Bloqueia → `/` | Cérebro lê todas as lojas |
| `/api/chat`, `/api/cerebro/sso`, `/api/cerebro/sso-embed` | 403 | Proxy + `exigirPapel("admin")` |
| `/monitoring` | Fora do proxy | Túnel do Sentry (matcher) |
| `/login`, `/sem-acesso` | Abre | Públicas / sem papel |

---

## 6. Fluxo de criação e desativação de conta

### 6.1 Opções

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | Marcos cria o usuário no Dashboard do Supabase e roda uma RPC `admin_salvar_perfil(...)` (DEFINER, guardada por `auth_is_admin()`) | Zero service_role na Vercel; pronto rápido | Duas telas; a senha é definida no Dashboard |
| 2 | **Tela `/configuracoes/usuarios`** com Server Actions usando `SUPABASE_SERVICE_ROLE_KEY` (server-only): `auth.admin.createUser`, `updateUserById({ban_duration})`, mais o upsert em `perfis` | Fluxo único e completo, como pedido | Primeira vez com service_role dentro do Next: exige disciplina (`server-only`, guarda admin) e env nova na Vercel (Gage) |
| 3 | Convite por e-mail (`inviteUserByEmail`) | O vendedor define a própria senha | O requisito diz que a senha é criada pelo Marcos; depende do SMTP |

**Recomendação: 2**, com a opção 1 como **atalho para o piloto** (T-63): dá pra validar o RLS com 1 ou 2 vendedores sem esperar a tela.

### 6.2 Fluxo (opção 2)

1. Admin abre `/configuracoes/usuarios` (proxy e guarda: admin).
2. **Criar**: e-mail, senha inicial, nome, papel, lojas (multiseleção a partir do `distinct cod_empresa` do estoque, menos a 29) e vendedor (combo a partir do `distinct vendedor_codigo, vendedor_nome` de `vendas`, filtrável pelas lojas escolhidas).
3. A Server Action valida com zod, chama `exigirPapel('admin')`, depois `auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { papel } })`, depois insere em `perfis` (service_role). Se a inserção do perfil falhar, apaga o usuário criado (compensação).
4. **Editar** lojas, vendedor ou papel: update em `perfis` mais `updateUserById({ app_metadata: { papel } })`. Uma trigger em `perfis` pode sincronizar `auth.users.raw_app_meta_data` sozinha; aí existe **um ponto de escrita só**. A Dara avalia; recomendo a trigger.
5. **Desativar**: `perfis.ativo = false` (o RLS corta os dados na **próxima query**) mais `updateUserById({ ban_duration: '876000h' })` (bloqueia login e refresh). **Reativar** faz o inverso.
6. **Trocar senha**: `updateUserById({ password })`. Sem "esqueci a senha" no MVP.
7. Guardas: o admin não pode desativar nem rebaixar a si mesmo se for o **último admin ativo** (check na função/action).

Sem cadastro aberto: confirmar no Dashboard que **"Allow new users to sign up" está desligado** (Auth → Providers → Email). Senão, qualquer um cria conta via API com a anon key. Com a falha fechada (sem perfil = sem dados) ele não veria nada, mas é bom fechar a porta também.

---

## 7. Plano de migração seguro

Uma migration por fase, numerada a partir da **058** (a 057 é a última no repo), idempotente, como é a regra do projeto. **O Marcos aplica cada uma no SQL Editor**; a Dara escreve. Nenhuma fase derruba o acesso do Marcos.

| Fase | Migration | Conteúdo | Muda comportamento? | Rollback |
|---|---|---|---|---|
| **1. Fundação** | 058 | Cria `perfis`, os helpers e `estoque_snapshot_atual_id()`. **Insere o Marcos como admin** (`insert … select id from auth.users where email = '<email do Marcos>'`). Seta `raw_app_meta_data.papel = 'admin'` para ele. Verificação final: `assert` de que existe ≥1 admin ativo | **Não**: as policies antigas continuam | `drop` das funções e da tabela |
| **2. Ensaio** | (script, **não é migration**) | Dentro de `BEGIN; … ROLLBACK;` no SQL Editor: aplica o DDL da Fase 3 e roda a bateria de testes da §8, impersonando admin e vendedor de teste. Tudo é desfeito no fim | Não (rollback) | n/a |
| **3. Policies** | 059 | Por tabela, numa transação única: dropa `authenticated_all_access`; cria `<t>_select` (escopo) e `<t>_write_admin` (INSERT/UPDATE/DELETE); troca a view `veiculos_atual`; guarda nas funções DEFINER e INVOKER; `revoke anon` pendentes. **Pré-condição no topo**: `if not exists (perfis admin ativo) then raise exception`. Sem admin, a migration aborta e nada muda | **Sim** | Script 059-rollback (recria `authenticated_all_access` em todas as tabelas, que é a forma atual da 005/054). Fica pronto **antes** de aplicar a 059 |
| **4. App** | deploy | Proxy com papel, menu filtrado, `exigirPapel` nas rotas, tela de usuários. Pode ir **antes** da 059 (sem efeito para o admin) | Só para não-admin | Revert do deploy |

**Ordem recomendada:** 058 → deploy do app (Fase 4) → ensaio (Fase 2) → 059 → criar o vendedor de teste → validar no navegador → criar os vendedores reais da T-63 (piloto) → demais lojas.

### 7.1 Por que o Marcos não perde acesso

- As policies novas fazem curto-circuito em `(select auth_is_admin())`, e a 058 garante que ele é admin **antes** da 059.
- A 059 aborta sozinha se não houver admin ativo.
- O proxy é falha fechada, mas a 058 já gravou `papel=admin` no `app_metadata` dele. A Fase 4 pode ir antes da 059 sem quebrar nada.
- Saída de emergência: o SQL Editor (postgres) e o rollback 059 não dependem do app.

---

## 8. Como testar antes de liberar

### 8.1 Usuário vendedor de teste

Criar `vendedor.teste@…` (Dashboard ou tela), papel `vendedor`, `cod_empresas = {71}`, `vendedor_codigo` = um vendedor real da 71 com bastante venda. Escolher via `select vendedor_codigo, count(*) from vendas where cod_empresa = 71 group by 1 order by 2 desc`. Com um código real, os números ficam conferíveis contra o NBS.

### 8.2 Impersonação no SQL Editor (ensaio, dentro de BEGIN/ROLLBACK)

```sql
begin;
  -- (DDL da 059 aqui no ensaio)
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"<uuid do usuário>","role":"authenticated"}';
  -- testes T1..T9
rollback;
```

### 8.3 Bateria de testes (Quinn transforma em checklist)

| # | Como | Esperado |
|---|---|---|
| T1 | Vendedor: `select distinct cod_empresa from veiculos_atual` | só `71` |
| T2 | Vendedor: `count(*) from veiculos_atual` = admin `count(*) where cod_empresa=71` | iguais (inclusive com pátio T-63 compartilhado por 71/91/86/2: carro da 91 no pátio T-63 **não** aparece) |
| T3 | Vendedor: `select distinct vendedor_codigo from vendas` | só o dele; contagem = admin `where vendedor_codigo = X` |
| T4 | Vendedor: `kpi_snapshots`, `leads`, `repasses`, `mesa_rodada`, `chat_messages` | 0 linhas |
| T5 | Vendedor: `insert/update/delete` em `vendas`, `veiculos_flags`, `preco_alvo` | 0 linhas afetadas ou erro de RLS |
| T6 | Vendedor: `select * from fila_disparo_whatsapp(10)` | exceção "sem permissão" |
| T7 | `set local role cerebro_leitor`: `count(*)` de `veiculos_atual`, `mesa_decisao_vigente` | igual a antes da migração |
| T8 | Admin (sub do Marcos): contagens de todas as tabelas | iguais a antes (tirar foto antes do ensaio) |
| T9 | Perfil com `ativo=false`: qualquer SELECT | 0 linhas |
| T10 | `explain analyze` de `veiculos_atual` como vendedor e como admin | InitPlan para os helpers; tempo na mesma ordem de hoje |
| T11 | Navegador, vendedor: abrir `/mesa`, `/configuracoes`, `/vendas-usados-matriz`, `/chat-ia`; chamar `POST /api/chat` e `GET /api/cerebro/sso` via fetch | redirect e 403 |
| T12 | Navegador, vendedor: Estoque e Vendas, exportar relatório | só o escopo dele; nenhum erro de console por escrita bloqueada |
| T13 | Sync NBS roda depois da 059 | `sync_log` com sucesso, linhas gravadas normais |

---

## 9. Arquivos e pastas afetados

| Caminho | Mudança | Dono |
|---|---|---|
| `supabase/migrations/058_perfis_e_helpers.sql` (novo) | Fase 1 | Dara |
| `supabase/migrations/059_rls_por_perfil.sql` (novo) + `059_rollback.sql` | Fase 3 | Dara |
| `supabase/migrations/002_complete_schema.sql` | Refletir o schema canônico (regra do AGENTS.md) | Dara |
| `src/proxy.ts`, `src/lib/supabase/middleware.ts` | Papel, allowlist, 403 em `/api` | Dex |
| `src/lib/auth/rotas.ts` (novo), `src/lib/auth/papel.ts` (novo, `server-only`) | Allowlist e `exigirPapel` | Dex |
| `src/lib/navigation/menu.ts`, `src/components/AppShell.tsx`, `CommandPalette` | Menu por papel | Dex |
| `src/app/api/chat/route.ts`, `src/app/api/cerebro/sso/route.ts`, `src/app/api/cerebro/sso-embed/route.ts` | `exigirPapel('admin')` | Dex |
| `src/app/configuracoes/usuarios/*` (novo), `src/lib/supabase/admin.ts` (novo, `server-only`, service_role) | Tela de usuários | Dex + Uma (tela) |
| `src/app/sem-acesso/page.tsx` (novo) | Falha fechada | Dex |
| Telas de Estoque e Vendas (botões de escrita) | Esconder para o vendedor | Dex + Uma |
| `tests/*` | Testes de `rotas.ts`/`menu.ts` por papel | Dex |
| Vercel env `SUPABASE_SERVICE_ROLE_KEY` (Production) | Só se for a opção 2 da §6 | Gage |

---

## 10. Riscos

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| R1 | Escrita do browser em tela liberada ao vendedor (FIPE em lote, flags, `kpi_snapshots` via `migracao.ts`) passa a falhar | Erro na tela do vendedor | Mapear com o Dex as escritas disparadas automaticamente em `/`, `/veiculos` e `/vendas`; esconder ou condicionar ao admin (D6) |
| R2 | `veiculos_atual` escolhe o "último snapshot **com linhas visíveis**". Se a loja do vendedor vier vazia no último snapshot, ele vê um snapshot **velho** como se fosse o atual | Dado errado e silencioso | Trocar por `estoque_snapshot_atual_id()` (DEFINER) na 059 |
| R3 | Helpers chamados por linha (sem `(select …)`) | Lentidão em `veiculos` (774 mil linhas) | Padrão `(select fn())` obrigatório; teste T10; review da Quinn |
| R4 | Snapshots históricos da loja permitem ao vendedor ver o estoque passado (inclusive carros que colegas venderam; o preço de venda e a margem do colega **não**, pois ficam em `vendas`) | Baixo; é "estoque da loja dele" | Aceitar ou restringir a `veiculos_atual` (D7) |
| R5 | Tela pensada para "todas as lojas" (participação por loja, rankings) mostra 100% numa loja só | Confusão visual | Uma revisa as telas liberadas; esconder os blocos comparativos para o vendedor |
| R6 | Primeira vez com service_role dentro do Next | Vazamento da chave ou bypass se uma Action esquecer a guarda | `server-only`, a guarda como primeira linha, e review da Quinn focado nisso |
| R7 | Signup público ligado no Supabase Auth | Conta não autorizada (vê nada pela falha fechada, mas existe) | Desligar o signup |
| R8 | `vendedor_codigo` muda no NBS (vendedor recadastrado) | Vendedor "perde" vendas antigas | Hoje não há evidência disso. Se ocorrer, `vendedor_codigo` vira `text[]` no perfil, o que não muda as policies, só o helper |
| R9 | Cérebro (`cerebro_leitor`) vê tudo | Se um vendedor acessar o chat, recebe dados de todas as lojas | Bloqueio de `/chat*` e `/api/chat` + `/api/cerebro/*` no proxy **e** no servidor |
| R10 | Policies esquecidas em tabela nova no futuro | Vazamento | Checklist da Dara: toda tabela nova nasce com `select` escopado + `write_admin`; query de auditoria em `pg_policies` procurando `authenticated_all_access` remanescente |

---

## 11. Decisões (respondidas pelo Marcos em 10/12/2026)

| # | Pergunta | Proposta da Aria | **Decisão do Marcos** | Onde isso aparece no SQL |
|---|---|---|---|---|
| D1 | Vendedor multi-loja: o estoque mostra todas as lojas vinculadas ou só uma? | Todas as marcadas (`cod_empresas[]`) | **Vendedor é FIXO a uma loja** (estoque só dessa loja). O modelo continua aceitando várias lojas, mas o uso é uma | `perfis.cod_empresas int[]` com check de pelo menos 1; cadastro com `array[<loja>]` |
| D2 | Vendas feitas em outra loja aparecem? | Sim, escopo só por `vendedor_codigo` | **Sim: vê todas as vendas em que ele é o vendedor, inclusive de carros de outras lojas.** Não filtra loja nas vendas | `vendas.perfil_select`: `vendedor_codigo = auth_vendedor_codigo()` |
| D3 | `vendedor_recebeu` dá visibilidade? | Não | **Não** | Nenhuma policy usa `vendedor_recebeu` (teste T3c) |
| D4 | Repasses, Conferência Auto Avaliar e Leads | Admin-only | **Sem acesso** | `repasses*`, `leads`, `lead_interesses`, `mesa_*`: SELECT só admin |
| D5 | Edita flag, brinde, preço-alvo, cautelar? | Não | **Não: somente leitura** | Nenhuma policy de escrita para não-admin |
| D6 | Dispara atualização de FIPE? | Não | **Não** | `fipe_batch`/`fipe_cache` sem escrita para não-admin |
| D7 | Histórico de snapshots da loja | Sim | **Sim, o histórico da loja dele (sem dados de venda de colegas)** | `veiculos` E-loja em todos os snapshots; `vendas`/`custos_detalhados` E-vend (teste T4e) |
| D8 | Visão geral para o vendedor | Mantém recortada | **A Visão geral atual, só recortada pelo RLS** | Sem mudança de tela; `kpi_snapshots` é admin-only (ver R1) |
| D9 | Fluxo de conta | Opção 1 no piloto | **Piloto: conta criada pelo Dashboard do Supabase + função admin para o perfil.** Tela de usuários fica para depois | `admin_salvar_perfil(...)` e `admin_definir_ativo(...)` (058) |
| D10 | Exporta custo, valoriza e margem do estoque da loja | Sim, decisão consciente | **Sim, pode exportar** | Colunas de custo em `veiculos`/`custos_estoque_detalhado` liberadas por loja |
| D11 | Segundo admin | Ter 2 admins | **Revista em 11/12/2026: dois admins, ambos com acesso total** (inclusive relatórios salvos públicos; o privado só o autor vê) | Ordem: 058 com 1 usuário em `auth.users` → criar a 2ª conta no Dashboard → `select public.admin_salvar_perfil('<e-mail>','admin','<Nome>');` → ensaio 059 → 059. As funções admin continuam impedindo desativar ou rebaixar o último admin ativo |

## 12. Handoff

- **@dara-data-engineer**: §2 (forma de `perfis`, opção 2 de lojas), §3.2 (helpers), §4 (policies por objeto), §7 (migrations 058/059 + rollback), testes T1–T10 e T13.
- **@uma-ux**: tela `/configuracoes/usuarios`, `/sem-acesso`, menu do vendedor, blocos comparativos a esconder (R5), D8.
- **@dex-dev**: §5 (proxy, allowlist, `exigirPapel`), §6 (Server Actions), R1 (mapear escritas automáticas), §9.
- **@quinn-qa**: bateria §8 como critério de aceite; foco em R3 e R6.
- **@gage-devops**: env `SUPABASE_SERVICE_ROLE_KEY` na Vercel (se D9 = opção 2); deploy da Fase 4 antes da 059.

---

## 13. Implementação no banco (Dara, 10/12/2026)

| Arquivo | Papel |
|---|---|
| `supabase/migrations/058_perfis_e_helpers.sql` | Fase 1, inócua: `perfis`, helpers, `estoque_snapshot_atual_id()`, `auth_exigir_admin()`, `admin_salvar_perfil`, `admin_definir_ativo`, trigger que espelha o papel em `app_metadata`, e o único usuário de `auth.users` como admin (sem e-mail no arquivo; aborta se houver 0 ou 2+ usuários) |
| `supabase/ensaios/059_ensaio.sql` | Fase 2: aplica a 059 numa transação, roda T0–T13 como admin e como um vendedor fictício da loja 71, mostra o relatório como erro proposital e desfaz tudo |
| `supabase/migrations/059_rls_por_perfil.sql` | Fase 3: policies `perfil_select` e `perfil_admin_insert/update/delete` em todas as tabelas do §4.1, `veiculos_atual` com o snapshot atual sem RLS, guardas em `fila_disparo_whatsapp` e `marcar_lead_contatado`, revoke de anon/PUBLIC nos 3 importadores. Aborta sem admin ativo |
| `supabase/rollback/059_rollback.sql` | Volta exatamente ao estado de 10/12/2026 (policies, view, funções, grants) |
| `supabase/rollback/058_rollback.sql` | Remove a fundação (só depois do rollback da 059) |

Diferenças em relação ao rascunho do §4:
- As policies "L" exigem **perfil ativo** (`auth_papel() is not null`), não só estar logado. Assim, um perfil desativado (ou uma conta sem perfil) vê 0 linhas em tudo (falha fechada, T9).
- Nas funções `mesa_*` e `importar_*` (INVOKER) **não** foi posta a guarda `auth_is_admin()`: o RLS só-admin já barra todas as escritas delas, e reescrever esses corpos longos traria risco sem ganho de segurança. Fica como melhoria opcional.
- `custos_detalhados` usa o helper `auth_placas_visiveis()` (placas normalizadas das vendas dele).
- Todas as policies com array usam cast explícito (`(select public.auth_lojas())::integer[]`, `(select public.auth_chassis_visiveis())::text[]`, `(select public.auth_placas_visiveis())::text[]`). Correção do FAIL da Quinn: sem cast, ANY(subquery) → 42883.
- 058 e 059 começam com uma trava de transação única (mesma do ensaio): se o editor rodasse instrução por instrução, elas param antes de criar qualquer coisa.
- `fila_disparo_whatsapp` e `marcar_lead_contatado` passam a ter `search_path = public, pg_temp` (o rollback volta ao `public` original).

### 13.1 Limitações conhecidas do escopo (aceitas no piloto)

| # | Situação | Efeito para o vendedor | Por que ficou assim / saída futura |
|---|---|---|---|
| L1 | **Histórico × tabelas por chassi.** `veiculos` libera todos os snapshots da loja (D7), mas `cautelar`, `fipe_batch`, `preco_alvo`, `reprecificacao_sugerida`, `veiculos_flags` e `veiculos_origem_cache` usam `auth_chassis_visiveis()` = estoque **atual** da loja ∪ vendas dele | Num snapshot antigo, um carro que saiu da loja (vendido por colega, transferido) aparece em `veiculos`, mas a FIPE, a cautelar, as flags e a origem dele vêm vazias | Abrir essas tabelas para "todo chassi que já passou pela loja" custaria um array com milhares de chassis a cada consulta. Se o histórico precisar desses dados, trocar o helper por um `exists` em `veiculos` com índice `(chassi, cod_empresa)` |
| L2 | **Placa revendida em `custos_detalhados`.** A tabela só tem `placa` (única) e casa com as vendas do vendedor por placa normalizada | Se a mesma placa foi vendida duas vezes (o carro voltou e foi revendido por um colega), o vendedor vê a linha de custos daquela placa, que pode ser a da venda do colega. Como a placa é única na tabela, existe uma linha só por placa | `custos_detalhados` não tem chassi nem data de venda vinculada ao vendedor. Correção definitiva: gravar `chassi` (ou `venda_id`) em `custos_detalhados` no sync e filtrar por ele |

