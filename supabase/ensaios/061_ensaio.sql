-- Navesa Mesa — ENSAIO da 061 (FIPE digitada / override manual protegido)
--
-- O QUE FAZ: aplica a 061 DUAS VEZES dentro de uma transação (idempotência), testa o trigger
-- fipe_batch_protege_manual (insert automático, automático→manual, manual→automático bloqueado,
-- manual→manual passa, upsert ON CONFLICT do sync sobre manual vira no-op, DELETE livre) e o
-- CASE de fipe_confirmada do estoque_registrar_diff (manual sem referência conta; automático sem
-- referência não). No fim DESFAZ TUDO.
--
-- COMO RODAR
--   1. SQL Editor → New query → cole ESTE ARQUIVO INTEIRO → Run (sem selecionar trecho).
--      O editor manda o script como UMA consulta = UMA transação.
--   2. O resultado aparece como ERRO, de propósito: a última instrução levanta uma exceção com o
--      relatório ("ENSAIO 061 — RESULTADO ..."). A exceção é o rollback de tudo. Procure FALHOU.
--   3. Se aparecer outro erro antes do relatório, nada foi gravado. Mande o erro para a Dara.
--
-- Exige a 060. Pode rodar com a 061 já aplicada.
--
-- MEXE (SÓ DENTRO DA TRANSAÇÃO): linhas fictícias em fipe_batch (chassi 'ENSAIO061-*') e, para
-- o teste do diff, a linha de fipe_batch de 2 carros reais do estoque + estoque_estado/eventos
-- (o diff roda como postgres). Tudo volta no rollback final.
--
-- As seções "INÍCIO CÓPIA 061 … FIM CÓPIA 061" são cópias literais de
-- supabase/migrations/061_fipe_digitada_manual.sql. Se a 061 mudar, refazer as duas cópias.


-- ═════════════════════════════════════════════════════════════════════════════
-- A. PREPARAÇÃO
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('ensaio.txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('ensaio.txid', true), '') <> txid_current()::text then
    raise exception 'ENSAIO 061 ABORTADO: o editor não está rodando o script como uma transação única. Nada foi criado.';
  end if;
end
$$;

drop schema if exists ensaio_061 cascade;
create schema ensaio_061;

create table ensaio_061.resultado (
  n       serial primary key,
  teste   text,
  status  text,       -- PASSOU | FALHOU | ATENÇÃO | INFO
  detalhe text
);

create function ensaio_061.ok(p_teste text, p_cond boolean, p_detalhe text) returns void
language sql as $$
  insert into ensaio_061.resultado (teste, status, detalhe)
  values (p_teste, case when coalesce(p_cond, false) then 'PASSOU' else 'FALHOU' end, p_detalhe)
$$;

create function ensaio_061.reg(p_teste text, p_status text, p_detalhe text) returns void
language sql as $$
  insert into ensaio_061.resultado (teste, status, detalhe) values (p_teste, p_status, p_detalhe)
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- B1. 061 — 1ª aplicação
-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA 061 (1)
do $$
begin
  if to_regclass('public.fipe_batch') is null then
    raise exception '061 ABORTADA: fipe_batch não existe';
  end if;
  if to_regprocedure('public.estoque_registrar_diff(text)') is null then
    raise exception '061 ABORTADA: estoque_registrar_diff não existe (aplique a 060 antes)';
  end if;
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. Trigger: o manual não é rebaixado nem sobrescrito por UPDATE automático
-- ═════════════════════════════════════════════════════════════════════════════

create or replace function public.fipe_batch_protege_manual()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- 1.5 = SCORE_MANUAL (src/lib/fipe/batch-tipos.ts). Mudou lá, mude aqui.
  if old.score is not null and old.score >= 1.5 and (new.score is null or new.score < 1.5) then
    return null;  -- mantém a linha manual intacta; o upsert/rebaixamento vira no-op
  end if;
  return new;
end;
$$;

comment on function public.fipe_batch_protege_manual() is
  'Trigger (061): UPDATE em fipe_batch que tiraria a linha do override manual (score >= 1.5) é ignorado. Para voltar ao automático, apague a linha.';

drop trigger if exists fipe_batch_protege_manual on public.fipe_batch;
create trigger fipe_batch_protege_manual
  before update on public.fipe_batch
  for each row execute function public.fipe_batch_protege_manual();

comment on column public.fipe_batch.score is
  'Score do match de modelo (findModelos), 0..~1.1. NULL = match legado sem procedência (não confirmado). 0 = revogado pelo sync. 1.5 = override manual: versão escolhida no drawer ou valor DIGITADO na grade (sem marca/modelo/ano/referência; fipe_modelo_nome = ''Digitado por …''). Manual com preco_fipe > 0 é FIPE confirmada e o sync não o altera (trigger fipe_batch_protege_manual).';

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. estoque_registrar_diff: override manual conta como FIPE confirmada
-- ═════════════════════════════════════════════════════════════════════════════
-- Cópia da 060 (seção 8.1) com UMA mudança: o CASE de fipe_confirmada. create or replace
-- preserva dono, grants e o revoke de anon da 060.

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
-- FIM CÓPIA 061 (1)

-- ═════════════════════════════════════════════════════════════════════════════
-- B2. 061 — 2ª aplicação (idempotência)
-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA 061 (2)
do $$
begin
  if to_regclass('public.fipe_batch') is null then
    raise exception '061 ABORTADA: fipe_batch não existe';
  end if;
  if to_regprocedure('public.estoque_registrar_diff(text)') is null then
    raise exception '061 ABORTADA: estoque_registrar_diff não existe (aplique a 060 antes)';
  end if;
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. Trigger: o manual não é rebaixado nem sobrescrito por UPDATE automático
-- ═════════════════════════════════════════════════════════════════════════════

create or replace function public.fipe_batch_protege_manual()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- 1.5 = SCORE_MANUAL (src/lib/fipe/batch-tipos.ts). Mudou lá, mude aqui.
  if old.score is not null and old.score >= 1.5 and (new.score is null or new.score < 1.5) then
    return null;  -- mantém a linha manual intacta; o upsert/rebaixamento vira no-op
  end if;
  return new;
end;
$$;

comment on function public.fipe_batch_protege_manual() is
  'Trigger (061): UPDATE em fipe_batch que tiraria a linha do override manual (score >= 1.5) é ignorado. Para voltar ao automático, apague a linha.';

drop trigger if exists fipe_batch_protege_manual on public.fipe_batch;
create trigger fipe_batch_protege_manual
  before update on public.fipe_batch
  for each row execute function public.fipe_batch_protege_manual();

comment on column public.fipe_batch.score is
  'Score do match de modelo (findModelos), 0..~1.1. NULL = match legado sem procedência (não confirmado). 0 = revogado pelo sync. 1.5 = override manual: versão escolhida no drawer ou valor DIGITADO na grade (sem marca/modelo/ano/referência; fipe_modelo_nome = ''Digitado por …''). Manual com preco_fipe > 0 é FIPE confirmada e o sync não o altera (trigger fipe_batch_protege_manual).';

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. estoque_registrar_diff: override manual conta como FIPE confirmada
-- ═════════════════════════════════════════════════════════════════════════════
-- Cópia da 060 (seção 8.1) com UMA mudança: o CASE de fipe_confirmada. create or replace
-- preserva dono, grants e o revoke de anon da 060.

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
-- FIM CÓPIA 061 (2)

do $$
begin
  perform ensaio_061.ok('B idempotência: 1 trigger fipe_batch_protege_manual',
    (select count(*) from pg_trigger where tgrelid = 'public.fipe_batch'::regclass
       and tgname = 'fipe_batch_protege_manual' and not tgisinternal) = 1, '');
  perform ensaio_061.ok('B estoque_registrar_diff tem o CASE do override manual',
    pg_get_functiondef('public.estoque_registrar_diff(text)'::regprocedure) like '%f.score >= 1.5%', '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- C. TRIGGER fipe_batch_protege_manual
-- ═════════════════════════════════════════════════════════════════════════════

-- C1 insert automático
insert into public.fipe_batch (chassi, preco_fipe, fipe_marca_cod, fipe_modelo_cod, fipe_ano_cod, score,
                               plausibilidade_verificada, fipe_referencia, fipe_referencia_cod, atualizado_em)
values ('ENSAIO061-A', 100000, '6', 1, '2022-1', 0.9, true, 'dezembro/2026', 340, now());

do $$
begin
  perform ensaio_061.ok('C1 insert automático',
    exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-A' and preco_fipe = 100000 and score = 0.9), '');
end
$$;

-- C2 automático → manual (digitada: sem versão nem referência) passa
update public.fipe_batch
   set preco_fipe = 123456.78, score = 1.5, plausibilidade_verificada = true,
       fipe_marca_cod = null, fipe_modelo_cod = null, fipe_ano_cod = null,
       fipe_modelo_nome = 'Digitado por ensaio', fipe_referencia = null, fipe_referencia_cod = null
 where chassi = 'ENSAIO061-A';

do $$
begin
  perform ensaio_061.ok('C2 automático → manual (digitada) passa',
    exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-A' and preco_fipe = 123456.78
              and score = 1.5 and fipe_referencia is null), '');
end
$$;

-- C3 manual → automático (rebaixamento do sync) vira no-op
update public.fipe_batch set score = 0, plausibilidade_verificada = false where chassi = 'ENSAIO061-A';
update public.fipe_batch set score = null where chassi = 'ENSAIO061-A';

do $$
begin
  perform ensaio_061.ok('C3 manual → automático/revogado/NULL bloqueado (no-op)',
    exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-A' and score = 1.5
              and plausibilidade_verificada and preco_fipe = 123456.78), '');
end
$$;

-- C4 manual → manual com outro valor passa (pessoa digitou de novo / Definir FIPE / reconsulta do mês)
update public.fipe_batch
   set preco_fipe = 130000, fipe_marca_cod = '6', fipe_modelo_cod = 99, fipe_ano_cod = '2022-1',
       fipe_referencia = 'janeiro/2027', fipe_referencia_cod = 341
 where chassi = 'ENSAIO061-A';

do $$
begin
  perform ensaio_061.ok('C4 manual → manual com outro valor passa',
    exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-A' and preco_fipe = 130000
              and score = 1.5 and fipe_referencia_cod = 341), '');
end
$$;

-- C5 upsert ON CONFLICT do sync (score automático) sobre manual vira no-op
insert into public.fipe_batch (chassi, preco_fipe, fipe_marca_cod, fipe_modelo_cod, fipe_ano_cod, score,
                               plausibilidade_verificada, fipe_referencia, fipe_referencia_cod, atualizado_em)
values ('ENSAIO061-A', 99000, '6', 1, '2022-1', 0.95, true, 'janeiro/2027', 341, now())
on conflict (chassi) do update set
  preco_fipe = excluded.preco_fipe, fipe_marca_cod = excluded.fipe_marca_cod,
  fipe_modelo_cod = excluded.fipe_modelo_cod, fipe_ano_cod = excluded.fipe_ano_cod,
  score = excluded.score, plausibilidade_verificada = excluded.plausibilidade_verificada,
  fipe_referencia = excluded.fipe_referencia, fipe_referencia_cod = excluded.fipe_referencia_cod,
  atualizado_em = excluded.atualizado_em;

do $$
begin
  perform ensaio_061.ok('C5 upsert ON CONFLICT do sync sobre manual vira no-op',
    exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-A' and preco_fipe = 130000
              and score = 1.5 and fipe_modelo_cod = 99), '');
end
$$;

-- C6 automático → automático continua livre (o trigger só olha linha manual)
insert into public.fipe_batch (chassi, preco_fipe, score, plausibilidade_verificada, fipe_referencia, fipe_referencia_cod)
values ('ENSAIO061-B', 50000, 0.8, true, 'dezembro/2026', 340);
update public.fipe_batch set preco_fipe = 51000, score = 0 where chassi = 'ENSAIO061-B';

do $$
begin
  perform ensaio_061.ok('C6 automático → automático/revogado continua livre',
    exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-B' and preco_fipe = 51000 and score = 0), '');
end
$$;

-- C7 DELETE livre ("voltar para o automático")
delete from public.fipe_batch where chassi = 'ENSAIO061-A' and score >= 1.5;

do $$
begin
  perform ensaio_061.ok('C7 DELETE de linha manual é livre',
    not exists (select 1 from public.fipe_batch where chassi = 'ENSAIO061-A'), '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- D. estoque_registrar_diff: CASE de fipe_confirmada
-- ═════════════════════════════════════════════════════════════════════════════
-- 2 carros reais do estoque: um recebe FIPE DIGITADA (manual sem referência) → conta como
-- confirmada; o outro recebe automático SEM referência → não conta. Roda o diff como postgres.

do $$
declare
  c_man  text;
  c_auto text;
  r      jsonb;
  v_man  numeric;
  v_auto numeric;
begin
  select chassi into c_man from public.veiculos_atual
   where coalesce(btrim(chassi), '') <> '' order by chassi limit 1;
  select chassi into c_auto from public.veiculos_atual
   where coalesce(btrim(chassi), '') <> '' and chassi <> c_man order by chassi limit 1;
  if c_man is null or c_auto is null then
    perform ensaio_061.reg('D diff: FIPE digitada conta como confirmada', 'ATENÇÃO', 'estoque com menos de 2 carros');
    return;
  end if;

  delete from public.fipe_batch where chassi in (c_man, c_auto);
  insert into public.fipe_batch (chassi, preco_fipe, score, plausibilidade_verificada, fipe_modelo_nome)
  values (c_man, 234567.89, 1.5, true, 'Digitado por ensaio');
  insert into public.fipe_batch (chassi, preco_fipe, score, plausibilidade_verificada)
  values (c_auto, 111111.11, 0.9, true);

  r := public.estoque_registrar_diff('manual');
  select fipe_confirmada into v_man  from public.estoque_estado where chassi = c_man;
  select fipe_confirmada into v_auto from public.estoque_estado where chassi = c_auto;

  perform ensaio_061.ok('D1 diff: FIPE digitada (manual sem referência) = fipe_confirmada ao centavo',
    v_man = 234567.89, format('%s → %s; diff %s', c_man, v_man, r));
  perform ensaio_061.ok('D2 diff: automático sem referência NÃO é fipe_confirmada',
    v_auto is null, format('%s → %s', c_auto, v_auto));
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- K. RELATÓRIO + ROLLBACK
-- ═════════════════════════════════════════════════════════════════════════════
-- A exceção abaixo é PROPOSITAL: mostra o relatório e desfaz TUDO (061 nas duas aplicações,
-- linhas fictícias, mudanças em fipe_batch/estoque_estado/eventos, schema ensaio_061).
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
    from ensaio_061.resultado;

  select string_agg(format('[%s] %s — %s', status, teste, detalhe), E'\n' order by n)
    into v_rel from ensaio_061.resultado;

  raise exception using
    message = format(E'ENSAIO 061 — RESULTADO: %s PASSOU, %s FALHOU, %s ATENÇÃO (tudo desfeito, nada gravado)\n%s',
                     v_passou, v_falhou, v_atencao, v_rel),
    hint = 'Erro proposital: é o rollback do ensaio. Só aplique a 061 com 0 FALHOU.';
end
$$;
