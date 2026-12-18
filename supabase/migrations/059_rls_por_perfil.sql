-- Navesa Mesa — 059: acesso por perfil, FASE 3 (policies com escopo)
--
-- Base: docs/arquitetura/acesso-por-perfil.md §4 e §7 + decisões D1–D11 (§11).
-- PRÉ-REQUISITO: 058 aplicada (perfis + helpers + Marcos admin). Rodar ANTES o ensaio
-- (supabase/ensaios/059_ensaio.sql) e só aplicar esta migration com 0 FALHOU. Rollback
-- pronto em supabase/rollback/059_rollback.sql.
--
-- O QUE MUDA
--   1. Em TODAS as tabelas do §4.1: sai `authenticated_all_access` (e as SELECT-only
--      authenticated_read_markup_piloto_debug / authenticated_read_sync_log /
--      authenticated_select) e entram, sempre TO authenticated:
--        perfil_select        SELECT  (select auth_is_admin()) or (<escopo do vendedor>)
--        perfil_admin_insert  INSERT  with check (select auth_is_admin())
--        perfil_admin_update  UPDATE  using/with check (select auth_is_admin())
--        perfil_admin_delete  DELETE  using (select auth_is_admin())
--      As 3 de escrita só nas tabelas que antes tinham ALL; as que eram SELECT-only
--      continuam sem escrita para authenticated (markup_piloto_debug, sync_log,
--      veiculos_origem_cache). As mesa_* passam de TO public para TO authenticated.
--   2. View veiculos_atual: "snapshot atual" vem de estoque_snapshot_atual_id() (DEFINER,
--      sem RLS) — risco R2. Mesmas colunas, continua security_invoker.
--   3. fila_disparo_whatsapp e marcar_lead_contatado (SECURITY DEFINER, ignoravam RLS):
--      primeira coisa = auth_exigir_admin() (42501 para quem não é admin). Corpo idêntico.
--   4. importar_interessados_repasse / importar_interesses_repasse /
--      importar_repasse_auto_avaliar: revoke EXECUTE de PUBLIC e anon (tinham `=X` e anon=X).
--      Com a 063 no ar (16/12/2026) isso já está feito; aqui é no-op.
--   5. TRUNCATE sai de authenticated em toda tabela de public (menos convite_*), e do default
--      ACL do postgres em public. TRUNCATE IGNORA RLS: com ele um vendedor apagaria `vendas`
--      inteira. Nem o app nem o sync usam (o sync é service_role). Hoje o PostgREST não expõe
--      TRUNCATE e nenhuma função o faz, então é defesa em profundidade. O rollback NÃO
--      devolve (mesma lógica da 063 com o anon).
--   6. custos_detalhados: escopo do vendedor = placa + DIA da venda (helper novo
--      auth_custos_visiveis()), não só placa — revenda por outro vendedor não vaza.
--   7. admin_salvar_perfil grava vendedor_codigo em MAIÚSCULAS (create or replace, mesma
--      assinatura e corpo da 058, só a linha do v_codigo).
--
-- RELAÇÃO COM A 063 (aplicada em 16/12/2026): a 059 não dá grant a anon em nada. A trava do
-- fim compara os grants de anon em public (fora convite_*) antes × depois: se subir, aborta.
--
-- FUNÇÕES DEFINER/RPC (inventário de 18/12/2026, ver doc §4.3): para o vendedor,
--   • DEFINER com guarda de admin: admin_*, fila_disparo_whatsapp, marcar_lead_contatado
--     (esta migration), estoque_registrar_diff e relatorio_purgar_lixeira (060, via
--     relatorio_exigir_admin → auth_exigir_admin). Os auth_* só leem a própria linha.
--   • INVOKER (aa_importar_avaliacoes, importar_*, mesa_*, relatorio_*, sincronizar_*):
--     rodam com o RLS de quem chama; as policies abaixo barram leitura e escrita fora do escopo.
--   • Triggers (fipe_batch_protege_manual etc.): não são chamáveis direto e só disparam em
--     escrita que o RLS já deixou passar.
--
-- ESCOPO DO VENDEDOR (decisões do Marcos)
--   D1  estoque = cod_empresa ∈ auth_lojas() (uso real: 1 loja)
--   D2  vendas  = vendedor_codigo = auth_vendedor_codigo(), SEM filtro de loja
--   D3  vendedor_recebeu NÃO dá visibilidade (não aparece em nenhuma policy)
--   D4  repasses*, leads, lead_interesses, mesa_* (conferência): só admin
--   D5/D6 somente leitura: nenhuma policy de escrita para não-admin (inclui fipe_batch,
--      fipe_cache, veiculos_flags, preco_alvo, cautelar, kpi_snapshots)
--   D7  histórico de snapshots da loja: `veiculos` é E-loja em TODOS os snapshots; dados de
--      venda de colegas ficam em `vendas`/`custos_detalhados`, que são E-vend
--   D10 exporta custo/valoriza/margem do estoque da loja: as colunas de custo estão em
--      `veiculos`/`custos_estoque_detalhado`, liberadas por loja (decisão consciente)
--
-- NÃO MEXE: cerebro_leitor_select (29 policies em 18/12/2026, USING true, TO cerebro_leitor) ·
-- grants do cerebro_leitor · convite_confirmacoes/convite_* · service_role (BYPASSRLS: sync NBS
-- e backup continuam iguais) · grants de tabela (fora o TRUNCATE do item 5).
--
-- TRAVAS
--   • Topo: aborta se não houver admin ativo em perfis ou se faltar algum helper da 058.
--   • Fim: aborta se sobrar policy antiga, se o número de cerebro_leitor_select mudar, se o
--     admin (impersonado) não enxergar as mesmas contagens que o postgres, se o ACL de
--     veiculos_atual mudar, se o anon ganhar qualquer grant, ou se sobrar TRUNCATE para
--     authenticated.
--   Tudo numa transação (SQL Editor): qualquer trava desfaz a migration inteira.
--
-- IDEMPOTENTE: drop policy if exists + create; create or replace; revoke/grant/alter default
-- privileges repetíveis. O ensaio aplica 2x.
-- ROLLBACK: supabase/rollback/059_rollback.sql (policies, view e funções voltam ao estado de
-- 18/12/2026; NÃO devolve TRUNCATE a authenticated nem EXECUTE a anon se a 063 estiver no ar).


-- ═════════════════════════════════════════════════════════════════════════════
-- 0. PRÉ-CONDIÇÕES
-- ═════════════════════════════════════════════════════════════════════════════

-- Trava de transação única: se o editor rodasse instrução por instrução, as travas do fim
-- não conseguiriam desfazer o que veio antes. A configuração LOCAL some no commit de cada
-- instrução; então a conferência falha e nada além desta linha roda.
select set_config('navesa.m059_txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('navesa.m059_txid', true), '') <> txid_current()::text then
    raise exception '059 ABORTADA: o script não está rodando como uma transação única (rode o arquivo inteiro de uma vez)';
  end if;
end
$$;

do $$
declare
  f text;
  v_cer integer;
begin
  foreach f in array array[
    'public.auth_papel()', 'public.auth_is_admin()', 'public.auth_lojas()',
    'public.auth_vendedor_codigo()', 'public.auth_chassis_visiveis()',
    'public.auth_placas_visiveis()', 'public.estoque_snapshot_atual_id()',
    'public.auth_exigir_admin()'
  ] loop
    if to_regprocedure(f) is null then
      raise exception '059 ABORTADA: helper % não existe — aplique a 058 antes', f;
    end if;
  end loop;

  if not exists (select 1 from public.perfis where papel = 'admin' and ativo) then
    raise exception '059 ABORTADA: não existe admin ativo em perfis (sem isso o Marcos perderia o acesso)';
  end if;

  select count(*) into v_cer from pg_policies where policyname = 'cerebro_leitor_select';
  perform set_config('navesa.m059_cerebro_pol', v_cer::text, true);

  -- fotos para as travas do fim: ACL de veiculos_atual (o cérebro e o app dependem dele) e
  -- quantos grants o anon tem em public fora de convite_* (0 com a 063 no ar)
  perform set_config('navesa.m059_va_acl',
    (select coalesce(c.relacl::text, '') from pg_class c where c.oid = 'public.veiculos_atual'::regclass), true);
  perform set_config('navesa.m059_anon',
    ((select count(*)
        from pg_class c
        join pg_namespace ns on ns.oid = c.relnamespace
        cross join lateral aclexplode(c.relacl) a
       where ns.nspname = 'public' and c.relname not like 'convite\_%' and a.grantee = 'anon'::regrole)
     + (select count(*)
          from pg_proc p
          cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
         where p.pronamespace = 'public'::regnamespace and p.proname not like 'convite\_%'
           and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                            and d.objid = p.oid and d.deptype = 'e')
           and a.grantee in (0, 'anon'::regrole)))::text, true);
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 0b. HELPER NOVO: chaves (placa|dia) dos custos visíveis ao vendedor
-- ═════════════════════════════════════════════════════════════════════════════
-- custos_detalhados não tem chassi nem vendedor: liga-se à venda por placa + data_venda (dia
-- em America/Sao_Paulo; 4292 de 4296 linhas casam assim em 18/12/2026, as 4 que não casam são
-- de uma venda ANTERIOR da mesma placa — exatamente o que o vendedor não pode ver).
-- auth_placas_visiveis() (058) continua existindo, mas nenhuma policy usa mais.
-- Mesmas regras dos helpers da 058: DEFINER, search_path '', falha fechada, admin → '{}'.
-- Placa vazia ('' depois de normalizar) nunca entra.

create or replace function public.auth_custos_visiveis()
returns text[]
language sql stable security definer
set search_path = ''
as $$
  select case
    when (select public.auth_is_admin()) then '{}'::text[]
    else coalesce((
      select array_agg(distinct regexp_replace(upper(vd.placa), '[^A-Z0-9]', '', 'g')
                                || '|' || to_char(vd.data_venda at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'))
        from public.vendas vd
       where vd.vendedor_codigo = (select public.auth_vendedor_codigo())
         and vd.placa is not null
         and vd.data_venda is not null
         and regexp_replace(upper(vd.placa), '[^A-Z0-9]', '', 'g') <> ''
    ), '{}'::text[])
  end
$$;

revoke all on function public.auth_custos_visiveis() from public, anon;
grant execute on function public.auth_custos_visiveis() to authenticated, service_role;


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. POLICIES POR TABELA (doc §4.1)
-- ═════════════════════════════════════════════════════════════════════════════
-- Colunas: tabela · policy antiga · escrita admin? (s/n) · escopo do vendedor (SQL; '' = só admin)
-- Escopos (sempre `(select fn())` → InitPlan, avaliado 1x por consulta; risco R3).
-- O CAST é obrigatório: `x = any ((select fn()))` sem cast vira ANY(subquery) e dá
-- 42883 "integer = integer[]". Com `(select fn())::tipo[]` vira ANY(array) sobre InitPlan.
--   E-loja   cod_empresa = any ((select public.auth_lojas())::integer[])
--   E-chassi chassi = any ((select public.auth_chassis_visiveis())::text[])
--   E-vend   vendedor_codigo = (select public.auth_vendedor_codigo())
--   L        (select public.auth_papel()) is not null      -- qualquer perfil ATIVO

do $$
declare
  cfg constant text[][] := array[
    -- estoque / loja
    ['veiculos',                      'authenticated_all_access',               's', 'cod_empresa = any ((select public.auth_lojas())::integer[])'],
    ['custos_estoque_detalhado',      'authenticated_all_access',               's', 'cod_empresa = any ((select public.auth_lojas())::integer[])'],
    -- por chassi (estoque atual da loja ∪ vendas dele). veiculos_origem_cache NÃO usa
    -- cod_empresa: é a loja de ORIGEM (carro transferido sumiria para a loja atual)
    ['veiculos_origem_cache',         'authenticated_select',                   'n', 'chassi = any ((select public.auth_chassis_visiveis())::text[])'],
    ['cautelar',                      'authenticated_all_access',               's', 'chassi = any ((select public.auth_chassis_visiveis())::text[])'],
    ['fipe_batch',                    'authenticated_all_access',               's', 'chassi = any ((select public.auth_chassis_visiveis())::text[])'],
    ['preco_alvo',                    'authenticated_all_access',               's', 'chassi = any ((select public.auth_chassis_visiveis())::text[])'],
    ['reprecificacao_sugerida',       'authenticated_all_access',               's', 'chassi = any ((select public.auth_chassis_visiveis())::text[])'],
    ['veiculos_flags',                'authenticated_all_access',               's', 'chassi = any ((select public.auth_chassis_visiveis())::text[])'],
    -- vendas (D2: sem loja; D3: só vendedor_codigo)
    ['vendas',                        'authenticated_all_access',               's', 'vendedor_codigo = (select public.auth_vendedor_codigo())'],
    -- placa + DIA da venda (custos_detalhados tem UNIQUE(placa): numa revenda a linha passa a ser
    -- a da venda nova, de outro vendedor; só placa vazaria o custo/margem do colega)
    ['custos_detalhados',             'authenticated_all_access',               's', '(regexp_replace(upper(placa), ''[^A-Z0-9]'', '''', ''g'') || ''|'' || to_char(data_venda at time zone ''America/Sao_Paulo'', ''YYYY-MM-DD'')) = any ((select public.auth_custos_visiveis())::text[])'],
    ['vendedores',                    'authenticated_all_access',               's', 'codigo = (select public.auth_vendedor_codigo())'],
    -- livres para qualquer perfil ativo (metadados / referência)
    ['estoque_snapshots',             'authenticated_all_access',               's', '(select public.auth_papel()) is not null'],
    ['fipe_cache',                    'authenticated_all_access',               's', '(select public.auth_papel()) is not null'],
    ['lojas',                         'authenticated_all_access',               's', '(select public.auth_papel()) is not null'],
    ['sync_log',                      'authenticated_read_sync_log',            'n', '(select public.auth_papel()) is not null'],
    -- só admin
    ['kpi_snapshots',                 'authenticated_all_access',               's', ''],
    ['chat_messages',                 'authenticated_all_access',               's', ''],
    ['markup_piloto_debug',           'authenticated_read_markup_piloto_debug', 'n', ''],
    ['repasses',                      'authenticated_all_access',               's', ''],
    ['repasse_documentos',            'authenticated_all_access',               's', ''],
    ['repasse_fotos',                 'authenticated_all_access',               's', ''],
    ['repasse_gastos',                'authenticated_all_access',               's', ''],
    ['repasse_interessados',          'authenticated_all_access',               's', ''],
    ['repasse_precificacao_sugerida', 'authenticated_all_access',               's', ''],
    ['leads',                         'authenticated_all_access',               's', ''],
    ['lead_interesses',               'authenticated_all_access',               's', ''],
    ['mesa_rodada',                   'authenticated_all_access',               's', ''],
    ['mesa_rodada_item',              'authenticated_all_access',               's', ''],
    ['mesa_upload',                   'authenticated_all_access',               's', ''],
    ['mesa_decisao',                  'authenticated_all_access',               's', ''],
    ['mesa_conferencia',              'authenticated_all_access',               's', ''],
    ['mesa_conferencia_item',         'authenticated_all_access',               's', ''],
    -- relatórios salvos / estoque_estado / AA (060). Se a 060 vier DEPOIS da 059, ela mesma
    -- já cria estas policies (detecta auth_is_admin + perfil_select) — mesmo resultado.
    -- A privacidade entre admins é RESTRICTIVE (relatorio_privado) e esta seção não toca nela.
    ['relatorio_salvo',               'authenticated_all_access',               's', ''],
    ['relatorio_carro',               'authenticated_all_access',               's', ''],
    ['relatorio_valor',               'authenticated_all_access',               's', ''],
    ['relatorio_visita',              'authenticated_all_access',               's', ''],
    ['aa_avaliacao',                  'authenticated_all_access',               's', ''],
    ['aa_avaliacao_import',           'authenticated_all_access',               's', ''],
    ['relatorio_salvo_evento',        'authenticated_select',                   'n', ''],
    ['relatorio_carro_evento',        'authenticated_select',                   'n', ''],
    ['relatorio_valor_evento',        'authenticated_select',                   'n', ''],
    ['estoque_estado',                'authenticated_select',                   'n', ''],
    ['estoque_evento',                'authenticated_select',                   'n', ''],
    ['estoque_diff_execucao',         'authenticated_select',                   'n', ''],
    -- 066 (RENAVAM, só admin): a 066 já cria perfil_select admin-only e nenhuma escrita para
    -- authenticated. Se a 066 vier antes, isto recria a mesma policy; se depois, a tabela não
    -- existe aqui e é ignorada. O rollback da 059 NÃO mexe nela.
    ['veiculo_renavam',               'perfil_select',                          'n', ''],
    -- legado da 001 (não existe no remoto; só num replay limpo)
    ['sugestoes_preco',               'authenticated_all_access',               's', '']
  ];
  i        int;
  t        text;
  v_using  text;
  v_admin  constant text := '(select public.auth_is_admin())';
begin
  for i in 1 .. array_length(cfg, 1) loop
    t := cfg[i][1];

    if to_regclass(format('public.%I', t)) is null then
      raise notice '059: tabela % não existe — ignorada', t;
      continue;
    end if;

    execute format('alter table public.%I enable row level security', t);

    -- sai a policy antiga (e reexecução: sai a nova também)
    execute format('drop policy if exists %I on public.%I', cfg[i][2], t);
    execute format('drop policy if exists perfil_select on public.%I', t);
    execute format('drop policy if exists perfil_admin_insert on public.%I', t);
    execute format('drop policy if exists perfil_admin_update on public.%I', t);
    execute format('drop policy if exists perfil_admin_delete on public.%I', t);

    v_using := case when cfg[i][4] = '' then v_admin
                    else format('%s or (%s)', v_admin, cfg[i][4]) end;

    execute format('create policy perfil_select on public.%I for select to authenticated using (%s)',
                   t, v_using);

    if cfg[i][3] = 's' then
      execute format('create policy perfil_admin_insert on public.%I for insert to authenticated with check (%s)',
                     t, v_admin);
      execute format('create policy perfil_admin_update on public.%I for update to authenticated using (%s) with check (%s)',
                     t, v_admin, v_admin);
      execute format('create policy perfil_admin_delete on public.%I for delete to authenticated using (%s)',
                     t, v_admin);
    end if;
  end loop;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. VIEW veiculos_atual: snapshot atual sem depender do RLS (risco R2)
-- ═════════════════════════════════════════════════════════════════════════════
-- Mesmas colunas e ordem da 065 (040/052 + `consignado` no fim; create or replace exige isso:
-- sem a coluna o PG recusa com "cannot drop columns from view"). PRÉ-REQUISITO: 065 aplicada. Antes:
--   where snapshot_id = (select s.id from estoque_snapshots s
--                         where exists (select 1 from veiculos x where x.snapshot_id = s.id)
--                         order by s.id desc limit 1)
-- Esse subselect rodava COM o RLS de quem consulta. Agora o id vem de uma função DEFINER;
-- o RLS de `veiculos` continua recortando as LINHAS (security_invoker).

create or replace view public.veiculos_atual
with (security_invoker = true)
as
select v.id,
       v.snapshot_id,
       v.cod_empresa,
       v.chassi,
       v.placa,
       v.marca,
       v.modelo,
       v.ano_fabricacao,
       v.ano_modelo,
       v.cor_externa,
       v.combustivel,
       v.km,
       v.patio,
       v.descricao_situacao,
       v.preco_venda,
       v.valor_aquisicao,
       v.custo_total,
       v.dias_patio,
       v.data_entrada,
       v.vendedor_recebeu,
       v.cod_proposta,
       v.valoriza,
       v.custo_revisoes,
       v.custo_forplan,
       v.custo_holdback,
       v.custo_acessorios,
       v.custo_adm,
       v.custo_impostos,
       v.custo_comissoes,
       v.custo_despesas_gerais,
       v.consignado
  from public.veiculos v
 where v.snapshot_id = (select public.estoque_snapshot_atual_id());

alter view public.veiculos_atual set (security_invoker = true);


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. FUNÇÕES SECURITY DEFINER QUE VAZAVAM (doc §4.3): guarda de admin
-- ═════════════════════════════════════════════════════════════════════════════
-- Corpo IDÊNTICO ao remoto em 10/12/2026 (pg_get_functiondef), só com a guarda na frente
-- e search_path com pg_temp explícito por último (higiene de SECURITY DEFINER: sem isso o
-- pg_temp entra implicitamente ANTES de public). O rollback restaura o original exato.
-- create or replace preserva o ACL (authenticated + service_role; anon já não tinha).

-- 3.1 fila_disparo_whatsapp: lia leads/telefones ignorando RLS.
-- Função SQL de 2 comandos: o 1º (guarda) roda e é descartado; o 2º é o retorno.
CREATE OR REPLACE FUNCTION public.fila_disparo_whatsapp(p_limite integer DEFAULT 30)
 RETURNS TABLE(lead_id bigint, nome text, telefone_whatsapp text, tipo text, repasse_id bigint, modelo_carro text, qtd_views_carro integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- 059: só admin (antes qualquer authenticated lia todos os leads por aqui).
  SELECT public.auth_exigir_admin();

  WITH elegiveis AS (
    -- Leads contatáveis: têm whatsapp, não estão em tratativa, e não foram
    -- contatados nos últimos 7 dias (em nenhum interesse).
    SELECT l.id, l.nome, l.telefone_whatsapp
    FROM leads l
    WHERE l.telefone_whatsapp IS NOT NULL
      AND l.status_relacionamento NOT IN ('respondeu','negociando','fechou','perdido')
      AND NOT EXISTS (
        SELECT 1 FROM lead_interesses li
        WHERE li.lead_id = l.id
          AND li.data_contato IS NOT NULL
          -- hoje_brasilia() e não current_date: data_contato é gravada no calendário
          -- de Brasília (migration 028 §1). As duas pontas da comparação precisam
          -- estar na mesma régua, senão a janela encolhe pra 6 dias à noite.
          AND li.data_contato >= public.hoje_brasilia() - 7
      )
  ),
  views_por_repasse AS (
    -- "Hype" de cada carro = soma das visualizações de TODOS os leads naquele repasse.
    SELECT li.repasse_id,
           SUM(li.qtd_visualizacoes)::INTEGER AS total_views
    FROM lead_interesses li
    WHERE li.origem = 'visualizou'
      AND li.repasse_id IS NOT NULL
    GROUP BY li.repasse_id
  ),
  nunca_contatado AS (
    -- Leads SEM nenhum data_contato (pré-condição da Fila A: lead "virgem").
    SELECT e.id
    FROM elegiveis e
    WHERE NOT EXISTS (
      SELECT 1 FROM lead_interesses li
      WHERE li.lead_id = e.id
        AND li.data_contato IS NOT NULL
    )
  ),
  fila_a AS (
    -- 'carro_visto': para cada lead nunca-contatado, o repasse de MAIOR total_views
    -- que ele viu, desde que esse total seja >= 5. DISTINCT ON garante 1 carro por lead.
    SELECT DISTINCT ON (e.id)
      e.id                                   AS lead_id,
      e.nome,
      e.telefone_whatsapp,
      'carro_visto'::TEXT                    AS tipo,
      li.repasse_id,
      COALESCE(r.modelo, li.modelo_snapshot) AS modelo_carro,
      vpr.total_views                        AS qtd_views_carro
    FROM elegiveis e
    JOIN nunca_contatado nc    ON nc.id = e.id
    JOIN lead_interesses li    ON li.lead_id = e.id
                              AND li.origem = 'visualizou'
                              AND li.repasse_id IS NOT NULL
    JOIN views_por_repasse vpr ON vpr.repasse_id = li.repasse_id
                              AND vpr.total_views >= 5
    LEFT JOIN repasses r       ON r.id = li.repasse_id
    ORDER BY e.id, vpr.total_views DESC, li.repasse_id  -- repasse_id desempata determinístico
  ),
  recorrencia_lead AS (
    -- Recorrência total do lead (soma de TODAS as visualizações dele, qualquer carro).
    SELECT e.id,
           COALESCE(SUM(li.qtd_visualizacoes), 0)::INTEGER AS total_views_lead
    FROM elegiveis e
    LEFT JOIN lead_interesses li ON li.lead_id = e.id
    GROUP BY e.id
  ),
  fila_b AS (
    -- 'sondagem': lead recorrente (>= 2 no total) que NÃO entrou na Fila A. Sem carro.
    SELECT
      e.id              AS lead_id,
      e.nome,
      e.telefone_whatsapp,
      'sondagem'::TEXT  AS tipo,
      NULL::BIGINT      AS repasse_id,
      NULL::TEXT        AS modelo_carro,
      0::INTEGER        AS qtd_views_carro
    FROM elegiveis e
    JOIN recorrencia_lead rl ON rl.id = e.id AND rl.total_views_lead >= 2
    WHERE e.id NOT IN (SELECT lead_id FROM fila_a)
  )
  SELECT
    f.lead_id,
    f.nome,
    f.telefone_whatsapp,
    f.tipo,
    f.repasse_id,
    f.modelo_carro,
    f.qtd_views_carro
  FROM (
    SELECT * FROM fila_a
    UNION ALL
    SELECT * FROM fila_b
  ) f
  ORDER BY
    CASE f.tipo WHEN 'carro_visto' THEN 0 ELSE 1 END,  -- carro_visto primeiro
    f.qtd_views_carro DESC,
    f.lead_id                                            -- desempate determinístico
  LIMIT GREATEST(p_limite, 0)
$function$;

-- 3.2 marcar_lead_contatado: escrevia em leads/lead_interesses ignorando RLS.
CREATE OR REPLACE FUNCTION public.marcar_lead_contatado(p_lead_id bigint, p_tipo text, p_repasse_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_interesses_marcados INTEGER := 0;
  v_status_rows         INTEGER := 0;
  v_hoje                DATE    := public.hoje_brasilia();
BEGIN
  -- 059: só admin (antes qualquer authenticated escrevia em leads por aqui).
  PERFORM public.auth_exigir_admin();

  IF p_lead_id IS NULL THEN
    RAISE EXCEPTION 'p_lead_id e obrigatorio';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('carro_visto','sondagem') THEN
    RAISE EXCEPTION 'p_tipo invalido (%): use ''carro_visto'' ou ''sondagem''', p_tipo;
  END IF;

  PERFORM 1 FROM leads WHERE id = p_lead_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lead % nao existe', p_lead_id;
  END IF;

  IF p_tipo = 'carro_visto' AND p_repasse_id IS NOT NULL THEN
    UPDATE lead_interesses
       SET data_contato    = v_hoje,
           status_followup = CASE WHEN status_followup = 'novo'
                                  THEN 'contatado' ELSE status_followup END
     WHERE lead_id = p_lead_id
       AND repasse_id = p_repasse_id;
    GET DIAGNOSTICS v_interesses_marcados = ROW_COUNT;

    IF v_interesses_marcados = 0 THEN
      UPDATE lead_interesses
         SET data_contato    = v_hoje,
             status_followup = CASE WHEN status_followup = 'novo'
                                    THEN 'contatado' ELSE status_followup END
       WHERE lead_id = p_lead_id
         AND data_contato IS NULL
         AND tipo_carro = 'repasse'
         AND repasse_id IS NULL;
      GET DIAGNOSTICS v_interesses_marcados = ROW_COUNT;
    END IF;
  ELSE
    UPDATE lead_interesses
       SET data_contato    = v_hoje,
           status_followup = CASE WHEN status_followup = 'novo'
                                  THEN 'contatado' ELSE status_followup END
     WHERE lead_id = p_lead_id
       AND data_contato IS NULL;
    GET DIAGNOSTICS v_interesses_marcados = ROW_COUNT;
  END IF;

  UPDATE leads
     SET status_relacionamento = 'contatado'
   WHERE id = p_lead_id
     AND status_relacionamento = 'novo';
  GET DIAGNOSTICS v_status_rows = ROW_COUNT;

  RETURN jsonb_build_object(
    'lead_id',             p_lead_id,
    'tipo',                p_tipo,
    'repasse_id',          p_repasse_id,
    'interesses_marcados', v_interesses_marcados,
    'status_promovido',    (v_status_rows > 0),
    'data_contato',        v_hoje
  );
END;
$function$;


-- 3.3 admin_salvar_perfil: vendedor_codigo normalizado em MAIÚSCULAS (vendas.vendedor_codigo é
-- todo maiúsculo no NBS; 'mateus.ribeiro' e 'MATEUS.RIBEIRO' viravam perfis diferentes e o
-- minúsculo não via venda nenhuma). Mesma assinatura e corpo da 058, só a linha do v_codigo.
-- create or replace preserva o ACL (authenticated + service_role).
create or replace function public.admin_salvar_perfil(
  p_email            text,
  p_papel            text,
  p_nome             text,
  p_vendedor_codigo  text      default null,
  p_cod_empresas     integer[] default '{}'
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user_id     uuid;
  v_codigo      text := nullif(upper(btrim(coalesce(p_vendedor_codigo, ''))), '');  -- 059: NBS é maiúsculo
  v_lojas       integer[] := coalesce(p_cod_empresas, '{}'::integer[]);
  v_atual       public.perfis%rowtype;
  v_vendas      integer := 0;
  v_outros_adm  integer;
  v_linha       public.perfis%rowtype;
begin
  perform public.auth_exigir_admin();

  if p_email is null or btrim(p_email) = '' then
    raise exception 'e-mail é obrigatório';
  end if;
  if p_papel is null or p_papel not in ('admin', 'vendedor') then
    raise exception 'papel inválido (%): use ''admin'' ou ''vendedor''', p_papel;
  end if;
  if p_nome is null or btrim(p_nome) = '' then
    raise exception 'nome é obrigatório';
  end if;

  select u.id into v_user_id
    from auth.users u
   where lower(u.email) = lower(btrim(p_email))
     and u.deleted_at is null;
  if v_user_id is null then
    raise exception 'nenhuma conta com esse e-mail em auth.users (crie no Dashboard: Authentication → Users)';
  end if;

  if p_papel = 'vendedor' then
    if v_codigo is null then
      raise exception 'vendedor precisa de vendedor_codigo (login do NBS, igual a vendas.vendedor_codigo)';
    end if;
    if cardinality(v_lojas) < 1 then
      raise exception 'vendedor precisa de pelo menos 1 loja em cod_empresas';
    end if;
    select count(*) into v_vendas from public.vendas where vendedor_codigo = v_codigo;
    if v_vendas = 0 then
      raise notice 'aviso: nenhuma venda com vendedor_codigo = % (confira a grafia; vendedor novo é ok)', v_codigo;
    end if;
  end if;

  -- Não rebaixar o último admin ativo (D11: dois admins; o último nunca sai).
  select * into v_atual from public.perfis where user_id = v_user_id;
  if found and v_atual.papel = 'admin' and v_atual.ativo and p_papel <> 'admin' then
    select count(*) into v_outros_adm
      from public.perfis where papel = 'admin' and ativo and user_id <> v_user_id;
    if v_outros_adm = 0 then
      raise exception 'não é possível rebaixar o último admin ativo';
    end if;
  end if;

  insert into public.perfis as p
         (user_id, papel, nome, vendedor_codigo, cod_empresas, ativo, criado_por, atualizado_por)
  values (v_user_id, p_papel, btrim(p_nome), v_codigo, v_lojas, true, auth.uid(), auth.uid())
  on conflict (user_id) do update
     set papel           = excluded.papel,
         nome            = excluded.nome,
         vendedor_codigo = excluded.vendedor_codigo,
         cod_empresas    = excluded.cod_empresas,
         atualizado_por  = auth.uid()
         -- `ativo` NÃO muda aqui: reativar é admin_definir_ativo (explícito)
  returning * into v_linha;

  return jsonb_build_object(
    'user_id',          v_linha.user_id,
    'papel',            v_linha.papel,
    'nome',             v_linha.nome,
    'vendedor_codigo',  v_linha.vendedor_codigo,
    'cod_empresas',     v_linha.cod_empresas,
    'ativo',            v_linha.ativo,
    'vendas_do_codigo', v_vendas
  );
end;
$$;

-- perfis já gravados com código fora do padrão (hoje: nenhum vendedor cadastrado)
update public.perfis
   set vendedor_codigo = upper(btrim(vendedor_codigo))
 where vendedor_codigo is not null
   and vendedor_codigo is distinct from upper(btrim(vendedor_codigo));


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. IMPORTADORES expostos a anon (ficaram de fora da 026)
-- ═════════════════════════════════════════════════════════════════════════════
-- O EXECUTE vinha de PUBLIC (`=X/postgres`) além de anon=X: revogar dos dois.
-- São INVOKER: para não-admin o RLS (só admin) já barra as escritas.

revoke execute on function public.importar_interessados_repasse(bigint, jsonb) from public, anon;
revoke execute on function public.importar_interesses_repasse(bigint, jsonb)   from public, anon;
revoke execute on function public.importar_repasse_auto_avaliar(jsonb)         from public, anon;
grant execute on function public.importar_interessados_repasse(bigint, jsonb) to authenticated, service_role;
grant execute on function public.importar_interesses_repasse(bigint, jsonb)   to authenticated, service_role;
grant execute on function public.importar_repasse_auto_avaliar(jsonb)         to authenticated, service_role;


-- ═════════════════════════════════════════════════════════════════════════════
-- 4b. TRUNCATE fora de authenticated (TRUNCATE ignora RLS)
-- ═════════════════════════════════════════════════════════════════════════════
-- Só tabelas (r/p) de public, menos convite_* e objetos de extensão. Views não têm TRUNCATE
-- efetivo e o ACL de veiculos_atual fica intocado. service_role e postgres mantêm.

do $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select c.relname
      from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public'
       and c.relkind in ('r', 'p')
       and c.relname not like 'convite\_%'
       and not exists (select 1 from pg_depend d
                        where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
       and exists (select 1 from aclexplode(c.relacl) a
                    where a.grantee = 'authenticated'::regrole and a.privilege_type = 'TRUNCATE')
     order by c.relname
  loop
    execute format('revoke truncate on table public.%I from authenticated', r.relname);
    n := n + 1;
  end loop;
  raise notice '059: TRUNCATE removido de authenticated em % tabela(s)', n;
end
$$;

-- tabelas FUTURAS criadas pelo postgres em public também nascem sem TRUNCATE para authenticated
alter default privileges for role postgres in schema public revoke truncate on tables from authenticated;


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. VERIFICAÇÃO FINAL (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_sobra      text;
  v_cer_antes  integer := nullif(current_setting('navesa.m059_cerebro_pol', true), '')::integer;
  v_cer_depois integer;
  v_admin_id   uuid;
  v_pg_va      bigint;
  v_pg_vd      bigint;
  v_pg_ld      bigint;
  v_ad_va      bigint;
  v_ad_vd      bigint;
  v_ad_ld      bigint;
begin
  if v_cer_antes is null then
    raise exception '059: contagem inicial de cerebro_leitor_select não encontrada (seção 0 não rodou nesta transação)';
  end if;

  -- 5.1 nenhuma policy "qualquer logado" sobrando em public (fora o convite, que é à parte)
  select string_agg(tablename || '.' || policyname, ', ') into v_sobra
    from pg_policies
   where schemaname = 'public'
     and tablename <> 'convite_confirmacoes'
     and policyname <> 'cerebro_leitor_select'
     and (policyname in ('authenticated_all_access', 'authenticated_read_sync_log',
                         'authenticated_read_markup_piloto_debug', 'authenticated_select')
          or qual       = '(( SELECT auth.uid() AS uid) IS NOT NULL)'
          or with_check = '(( SELECT auth.uid() AS uid) IS NOT NULL)'
          or 'public' = any (roles));
  if v_sobra is not null then
    raise exception '059: sobrou policy antiga/aberta: %', v_sobra;
  end if;

  -- 5.2 cérebro intocado
  select count(*) into v_cer_depois from pg_policies where policyname = 'cerebro_leitor_select';
  if v_cer_depois <> v_cer_antes then
    raise exception '059: cerebro_leitor_select mudou (% → %)', v_cer_antes, v_cer_depois;
  end if;

  -- 5.3 o admin (impersonado como authenticated) enxerga o mesmo que o postgres
  select count(*) into v_pg_va from public.veiculos_atual;
  select count(*) into v_pg_vd from public.vendas;
  select count(*) into v_pg_ld from public.leads;

  select user_id into v_admin_id from public.perfis where papel = 'admin' and ativo limit 1;
  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into v_ad_va from public.veiculos_atual;
  select count(*) into v_ad_vd from public.vendas;
  select count(*) into v_ad_ld from public.leads;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  if (v_ad_va, v_ad_vd, v_ad_ld) is distinct from (v_pg_va, v_pg_vd, v_pg_ld) then
    raise exception '059: admin não enxerga tudo (veiculos_atual %/%, vendas %/%, leads %/%)',
      v_ad_va, v_pg_va, v_ad_vd, v_pg_vd, v_ad_ld, v_pg_ld;
  end if;

  -- 5.4 ACL de veiculos_atual igual ao de antes (app, service_role e cerebro_leitor)
  if (select coalesce(c.relacl::text, '') from pg_class c where c.oid = 'public.veiculos_atual'::regclass)
     is distinct from current_setting('navesa.m059_va_acl', true) then
    raise exception '059: ACL de veiculos_atual mudou (antes %)', current_setting('navesa.m059_va_acl', true);
  end if;
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor')
     and not (has_table_privilege('cerebro_leitor', 'public.veiculos_atual', 'SELECT')
              and has_function_privilege('cerebro_leitor', 'public.estoque_snapshot_atual_id()', 'EXECUTE')) then
    raise exception '059: cerebro_leitor perdeu leitura de veiculos_atual ou EXECUTE em estoque_snapshot_atual_id()';
  end if;

  -- 5.5 anon não ganhou nada (063): grants de anon/PUBLIC em public fora de convite_* não sobem
  if ((select count(*)
         from pg_class c
         join pg_namespace ns on ns.oid = c.relnamespace
         cross join lateral aclexplode(c.relacl) a
        where ns.nspname = 'public' and c.relname not like 'convite\_%' and a.grantee = 'anon'::regrole)
      + (select count(*)
           from pg_proc p
           cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where p.pronamespace = 'public'::regnamespace and p.proname not like 'convite\_%'
            and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                             and d.objid = p.oid and d.deptype = 'e')
            and a.grantee in (0, 'anon'::regrole)))
     > coalesce(nullif(current_setting('navesa.m059_anon', true), '')::bigint, 0) then
    raise exception '059: anon/PUBLIC ganhou grant em public (antes %)', current_setting('navesa.m059_anon', true);
  end if;

  -- 5.6 nenhum TRUNCATE para authenticated em tabela de public (fora convite_*)
  select string_agg(c.relname, ', ') into v_sobra
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind in ('r', 'p') and c.relname not like 'convite\_%'
     and has_table_privilege('authenticated', c.oid, 'TRUNCATE');
  if v_sobra is not null then
    raise exception '059: authenticated ainda tem TRUNCATE em: %', v_sobra;
  end if;

  raise notice '059 OK: policies por perfil ativas; cérebro intacto (% policies); admin vê veiculos_atual=% vendas=% leads=%',
    v_cer_depois, v_ad_va, v_ad_vd, v_ad_ld;
end
$$;

-- Auditoria (rodar depois, opcional):
--   select tablename, policyname, cmd, roles, qual from pg_policies
--    where schemaname = 'public' order by 1, 2;
