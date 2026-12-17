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
