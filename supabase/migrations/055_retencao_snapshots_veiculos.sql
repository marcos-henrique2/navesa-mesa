-- Navesa Mesa — 055: retenção dos snapshots de estoque (`veiculos`)
--
-- PROBLEMA (medido no remoto em 2026-12-03):
--   Supabase FREE = 500 MB. Banco = 346 MB, dos quais `veiculos` = 324 MB
--   (heap 170 MB + 154 MB de índices), 698.042 linhas, 628 snapshots, 3.855 chassis.
--   O sync NBS grava um snapshot COMPLETO (~1.130 linhas) a cada 2h ≈ 13,5 mil
--   linhas/dia ≈ 6,5 MB/dia → estoura os 500 MB em ~3–4 semanas e o banco vira
--   read-only. O crescimento também é a causa dos timeouts de `veiculos_origem` (053).
--
-- QUEM LÊ HISTÓRICO DE SNAPSHOT (levantamento completo: pg_depend, pg_proc, pg_trigger,
-- pg_constraint e grep em src/, scripts/, cerebro/):
--   • view `veiculos_atual` (052) → só o snapshot MAIS RECENTE com veículos.
--   • view `veiculos_origem` (053) → só a linha do snapshot MAIS ANTIGO de cada chassi
--     (app usa só chassi + cod_empresa, painel Vendas Usados Matriz).
--   • scripts/sync-nbs/calcular-markup-estoque.ts → UPDATE no snapshot DA RODADA.
--   • cérebro (role cerebro_leitor) → `veiculos_atual` + último `estoque_snapshots`.
--   • `listEstoqueSnapshots()` lê só a tabela de cabeçalhos (e nem é chamada hoje).
--   • NENHUMA função/trigger do schema public cita `veiculos`/`estoque_snapshots`; a
--     única FK é veiculos.snapshot_id → estoque_snapshots (ON DELETE CASCADE).
--     `kpi_snapshots` guarda agregados próprios, sem FK. O trigger
--     repasses_congela_desfecho_nos_snapshots é de `repasse_precificacao_sugerida`,
--     não tem relação com `veiculos`.
--   ⇒ Nenhuma tela/relatório lê snapshots intermediários. Mesmo assim a regra abaixo é
--     conservadora: mantém histórico diário e semanal pra uso futuro (evolução de estoque).
--
-- REGRA DE RETENÇÃO (função `podar_snapshots_veiculos`), por snapshot:
--   1. Snapshot ATUAL (mais recente com veículos) e qualquer um mais novo → nunca toca.
--   2. Últimos `p_dias_completos` dias (padrão 14) → TODOS os snapshots, completos.
--   3. Até `p_dias_diario` dias (padrão 90) → o ÚLTIMO snapshot de cada dia (Brasília).
--   4. Antes disso → o ÚLTIMO snapshot de cada semana.
--   5. Snapshot sem data (data_upload e data_geracao nulas) → nunca toca.
--   Os demais são "podáveis". Dentro de um snapshot podável, a linha que é a MAIS ANTIGA
--   do seu chassi (= a linha que `veiculos_origem` devolve) é SEMPRE preservada
--   — `veiculos_origem` fica byte a byte igual. Cabeçalho podável que ficou sem nenhuma
--   linha é apagado; o que guarda linha de origem fica, marcado com `podado_em`.
--
-- NÚMEROS (remoto, 2026-12-03, padrão 14/90):
--   podáveis 472 snapshots · apaga 520.018 linhas (74,5%) · preserva 2.955 linhas de origem
--   restam ~178 mil linhas → `veiculos` ~324 MB → ~85–90 MB DEPOIS do VACUUM FULL.
--   (com p_dias_completos = 7: apaga 607.053, restam ~91 mil, ~45 MB.)
--   Regime: ~14×12 + 76 + 1/semana snapshots ≈ 280 mil linhas (~135 MB) e +~30 MB/ano.
--
-- ⚠️ DELETE NÃO DEVOLVE ESPAÇO AO LIMITE. O Supabase mede o tamanho físico do banco
-- (pg_database_size). Depois do DELETE, o (auto)VACUUM só marca o espaço como reutilizável
-- (o banco PARA DE CRESCER, mas o número continua ~346 MB). Para o número cair é preciso
-- `VACUUM FULL public.veiculos` (reescreve tabela + 9 índices; ACCESS EXCLUSIVE lock —
-- bloqueia leitura de veiculos enquanto roda). Ver o roteiro no fim deste arquivo.
--
-- AGENDAMENTO: o sync NBS (scripts/sync-nbs/index.ts) chama a função ao final de toda
-- rodada que gravou snapshot, via RPC service_role, com lote pequeno (cabe nos 8 s do
-- PostgREST). Falha da poda NUNCA derruba o sync. pg_cron está disponível mas NÃO
-- instalado no projeto — alternativa opcional comentada no fim.
--
-- SEGURANÇA: SECURITY INVOKER (não precisa de DEFINER: service_role e postgres já
-- ignoram RLS). EXECUTE só pra service_role — revogado de public/anon/authenticated.
--
-- IDEMPOTENTE: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE FUNCTION, REVOKE/GRANT.
-- Aplicar esta migration NÃO apaga nada: só cria a coluna e a função.
--
-- ROLLBACK do schema: DROP FUNCTION public.podar_snapshots_veiculos(int,int,int,boolean);
--   ALTER TABLE public.estoque_snapshots DROP COLUMN IF EXISTS podado_em;
-- Linhas apagadas NÃO voltam sem backup (plano free não tem backup baixável/PITR) —
-- por isso o roteiro exporta antes.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Marcador de snapshot podado (fica com só as linhas de origem)
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.estoque_snapshots
  add column if not exists podado_em timestamptz;

comment on column public.estoque_snapshots.podado_em is
  'Preenchido pela retenção (055): o snapshot NÃO está mais completo — só restaram as linhas '
  'que são a origem (snapshot mais antigo) de algum chassi. total_veiculos continua sendo o '
  'total ORIGINAL do snapshot. NULL = snapshot completo.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Função de poda
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.podar_snapshots_veiculos(
  p_dias_completos integer default 14,
  p_dias_diario    integer default 90,
  p_max_linhas     integer default 5000,
  p_simular        boolean default false
)
returns table (
  linhas_apagadas     bigint,
  snapshots_tocados   integer,
  cabecalhos_apagados integer,
  pode_haver_mais     boolean,
  linhas_podaveis     bigint   -- só preenchido em p_simular (contagem completa, cara)
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_atual    bigint;
  v_cand     bigint[];
  v_apagadas bigint := 0;
  v_tocados  bigint[] := '{}';
  v_cab      integer := 0;
  v_podaveis bigint;
begin
  if p_dias_completos is null or p_dias_completos < 2 then
    raise exception 'podar_snapshots_veiculos: p_dias_completos deve ser >= 2 (recebido %)', p_dias_completos;
  end if;
  if p_dias_diario is null or p_dias_diario < p_dias_completos then
    raise exception 'podar_snapshots_veiculos: p_dias_diario (%) deve ser >= p_dias_completos (%)',
      p_dias_diario, p_dias_completos;
  end if;
  if p_max_linhas is null or p_max_linhas < 1 then
    raise exception 'podar_snapshots_veiculos: p_max_linhas deve ser >= 1';
  end if;

  -- Uma poda por vez (sync + execução manual simultâneos): quem chega depois sai sem fazer nada.
  if not pg_try_advisory_xact_lock(hashtext('public.podar_snapshots_veiculos')::bigint) then
    return query select 0::bigint, 0, 0, true, null::bigint;
    return;
  end if;

  -- Snapshot atual = mesma definição de veiculos_atual (052).
  select s.id into v_atual
    from public.estoque_snapshots s
   where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
   order by s.id desc
   limit 1;

  if v_atual is null then
    return query select 0::bigint, 0, 0, false, 0::bigint;
    return;
  end if;

  -- Representantes (diário/semanal) escolhidos só entre snapshots COMPLETOS e não vazios:
  -- um snapshot podado nunca vira representante, e representante nunca é podado → regra estável.
  with s as (
    select e.id,
           coalesce(e.data_upload, e.data_geracao) as ts,
           (coalesce(e.data_upload, e.data_geracao) at time zone 'America/Sao_Paulo')::date as dia
      from public.estoque_snapshots e
     where e.podado_em is null
       and coalesce(e.data_upload, e.data_geracao) is not null
       and exists (select 1 from public.veiculos x where x.snapshot_id = e.id)
  ), rep as (
    select s.id, s.ts,
           s.id = max(s.id) over (partition by s.dia)                                as ult_dia,
           s.id = max(s.id) over (partition by date_trunc('week', s.dia::timestamp)) as ult_sem
      from s
  )
  select coalesce(array_agg(e.id order by e.id), '{}')
    into v_cand
    from public.estoque_snapshots e
   where e.id < v_atual
     and coalesce(e.data_upload, e.data_geracao) < now() - make_interval(days => p_dias_completos)
     and not exists (
       select 1 from rep r
        where r.id = e.id
          and ((r.ult_dia and r.ts >= now() - make_interval(days => p_dias_diario)) or r.ult_sem)
     );

  if cardinality(v_cand) = 0 then
    return query select 0::bigint, 0, 0, false, 0::bigint;
    return;
  end if;

  if p_simular then
    select count(*) into v_podaveis
      from public.veiculos v
     where v.snapshot_id = any (v_cand)
       and exists (select 1 from public.veiculos o
                    where o.chassi = v.chassi and o.snapshot_id < v.snapshot_id);
    return query select 0::bigint, cardinality(v_cand), 0, v_podaveis > 0, v_podaveis;
    return;
  end if;

  -- Apaga em lote. A linha MAIS ANTIGA de cada chassi nunca satisfaz o EXISTS
  -- (não há linha com snapshot_id menor) → veiculos_origem fica intacta.
  with alvo as (
    select v.id
      from public.veiculos v
     where v.snapshot_id = any (v_cand)
       and exists (select 1 from public.veiculos o
                    where o.chassi = v.chassi and o.snapshot_id < v.snapshot_id)
     limit p_max_linhas
  ), del as (
    delete from public.veiculos v
     using alvo
     where v.id = alvo.id
    returning v.snapshot_id
  )
  select count(*), coalesce(array_agg(distinct del.snapshot_id), '{}')
    into v_apagadas, v_tocados
    from del;

  update public.estoque_snapshots e
     set podado_em = now()
   where e.id = any (v_tocados)
     and e.podado_em is null;

  -- Cabeçalho podável que ficou sem nenhuma linha (nem de origem) sai também.
  with d as (
    delete from public.estoque_snapshots e
     where e.id = any (v_cand)
       and not exists (select 1 from public.veiculos x where x.snapshot_id = e.id)
    returning 1
  )
  select count(*) into v_cab from d;

  return query select v_apagadas, cardinality(v_tocados), v_cab, v_apagadas >= p_max_linhas, null::bigint;
end;
$$;

comment on function public.podar_snapshots_veiculos(integer, integer, integer, boolean) is
  'Retenção de snapshots de estoque (055). Mantém: snapshot atual; todos dos últimos p_dias_completos '
  'dias; o último de cada dia até p_dias_diario; o último de cada semana antes disso; e SEMPRE a linha '
  'de origem (snapshot mais antigo) de cada chassi (veiculos_origem intacta). Apaga no máximo '
  'p_max_linhas por chamada (chame de novo enquanto pode_haver_mais). p_simular = só conta. '
  'Não devolve espaço físico: precisa de VACUUM FULL public.veiculos pra o tamanho cair.';

revoke all on function public.podar_snapshots_veiculos(integer, integer, integer, boolean) from public;
revoke all on function public.podar_snapshots_veiculos(integer, integer, integer, boolean) from anon, authenticated;
grant execute on function public.podar_snapshots_veiculos(integer, integer, integer, boolean) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROTEIRO DA PRIMEIRA PODA (manual, SQL Editor, role postgres — NÃO faz parte da migration)
-- Fazer fora do horário do sync (roda nas horas pares de Brasília, :00), ex. 21:15–21:50.
-- ─────────────────────────────────────────────────────────────────────────────
-- 0) BACKUP (irreversível sem ele). Na máquina do Marcos, com a connection string do projeto:
--      psql "<URI>" -c "\copy (select * from public.veiculos) to 'veiculos_2026-12-03.csv' csv header"
--      psql "<URI>" -c "\copy (select * from public.estoque_snapshots) to 'estoque_snapshots_2026-12-03.csv' csv header"
--    (ou: supabase db dump --linked --data-only -s public -f backup_2026-12-03.sql)
--
-- 1) Foto da origem pra conferência:
--      create table if not exists public._origem_antes_055 as
--        select chassi, cod_empresa, snapshot_id from public.veiculos_origem;
--      select count(*) from public.veiculos_atual;           -- anotar (hoje 1.138)
--
-- 2) Simular (não apaga):
--      select * from public.podar_snapshots_veiculos(p_simular => true);
--      -- esperado ~ snapshots_tocados 472, linhas_podaveis ~520 mil
--
-- 3) Podar em lotes de 100 mil (cada execução = 1 transação; repetir até pode_haver_mais = false,
--    ~6 execuções de ~20–60 s cada):
--      select * from public.podar_snapshots_veiculos(p_max_linhas => 100000);
--
-- 4) Conferir (os dois devem dar 0 linhas / mesmo número):
--      select * from public._origem_antes_055
--      except select chassi, cod_empresa, snapshot_id from public.veiculos_origem;
--      select chassi, cod_empresa, snapshot_id from public.veiculos_origem
--      except select * from public._origem_antes_055;
--      select count(*) from public.veiculos_atual;           -- igual ao passo 1
--      drop table public._origem_antes_055;
--
-- 5) Recuperar o espaço (EXECUTAR SOZINHO, não roda dentro de transação). Trava leitura e escrita
--    de `veiculos` durante a execução — estimado 30 s a 2 min (~180 mil linhas + 9 índices; precisa
--    de ~90 MB livres temporários, há ~150 MB):
--      vacuum (full, analyze, verbose) public.veiculos;
--      vacuum (full, analyze) public.estoque_snapshots;
--
-- 6) Medir:
--      select pg_size_pretty(pg_database_size(current_database())),
--             pg_size_pretty(pg_total_relation_size('public.veiculos'));
--      -- esperado: banco ~110 MB, veiculos ~85–90 MB
--
-- ALTERNATIVA DE AGENDAMENTO (opcional; o sync já chama a função): habilitar pg_cron no
-- Dashboard (Database → Extensions) e então:
--   select cron.schedule('podar-snapshots-veiculos', '15 7 * * *',   -- 04:15 Brasília
--     $cron$ select public.podar_snapshots_veiculos(p_max_linhas => 50000) $cron$);
