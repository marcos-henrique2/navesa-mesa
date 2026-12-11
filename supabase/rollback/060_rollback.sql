-- Navesa Mesa — ROLLBACK da 060 (relatórios salvos + AA + diff do estoque)
--
-- Remove TUDO que a 060 criou: 12 tabelas (com dados!), 1 view, 20 funções, triggers,
-- policies e a participação na publication supabase_realtime (cai junto com a tabela).
-- Não toca em nada de antes da 060 (veiculos, fipe_batch, mesa_*, perfis, 059).
--
-- TRAVA DE DADOS: se já houver relatório salvo, valor preenchido ou avaliação do AA, o
-- rollback ABORTA. Para apagar mesmo assim, faça backup antes:
--     create table public.bkp_relatorio_salvo_060        as select * from public.relatorio_salvo;
--     create table public.bkp_relatorio_valor_060        as select * from public.relatorio_valor;
--     create table public.bkp_relatorio_valor_evento_060 as select * from public.relatorio_valor_evento;
--     create table public.bkp_relatorio_carro_060        as select * from public.relatorio_carro;
--     create table public.bkp_aa_avaliacao_060           as select * from public.aa_avaliacao;
-- e troque 'nao' por 'sim' na linha marcada abaixo. (estoque_estado/estoque_evento se
-- reconstroem a partir da próxima semeadura; o histórico de mudanças do NBS se perde.)
--
-- IDEMPOTENTE: pode rodar 2x. APLICAÇÃO: SQL Editor, o arquivo inteiro (uma transação).
-- Com a 059 aplicada nada muda nela: as linhas destas tabelas na lista da 059 são ignoradas
-- quando a tabela não existe (to_regclass is null → notice).

select set_config('navesa.r060_forcar', 'nao', true);   -- ← 'sim' só depois do backup

do $$
declare
  v_rel integer := 0;
  v_val integer := 0;
  v_aa  integer := 0;
begin
  if to_regclass('public.relatorio_salvo') is not null then
    execute 'select count(*) from public.relatorio_salvo' into v_rel;
  end if;
  if to_regclass('public.relatorio_valor_evento') is not null then
    execute 'select count(*) from public.relatorio_valor_evento' into v_val;
  end if;
  if to_regclass('public.aa_avaliacao') is not null then
    execute 'select count(*) from public.aa_avaliacao' into v_aa;
  end if;
  if (v_rel + v_val + v_aa) > 0 and current_setting('navesa.r060_forcar', true) <> 'sim' then
    raise exception '060_rollback ABORTADO: há dados (relatorio_salvo=%, relatorio_valor_evento=%, aa_avaliacao=%). Faça o backup do cabeçalho e marque ''sim''.',
      v_rel, v_val, v_aa;
  end if;
end
$$;

drop view if exists public.aa_avaliacao_vigente;

drop function if exists public.relatorio_salvar(jsonb);
drop function if exists public.relatorio_excluir(uuid);
drop function if exists public.relatorio_restaurar(uuid);
drop function if exists public.relatorio_definir_carro(uuid, text, text, text);
drop function if exists public.relatorio_salvar_valor(uuid, text, uuid, numeric, text, integer, text);
drop function if exists public.relatorio_marcar_visita(uuid);
drop function if exists public.relatorio_purgar_lixeira();
drop function if exists public.estoque_registrar_diff(text);
drop function if exists public.aa_importar_avaliacoes(jsonb);

-- tabelas (triggers, policies, índices, identidades e publication caem junto).
-- DROP TABLE não dispara os triggers de DELETE: as guardas append-only não atrapalham.
drop table if exists public.relatorio_visita;
drop table if exists public.relatorio_valor_evento;
drop table if exists public.relatorio_valor;
drop table if exists public.relatorio_carro_evento;
drop table if exists public.relatorio_carro;
drop table if exists public.relatorio_salvo_evento;
drop table if exists public.relatorio_salvo;
drop table if exists public.estoque_evento;
drop table if exists public.estoque_diff_execucao;
drop table if exists public.estoque_estado;
drop table if exists public.aa_avaliacao;
drop table if exists public.aa_avaliacao_import;

drop function if exists public.relatorio_trg_bloqueia();
drop function if exists public.relatorio_trg_salvo_antes();
drop function if exists public.relatorio_trg_salvo_log();
drop function if exists public.relatorio_trg_carro_antes();
drop function if exists public.relatorio_trg_carro_log();
drop function if exists public.relatorio_trg_valor_antes();
drop function if exists public.relatorio_trg_valor_log();
drop function if exists public.relatorio_validar_definicao(jsonb, jsonb);
drop function if exists public.relatorio_corte_padrao();
drop function if exists public.relatorio_exigir_admin();
drop function if exists public.aa_status_norm(text);

do $$
begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public'
                and c.relname in ('relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro',
                                  'relatorio_carro_evento', 'relatorio_valor', 'relatorio_valor_evento',
                                  'relatorio_visita', 'aa_avaliacao', 'aa_avaliacao_import',
                                  'estoque_estado', 'estoque_evento', 'estoque_diff_execucao',
                                  'aa_avaliacao_vigente'))
     or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public'
                   and (p.proname like 'relatorio\_%' or p.proname in ('estoque_registrar_diff',
                        'aa_importar_avaliacoes', 'aa_status_norm'))) then
    raise exception '060_rollback: sobrou objeto da 060';
  end if;
  raise notice '060_rollback OK: objetos da 060 removidos';
end
$$;
