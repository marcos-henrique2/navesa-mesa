-- Navesa Mesa — ENSAIO da 059 (acesso por perfil, fase 2 do doc §7)
--
-- O QUE FAZ: aplica a 059 DENTRO de uma transação, impersona o admin (Marcos) e um
-- vendedor de teste da loja 71, roda a bateria T1–T13 do doc (§8.3) e DESFAZ TUDO.
-- Nada fica gravado: nem a 059, nem o usuário de teste, nem as tabelas do ensaio.
--
-- COMO RODAR
--   1. Pré-requisito: 058 aplicada (perfis + helpers + Marcos admin).
--   2. SQL Editor → New query → cole ESTE ARQUIVO INTEIRO → Run (sem selecionar trecho).
--      O editor manda o script como UMA consulta = UMA transação.
--   3. O resultado aparece como ERRO, de propósito: a última instrução levanta uma exceção
--      com o relatório ("ENSAIO 059 — RESULTADO ..."). A exceção é o que garante o
--      rollback de tudo. Procure as linhas FALHOU. ATENÇÃO = conferir; MANUAL = navegador.
--   4. Se aparecer outro erro antes do relatório, nada foi gravado também (a transação
--      inteira cai). Mande o erro para a Dara.
--
-- POR QUE NÃO "BEGIN … ROLLBACK": o editor só mostra o resultado da última instrução; com
-- ROLLBACK no fim, o relatório se perderia junto. A exceção final faz o rollback E mostra o
-- relatório.
--
-- VENDEDOR DE TESTE: um usuário FICTÍCIO é criado em auth.users só dentro da transação
-- (e-mail ensaio-059-vendedor@exemplo.invalid), com perfil vendedor, loja 71 e o
-- vendedor_codigo com MAIS vendas na loja 71 (escolhido na hora, ver T0). Tudo desfeito.
--
-- SEQUÊNCIAS NÃO VOLTAM COM O ROLLBACK (comportamento normal do Postgres: nextval não é
-- transacional). Os INSERTs de teste (T5 "default values" nas 11 tabelas, o carro fictício
-- do T2c, o usuário de teste) consomem números das sequences; depois do ensaio, os próximos
-- ids de veiculos/vendas/preco_alvo/etc. podem pular alguns valores. Inofensivo: nenhum
-- código depende de id contíguo. Nenhuma LINHA fica gravada.
--
-- A seção "INÍCIO CÓPIA 059 … FIM CÓPIA 059" é cópia literal de
-- supabase/migrations/059_rls_por_perfil.sql. Se a 059 mudar, refazer a cópia.


-- ═════════════════════════════════════════════════════════════════════════════
-- A. PREPARAÇÃO (como postgres, ANTES da 059): contexto, fotos e vendedor de teste
-- ═════════════════════════════════════════════════════════════════════════════

-- Trava: o script TEM de rodar como uma transação única (senão o rollback final não
-- desfaria nada). A 1ª instrução guarda o id da transação em uma configuração LOCAL; a 2ª
-- confere. Se o editor rodasse instrução por instrução, a configuração já teria sumido e o
-- ensaio para aqui, antes de criar qualquer coisa.
select set_config('ensaio.txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('ensaio.txid', true), '') <> txid_current()::text then
    raise exception 'ENSAIO 059 ABORTADO: o editor não está rodando o script como uma transação única. Nada foi criado.';
  end if;
end
$$;

do $$
begin
  if to_regclass('public.perfis') is null or to_regprocedure('public.admin_salvar_perfil(text,text,text,text,integer[])') is null then
    raise exception 'ENSAIO 059: aplique a 058 antes (perfis/helpers não existem)';
  end if;
  if not exists (select 1 from public.perfis where papel = 'admin' and ativo) then
    raise exception 'ENSAIO 059: não há admin ativo em perfis (a 058 deveria ter cadastrado o Marcos)';
  end if;
end
$$;

drop schema if exists ensaio_059 cascade;
create schema ensaio_059;

create table ensaio_059.ctx (chave text primary key, valor text);
create table ensaio_059.base (tabela text primary key, n bigint);
create table ensaio_059.resultado (
  n       serial primary key,
  teste   text,
  status  text,       -- PASSOU | FALHOU | ATENÇÃO | MANUAL | INFO
  detalhe text
);

create function ensaio_059.v(p_chave text) returns text
language sql stable as $$ select valor from ensaio_059.ctx where chave = p_chave $$;

create function ensaio_059.b(p_tabela text) returns bigint
language sql stable as $$ select n from ensaio_059.base where tabela = p_tabela $$;

create function ensaio_059.ok(p_teste text, p_cond boolean, p_detalhe text) returns void
language sql as $$
  insert into ensaio_059.resultado (teste, status, detalhe)
  values (p_teste, case when p_cond then 'PASSOU' else 'FALHOU' end, p_detalhe)
$$;

create function ensaio_059.reg(p_teste text, p_status text, p_detalhe text) returns void
language sql as $$
  insert into ensaio_059.resultado (teste, status, detalhe) values (p_teste, p_status, p_detalhe)
$$;

grant usage on schema ensaio_059 to authenticated;
grant select, insert on all tables in schema ensaio_059 to authenticated;
grant usage on all sequences in schema ensaio_059 to authenticated;
grant execute on all functions in schema ensaio_059 to authenticated;

-- Contexto + fotos "antes" (postgres vê tudo: é a visão que o Marcos tem hoje)
do $$
declare
  v_cod    text;
  v_uid    uuid;
  v_admin  uuid;
  v_snap   bigint;
  t        text;
  v_n      bigint;
  v_perfil jsonb;
begin
  select user_id into v_admin from public.perfis where papel = 'admin' and ativo order by criado_em limit 1;

  select vendedor_codigo into v_cod
    from public.vendas where cod_empresa = 71 and vendedor_codigo is not null
   group by vendedor_codigo order by count(*) desc, vendedor_codigo limit 1;
  if v_cod is null then
    raise exception 'ENSAIO 059: nenhuma venda na loja 71 para escolher o vendedor de teste';
  end if;

  select public.estoque_snapshot_atual_id() into v_snap;

  insert into ensaio_059.ctx values
    ('admin_id', v_admin::text),
    ('vend_codigo', v_cod),
    ('loja', '71'),
    ('snap_atual', v_snap::text);

  -- T8: contagem de tudo que o admin enxerga hoje
  foreach t in array array[
    'veiculos', 'veiculos_atual', 'veiculos_origem', 'veiculos_origem_cache',
    'custos_estoque_detalhado', 'estoque_snapshots', 'vendas', 'custos_detalhados',
    'cautelar', 'fipe_batch', 'fipe_cache', 'preco_alvo', 'reprecificacao_sugerida',
    'veiculos_flags', 'kpi_snapshots', 'chat_messages', 'lojas', 'vendedores', 'sync_log',
    'markup_piloto_debug', 'repasses', 'repasse_documentos', 'repasse_fotos',
    'repasse_gastos', 'repasse_interessados', 'repasse_precificacao_sugerida',
    'leads', 'lead_interesses', 'mesa_rodada', 'mesa_rodada_item', 'mesa_upload',
    'mesa_decisao', 'mesa_conferencia', 'mesa_conferencia_item',
    'mesa_decisao_vigente', 'mesa_rodada_resumo',
    -- 060 (se já aplicada): só as que não têm o recorte RESTRICTIVE de relatório privado;
    -- relatorio_* ficam no T15 (o admin não vê o privado do outro admin, por desenho)
    'aa_avaliacao', 'aa_avaliacao_import', 'aa_avaliacao_vigente',
    'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'
  ] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('select count(*) from public.%I', t) into v_n;
      insert into ensaio_059.base values (t, v_n);
    end if;
  end loop;

  -- Esperados do vendedor (calculados pelo postgres, sem RLS)
  insert into ensaio_059.base values
    ('esp_va_71',        (select count(*) from public.veiculos_atual where cod_empresa = 71)),
    ('esp_vd',           (select count(*) from public.vendas where vendedor_codigo = v_cod)),
    ('esp_vd_outras',    (select count(*) from public.vendas where vendedor_codigo = v_cod and cod_empresa <> 71)),
    ('esp_vd_recebeu',   (select count(*) from public.vendas where vendedor_recebeu = v_cod and vendedor_codigo <> v_cod)),
    ('esp_cd',           (select count(*) from public.custos_detalhados c
                           where regexp_replace(upper(c.placa), '[^A-Z0-9]', '', 'g') in (
                             select regexp_replace(upper(vd.placa), '[^A-Z0-9]', '', 'g')
                               from public.vendas vd where vd.vendedor_codigo = v_cod and vd.placa is not null))),
    ('esp_ced_71',       (select count(*) from public.custos_estoque_detalhado where cod_empresa = 71)),
    ('esp_hist_snaps',   (select count(distinct snapshot_id) from public.veiculos where cod_empresa = 71)),
    ('esp_hist_linhas',  (select count(*) from public.veiculos where cod_empresa = 71)),
    ('esp_vendedores',   (select count(*) from public.vendedores where codigo = v_cod));

  -- chassis visíveis esperados = estoque atual da 71 ∪ vendas dele
  create temporary table ensaio_chassis on commit drop as
    select chassi from public.veiculos where snapshot_id = v_snap and cod_empresa = 71
    union
    select chassi from public.vendas where vendedor_codigo = v_cod;
  foreach t in array array['cautelar', 'fipe_batch', 'preco_alvo', 'reprecificacao_sugerida',
                           'veiculos_flags', 'veiculos_origem_cache'] loop
    execute format('select count(*) from public.%I x where x.chassi in (select chassi from ensaio_chassis)', t) into v_n;
    insert into ensaio_059.base values ('esp_chassi_' || t, v_n);
  end loop;

  -- Vendedor de teste FICTÍCIO (só existe nesta transação)
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, is_sso_user, is_anonymous)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ensaio-059-vendedor@exemplo.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
          now(), now(), false, false)
  returning id into v_uid;
  insert into ensaio_059.ctx values ('vend_id', v_uid::text);

  -- cadastra pelo caminho real (admin_salvar_perfil; SQL Editor sem JWT passa na guarda)
  v_perfil := public.admin_salvar_perfil('ensaio-059-vendedor@exemplo.invalid', 'vendedor',
                                         'Vendedor de teste (ensaio)', v_cod, array[71]);

  perform ensaio_059.reg('T0', 'INFO',
    format('vendedor de teste = %s (loja 71, %s vendas no total, %s fora da 71); snapshot atual = %s',
           v_cod, ensaio_059.b('esp_vd'), ensaio_059.b('esp_vd_outras'), v_snap));

  perform ensaio_059.ok('T0b admin_salvar_perfil + espelho app_metadata',
    (select raw_app_meta_data ->> 'papel' from auth.users where id = v_uid) = 'vendedor'
      and (v_perfil ->> 'papel') = 'vendedor',
    format('perfil=%s', v_perfil));
end
$$;


-- T7a: fotografa as cerebro_leitor_select ANTES (a 060, se aplicada, acrescenta as dela)
do $$
begin
  insert into ensaio_059.ctx values
    ('cer_total_antes', (select count(*) from pg_policies where policyname = 'cerebro_leitor_select')::text);
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- B. INÍCIO CÓPIA 059 (supabase/migrations/059_rls_por_perfil.sql)
-- ═════════════════════════════════════════════════════════════════════════════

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
-- NÃO MEXE: cerebro_leitor_select (17 policies, USING true, TO cerebro_leitor) · grants do
-- cerebro_leitor · convite_confirmacoes/convite_* · service_role (BYPASSRLS: sync NBS e
-- backup continuam iguais) · grants de tabela.
--
-- TRAVAS
--   • Topo: aborta se não houver admin ativo em perfis ou se faltar algum helper da 058.
--   • Fim: aborta se sobrar policy antiga, se o número de cerebro_leitor_select mudar, ou se
--     o admin (impersonado) não enxergar as mesmas contagens que o postgres.
--   Tudo numa transação (SQL Editor): qualquer trava desfaz a migration inteira.
--
-- IDEMPOTENTE: drop policy if exists + create; create or replace; revoke/grant repetíveis.
-- ROLLBACK: supabase/rollback/059_rollback.sql (restaura exatamente o estado de 10/12/2026).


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
end
$$;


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
    ['custos_detalhados',             'authenticated_all_access',               's', 'regexp_replace(upper(placa), ''[^A-Z0-9]'', '''', ''g'') = any ((select public.auth_placas_visiveis())::text[])'],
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
-- Mesmas colunas e ordem da 040/052 (create or replace exige isso). Antes:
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

  raise notice '059 OK: policies por perfil ativas; cérebro intacto (% policies); admin vê veiculos_atual=% vendas=% leads=%',
    v_cer_depois, v_ad_va, v_ad_vd, v_ad_ld;
end
$$;

-- Auditoria (rodar depois, opcional):
--   select tablename, policyname, cmd, roles, qual from pg_policies
--    where schemaname = 'public' order by 1, 2;


-- ═════════════════════════════════════════════════════════════════════════════
-- B. FIM CÓPIA 059
-- ═════════════════════════════════════════════════════════════════════════════


-- ═════════════════════════════════════════════════════════════════════════════
-- C. ESTRUTURAIS (como postgres): T6b, T7 (estrutura), T13 (estrutura)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_cer_total integer;
  v_cer_true  integer;
begin
  perform ensaio_059.ok('T6b anon sem EXECUTE nos 3 importadores',
    not has_function_privilege('anon', 'public.importar_interessados_repasse(bigint,jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.importar_interesses_repasse(bigint,jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.importar_repasse_auto_avaliar(jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.importar_repasse_auto_avaliar(jsonb)', 'execute'),
    'importar_interessados_repasse, importar_interesses_repasse, importar_repasse_auto_avaliar');

  select count(*), count(*) filter (where qual = 'true' and roles = '{cerebro_leitor}' and cmd = 'SELECT')
    into v_cer_total, v_cer_true
    from pg_policies where policyname = 'cerebro_leitor_select';
  perform ensaio_059.ok('T7a cerebro_leitor_select intactas',
    v_cer_total = ensaio_059.v('cer_total_antes')::integer and v_cer_true = v_cer_total,
    format('%s policies, %s com USING true TO cerebro_leitor (esperado %s/%s: 17 da base + as da 060, se aplicada)',
           v_cer_total, v_cer_true, ensaio_059.v('cer_total_antes'), ensaio_059.v('cer_total_antes')));

  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    perform ensaio_059.ok('T7b cerebro_leitor executa estoque_snapshot_atual_id()',
      has_function_privilege('cerebro_leitor', 'public.estoque_snapshot_atual_id()', 'execute'),
      'necessário para o cérebro ler veiculos_atual');
  else
    perform ensaio_059.reg('T7b', 'ATENÇÃO', 'role cerebro_leitor não existe neste banco');
  end if;

  perform ensaio_059.ok('T13a service_role continua com BYPASSRLS (sync NBS)',
    (select rolbypassrls from pg_roles where rolname = 'service_role'),
    'estrutural; rodar o sync depois da 059 e conferir sync_log (T13b MANUAL)');
end
$$;

-- T7c: cérebro de verdade, se o postgres conseguir assumir a role (senão fica só o estrutural)
do $$
declare
  v_va bigint;
  v_md bigint;
begin
  begin
    execute 'grant cerebro_leitor to postgres';
    execute 'set local role cerebro_leitor';
    select count(*) into v_va from public.veiculos_atual;
    select count(*) into v_md from public.mesa_decisao_vigente;
    execute 'reset role';
  exception when others then
    begin execute 'reset role'; exception when others then null; end;
    perform ensaio_059.reg('T7c cérebro lê veiculos_atual/mesa_decisao_vigente', 'ATENÇÃO',
      format('não deu para assumir cerebro_leitor no editor (%s) — vale o T7a/T7b; conferir o cérebro depois de aplicar', sqlerrm));
    return;
  end;
  perform ensaio_059.ok('T7c cérebro lê veiculos_atual/mesa_decisao_vigente',
    v_va = ensaio_059.b('veiculos_atual') and v_md = ensaio_059.b('mesa_decisao_vigente'),
    format('veiculos_atual %s/%s, mesa_decisao_vigente %s/%s',
           v_va, ensaio_059.b('veiculos_atual'), v_md, ensaio_059.b('mesa_decisao_vigente')));
end
$$;

-- T14: anon (sem login) não executa helpers/funções admin e não lê nada
do $$
declare
  f      text;
  v_ruim text := '';
  t      text;
  v_n    bigint;
  v_res  text := '';
  v_vaz  boolean := true;
begin
  foreach f in array array[
    'public.auth_papel()', 'public.auth_is_admin()', 'public.auth_lojas()',
    'public.auth_vendedor_codigo()', 'public.auth_chassis_visiveis()',
    'public.auth_placas_visiveis()', 'public.estoque_snapshot_atual_id()',
    'public.auth_exigir_admin()',
    'public.admin_salvar_perfil(text,text,text,text,integer[])',
    'public.admin_definir_ativo(text,boolean)'
  ] loop
    if has_function_privilege('anon', f, 'execute') then v_ruim := v_ruim || f || ' '; end if;
  end loop;
  perform ensaio_059.ok('T14a anon sem EXECUTE nos helpers e funções admin (10 funções)',
    v_ruim = '', case when v_ruim = '' then 'nenhuma executável por anon' else 'executáveis: ' || v_ruim end);

  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
  foreach t in array array['veiculos', 'vendas', 'perfis', 'leads', 'custos_estoque_detalhado', 'veiculos_atual'] loop
    begin
      execute format('select count(*) from public.%I', t) into v_n;
      v_res := v_res || format('%s=%s; ', t, v_n);
      if v_n <> 0 then v_vaz := false; end if;
    exception when insufficient_privilege then
      v_res := v_res || format('%s=negado; ', t);
    end;
  end loop;
  execute 'reset role';

  perform ensaio_059.ok('T14b anon lê 0 linhas (ou permissão negada)', v_vaz, v_res);
end
$$;

-- T10 (referência): plano/tempo como postgres
do $$
declare
  v_plan json;
begin
  execute 'explain (analyze, format json) select * from public.veiculos_atual' into v_plan;
  insert into ensaio_059.ctx values ('t10_ms_postgres', (v_plan -> 0 ->> 'Execution Time'));
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- D. COMO O ADMIN (Marcos): T8 e T10
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_059.v('admin_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  r       record;
  v_n     bigint;
  v_dif   text := '';
  v_plan  json;
  v_ms    numeric;
begin
  for r in select tabela, n from ensaio_059.base where tabela not like 'esp\_%' order by tabela loop
    execute format('select count(*) from public.%I', r.tabela) into v_n;
    if v_n <> r.n then
      v_dif := v_dif || format('%s %s≠%s; ', r.tabela, v_n, r.n);
    end if;
  end loop;
  perform ensaio_059.ok(format('T8 admin vê as mesmas contagens de antes (%s objetos)',
      (select count(*) from ensaio_059.base where tabela not like 'esp\_%')),
    v_dif = '', case when v_dif = '' then 'todas iguais' else v_dif end);

  perform ensaio_059.ok('T8b admin passa na guarda de fila_disparo_whatsapp',
    (select count(*) >= 0 from public.fila_disparo_whatsapp(1)), 'sem exceção');

  execute 'explain (analyze, format json) select * from public.veiculos_atual' into v_plan;
  v_ms := (v_plan -> 0 ->> 'Execution Time')::numeric;
  insert into ensaio_059.ctx values ('t10_ms_admin', v_ms::text);
  perform ensaio_059.reg('T10a explain veiculos_atual (admin)',
    case when v_plan::text like '%"Parent Relationship": "SubPlan"%' then 'FALHOU'
         when v_plan::text like '%InitPlan%' then 'PASSOU' else 'ATENÇÃO' end,
    format('%s ms (postgres sem RLS: %s ms); InitPlan=%s SubPlan por linha=%s',
           round(v_ms, 1), round(ensaio_059.v('t10_ms_postgres')::numeric, 1),
           v_plan::text like '%InitPlan%', v_plan::text like '%"Parent Relationship": "SubPlan"%'));
end
$$;

reset role;


-- ═════════════════════════════════════════════════════════════════════════════
-- E. COMO O VENDEDOR DE TESTE (loja 71): T1–T6, T10, D1–D7
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_059.v('vend_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

-- Leitura com escopo
do $$
declare
  v_cod    text := ensaio_059.v('vend_codigo');
  v_lojas  integer[];
  v_codes  text[];
  v_snaps  bigint[];
  v_n      bigint;
  v_n2     bigint;
  t        text;
  v_dif    text := '';
begin
  -- T1 (D1)
  select array_agg(distinct cod_empresa order by cod_empresa) into v_lojas from public.veiculos_atual;
  perform ensaio_059.ok('T1 estoque atual só da loja 71', v_lojas = array[71],
    format('lojas visíveis = %s', coalesce(v_lojas::text, '{}')));

  -- T2
  select count(*) into v_n from public.veiculos_atual;
  perform ensaio_059.ok('T2 qtd estoque atual = admin onde cod_empresa=71',
    v_n = ensaio_059.b('esp_va_71'), format('%s / esperado %s', v_n, ensaio_059.b('esp_va_71')));

  -- T2b (R2): snapshot "atual" do vendedor = o global
  select array_agg(distinct snapshot_id) into v_snaps from public.veiculos_atual;
  perform ensaio_059.ok('T2b veiculos_atual usa o snapshot global (R2)',
    v_snaps is null or v_snaps = array[ensaio_059.v('snap_atual')::bigint],
    format('snapshots na view = %s; atual = %s', coalesce(v_snaps::text, '{}'), ensaio_059.v('snap_atual')));

  -- T3 (D2)
  select array_agg(distinct vendedor_codigo), count(*) into v_codes, v_n from public.vendas;
  perform ensaio_059.ok('T3 vendas: só as dele',
    v_codes = array[v_cod] and v_n = ensaio_059.b('esp_vd'),
    format('códigos = %s; %s / esperado %s', coalesce(v_codes::text, '{}'), v_n, ensaio_059.b('esp_vd')));

  select count(*) into v_n from public.vendas where cod_empresa <> 71;
  perform ensaio_059.ok('T3b vendas dele em OUTRAS lojas aparecem (D2)',
    v_n = ensaio_059.b('esp_vd_outras'), format('%s / esperado %s', v_n, ensaio_059.b('esp_vd_outras')));

  select count(*) into v_n from public.vendas where vendedor_recebeu = v_cod and vendedor_codigo <> v_cod;
  perform ensaio_059.ok('T3c vendedor_recebeu NÃO dá visibilidade (D3)',
    v_n = 0, format('visíveis só por vendedor_recebeu = %s (existem %s no banco)', v_n, ensaio_059.b('esp_vd_recebeu')));

  select count(*) into v_n from public.custos_detalhados;
  perform ensaio_059.ok('T3d custos_detalhados = só das vendas dele',
    v_n = ensaio_059.b('esp_cd'), format('%s / esperado %s', v_n, ensaio_059.b('esp_cd')));

  -- T4 (D4): só admin → 0 linhas
  foreach t in array array['kpi_snapshots', 'leads', 'lead_interesses', 'repasses', 'repasse_documentos',
    'repasse_fotos', 'repasse_gastos', 'repasse_interessados', 'repasse_precificacao_sugerida',
    'mesa_rodada', 'mesa_rodada_item', 'mesa_upload', 'mesa_decisao', 'mesa_conferencia',
    'mesa_conferencia_item', 'mesa_decisao_vigente', 'mesa_rodada_resumo', 'chat_messages',
    'markup_piloto_debug'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> 0 then v_dif := v_dif || format('%s=%s; ', t, v_n); end if;
  end loop;
  perform ensaio_059.ok('T4 tabelas só-admin vazias para o vendedor (19 objetos)',
    v_dif = '', case when v_dif = '' then 'todas com 0 linhas' else v_dif end);

  -- T4b: livres (qualquer perfil ativo)
  v_dif := '';
  foreach t in array array['estoque_snapshots', 'lojas', 'sync_log', 'fipe_cache'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> ensaio_059.b(t) then v_dif := v_dif || format('%s %s≠%s; ', t, v_n, ensaio_059.b(t)); end if;
  end loop;
  perform ensaio_059.ok('T4b metadados livres (snapshots, lojas, sync_log, fipe_cache)',
    v_dif = '', case when v_dif = '' then 'iguais ao admin' else v_dif end);

  -- T4c: tabelas por chassi
  v_dif := '';
  foreach t in array array['cautelar', 'fipe_batch', 'preco_alvo', 'reprecificacao_sugerida',
                           'veiculos_flags', 'veiculos_origem_cache'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> ensaio_059.b('esp_chassi_' || t) then
      v_dif := v_dif || format('%s %s≠%s; ', t, v_n, ensaio_059.b('esp_chassi_' || t));
    end if;
  end loop;
  perform ensaio_059.ok('T4c por chassi (estoque 71 ∪ vendas dele)',
    v_dif = '', case when v_dif = '' then 'cautelar, fipe_batch, preco_alvo, reprecificacao, flags, origem: ok' else v_dif end);

  -- T4d: custos do estoque da loja (D10)
  select count(*) into v_n from public.custos_estoque_detalhado;
  perform ensaio_059.ok('T4d custos_estoque_detalhado só da 71 (D10)',
    v_n = ensaio_059.b('esp_ced_71'), format('%s / esperado %s', v_n, ensaio_059.b('esp_ced_71')));

  -- T4e: histórico de snapshots da loja (D7)
  select count(distinct snapshot_id), count(*) into v_n, v_n2 from public.veiculos;
  select array_agg(distinct cod_empresa) into v_lojas from public.veiculos;
  perform ensaio_059.ok('T4e histórico de snapshots só da loja 71 (D7)',
    v_n = ensaio_059.b('esp_hist_snaps') and v_n2 = ensaio_059.b('esp_hist_linhas') and v_lojas = array[71],
    format('%s snapshots, %s linhas (esperado %s / %s); lojas = %s',
           v_n, v_n2, ensaio_059.b('esp_hist_snaps'), ensaio_059.b('esp_hist_linhas'), coalesce(v_lojas::text, '{}')));

  -- T4f: perfis e vendedores
  select count(*) into v_n from public.perfis;
  perform ensaio_059.ok('T4f perfis: só a própria linha', v_n = 1, format('%s linha(s)', v_n));
  select count(*) into v_n from public.vendedores;
  perform ensaio_059.ok('T4g vendedores: só a própria linha',
    v_n = ensaio_059.b('esp_vendedores'), format('%s / esperado %s (tabela hoje vazia)', v_n, ensaio_059.b('esp_vendedores')));

  -- helpers
  perform ensaio_059.ok('T4h helpers do vendedor',
    public.auth_papel() = 'vendedor' and not public.auth_is_admin()
      and public.auth_lojas() = array[71] and public.auth_vendedor_codigo() = v_cod,
    format('papel=%s admin=%s lojas=%s codigo=%s', public.auth_papel(), public.auth_is_admin(),
           public.auth_lojas(), public.auth_vendedor_codigo()));
end
$$;

-- Trava extra antes dos testes de escrita: ainda na MESMA transação do início?
do $$
begin
  if coalesce(current_setting('ensaio.txid', true), '') <> txid_current()::text then
    raise exception 'ENSAIO 059 ABORTADO: o script não está rodando como uma transação única';
  end if;
end
$$;

-- T5 (D5/D6): nenhuma escrita passa
do $$
declare
  t      text;
  v_rows bigint;
  v_res  text := '';
  v_ruim boolean := false;
begin
  foreach t in array array['vendas', 'veiculos', 'veiculos_flags', 'preco_alvo', 'cautelar',
                           'fipe_batch', 'fipe_cache', 'kpi_snapshots', 'custos_estoque_detalhado',
                           'reprecificacao_sugerida', 'estoque_snapshots'] loop
    -- UPDATE (no-op) e DELETE: esperado 0 linhas afetadas
    begin
      execute format('with u as (update public.%I x set %I = x.%I returning 1) select count(*) from u',
                     t, (select a.attname from pg_attribute a
                          where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0
                            and not a.attisdropped and a.attidentity = '' and a.attgenerated = ''
                          order by a.attnum desc limit 1),
                        (select a.attname from pg_attribute a
                          where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0
                            and not a.attisdropped and a.attidentity = '' and a.attgenerated = ''
                          order by a.attnum desc limit 1))
        into v_rows;
      if v_rows <> 0 then v_ruim := true; v_res := v_res || format('%s UPDATE=%s; ', t, v_rows); end if;
    exception when others then
      if sqlstate <> '42501' then v_res := v_res || format('%s UPDATE erro %s; ', t, sqlstate); end if;
    end;
    begin
      execute format('with d as (delete from public.%I returning 1) select count(*) from d', t) into v_rows;
      if v_rows <> 0 then v_ruim := true; v_res := v_res || format('%s DELETE=%s; ', t, v_rows); end if;
    exception when others then
      if sqlstate <> '42501' then v_res := v_res || format('%s DELETE erro %s; ', t, sqlstate); end if;
    end;
    -- INSERT: esperado erro 42501 (row-level security)
    begin
      execute format('insert into public.%I default values', t);
      v_ruim := true; v_res := v_res || format('%s INSERT passou; ', t);
    exception when others then
      if sqlstate <> '42501' then v_res := v_res || format('%s INSERT %s; ', t, sqlstate); end if;
    end;
  end loop;
  perform ensaio_059.reg('T5 vendedor não escreve (11 tabelas: insert/update/delete)',
    case when v_ruim then 'FALHOU' when v_res = '' then 'PASSOU' else 'ATENÇÃO' end,
    case when v_res = '' then 'insert=42501, update/delete=0 linhas em todas' else v_res end);
end
$$;

-- T6: funções DEFINER e admin barradas para o vendedor
do $$
declare
  v_st  text;
begin
  begin
    perform count(*) from public.fila_disparo_whatsapp(10);
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6 fila_disparo_whatsapp(10) → sem permissão', v_st = '42501', 'sqlstate ' || v_st);

  begin
    perform public.marcar_lead_contatado(-1, 'sondagem', null);
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6c marcar_lead_contatado → sem permissão', v_st = '42501', 'sqlstate ' || v_st);

  begin
    perform public.admin_salvar_perfil('ensaio-059-vendedor@exemplo.invalid', 'admin', 'Golpe', null, '{}');
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6d vendedor não se promove (admin_salvar_perfil)', v_st = '42501', 'sqlstate ' || v_st);

  begin
    perform public.admin_definir_ativo('ensaio-059-vendedor@exemplo.invalid', true);
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6e vendedor não chama admin_definir_ativo', v_st = '42501', 'sqlstate ' || v_st);
end
$$;

-- T6f: vendedor tenta se promover direto na tabela perfis
do $$
declare
  v_rows bigint;
  v_st   text;
begin
  begin
    with u as (
      update public.perfis set papel = 'admin', cod_empresas = '{2,71}'
       where user_id = ensaio_059.v('vend_id')::uuid
      returning 1)
    select count(*) into v_rows from u;
    v_st := format('%s linha(s)', v_rows);
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6f update perfis (papel=admin, lojas {2,71}) bloqueado',
    v_st in ('42501', '0 linha(s)'), 'resultado: ' || v_st);

  begin
    insert into public.perfis (user_id, papel, nome) values (gen_random_uuid(), 'admin', 'Golpe');
    v_st := 'inseriu';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6g insert em perfis bloqueado', v_st = '42501', 'sqlstate ' || v_st);

  begin
    with d as (delete from public.perfis returning 1) select count(*) into v_rows from d;
    v_st := format('%s linha(s)', v_rows);
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6h delete em perfis bloqueado', v_st in ('42501', '0 linha(s)'), 'resultado: ' || v_st);

  perform ensaio_059.ok('T6i depois das tentativas, continua vendedor da 71',
    public.auth_papel() = 'vendedor' and public.auth_lojas() = array[71], format('papel=%s lojas=%s', public.auth_papel(), public.auth_lojas()));
end
$$;

-- T10: plano/tempo como vendedor
do $$
declare
  v_plan json;
  v_ms   numeric;
  v_ref  numeric := ensaio_059.v('t10_ms_postgres')::numeric;
begin
  execute 'explain (analyze, format json) select * from public.veiculos_atual' into v_plan;
  v_ms := (v_plan -> 0 ->> 'Execution Time')::numeric;
  perform ensaio_059.reg('T10b explain veiculos_atual (vendedor)',
    case when v_plan::text like '%"Parent Relationship": "SubPlan"%' then 'FALHOU'
         when v_plan::text not like '%InitPlan%' then 'ATENÇÃO'
         when v_ms > greatest(v_ref * 5, v_ref + 300) then 'ATENÇÃO'
         else 'PASSOU' end,
    format('%s ms (postgres sem RLS: %s ms; admin: %s ms); InitPlan=%s SubPlan por linha=%s',
           round(v_ms, 1), round(v_ref, 1), round(ensaio_059.v('t10_ms_admin')::numeric, 1),
           v_plan::text like '%InitPlan%', v_plan::text like '%"Parent Relationship": "SubPlan"%'));

  execute 'explain (analyze, format json) select * from public.vendas' into v_plan;
  v_ms := (v_plan -> 0 ->> 'Execution Time')::numeric;
  perform ensaio_059.reg('T10c explain vendas (vendedor)',
    case when v_plan::text like '%"Parent Relationship": "SubPlan"%' then 'FALHOU'
         when v_plan::text not like '%InitPlan%' then 'ATENÇÃO' else 'PASSOU' end,
    format('%s ms; InitPlan=%s', round(v_ms, 1), v_plan::text like '%InitPlan%'));

  -- histórico (D7): veiculos inteiro, todas as linhas da loja em todos os snapshots
  execute 'explain (analyze, format json) select * from public.veiculos' into v_plan;
  v_ms := (v_plan -> 0 ->> 'Execution Time')::numeric;
  perform ensaio_059.reg('T10d explain veiculos (histórico, vendedor)',
    case when v_plan::text like '%"Parent Relationship": "SubPlan"%' then 'FALHOU'
         when v_plan::text not like '%InitPlan%' then 'ATENÇÃO' else 'PASSOU' end,
    format('%s ms; InitPlan=%s; nó=%s', round(v_ms, 1), v_plan::text like '%InitPlan%',
           v_plan -> 0 -> 'Plan' ->> 'Node Type'));

  -- por chassi: auth_chassis_visiveis() 1x por consulta
  execute 'explain (analyze, format json) select * from public.veiculos_origem_cache' into v_plan;
  v_ms := (v_plan -> 0 ->> 'Execution Time')::numeric;
  perform ensaio_059.reg('T10e explain veiculos_origem_cache (vendedor)',
    case when v_plan::text like '%"Parent Relationship": "SubPlan"%' then 'FALHOU'
         when v_plan::text not like '%InitPlan%' then 'ATENÇÃO' else 'PASSOU' end,
    format('%s ms; InitPlan=%s', round(v_ms, 1), v_plan::text like '%InitPlan%'));
end
$$;

reset role;


-- ═════════════════════════════════════════════════════════════════════════════
-- E2. T2c: R2 de verdade — loja AUSENTE do snapshot atual não "volta no tempo"
-- ═════════════════════════════════════════════════════════════════════════════
-- Monta (só nesta transação) uma loja fictícia 99971 com 1 carro num snapshot ANTIGO e
-- nenhum no atual, e põe o vendedor de teste nela. Esperado: veiculos_atual vazia. A
-- regra antiga (último snapshot com linhas VISÍVEIS) teria escolhido o snapshot antigo.

select set_config('request.jwt.claims', '', true);

do $$
declare
  v_old bigint;
begin
  select max(s.id) into v_old
    from public.estoque_snapshots s
   where s.id < ensaio_059.v('snap_atual')::bigint
     and exists (select 1 from public.veiculos x where x.snapshot_id = s.id);
  if v_old is null or exists (select 1 from public.veiculos where cod_empresa = 99971) then
    insert into ensaio_059.ctx values ('r2_old', '');
    return;
  end if;
  insert into ensaio_059.ctx values ('r2_old', v_old::text);
  insert into public.veiculos (snapshot_id, cod_empresa, chassi, placa, modelo)
  values (v_old, 99971, 'ENSAIO059R2CHASSI', 'ENS0R59', 'ENSAIO R2');
  perform public.admin_salvar_perfil('ensaio-059-vendedor@exemplo.invalid', 'vendedor',
                                     'Vendedor de teste (ensaio)', ensaio_059.v('vend_codigo'), array[99971]);
end
$$;

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_059.v('vend_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_n       bigint;
  v_antigo  bigint;
begin
  if ensaio_059.v('r2_old') = '' then
    perform ensaio_059.reg('T2c R2: loja ausente do snapshot atual', 'ATENÇÃO',
      'sem snapshot anterior com linhas (ou loja 99971 já existe): teste não montado');
    return;
  end if;
  select count(*) into v_n from public.veiculos_atual;
  -- o que a view ANTIGA escolheria para este vendedor (subselect sob o RLS dele)
  select s.id into v_antigo
    from public.estoque_snapshots s
   where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
   order by s.id desc limit 1;
  perform ensaio_059.ok('T2c R2: loja ausente do snapshot atual → veiculos_atual vazia',
    v_n = 0,
    format('veiculos_atual = %s linha(s) (esperado 0); a regra antiga teria mostrado o snapshot %s em vez do atual %s',
           v_n, coalesce(v_antigo::text, '-'), ensaio_059.v('snap_atual')));
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- volta o vendedor de teste para a loja 71
select public.admin_salvar_perfil('ensaio-059-vendedor@exemplo.invalid', 'vendedor',
                                  'Vendedor de teste (ensaio)', ensaio_059.v('vend_codigo'), array[71]);


-- ═════════════════════════════════════════════════════════════════════════════
-- E2. T15 (D11 + 060): 2º admin lê e escreve relatorio_valor; vendedor lê 0
-- ═════════════════════════════════════════════════════════════════════════════
-- Só roda se a 060 (relatórios salvos) já estiver aplicada; senão registra ATENÇÃO.
-- O 2º admin é FICTÍCIO (some no rollback do ensaio).

select set_config('request.jwt.claims', '', true);

do $$
declare
  c_col   constant uuid := 'a0590000-0000-4000-8000-000000000001';
  v_adm2  uuid;
  v_ch    text;
  v_rel   uuid;
  r       jsonb;
  v_n     bigint;
  v_st    text := '';
  t       text;
  v_dif   text := '';
begin
  if to_regclass('public.relatorio_valor') is null then
    perform ensaio_059.reg('T15', 'ATENÇÃO',
      '060 (relatórios salvos) ainda não aplicada: T15 não roda. Se a 060 vier depois, ela cria as policies por perfil sozinha (o ensaio 060 cobre)');
    return;
  end if;

  -- 2º admin fictício pelo caminho real (D11)
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, is_sso_user, is_anonymous)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ensaio-059-admin2@exemplo.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
          now(), now(), false, false)
  returning id into v_adm2;
  perform public.admin_salvar_perfil('ensaio-059-admin2@exemplo.invalid', 'admin', 'Admin 2 (ensaio)');

  select chassi into v_ch from public.veiculos_atual order by chassi limit 1;

  -- admin 1 cria o relatório e grava a 1ª célula
  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', ensaio_059.v('admin_id'), 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    r := public.relatorio_salvar(jsonb_build_object(
           'chave_idempotencia', 'a0590000-0000-4000-8000-0000000000f1',
           'nome', 'Ensaio 059 T15',
           'definicao', jsonb_build_object('schemaVersion', 1, 'modo', 'automatico',
             'colunas', jsonb_build_array(
               jsonb_build_object('tipo', 'catalogo', 'key', 'loja'),
               jsonb_build_object('tipo', 'catalogo', 'key', 'placa'),
               jsonb_build_object('tipo', 'preenchivel', 'id', c_col, 'label', 'Valor mínimo', 'formato', 'moeda')))));
    v_rel := (r -> 'relatorio' ->> 'id')::uuid;
    r := public.relatorio_salvar_valor(v_rel, v_ch, c_col, 100, null, 0);
    if r ->> 'status' <> 'ok' then v_st := v_st || 'admin1 célula ' || (r ->> 'status') || '; '; end if;
    execute 'reset role';
  exception when others then
    v_st := v_st || 'admin1 ' || sqlstate || ' ' || sqlerrm || '; ';
  end;
  execute 'reset role';

  -- admin 2 enxerga e edita (versão 1 → 2)
  if v_rel is not null then
    begin
      perform set_config('request.jwt.claims',
        json_build_object('sub', v_adm2, 'role', 'authenticated')::text, true);
      execute 'set local role authenticated';
      select count(*) into v_n from public.relatorio_salvo where id = v_rel;
      if v_n <> 1 then v_st := v_st || format('admin2 vê %s relatório(s); ', v_n); end if;
      select count(*) into v_n from public.relatorio_valor where relatorio_id = v_rel;
      if v_n <> 1 then v_st := v_st || format('admin2 vê %s célula(s); ', v_n); end if;
      r := public.relatorio_salvar_valor(v_rel, v_ch, c_col, 200, null, 1);
      if r ->> 'status' <> 'ok' then v_st := v_st || 'admin2 célula ' || (r ->> 'status') || '; '; end if;
      execute 'reset role';
    exception when others then
      v_st := v_st || 'admin2 ' || sqlstate || ' ' || sqlerrm || '; ';
    end;
    execute 'reset role';
  end if;

  perform ensaio_059.ok('T15a 2º admin (D11) lê e escreve relatorio_valor do relatório público',
    v_st = '' and v_rel is not null,
    case when v_st = '' then 'admin1 criou, admin2 viu e editou (versão 2)' else v_st end);

  -- vendedor: 0 linhas nas 12 tabelas da 060 e sem escrita
  v_st := '';
  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', ensaio_059.v('vend_id'), 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    foreach t in array array['relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro',
      'relatorio_carro_evento', 'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
      'aa_avaliacao', 'aa_avaliacao_import', 'aa_avaliacao_vigente',
      'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'] loop
      execute format('select count(*) from public.%I', t) into v_n;
      if v_n <> 0 then v_dif := v_dif || format('%s=%s; ', t, v_n); end if;
    end loop;
    begin
      perform public.relatorio_salvar_valor(v_rel, v_ch, c_col, 1, null, 2);
      v_st := v_st || 'vendedor gravou célula; ';
    exception when others then
      if sqlstate not in ('42501', 'P0002') then v_st := v_st || 'célula ' || sqlstate || '; '; end if;
    end;
    begin
      perform public.relatorio_salvar(jsonb_build_object(
        'chave_idempotencia', 'a0590000-0000-4000-8000-0000000000f2', 'nome', 'Ensaio 059 vendedor',
        'definicao', jsonb_build_object('colunas', jsonb_build_array(
          jsonb_build_object('tipo', 'catalogo', 'key', 'loja')))));
      v_st := v_st || 'vendedor criou relatório; ';
    exception when others then
      if sqlstate <> '42501' then v_st := v_st || 'relatório ' || sqlstate || '; '; end if;
    end;
    execute 'reset role';
  exception when others then
    v_st := v_st || 'vendedor ' || sqlstate || ' ' || sqlerrm || '; ';
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  perform ensaio_059.ok('T15b vendedor lê 0 nas tabelas da 060 (13 objetos) e não escreve',
    v_dif = '' and v_st = '',
    case when v_dif = '' and v_st = '' then 'tudo vazio; escrita barrada (42501/P0002)' else v_dif || v_st end);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- F. T9: perfil DESATIVADO não vê nada
-- ═════════════════════════════════════════════════════════════════════════════

-- como o Marcos no SQL Editor: sem JWT (senão a guarda veria o vendedor)
select set_config('request.jwt.claims', '', true);
select public.admin_definir_ativo('ensaio-059-vendedor@exemplo.invalid', false);

do $$
begin
  perform ensaio_059.ok('T9a desativar tira o papel do app_metadata e bane o login',
    (select raw_app_meta_data ? 'papel' from auth.users where id = ensaio_059.v('vend_id')::uuid) = false
      and (select banned_until > now() from auth.users where id = ensaio_059.v('vend_id')::uuid),
    'app_metadata sem papel; banned_until no futuro');
end
$$;

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_059.v('vend_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  t     text;
  v_n   bigint;
  v_dif text := '';
begin
  foreach t in array array['veiculos', 'veiculos_atual', 'vendas', 'custos_detalhados',
    'custos_estoque_detalhado', 'estoque_snapshots', 'lojas', 'sync_log', 'fipe_cache',
    'cautelar', 'fipe_batch', 'veiculos_flags', 'veiculos_origem_cache', 'veiculos_origem'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> 0 then v_dif := v_dif || format('%s=%s; ', t, v_n); end if;
  end loop;
  perform ensaio_059.ok('T9 perfil inativo: 0 linhas em tudo (14 objetos)',
    v_dif = '', case when v_dif = '' then 'tudo vazio (a própria linha em perfis continua legível, por desenho)' else v_dif end);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- G. MANUAIS (navegador / depois de aplicar) + RELATÓRIO + ROLLBACK
-- ═════════════════════════════════════════════════════════════════════════════

do $$
begin
  perform ensaio_059.reg('T11', 'MANUAL', 'navegador como vendedor: /mesa, /configuracoes, /vendas-usados-matriz, /chat-ia → redirect; POST /api/chat e GET /api/cerebro/sso → 403 (depende do deploy do Dex)');
  perform ensaio_059.reg('T12', 'MANUAL', 'navegador como vendedor: Estoque e Vendas só da 71/dele; exportar relatório; nenhum erro de console por escrita bloqueada');
  perform ensaio_059.reg('T13b', 'MANUAL', 'depois de aplicar a 059: rodar o sync NBS e conferir sync_log com sucesso e linhas normais');
end
$$;

-- A exceção abaixo é PROPOSITAL: mostra o relatório e desfaz TUDO (059, usuário de teste,
-- schema ensaio_059). Nada deste script fica no banco.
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
    from ensaio_059.resultado;

  select string_agg(format('[%s] %s — %s', status, teste, detalhe), E'\n' order by n)
    into v_rel from ensaio_059.resultado;

  raise exception using
    message = format(E'ENSAIO 059 — RESULTADO: %s PASSOU, %s FALHOU, %s ATENÇÃO (tudo desfeito, nada gravado)\n%s',
                     v_passou, v_falhou, v_atencao, v_rel),
    hint = 'Erro proposital: é o rollback do ensaio. Só aplique a 059 com 0 FALHOU.';
end
$$;
