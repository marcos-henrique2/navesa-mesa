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
  v_snaps_sim integer;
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

  -- Simulação: snapshots_tocados = snapshots que TÊM linha a apagar (um snapshot já podado,
  -- que só guarda linhas de origem, continua candidato mas não conta) — mesmo significado
  -- do modo real.
  if p_simular then
    select count(*), count(distinct v.snapshot_id)::integer
      into v_podaveis, v_snaps_sim
      from public.veiculos v
     where v.snapshot_id = any (v_cand)
       and exists (select 1 from public.veiculos o
                    where o.chassi = v.chassi and o.snapshot_id < v.snapshot_id);
    return query select 0::bigint, v_snaps_sim, 0, v_podaveis > 0, v_podaveis;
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

-- ═════════════════════════════════════════════════════════════════════════════
-- ROTEIRO MANUAL DA PRIMEIRA PODA (NÃO faz parte da migration — tudo comentado)
-- ═════════════════════════════════════════════════════════════════════════════
-- ORDEM OBRIGATÓRIA (não pule nem inverta etapas):
--   (1) BACKUP e conferência das contagens          → sem isso, NÃO siga.
--   (2) Aplicar a 055 e conferir os GRANTS.
--   (3) Poda manual em lotes de 50.000 + conferência da origem.
--   (4) VACUUM FULL — CADA comando numa execução SEPARADA do SQL Editor.
--   (5) Só então o sync com o gancho de poda entra em produção
--       (até lá, rodar o sync novo com --sem-poda-snapshots).
--
-- QUANDO: fora das horas do sync. O sync NBS roda nas HORAS PARES de Brasília (:00);
-- trabalhe em hora ímpar, ex. 21:05–21:55. Se uma etapa passar da hora cheia par, pare
-- e retome na próxima janela ímpar (a poda é retomável: chame de novo).
-- ONDE: SQL Editor do Supabase (role postgres), exceto o backup, que roda na máquina.
--
-- ─── (1) BACKUP + CONFERÊNCIA ────────────────────────────────────────────────
-- Linhas apagadas NÃO voltam sem backup (plano free não tem backup baixável/PITR).
-- Na raiz do repositório (Node 22, usa SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY do
-- .env.nbs-sync.local; só lê, não escreve nada no banco):
--      npx tsx scripts/backup-veiculos.ts
--    (pasta padrão: Documentos\backup-navesa-mesa\<data>; outra pasta: passe como argumento,
--     ex. npx tsx scripts/backup-veiculos.ts "D:\backup\2026-12-03")
-- Gera veiculos.csv e estoque_snapshots.csv (com cabeçalho) e, no fim, compara as linhas
-- exportadas com count(*) do banco — termina com "OK" ou falha (exit 1) se divergir.
-- Conferência manual extra no SQL Editor:
--      select count(*) from public.veiculos;            -- ≈ linhas de veiculos.csv (hoje ~698 mil)
--      select count(*) from public.estoque_snapshots;   -- = linhas de estoque_snapshots.csv
-- Guarde os 2 CSVs fora do PC também (pendrive/OneDrive). Divergiu? NÃO siga.
--
-- ─── (2) APLICAR A 055 + CONFERIR GRANTS ─────────────────────────────────────
-- Cole este arquivo inteiro no SQL Editor e execute (só cria coluna + função; não apaga nada).
-- Depois, numa execução nova:
--      select has_function_privilege('anon',
--               'public.podar_snapshots_veiculos(int,int,int,boolean)', 'execute') as anon,
--             has_function_privilege('authenticated',
--               'public.podar_snapshots_veiculos(int,int,int,boolean)', 'execute') as authenticated,
--             has_function_privilege('service_role',
--               'public.podar_snapshots_veiculos(int,int,int,boolean)', 'execute') as service_role;
--      -- esperado: anon = false, authenticated = false, service_role = true.
--      -- anon ou authenticated = true → PARE (qualquer usuário logado poderia podar).
--
-- ─── (3) PODA MANUAL EM LOTES DE 50.000 ──────────────────────────────────────
-- ORDEM COM A 056: aplique a migration 056 (origem materializada em
-- `veiculos_origem_cache`, correção do timeout do painel Vendas Usados Matriz) ANTES
-- deste passo (3). Depois da 056 a view `veiculos_origem` lê do cache, então comparar a
-- view antes/depois da poda não prova nada sobre `veiculos` — por isso a foto e a
-- conferência abaixo usam a DERIVAÇÃO DIRETA de `veiculos` (mesma semântica da 053:
-- DISTINCT ON (chassi) ORDER BY chassi, snapshot_id) e, no fim, conferem também o cache.
-- (Se por algum motivo a 056 ainda NÃO estiver aplicada, o roteiro vale igual: só pule as
--  duas consultas marcadas "[só com a 056]" no 3d.)
--
-- 3a) Foto da origem pra conferência — em schema PRÓPRIO, fora do `public` (o default ACL
--     do Supabase em `public` daria SELECT a anon/authenticated via REST; `manut` não é
--     exposto pelo PostgREST). Lê ~700 mil linhas: alguns segundos no SQL Editor.
--      create schema if not exists manut;
--      revoke all on schema manut from public, anon, authenticated;
--      create table manut._origem_antes_055 as
--        select distinct on (v.chassi) v.id, v.chassi, v.cod_empresa, v.snapshot_id
--          from public.veiculos v
--         order by v.chassi, v.snapshot_id nulls last, v.id;
--      select count(*) from manut._origem_antes_055;     -- anotar (≈ nº de chassis, hoje ~3.863)
--      select count(*) from public.veiculos_atual;       -- anotar (hoje 1.138)
--
-- 3b) Simular (não apaga):
--      select * from public.podar_snapshots_veiculos(p_simular => true);
--      -- esperado ~ snapshots_tocados 472, linhas_podaveis ~520 mil
--
-- 3c) Podar — UMA execução por vez, repetir até pode_haver_mais = false
--     (~11 execuções; cada uma é 1 transação curta, ~10–30 s):
--      select * from public.podar_snapshots_veiculos(p_max_linhas => 50000);
--
-- 3d) Conferir (as duas primeiras devem voltar 0 linhas; as "[só com a 056]" também 0;
--     a contagem de veiculos_atual, igual ao 3a):
--      create table manut._origem_depois_055 as
--        select distinct on (v.chassi) v.id, v.chassi, v.cod_empresa, v.snapshot_id
--          from public.veiculos v
--         order by v.chassi, v.snapshot_id nulls last, v.id;
--      select * from manut._origem_antes_055 except select * from manut._origem_depois_055;
--      select * from manut._origem_depois_055 except select * from manut._origem_antes_055;
--      -- [só com a 056] cache = derivação direta, nos dois sentidos:
--      select * from manut._origem_depois_055
--      except select id, chassi, cod_empresa, snapshot_id from public.veiculos_origem_cache;
--      select id, chassi, cod_empresa, snapshot_id from public.veiculos_origem_cache
--      except select * from manut._origem_depois_055;
--      select count(*) from public.veiculos_atual;
--      select * from public.podar_snapshots_veiculos(p_simular => true);  -- linhas_podaveis 0
--     Tudo certo → limpar:
--      drop table manut._origem_antes_055;
--      drop table manut._origem_depois_055;
--      drop schema manut;
--     Antes × depois divergiu → NÃO rode o VACUUM; restaure do backup do passo (1).
--     Só o cache divergiu (antes × depois = 0 linhas) → `veiculos` está íntegra; repare o
--     cache com `select * from public.veiculos_origem_cache_reconciliar();` e confira de novo.
--
-- ─── (4) VACUUM FULL — CADA LINHA NUMA EXECUÇÃO SEPARADA ─────────────────────
-- DELETE não devolve espaço ao limite do plano; só o VACUUM FULL reescreve a tabela.
-- VACUUM não roda dentro de bloco de transação: o SQL Editor manda vários comandos juntos
-- numa transação → cole e execute UM comando por vez (nunca os dois juntos, nem com outro
-- SQL). Fora das horas pares (trava leitura e escrita de `veiculos` enquanto roda; estimado
-- 30 s a 2 min; precisa de ~90 MB livres temporários, há ~150 MB).
--   Execução 1:
--      vacuum (full, analyze, verbose) public.veiculos;
--   Execução 2:
--      vacuum (full, analyze) public.estoque_snapshots;
--   Execução 3 (medir):
--      select pg_size_pretty(pg_database_size(current_database())) as banco,
--             pg_size_pretty(pg_total_relation_size('public.veiculos')) as veiculos;
--      -- esperado LOGO APÓS a poda: banco ~110 MB, veiculos ~85–90 MB.
--      -- ATENÇÃO: isso é o piso logo depois da poda. Em regime (14 dias completos + diários +
--      -- semanais) `veiculos` volta a ~135 MB em ~2 semanas e cresce ~30 MB/ano — NÃO é
--      -- sinal de que a poda parou de funcionar.
--
-- ─── (5) SYNC COM O GANCHO DE PODA ───────────────────────────────────────────
-- Só depois de (1)–(4) concluídos o sync novo (que chama a poda no fim da rodada) roda
-- normalmente. Se ele for publicado antes, rode com:
--      npm run sync-nbs -- --sem-poda-snapshots
-- (sem a 055 aplicada a chamada só falha e é registrada em sync_log como fonte 'retencao',
--  sem derrubar o sync; o cérebro ignora essa fonte no aviso de frescor).
-- Em regime cada rodada poda ~1.100 linhas (lote de 5.000 por rodada).
--
-- ALTERNATIVA DE AGENDAMENTO (opcional; o sync já chama a função): habilitar pg_cron no
-- Dashboard (Database → Extensions) e então:
--   select cron.schedule('podar-snapshots-veiculos', '15 7 * * *',   -- 04:15 Brasília
--     $cron$ select public.podar_snapshots_veiculos(p_max_linhas => 50000) $cron$);
