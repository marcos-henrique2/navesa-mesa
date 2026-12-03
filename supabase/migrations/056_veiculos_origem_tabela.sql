-- Navesa Mesa — 056: origem do chassi MATERIALIZADA em tabela (fim dos timeouts de veiculos_origem)
--
-- Incidente recorrente: painel /vendas-usados-matriz → "Não consegui carregar as vendas".
--   listLojaOrigemPorChassis: canceling statement due to statement timeout
-- App (PostgREST, role authenticated, statement_timeout = 8 s), lotes de 500:
--   veiculos_origem?select=chassi,cod_empresa&chassi=in.(...)
--
-- Causa estrutural: toda versão da view (038 DISTINCT ON, 050 LATERAL, 053 DISTINCT ON)
-- DERIVA a origem de `veiculos`, que guarda um snapshot COMPLETO do estoque a cada 2 h
-- (~1.100 linhas). Em 2026-12-03: 702.607 linhas para só 3.863 chassis distintos (~182
-- linhas por chassi). Mesmo com o filtro empurrado pro índice (053), cada chassi pedido
-- lê todas as suas linhas + RLS — o custo cresce com o tempo e volta a passar de 8 s.
--
-- Correção: a origem vira uma TABELA pequena (1 linha por chassi), mantida por triggers
-- em `veiculos`. A view `veiculos_origem` continua existindo com as MESMAS 21 colunas e
-- passa a ler da tabela → app, export e cérebro não mudam. Consulta do app vira lookup
-- por PK em ~3,9 mil linhas (ms), independente do tamanho de `veiculos`.
--
-- SEMÂNTICA (idêntica à 053): origem de um chassi = linha de `veiculos` com MENOR
-- snapshot_id. Desempate determinístico por `id` (na prática não ocorre: UNIQUE
-- (snapshot_id, chassi); snapshot_id é nullable na tabela mas tem 0 nulos — tratado como
-- NULLS LAST, igual ao ORDER BY da 053).
--
-- MANUTENÇÃO (triggers FOR EACH STATEMENT com transition tables — 1 disparo por INSERT/
-- DELETE/UPDATE, não por linha; o sync insere em lotes de 250):
--   • AFTER INSERT  → upsert das origens dos chassis do lote. ON CONFLICT só SUBSTITUI se a
--     linha nova for mais antiga: (snapshot_id NULLS LAST, id) menor que a guardada. Não
--     assume que todo insert é mais novo (upload manual de planilha antiga, reprocessamento).
--   • AFTER DELETE  → NECESSÁRIO. O sync faz ROLLBACK de snapshot com falha via
--     `DELETE FROM estoque_snapshots WHERE id = X` (src/lib/data/snapshot-estoque.ts,
--     removerSnapshot) e o ON DELETE CASCADE apaga as linhas de `veiculos` — inclusive a
--     linha de origem de chassi que apareceu PELA PRIMEIRA VEZ naquele snapshot (o trigger
--     de INSERT já a teria gravado no cache). Triggers do filho disparam também no cascade.
--     Recalcula só os chassis cuja linha de origem (mesmo id) saiu; se o chassi não tem mais
--     linha nenhuma, sai do cache. A poda da 055 nunca apaga linha de origem → o trigger não
--     acha nada e custa só um hash join do lote com ~3,9 mil linhas.
--   • AFTER UPDATE  → NECESSÁRIO. scripts/sync-nbs/calcular-markup-estoque.ts faz UPDATE de
--     custo_total (coluna da view) no snapshot da rodada; se o chassi é novo, essa linha É a
--     origem. Recalcula os chassis cuja linha de origem foi alterada, ou cuja (chassi,
--     snapshot_id) mudou.
--   • AFTER TRUNCATE → esvazia o cache.
--   Todas as escritas acontecem na MESMA transação do comando em `veiculos`: rollback do
--   comando desfaz o cache junto.
--
-- SEGURANÇA: tabela com RLS e políticas equivalentes às de `veiculos` (só SELECT).
-- Ninguém além do dono (postgres) escreve: INSERT/UPDATE/DELETE/TRUNCATE revogados de
-- anon/authenticated/service_role; as funções são SECURITY DEFINER com search_path fixo e
-- EXECUTE revogado de public/anon/authenticated/service_role (trigger dispara mesmo assim —
-- privilégio de EXECUTE da função de trigger só é checado no CREATE TRIGGER).
-- anon: sem SELECT na tabela (antes recebia 0 linhas por falta de policy; agora a view
-- responde "permission denied" para anon — o app não consulta sem login).
--
-- DRIFT / REPARO: `select * from public.veiculos_origem_cache_reconciliar();` recalcula
-- tudo a partir de `veiculos` (é o próprio backfill). Use se a verificação do fim do
-- arquivo divergir (ex.: corrida rara de DELETE e INSERT concorrentes no mesmo chassi).
--
-- CUSTO NO SYNC: por lote de 250 linhas, 1 upsert com ≤250 lookups por PK → ms. Não
-- ameaça o statement_timeout de 8 s dos inserts do sync.
--
-- ORDEM COM A 055: aplicar a 056 ANTES do roteiro manual da primeira poda da 055 (a 056 é
-- a correção do incidente e independe da 055). O roteiro da 055 foi ajustado para conferir
-- contra a derivação direta de `veiculos`, não contra a view (que depois da 056 lê o cache).
--
-- APLICAÇÃO: colar o arquivo INTEIRO no SQL Editor numa única execução (uma transação:
-- triggers + backfill + troca da view são atômicos; o CREATE TRIGGER trava INSERT em
-- `veiculos` até o COMMIT, então nenhuma linha escapa entre backfill e trigger). Fora das
-- horas pares (sync). Backfill medido: ~3,9 mil chassis, ~7–10 s (escrita em veiculos bloqueada nesse intervalo).
--
-- IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE (função/trigger/view),
-- DROP POLICY IF EXISTS, backfill por upsert. Rodar 2× não falha nem muda nada.
--
-- ROLLBACK: reaplicar o CREATE OR REPLACE VIEW da 053 e então
--   drop trigger if exists veiculos_origem_cache_ins   on public.veiculos;
--   drop trigger if exists veiculos_origem_cache_del   on public.veiculos;
--   drop trigger if exists veiculos_origem_cache_upd   on public.veiculos;
--   drop trigger if exists veiculos_origem_cache_trunc on public.veiculos;
--   drop function if exists public.veiculos_origem_cache_trg_ins(), public.veiculos_origem_cache_trg_del(),
--     public.veiculos_origem_cache_trg_upd(), public.veiculos_origem_cache_trg_trunc(),
--     public.veiculos_origem_cache_reconciliar(), public.veiculos_origem_cache_recalcular(text[]);
--   drop table if exists public.veiculos_origem_cache;
--
-- ATENÇÃO pra mudanças futuras: coluna nova na view exige coluna nova no cache + nos
-- INSERT/UPDATE de veiculos_origem_cache_recalcular e veiculos_origem_cache_trg_ins.

set local statement_timeout = '5min';

-- Índice que sustenta recálculo e backfill (existe desde 038/050/053; garante).
create index if not exists idx_veiculos_chassi_snapshot on public.veiculos (chassi, snapshot_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Tabela (mesmas colunas e tipos da view 053; só id e chassi NOT NULL — se `veiculos`
--    afrouxar um NOT NULL no futuro, o trigger não pode derrubar o insert do sync)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.veiculos_origem_cache (
  id                 bigint        not null,
  snapshot_id        bigint,
  cod_empresa        integer,
  chassi             text          primary key,
  placa              text,
  marca              text,
  modelo             text,
  ano_fabricacao     smallint,
  ano_modelo         smallint,
  cor_externa        text,
  combustivel        text,
  km                 integer,
  patio              text,
  descricao_situacao text,
  preco_venda        numeric(12,2),
  valor_aquisicao    numeric(12,2),
  custo_total        numeric(12,2),
  dias_patio         integer,
  data_entrada       timestamptz,
  vendedor_recebeu   text,
  cod_proposta       text
);

comment on table public.veiculos_origem_cache is
  'Origem de cada chassi (linha de veiculos com MENOR snapshot_id; desempate por id) — 1 linha por chassi. '
  'Mantida SÓ por triggers em public.veiculos (056); não escrever à mão. Lida pela view veiculos_origem. '
  'Reparo: select * from public.veiculos_origem_cache_reconciliar();';

alter table public.veiculos_origem_cache enable row level security;

-- Privilégios: default ACL do Supabase dá tudo a anon/authenticated/service_role em public.
revoke all on table public.veiculos_origem_cache from public, anon, authenticated, service_role;
grant select on table public.veiculos_origem_cache to authenticated, service_role;

drop policy if exists authenticated_select on public.veiculos_origem_cache;
create policy authenticated_select on public.veiculos_origem_cache
  for select to authenticated
  using ((select auth.uid()) is not null);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then  -- ver 051
    execute 'grant select on table public.veiculos_origem_cache to cerebro_leitor';
    execute 'drop policy if exists cerebro_leitor_select on public.veiculos_origem_cache';
    execute 'create policy cerebro_leitor_select on public.veiculos_origem_cache '
            'for select to cerebro_leitor using (true)';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Recálculo autoritativo de um conjunto de chassis (usado por DELETE/UPDATE/reparo)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.veiculos_origem_cache_recalcular(p_chassis text[])
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_up  bigint := 0;
  v_del bigint := 0;
begin
  if p_chassis is null or cardinality(p_chassis) = 0 then
    return 0;
  end if;

  insert into public.veiculos_origem_cache as c (
    id, snapshot_id, cod_empresa, chassi, placa, marca, modelo, ano_fabricacao, ano_modelo,
    cor_externa, combustivel, km, patio, descricao_situacao, preco_venda, valor_aquisicao,
    custo_total, dias_patio, data_entrada, vendedor_recebeu, cod_proposta
  )
  select o.*
    from (select distinct u.chassi from unnest(p_chassis) as u(chassi) where u.chassi is not null) k
    cross join lateral (
      select v.id, v.snapshot_id, v.cod_empresa, v.chassi, v.placa, v.marca, v.modelo,
             v.ano_fabricacao, v.ano_modelo, v.cor_externa, v.combustivel, v.km, v.patio,
             v.descricao_situacao, v.preco_venda, v.valor_aquisicao, v.custo_total,
             v.dias_patio, v.data_entrada, v.vendedor_recebeu, v.cod_proposta
        from public.veiculos v
       where v.chassi = k.chassi                       -- Index Cond em idx_veiculos_chassi_snapshot
       order by v.snapshot_id nulls last, v.id
       limit 1
    ) o
  on conflict (chassi) do update set
    id = excluded.id, snapshot_id = excluded.snapshot_id, cod_empresa = excluded.cod_empresa,
    placa = excluded.placa, marca = excluded.marca, modelo = excluded.modelo,
    ano_fabricacao = excluded.ano_fabricacao, ano_modelo = excluded.ano_modelo,
    cor_externa = excluded.cor_externa, combustivel = excluded.combustivel, km = excluded.km,
    patio = excluded.patio, descricao_situacao = excluded.descricao_situacao,
    preco_venda = excluded.preco_venda, valor_aquisicao = excluded.valor_aquisicao,
    custo_total = excluded.custo_total, dias_patio = excluded.dias_patio,
    data_entrada = excluded.data_entrada, vendedor_recebeu = excluded.vendedor_recebeu,
    cod_proposta = excluded.cod_proposta
  where row(c.*) is distinct from row(excluded.*);     -- recálculo é a verdade; só grava se mudou
  get diagnostics v_up = row_count;

  -- Chassi que ficou sem nenhuma linha em veiculos sai do cache (a view 053 também o perderia).
  delete from public.veiculos_origem_cache c
   where c.chassi = any (p_chassis)
     and not exists (select 1 from public.veiculos v where v.chassi = c.chassi);
  get diagnostics v_del = row_count;

  return v_up + v_del;
end;
$$;

comment on function public.veiculos_origem_cache_recalcular(text[]) is
  'Recalcula (a partir de veiculos) a origem dos chassis dados e grava em veiculos_origem_cache; '
  'remove do cache chassi sem linha em veiculos. Retorna linhas alteradas. Interna (056).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Funções de trigger
-- ─────────────────────────────────────────────────────────────────────────────
-- INSERT: origem candidata = menor (snapshot_id, id) do próprio lote; substitui a guardada
-- só se for MAIS ANTIGA. Não toca em veiculos (só no lote) → custo proporcional ao lote.
create or replace function public.veiculos_origem_cache_trg_ins()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.veiculos_origem_cache as c (
    id, snapshot_id, cod_empresa, chassi, placa, marca, modelo, ano_fabricacao, ano_modelo,
    cor_externa, combustivel, km, patio, descricao_situacao, preco_venda, valor_aquisicao,
    custo_total, dias_patio, data_entrada, vendedor_recebeu, cod_proposta
  )
  select distinct on (n.chassi)
         n.id, n.snapshot_id, n.cod_empresa, n.chassi, n.placa, n.marca, n.modelo,
         n.ano_fabricacao, n.ano_modelo, n.cor_externa, n.combustivel, n.km, n.patio,
         n.descricao_situacao, n.preco_venda, n.valor_aquisicao, n.custo_total,
         n.dias_patio, n.data_entrada, n.vendedor_recebeu, n.cod_proposta
    from novas n
   where n.chassi is not null
   order by n.chassi, n.snapshot_id nulls last, n.id
  on conflict (chassi) do update set
    id = excluded.id, snapshot_id = excluded.snapshot_id, cod_empresa = excluded.cod_empresa,
    placa = excluded.placa, marca = excluded.marca, modelo = excluded.modelo,
    ano_fabricacao = excluded.ano_fabricacao, ano_modelo = excluded.ano_modelo,
    cor_externa = excluded.cor_externa, combustivel = excluded.combustivel, km = excluded.km,
    patio = excluded.patio, descricao_situacao = excluded.descricao_situacao,
    preco_venda = excluded.preco_venda, valor_aquisicao = excluded.valor_aquisicao,
    custo_total = excluded.custo_total, dias_patio = excluded.dias_patio,
    data_entrada = excluded.data_entrada, vendedor_recebeu = excluded.vendedor_recebeu,
    cod_proposta = excluded.cod_proposta
  -- Mesma ordem da view: snapshot_id ASC NULLS LAST, depois id. Linha nova só vence se for
  -- estritamente mais antiga (insert de snapshot normal, mais novo, não muda nada).
  where (coalesce(excluded.snapshot_id, 9223372036854775807), excluded.id)
      < (coalesce(c.snapshot_id,        9223372036854775807), c.id);
  return null;
end;
$$;

-- DELETE: só os chassis cuja linha de ORIGEM (mesmo id) foi apagada são recalculados.
create or replace function public.veiculos_origem_cache_trg_del()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_chassis text[];
begin
  select array_agg(distinct c.chassi)
    into v_chassis
    from apagadas a
    join public.veiculos_origem_cache c on c.chassi = a.chassi and c.id = a.id;

  if v_chassis is not null then
    perform public.veiculos_origem_cache_recalcular(v_chassis);
  end if;
  return null;
end;
$$;

-- UPDATE: recalcula se a linha de origem mudou (ex.: custo_total do markup) ou se alguma
-- linha trocou de chassi/snapshot_id (pode virar origem nova ou deixar de ser).
create or replace function public.veiculos_origem_cache_trg_upd()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_chassis text[];
begin
  select array_agg(distinct x.chassi)
    into v_chassis
    from (
      select a.chassi
        from antigas a
        join public.veiculos_origem_cache c on c.chassi = a.chassi and c.id = a.id
      union
      select n.chassi
        from novas n
        join antigas a on a.id = n.id
       where (n.chassi, n.snapshot_id) is distinct from (a.chassi, a.snapshot_id)
    ) x;

  if v_chassis is not null then
    perform public.veiculos_origem_cache_recalcular(v_chassis);
  end if;
  return null;
end;
$$;

create or replace function public.veiculos_origem_cache_trg_trunc()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.veiculos_origem_cache;
  return null;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Reparo / backfill: recalcula TODOS os chassis de veiculos e remove órfãos do cache.
--    Distintos via "skip scan" recursivo em idx_veiculos_chassi (3,9 mil saltos em vez de
--    ler 700 mil linhas); origem por chassi via idx_veiculos_chassi_snapshot (LIMIT 1).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.veiculos_origem_cache_reconciliar()
returns table (chassis_em_veiculos bigint, linhas_alteradas bigint, orfas_removidas bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_chassis text[];
  v_alt     bigint;
  v_orf     bigint;
begin
  with recursive d(chassi) as (
    select min(v.chassi) from public.veiculos v
    union all
    select (select min(v.chassi) from public.veiculos v where v.chassi > d.chassi)
      from d
     where d.chassi is not null
  )
  select coalesce(array_agg(d.chassi), '{}') into v_chassis from d where d.chassi is not null;

  v_alt := public.veiculos_origem_cache_recalcular(v_chassis);

  delete from public.veiculos_origem_cache c
   where not exists (select 1 from public.veiculos v where v.chassi = c.chassi);
  get diagnostics v_orf = row_count;

  return query select cardinality(v_chassis)::bigint, v_alt, v_orf;
end;
$$;

comment on function public.veiculos_origem_cache_reconciliar() is
  'Backfill/reparo do veiculos_origem_cache (056): recalcula a origem de todos os chassis de '
  'veiculos e remove órfãos. Idempotente. Rodar no SQL Editor (postgres).';

-- EXECUTE só pro dono (postgres). Trigger dispara independentemente disso.
do $$
declare f text;
begin
  foreach f in array array[
    'public.veiculos_origem_cache_recalcular(text[])',
    'public.veiculos_origem_cache_trg_ins()',
    'public.veiculos_origem_cache_trg_del()',
    'public.veiculos_origem_cache_trg_upd()',
    'public.veiculos_origem_cache_trg_trunc()',
    'public.veiculos_origem_cache_reconciliar()'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
      execute format('revoke all on function %s from cerebro_leitor', f);
    end if;
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Triggers (statement-level; transition table exige um trigger por evento)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace trigger veiculos_origem_cache_ins
  after insert on public.veiculos
  referencing new table as novas
  for each statement execute function public.veiculos_origem_cache_trg_ins();

create or replace trigger veiculos_origem_cache_del
  after delete on public.veiculos
  referencing old table as apagadas
  for each statement execute function public.veiculos_origem_cache_trg_del();

create or replace trigger veiculos_origem_cache_upd
  after update on public.veiculos
  referencing old table as antigas new table as novas
  for each statement execute function public.veiculos_origem_cache_trg_upd();

create or replace trigger veiculos_origem_cache_trunc
  after truncate on public.veiculos
  for each statement execute function public.veiculos_origem_cache_trg_trunc();

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Backfill (mesma transação, DEPOIS dos triggers: o CREATE TRIGGER segura o lock que
--    bloqueia INSERT em veiculos até o COMMIT → nenhuma linha fica de fora)
-- ─────────────────────────────────────────────────────────────────────────────
select * from public.veiculos_origem_cache_reconciliar();

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. View passa a ler do cache (mesmas 21 colunas, mesma ordem e tipos → CREATE OR REPLACE
--    preserva grants e não abre janela sem view)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.veiculos_origem
with (security_invoker = true) as
select
  c.id,
  c.snapshot_id,
  c.cod_empresa,
  c.chassi,
  c.placa,
  c.marca,
  c.modelo,
  c.ano_fabricacao,
  c.ano_modelo,
  c.cor_externa,
  c.combustivel,
  c.km,
  c.patio,
  c.descricao_situacao,
  c.preco_venda,
  c.valor_aquisicao,
  c.custo_total,
  c.dias_patio,
  c.data_entrada,
  c.vendedor_recebeu,
  c.cod_proposta
from public.veiculos_origem_cache c;

comment on view public.veiculos_origem is
  'Loja de origem de cada chassi = linha de veiculos do snapshot MAIS ANTIGO em que apareceu. '
  'Desde a 056 lê de veiculos_origem_cache (tabela mantida por trigger, 1 linha por chassi); '
  'antes derivava de veiculos (038/050/053) e estourava o statement_timeout. Diferente de '
  'veiculos_atual (snapshot mais recente). Usado no relatório VENDAS USADOS MATRIZ.';

-- Grants da 053 (GRANT é idempotente; CREATE OR REPLACE já preserva).
grant select on public.veiculos_origem to anon, authenticated, service_role;
-- Depois da 056 a view é auto-atualizável: tira escrita (defesa extra além do REVOKE no cache).
revoke insert, update, delete, truncate, references, trigger on public.veiculos_origem from anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    grant select on public.veiculos_origem to cerebro_leitor;  -- ver 051
  end if;
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- VERIFICAÇÃO (manual, após aplicar — cada bloco numa execução nova do SQL Editor)
-- ═════════════════════════════════════════════════════════════════════════════
-- (a) Contagem: tabela = chassis distintos de veiculos (esperado iguais; hoje ~3.863)
-- select (select count(*) from public.veiculos_origem_cache)      as cache,
--        (select count(distinct chassi) from public.veiculos)      as chassis_veiculos,
--        (select count(*) from public.veiculos_origem)             as view_origem;
--
-- (b) Conteúdo idêntico à derivação direta (semântica da 053) — as DUAS devem voltar 0 linhas:
-- with direto as (
--   select distinct on (v.chassi)
--          v.id, v.snapshot_id, v.cod_empresa, v.chassi, v.placa, v.marca, v.modelo,
--          v.ano_fabricacao, v.ano_modelo, v.cor_externa, v.combustivel, v.km, v.patio,
--          v.descricao_situacao, v.preco_venda, v.valor_aquisicao, v.custo_total,
--          v.dias_patio, v.data_entrada, v.vendedor_recebeu, v.cod_proposta
--     from public.veiculos v
--    order by v.chassi, v.snapshot_id nulls last, v.id
-- )
-- select 'falta_no_cache' as lado, * from (select * from direto
--                                          except select * from public.veiculos_origem_cache) a
-- union all
-- select 'sobra_no_cache', * from (select * from public.veiculos_origem_cache
--                                  except select * from direto) b;
--
-- (c) Consulta do app (500 chassis, como authenticated + RLS) — esperado: poucos ms,
--     Index Scan (ou Seq Scan de ~3,9 mil linhas) em veiculos_origem_cache, sem tocar veiculos:
-- begin;
-- create temp table _amostra on commit drop as
--   select chassi from public.veiculos_origem_cache order by md5(chassi) limit 500;
-- grant select on _amostra to authenticated;
-- set local role authenticated;
-- select set_config('request.jwt.claims',
--   '{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated"}', true);
-- explain (analyze, buffers)
--   select chassi, cod_empresa from public.veiculos_origem
--    where chassi = any (array(select chassi from _amostra));
-- rollback;
--
-- (d) Privilégios — esperado: tudo false, EXCETO view/tabela SELECT para authenticated = true.
-- select r.rolname,
--        has_function_privilege(r.rolname, 'public.veiculos_origem_cache_reconciliar()', 'execute')         as exec_reconciliar,
--        has_function_privilege(r.rolname, 'public.veiculos_origem_cache_recalcular(text[])', 'execute')    as exec_recalcular,
--        has_function_privilege(r.rolname, 'public.veiculos_origem_cache_trg_ins()', 'execute')            as exec_trg_ins,
--        has_table_privilege(r.rolname, 'public.veiculos_origem_cache', 'insert')                         as ins_cache,
--        has_table_privilege(r.rolname, 'public.veiculos_origem_cache', 'update')                         as upd_cache,
--        has_table_privilege(r.rolname, 'public.veiculos_origem_cache', 'delete')                         as del_cache,
--        has_table_privilege(r.rolname, 'public.veiculos_origem_cache', 'select')                         as sel_cache,
--        has_table_privilege(r.rolname, 'public.veiculos_origem', 'select')                               as sel_view
--   from pg_roles r
--  where r.rolname in ('anon', 'authenticated', 'service_role', 'cerebro_leitor');
--   -- esperado: exec_* = false para os 4; ins/upd/del_cache = false para os 4;
--   --           sel_cache = true para authenticated, service_role, cerebro_leitor; false para anon.
--   --           sel_view  = true para os 4 (grants da 053).
--
-- (e) Triggers e RLS:
-- select tgname, tgenabled from pg_trigger
--  where tgrelid = 'public.veiculos'::regclass and not tgisinternal order by tgname;  -- 4 linhas, 'O'
-- select relrowsecurity from pg_class where oid = 'public.veiculos_origem_cache'::regclass;  -- true
-- select policyname, roles, cmd, qual from pg_policies
--  where schemaname = 'public' and tablename = 'veiculos_origem_cache';
--
-- (f) Depois do próximo sync (hora par): repetir (a) e (b) — o snapshot novo deve ter
--     entrado pelo trigger sem divergência.
