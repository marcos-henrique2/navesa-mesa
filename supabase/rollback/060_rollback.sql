-- Navesa Mesa — ROLLBACK da 060 (controle diário do pátio)
--
-- Remove TUDO que a 060 criou: 7 tabelas (com dados!), 2 views, 8 funções, triggers,
-- policies e a participação na publication supabase_realtime (cai junto com a tabela).
-- Não toca em nada de antes da 060 (veiculos, fipe_batch, mesa_*, perfis, 059).
--
-- TRAVA DE DADOS: se já houver valor manual (patio_valor), evento manual ou avaliação do
-- AA, o rollback ABORTA. Para apagar mesmo assim, faça backup antes:
--     create table public.bkp_patio_valor_060        as select * from public.patio_valor;
--     create table public.bkp_patio_valor_evento_060 as select * from public.patio_valor_evento;
--     create table public.bkp_aa_avaliacao_060       as select * from public.aa_avaliacao;
-- e troque 'nao' por 'sim' na linha marcada abaixo. (patio_estado e os eventos do sync são
-- reconstruíveis só a partir da data da nova semeadura; o histórico do NBS se perde.)
--
-- IDEMPOTENTE: pode rodar 2x. APLICAÇÃO: SQL Editor, o arquivo inteiro (uma transação).
-- Se a 059 estiver aplicada, nada a desfazer nela: as linhas das tabelas do pátio na lista
-- da 059 são ignoradas quando a tabela não existe (to_regclass is null → notice).

select set_config('navesa.r060_forcar', 'nao', true);   -- ← 'sim' só depois do backup

do $$
declare
  v_val integer := 0;
  v_evt integer := 0;
  v_aa  integer := 0;
begin
  if to_regclass('public.patio_valor') is not null then
    execute 'select count(*) from public.patio_valor' into v_val;
  end if;
  if to_regclass('public.patio_valor_evento') is not null then
    execute 'select count(*) from public.patio_valor_evento' into v_evt;
  end if;
  if to_regclass('public.aa_avaliacao') is not null then
    execute 'select count(*) from public.aa_avaliacao' into v_aa;
  end if;
  if (v_val + v_evt + v_aa) > 0 and current_setting('navesa.r060_forcar', true) <> 'sim' then
    raise exception '060_rollback ABORTADO: há dados (patio_valor=%, patio_valor_evento=%, aa_avaliacao=%). Faça o backup do cabeçalho e marque ''sim''.',
      v_val, v_evt, v_aa;
  end if;
end
$$;

drop view if exists public.patio_feed;
drop view if exists public.aa_avaliacao_vigente;

drop function if exists public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text);
drop function if exists public.aa_importar_avaliacoes(jsonb);
drop function if exists public.patio_registrar_diff(text);
drop function if exists public.patio_corte_destaque();

-- tabelas (triggers, policies, índices, identidades e publication caem junto)
drop table if exists public.patio_sync_evento;
drop table if exists public.patio_sync_execucao;
drop table if exists public.patio_estado;
drop table if exists public.patio_valor_evento;
drop table if exists public.patio_valor;
drop table if exists public.aa_avaliacao;
drop table if exists public.aa_avaliacao_import;

drop function if exists public.patio_trg_valor_log();
drop function if exists public.patio_trg_valor_antes();
drop function if exists public.patio_trg_bloqueia();
drop function if exists public.aa_status_norm(text);

do $$
begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public'
                and c.relname in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                                  'patio_estado', 'patio_sync_evento', 'patio_sync_execucao',
                                  'patio_feed', 'aa_avaliacao_vigente')) then
    raise exception '060_rollback: sobrou objeto da 060';
  end if;
  raise notice '060_rollback OK: objetos da 060 removidos';
end
$$;
