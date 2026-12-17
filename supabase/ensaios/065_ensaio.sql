-- Navesa Mesa — ENSAIO da 065 (consignados no estoque)
--
-- O QUE FAZ: aplica a 065 DUAS VEZES (idempotência), confere estrutura (colunas, view com 31
-- colunas e consignado no fim, security_invoker, anon sem acesso, nada dependendo da view,
-- triggers da 056 intactos, contagem do estoque igual), testa a semeadura parcial dos consignados
-- no estoque_registrar_diff, depois aplica o ROLLBACK DUAS VEZES e confere a volta. No fim DESFAZ
-- TUDO.
--
-- COMO RODAR
--   1. SQL Editor → New query → cole ESTE ARQUIVO INTEIRO → Run (sem selecionar trecho).
--   2. O resultado aparece como ERRO, de propósito: a última instrução levanta uma exceção com o
--      relatório ("ENSAIO 065 — RESULTADO ..."). A exceção é o rollback de tudo. Procure FALHOU.
--   3. Se aparecer outro erro antes do relatório, nada foi gravado. Mande o erro para a Dara.
--
-- Exige 060, 061 e 063. Pode rodar com a 065 já aplicada (aí a seção R testa o rollback de verdade).
--
-- MEXE (SÓ DENTRO DA TRANSAÇÃO): marca 4 carros reais do snapshot atual como consignados, apaga
-- 5 linhas de estoque_estado e roda o diff como postgres (gera eventos/execuções). Tudo volta no
-- rollback final.
--
-- As seções "INÍCIO CÓPIA …" são cópias literais de supabase/migrations/065_veiculos_consignado.sql
-- e supabase/rollback/065_rollback.sql. Se um deles mudar, refazer as cópias.

-- ═════════════════════════════════════════════════════════════════════════════
-- A. PREPARAÇÃO
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('ensaio.txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('ensaio.txid', true), '') <> txid_current()::text then
    raise exception 'ENSAIO 065 ABORTADO: o editor não está rodando o script como uma transação única. Nada foi criado.';
  end if;
  if to_regprocedure('public.estoque_registrar_diff(text)') is null then
    raise exception 'ENSAIO 065 ABORTADO: estoque_registrar_diff não existe (aplique a 060/061 antes)';
  end if;
end
$$;

drop schema if exists ensaio_065 cascade;
create schema ensaio_065;

create table ensaio_065.resultado (
  n       serial primary key,
  teste   text,
  status  text,       -- PASSOU | FALHOU | ATENÇÃO | INFO
  detalhe text
);

create function ensaio_065.ok(p_teste text, p_cond boolean, p_detalhe text) returns void
language sql as $$
  insert into ensaio_065.resultado (teste, status, detalhe)
  values (p_teste, case when coalesce(p_cond, false) then 'PASSOU' else 'FALHOU' end, p_detalhe)
$$;

create function ensaio_065.reg(p_teste text, p_status text, p_detalhe text) returns void
language sql as $$
  insert into ensaio_065.resultado (teste, status, detalhe) values (p_teste, p_status, p_detalhe)
$$;

-- contagem do estoque antes de tudo (a 065 não pode mudar quantos carros a view mostra)
select set_config('ensaio.n_atual_antes', (select count(*) from public.veiculos_atual)::text, true);

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA 065 (1)
-- Navesa Mesa — 065: carros CONSIGNADOS no estoque
--
-- PEDIDO (Marcos, 17/12/2026): consignados aparecem no Estoque junto com os outros (selo +
-- filtro), entram em custo/margem/precificação/relatórios como qualquer carro, e o Estoque ganha
-- uma faixa com os consignados em estoque (os vendidos aparecem só na aba Vendas).
--
-- O QUE MUDA NO BANCO
--   1. veiculos.consignado      boolean not null default false
--   2. veiculos_atual           expõe a coluna (anexada NO FIM: create or replace não reordena)
--   3. estoque_estado.consignado boolean not null default false
--   4. estoque_registrar_diff   cópia da 061 + semeadura PARCIAL dos consignados (ver §4)
--
-- O QUE NÃO MUDA
--   • veiculos_origem_cache / triggers da 056: listam as colunas explicitamente (nada de v.*),
--     então a coluna nova não as afeta. ADD COLUMN não dispara o trigger de UPDATE.
--   • vendas: já tem `consignado` (sync de vendas traz NOVO_USADO IN ('U','C')).
--   • Grants: create or replace view preserva os da 063 (anon sem acesso). Não re-grantar aqui.
--
-- CUSTO / LOCK
--   ADD COLUMN com default constante e NOT NULL é só metadado no PG ≥ 11 (sem reescrever
--   veiculos, que guarda todos os snapshots). Pega ACCESS EXCLUSIVE por milissegundos; o
--   lock_timeout abaixo faz a migration FALHAR em vez de enfileirar atrás do sync. Se falhar
--   por lock_timeout, rode de novo fora da janela do sync (a cada 2h).
--
-- ORDEM DE DEPLOY (obrigatória)
--   1. Aplicar ESTA migration (SQL Editor, arquivo inteiro).
--   2. Só depois publicar o sync novo (FILTRO_ESTOQUE com consignados + campo `consignado`).
--      Sync novo antes da 065 = insert em veiculos falha (coluna inexistente) e o snapshot volta
--      atrás (gravarSnapshotEstoque) → estoque não atualiza até aplicar a 065.
--   Com a 065 aplicada e o sync antigo, nada muda: todo mundo fica consignado = false.
--
-- IDEMPOTENTE: rodar 2x = mesmo estado. Rollback: supabase/rollback/065_rollback.sql.
-- Ensaio: supabase/ensaios/065_ensaio.sql.

set local lock_timeout = '5s';

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. veiculos.consignado
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.veiculos
  add column if not exists consignado boolean not null default false;

comment on column public.veiculos.consignado is
  'Carro consignado (NBS.VEICULOS: NOVO_USADO = ''C'' e CONSIGNATO = ''S''). Entra em custo/margem/'
  'relatórios como os demais (decisão do Marcos, 17/12/2026); a tela mostra selo e filtro. '
  'Snapshots anteriores à 065 ficam false (o sync antigo excluía consignados).';

-- Sem índice: a coluna só é lida dentro do snapshot atual (~1.100 linhas, já filtrado por
-- idx_veiculos_snapshot). Índice em boolean de baixa seletividade só custaria escrita.

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. veiculos_atual (+ consignado no fim)
-- ═════════════════════════════════════════════════════════════════════════════
-- Corpo idêntico ao da 052 (conferido com pg_get_viewdef no remoto em 17/12/2026), com
-- `consignado` anexado como 31ª coluna. security_invoker continua explícito (ver 012/052).
create or replace view public.veiculos_atual
with (security_invoker = true) as
select
  id,
  snapshot_id,
  cod_empresa,
  chassi,
  placa,
  marca,
  modelo,
  ano_fabricacao,
  ano_modelo,
  cor_externa,
  combustivel,
  km,
  patio,
  descricao_situacao,
  preco_venda,
  valor_aquisicao,
  custo_total,
  dias_patio,
  data_entrada,
  vendedor_recebeu,
  cod_proposta,
  valoriza,
  custo_revisoes,
  custo_forplan,
  custo_holdback,
  custo_acessorios,
  custo_adm,
  custo_impostos,
  custo_comissoes,
  custo_despesas_gerais,
  consignado
from public.veiculos v
where v.snapshot_id = (
  select s.id
  from public.estoque_snapshots s
  where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
  order by s.id desc
  limit 1
);

comment on view public.veiculos_atual is
  'Estoque atual = veículos do snapshot MAIS RECENTE QUE TENHA VEÍCULOS (052). Snapshot vazio (sync que falhou após criar o snapshot) é ignorado. Snapshot parcial NÃO é detectado aqui (PR #62 + futura coluna estoque_snapshots.publicado). Inclui consignados desde a 065 (coluna consignado).';

-- ═════════════════════════════════════════════════════════════════════════════
-- 3. estoque_estado.consignado
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.estoque_estado
  add column if not exists consignado boolean not null default false;

comment on column public.estoque_estado.consignado is
  'Espelho de veiculos.consignado no último diff (065). Também marca se o estado já conhece '
  'consignados: enquanto nenhum for true, a 1ª rodada que os trouxer os semeia sem evento.';

-- ═════════════════════════════════════════════════════════════════════════════
-- 4. estoque_registrar_diff: semeadura parcial dos consignados
-- ═════════════════════════════════════════════════════════════════════════════
-- Cópia da 061 (seção 2) com as mudanças marcadas "065":
--   • temp table traz `consignado`;
--   • 1ª rodada com consignados (estado sem nenhum consignado = true): eles NÃO geram evento
--     'entrou' e ficam com entrou_em NULL (igual à semeadura global da 060). Sem isso, os ~37
--     consignados que já estavam no pátio virariam "novo" em todo relatório salvo ("Mudou
--     desde a visita") e inflariam o feed do diff;
--   • estado grava `consignado`; retorno ganha `consignados_semeados`; alerta informativo na
--     execução da semeadura.
-- create or replace preserva dono, grants e o revoke de anon (060/063).

create or replace function public.estoque_registrar_diff(p_origem text default 'nbs')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_exec     bigint;
  v_snap     bigint;
  v_n_atual  integer;
  v_n_total  integer;
  v_n_estq   integer;
  v_semeia   boolean;
  v_suprime  boolean := false;
  v_alerta   text;
  v_ent      integer := 0;
  v_sai      integer := 0;
  v_pat      integer := 0;
  v_loj      integer := 0;
  v_campo    integer := 0;
  v_consig_semeia boolean := false;   -- 065: 1ª rodada com consignados no estoque
  v_consig_sem    integer := 0;       -- 065: consignados semeados sem evento 'entrou'
begin
  if p_origem is null or p_origem not in ('nbs', 'fipe', 'aa', 'cron', 'manual') then
    raise exception 'estoque_registrar_diff: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;
  perform public.relatorio_exigir_admin();
  perform pg_advisory_xact_lock(hashtext('navesa.estoque_registrar_diff'));

  -- Estoque atual no formato do estado (round 2 = mesma régua do numeric(12,2))
  drop table if exists pg_temp.estoque_diff_atual;
  create temporary table estoque_diff_atual on commit drop as
  select distinct on (v.chassi)
         v.chassi,
         v.placa,
         v.snapshot_id,
         v.cod_empresa,
         v.patio,
         v.modelo,
         coalesce(v.consignado, false)      as consignado,       -- 065
         round(v.valor_aquisicao, 2)        as valor_aquisicao,
         round(v.valoriza, 2)               as valoriza,
         round(v.custo_total, 2)            as custo_total,
         round(v.custo_revisoes, 2)         as custo_revisoes,
         round(v.custo_forplan, 2)          as custo_forplan,
         round(v.custo_holdback, 2)         as custo_holdback,
         round(v.custo_acessorios, 2)       as custo_acessorios,
         round(v.custo_adm, 2)              as custo_adm,
         round(v.custo_impostos, 2)         as custo_impostos,
         round(v.custo_comissoes, 2)        as custo_comissoes,
         round(v.custo_despesas_gerais, 2)  as custo_despesas_gerais,
         round(v.preco_venda, 2)            as preco_venda,
         case when f.preco_fipe > 0
                   and f.score is not null
                   and (f.score >= 1.5                                   -- override manual (061)
                        or (f.score >= 0.6
                            and f.plausibilidade_verificada
                            and coalesce(f.fipe_referencia, '') <> ''))
              then round(f.preco_fipe, 2) end as fipe_confirmada,
         a.aa_id,
         round(a.valor_avaliado, 2)         as aa_valor_avaliado,
         round(a.valor_top_dealer, 2)       as aa_valor_top_dealer
    from public.veiculos_atual v
    left join public.fipe_batch f
           on f.chassi = v.chassi
    left join public.aa_avaliacao_vigente a
           on a.placa_norm = regexp_replace(upper(coalesce(v.placa, '')), '[^A-Z0-9]', '', 'g')
          and a.confiavel
   where coalesce(btrim(v.chassi), '') <> ''
   order by v.chassi, v.id desc;

  select count(*), max(snapshot_id) into v_n_atual, v_snap from pg_temp.estoque_diff_atual;
  select count(*), count(*) filter (where no_estoque) into v_n_total, v_n_estq from public.estoque_estado;

  v_semeia := (v_n_total = 0);

  -- 065: semeadura PARCIAL dos consignados. Na 1ª rodada em que o estoque traz consignados e o
  -- estado ainda não conhece nenhum (estado nunca teve consignado = true), eles entram no estado
  -- SEM evento 'entrou' e com entrou_em NULL, como na semeadura global da 060. Sem isso, os ~37
  -- consignados que já estavam no pátio virariam "novos" em todos os relatórios salvos.
  -- Da 2ª rodada em diante o estado já tem consignados e o diff volta ao normal.
  v_consig_semeia := not v_semeia
                     and exists (select 1 from pg_temp.estoque_diff_atual a where a.consignado)
                     and not exists (select 1 from public.estoque_estado e where e.consignado);
  if v_consig_semeia then
    select count(*) into v_consig_sem
      from pg_temp.estoque_diff_atual a
      left join public.estoque_estado e on e.chassi = a.chassi
     where a.consignado and (e.chassi is null or not e.no_estoque);
  end if;
  if v_semeia and v_n_atual = 0 then
    v_alerta := 'estoque veio vazio: nada semeado';
  elsif not v_semeia and v_n_estq > 0 and v_n_atual < v_n_estq * 0.8 then
    v_suprime := true;
    v_alerta := format('estoque veio com %s carros contra %s no estado (< 80%%): saídas NÃO registradas',
                       v_n_atual, v_n_estq);
  end if;

  if v_consig_semeia and v_alerta is null then
    v_alerta := format('semeadura de consignados: %s carro(s) entraram no estado sem evento de entrada', v_consig_sem);
  end if;

  insert into public.estoque_diff_execucao
    (origem, snapshot_id, linhas_estoque, linhas_estado, semeadura, saidas_suprimidas, alerta)
  values (p_origem, v_snap, v_n_atual, v_n_estq, v_semeia, v_suprime, v_alerta)
  returning id into v_exec;

  if not v_semeia then
    -- entrou: novo no estado, ou estava fora do estoque (voltou)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'entrou', a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      left join public.estoque_estado e on e.chassi = a.chassi
     where (e.chassi is null or not e.no_estoque)
       and not (v_consig_semeia and a.consignado);          -- 065
    get diagnostics v_ent = row_count;

    -- saiu (salvo guarda de sync parcial)
    if not v_suprime then
      insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, origem)
      select v_exec, e.chassi, e.placa, 'saiu', e.patio, 'nbs'
        from public.estoque_estado e
       where e.no_estoque
         and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
      get diagnostics v_sai = row_count;
    end if;

    -- mudou de pátio / de loja (só quem já estava no estoque)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_patio', e.patio, a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.patio is distinct from a.patio;
    get diagnostics v_pat = row_count;

    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes, depois, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_loja', e.cod_empresa, a.cod_empresa,
           e.cod_empresa::text, a.cod_empresa::text, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.cod_empresa is distinct from a.cod_empresa;
    get diagnostics v_loj = row_count;

    -- campos numéricos (por categoria — decisão Q5)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, campo, antes, depois, origem)
    select v_exec, a.chassi, a.placa, 'campo', x.campo, x.antes, x.depois, x.origem
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     cross join lateral (values
       ('valor_aquisicao',       e.valor_aquisicao,       a.valor_aquisicao,       'nbs'),
       ('valoriza',              e.valoriza,              a.valoriza,              'nbs'),
       ('custo_total',           e.custo_total,           a.custo_total,           'nbs'),
       ('custo_revisoes',        e.custo_revisoes,        a.custo_revisoes,        'nbs'),
       ('custo_forplan',         e.custo_forplan,         a.custo_forplan,         'nbs'),
       ('custo_holdback',        e.custo_holdback,        a.custo_holdback,        'nbs'),
       ('custo_acessorios',      e.custo_acessorios,      a.custo_acessorios,      'nbs'),
       ('custo_adm',             e.custo_adm,             a.custo_adm,             'nbs'),
       ('custo_impostos',        e.custo_impostos,        a.custo_impostos,        'nbs'),
       ('custo_comissoes',       e.custo_comissoes,       a.custo_comissoes,       'nbs'),
       ('custo_despesas_gerais', e.custo_despesas_gerais, a.custo_despesas_gerais, 'nbs'),
       ('preco_venda',           e.preco_venda,           a.preco_venda,           'nbs'),
       ('fipe',                  e.fipe_confirmada,       a.fipe_confirmada,       'fipe'),
       ('aa_valor_avaliado',     e.aa_valor_avaliado,     a.aa_valor_avaliado,     'aa'),
       ('aa_valor_top_dealer',   e.aa_valor_top_dealer,   a.aa_valor_top_dealer,   'aa')
     ) as x (campo, antes, depois, origem)
     where x.antes is distinct from x.depois;
    get diagnostics v_campo = row_count;
  end if;

  -- estado: upsert de quem está no estoque (só toca a linha se algo mudou)
  insert into public.estoque_estado as e
    (chassi, no_estoque, placa, cod_empresa, patio, modelo, consignado, valor_aquisicao, valoriza, custo_total,
     custo_revisoes, custo_forplan, custo_holdback, custo_acessorios, custo_adm,
     custo_impostos, custo_comissoes, custo_despesas_gerais, preco_venda, fipe_confirmada,
     aa_id, aa_valor_avaliado, aa_valor_top_dealer, entrou_em, saiu_em, voltou_em, atualizado_em)
  select a.chassi, true, a.placa, a.cod_empresa, a.patio, a.modelo, a.consignado, a.valor_aquisicao, a.valoriza, a.custo_total,
         a.custo_revisoes, a.custo_forplan, a.custo_holdback, a.custo_acessorios, a.custo_adm,
         a.custo_impostos, a.custo_comissoes, a.custo_despesas_gerais, a.preco_venda, a.fipe_confirmada,
         a.aa_id, a.aa_valor_avaliado, a.aa_valor_top_dealer,
         case when v_semeia or (v_consig_semeia and a.consignado) then null else now() end, null, null, now()
    from pg_temp.estoque_diff_atual a
  on conflict (chassi) do update set
         no_estoque            = true,
         placa                 = excluded.placa,
         cod_empresa           = excluded.cod_empresa,
         patio                 = excluded.patio,
         modelo                = excluded.modelo,
         consignado            = excluded.consignado,
         valor_aquisicao       = excluded.valor_aquisicao,
         valoriza              = excluded.valoriza,
         custo_total           = excluded.custo_total,
         custo_revisoes        = excluded.custo_revisoes,
         custo_forplan         = excluded.custo_forplan,
         custo_holdback        = excluded.custo_holdback,
         custo_acessorios      = excluded.custo_acessorios,
         custo_adm             = excluded.custo_adm,
         custo_impostos        = excluded.custo_impostos,
         custo_comissoes       = excluded.custo_comissoes,
         custo_despesas_gerais = excluded.custo_despesas_gerais,
         preco_venda           = excluded.preco_venda,
         fipe_confirmada       = excluded.fipe_confirmada,
         aa_id                 = excluded.aa_id,
         aa_valor_avaliado     = excluded.aa_valor_avaliado,
         aa_valor_top_dealer   = excluded.aa_valor_top_dealer,
         entrou_em             = case when e.no_estoque or (v_consig_semeia and excluded.consignado)
                                      then e.entrou_em else now() end,
         voltou_em             = case when e.no_estoque or (v_consig_semeia and excluded.consignado)
                                      then e.voltou_em else now() end,
         atualizado_em         = now()
   where (e.no_estoque, e.placa, e.cod_empresa, e.patio, e.modelo, e.consignado, e.valor_aquisicao, e.valoriza,
          e.custo_total, e.custo_revisoes, e.custo_forplan, e.custo_holdback, e.custo_acessorios,
          e.custo_adm, e.custo_impostos, e.custo_comissoes, e.custo_despesas_gerais, e.preco_venda,
          e.fipe_confirmada, e.aa_id, e.aa_valor_avaliado, e.aa_valor_top_dealer)
         is distinct from
         (true, excluded.placa, excluded.cod_empresa, excluded.patio, excluded.modelo, excluded.consignado,
          excluded.valor_aquisicao, excluded.valoriza, excluded.custo_total, excluded.custo_revisoes,
          excluded.custo_forplan, excluded.custo_holdback, excluded.custo_acessorios, excluded.custo_adm,
          excluded.custo_impostos, excluded.custo_comissoes, excluded.custo_despesas_gerais,
          excluded.preco_venda, excluded.fipe_confirmada, excluded.aa_id, excluded.aa_valor_avaliado,
          excluded.aa_valor_top_dealer);

  -- estado: saídas
  if not v_semeia and not v_suprime then
    update public.estoque_estado e
       set no_estoque = false, saiu_em = now(), atualizado_em = now()
     where e.no_estoque
       and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
  end if;

  update public.estoque_diff_execucao
     set eventos = v_ent + v_sai + v_pat + v_loj + v_campo, concluido_em = now()
   where id = v_exec;

  drop table if exists pg_temp.estoque_diff_atual;

  return jsonb_build_object(
    'execucao_id',       v_exec,
    'semeadura',         v_semeia,
    'linhas_estoque',    v_n_atual,
    'entraram',          v_ent,
    'sairam',            v_sai,
    'mudaram_patio',     v_pat,
    'mudaram_loja',      v_loj,
    'campos',            v_campo,
    'saidas_suprimidas', v_suprime,
    'consignados_semeados', v_consig_sem,
    'alerta',            v_alerta);
end;
$$;

comment on function public.estoque_registrar_diff(text) is
  'Diff do estoque (060): veiculos_atual × estoque_estado → estoque_evento. Idempotente; 1ª execução só '
  'semeia; sync parcial (< 80%) não gera saídas; 1ª rodada com consignados os semeia sem evento (065). '
  'Chamar no fim do sync NBS e do import AA.';

-- ═════════════════════════════════════════════════════════════════════════════
-- Verificação (manual, após aplicar)
-- ═════════════════════════════════════════════════════════════════════════════
-- select column_name, data_type, is_nullable, column_default from information_schema.columns
--  where table_schema = 'public' and table_name in ('veiculos','veiculos_atual','estoque_estado')
--    and column_name = 'consignado';                                   -- 3 linhas
-- select reloptions from pg_class where oid = 'public.veiculos_atual'::regclass;  -- {security_invoker=true}
-- select grantee, string_agg(privilege_type, ',') from information_schema.role_table_grants
--  where table_schema = 'public' and table_name = 'veiculos_atual' group by 1;     -- sem anon
-- select count(*), count(*) filter (where consignado) from public.veiculos_atual; -- N, 0 até o sync novo

-- ═════════════════════════════════════════════════════════════════════════════
-- FIM
-- ═════════════════════════════════════════════════════════════════════════════
-- FIM CÓPIA 065 (1)

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA 065 (2)
-- Navesa Mesa — 065: carros CONSIGNADOS no estoque
--
-- PEDIDO (Marcos, 17/12/2026): consignados aparecem no Estoque junto com os outros (selo +
-- filtro), entram em custo/margem/precificação/relatórios como qualquer carro, e o Estoque ganha
-- uma faixa com os consignados em estoque (os vendidos aparecem só na aba Vendas).
--
-- O QUE MUDA NO BANCO
--   1. veiculos.consignado      boolean not null default false
--   2. veiculos_atual           expõe a coluna (anexada NO FIM: create or replace não reordena)
--   3. estoque_estado.consignado boolean not null default false
--   4. estoque_registrar_diff   cópia da 061 + semeadura PARCIAL dos consignados (ver §4)
--
-- O QUE NÃO MUDA
--   • veiculos_origem_cache / triggers da 056: listam as colunas explicitamente (nada de v.*),
--     então a coluna nova não as afeta. ADD COLUMN não dispara o trigger de UPDATE.
--   • vendas: já tem `consignado` (sync de vendas traz NOVO_USADO IN ('U','C')).
--   • Grants: create or replace view preserva os da 063 (anon sem acesso). Não re-grantar aqui.
--
-- CUSTO / LOCK
--   ADD COLUMN com default constante e NOT NULL é só metadado no PG ≥ 11 (sem reescrever
--   veiculos, que guarda todos os snapshots). Pega ACCESS EXCLUSIVE por milissegundos; o
--   lock_timeout abaixo faz a migration FALHAR em vez de enfileirar atrás do sync. Se falhar
--   por lock_timeout, rode de novo fora da janela do sync (a cada 2h).
--
-- ORDEM DE DEPLOY (obrigatória)
--   1. Aplicar ESTA migration (SQL Editor, arquivo inteiro).
--   2. Só depois publicar o sync novo (FILTRO_ESTOQUE com consignados + campo `consignado`).
--      Sync novo antes da 065 = insert em veiculos falha (coluna inexistente) e o snapshot volta
--      atrás (gravarSnapshotEstoque) → estoque não atualiza até aplicar a 065.
--   Com a 065 aplicada e o sync antigo, nada muda: todo mundo fica consignado = false.
--
-- IDEMPOTENTE: rodar 2x = mesmo estado. Rollback: supabase/rollback/065_rollback.sql.
-- Ensaio: supabase/ensaios/065_ensaio.sql.

set local lock_timeout = '5s';

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. veiculos.consignado
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.veiculos
  add column if not exists consignado boolean not null default false;

comment on column public.veiculos.consignado is
  'Carro consignado (NBS.VEICULOS: NOVO_USADO = ''C'' e CONSIGNATO = ''S''). Entra em custo/margem/'
  'relatórios como os demais (decisão do Marcos, 17/12/2026); a tela mostra selo e filtro. '
  'Snapshots anteriores à 065 ficam false (o sync antigo excluía consignados).';

-- Sem índice: a coluna só é lida dentro do snapshot atual (~1.100 linhas, já filtrado por
-- idx_veiculos_snapshot). Índice em boolean de baixa seletividade só custaria escrita.

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. veiculos_atual (+ consignado no fim)
-- ═════════════════════════════════════════════════════════════════════════════
-- Corpo idêntico ao da 052 (conferido com pg_get_viewdef no remoto em 17/12/2026), com
-- `consignado` anexado como 31ª coluna. security_invoker continua explícito (ver 012/052).
create or replace view public.veiculos_atual
with (security_invoker = true) as
select
  id,
  snapshot_id,
  cod_empresa,
  chassi,
  placa,
  marca,
  modelo,
  ano_fabricacao,
  ano_modelo,
  cor_externa,
  combustivel,
  km,
  patio,
  descricao_situacao,
  preco_venda,
  valor_aquisicao,
  custo_total,
  dias_patio,
  data_entrada,
  vendedor_recebeu,
  cod_proposta,
  valoriza,
  custo_revisoes,
  custo_forplan,
  custo_holdback,
  custo_acessorios,
  custo_adm,
  custo_impostos,
  custo_comissoes,
  custo_despesas_gerais,
  consignado
from public.veiculos v
where v.snapshot_id = (
  select s.id
  from public.estoque_snapshots s
  where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
  order by s.id desc
  limit 1
);

comment on view public.veiculos_atual is
  'Estoque atual = veículos do snapshot MAIS RECENTE QUE TENHA VEÍCULOS (052). Snapshot vazio (sync que falhou após criar o snapshot) é ignorado. Snapshot parcial NÃO é detectado aqui (PR #62 + futura coluna estoque_snapshots.publicado). Inclui consignados desde a 065 (coluna consignado).';

-- ═════════════════════════════════════════════════════════════════════════════
-- 3. estoque_estado.consignado
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.estoque_estado
  add column if not exists consignado boolean not null default false;

comment on column public.estoque_estado.consignado is
  'Espelho de veiculos.consignado no último diff (065). Também marca se o estado já conhece '
  'consignados: enquanto nenhum for true, a 1ª rodada que os trouxer os semeia sem evento.';

-- ═════════════════════════════════════════════════════════════════════════════
-- 4. estoque_registrar_diff: semeadura parcial dos consignados
-- ═════════════════════════════════════════════════════════════════════════════
-- Cópia da 061 (seção 2) com as mudanças marcadas "065":
--   • temp table traz `consignado`;
--   • 1ª rodada com consignados (estado sem nenhum consignado = true): eles NÃO geram evento
--     'entrou' e ficam com entrou_em NULL (igual à semeadura global da 060). Sem isso, os ~37
--     consignados que já estavam no pátio virariam "novo" em todo relatório salvo ("Mudou
--     desde a visita") e inflariam o feed do diff;
--   • estado grava `consignado`; retorno ganha `consignados_semeados`; alerta informativo na
--     execução da semeadura.
-- create or replace preserva dono, grants e o revoke de anon (060/063).

create or replace function public.estoque_registrar_diff(p_origem text default 'nbs')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_exec     bigint;
  v_snap     bigint;
  v_n_atual  integer;
  v_n_total  integer;
  v_n_estq   integer;
  v_semeia   boolean;
  v_suprime  boolean := false;
  v_alerta   text;
  v_ent      integer := 0;
  v_sai      integer := 0;
  v_pat      integer := 0;
  v_loj      integer := 0;
  v_campo    integer := 0;
  v_consig_semeia boolean := false;   -- 065: 1ª rodada com consignados no estoque
  v_consig_sem    integer := 0;       -- 065: consignados semeados sem evento 'entrou'
begin
  if p_origem is null or p_origem not in ('nbs', 'fipe', 'aa', 'cron', 'manual') then
    raise exception 'estoque_registrar_diff: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;
  perform public.relatorio_exigir_admin();
  perform pg_advisory_xact_lock(hashtext('navesa.estoque_registrar_diff'));

  -- Estoque atual no formato do estado (round 2 = mesma régua do numeric(12,2))
  drop table if exists pg_temp.estoque_diff_atual;
  create temporary table estoque_diff_atual on commit drop as
  select distinct on (v.chassi)
         v.chassi,
         v.placa,
         v.snapshot_id,
         v.cod_empresa,
         v.patio,
         v.modelo,
         coalesce(v.consignado, false)      as consignado,       -- 065
         round(v.valor_aquisicao, 2)        as valor_aquisicao,
         round(v.valoriza, 2)               as valoriza,
         round(v.custo_total, 2)            as custo_total,
         round(v.custo_revisoes, 2)         as custo_revisoes,
         round(v.custo_forplan, 2)          as custo_forplan,
         round(v.custo_holdback, 2)         as custo_holdback,
         round(v.custo_acessorios, 2)       as custo_acessorios,
         round(v.custo_adm, 2)              as custo_adm,
         round(v.custo_impostos, 2)         as custo_impostos,
         round(v.custo_comissoes, 2)        as custo_comissoes,
         round(v.custo_despesas_gerais, 2)  as custo_despesas_gerais,
         round(v.preco_venda, 2)            as preco_venda,
         case when f.preco_fipe > 0
                   and f.score is not null
                   and (f.score >= 1.5                                   -- override manual (061)
                        or (f.score >= 0.6
                            and f.plausibilidade_verificada
                            and coalesce(f.fipe_referencia, '') <> ''))
              then round(f.preco_fipe, 2) end as fipe_confirmada,
         a.aa_id,
         round(a.valor_avaliado, 2)         as aa_valor_avaliado,
         round(a.valor_top_dealer, 2)       as aa_valor_top_dealer
    from public.veiculos_atual v
    left join public.fipe_batch f
           on f.chassi = v.chassi
    left join public.aa_avaliacao_vigente a
           on a.placa_norm = regexp_replace(upper(coalesce(v.placa, '')), '[^A-Z0-9]', '', 'g')
          and a.confiavel
   where coalesce(btrim(v.chassi), '') <> ''
   order by v.chassi, v.id desc;

  select count(*), max(snapshot_id) into v_n_atual, v_snap from pg_temp.estoque_diff_atual;
  select count(*), count(*) filter (where no_estoque) into v_n_total, v_n_estq from public.estoque_estado;

  v_semeia := (v_n_total = 0);

  -- 065: semeadura PARCIAL dos consignados. Na 1ª rodada em que o estoque traz consignados e o
  -- estado ainda não conhece nenhum (estado nunca teve consignado = true), eles entram no estado
  -- SEM evento 'entrou' e com entrou_em NULL, como na semeadura global da 060. Sem isso, os ~37
  -- consignados que já estavam no pátio virariam "novos" em todos os relatórios salvos.
  -- Da 2ª rodada em diante o estado já tem consignados e o diff volta ao normal.
  v_consig_semeia := not v_semeia
                     and exists (select 1 from pg_temp.estoque_diff_atual a where a.consignado)
                     and not exists (select 1 from public.estoque_estado e where e.consignado);
  if v_consig_semeia then
    select count(*) into v_consig_sem
      from pg_temp.estoque_diff_atual a
      left join public.estoque_estado e on e.chassi = a.chassi
     where a.consignado and (e.chassi is null or not e.no_estoque);
  end if;
  if v_semeia and v_n_atual = 0 then
    v_alerta := 'estoque veio vazio: nada semeado';
  elsif not v_semeia and v_n_estq > 0 and v_n_atual < v_n_estq * 0.8 then
    v_suprime := true;
    v_alerta := format('estoque veio com %s carros contra %s no estado (< 80%%): saídas NÃO registradas',
                       v_n_atual, v_n_estq);
  end if;

  if v_consig_semeia and v_alerta is null then
    v_alerta := format('semeadura de consignados: %s carro(s) entraram no estado sem evento de entrada', v_consig_sem);
  end if;

  insert into public.estoque_diff_execucao
    (origem, snapshot_id, linhas_estoque, linhas_estado, semeadura, saidas_suprimidas, alerta)
  values (p_origem, v_snap, v_n_atual, v_n_estq, v_semeia, v_suprime, v_alerta)
  returning id into v_exec;

  if not v_semeia then
    -- entrou: novo no estado, ou estava fora do estoque (voltou)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'entrou', a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      left join public.estoque_estado e on e.chassi = a.chassi
     where (e.chassi is null or not e.no_estoque)
       and not (v_consig_semeia and a.consignado);          -- 065
    get diagnostics v_ent = row_count;

    -- saiu (salvo guarda de sync parcial)
    if not v_suprime then
      insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, origem)
      select v_exec, e.chassi, e.placa, 'saiu', e.patio, 'nbs'
        from public.estoque_estado e
       where e.no_estoque
         and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
      get diagnostics v_sai = row_count;
    end if;

    -- mudou de pátio / de loja (só quem já estava no estoque)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_patio', e.patio, a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.patio is distinct from a.patio;
    get diagnostics v_pat = row_count;

    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes, depois, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_loja', e.cod_empresa, a.cod_empresa,
           e.cod_empresa::text, a.cod_empresa::text, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.cod_empresa is distinct from a.cod_empresa;
    get diagnostics v_loj = row_count;

    -- campos numéricos (por categoria — decisão Q5)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, campo, antes, depois, origem)
    select v_exec, a.chassi, a.placa, 'campo', x.campo, x.antes, x.depois, x.origem
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     cross join lateral (values
       ('valor_aquisicao',       e.valor_aquisicao,       a.valor_aquisicao,       'nbs'),
       ('valoriza',              e.valoriza,              a.valoriza,              'nbs'),
       ('custo_total',           e.custo_total,           a.custo_total,           'nbs'),
       ('custo_revisoes',        e.custo_revisoes,        a.custo_revisoes,        'nbs'),
       ('custo_forplan',         e.custo_forplan,         a.custo_forplan,         'nbs'),
       ('custo_holdback',        e.custo_holdback,        a.custo_holdback,        'nbs'),
       ('custo_acessorios',      e.custo_acessorios,      a.custo_acessorios,      'nbs'),
       ('custo_adm',             e.custo_adm,             a.custo_adm,             'nbs'),
       ('custo_impostos',        e.custo_impostos,        a.custo_impostos,        'nbs'),
       ('custo_comissoes',       e.custo_comissoes,       a.custo_comissoes,       'nbs'),
       ('custo_despesas_gerais', e.custo_despesas_gerais, a.custo_despesas_gerais, 'nbs'),
       ('preco_venda',           e.preco_venda,           a.preco_venda,           'nbs'),
       ('fipe',                  e.fipe_confirmada,       a.fipe_confirmada,       'fipe'),
       ('aa_valor_avaliado',     e.aa_valor_avaliado,     a.aa_valor_avaliado,     'aa'),
       ('aa_valor_top_dealer',   e.aa_valor_top_dealer,   a.aa_valor_top_dealer,   'aa')
     ) as x (campo, antes, depois, origem)
     where x.antes is distinct from x.depois;
    get diagnostics v_campo = row_count;
  end if;

  -- estado: upsert de quem está no estoque (só toca a linha se algo mudou)
  insert into public.estoque_estado as e
    (chassi, no_estoque, placa, cod_empresa, patio, modelo, consignado, valor_aquisicao, valoriza, custo_total,
     custo_revisoes, custo_forplan, custo_holdback, custo_acessorios, custo_adm,
     custo_impostos, custo_comissoes, custo_despesas_gerais, preco_venda, fipe_confirmada,
     aa_id, aa_valor_avaliado, aa_valor_top_dealer, entrou_em, saiu_em, voltou_em, atualizado_em)
  select a.chassi, true, a.placa, a.cod_empresa, a.patio, a.modelo, a.consignado, a.valor_aquisicao, a.valoriza, a.custo_total,
         a.custo_revisoes, a.custo_forplan, a.custo_holdback, a.custo_acessorios, a.custo_adm,
         a.custo_impostos, a.custo_comissoes, a.custo_despesas_gerais, a.preco_venda, a.fipe_confirmada,
         a.aa_id, a.aa_valor_avaliado, a.aa_valor_top_dealer,
         case when v_semeia or (v_consig_semeia and a.consignado) then null else now() end, null, null, now()
    from pg_temp.estoque_diff_atual a
  on conflict (chassi) do update set
         no_estoque            = true,
         placa                 = excluded.placa,
         cod_empresa           = excluded.cod_empresa,
         patio                 = excluded.patio,
         modelo                = excluded.modelo,
         consignado            = excluded.consignado,
         valor_aquisicao       = excluded.valor_aquisicao,
         valoriza              = excluded.valoriza,
         custo_total           = excluded.custo_total,
         custo_revisoes        = excluded.custo_revisoes,
         custo_forplan         = excluded.custo_forplan,
         custo_holdback        = excluded.custo_holdback,
         custo_acessorios      = excluded.custo_acessorios,
         custo_adm             = excluded.custo_adm,
         custo_impostos        = excluded.custo_impostos,
         custo_comissoes       = excluded.custo_comissoes,
         custo_despesas_gerais = excluded.custo_despesas_gerais,
         preco_venda           = excluded.preco_venda,
         fipe_confirmada       = excluded.fipe_confirmada,
         aa_id                 = excluded.aa_id,
         aa_valor_avaliado     = excluded.aa_valor_avaliado,
         aa_valor_top_dealer   = excluded.aa_valor_top_dealer,
         entrou_em             = case when e.no_estoque or (v_consig_semeia and excluded.consignado)
                                      then e.entrou_em else now() end,
         voltou_em             = case when e.no_estoque or (v_consig_semeia and excluded.consignado)
                                      then e.voltou_em else now() end,
         atualizado_em         = now()
   where (e.no_estoque, e.placa, e.cod_empresa, e.patio, e.modelo, e.consignado, e.valor_aquisicao, e.valoriza,
          e.custo_total, e.custo_revisoes, e.custo_forplan, e.custo_holdback, e.custo_acessorios,
          e.custo_adm, e.custo_impostos, e.custo_comissoes, e.custo_despesas_gerais, e.preco_venda,
          e.fipe_confirmada, e.aa_id, e.aa_valor_avaliado, e.aa_valor_top_dealer)
         is distinct from
         (true, excluded.placa, excluded.cod_empresa, excluded.patio, excluded.modelo, excluded.consignado,
          excluded.valor_aquisicao, excluded.valoriza, excluded.custo_total, excluded.custo_revisoes,
          excluded.custo_forplan, excluded.custo_holdback, excluded.custo_acessorios, excluded.custo_adm,
          excluded.custo_impostos, excluded.custo_comissoes, excluded.custo_despesas_gerais,
          excluded.preco_venda, excluded.fipe_confirmada, excluded.aa_id, excluded.aa_valor_avaliado,
          excluded.aa_valor_top_dealer);

  -- estado: saídas
  if not v_semeia and not v_suprime then
    update public.estoque_estado e
       set no_estoque = false, saiu_em = now(), atualizado_em = now()
     where e.no_estoque
       and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
  end if;

  update public.estoque_diff_execucao
     set eventos = v_ent + v_sai + v_pat + v_loj + v_campo, concluido_em = now()
   where id = v_exec;

  drop table if exists pg_temp.estoque_diff_atual;

  return jsonb_build_object(
    'execucao_id',       v_exec,
    'semeadura',         v_semeia,
    'linhas_estoque',    v_n_atual,
    'entraram',          v_ent,
    'sairam',            v_sai,
    'mudaram_patio',     v_pat,
    'mudaram_loja',      v_loj,
    'campos',            v_campo,
    'saidas_suprimidas', v_suprime,
    'consignados_semeados', v_consig_sem,
    'alerta',            v_alerta);
end;
$$;

comment on function public.estoque_registrar_diff(text) is
  'Diff do estoque (060): veiculos_atual × estoque_estado → estoque_evento. Idempotente; 1ª execução só '
  'semeia; sync parcial (< 80%) não gera saídas; 1ª rodada com consignados os semeia sem evento (065). '
  'Chamar no fim do sync NBS e do import AA.';

-- ═════════════════════════════════════════════════════════════════════════════
-- Verificação (manual, após aplicar)
-- ═════════════════════════════════════════════════════════════════════════════
-- select column_name, data_type, is_nullable, column_default from information_schema.columns
--  where table_schema = 'public' and table_name in ('veiculos','veiculos_atual','estoque_estado')
--    and column_name = 'consignado';                                   -- 3 linhas
-- select reloptions from pg_class where oid = 'public.veiculos_atual'::regclass;  -- {security_invoker=true}
-- select grantee, string_agg(privilege_type, ',') from information_schema.role_table_grants
--  where table_schema = 'public' and table_name = 'veiculos_atual' group by 1;     -- sem anon
-- select count(*), count(*) filter (where consignado) from public.veiculos_atual; -- N, 0 até o sync novo

-- ═════════════════════════════════════════════════════════════════════════════
-- FIM
-- ═════════════════════════════════════════════════════════════════════════════
-- FIM CÓPIA 065 (2)


-- ═════════════════════════════════════════════════════════════════════════════
-- B. ESTRUTURA
-- ═════════════════════════════════════════════════════════════════════════════
do $$
declare
  v_ncols int;
  v_ultima text;
begin
  perform ensaio_065.ok('B1 veiculos.consignado boolean not null default false',
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'veiculos'
              and column_name = 'consignado' and data_type = 'boolean' and is_nullable = 'NO'
              and column_default = 'false'), '');
  perform ensaio_065.ok('B2 estoque_estado.consignado boolean not null default false',
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'estoque_estado'
              and column_name = 'consignado' and data_type = 'boolean' and is_nullable = 'NO'
              and column_default = 'false'), '');
  select count(*) into v_ncols
    from information_schema.columns where table_schema = 'public' and table_name = 'veiculos_atual';
  select column_name into v_ultima
    from information_schema.columns where table_schema = 'public' and table_name = 'veiculos_atual'
   order by ordinal_position desc limit 1;
  perform ensaio_065.ok('B3 veiculos_atual: 31 colunas, consignado no fim', v_ncols = 31 and v_ultima = 'consignado',
    format('%s colunas, última = %s', v_ncols, v_ultima));
  perform ensaio_065.ok('B4 veiculos_atual security_invoker = true',
    (select reloptions from pg_class where oid = 'public.veiculos_atual'::regclass) @> array['security_invoker=true'], '');
  perform ensaio_065.ok('B5 anon sem acesso a veiculos_atual (063)',
    not has_table_privilege('anon', 'public.veiculos_atual', 'SELECT'), '');
  perform ensaio_065.ok('B6 authenticated lê veiculos_atual',
    has_table_privilege('authenticated', 'public.veiculos_atual', 'SELECT'), '');
  perform ensaio_065.ok('B7 nenhuma view/regra depende de veiculos_atual (rollback faz DROP)',
    not exists (select 1 from pg_depend d join pg_rewrite r on r.oid = d.objid
                 where d.refobjid = 'public.veiculos_atual'::regclass and r.ev_class <> 'public.veiculos_atual'::regclass), '');
  perform ensaio_065.ok('B8 triggers da 056 em veiculos intactos (4)',
    (select count(*) from pg_trigger where tgrelid = 'public.veiculos'::regclass and not tgisinternal
       and tgname like 'veiculos_origem_cache_%') = 4, '');
  perform ensaio_065.ok('B9 veiculos_atual com a mesma contagem de antes',
    (select count(*) from public.veiculos_atual)::text = current_setting('ensaio.n_atual_antes'),
    format('antes %s, depois %s', current_setting('ensaio.n_atual_antes'), (select count(*) from public.veiculos_atual)));
  perform ensaio_065.ok('B10 diff tem a semeadura de consignados',
    pg_get_functiondef('public.estoque_registrar_diff(text)'::regprocedure) like '%v_consig_semeia%', '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- C. DIFF: semeadura parcial dos consignados
-- ═════════════════════════════════════════════════════════════════════════════
do $$
declare
  v_snap bigint;
  c      text[];
  r0 jsonb; r1 jsonb; r2 jsonb; r3 jsonb; r4 jsonb;
  v_n    int;
begin
  select max(snapshot_id) into v_snap from public.veiculos_atual;
  select array_agg(chassi order by chassi) into c
    from (select distinct chassi from public.veiculos_atual
           where coalesce(btrim(chassi), '') <> '' and not consignado
           order by chassi limit 5) s;
  if v_snap is null or coalesce(cardinality(c), 0) < 5 then
    perform ensaio_065.reg('C diff', 'ATENÇÃO', 'estoque com menos de 5 carros não consignados; testes do diff pulados');
    return;
  end if;

  -- estado como antes da 065: ninguém consignado
  update public.estoque_estado set consignado = false where consignado;
  r0 := public.estoque_registrar_diff('manual');           -- alinha o estado com o estoque atual
  update public.estoque_estado set consignado = false where consignado;

  -- c[1..3]: consignados que "já estavam no pátio" e o estado não conhece; c[4]: carro comum novo
  update public.veiculos set consignado = true where snapshot_id = v_snap and chassi = any (c[1:3]);
  delete from public.estoque_estado where chassi = any (c[1:4]);

  r1 := public.estoque_registrar_diff('manual');
  perform ensaio_065.ok('C1 1ª rodada: consignados semeados SEM evento entrou',
    not exists (select 1 from public.estoque_evento where execucao_id = (r1->>'execucao_id')::bigint
                  and tipo = 'entrou' and chassi = any (c[1:3])), r1::text);
  perform ensaio_065.ok('C2 1ª rodada: carro comum novo continua gerando entrou',
    exists (select 1 from public.estoque_evento where execucao_id = (r1->>'execucao_id')::bigint
              and tipo = 'entrou' and chassi = c[4]), '');
  select count(*) into v_n from public.estoque_estado
   where chassi = any (c[1:3]) and consignado and no_estoque and entrou_em is null;
  perform ensaio_065.ok('C3 estado: consignados com consignado=true, no_estoque, entrou_em NULL', v_n = 3, format('%s de 3', v_n));
  perform ensaio_065.ok('C4 retorno consignados_semeados = 3', (r1->>'consignados_semeados')::int = 3, r1->>'consignados_semeados');
  perform ensaio_065.ok('C5 alerta informativo da semeadura',
    coalesce(r1->>'alerta', '') like 'semeadura de consignados%', coalesce(r1->>'alerta', '(nulo)'));

  -- 2ª rodada: consignado NOVO de verdade (c[5]) → evento normal
  update public.veiculos set consignado = true where snapshot_id = v_snap and chassi = c[5];
  delete from public.estoque_estado where chassi = c[5];
  r2 := public.estoque_registrar_diff('manual');
  perform ensaio_065.ok('C6 2ª rodada: consignado novo gera entrou (diff normal)',
    exists (select 1 from public.estoque_evento where execucao_id = (r2->>'execucao_id')::bigint
              and tipo = 'entrou' and chassi = c[5])
    and (r2->>'consignados_semeados')::int = 0, r2::text);
  perform ensaio_065.ok('C7 2ª rodada: entrou_em preenchido',
    exists (select 1 from public.estoque_estado where chassi = c[5] and consignado and entrou_em is not null), '');

  -- 3ª rodada sem mudança: nada
  r3 := public.estoque_registrar_diff('manual');
  perform ensaio_065.ok('C8 idempotente: rodada sem mudança não gera evento',
    (r3->>'entraram')::int = 0 and (r3->>'sairam')::int = 0 and (r3->>'campos')::int = 0
    and (r3->>'mudaram_patio')::int = 0 and (r3->>'mudaram_loja')::int = 0, r3::text);

  -- carro deixa de ser consignado (comprado do dono): estado acompanha, sem entrou/saiu
  update public.veiculos set consignado = false where snapshot_id = v_snap and chassi = c[1];
  r4 := public.estoque_registrar_diff('manual');
  perform ensaio_065.ok('C9 consignado → próprio: estado atualiza sem entrou/saiu',
    exists (select 1 from public.estoque_estado where chassi = c[1] and not consignado and no_estoque)
    and (r4->>'entraram')::int = 0 and (r4->>'sairam')::int = 0, r4::text);
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA ROLLBACK 065 (1)
-- Navesa Mesa — ROLLBACK da 065 (consignados no estoque)
--
-- ANTES DE RODAR: volte o sync NBS para o FILTRO_ESTOQUE sem consignados e sem o campo
-- `consignado` (senão o próximo insert em veiculos falha). Volte também o front (selo, filtro e
-- cards leem a coluna).
--
-- O que faz: devolve estoque_registrar_diff ao corpo exato da 061, recria veiculos_atual com as
-- 30 colunas da 052 e remove as colunas `consignado` de estoque_estado e veiculos.
-- PERDE: a marcação de consignado de todos os snapshots e do estado. Os consignados que já
-- estão em estoque_estado continuam lá; quando o sync antigo rodar, eles geram evento 'saiu'
-- (esperado: deixaram de ser estoque para o sistema).
--
-- veiculos_atual precisa de DROP + CREATE (create or replace não remove coluna). Nada depende
-- dela (pg_depend conferido em 17/12/2026; o ensaio confere de novo). Grants refeitos iguais aos
-- de hoje (063): authenticated/service_role pelo default ACL, cerebro_leitor explícito, anon sem
-- nada. A view fica fora do ar só dentro da transação (o arquivo inteiro é uma transação).
--
-- IDEMPOTENTE. APLICAÇÃO: SQL Editor, o arquivo inteiro.

set local lock_timeout = '5s';

-- 1. Função: corpo da 061 (seção 2), sem alteração.
create or replace function public.estoque_registrar_diff(p_origem text default 'nbs')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_exec     bigint;
  v_snap     bigint;
  v_n_atual  integer;
  v_n_total  integer;
  v_n_estq   integer;
  v_semeia   boolean;
  v_suprime  boolean := false;
  v_alerta   text;
  v_ent      integer := 0;
  v_sai      integer := 0;
  v_pat      integer := 0;
  v_loj      integer := 0;
  v_campo    integer := 0;
begin
  if p_origem is null or p_origem not in ('nbs', 'fipe', 'aa', 'cron', 'manual') then
    raise exception 'estoque_registrar_diff: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;
  perform public.relatorio_exigir_admin();
  perform pg_advisory_xact_lock(hashtext('navesa.estoque_registrar_diff'));

  -- Estoque atual no formato do estado (round 2 = mesma régua do numeric(12,2))
  drop table if exists pg_temp.estoque_diff_atual;
  create temporary table estoque_diff_atual on commit drop as
  select distinct on (v.chassi)
         v.chassi,
         v.placa,
         v.snapshot_id,
         v.cod_empresa,
         v.patio,
         v.modelo,
         round(v.valor_aquisicao, 2)        as valor_aquisicao,
         round(v.valoriza, 2)               as valoriza,
         round(v.custo_total, 2)            as custo_total,
         round(v.custo_revisoes, 2)         as custo_revisoes,
         round(v.custo_forplan, 2)          as custo_forplan,
         round(v.custo_holdback, 2)         as custo_holdback,
         round(v.custo_acessorios, 2)       as custo_acessorios,
         round(v.custo_adm, 2)              as custo_adm,
         round(v.custo_impostos, 2)         as custo_impostos,
         round(v.custo_comissoes, 2)        as custo_comissoes,
         round(v.custo_despesas_gerais, 2)  as custo_despesas_gerais,
         round(v.preco_venda, 2)            as preco_venda,
         case when f.preco_fipe > 0
                   and f.score is not null
                   and (f.score >= 1.5                                   -- override manual (061)
                        or (f.score >= 0.6
                            and f.plausibilidade_verificada
                            and coalesce(f.fipe_referencia, '') <> ''))
              then round(f.preco_fipe, 2) end as fipe_confirmada,
         a.aa_id,
         round(a.valor_avaliado, 2)         as aa_valor_avaliado,
         round(a.valor_top_dealer, 2)       as aa_valor_top_dealer
    from public.veiculos_atual v
    left join public.fipe_batch f
           on f.chassi = v.chassi
    left join public.aa_avaliacao_vigente a
           on a.placa_norm = regexp_replace(upper(coalesce(v.placa, '')), '[^A-Z0-9]', '', 'g')
          and a.confiavel
   where coalesce(btrim(v.chassi), '') <> ''
   order by v.chassi, v.id desc;

  select count(*), max(snapshot_id) into v_n_atual, v_snap from pg_temp.estoque_diff_atual;
  select count(*), count(*) filter (where no_estoque) into v_n_total, v_n_estq from public.estoque_estado;

  v_semeia := (v_n_total = 0);
  if v_semeia and v_n_atual = 0 then
    v_alerta := 'estoque veio vazio: nada semeado';
  elsif not v_semeia and v_n_estq > 0 and v_n_atual < v_n_estq * 0.8 then
    v_suprime := true;
    v_alerta := format('estoque veio com %s carros contra %s no estado (< 80%%): saídas NÃO registradas',
                       v_n_atual, v_n_estq);
  end if;

  insert into public.estoque_diff_execucao
    (origem, snapshot_id, linhas_estoque, linhas_estado, semeadura, saidas_suprimidas, alerta)
  values (p_origem, v_snap, v_n_atual, v_n_estq, v_semeia, v_suprime, v_alerta)
  returning id into v_exec;

  if not v_semeia then
    -- entrou: novo no estado, ou estava fora do estoque (voltou)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'entrou', a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      left join public.estoque_estado e on e.chassi = a.chassi
     where e.chassi is null or not e.no_estoque;
    get diagnostics v_ent = row_count;

    -- saiu (salvo guarda de sync parcial)
    if not v_suprime then
      insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, origem)
      select v_exec, e.chassi, e.placa, 'saiu', e.patio, 'nbs'
        from public.estoque_estado e
       where e.no_estoque
         and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
      get diagnostics v_sai = row_count;
    end if;

    -- mudou de pátio / de loja (só quem já estava no estoque)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_patio', e.patio, a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.patio is distinct from a.patio;
    get diagnostics v_pat = row_count;

    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes, depois, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_loja', e.cod_empresa, a.cod_empresa,
           e.cod_empresa::text, a.cod_empresa::text, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.cod_empresa is distinct from a.cod_empresa;
    get diagnostics v_loj = row_count;

    -- campos numéricos (por categoria — decisão Q5)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, campo, antes, depois, origem)
    select v_exec, a.chassi, a.placa, 'campo', x.campo, x.antes, x.depois, x.origem
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     cross join lateral (values
       ('valor_aquisicao',       e.valor_aquisicao,       a.valor_aquisicao,       'nbs'),
       ('valoriza',              e.valoriza,              a.valoriza,              'nbs'),
       ('custo_total',           e.custo_total,           a.custo_total,           'nbs'),
       ('custo_revisoes',        e.custo_revisoes,        a.custo_revisoes,        'nbs'),
       ('custo_forplan',         e.custo_forplan,         a.custo_forplan,         'nbs'),
       ('custo_holdback',        e.custo_holdback,        a.custo_holdback,        'nbs'),
       ('custo_acessorios',      e.custo_acessorios,      a.custo_acessorios,      'nbs'),
       ('custo_adm',             e.custo_adm,             a.custo_adm,             'nbs'),
       ('custo_impostos',        e.custo_impostos,        a.custo_impostos,        'nbs'),
       ('custo_comissoes',       e.custo_comissoes,       a.custo_comissoes,       'nbs'),
       ('custo_despesas_gerais', e.custo_despesas_gerais, a.custo_despesas_gerais, 'nbs'),
       ('preco_venda',           e.preco_venda,           a.preco_venda,           'nbs'),
       ('fipe',                  e.fipe_confirmada,       a.fipe_confirmada,       'fipe'),
       ('aa_valor_avaliado',     e.aa_valor_avaliado,     a.aa_valor_avaliado,     'aa'),
       ('aa_valor_top_dealer',   e.aa_valor_top_dealer,   a.aa_valor_top_dealer,   'aa')
     ) as x (campo, antes, depois, origem)
     where x.antes is distinct from x.depois;
    get diagnostics v_campo = row_count;
  end if;

  -- estado: upsert de quem está no estoque (só toca a linha se algo mudou)
  insert into public.estoque_estado as e
    (chassi, no_estoque, placa, cod_empresa, patio, modelo, valor_aquisicao, valoriza, custo_total,
     custo_revisoes, custo_forplan, custo_holdback, custo_acessorios, custo_adm,
     custo_impostos, custo_comissoes, custo_despesas_gerais, preco_venda, fipe_confirmada,
     aa_id, aa_valor_avaliado, aa_valor_top_dealer, entrou_em, saiu_em, voltou_em, atualizado_em)
  select a.chassi, true, a.placa, a.cod_empresa, a.patio, a.modelo, a.valor_aquisicao, a.valoriza, a.custo_total,
         a.custo_revisoes, a.custo_forplan, a.custo_holdback, a.custo_acessorios, a.custo_adm,
         a.custo_impostos, a.custo_comissoes, a.custo_despesas_gerais, a.preco_venda, a.fipe_confirmada,
         a.aa_id, a.aa_valor_avaliado, a.aa_valor_top_dealer,
         case when v_semeia then null else now() end, null, null, now()
    from pg_temp.estoque_diff_atual a
  on conflict (chassi) do update set
         no_estoque            = true,
         placa                 = excluded.placa,
         cod_empresa           = excluded.cod_empresa,
         patio                 = excluded.patio,
         modelo                = excluded.modelo,
         valor_aquisicao       = excluded.valor_aquisicao,
         valoriza              = excluded.valoriza,
         custo_total           = excluded.custo_total,
         custo_revisoes        = excluded.custo_revisoes,
         custo_forplan         = excluded.custo_forplan,
         custo_holdback        = excluded.custo_holdback,
         custo_acessorios      = excluded.custo_acessorios,
         custo_adm             = excluded.custo_adm,
         custo_impostos        = excluded.custo_impostos,
         custo_comissoes       = excluded.custo_comissoes,
         custo_despesas_gerais = excluded.custo_despesas_gerais,
         preco_venda           = excluded.preco_venda,
         fipe_confirmada       = excluded.fipe_confirmada,
         aa_id                 = excluded.aa_id,
         aa_valor_avaliado     = excluded.aa_valor_avaliado,
         aa_valor_top_dealer   = excluded.aa_valor_top_dealer,
         entrou_em             = case when e.no_estoque then e.entrou_em else now() end,
         voltou_em             = case when e.no_estoque then e.voltou_em else now() end,
         atualizado_em         = now()
   where (e.no_estoque, e.placa, e.cod_empresa, e.patio, e.modelo, e.valor_aquisicao, e.valoriza,
          e.custo_total, e.custo_revisoes, e.custo_forplan, e.custo_holdback, e.custo_acessorios,
          e.custo_adm, e.custo_impostos, e.custo_comissoes, e.custo_despesas_gerais, e.preco_venda,
          e.fipe_confirmada, e.aa_id, e.aa_valor_avaliado, e.aa_valor_top_dealer)
         is distinct from
         (true, excluded.placa, excluded.cod_empresa, excluded.patio, excluded.modelo,
          excluded.valor_aquisicao, excluded.valoriza, excluded.custo_total, excluded.custo_revisoes,
          excluded.custo_forplan, excluded.custo_holdback, excluded.custo_acessorios, excluded.custo_adm,
          excluded.custo_impostos, excluded.custo_comissoes, excluded.custo_despesas_gerais,
          excluded.preco_venda, excluded.fipe_confirmada, excluded.aa_id, excluded.aa_valor_avaliado,
          excluded.aa_valor_top_dealer);

  -- estado: saídas
  if not v_semeia and not v_suprime then
    update public.estoque_estado e
       set no_estoque = false, saiu_em = now(), atualizado_em = now()
     where e.no_estoque
       and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
  end if;

  update public.estoque_diff_execucao
     set eventos = v_ent + v_sai + v_pat + v_loj + v_campo, concluido_em = now()
   where id = v_exec;

  drop table if exists pg_temp.estoque_diff_atual;

  return jsonb_build_object(
    'execucao_id',       v_exec,
    'semeadura',         v_semeia,
    'linhas_estoque',    v_n_atual,
    'entraram',          v_ent,
    'sairam',            v_sai,
    'mudaram_patio',     v_pat,
    'mudaram_loja',      v_loj,
    'campos',            v_campo,
    'saidas_suprimidas', v_suprime,
    'alerta',            v_alerta);
end;
$$;

comment on function public.estoque_registrar_diff(text) is
  'Diff do estoque (060): veiculos_atual × estoque_estado → estoque_evento. Idempotente; 1ª execução só '
  'semeia; sync parcial (< 80%) não gera saídas. Chamar no fim do sync NBS e do import AA.';

-- 2. veiculos_atual: 30 colunas da 052.
drop view if exists public.veiculos_atual;

create view public.veiculos_atual
with (security_invoker = true) as
select
  id,
  snapshot_id,
  cod_empresa,
  chassi,
  placa,
  marca,
  modelo,
  ano_fabricacao,
  ano_modelo,
  cor_externa,
  combustivel,
  km,
  patio,
  descricao_situacao,
  preco_venda,
  valor_aquisicao,
  custo_total,
  dias_patio,
  data_entrada,
  vendedor_recebeu,
  cod_proposta,
  valoriza,
  custo_revisoes,
  custo_forplan,
  custo_holdback,
  custo_acessorios,
  custo_adm,
  custo_impostos,
  custo_comissoes,
  custo_despesas_gerais
from public.veiculos v
where v.snapshot_id = (
  select s.id
  from public.estoque_snapshots s
  where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
  order by s.id desc
  limit 1
);

comment on view public.veiculos_atual is
  'Estoque atual = veículos do snapshot MAIS RECENTE QUE TENHA VEÍCULOS (052). Snapshot vazio (sync que falhou após criar o snapshot) é ignorado. Snapshot parcial NÃO é detectado aqui (PR #62 + futura coluna estoque_snapshots.publicado).';

revoke all on public.veiculos_atual from anon;                       -- 063
grant select, insert, update, delete, truncate, references, trigger
  on public.veiculos_atual to authenticated, service_role;           -- igual ao remoto em 17/12/2026
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    execute 'grant select on public.veiculos_atual to cerebro_leitor';  -- ver 051
  end if;
end $$;

-- 3. Colunas.
alter table public.estoque_estado drop column if exists consignado;
alter table public.veiculos       drop column if exists consignado;
-- FIM CÓPIA ROLLBACK 065 (1)

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA ROLLBACK 065 (2)
-- Navesa Mesa — ROLLBACK da 065 (consignados no estoque)
--
-- ANTES DE RODAR: volte o sync NBS para o FILTRO_ESTOQUE sem consignados e sem o campo
-- `consignado` (senão o próximo insert em veiculos falha). Volte também o front (selo, filtro e
-- cards leem a coluna).
--
-- O que faz: devolve estoque_registrar_diff ao corpo exato da 061, recria veiculos_atual com as
-- 30 colunas da 052 e remove as colunas `consignado` de estoque_estado e veiculos.
-- PERDE: a marcação de consignado de todos os snapshots e do estado. Os consignados que já
-- estão em estoque_estado continuam lá; quando o sync antigo rodar, eles geram evento 'saiu'
-- (esperado: deixaram de ser estoque para o sistema).
--
-- veiculos_atual precisa de DROP + CREATE (create or replace não remove coluna). Nada depende
-- dela (pg_depend conferido em 17/12/2026; o ensaio confere de novo). Grants refeitos iguais aos
-- de hoje (063): authenticated/service_role pelo default ACL, cerebro_leitor explícito, anon sem
-- nada. A view fica fora do ar só dentro da transação (o arquivo inteiro é uma transação).
--
-- IDEMPOTENTE. APLICAÇÃO: SQL Editor, o arquivo inteiro.

set local lock_timeout = '5s';

-- 1. Função: corpo da 061 (seção 2), sem alteração.
create or replace function public.estoque_registrar_diff(p_origem text default 'nbs')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_exec     bigint;
  v_snap     bigint;
  v_n_atual  integer;
  v_n_total  integer;
  v_n_estq   integer;
  v_semeia   boolean;
  v_suprime  boolean := false;
  v_alerta   text;
  v_ent      integer := 0;
  v_sai      integer := 0;
  v_pat      integer := 0;
  v_loj      integer := 0;
  v_campo    integer := 0;
begin
  if p_origem is null or p_origem not in ('nbs', 'fipe', 'aa', 'cron', 'manual') then
    raise exception 'estoque_registrar_diff: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;
  perform public.relatorio_exigir_admin();
  perform pg_advisory_xact_lock(hashtext('navesa.estoque_registrar_diff'));

  -- Estoque atual no formato do estado (round 2 = mesma régua do numeric(12,2))
  drop table if exists pg_temp.estoque_diff_atual;
  create temporary table estoque_diff_atual on commit drop as
  select distinct on (v.chassi)
         v.chassi,
         v.placa,
         v.snapshot_id,
         v.cod_empresa,
         v.patio,
         v.modelo,
         round(v.valor_aquisicao, 2)        as valor_aquisicao,
         round(v.valoriza, 2)               as valoriza,
         round(v.custo_total, 2)            as custo_total,
         round(v.custo_revisoes, 2)         as custo_revisoes,
         round(v.custo_forplan, 2)          as custo_forplan,
         round(v.custo_holdback, 2)         as custo_holdback,
         round(v.custo_acessorios, 2)       as custo_acessorios,
         round(v.custo_adm, 2)              as custo_adm,
         round(v.custo_impostos, 2)         as custo_impostos,
         round(v.custo_comissoes, 2)        as custo_comissoes,
         round(v.custo_despesas_gerais, 2)  as custo_despesas_gerais,
         round(v.preco_venda, 2)            as preco_venda,
         case when f.preco_fipe > 0
                   and f.score is not null
                   and (f.score >= 1.5                                   -- override manual (061)
                        or (f.score >= 0.6
                            and f.plausibilidade_verificada
                            and coalesce(f.fipe_referencia, '') <> ''))
              then round(f.preco_fipe, 2) end as fipe_confirmada,
         a.aa_id,
         round(a.valor_avaliado, 2)         as aa_valor_avaliado,
         round(a.valor_top_dealer, 2)       as aa_valor_top_dealer
    from public.veiculos_atual v
    left join public.fipe_batch f
           on f.chassi = v.chassi
    left join public.aa_avaliacao_vigente a
           on a.placa_norm = regexp_replace(upper(coalesce(v.placa, '')), '[^A-Z0-9]', '', 'g')
          and a.confiavel
   where coalesce(btrim(v.chassi), '') <> ''
   order by v.chassi, v.id desc;

  select count(*), max(snapshot_id) into v_n_atual, v_snap from pg_temp.estoque_diff_atual;
  select count(*), count(*) filter (where no_estoque) into v_n_total, v_n_estq from public.estoque_estado;

  v_semeia := (v_n_total = 0);
  if v_semeia and v_n_atual = 0 then
    v_alerta := 'estoque veio vazio: nada semeado';
  elsif not v_semeia and v_n_estq > 0 and v_n_atual < v_n_estq * 0.8 then
    v_suprime := true;
    v_alerta := format('estoque veio com %s carros contra %s no estado (< 80%%): saídas NÃO registradas',
                       v_n_atual, v_n_estq);
  end if;

  insert into public.estoque_diff_execucao
    (origem, snapshot_id, linhas_estoque, linhas_estado, semeadura, saidas_suprimidas, alerta)
  values (p_origem, v_snap, v_n_atual, v_n_estq, v_semeia, v_suprime, v_alerta)
  returning id into v_exec;

  if not v_semeia then
    -- entrou: novo no estado, ou estava fora do estoque (voltou)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'entrou', a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      left join public.estoque_estado e on e.chassi = a.chassi
     where e.chassi is null or not e.no_estoque;
    get diagnostics v_ent = row_count;

    -- saiu (salvo guarda de sync parcial)
    if not v_suprime then
      insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, origem)
      select v_exec, e.chassi, e.placa, 'saiu', e.patio, 'nbs'
        from public.estoque_estado e
       where e.no_estoque
         and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
      get diagnostics v_sai = row_count;
    end if;

    -- mudou de pátio / de loja (só quem já estava no estoque)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_patio', e.patio, a.patio, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.patio is distinct from a.patio;
    get diagnostics v_pat = row_count;

    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, antes, depois, antes_texto, depois_texto, origem)
    select v_exec, a.chassi, a.placa, 'mudou_loja', e.cod_empresa, a.cod_empresa,
           e.cod_empresa::text, a.cod_empresa::text, 'nbs'
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     where e.cod_empresa is distinct from a.cod_empresa;
    get diagnostics v_loj = row_count;

    -- campos numéricos (por categoria — decisão Q5)
    insert into public.estoque_evento (execucao_id, chassi, placa, tipo, campo, antes, depois, origem)
    select v_exec, a.chassi, a.placa, 'campo', x.campo, x.antes, x.depois, x.origem
      from pg_temp.estoque_diff_atual a
      join public.estoque_estado e on e.chassi = a.chassi and e.no_estoque
     cross join lateral (values
       ('valor_aquisicao',       e.valor_aquisicao,       a.valor_aquisicao,       'nbs'),
       ('valoriza',              e.valoriza,              a.valoriza,              'nbs'),
       ('custo_total',           e.custo_total,           a.custo_total,           'nbs'),
       ('custo_revisoes',        e.custo_revisoes,        a.custo_revisoes,        'nbs'),
       ('custo_forplan',         e.custo_forplan,         a.custo_forplan,         'nbs'),
       ('custo_holdback',        e.custo_holdback,        a.custo_holdback,        'nbs'),
       ('custo_acessorios',      e.custo_acessorios,      a.custo_acessorios,      'nbs'),
       ('custo_adm',             e.custo_adm,             a.custo_adm,             'nbs'),
       ('custo_impostos',        e.custo_impostos,        a.custo_impostos,        'nbs'),
       ('custo_comissoes',       e.custo_comissoes,       a.custo_comissoes,       'nbs'),
       ('custo_despesas_gerais', e.custo_despesas_gerais, a.custo_despesas_gerais, 'nbs'),
       ('preco_venda',           e.preco_venda,           a.preco_venda,           'nbs'),
       ('fipe',                  e.fipe_confirmada,       a.fipe_confirmada,       'fipe'),
       ('aa_valor_avaliado',     e.aa_valor_avaliado,     a.aa_valor_avaliado,     'aa'),
       ('aa_valor_top_dealer',   e.aa_valor_top_dealer,   a.aa_valor_top_dealer,   'aa')
     ) as x (campo, antes, depois, origem)
     where x.antes is distinct from x.depois;
    get diagnostics v_campo = row_count;
  end if;

  -- estado: upsert de quem está no estoque (só toca a linha se algo mudou)
  insert into public.estoque_estado as e
    (chassi, no_estoque, placa, cod_empresa, patio, modelo, valor_aquisicao, valoriza, custo_total,
     custo_revisoes, custo_forplan, custo_holdback, custo_acessorios, custo_adm,
     custo_impostos, custo_comissoes, custo_despesas_gerais, preco_venda, fipe_confirmada,
     aa_id, aa_valor_avaliado, aa_valor_top_dealer, entrou_em, saiu_em, voltou_em, atualizado_em)
  select a.chassi, true, a.placa, a.cod_empresa, a.patio, a.modelo, a.valor_aquisicao, a.valoriza, a.custo_total,
         a.custo_revisoes, a.custo_forplan, a.custo_holdback, a.custo_acessorios, a.custo_adm,
         a.custo_impostos, a.custo_comissoes, a.custo_despesas_gerais, a.preco_venda, a.fipe_confirmada,
         a.aa_id, a.aa_valor_avaliado, a.aa_valor_top_dealer,
         case when v_semeia then null else now() end, null, null, now()
    from pg_temp.estoque_diff_atual a
  on conflict (chassi) do update set
         no_estoque            = true,
         placa                 = excluded.placa,
         cod_empresa           = excluded.cod_empresa,
         patio                 = excluded.patio,
         modelo                = excluded.modelo,
         valor_aquisicao       = excluded.valor_aquisicao,
         valoriza              = excluded.valoriza,
         custo_total           = excluded.custo_total,
         custo_revisoes        = excluded.custo_revisoes,
         custo_forplan         = excluded.custo_forplan,
         custo_holdback        = excluded.custo_holdback,
         custo_acessorios      = excluded.custo_acessorios,
         custo_adm             = excluded.custo_adm,
         custo_impostos        = excluded.custo_impostos,
         custo_comissoes       = excluded.custo_comissoes,
         custo_despesas_gerais = excluded.custo_despesas_gerais,
         preco_venda           = excluded.preco_venda,
         fipe_confirmada       = excluded.fipe_confirmada,
         aa_id                 = excluded.aa_id,
         aa_valor_avaliado     = excluded.aa_valor_avaliado,
         aa_valor_top_dealer   = excluded.aa_valor_top_dealer,
         entrou_em             = case when e.no_estoque then e.entrou_em else now() end,
         voltou_em             = case when e.no_estoque then e.voltou_em else now() end,
         atualizado_em         = now()
   where (e.no_estoque, e.placa, e.cod_empresa, e.patio, e.modelo, e.valor_aquisicao, e.valoriza,
          e.custo_total, e.custo_revisoes, e.custo_forplan, e.custo_holdback, e.custo_acessorios,
          e.custo_adm, e.custo_impostos, e.custo_comissoes, e.custo_despesas_gerais, e.preco_venda,
          e.fipe_confirmada, e.aa_id, e.aa_valor_avaliado, e.aa_valor_top_dealer)
         is distinct from
         (true, excluded.placa, excluded.cod_empresa, excluded.patio, excluded.modelo,
          excluded.valor_aquisicao, excluded.valoriza, excluded.custo_total, excluded.custo_revisoes,
          excluded.custo_forplan, excluded.custo_holdback, excluded.custo_acessorios, excluded.custo_adm,
          excluded.custo_impostos, excluded.custo_comissoes, excluded.custo_despesas_gerais,
          excluded.preco_venda, excluded.fipe_confirmada, excluded.aa_id, excluded.aa_valor_avaliado,
          excluded.aa_valor_top_dealer);

  -- estado: saídas
  if not v_semeia and not v_suprime then
    update public.estoque_estado e
       set no_estoque = false, saiu_em = now(), atualizado_em = now()
     where e.no_estoque
       and not exists (select 1 from pg_temp.estoque_diff_atual a where a.chassi = e.chassi);
  end if;

  update public.estoque_diff_execucao
     set eventos = v_ent + v_sai + v_pat + v_loj + v_campo, concluido_em = now()
   where id = v_exec;

  drop table if exists pg_temp.estoque_diff_atual;

  return jsonb_build_object(
    'execucao_id',       v_exec,
    'semeadura',         v_semeia,
    'linhas_estoque',    v_n_atual,
    'entraram',          v_ent,
    'sairam',            v_sai,
    'mudaram_patio',     v_pat,
    'mudaram_loja',      v_loj,
    'campos',            v_campo,
    'saidas_suprimidas', v_suprime,
    'alerta',            v_alerta);
end;
$$;

comment on function public.estoque_registrar_diff(text) is
  'Diff do estoque (060): veiculos_atual × estoque_estado → estoque_evento. Idempotente; 1ª execução só '
  'semeia; sync parcial (< 80%) não gera saídas. Chamar no fim do sync NBS e do import AA.';

-- 2. veiculos_atual: 30 colunas da 052.
drop view if exists public.veiculos_atual;

create view public.veiculos_atual
with (security_invoker = true) as
select
  id,
  snapshot_id,
  cod_empresa,
  chassi,
  placa,
  marca,
  modelo,
  ano_fabricacao,
  ano_modelo,
  cor_externa,
  combustivel,
  km,
  patio,
  descricao_situacao,
  preco_venda,
  valor_aquisicao,
  custo_total,
  dias_patio,
  data_entrada,
  vendedor_recebeu,
  cod_proposta,
  valoriza,
  custo_revisoes,
  custo_forplan,
  custo_holdback,
  custo_acessorios,
  custo_adm,
  custo_impostos,
  custo_comissoes,
  custo_despesas_gerais
from public.veiculos v
where v.snapshot_id = (
  select s.id
  from public.estoque_snapshots s
  where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
  order by s.id desc
  limit 1
);

comment on view public.veiculos_atual is
  'Estoque atual = veículos do snapshot MAIS RECENTE QUE TENHA VEÍCULOS (052). Snapshot vazio (sync que falhou após criar o snapshot) é ignorado. Snapshot parcial NÃO é detectado aqui (PR #62 + futura coluna estoque_snapshots.publicado).';

revoke all on public.veiculos_atual from anon;                       -- 063
grant select, insert, update, delete, truncate, references, trigger
  on public.veiculos_atual to authenticated, service_role;           -- igual ao remoto em 17/12/2026
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    execute 'grant select on public.veiculos_atual to cerebro_leitor';  -- ver 051
  end if;
end $$;

-- 3. Colunas.
alter table public.estoque_estado drop column if exists consignado;
alter table public.veiculos       drop column if exists consignado;
-- FIM CÓPIA ROLLBACK 065 (2)


-- ═════════════════════════════════════════════════════════════════════════════
-- R. DEPOIS DO ROLLBACK (aplicado 2x)
-- ═════════════════════════════════════════════════════════════════════════════
do $$
declare
  r jsonb;
begin
  perform ensaio_065.ok('R1 colunas consignado removidas',
    not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name in ('veiculos', 'estoque_estado', 'veiculos_atual') and column_name = 'consignado'), '');
  perform ensaio_065.ok('R2 veiculos_atual voltou a 30 colunas',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'veiculos_atual') = 30, '');
  perform ensaio_065.ok('R3 security_invoker mantido',
    (select reloptions from pg_class where oid = 'public.veiculos_atual'::regclass) @> array['security_invoker=true'], '');
  perform ensaio_065.ok('R4 anon sem acesso; authenticated/service_role leem',
    not has_table_privilege('anon', 'public.veiculos_atual', 'SELECT')
    and has_table_privilege('authenticated', 'public.veiculos_atual', 'SELECT')
    and has_table_privilege('service_role', 'public.veiculos_atual', 'SELECT'), '');
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    perform ensaio_065.ok('R5 cerebro_leitor lê veiculos_atual',
      has_table_privilege('cerebro_leitor', 'public.veiculos_atual', 'SELECT'), '');
  end if;
  perform ensaio_065.ok('R6 diff sem consignado (corpo da 061)',
    pg_get_functiondef('public.estoque_registrar_diff(text)'::regprocedure) not like '%consignado%'
    and pg_get_functiondef('public.estoque_registrar_diff(text)'::regprocedure) like '%f.score >= 1.5%', '');
  r := public.estoque_registrar_diff('manual');
  perform ensaio_065.ok('R7 diff roda depois do rollback', r ? 'execucao_id', r::text);
  perform ensaio_065.ok('R8 contagem do estoque igual à de antes',
    (select count(*) from public.veiculos_atual)::text = current_setting('ensaio.n_atual_antes'), '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- K. RELATÓRIO + ROLLBACK
-- ═════════════════════════════════════════════════════════════════════════════
-- A exceção abaixo é PROPOSITAL: mostra o relatório e desfaz TUDO.
do $$
declare
  v_rel     text;
  v_falhou  integer;
  v_atencao integer;
  v_passou  integer;
begin
  select count(*) filter (where status = 'FALHOU'),
         count(*) filter (where status = 'ATENÇÃO'),
         count(*) filter (where status = 'PASSOU')
    into v_falhou, v_atencao, v_passou
    from ensaio_065.resultado;
  select string_agg(format('[%s] %s — %s', status, teste, detalhe), E'\n' order by n)
    into v_rel from ensaio_065.resultado;
  raise exception using
    message = format(E'ENSAIO 065 — RESULTADO: %s PASSOU, %s FALHOU, %s ATENÇÃO (tudo desfeito, nada gravado)\n%s',
                     v_passou, v_falhou, v_atencao, v_rel),
    hint = 'Erro proposital: é o rollback do ensaio. Só aplique a 065 com 0 FALHOU.';
end
$$;
