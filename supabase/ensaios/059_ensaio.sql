-- Navesa Mesa — ENSAIO da 059 (acesso por perfil, fase 2 do doc §7)
--
-- O QUE FAZ: aplica a 059 DUAS VEZES (idempotência) DENTRO de uma transação, confere a
-- estrutura (veiculos_atual, grants, anon da 063, TRUNCATE, funções DEFINER), impersona o
-- admin (Marcos) e um vendedor de teste da loja 71 com `set local role authenticated` +
-- request.jwt.claims (helpers da 058), roda a bateria T1–T16, aplica o ROLLBACK DUAS VEZES,
-- confere a volta (R1–R8) e DESFAZ TUDO. Nada fica gravado: nem a 059, nem o usuário de
-- teste, nem as tabelas do ensaio.
--
-- COMO RODAR
--   1. Pré-requisito: 058 aplicada (perfis + helpers + admins) e 060/063/065 aplicadas.
--   2. SQL Editor → New query → cole ESTE ARQUIVO INTEIRO → Run (sem selecionar trecho).
--      O editor manda o script como UMA consulta = UMA transação.
--   3. O resultado aparece como ERRO, de propósito: a última instrução levanta uma exceção
--      com o relatório ("ENSAIO 059 — RESULTADO: N PASSOU, M FALHOU ..."). A exceção é o que
--      garante o rollback de tudo. Procure as linhas FALHOU. ATENÇÃO = conferir; MANUAL =
--      navegador; INFO = só registro.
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
-- transacional). Os INSERTs de teste (T5 "default values" em todas as tabelas, o carro
-- fictício do T2c, os usuários de teste) consomem números das sequences; depois do ensaio,
-- os próximos ids podem pular alguns valores. Inofensivo: nenhum código depende de id
-- contíguo. Nenhuma LINHA fica gravada.
--
-- As seções "INÍCIO CÓPIA 059 (n) … FIM CÓPIA 059 (n)" e "INÍCIO CÓPIA ROLLBACK 059 (n) …"
-- são cópias LITERAIS de supabase/migrations/059_rls_por_perfil.sql e
-- supabase/rollback/059_rollback.sql. O teste tests/ensaio-059-copia.test.ts confere byte a
-- byte; se a 059 ou o rollback mudarem, refazer as cópias (o teste falha até isso).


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

-- Impressões digitais para comparar antes × depois da 059 e do rollback
create function ensaio_059.fp_policies() returns text
language sql stable as $$
  select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s', tablename, policyname, permissive, cmd,
                                        roles::text, coalesce(qual, ''), coalesce(with_check, '')),
                                 E'\n' order by tablename, policyname), ''))
    from pg_policies where schemaname = 'public'
$$;

create function ensaio_059.fp_funcoes() returns text
language sql stable as $$
  select md5(coalesce(string_agg(p.oid::regprocedure::text || '|'
                                 || md5(replace(pg_get_functiondef(p.oid), E'\r', '')) || '|'
                                 || coalesce(p.proacl::text, '') || '|' || coalesce(p.proconfig::text, ''),
                                 E'\n' order by p.oid::regprocedure::text), ''))
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
$$;

-- grants de tabelas/views/sequences de public SEM o TRUNCATE (que a 059 tira de propósito)
create function ensaio_059.fp_acl_sem_truncate() returns text
language sql stable as $$
  select md5(coalesce(string_agg(c.relname || '|' || coalesce((
           select string_agg(a.grantee::regrole::text || ':' || a.privilege_type, ','
                             order by a.grantee::regrole::text, a.privilege_type)
             from aclexplode(c.relacl) a where a.privilege_type <> 'TRUNCATE'), ''),
         E'\n' order by c.relname), ''))
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
$$;

-- quantos grants anon/PUBLIC existem em public fora de convite_* (0 com a 063 no ar)
create function ensaio_059.anon_grants() returns bigint
language sql stable as $$
  select (select count(*)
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
             and a.grantee in (0, 'anon'::regrole))
$$;

create function ensaio_059.va_cols() returns text
language sql stable as $$
  select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' order by a.attnum)
    from pg_attribute a
   where a.attrelid = 'public.veiculos_atual'::regclass and a.attnum > 0 and not a.attisdropped
$$;

create function ensaio_059.ultima_coluna(p_tabela text) returns text
language sql stable as $$
  select a.attname from pg_attribute a
   where a.attrelid = format('public.%I', p_tabela)::regclass and a.attnum > 0
     and not a.attisdropped and a.attidentity = '' and a.attgenerated = ''
   order by a.attnum desc limit 1
$$;

-- T16: escritas por tabela de public nesta transação (pg_stat_xact) antes da fase do vendedor
create table ensaio_059.esc (relname text primary key, n bigint);

grant usage on schema ensaio_059 to authenticated;
grant select, insert on all tables in schema ensaio_059 to authenticated;
grant usage on all sequences in schema ensaio_059 to authenticated;
grant execute on all functions in schema ensaio_059 to authenticated;

-- Revenda fictícia (só nesta transação, ANTES das fotos): o vendedor de teste vendeu a placa
-- ENS9R59 em 10/01/2026; outro vendedor revendeu a MESMA placa em 20/03/2026, e a linha de
-- custos_detalhados (UNIQUE placa) é a da 2ª venda. Controle: ENS9R58, venda e custo no mesmo
-- dia, do vendedor de teste. Esperado no T3e: vê o custo de ENS9R58 e NÃO vê o de ENS9R59.
do $$
declare
  v_cod text;
begin
  select vendedor_codigo into v_cod
    from public.vendas where cod_empresa = 71 and vendedor_codigo is not null
   group by vendedor_codigo order by count(*) desc, vendedor_codigo limit 1;
  if v_cod is null then
    raise exception 'ENSAIO 059: nenhuma venda na loja 71 para escolher o vendedor de teste';
  end if;
  insert into public.vendas (chassi, placa, vendedor_codigo, cod_empresa, data_venda, valor_venda) values
    ('ENSAIO059REVENDA1', 'ENS9R59',  v_cod,            71, '2026-01-10 15:00:00-03', 100000),
    ('ENSAIO059REVENDA2', 'ENS-9R59', 'ENSAIO059OUTRO',  2, '2026-03-20 10:00:00-03', 110000),
    ('ENSAIO059CONTROLE', 'ENS9R58',  v_cod,            71, '2026-02-05 23:30:00-03',  90000);
  insert into public.custos_detalhados (placa, data_venda, custo_total, valor_vendido, margem_real) values
    ('ENS9R59', '2026-03-20 00:00:00-03', 99999, 110000, 10001),
    ('ENS9R58', '2026-02-05 00:00:00-03', 80000,  90000, 10000);
end
$$;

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
    -- custos: placa + DIA (America/Sao_Paulo) da venda dele (059 §0b)
    ('esp_cd',           (select count(*) from public.custos_detalhados c
                           where regexp_replace(upper(c.placa), '[^A-Z0-9]', '', 'g') || '|'
                                 || to_char(c.data_venda at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') in (
                             select regexp_replace(upper(vd.placa), '[^A-Z0-9]', '', 'g') || '|'
                                    || to_char(vd.data_venda at time zone 'America/Sao_Paulo', 'YYYY-MM-DD')
                               from public.vendas vd
                              where vd.vendedor_codigo = v_cod and vd.placa is not null and vd.data_venda is not null
                                and regexp_replace(upper(vd.placa), '[^A-Z0-9]', '', 'g') <> ''))),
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


-- Fotos "antes" para V/S (depois da 059) e R (depois do rollback); ids reais para o T6j
do $$
begin
  insert into ensaio_059.ctx values
    ('va_acl',  (select coalesce(c.relacl::text, '') from pg_class c where c.oid = 'public.veiculos_atual'::regclass)),
    ('va_opts', (select coalesce(c.reloptions::text, '') from pg_class c where c.oid = 'public.veiculos_atual'::regclass)),
    ('va_cols', ensaio_059.va_cols()),
    ('va_def',  md5(pg_get_viewdef('public.veiculos_atual'::regclass))),
    ('n_va',    (select count(*) from public.veiculos_atual)::text),
    ('pol_fp',  ensaio_059.fp_policies()),
    ('fn_fp',   ensaio_059.fp_funcoes()),
    ('acl_fp',  ensaio_059.fp_acl_sem_truncate()),
    ('anon_n',  ensaio_059.anon_grants()::text),
    ('n_aaa',   (select count(*) from pg_policies where schemaname = 'public' and policyname = 'authenticated_all_access')::text),
    ('rep_id',  coalesce((select max(id) from public.repasses)::text, '0')),
    ('rod_id',  coalesce((select id::text from public.mesa_rodada order by criado_em desc limit 1), '00000000-0000-0000-0000-000000000000')),
    ('conf_id', coalesce((select max(id) from public.mesa_conferencia_item)::text, '0')),
    ('dec_id',  coalesce((select max(id) from public.mesa_decisao)::text, '0')),
    ('rel_id',  coalesce((select id::text from public.relatorio_salvo where not privado limit 1), '00000000-0000-0000-0000-000000000000'));
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- B. A 059, DUAS VEZES (idempotência)
-- ═════════════════════════════════════════════════════════════════════════════

-- INÍCIO CÓPIA 059 (1)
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
-- FIM CÓPIA 059 (1)

-- INÍCIO CÓPIA 059 (2)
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
-- FIM CÓPIA 059 (2)


-- ═════════════════════════════════════════════════════════════════════════════
-- V/S. ESTRUTURA DEPOIS DA 059 (como postgres): veiculos_atual, anon, TRUNCATE, funções
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_lista text;
begin
  -- veiculos_atual (o cérebro e o app dependem dela)
  perform ensaio_059.ok('V1 veiculos_atual: 31 colunas na ordem de produção, consignado no fim',
    ensaio_059.va_cols() = ensaio_059.v('va_cols')
    and (select count(*) from pg_attribute a where a.attrelid = 'public.veiculos_atual'::regclass
           and a.attnum > 0 and not a.attisdropped) = 31
    and ensaio_059.va_cols() like '%,consignado:boolean',
    format('%s colunas', (select count(*) from pg_attribute a where a.attrelid = 'public.veiculos_atual'::regclass
                           and a.attnum > 0 and not a.attisdropped)));
  perform ensaio_059.ok('V2 veiculos_atual security_invoker = true',
    (select reloptions from pg_class where oid = 'public.veiculos_atual'::regclass) @> array['security_invoker=true'],
    (select coalesce(reloptions::text, '') from pg_class where oid = 'public.veiculos_atual'::regclass));
  perform ensaio_059.ok('V3 veiculos_atual: grants iguais aos de hoje',
    (select coalesce(relacl::text, '') from pg_class where oid = 'public.veiculos_atual'::regclass) = ensaio_059.v('va_acl'),
    (select coalesce(relacl::text, '') from pg_class where oid = 'public.veiculos_atual'::regclass));
  perform ensaio_059.ok('V4 veiculos_atual usa estoque_snapshot_atual_id() (R2)',
    pg_get_viewdef('public.veiculos_atual'::regclass) like '%estoque_snapshot_atual_id()%', '');
  perform ensaio_059.ok('V5 postgres vê a mesma contagem em veiculos_atual',
    (select count(*) from public.veiculos_atual)::text = ensaio_059.v('n_va'),
    format('%s / antes %s', (select count(*) from public.veiculos_atual), ensaio_059.v('n_va')));
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    perform ensaio_059.ok('V6 cerebro_leitor: SELECT em veiculos_atual + EXECUTE em estoque_snapshot_atual_id()',
      has_table_privilege('cerebro_leitor', 'public.veiculos_atual', 'SELECT')
      and has_function_privilege('cerebro_leitor', 'public.estoque_snapshot_atual_id()', 'EXECUTE'), '');
  end if;

  -- anon (063) e TRUNCATE
  perform ensaio_059.ok('S1 anon/PUBLIC não ganhou grant em public (063 intacta)',
    ensaio_059.anon_grants() <= ensaio_059.v('anon_n')::bigint,
    format('grants anon/PUBLIC fora de convite_*: antes %s, depois %s', ensaio_059.v('anon_n'), ensaio_059.anon_grants()));

  select string_agg(c.relname, ', ') into v_lista
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not like 'convite\_%'
     and has_table_privilege('authenticated', c.oid, 'TRUNCATE');
  perform ensaio_059.ok('S2 authenticated sem TRUNCATE (ignora RLS) em public', v_lista is null, coalesce(v_lista, 'nenhuma'));
  perform ensaio_059.ok('S3 demais grants de tabela intactos (só o TRUNCATE mudou)',
    ensaio_059.fp_acl_sem_truncate() = ensaio_059.v('acl_fp'), '');

  -- RLS e policies
  select string_agg(c.relname, ', ') into v_lista
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  perform ensaio_059.ok('S4 RLS ligado em toda tabela de public', v_lista is null, coalesce(v_lista, 'todas'));

  select string_agg(c.relname, ', ') into v_lista
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and c.relname not in ('perfis', 'convite_confirmacoes')
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                       and p.policyname = 'perfil_select');
  perform ensaio_059.ok('S5 toda tabela de public (menos perfis/convite) tem perfil_select', v_lista is null,
    coalesce('sem perfil_select: ' || v_lista, 'todas cobertas'));

  select string_agg(tablename || '.' || policyname, ', ') into v_lista
    from pg_policies
   where schemaname = 'public' and tablename <> 'convite_confirmacoes'
     and permissive = 'PERMISSIVE' and policyname <> 'cerebro_leitor_select'
     and (roles && array['public', 'anon']::name[]
          or (cmd <> 'SELECT' and policyname not like 'perfil\_admin\_%')
          or (cmd = 'SELECT' and policyname not in ('perfil_select', 'perfis_select')));
  perform ensaio_059.ok('S6 nenhuma policy PERMISSIVE fora do padrão perfil_* (nem TO public/anon)', v_lista is null,
    coalesce(v_lista, 'só perfil_select / perfil_admin_* / perfis_select / cerebro_leitor_select'));

  -- funções SECURITY DEFINER que o authenticated executa: só as conhecidas, e as de escrita com guarda
  select string_agg(p.proname, ', ') into v_lista
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and p.proname not like 'convite\_%'
     and has_function_privilege('authenticated', p.oid, 'EXECUTE')
     and p.proname not in ('auth_papel', 'auth_is_admin', 'auth_lojas', 'auth_vendedor_codigo',
                           'auth_chassis_visiveis', 'auth_placas_visiveis', 'auth_custos_visiveis',
                           'estoque_snapshot_atual_id',
                           'auth_exigir_admin', 'admin_salvar_perfil', 'admin_definir_ativo',
                           'fila_disparo_whatsapp', 'marcar_lead_contatado',
                           'estoque_registrar_diff', 'relatorio_purgar_lixeira');
  perform ensaio_059.ok('S7 nenhuma função DEFINER nova executável por authenticated', v_lista is null,
    coalesce('fora da lista: ' || v_lista, 'só helpers da 058 + 6 com guarda de admin'));

  select string_agg(p.proname, ', ') into v_lista
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('admin_salvar_perfil', 'admin_definir_ativo', 'fila_disparo_whatsapp',
                       'marcar_lead_contatado', 'estoque_registrar_diff', 'relatorio_purgar_lixeira')
     and p.prosrc !~ '(auth|relatorio)_exigir_admin\(\)';
  perform ensaio_059.ok('S8 as 6 DEFINER de escrita/leitura ampla chamam a guarda de admin',
    v_lista is null
    and (select prosrc ~ 'auth_exigir_admin\(\)' from pg_proc
          where oid = 'public.relatorio_exigir_admin()'::regprocedure),
    coalesce('sem guarda: ' || v_lista, 'admin_*, fila, marcar, estoque_registrar_diff, relatorio_purgar_lixeira (→ auth_exigir_admin)'));

  select string_agg(p.proname, ', ') into v_lista
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prorettype = 'trigger'::regtype
     and p.proname not like 'convite\_%'
     and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'));
  perform ensaio_059.ok('S9 funções de trigger (fipe_batch_protege_manual etc.) sem EXECUTE para authenticated/anon',
    v_lista is null, coalesce(v_lista, 'nenhuma'));

  select string_agg(p.proname, ', ') into v_lista
    from pg_proc p
   where p.oid in ('public.podar_snapshots_veiculos(integer,integer,integer,boolean)'::regprocedure,
                   'public.veiculos_origem_cache_reconciliar()'::regprocedure,
                   'public.veiculos_origem_cache_recalcular(text[])'::regprocedure)
     and has_function_privilege('authenticated', p.oid, 'EXECUTE');
  perform ensaio_059.ok('S10 manutenção (poda de snapshots, cache de origem) fora do alcance de authenticated',
    v_lista is null, coalesce(v_lista, 'nenhuma executável'));
end
$$;


-- T17: admin_salvar_perfil normaliza vendedor_codigo (maiúsculas + trim), como no NBS
do $$
declare
  v_cod text := ensaio_059.v('vend_codigo');
  r     jsonb;
begin
  perform set_config('request.jwt.claims', '', true);
  r := public.admin_salvar_perfil('ensaio-059-vendedor@exemplo.invalid', 'vendedor',
                                  'Vendedor de teste (ensaio)', '  ' || lower(v_cod) || ' ', array[71]);
  perform ensaio_059.ok('T17 admin_salvar_perfil grava vendedor_codigo em maiúsculas',
    (select vendedor_codigo from public.perfis where user_id = ensaio_059.v('vend_id')::uuid) = upper(v_cod)
    and r ->> 'vendedor_codigo' = upper(v_cod) and (r ->> 'vendas_do_codigo')::int > 0,
    format('entrada %L → gravado %s; vendas do código %s', '  ' || lower(v_cod) || ' ',
           r ->> 'vendedor_codigo', r ->> 'vendas_do_codigo'));
end
$$;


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
    format('%s policies, %s com USING true TO cerebro_leitor (esperado %s/%s: 29 em 18/12/2026)',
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

-- T8c: o admin continua escrevendo e rodando as funções com guarda (tudo desfeito na hora)
do $$
declare
  t      text;
  v_n    bigint;
  v_res  text := '';
  v_ok   boolean := true;
  r      jsonb;
begin
  foreach t in array array['leads', 'kpi_snapshots', 'fipe_cache', 'preco_alvo'] loop
    begin
      execute format('with u as (update public.%I x set %I = x.%I returning 1) select count(*) from u',
                     t, ensaio_059.ultima_coluna(t), ensaio_059.ultima_coluna(t)) into v_n;
      v_res := v_res || format('%s update %s/%s; ', t, v_n, ensaio_059.b(t));
      if v_n <> ensaio_059.b(t) then v_ok := false; end if;
      raise exception using errcode = 'P0001', message = 'ensaio: desfaz';
    exception
      when sqlstate 'P0001' then null;
      when others then v_ok := false; v_res := v_res || format('%s erro %s %s; ', t, sqlstate, sqlerrm);
    end;
  end loop;

  begin
    r := public.estoque_registrar_diff('manual');
    v_res := v_res || format('estoque_registrar_diff ok (execucao %s); ', r ->> 'execucao_id');
    if not (r ? 'execucao_id') then v_ok := false; end if;
    raise exception using errcode = 'P0001', message = 'ensaio: desfaz';
  exception
    when sqlstate 'P0001' then null;
    when others then v_ok := false; v_res := v_res || format('estoque_registrar_diff erro %s %s; ', sqlstate, sqlerrm);
  end;

  begin
    v_n := public.relatorio_purgar_lixeira();
    v_res := v_res || format('relatorio_purgar_lixeira ok (%s); ', v_n);
    raise exception using errcode = 'P0001', message = 'ensaio: desfaz';
  exception
    when sqlstate 'P0001' then null;
    when others then v_ok := false; v_res := v_res || format('relatorio_purgar_lixeira erro %s %s; ', sqlstate, sqlerrm);
  end;

  perform ensaio_059.ok('T8c admin escreve (update em 4 tabelas) e roda estoque_registrar_diff/relatorio_purgar_lixeira',
    v_ok, v_res);
end
$$;

reset role;


-- ═════════════════════════════════════════════════════════════════════════════
-- E. COMO O VENDEDOR DE TESTE (loja 71): T1–T6, T10, D1–D7
-- ═════════════════════════════════════════════════════════════════════════════

-- T16 (foto): escritas já feitas nesta transação, por tabela de public (como postgres)
insert into ensaio_059.esc (relname, n)
select s.relname, coalesce(s.n_tup_ins, 0) + coalesce(s.n_tup_upd, 0) + coalesce(s.n_tup_del, 0)
  from pg_stat_xact_user_tables s where s.schemaname = 'public';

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

  -- T3e: revenda da mesma placa por outro vendedor não vaza custo/margem (Quinn, 18/12)
  perform ensaio_059.ok('T3e revenda: custo da 2ª venda (outro vendedor) invisível; o da venda dele visível',
    not exists (select 1 from public.custos_detalhados where placa = 'ENS9R59')
    and (select count(*) from public.custos_detalhados where placa = 'ENS9R58') = 1
    and not exists (select 1 from public.vendas where chassi = 'ENSAIO059REVENDA2'),
    format('ENS9R59 visível=%s (esperado 0), ENS9R58 visível=%s (esperado 1)',
      (select count(*) from public.custos_detalhados where placa = 'ENS9R59'),
      (select count(*) from public.custos_detalhados where placa = 'ENS9R58')));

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

-- T4i (066): vendedor lê 0 em veiculo_renavam (RENAVAM é só admin). Só se a 066 existir.
do $$
declare
  v_n bigint;
begin
  if to_regclass('public.veiculo_renavam') is null then
    perform ensaio_059.reg('T4i veiculo_renavam', 'INFO', '066 ainda não aplicada: tabela não existe, teste pulado');
    return;
  end if;
  execute 'select count(*) from public.veiculo_renavam' into v_n;
  perform ensaio_059.ok('T4i vendedor lê 0 em veiculo_renavam (066, só admin)', v_n = 0, format('%s linha(s)', v_n));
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

-- T5 (D5/D6): nenhuma escrita passa — TODAS as tabelas de public (menos perfis, T6f, e
-- convite_confirmacoes, outro app) + UPDATE pela view veiculos_atual
do $$
declare
  t      text;
  v_col  text;
  v_rows bigint;
  v_res  text := '';
  v_ruim boolean := false;
  v_tab  integer := 0;
begin
  for t in
    select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and c.relname not in ('perfis', 'convite_confirmacoes')
     order by c.relname
  loop
    v_tab := v_tab + 1;
    v_col := ensaio_059.ultima_coluna(t);
    -- UPDATE (no-op) e DELETE: esperado 0 linhas afetadas (ou 42501)
    begin
      execute format('with u as (update public.%I x set %I = x.%I returning 1) select count(*) from u', t, v_col, v_col)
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
    -- INSERT: esperado erro (42501 = RLS/permissão; outro código = barrado antes, T16 confirma)
    begin
      execute format('insert into public.%I default values', t);
      v_ruim := true; v_res := v_res || format('%s INSERT passou; ', t);
    exception when others then
      if sqlstate <> '42501' then v_res := v_res || format('%s INSERT %s; ', t, sqlstate); end if;
    end;
  end loop;

  -- pela view (auto-updatable, security_invoker): cai no RLS de veiculos
  begin
    with u as (update public.veiculos_atual x set km = x.km returning 1) select count(*) into v_rows from u;
    if v_rows <> 0 then v_ruim := true; v_res := v_res || format('veiculos_atual UPDATE=%s; ', v_rows); end if;
  exception when others then
    if sqlstate <> '42501' then v_res := v_res || format('veiculos_atual UPDATE erro %s; ', sqlstate); end if;
  end;

  perform ensaio_059.ok(format('T5 vendedor não escreve (%s tabelas + veiculos_atual: insert/update/delete)', v_tab),
    not v_ruim,
    case when v_res = '' then 'insert=42501, update/delete=0 linhas em todas'
         else 'nenhuma escrita passou; códigos fora de 42501: ' || v_res end);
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

  begin
    perform public.estoque_registrar_diff('manual');
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6k estoque_registrar_diff (DEFINER, escreve estoque_*) → sem permissão', v_st = '42501', 'sqlstate ' || v_st);

  begin
    perform public.relatorio_purgar_lixeira();
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6l relatorio_purgar_lixeira (DEFINER, apaga relatórios) → sem permissão', v_st = '42501', 'sqlstate ' || v_st);

  begin
    perform public.podar_snapshots_veiculos(14, 90, 1, true);
    v_st := 'sem exceção';
  exception when others then v_st := sqlstate;
  end;
  perform ensaio_059.ok('T6m podar_snapshots_veiculos → sem EXECUTE', v_st = '42501', 'sqlstate ' || v_st);
end
$$;

-- T6j: RPCs INVOKER que o app chama (importadores, mesa, relatórios, AA). Rodam com o RLS
-- do vendedor: o que importa é que NADA seja gravado (T16) e nada de fora apareça (T4/T15).
do $$
declare
  c     text;
  v_st  text;
  v_res text := '';
  v_rep text := ensaio_059.v('rep_id');
  v_rod text := ensaio_059.v('rod_id');
  v_cf  text := ensaio_059.v('conf_id');
  v_dec text := ensaio_059.v('dec_id');
  v_rel text := ensaio_059.v('rel_id');
begin
  foreach c in array array[
    'public.aa_importar_avaliacoes(''[]''::jsonb)',
    format('public.importar_interessados_repasse(%s, ''[]''::jsonb)', v_rep),
    format('public.importar_interesses_repasse(%s, ''[]''::jsonb)', v_rep),
    'public.importar_repasse_auto_avaliar(''[]''::jsonb)',
    'public.importar_vendas_concluidas_auto_avaliar(''[]''::jsonb)',
    'public.importar_vendas_concluidas_auto_avaliar_preview(''[]''::jsonb)',
    'public.sincronizar_repasse_arquivo_auto_avaliar(''[]''::jsonb)',
    'public.sincronizar_repasse_arquivo_auto_avaliar_preview(''[]''::jsonb)',
    'public.mesa_criar_rodada(''{}''::jsonb)',
    'public.mesa_aplicar_decisoes(''{}''::jsonb)',
    'public.mesa_registrar_conferencia(''{}''::jsonb)',
    format('public.mesa_cancelar_rodada(%L::uuid, ''ensaio 059'')', v_rod),
    format('public.mesa_excluir_rodada(%L::uuid)', v_rod),
    format('public.mesa_explicar_divergencia(%s, ''ensaio 059'')', v_cf),
    format('public.mesa_marcar_publicado(%s, true)', v_dec),
    format('public.relatorio_excluir(%L::uuid)', v_rel),
    format('public.relatorio_restaurar(%L::uuid)', v_rel),
    format('public.relatorio_marcar_visita(%L::uuid)', v_rel),
    format('public.relatorio_definir_carro(%L::uuid, ''ENSAIO059'', ''incluir'')', v_rel),
    'public.veiculos_origem_cache_reconciliar()'
  ] loop
    begin
      execute 'select ' || c;
      v_st := 'retornou';
    exception when others then v_st := sqlstate;
    end;
    v_res := v_res || format('%s → %s; ', split_part(replace(c, 'public.', ''), '(', 1), v_st);
  end loop;
  perform ensaio_059.reg('T6j RPCs INVOKER chamadas pelo vendedor (veredito no T16)', 'INFO', v_res);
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

-- T16: prova de que a fase do vendedor (T1–T6j, T10) não gravou NADA em public
do $$
declare
  v_dif text;
begin
  select string_agg(format('%s +%s', s.relname,
                           coalesce(s.n_tup_ins, 0) + coalesce(s.n_tup_upd, 0) + coalesce(s.n_tup_del, 0) - coalesce(e.n, 0)),
                    '; ' order by s.relname)
    into v_dif
    from pg_stat_xact_user_tables s
    left join ensaio_059.esc e on e.relname = s.relname
   where s.schemaname = 'public'
     and coalesce(s.n_tup_ins, 0) + coalesce(s.n_tup_upd, 0) + coalesce(s.n_tup_del, 0) <> coalesce(e.n, 0);
  perform ensaio_059.ok('T16 vendedor: 0 linhas inseridas/alteradas/apagadas em public (pg_stat_xact)',
    v_dif is null, coalesce('escreveu em: ' || v_dif, 'nenhuma escrita em nenhuma tabela de public'));
end
$$;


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
-- R. ROLLBACK DA 059, DUAS VEZES, e conferência da volta
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims', '', true);

-- INÍCIO CÓPIA ROLLBACK 059 (1)
-- Navesa Mesa — ROLLBACK da 059 (acesso por perfil, fase 3)
--
-- Restaura o estado de 18/12/2026 (levantado em pg_policies / pg_proc / pg_get_viewdef no
-- remoto, só leitura; 054/057 + 060–065):
--   • remove perfil_select / perfil_admin_insert / perfil_admin_update / perfil_admin_delete
--   • recria authenticated_all_access (ALL, USING/WITH CHECK (select auth.uid()) is not null)
--     TO authenticated nas tabelas de sempre e TO public nas mesa_* (como a 057 deixou);
--     recria authenticated_read_markup_piloto_debug, authenticated_read_sync_log e
--     authenticated_select (veiculos_origem_cache), as três SELECT TO authenticated
--   • view veiculos_atual volta ao subselect da 052 (último snapshot com linhas)
--   • fila_disparo_whatsapp e marcar_lead_contatado voltam ao corpo original (sem guarda)
--   • admin_salvar_perfil volta ao corpo da 058; auth_custos_visiveis() (helper da 059) sai
--   • os 3 importadores voltam a ter EXECUTE para PUBLIC e anon — SÓ se a 063 NÃO estiver
--     aplicada (anon ainda com grant em alguma tabela de public fora de convite_*). Com a 063
--     no ar (produção desde 16/12/2026) o estado "antes da 059" já era sem anon: só avisa.
--   • NÃO devolve TRUNCATE a authenticated (item 5 da 059): TRUNCATE ignora RLS, ninguém usa,
--     e devolver seria reabrir um buraco. Mesma lógica da 063 com o anon.
-- NÃO desfaz a 058 (perfis/helpers continuam; são inócuos). Para isso, depois deste
-- arquivo, rode supabase/rollback/058_rollback.sql.
-- Não toca cerebro_leitor_select nem convite_*. Não toca veiculo_renavam (066): a policy
-- perfil_select dela é da 066 e continua; ela NÃO entra no modo "qualquer logado".
--
-- IDEMPOTENTE: pode rodar 2x. APLICAÇÃO: SQL Editor, o arquivo inteiro (uma transação).


-- 1. POLICIES ──────────────────────────────────────────────────────────────────

do $$
declare
  -- tabela · forma antiga: 'all_auth' | 'all_public' | 'select:<nome da policy>'
  cfg constant text[][] := array[
    ['veiculos',                      'all_auth'],
    ['custos_estoque_detalhado',      'all_auth'],
    ['veiculos_origem_cache',         'select:authenticated_select'],
    ['cautelar',                      'all_auth'],
    ['fipe_batch',                    'all_auth'],
    ['preco_alvo',                    'all_auth'],
    ['reprecificacao_sugerida',       'all_auth'],
    ['veiculos_flags',                'all_auth'],
    ['vendas',                        'all_auth'],
    ['custos_detalhados',             'all_auth'],
    ['vendedores',                    'all_auth'],
    ['estoque_snapshots',             'all_auth'],
    ['fipe_cache',                    'all_auth'],
    ['lojas',                         'all_auth'],
    ['sync_log',                      'select:authenticated_read_sync_log'],
    ['kpi_snapshots',                 'all_auth'],
    ['chat_messages',                 'all_auth'],
    ['markup_piloto_debug',           'select:authenticated_read_markup_piloto_debug'],
    ['repasses',                      'all_auth'],
    ['repasse_documentos',            'all_auth'],
    ['repasse_fotos',                 'all_auth'],
    ['repasse_gastos',                'all_auth'],
    ['repasse_interessados',          'all_auth'],
    ['repasse_precificacao_sugerida', 'all_auth'],
    ['leads',                         'all_auth'],
    ['lead_interesses',               'all_auth'],
    ['mesa_rodada',                   'all_public'],
    ['mesa_rodada_item',              'all_public'],
    ['mesa_upload',                   'all_public'],
    ['mesa_decisao',                  'all_public'],
    ['mesa_conferencia',              'all_public'],
    ['mesa_conferencia_item',         'all_public'],
    -- 060 (relatórios salvos): volta ao modo "logado" que a 060 cria quando roda antes da 059
    ['relatorio_salvo',               'all_auth'],
    ['relatorio_carro',               'all_auth'],
    ['relatorio_valor',               'all_auth'],
    ['relatorio_visita',              'all_auth'],
    ['aa_avaliacao',                  'all_auth'],
    ['aa_avaliacao_import',           'all_auth'],
    ['relatorio_salvo_evento',        'select:authenticated_select'],
    ['relatorio_carro_evento',        'select:authenticated_select'],
    ['relatorio_valor_evento',        'select:authenticated_select'],
    ['estoque_estado',                'select:authenticated_select'],
    ['estoque_evento',                'select:authenticated_select'],
    ['estoque_diff_execucao',         'select:authenticated_select'],
    ['sugestoes_preco',               'all_auth']
  ];
  i      int;
  t      text;
  forma  text;
  nome   text;
  q      constant text := '(select auth.uid()) is not null';
begin
  for i in 1 .. array_length(cfg, 1) loop
    t := cfg[i][1];
    forma := cfg[i][2];

    if to_regclass(format('public.%I', t)) is null then
      raise notice '059_rollback: tabela % não existe — ignorada', t;
      continue;
    end if;

    execute format('drop policy if exists perfil_select on public.%I', t);
    execute format('drop policy if exists perfil_admin_insert on public.%I', t);
    execute format('drop policy if exists perfil_admin_update on public.%I', t);
    execute format('drop policy if exists perfil_admin_delete on public.%I', t);

    if forma like 'select:%' then
      nome := substr(forma, 8);
      execute format('drop policy if exists %I on public.%I', nome, t);
      execute format('create policy %I on public.%I for select to authenticated using (%s)', nome, t, q);
    else
      execute format('drop policy if exists authenticated_all_access on public.%I', t);
      execute format('create policy authenticated_all_access on public.%I for all to %s using (%s) with check (%s)',
                     t, case forma when 'all_public' then 'public' else 'authenticated' end, q, q);
    end if;
  end loop;
end
$$;


-- 2. VIEW veiculos_atual (forma da 052) ──────────────────────────────────────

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
 where v.snapshot_id = (
         select s.id
           from public.estoque_snapshots s
          where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
          order by s.id desc
          limit 1
       );


-- 3. FUNÇÕES: corpo original (pg_get_functiondef de 10/12/2026), sem a guarda ─────

CREATE OR REPLACE FUNCTION public.fila_disparo_whatsapp(p_limite integer DEFAULT 30)
 RETURNS TABLE(lead_id bigint, nome text, telefone_whatsapp text, tipo text, repasse_id bigint, modelo_carro text, qtd_views_carro integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

-- marcar_lead_contatado (original)
CREATE OR REPLACE FUNCTION public.marcar_lead_contatado(p_lead_id bigint, p_tipo text, p_repasse_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_interesses_marcados INTEGER := 0;
  v_status_rows         INTEGER := 0;
  v_hoje                DATE    := public.hoje_brasilia();
BEGIN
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


-- 3b. admin_salvar_perfil volta ao corpo da 058 (sem o upper() do vendedor_codigo). Os
-- códigos já gravados em maiúsculas ficam como estão (é o formato certo do NBS).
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
  v_codigo      text := nullif(btrim(coalesce(p_vendedor_codigo, '')), '');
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

-- 3c. helper da 059 sai (as policies que o usavam já foram trocadas na seção 1)
drop function if exists public.auth_custos_visiveis();


-- 4. IMPORTADORES: EXECUTE de volta para PUBLIC e anon SÓ sem a 063 ─────────────
-- Condicional à 063 (espelha supabase/rollback/063_rollback.sql §3, que faz o inverso):
-- a 063 tira o anon de toda tabela de public fora de convite_*. Se o anon ainda tem grant
-- em alguma dessas tabelas, a 063 NÃO está aplicada e o ACL original volta. Se não tem, a
-- 063 está no ar e devolver EXECUTE a PUBLIC/anon reabriria o que ela fechou.

do $$
declare
  f text;
  v_063 boolean := not exists (
    select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and c.relname not like 'convite\_%'
       and exists (select 1 from aclexplode(c.relacl) a where a.grantee = 'anon'::regrole)
  );
begin
  if v_063 then
    raise notice '059_rollback: 063 está aplicada (anon sem grant em tabelas de public fora de convite_*) — importadores ficam SEM PUBLIC/anon (estado da 063)';
  else
    foreach f in array array[
      'public.importar_interessados_repasse(bigint,jsonb)',
      'public.importar_interesses_repasse(bigint,jsonb)',
      'public.importar_repasse_auto_avaliar(jsonb)'
    ] loop
      if to_regprocedure(f) is not null then
        execute format('grant execute on function %s to public, anon', f);
      end if;
    end loop;
  end if;
end
$$;


-- 5. VERIFICAÇÃO ───────────────────────────────────────────────────────────────

do $$
declare
  v_novas integer;
  v_all   integer;
begin
  select count(*) into v_novas from pg_policies
   where schemaname = 'public' and policyname like 'perfil\_%'
     and tablename not in ('perfis', 'veiculo_renavam');  -- da 058 e da 066: não são da 059
  select count(*) into v_all from pg_policies
   where schemaname = 'public' and policyname = 'authenticated_all_access';
  if v_novas > 0 then
    raise exception '059_rollback: ainda há % policies perfil_*', v_novas;
  end if;
  -- com a 063 no ar, o rollback não pode ter reaberto nada para anon
  if not exists (select 1
                   from pg_class c
                   join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname not like 'convite\_%'
                    and exists (select 1 from aclexplode(c.relacl) a where a.grantee = 'anon'::regrole))
     and (has_function_privilege('anon', 'public.importar_interessados_repasse(bigint,jsonb)', 'EXECUTE')
          or has_function_privilege('anon', 'public.importar_interesses_repasse(bigint,jsonb)', 'EXECUTE')
          or has_function_privilege('anon', 'public.importar_repasse_auto_avaliar(jsonb)', 'EXECUTE')) then
    raise exception '059_rollback: a 063 está no ar e um importador ficou executável por anon';
  end if;
  raise notice '059_rollback OK: % authenticated_all_access (esperado 35 no remoto em 18/12/2026: 29 TO authenticated + 6 mesa_* TO public)', v_all;
end
$$;
-- FIM CÓPIA ROLLBACK 059 (1)

-- INÍCIO CÓPIA ROLLBACK 059 (2)
-- Navesa Mesa — ROLLBACK da 059 (acesso por perfil, fase 3)
--
-- Restaura o estado de 18/12/2026 (levantado em pg_policies / pg_proc / pg_get_viewdef no
-- remoto, só leitura; 054/057 + 060–065):
--   • remove perfil_select / perfil_admin_insert / perfil_admin_update / perfil_admin_delete
--   • recria authenticated_all_access (ALL, USING/WITH CHECK (select auth.uid()) is not null)
--     TO authenticated nas tabelas de sempre e TO public nas mesa_* (como a 057 deixou);
--     recria authenticated_read_markup_piloto_debug, authenticated_read_sync_log e
--     authenticated_select (veiculos_origem_cache), as três SELECT TO authenticated
--   • view veiculos_atual volta ao subselect da 052 (último snapshot com linhas)
--   • fila_disparo_whatsapp e marcar_lead_contatado voltam ao corpo original (sem guarda)
--   • admin_salvar_perfil volta ao corpo da 058; auth_custos_visiveis() (helper da 059) sai
--   • os 3 importadores voltam a ter EXECUTE para PUBLIC e anon — SÓ se a 063 NÃO estiver
--     aplicada (anon ainda com grant em alguma tabela de public fora de convite_*). Com a 063
--     no ar (produção desde 16/12/2026) o estado "antes da 059" já era sem anon: só avisa.
--   • NÃO devolve TRUNCATE a authenticated (item 5 da 059): TRUNCATE ignora RLS, ninguém usa,
--     e devolver seria reabrir um buraco. Mesma lógica da 063 com o anon.
-- NÃO desfaz a 058 (perfis/helpers continuam; são inócuos). Para isso, depois deste
-- arquivo, rode supabase/rollback/058_rollback.sql.
-- Não toca cerebro_leitor_select nem convite_*. Não toca veiculo_renavam (066): a policy
-- perfil_select dela é da 066 e continua; ela NÃO entra no modo "qualquer logado".
--
-- IDEMPOTENTE: pode rodar 2x. APLICAÇÃO: SQL Editor, o arquivo inteiro (uma transação).


-- 1. POLICIES ──────────────────────────────────────────────────────────────────

do $$
declare
  -- tabela · forma antiga: 'all_auth' | 'all_public' | 'select:<nome da policy>'
  cfg constant text[][] := array[
    ['veiculos',                      'all_auth'],
    ['custos_estoque_detalhado',      'all_auth'],
    ['veiculos_origem_cache',         'select:authenticated_select'],
    ['cautelar',                      'all_auth'],
    ['fipe_batch',                    'all_auth'],
    ['preco_alvo',                    'all_auth'],
    ['reprecificacao_sugerida',       'all_auth'],
    ['veiculos_flags',                'all_auth'],
    ['vendas',                        'all_auth'],
    ['custos_detalhados',             'all_auth'],
    ['vendedores',                    'all_auth'],
    ['estoque_snapshots',             'all_auth'],
    ['fipe_cache',                    'all_auth'],
    ['lojas',                         'all_auth'],
    ['sync_log',                      'select:authenticated_read_sync_log'],
    ['kpi_snapshots',                 'all_auth'],
    ['chat_messages',                 'all_auth'],
    ['markup_piloto_debug',           'select:authenticated_read_markup_piloto_debug'],
    ['repasses',                      'all_auth'],
    ['repasse_documentos',            'all_auth'],
    ['repasse_fotos',                 'all_auth'],
    ['repasse_gastos',                'all_auth'],
    ['repasse_interessados',          'all_auth'],
    ['repasse_precificacao_sugerida', 'all_auth'],
    ['leads',                         'all_auth'],
    ['lead_interesses',               'all_auth'],
    ['mesa_rodada',                   'all_public'],
    ['mesa_rodada_item',              'all_public'],
    ['mesa_upload',                   'all_public'],
    ['mesa_decisao',                  'all_public'],
    ['mesa_conferencia',              'all_public'],
    ['mesa_conferencia_item',         'all_public'],
    -- 060 (relatórios salvos): volta ao modo "logado" que a 060 cria quando roda antes da 059
    ['relatorio_salvo',               'all_auth'],
    ['relatorio_carro',               'all_auth'],
    ['relatorio_valor',               'all_auth'],
    ['relatorio_visita',              'all_auth'],
    ['aa_avaliacao',                  'all_auth'],
    ['aa_avaliacao_import',           'all_auth'],
    ['relatorio_salvo_evento',        'select:authenticated_select'],
    ['relatorio_carro_evento',        'select:authenticated_select'],
    ['relatorio_valor_evento',        'select:authenticated_select'],
    ['estoque_estado',                'select:authenticated_select'],
    ['estoque_evento',                'select:authenticated_select'],
    ['estoque_diff_execucao',         'select:authenticated_select'],
    ['sugestoes_preco',               'all_auth']
  ];
  i      int;
  t      text;
  forma  text;
  nome   text;
  q      constant text := '(select auth.uid()) is not null';
begin
  for i in 1 .. array_length(cfg, 1) loop
    t := cfg[i][1];
    forma := cfg[i][2];

    if to_regclass(format('public.%I', t)) is null then
      raise notice '059_rollback: tabela % não existe — ignorada', t;
      continue;
    end if;

    execute format('drop policy if exists perfil_select on public.%I', t);
    execute format('drop policy if exists perfil_admin_insert on public.%I', t);
    execute format('drop policy if exists perfil_admin_update on public.%I', t);
    execute format('drop policy if exists perfil_admin_delete on public.%I', t);

    if forma like 'select:%' then
      nome := substr(forma, 8);
      execute format('drop policy if exists %I on public.%I', nome, t);
      execute format('create policy %I on public.%I for select to authenticated using (%s)', nome, t, q);
    else
      execute format('drop policy if exists authenticated_all_access on public.%I', t);
      execute format('create policy authenticated_all_access on public.%I for all to %s using (%s) with check (%s)',
                     t, case forma when 'all_public' then 'public' else 'authenticated' end, q, q);
    end if;
  end loop;
end
$$;


-- 2. VIEW veiculos_atual (forma da 052) ──────────────────────────────────────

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
 where v.snapshot_id = (
         select s.id
           from public.estoque_snapshots s
          where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
          order by s.id desc
          limit 1
       );


-- 3. FUNÇÕES: corpo original (pg_get_functiondef de 10/12/2026), sem a guarda ─────

CREATE OR REPLACE FUNCTION public.fila_disparo_whatsapp(p_limite integer DEFAULT 30)
 RETURNS TABLE(lead_id bigint, nome text, telefone_whatsapp text, tipo text, repasse_id bigint, modelo_carro text, qtd_views_carro integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

-- marcar_lead_contatado (original)
CREATE OR REPLACE FUNCTION public.marcar_lead_contatado(p_lead_id bigint, p_tipo text, p_repasse_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_interesses_marcados INTEGER := 0;
  v_status_rows         INTEGER := 0;
  v_hoje                DATE    := public.hoje_brasilia();
BEGIN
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


-- 3b. admin_salvar_perfil volta ao corpo da 058 (sem o upper() do vendedor_codigo). Os
-- códigos já gravados em maiúsculas ficam como estão (é o formato certo do NBS).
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
  v_codigo      text := nullif(btrim(coalesce(p_vendedor_codigo, '')), '');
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

-- 3c. helper da 059 sai (as policies que o usavam já foram trocadas na seção 1)
drop function if exists public.auth_custos_visiveis();


-- 4. IMPORTADORES: EXECUTE de volta para PUBLIC e anon SÓ sem a 063 ─────────────
-- Condicional à 063 (espelha supabase/rollback/063_rollback.sql §3, que faz o inverso):
-- a 063 tira o anon de toda tabela de public fora de convite_*. Se o anon ainda tem grant
-- em alguma dessas tabelas, a 063 NÃO está aplicada e o ACL original volta. Se não tem, a
-- 063 está no ar e devolver EXECUTE a PUBLIC/anon reabriria o que ela fechou.

do $$
declare
  f text;
  v_063 boolean := not exists (
    select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and c.relname not like 'convite\_%'
       and exists (select 1 from aclexplode(c.relacl) a where a.grantee = 'anon'::regrole)
  );
begin
  if v_063 then
    raise notice '059_rollback: 063 está aplicada (anon sem grant em tabelas de public fora de convite_*) — importadores ficam SEM PUBLIC/anon (estado da 063)';
  else
    foreach f in array array[
      'public.importar_interessados_repasse(bigint,jsonb)',
      'public.importar_interesses_repasse(bigint,jsonb)',
      'public.importar_repasse_auto_avaliar(jsonb)'
    ] loop
      if to_regprocedure(f) is not null then
        execute format('grant execute on function %s to public, anon', f);
      end if;
    end loop;
  end if;
end
$$;


-- 5. VERIFICAÇÃO ───────────────────────────────────────────────────────────────

do $$
declare
  v_novas integer;
  v_all   integer;
begin
  select count(*) into v_novas from pg_policies
   where schemaname = 'public' and policyname like 'perfil\_%'
     and tablename not in ('perfis', 'veiculo_renavam');  -- da 058 e da 066: não são da 059
  select count(*) into v_all from pg_policies
   where schemaname = 'public' and policyname = 'authenticated_all_access';
  if v_novas > 0 then
    raise exception '059_rollback: ainda há % policies perfil_*', v_novas;
  end if;
  -- com a 063 no ar, o rollback não pode ter reaberto nada para anon
  if not exists (select 1
                   from pg_class c
                   join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname not like 'convite\_%'
                    and exists (select 1 from aclexplode(c.relacl) a where a.grantee = 'anon'::regrole))
     and (has_function_privilege('anon', 'public.importar_interessados_repasse(bigint,jsonb)', 'EXECUTE')
          or has_function_privilege('anon', 'public.importar_interesses_repasse(bigint,jsonb)', 'EXECUTE')
          or has_function_privilege('anon', 'public.importar_repasse_auto_avaliar(jsonb)', 'EXECUTE')) then
    raise exception '059_rollback: a 063 está no ar e um importador ficou executável por anon';
  end if;
  raise notice '059_rollback OK: % authenticated_all_access (esperado 35 no remoto em 18/12/2026: 29 TO authenticated + 6 mesa_* TO public)', v_all;
end
$$;
-- FIM CÓPIA ROLLBACK 059 (2)

do $$
declare
  v_lista text;
  v_admin uuid;
  v_va    bigint;
  v_vd    bigint;
begin
  perform ensaio_059.ok('R1 policies de public idênticas às de antes da 059',
    ensaio_059.fp_policies() = ensaio_059.v('pol_fp'),
    format('authenticated_all_access: %s (antes %s); perfil_* fora de perfis: %s',
      (select count(*) from pg_policies where schemaname = 'public' and policyname = 'authenticated_all_access'),
      ensaio_059.v('n_aaa'),
      (select count(*) from pg_policies where schemaname = 'public' and policyname like 'perfil\_%' and tablename <> 'perfis')));
  if to_regclass('public.veiculo_renavam') is not null then
    perform ensaio_059.ok('R1b veiculo_renavam (066) segue só admin depois do rollback',
      not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam'
                    and policyname <> 'perfil_select')
      and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam'
                    and policyname = 'perfil_select' and qual like '%auth_is_admin()%'), '');
  end if;
  perform ensaio_059.ok('R2 funções de public idênticas (corpo, ACL, search_path)',
    ensaio_059.fp_funcoes() = ensaio_059.v('fn_fp'), 'fila_disparo_whatsapp e marcar_lead_contatado sem a guarda; importadores com o ACL de antes');
  perform ensaio_059.ok('R3 veiculos_atual: colunas, opções, grants e definição de antes',
    ensaio_059.va_cols() = ensaio_059.v('va_cols')
    and (select coalesce(reloptions::text, '') from pg_class where oid = 'public.veiculos_atual'::regclass) = ensaio_059.v('va_opts')
    and (select coalesce(relacl::text, '') from pg_class where oid = 'public.veiculos_atual'::regclass) = ensaio_059.v('va_acl')
    and md5(pg_get_viewdef('public.veiculos_atual'::regclass)) = ensaio_059.v('va_def'), '');
  perform ensaio_059.ok('R4 grants de tabela iguais aos de antes (fora TRUNCATE)',
    ensaio_059.fp_acl_sem_truncate() = ensaio_059.v('acl_fp'), '');

  select string_agg(c.relname, ', ') into v_lista
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not like 'convite\_%'
     and has_table_privilege('authenticated', c.oid, 'TRUNCATE');
  perform ensaio_059.ok('R5 rollback NÃO devolve TRUNCATE a authenticated (de propósito)', v_lista is null, coalesce(v_lista, 'nenhuma'));

  perform ensaio_059.ok('R6 rollback não reabre anon (063 intacta)',
    ensaio_059.anon_grants() = ensaio_059.v('anon_n')::bigint
    and not has_function_privilege('anon', 'public.importar_repasse_auto_avaliar(jsonb)', 'EXECUTE')
    and not has_table_privilege('anon', 'public.veiculos_atual', 'SELECT'),
    format('grants anon/PUBLIC fora de convite_*: antes %s, depois %s', ensaio_059.v('anon_n'), ensaio_059.anon_grants()));

  perform ensaio_059.ok('R7 cérebro intacto depois do rollback',
    (select count(*) from pg_policies where policyname = 'cerebro_leitor_select')::text = ensaio_059.v('cer_total_antes')
    and (not exists (select 1 from pg_roles where rolname = 'cerebro_leitor')
         or has_table_privilege('cerebro_leitor', 'public.veiculos_atual', 'SELECT')),
    format('%s cerebro_leitor_select', (select count(*) from pg_policies where policyname = 'cerebro_leitor_select')));

  -- admin depois do rollback (modo "qualquer logado")
  v_admin := ensaio_059.v('admin_id')::uuid;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v_va from public.veiculos_atual;
  select count(*) into v_vd from public.vendas;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform ensaio_059.ok('R8 admin lê tudo depois do rollback',
    v_va::text = ensaio_059.v('n_va') and v_vd = ensaio_059.b('vendas'),
    format('veiculos_atual %s/%s, vendas %s/%s', v_va, ensaio_059.v('n_va'), v_vd, ensaio_059.b('vendas')));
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
