-- Navesa Mesa — ENSAIO da 060 (relatórios salvos + AA + diff do estoque)
--
-- O QUE FAZ: aplica a 060 DUAS VEZES dentro de uma transação (prova de idempotência),
-- impersona o admin e um 2º admin FICTÍCIO, testa relatório (criar, editar com trava,
-- privado, lixeira e purga), células (trava otimista, histórico por trigger), carros
-- (incluir/ocultar/desfazer), visita, o diff do estoque (semeadura, idempotência, custo,
-- mudou de pátio/loja, saída, volta, sync parcial, FIPE), o import do AA e o acesso (anon,
-- cérebro e, com a 059 aplicada, um vendedor fictício). No fim DESFAZ TUDO.
--
-- COMO RODAR
--   1. SQL Editor → New query → cole ESTE ARQUIVO INTEIRO → Run (sem selecionar trecho).
--      O editor manda o script como UMA consulta = UMA transação.
--   2. O resultado aparece como ERRO, de propósito: a última instrução levanta uma exceção
--      com o relatório ("ENSAIO 060 — RESULTADO ..."). A exceção é o rollback de tudo.
--      Procure FALHOU. ATENÇÃO = conferir; INFO = contexto.
--   3. Se aparecer outro erro antes do relatório, nada foi gravado (a transação inteira cai).
--      Mande o erro para a Dara.
--
-- FUNCIONA NOS DOIS MOMENTOS: antes da 059 (modo "logado") e depois (modo "perfil": o 2º
-- admin fictício é cadastrado com admin_salvar_perfil e um vendedor fictício da loja 71 tem
-- de ver 0 linhas). Pode rodar com a 060 já aplicada.
--
-- MEXE (SÓ DENTRO DA TRANSAÇÃO) EM DADO REAL: soma R$ 850 em custo_revisoes de 1 carro, muda
-- pátio/loja de outro, apaga e recoloca esse carro e 25% do estoque atual (sync parcial) e
-- soma R$ 1.000 na FIPE de 1 carro. Usuários fictícios em auth.users
-- (ensaio-060-*@exemplo.invalid). Tudo volta no rollback final; os triggers de veiculos
-- (veiculos_origem_cache) disparam e também são desfeitos.
--
-- SEQUÊNCIAS NÃO VOLTAM COM O ROLLBACK (normal do Postgres): ids podem pular. Inofensivo.
--
-- As seções "INÍCIO CÓPIA 060 … FIM CÓPIA 060" (B1 e B2) são cópias literais de
-- supabase/migrations/060_relatorios_salvos.sql. Se a 060 mudar, refazer as duas cópias.


-- ═════════════════════════════════════════════════════════════════════════════
-- A. PREPARAÇÃO (como postgres)
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('ensaio.txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('ensaio.txid', true), '') <> txid_current()::text then
    raise exception 'ENSAIO 060 ABORTADO: o editor não está rodando o script como uma transação única. Nada foi criado.';
  end if;
end
$$;

drop schema if exists ensaio_060 cascade;
create schema ensaio_060;

create table ensaio_060.ctx (chave text primary key, valor text);
create table ensaio_060.resultado (
  n       serial primary key,
  teste   text,
  status  text,       -- PASSOU | FALHOU | ATENÇÃO | INFO
  detalhe text
);

create function ensaio_060.v(p_chave text) returns text
language sql stable as $$ select valor from ensaio_060.ctx where chave = p_chave $$;

create function ensaio_060.ok(p_teste text, p_cond boolean, p_detalhe text) returns void
language sql as $$
  insert into ensaio_060.resultado (teste, status, detalhe)
  values (p_teste, case when coalesce(p_cond, false) then 'PASSOU' else 'FALHOU' end, p_detalhe)
$$;

create function ensaio_060.reg(p_teste text, p_status text, p_detalhe text) returns void
language sql as $$
  insert into ensaio_060.resultado (teste, status, detalhe) values (p_teste, p_status, p_detalhe)
$$;

-- Fotografia do catálogo da 060, OBJETO POR OBJETO (compara a 1ª e a 2ª aplicação e diz
-- exatamente o que mudou). ACL é comparada como CONJUNTO (grantee, grantor, privilégio):
-- a ordem dos itens dentro do aclitem[] não muda permissão nenhuma e depende do histórico
-- de GRANT/REVOKE; a ordem crua é registrada à parte só como INFO.
create table ensaio_060.cat (
  passo      int  not null,
  categoria  text not null,
  objeto     text not null,
  assinatura text,
  primary key (passo, categoria, objeto)
);

create function ensaio_060.acl_conjunto(p_acl aclitem[]) returns text
language sql stable as $$
  select coalesce(string_agg(format('%s>%s:%s%s',
           case when e.grantee = 0 then 'PUBLIC' else e.grantee::regrole::text end,
           e.grantor::regrole::text, e.privilege_type, case when e.is_grantable then '*' else '' end),
           ',' order by 1), '<null>')
    from aclexplode(p_acl) e
$$;

create function ensaio_060.fotografar(p_passo int) returns void
language plpgsql as $$
declare
  c_tabs constant text[] := array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import', 'estoque_estado', 'estoque_evento', 'estoque_diff_execucao',
    'aa_avaliacao_vigente'];
begin
  delete from ensaio_060.cat where passo = p_passo;

  insert into ensaio_060.cat
  -- tabelas/view: tipo, RLS, comentário, ACL (conjunto) e ACL crua (ordem)
  select p_passo, 'relacao', c.relname,
         c.relkind::text || ' rls=' || c.relrowsecurity::text || ' force=' || c.relforcerowsecurity::text
           || ' opts=' || coalesce(c.reloptions::text, '') || ' coment=' || coalesce(md5(obj_description(c.oid, 'pg_class')), '')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = any (c_tabs)
  union all
  select p_passo, 'acl_tabela', c.relname, ensaio_060.acl_conjunto(c.relacl)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = any (c_tabs)
  union all
  select p_passo, 'acl_tabela_ordem', c.relname, coalesce(c.relacl::text, '<null>')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = any (c_tabs)
  -- colunas (tipo, not null, default, gerada, ACL de coluna)
  union all
  select p_passo, 'coluna', c.relname || '.' || a.attname,
         format_type(a.atttypid, a.atttypmod) || ' nn=' || a.attnotnull::text || ' gen=' || a.attgenerated::text
           || ' id=' || a.attidentity::text || ' def=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
           || ' acl=' || ensaio_060.acl_conjunto(a.attacl)
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where n.nspname = 'public' and c.relname = any (c_tabs) and a.attnum > 0 and not a.attisdropped
  -- constraints
  union all
  select p_passo, 'constraint', c.relname || '.' || k.conname, pg_get_constraintdef(k.oid)
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = any (c_tabs)
  -- policies
  union all
  select p_passo, 'policy', tablename || '.' || policyname,
         permissive || ' ' || cmd || ' ' || roles::text || ' using=' || coalesce(qual, '')
           || ' check=' || coalesce(with_check, '')
    from pg_policies where schemaname = 'public' and tablename = any (c_tabs)
  -- triggers
  union all
  select p_passo, 'trigger', c.relname || '.' || tg.tgname, pg_get_triggerdef(tg.oid) || ' en=' || tg.tgenabled::text
    from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not tg.tgisinternal and n.nspname = 'public' and c.relname = any (c_tabs)
  -- índices
  union all
  select p_passo, 'indice', indexname, indexdef
    from pg_indexes where schemaname = 'public' and tablename = any (c_tabs)
  -- funções: corpo (inclui SECURITY/SET/volatilidade), comentário, ACL (conjunto) e ACL crua
  union all
  select p_passo, 'funcao', p.oid::regprocedure::text,
         md5(pg_get_functiondef(p.oid)) || ' coment=' || coalesce(md5(obj_description(p.oid, 'pg_proc')), '')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and (p.proname like 'relatorio\_%' or p.proname in ('estoque_registrar_diff', 'aa_importar_avaliacoes', 'aa_status_norm'))
  union all
  select p_passo, 'acl_funcao', p.oid::regprocedure::text, ensaio_060.acl_conjunto(p.proacl)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and (p.proname like 'relatorio\_%' or p.proname in ('estoque_registrar_diff', 'aa_importar_avaliacoes', 'aa_status_norm'))
  union all
  select p_passo, 'acl_funcao_ordem', p.oid::regprocedure::text, coalesce(p.proacl::text, '<null>')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and (p.proname like 'relatorio\_%' or p.proname in ('estoque_registrar_diff', 'aa_importar_avaliacoes', 'aa_status_norm'))
  -- publication (Realtime)
  union all
  select p_passo, 'publication', pubname || ':' || schemaname || '.' || tablename, coalesce(attnames::text, '')
    from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = any (c_tabs);
end
$$;

-- Diferenças entre os passos 1 e 2 (uma linha por objeto que mudou/sumiu/apareceu).
-- p_ordem = true: só as categorias *_ordem (ordem crua do ACL); false: todas as outras.
create function ensaio_060.diferencas(p_ordem boolean) returns text
language sql stable as $$
  select string_agg(format('%s %s: %s → %s', coalesce(a.categoria, b.categoria), coalesce(a.objeto, b.objeto),
                           coalesce(left(a.assinatura, 400), '<ausente>'), coalesce(left(b.assinatura, 400), '<ausente>')),
                    E'\n' order by 1)
    from (select * from ensaio_060.cat where passo = 1) a
    full join (select * from ensaio_060.cat where passo = 2) b
      on b.categoria = a.categoria and b.objeto = a.objeto
   where a.assinatura is distinct from b.assinatura
     and (coalesce(a.categoria, b.categoria) like '%\_ordem') = p_ordem
$$;

grant usage on schema ensaio_060 to authenticated, anon;
grant select, insert on all tables in schema ensaio_060 to authenticated, anon;
grant usage on all sequences in schema ensaio_060 to authenticated, anon;
grant execute on all functions in schema ensaio_060 to authenticated, anon;

-- contexto: admin, carros de teste, usuários fictícios
do $$
declare
  v_admin  uuid;
  v_b      uuid;
  v_x      record;
  v_y      record;
  v_n      integer;
begin
  if to_regclass('public.perfis') is not null then
    select user_id into v_admin from public.perfis where papel = 'admin' and ativo order by criado_em limit 1;
  end if;
  if v_admin is null then
    select id into v_admin from auth.users where deleted_at is null order by created_at limit 1;
  end if;
  if v_admin is null then
    raise exception 'ENSAIO 060: nenhum usuário em auth.users para impersonar';
  end if;

  select count(*) into v_n from public.veiculos_atual;
  if v_n < 20 then
    raise exception 'ENSAIO 060: só % carro(s) no estoque atual — ensaio precisa de pelo menos 20', v_n;
  end if;

  select id, chassi, placa, patio, cod_empresa into v_x
    from public.veiculos_atual
   where patio = 'AEROPORTO' and placa ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'
   order by chassi limit 1;
  select id, chassi, placa, patio, cod_empresa into v_y
    from public.veiculos_atual
   where chassi <> v_x.chassi and placa is not null
   order by chassi limit 1;
  if v_x.chassi is null or v_y.chassi is null then
    raise exception 'ENSAIO 060: não achei 2 carros de teste (X no pátio AEROPORTO com placa sem hífen)';
  end if;

  -- 2º usuário fictício (vira o "2º admin")
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, is_sso_user, is_anonymous)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ensaio-060-admin2@exemplo.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
          now(), now(), false, false)
  returning id into v_b;
  if to_regprocedure('public.admin_salvar_perfil(text,text,text,text,integer[])') is not null then
    perform public.admin_salvar_perfil('ensaio-060-admin2@exemplo.invalid', 'admin', 'Admin 2 (ensaio 060)');
  end if;

  insert into ensaio_060.ctx values
    ('admin_id', v_admin::text),
    ('b_id', v_b::text),
    ('x_id', v_x.id::text), ('x_chassi', v_x.chassi), ('x_placa', v_x.placa),
    ('y_id', v_y.id::text), ('y_chassi', v_y.chassi), ('y_patio', coalesce(v_y.patio, '')),
    ('y_loja', coalesce(v_y.cod_empresa::text, '')),
    ('n_estoque', v_n::text),
    ('ja_aplicada', (to_regclass('public.relatorio_salvo') is not null)::text);

  perform ensaio_060.reg('A0', 'INFO',
    format('carro X = %s (%s, AEROPORTO); carro Y = %s (%s, loja %s); %s carros no estoque; 060 já aplicada antes = %s',
           v_x.chassi, v_x.placa, v_y.chassi, v_y.patio, v_y.cod_empresa, v_n, ensaio_060.v('ja_aplicada')));
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- B1. INÍCIO CÓPIA 060 (supabase/migrations/060_relatorios_salvos.sql) — 1ª aplicação
-- ═════════════════════════════════════════════════════════════════════════════

-- Navesa Mesa — 060: Relatórios salvos (planilhas vivas) + AA + diff global do estoque
--
-- Base: docs/arquitetura/relatorios-salvos.md (Aria, rev. 2, 10/12/2026) §2, §6, §7, §8
-- + decisões do Marcos de 11/12/2026:
--   1 menu "Relatórios" próprio · 2 modo padrão automático (segue filtro) · 3 ocultar carro
--   que entrou pelo filtro (vai para "Saíram" com autor; valores preservados) · 4 relatório
--   visível para os outros admins por padrão, opção PRIVADO · 5 avisos por coluna na v1
--   (front, guardados na definição) · 6 destaque "desde a minha última visita" (1ª abertura:
--   00:00 de ontem) → relatorio_visita · 7 excluir = LIXEIRA 30 dias (excluido_em/por) ·
--   8 Custo real/Valoriza/Custo total sem Forplan AA/NBS = colunas do catálogo (front) ·
--   9 import AA na Fatia 1 · 10 FIPE só confirmada · 12 filtros salváveis (front).
--   Defaults: número não aceita negativo; valores são POR RELATÓRIO; qualquer admin edita,
--   exclui e restaura; 2ª admin com acesso total.
--   Regra AA (validada 22/22 + REU0G14): custo real = "Valor avaliado", valoriza = "Valor
--   Top Dealer"; por placa, UTILIZADO > REPASSE > AGUARDANDO MESA (a mais recente dentro do
--   status); só AVALIADO/DESATIVADO/outros = não confiável → NBS com selo. Sem corte de data.
--
-- O QUE CRIA
--   Relatórios  relatorio_salvo (+ _evento)   definição jsonb, versão, privado, lixeira
--               relatorio_carro (+ _evento)   incluir/ocultar à mão
--               relatorio_valor (+ _evento)   célula preenchível (relatorio, chassi, coluna)
--               relatorio_visita              corte "desde a minha última visita"
--   AA          aa_avaliacao · aa_avaliacao_import · view aa_avaliacao_vigente
--   Estoque     estoque_estado · estoque_evento · estoque_diff_execucao (estoque INTEIRO)
--   RPCs        relatorio_salvar · relatorio_excluir · relatorio_restaurar
--   (INVOKER)   relatorio_definir_carro · relatorio_salvar_valor · relatorio_marcar_visita
--               aa_importar_avaliacoes
--   DEFINER     estoque_registrar_diff · relatorio_purgar_lixeira · 3 triggers de log
--   Aux         relatorio_corte_padrao() · aa_status_norm(text)
--   Realtime    relatorio_valor, relatorio_carro, relatorio_salvo, estoque_diff_execucao
--
-- A ORDEM DAS COLUNAS e os rótulos vivem em relatorio_salvo.definicao (jsonb, gravada pela
-- tela). Não há seed: o "Pátio Aeroporto" é criado pela tela (Q2), com Loja em 1º e Placa
-- em 2º (decisão do Marcos; ver doc §5).
--
-- ACESSO — escolhe o ramo sozinho, para 059→060 e 060→059 darem o MESMO estado:
--   • 059 NÃO aplicada → authenticated_all_access (tabelas com escrita) ou
--     authenticated_select (só leitura), TO authenticated, (select auth.uid()) is not null.
--   • 059 aplicada (auth_is_admin() existe E mesa_rodada tem perfil_select) → perfil_select
--     + perfil_admin_insert/update/delete = (select public.auth_is_admin()) (só admin).
--   A lista só-admin da 059 (branch feat/acesso-por-perfil) tem estas 12 tabelas com os
--   mesmos nomes de policy antiga; o rollback da 059 também.
--   • Em AMBOS os modos, policies RESTRICTIVE (a 059 não as toca):
--       relatorio_privado   privado só aparece para quem criou (relatório e tudo dele)
--       relatorio_visita_propria  cada um grava só a própria visita
--     O cerebro_leitor (sem JWT) lê tudo, inclusive privados (é o agente do Marcos).
--   Logs, estado do estoque e execuções: authenticated só LÊ; escrita por trigger/função
--   DEFINER. cerebro_leitor: SELECT em tudo; escrita e EXECUTE nunca.
--
-- SECURITY DEFINER só em 5 funções (o resto é INVOKER e passa pelo RLS):
--   relatorio_trg_salvo_log · relatorio_trg_carro_log · relatorio_trg_valor_log
--       gravam o histórico (authenticated não tem INSERT nos logs → não forja)
--   estoque_registrar_diff     lê veiculos/fipe_batch/aa e escreve estado/eventos
--   relatorio_purgar_lixeira   apaga de vez relatórios na lixeira há > 30 dias
--   Ambas as duas últimas: guarda interna (auth_exigir_admin() quando a 058 existe), sem
--   parâmetro de dado. Todas com search_path = public, pg_temp e nomes qualificados.
--
-- VOLUME (banco free, 101 MB): índices só os que a tela usa. Estimativa doc §2.8.
--
-- IDEMPOTENTE: if not exists / create or replace / drop ... if exists. Rodar 2x = mesmo
-- estado (o ensaio aplica 2x e compara o catálogo).
--
-- APLICAÇÃO: SQL Editor, arquivo inteiro (uma transação). Antes: supabase/ensaios/060_ensaio.sql
-- com 0 FALHOU. Rollback: supabase/rollback/060_rollback.sql. Não depende da 058/059.
-- Depende da 057 (mesa_rodada, só para detectar o modo) e da 040/052 (veiculos_atual com as
-- 8 categorias). Requer gen_random_uuid (nativo PG 13+).


-- ═════════════════════════════════════════════════════════════════════════════
-- 0. TRAVA DE TRANSAÇÃO ÚNICA
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('navesa.m060_txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('navesa.m060_txid', true), '') <> txid_current()::text then
    raise exception '060 ABORTADA: o script não está rodando como uma transação única (rode o arquivo inteiro de uma vez)';
  end if;
  if to_regclass('public.veiculos_atual') is null or to_regclass('public.fipe_batch') is null then
    raise exception '060 ABORTADA: veiculos_atual/fipe_batch não existem';
  end if;
  -- o WIP anterior (patio_*) nunca foi aplicado; se tiver sido, pare e chame a Dara
  if to_regclass('public.patio_valor') is not null or to_regclass('public.patio_estado') is not null then
    raise exception '060 ABORTADA: existem tabelas patio_* (WIP antigo) — remova-as antes';
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. RELATÓRIOS
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 1.1 relatorio_salvo ─────────────────────────────────────────────────────────
-- definicao (validada por zod no client e por relatorio_validar_definicao no banco):
--   { schemaVersion: 1, modo: "automatico"|"fixo", filtros: {...},
--     colunas: [ {tipo:"catalogo", key, ...} | {tipo:"preenchivel", id: uuid, label,
--                 formato:"moeda"|"numero"|"texto", arquivada?, avisos?: [...] } ],
--     ordenacao?, totais? }
-- Nunca DELETE pelo app: excluir = lixeira (excluido_em). Purga física > 30 dias.
create table if not exists public.relatorio_salvo (
  id                  uuid          primary key default gen_random_uuid(),
  nome                text          not null,
  fonte               text          not null default 'estoque',
  definicao           jsonb         not null,
  privado             boolean       not null default false,
  versao              integer       not null default 1,
  chave_idempotencia  uuid,
  excluido_em         timestamptz,
  excluido_por        uuid,
  criado_em           timestamptz   not null default now(),
  criado_por          uuid          default auth.uid(),
  atualizado_em       timestamptz   not null default now(),
  atualizado_por      uuid          default auth.uid(),
  constraint relatorio_salvo_nome_ck check (char_length(btrim(nome)) between 1 and 120),
  constraint relatorio_salvo_fonte_ck check (fonte in ('estoque')),
  constraint relatorio_salvo_definicao_ck check (
    jsonb_typeof(definicao) = 'object' and jsonb_typeof(definicao -> 'colunas') = 'array'),
  constraint relatorio_salvo_versao_ck check (versao >= 1),
  constraint relatorio_salvo_chave_uk unique (chave_idempotencia)
);

-- nome único entre os que não estão na lixeira
create unique index if not exists relatorio_salvo_nome_uk
  on public.relatorio_salvo (lower(btrim(nome))) where excluido_em is null;

comment on table public.relatorio_salvo is
  'Relatórios salvos (060): definição (filtros + colunas do catálogo + preenchíveis) por nome. '
  'privado = só quem criou vê. excluido_em = lixeira (purga após 30 dias).';

-- ── 1.2 relatorio_salvo_evento: histórico da definição ──────────────────────────
create table if not exists public.relatorio_salvo_evento (
  id            bigint generated always as identity primary key,
  relatorio_id  uuid          not null references public.relatorio_salvo (id) on delete cascade,
  tipo          text          not null,
  versao        integer,
  antes         jsonb,
  depois        jsonb,
  criado_em     timestamptz   not null default now(),
  criado_por    uuid,
  constraint relatorio_salvo_evento_tipo_ck check (tipo in ('criado', 'editado', 'excluido', 'restaurado'))
);

create index if not exists relatorio_salvo_evento_rel_idx
  on public.relatorio_salvo_evento (relatorio_id, id desc);

-- ── 1.3 relatorio_carro: inclusões e ocultações à mão ──────────────────────────
create table if not exists public.relatorio_carro (
  relatorio_id    uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi          text          not null,
  acao            text          not null,
  placa           text,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  atualizado_em   timestamptz   not null default now(),
  atualizado_por  uuid          default auth.uid(),
  constraint relatorio_carro_pkey primary key (relatorio_id, chassi),
  constraint relatorio_carro_acao_ck check (acao in ('incluir', 'ocultar')),
  constraint relatorio_carro_chassi_ck check (char_length(btrim(chassi)) between 1 and 40)
);

create table if not exists public.relatorio_carro_evento (
  id            bigint generated always as identity primary key,
  relatorio_id  uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi        text          not null,
  placa         text,
  acao_antes    text,
  acao_depois   text,
  criado_em     timestamptz   not null default now(),
  criado_por    uuid
);

-- "Saíram"/"ocultado por X em DD/MM" e reconstrução por data
create index if not exists relatorio_carro_evento_rel_idx
  on public.relatorio_carro_evento (relatorio_id, chassi, id desc);

-- ── 1.4 relatorio_valor: célula preenchível ─────────────────────────────────────
-- Uma linha por (relatório, chassi, coluna). NULL = célula apagada (a linha fica).
-- A PK cobre "todas as células do relatório" (prefixo relatorio_id).
create table if not exists public.relatorio_valor (
  relatorio_id    uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi          text          not null,
  coluna_id       uuid          not null,
  valor_num       numeric(12,2),
  valor_texto     text,
  versao          integer       not null default 1,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  atualizado_em   timestamptz   not null default now(),
  atualizado_por  uuid          default auth.uid(),
  constraint relatorio_valor_pkey primary key (relatorio_id, chassi, coluna_id),
  constraint relatorio_valor_chassi_ck check (char_length(btrim(chassi)) between 1 and 40),
  constraint relatorio_valor_num_ck check (valor_num is null or valor_num >= 0),
  constraint relatorio_valor_texto_ck check (valor_texto is null or char_length(valor_texto) <= 1000),
  constraint relatorio_valor_um_tipo_ck check (valor_num is null or valor_texto is null),
  constraint relatorio_valor_versao_ck check (versao >= 1)
);

create table if not exists public.relatorio_valor_evento (
  id            bigint generated always as identity primary key,
  relatorio_id  uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi        text          not null,
  coluna_id     uuid          not null,
  coluna_label  text,
  placa         text,
  antes_num     numeric(12,2),
  depois_num    numeric(12,2),
  antes_texto   text,
  depois_texto  text,
  origem        text          not null,
  criado_em     timestamptz   not null default now(),
  criado_por    uuid,
  constraint relatorio_valor_evento_origem_ck check (origem in ('tela', 'sql'))
);

create index if not exists relatorio_valor_evento_celula_idx
  on public.relatorio_valor_evento (relatorio_id, chassi, coluna_id, id desc);
create index if not exists relatorio_valor_evento_criado_idx
  on public.relatorio_valor_evento (relatorio_id, criado_em);

-- ── 1.5 relatorio_visita: corte "desde a minha última visita" ──────────────────
-- visto_em = início da visita atual; visto_anterior_em = início da visita anterior.
-- Reabrir em até 30 min é a MESMA visita (recarregar a página não apaga o destaque).
create table if not exists public.relatorio_visita (
  relatorio_id       uuid          not null references public.relatorio_salvo (id) on delete cascade,
  user_id            uuid          not null default auth.uid(),
  visto_em           timestamptz   not null default now(),
  visto_anterior_em  timestamptz,
  constraint relatorio_visita_pkey primary key (relatorio_id, user_id)
);


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. AUTO AVALIAR
-- ═════════════════════════════════════════════════════════════════════════════

create table if not exists public.aa_avaliacao_import (
  id              bigint generated always as identity primary key,
  arquivo_nome    text,
  arquivo_sha256  text          not null,
  linhas_lidas    integer       not null default 0,
  inseridas       integer       not null default 0,
  atualizadas     integer       not null default 0,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  constraint aa_avaliacao_import_sha_uk unique (arquivo_sha256),
  constraint aa_avaliacao_import_sha_ck check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  constraint aa_avaliacao_import_nome_ck check (arquivo_nome is null or char_length(arquivo_nome) <= 255)
);

-- Só as 6 colunas do relatório do AA (nada de cliente/CPF). aa_id = coluna ID (numérico,
-- 9 dígitos nos 22.863 registros reais de 2026).
create table if not exists public.aa_avaliacao (
  aa_id             bigint        primary key,
  data_avaliacao    timestamptz,
  status            text          not null,
  placa             text,
  placa_norm        text          generated always as (regexp_replace(upper(coalesce(placa, '')), '[^A-Z0-9]', '', 'g')) stored,
  valor_avaliado    numeric(12,2),
  valor_top_dealer  numeric(12,2),
  import_id         bigint        references public.aa_avaliacao_import (id),
  atualizado_em     timestamptz   not null default now(),
  constraint aa_avaliacao_status_ck check (char_length(status) between 1 and 60),
  constraint aa_avaliacao_placa_ck check (placa is null or char_length(placa) <= 20),
  constraint aa_avaliacao_valores_ck check (
    (valor_avaliado is null or valor_avaliado >= 0) and (valor_top_dealer is null or valor_top_dealer >= 0))
);

create index if not exists aa_avaliacao_placa_idx
  on public.aa_avaliacao (placa_norm, data_avaliacao desc);


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. DIFF GLOBAL DO ESTOQUE
-- ═════════════════════════════════════════════════════════════════════════════

-- Último estado BRUTO visto por chassi (estoque inteiro, todas as lojas/pátios).
create table if not exists public.estoque_estado (
  chassi                 text          primary key,
  no_estoque             boolean       not null default true,
  placa                  text,
  cod_empresa            integer,
  patio                  text,
  modelo                 text,
  valor_aquisicao        numeric(12,2),
  valoriza               numeric(12,2),
  custo_total            numeric(12,2),
  custo_revisoes         numeric(12,2),
  custo_forplan          numeric(12,2),
  custo_holdback         numeric(12,2),
  custo_acessorios       numeric(12,2),
  custo_adm              numeric(12,2),
  custo_impostos         numeric(12,2),
  custo_comissoes        numeric(12,2),
  custo_despesas_gerais  numeric(12,2),
  preco_venda            numeric(12,2),
  fipe_confirmada        numeric(12,2),
  aa_id                  bigint,
  aa_valor_avaliado      numeric(12,2),
  aa_valor_top_dealer    numeric(12,2),
  entrou_em              timestamptz,
  saiu_em                timestamptz,
  voltou_em              timestamptz,
  atualizado_em          timestamptz   not null default now()
);

comment on table public.estoque_estado is
  'Diff do estoque (060): último estado bruto por chassi (NBS, FIPE confirmada, AA confiável). '
  'Escrito só por estoque_registrar_diff. entrou_em NULL = já estava no estoque na semeadura.';

create table if not exists public.estoque_diff_execucao (
  id                 bigint generated always as identity primary key,
  origem             text          not null,
  iniciado_em        timestamptz   not null default now(),
  concluido_em       timestamptz,
  snapshot_id        bigint,
  linhas_estoque     integer       not null default 0,
  linhas_estado      integer       not null default 0,
  eventos            integer       not null default 0,
  semeadura          boolean       not null default false,
  saidas_suprimidas  boolean       not null default false,
  alerta             text,
  criado_por         uuid          default auth.uid(),
  constraint estoque_diff_execucao_origem_ck check (origem in ('nbs', 'fipe', 'aa', 'cron', 'manual'))
);

create table if not exists public.estoque_evento (
  id            bigint generated always as identity primary key,
  execucao_id   bigint        not null references public.estoque_diff_execucao (id),
  chassi        text          not null,
  placa         text,
  tipo          text          not null,
  campo         text,
  antes         numeric(12,2),
  depois        numeric(12,2),
  antes_texto   text,
  depois_texto  text,
  origem        text          not null,
  criado_em     timestamptz   not null default now(),
  constraint estoque_evento_tipo_ck check (tipo in ('entrou', 'saiu', 'mudou_patio', 'mudou_loja', 'campo')),
  constraint estoque_evento_campo_ck check (
    (tipo = 'campo') = (campo is not null)
    and (campo is null or campo in (
      'valor_aquisicao', 'valoriza', 'custo_total',
      'custo_revisoes', 'custo_forplan', 'custo_holdback', 'custo_acessorios', 'custo_adm',
      'custo_impostos', 'custo_comissoes', 'custo_despesas_gerais', 'preco_venda',
      'fipe', 'aa_valor_avaliado', 'aa_valor_top_dealer'))),
  constraint estoque_evento_origem_ck check (origem in ('nbs', 'fipe', 'aa'))
);

create index if not exists estoque_evento_criado_idx on public.estoque_evento (criado_em);
create index if not exists estoque_evento_chassi_idx on public.estoque_evento (chassi, id desc);


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. FUNÇÕES AUXILIARES
-- ═════════════════════════════════════════════════════════════════════════════

-- Status do AA normalizado: maiúsculo, sem acento, espaços colapsados; vazio → NULL.
create or replace function public.aa_status_norm(p text)
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select nullif(
    regexp_replace(
      upper(btrim(translate(coalesce(p, ''),
        'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
        'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'))),
      '\s+', ' ', 'g'),
    '')
$$;

-- Corte padrão do destaque (1ª abertura): 00:00 de ONTEM em Brasília.
create or replace function public.relatorio_corte_padrao()
returns timestamptz
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select (((now() at time zone 'America/Sao_Paulo')::date - 1)::timestamp) at time zone 'America/Sao_Paulo'
$$;

-- Guarda das funções DEFINER chamadas pelo sync/admin (sem a 058: logado, service_role ou
-- postgres — hoje só os admins têm login).
create or replace function public.relatorio_exigir_admin()
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if to_regprocedure('public.auth_exigir_admin()') is not null then
    execute 'select public.auth_exigir_admin()';
    return;
  end if;
  if auth.uid() is not null
     or coalesce(v_claims ->> 'role', '') = 'service_role'
     or session_user::text in ('postgres', 'supabase_admin') then
    return;
  end if;
  raise exception 'sem permissão: ação restrita ao administrador' using errcode = '42501';
end;
$$;

-- Valida a forma da definição. p_antes (edição): toda coluna preenchível que existia
-- continua existindo (remover = arquivada:true) e não troca texto ↔ número.
create or replace function public.relatorio_validar_definicao(p_def jsonb, p_antes jsonb default null)
returns void
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ruim  integer;
  v_falta text;
begin
  if p_def is null or jsonb_typeof(p_def) <> 'object' then
    raise exception 'definição deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p_def -> 'colunas') is distinct from 'array' or jsonb_array_length(p_def -> 'colunas') = 0 then
    raise exception 'definição sem colunas' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(p_def ->> 'modo', 'automatico') not in ('automatico', 'fixo') then
    raise exception 'modo inválido (%)', p_def ->> 'modo' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_array_length(p_def -> 'colunas') > 60 then
    raise exception 'definição com mais de 60 colunas' using errcode = 'invalid_parameter_value';
  end if;

  select count(*) into v_ruim
    from jsonb_array_elements(p_def -> 'colunas') c
   where jsonb_typeof(c) <> 'object'
      or coalesce(c ->> 'tipo', '') not in ('catalogo', 'preenchivel')
      or (c ->> 'tipo' = 'catalogo' and coalesce(c ->> 'key', '') = '')
      or (c ->> 'tipo' = 'preenchivel' and (
            coalesce(c ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            or char_length(btrim(coalesce(c ->> 'label', ''))) not between 1 and 80
            or coalesce(c ->> 'formato', '') not in ('moeda', 'numero', 'texto')));
  if v_ruim > 0 then
    raise exception 'definição: % coluna(s) inválida(s) (tipo, key, id uuid minúsculo, label 1–80, formato)', v_ruim
      using errcode = 'invalid_parameter_value';
  end if;

  select count(*) - count(distinct c ->> 'id') into v_ruim
    from jsonb_array_elements(p_def -> 'colunas') c
   where c ->> 'tipo' = 'preenchivel';
  if v_ruim > 0 then
    raise exception 'definição: id de coluna preenchível repetido' using errcode = 'invalid_parameter_value';
  end if;

  if p_antes is not null then
    select string_agg(a ->> 'label', ', ') into v_falta
      from jsonb_array_elements(coalesce(p_antes -> 'colunas', '[]'::jsonb)) a
     where a ->> 'tipo' = 'preenchivel'
       and not exists (
         select 1 from jsonb_array_elements(p_def -> 'colunas') n
          where n ->> 'tipo' = 'preenchivel' and n ->> 'id' = a ->> 'id'
            and ((n ->> 'formato' = 'texto') = (a ->> 'formato' = 'texto')));
    if v_falta is not null then
      raise exception 'definição: coluna(s) preenchível(is) removida(s) ou com tipo trocado (texto ↔ número): %. Use arquivada:true.', v_falta
        using errcode = 'invalid_parameter_value';
    end if;
  end if;
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. TRIGGERS: versão/autoria, histórico e guardas
--    TRUNCATE pula triggers de linha: revogado na seção 10.
--    DELETE físico só pela purga da lixeira (flag local navesa.relatorio_purga = on).
-- ═════════════════════════════════════════════════════════════════════════════

-- Bloqueio genérico (append-only), com exceção da purga
create or replace function public.relatorio_trg_bloqueia()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('navesa.relatorio_purga', true), '') = 'on' then
    return old;
  end if;
  raise exception '%: % não é permitido (registro imutável)', tg_table_name, tg_op
    using errcode = 'check_violation';
end;
$$;

-- relatorio_salvo BEFORE: versão e autoria; nada mudou → linha não é tocada.
create or replace function public.relatorio_trg_salvo_antes()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.versao         := 1;
    new.criado_em      := now();
    new.criado_por     := auth.uid();
    new.atualizado_em  := now();
    new.atualizado_por := auth.uid();
    new.excluido_em    := null;
    new.excluido_por   := null;
    return new;
  end if;
  if new.id is distinct from old.id or new.criado_por is distinct from old.criado_por
     or new.criado_em is distinct from old.criado_em or new.fonte is distinct from old.fonte then
    raise exception 'relatorio_salvo: id/fonte/autor de criação não mudam' using errcode = 'check_violation';
  end if;
  if (new.nome, new.definicao, new.privado, new.excluido_em)
     is not distinct from (old.nome, old.definicao, old.privado, old.excluido_em) then
    return null;
  end if;
  new.versao         := old.versao + 1;
  new.atualizado_em  := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;

-- relatorio_salvo AFTER: histórico da definição (DEFINER: authenticated não grava no log)
create or replace function public.relatorio_trg_salvo_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tipo text;
begin
  if tg_op = 'INSERT' then
    v_tipo := 'criado';
  elsif old.excluido_em is null and new.excluido_em is not null then
    v_tipo := 'excluido';
  elsif old.excluido_em is not null and new.excluido_em is null then
    v_tipo := 'restaurado';
  else
    v_tipo := 'editado';
  end if;

  insert into public.relatorio_salvo_evento (relatorio_id, tipo, versao, antes, depois, criado_por)
  values (new.id, v_tipo, new.versao,
          case when tg_op = 'UPDATE'
               then jsonb_build_object('nome', old.nome, 'privado', old.privado, 'definicao', old.definicao) end,
          jsonb_build_object('nome', new.nome, 'privado', new.privado, 'definicao', new.definicao),
          coalesce(new.atualizado_por, new.criado_por));
  return null;
end;
$$;

-- relatorio_carro BEFORE: autoria
create or replace function public.relatorio_trg_carro_antes()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.criado_em      := now();
    new.criado_por     := auth.uid();
    new.atualizado_em  := now();
    new.atualizado_por := auth.uid();
    return new;
  end if;
  if new.relatorio_id is distinct from old.relatorio_id or new.chassi is distinct from old.chassi then
    raise exception 'relatorio_carro: relatório/chassi não mudam' using errcode = 'check_violation';
  end if;
  if new.acao is not distinct from old.acao then
    return null;
  end if;
  new.criado_em      := old.criado_em;
  new.criado_por     := old.criado_por;
  new.atualizado_em  := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;

-- relatorio_carro AFTER (insert/update/delete): histórico. Na purga, não registra.
create or replace function public.relatorio_trg_carro_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('navesa.relatorio_purga', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'DELETE' then
    insert into public.relatorio_carro_evento (relatorio_id, chassi, placa, acao_antes, acao_depois, criado_por)
    values (old.relatorio_id, old.chassi, old.placa, old.acao, null, auth.uid());
  else
    insert into public.relatorio_carro_evento (relatorio_id, chassi, placa, acao_antes, acao_depois, criado_por)
    values (new.relatorio_id, new.chassi, new.placa,
            case when tg_op = 'UPDATE' then old.acao end, new.acao, new.atualizado_por);
  end if;
  return null;
end;
$$;

-- relatorio_valor BEFORE: versão/autoria (UPDATE direto na tabela também versiona)
create or replace function public.relatorio_trg_valor_antes()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.versao         := 1;
    new.criado_em      := now();
    new.criado_por     := auth.uid();
    new.atualizado_em  := now();
    new.atualizado_por := auth.uid();
    return new;
  end if;
  if (new.relatorio_id, new.chassi, new.coluna_id) is distinct from (old.relatorio_id, old.chassi, old.coluna_id) then
    raise exception 'relatorio_valor: relatório/chassi/coluna de uma célula não mudam' using errcode = 'check_violation';
  end if;
  if (new.valor_num, new.valor_texto) is not distinct from (old.valor_num, old.valor_texto) then
    return null;
  end if;
  new.versao         := old.versao + 1;
  new.criado_em      := old.criado_em;
  new.criado_por     := old.criado_por;
  new.atualizado_em  := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;

-- relatorio_valor AFTER: histórico com rótulo da coluna e placa do momento.
-- Contexto da RPC via set_config local 'navesa.relatorio_ctx' (origem, placa);
-- sem contexto (SQL Editor, UPDATE direto) → origem 'sql'.
create or replace function public.relatorio_trg_valor_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx    jsonb := coalesce(nullif(current_setting('navesa.relatorio_ctx', true), '')::jsonb, '{}'::jsonb);
  v_origem text  := case when v_ctx ->> 'origem' = 'tela' then 'tela' else 'sql' end;
  v_placa  text;
  v_label  text;
begin
  if tg_op = 'INSERT' and new.valor_num is null and new.valor_texto is null then
    return null;
  end if;

  select c ->> 'label' into v_label
    from public.relatorio_salvo r,
         jsonb_array_elements(r.definicao -> 'colunas') c
   where r.id = new.relatorio_id and c ->> 'id' = new.coluna_id::text
   limit 1;

  v_placa := coalesce(nullif(btrim(v_ctx ->> 'placa'), ''),
                      (select e.placa from public.estoque_estado e where e.chassi = new.chassi));

  insert into public.relatorio_valor_evento
    (relatorio_id, chassi, coluna_id, coluna_label, placa,
     antes_num, depois_num, antes_texto, depois_texto, origem, criado_por)
  values
    (new.relatorio_id, new.chassi, new.coluna_id, v_label, v_placa,
     case when tg_op = 'UPDATE' then old.valor_num end, new.valor_num,
     case when tg_op = 'UPDATE' then old.valor_texto end, new.valor_texto,
     v_origem, new.atualizado_por);
  return null;
end;
$$;

drop trigger if exists relatorio_salvo_antes on public.relatorio_salvo;
create trigger relatorio_salvo_antes before insert or update on public.relatorio_salvo
  for each row execute function public.relatorio_trg_salvo_antes();
drop trigger if exists relatorio_salvo_log on public.relatorio_salvo;
create trigger relatorio_salvo_log after insert or update on public.relatorio_salvo
  for each row execute function public.relatorio_trg_salvo_log();
drop trigger if exists relatorio_salvo_sem_delete on public.relatorio_salvo;
create trigger relatorio_salvo_sem_delete before delete on public.relatorio_salvo
  for each row execute function public.relatorio_trg_bloqueia();

drop trigger if exists relatorio_carro_antes on public.relatorio_carro;
create trigger relatorio_carro_antes before insert or update on public.relatorio_carro
  for each row execute function public.relatorio_trg_carro_antes();
drop trigger if exists relatorio_carro_log on public.relatorio_carro;
create trigger relatorio_carro_log after insert or update or delete on public.relatorio_carro
  for each row execute function public.relatorio_trg_carro_log();

drop trigger if exists relatorio_valor_antes on public.relatorio_valor;
create trigger relatorio_valor_antes before insert or update on public.relatorio_valor
  for each row execute function public.relatorio_trg_valor_antes();
drop trigger if exists relatorio_valor_log on public.relatorio_valor;
create trigger relatorio_valor_log after insert or update on public.relatorio_valor
  for each row execute function public.relatorio_trg_valor_log();
drop trigger if exists relatorio_valor_sem_delete on public.relatorio_valor;
create trigger relatorio_valor_sem_delete before delete on public.relatorio_valor
  for each row execute function public.relatorio_trg_bloqueia();

drop trigger if exists relatorio_salvo_evento_imutavel on public.relatorio_salvo_evento;
create trigger relatorio_salvo_evento_imutavel before update or delete on public.relatorio_salvo_evento
  for each row execute function public.relatorio_trg_bloqueia();
drop trigger if exists relatorio_carro_evento_imutavel on public.relatorio_carro_evento;
create trigger relatorio_carro_evento_imutavel before update or delete on public.relatorio_carro_evento
  for each row execute function public.relatorio_trg_bloqueia();
drop trigger if exists relatorio_valor_evento_imutavel on public.relatorio_valor_evento;
create trigger relatorio_valor_evento_imutavel before update or delete on public.relatorio_valor_evento
  for each row execute function public.relatorio_trg_bloqueia();
drop trigger if exists estoque_evento_imutavel on public.estoque_evento;
create trigger estoque_evento_imutavel before update or delete on public.estoque_evento
  for each row execute function public.relatorio_trg_bloqueia();


-- ═════════════════════════════════════════════════════════════════════════════
-- 6. VIEW aa_avaliacao_vigente (security_invoker)
-- ═════════════════════════════════════════════════════════════════════════════
-- UMA avaliação por placa_norm: UTILIZADO(1) > REPASSE(2) > AGUARDANDO MESA(3) > outro(9);
-- dentro da prioridade a data mais recente; empate, maior aa_id. confiavel = status nos 3.
-- FONTE ÚNICA da escolha: o diff usa esta view; a tela deve ler dela (ou espelhar a regra em
-- src/lib/aa/escolher-avaliacao.ts com teste de paridade).
create or replace view public.aa_avaliacao_vigente
with (security_invoker = on) as
select distinct on (a.placa_norm)
       a.placa_norm,
       a.placa,
       a.aa_id,
       a.data_avaliacao,
       a.status,
       a.valor_avaliado,
       a.valor_top_dealer,
       (a.status in ('UTILIZADO', 'REPASSE', 'AGUARDANDO MESA')) as confiavel,
       a.import_id,
       a.atualizado_em
  from public.aa_avaliacao a
 where a.placa_norm <> ''
 order by a.placa_norm,
          case a.status when 'UTILIZADO' then 1
                        when 'REPASSE' then 2
                        when 'AGUARDANDO MESA' then 3
                        else 9 end,
          a.data_avaliacao desc nulls last,
          a.aa_id desc;


-- ═════════════════════════════════════════════════════════════════════════════
-- 7. RPCs DE RELATÓRIO (SECURITY INVOKER: o RLS faz a guarda)
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 7.1 relatorio_salvar ──────────────────────────────────────────────────────
-- Criar:  p = { chave_idempotencia: uuid, nome, definicao, privado? }
--         chave já usada → devolve o existente (criado = false).
-- Editar: p = { id, versao_esperada, nome?, definicao?, privado? } (ausente = mantém)
-- Retorno: { status: ok|sem_mudanca|conflito, criado?: bool, relatorio: {linha} }
--   conflito = outra pessoa salvou antes (versão diferente): nada gravado.
-- Só quem criou pode tornar privado (a policy restritiva também barra).
create or replace function public.relatorio_salvar(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id      uuid;
  v_chave   uuid;
  v_atual   public.relatorio_salvo%rowtype;
  v_nova    public.relatorio_salvo%rowtype;
  v_nome    text;
  v_def     jsonb;
  v_priv    boolean;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'relatorio_salvar: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_id := nullif(p ->> 'id', '')::uuid;

  -- Criar
  if v_id is null then
    v_chave := nullif(p ->> 'chave_idempotencia', '')::uuid;
    if v_chave is null then
      raise exception 'relatorio_salvar: chave_idempotencia obrigatória' using errcode = 'invalid_parameter_value';
    end if;
    select * into v_atual from public.relatorio_salvo where chave_idempotencia = v_chave;
    if found then
      return jsonb_build_object('status', 'ok', 'criado', false, 'relatorio', to_jsonb(v_atual));
    end if;

    v_nome := btrim(coalesce(p ->> 'nome', ''));
    v_def  := p -> 'definicao';
    v_priv := coalesce((p ->> 'privado')::boolean, false);
    perform public.relatorio_validar_definicao(v_def, null);

    insert into public.relatorio_salvo (nome, fonte, definicao, privado, chave_idempotencia)
    values (v_nome, coalesce(nullif(p ->> 'fonte', ''), 'estoque'), v_def, v_priv, v_chave)
    returning * into v_nova;
    return jsonb_build_object('status', 'ok', 'criado', true, 'relatorio', to_jsonb(v_nova));
  end if;

  -- Editar
  select * into v_atual from public.relatorio_salvo where id = v_id for update;
  if not found then
    raise exception 'relatorio_salvar: relatório não encontrado' using errcode = 'no_data_found';
  end if;
  if v_atual.excluido_em is not null then
    raise exception 'relatorio_salvar: relatório está na lixeira (restaure antes)' using errcode = 'check_violation';
  end if;

  v_nome := coalesce(nullif(btrim(coalesce(p ->> 'nome', '')), ''), v_atual.nome);
  v_def  := coalesce(p -> 'definicao', v_atual.definicao);
  v_priv := coalesce((p ->> 'privado')::boolean, v_atual.privado);

  if (v_nome, v_def, v_priv) is not distinct from (v_atual.nome, v_atual.definicao, v_atual.privado) then
    return jsonb_build_object('status', 'sem_mudanca', 'relatorio', to_jsonb(v_atual));
  end if;
  if nullif(p ->> 'versao_esperada', '')::integer is distinct from v_atual.versao then
    return jsonb_build_object('status', 'conflito', 'relatorio', to_jsonb(v_atual));
  end if;
  if v_priv and not v_atual.privado and v_atual.criado_por is distinct from auth.uid() then
    raise exception 'relatorio_salvar: só quem criou o relatório pode torná-lo privado' using errcode = '42501';
  end if;
  perform public.relatorio_validar_definicao(v_def, v_atual.definicao);

  update public.relatorio_salvo
     set nome = v_nome, definicao = v_def, privado = v_priv
   where id = v_id
  returning * into v_nova;
  if v_nova.id is null then
    raise exception 'relatorio_salvar: sem permissão para alterar' using errcode = '42501';
  end if;
  return jsonb_build_object('status', 'ok', 'relatorio', to_jsonb(v_nova));
end;
$$;

-- ── 7.2 lixeira ─────────────────────────────────────────────────────────────────
create or replace function public.relatorio_excluir(p_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v public.relatorio_salvo%rowtype;
begin
  update public.relatorio_salvo
     set excluido_em = now(), excluido_por = auth.uid()
   where id = p_id and excluido_em is null
  returning * into v;
  if v.id is null then
    select * into v from public.relatorio_salvo where id = p_id;
    if not found then
      raise exception 'relatorio_excluir: relatório não encontrado' using errcode = 'no_data_found';
    end if;
  end if;
  return jsonb_build_object('status', 'ok', 'relatorio', to_jsonb(v));
end;
$$;

create or replace function public.relatorio_restaurar(p_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v public.relatorio_salvo%rowtype;
begin
  select * into v from public.relatorio_salvo where id = p_id for update;
  if not found then
    raise exception 'relatorio_restaurar: relatório não encontrado (ou já apagado de vez)' using errcode = 'no_data_found';
  end if;
  if v.excluido_em is null then
    return jsonb_build_object('status', 'sem_mudanca', 'relatorio', to_jsonb(v));
  end if;
  if exists (select 1 from public.relatorio_salvo o
              where o.excluido_em is null and o.id <> v.id and lower(btrim(o.nome)) = lower(btrim(v.nome))) then
    raise exception 'relatorio_restaurar: já existe outro relatório chamado "%" (renomeie o outro antes)', v.nome
      using errcode = 'unique_violation';
  end if;
  update public.relatorio_salvo set excluido_em = null, excluido_por = null
   where id = p_id
  returning * into v;
  return jsonb_build_object('status', 'ok', 'relatorio', to_jsonb(v));
end;
$$;

-- ── 7.3 relatorio_definir_carro ─────────────────────────────────────────────────
-- p_acao: 'incluir' | 'ocultar' | NULL (desfazer = apaga a marcação). 'incluir' exige o
-- chassi no estoque atual (v1). Ocultar mantém os valores (o carro vai para "Saíram").
create or replace function public.relatorio_definir_carro(
  p_relatorio_id uuid,
  p_chassi       text,
  p_acao         text,
  p_placa        text default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_chassi text := nullif(btrim(coalesce(p_chassi, '')), '');
  v_placa  text := nullif(btrim(coalesce(p_placa, '')), '');
  v_rel    public.relatorio_salvo%rowtype;
  v_linha  public.relatorio_carro%rowtype;
begin
  if v_chassi is null or char_length(v_chassi) > 40 then
    raise exception 'relatorio_definir_carro: chassi inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_acao is not null and p_acao not in ('incluir', 'ocultar') then
    raise exception 'relatorio_definir_carro: ação inválida (%)', p_acao using errcode = 'invalid_parameter_value';
  end if;

  select * into v_rel from public.relatorio_salvo where id = p_relatorio_id;
  if not found then
    raise exception 'relatorio_definir_carro: relatório não encontrado' using errcode = 'no_data_found';
  end if;
  if v_rel.excluido_em is not null then
    raise exception 'relatorio_definir_carro: relatório está na lixeira' using errcode = 'check_violation';
  end if;

  if p_acao is null then
    delete from public.relatorio_carro where relatorio_id = p_relatorio_id and chassi = v_chassi;
    return jsonb_build_object('status', 'ok', 'carro', null);
  end if;

  if p_acao = 'incluir' then
    select coalesce(v_placa, v.placa) into v_placa
      from public.veiculos_atual v where v.chassi = v_chassi limit 1;
    if not found then
      raise exception 'relatorio_definir_carro: carro não está no estoque' using errcode = 'check_violation';
    end if;
  end if;

  insert into public.relatorio_carro as c (relatorio_id, chassi, acao, placa)
  values (p_relatorio_id, v_chassi, p_acao, v_placa)
  on conflict (relatorio_id, chassi) do update
     set acao = excluded.acao, placa = coalesce(excluded.placa, c.placa)
  returning * into v_linha;

  if v_linha.chassi is null then   -- mesma ação de antes (trigger não tocou a linha)
    select * into v_linha from public.relatorio_carro where relatorio_id = p_relatorio_id and chassi = v_chassi;
  end if;
  return jsonb_build_object('status', 'ok', 'carro', to_jsonb(v_linha));
end;
$$;

-- ── 7.4 relatorio_salvar_valor (trava otimista por célula) ─────────────────────
-- p_versao_esperada = versão que a tela tinha (0/NULL = célula nova). Retorno:
--   { status: ok | sem_mudanca | conflito, celula: {linha} | null }
--   sem_mudanca: valor igual ao atual (mesmo com versão divergente): nada gravado
--   conflito:    versão diferente: NADA gravado; celula = valor atual, quem e quando
-- A coluna tem de existir na definição como preenchível NÃO arquivada; formato texto
-- grava valor_texto, moeda/numero gravam valor_num (>= 0, arredondado ao centavo).
create or replace function public.relatorio_salvar_valor(
  p_relatorio_id     uuid,
  p_chassi           text,
  p_coluna_id        uuid,
  p_valor_num        numeric,
  p_valor_texto      text,
  p_versao_esperada  integer,
  p_placa            text default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_chassi  text := nullif(btrim(coalesce(p_chassi, '')), '');
  v_rel     public.relatorio_salvo%rowtype;
  v_col     jsonb;
  v_num     numeric(12,2);
  v_txt     text;
  v_atual   public.relatorio_valor%rowtype;
  v_nova    public.relatorio_valor%rowtype;
  v_ctx     text;
begin
  if v_chassi is null or char_length(v_chassi) > 40 then
    raise exception 'relatorio_salvar_valor: chassi inválido' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_rel from public.relatorio_salvo where id = p_relatorio_id;
  if not found then
    raise exception 'relatorio_salvar_valor: relatório não encontrado' using errcode = 'no_data_found';
  end if;
  if v_rel.excluido_em is not null then
    raise exception 'relatorio_salvar_valor: relatório está na lixeira' using errcode = 'check_violation';
  end if;

  select c into v_col
    from jsonb_array_elements(v_rel.definicao -> 'colunas') c
   where c ->> 'tipo' = 'preenchivel' and c ->> 'id' = p_coluna_id::text
   limit 1;
  if v_col is null then
    raise exception 'relatorio_salvar_valor: coluna não existe neste relatório' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce((v_col ->> 'arquivada')::boolean, false) then
    raise exception 'relatorio_salvar_valor: a coluna "%" foi removida do relatório', v_col ->> 'label'
      using errcode = 'check_violation';
  end if;

  if v_col ->> 'formato' = 'texto' then
    if p_valor_num is not null then
      raise exception 'relatorio_salvar_valor: "%" aceita só texto', v_col ->> 'label' using errcode = 'invalid_parameter_value';
    end if;
    v_txt := nullif(btrim(coalesce(p_valor_texto, '')), '');
    if v_txt is not null and char_length(v_txt) > 1000 then
      raise exception 'relatorio_salvar_valor: texto passa de 1000 caracteres' using errcode = 'invalid_parameter_value';
    end if;
  else
    if nullif(btrim(coalesce(p_valor_texto, '')), '') is not null then
      raise exception 'relatorio_salvar_valor: "%" aceita só número', v_col ->> 'label' using errcode = 'invalid_parameter_value';
    end if;
    if p_valor_num is not null and p_valor_num < 0 then
      raise exception 'relatorio_salvar_valor: valor negativo' using errcode = 'invalid_parameter_value';
    end if;
    v_num := round(p_valor_num, 2);
  end if;

  v_ctx := jsonb_build_object('origem', 'tela', 'placa', nullif(btrim(coalesce(p_placa, '')), ''))::text;

  select * into v_atual
    from public.relatorio_valor
   where relatorio_id = p_relatorio_id and chassi = v_chassi and coluna_id = p_coluna_id
   for update;

  if not found then
    if v_num is null and v_txt is null then
      return jsonb_build_object('status', 'sem_mudanca', 'celula', null);
    end if;
    if coalesce(p_versao_esperada, 0) <> 0 then
      return jsonb_build_object('status', 'conflito', 'celula', null);
    end if;

    perform set_config('navesa.relatorio_ctx', v_ctx, true);
    insert into public.relatorio_valor (relatorio_id, chassi, coluna_id, valor_num, valor_texto)
    values (p_relatorio_id, v_chassi, p_coluna_id, v_num, v_txt)
    on conflict (relatorio_id, chassi, coluna_id) do nothing
    returning * into v_nova;
    perform set_config('navesa.relatorio_ctx', '', true);

    if v_nova.chassi is null then
      -- a outra pessoa criou a mesma célula no mesmo instante
      select * into v_atual
        from public.relatorio_valor
       where relatorio_id = p_relatorio_id and chassi = v_chassi and coluna_id = p_coluna_id
       for update;
      return jsonb_build_object(
        'status', case when (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt)
                       then 'sem_mudanca' else 'conflito' end,
        'celula', to_jsonb(v_atual));
    end if;
    return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
  end if;

  if (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt) then
    return jsonb_build_object('status', 'sem_mudanca', 'celula', to_jsonb(v_atual));
  end if;
  if p_versao_esperada is distinct from v_atual.versao then
    return jsonb_build_object('status', 'conflito', 'celula', to_jsonb(v_atual));
  end if;

  perform set_config('navesa.relatorio_ctx', v_ctx, true);
  update public.relatorio_valor
     set valor_num = v_num, valor_texto = v_txt
   where relatorio_id = p_relatorio_id and chassi = v_chassi and coluna_id = p_coluna_id
  returning * into v_nova;
  perform set_config('navesa.relatorio_ctx', '', true);

  if v_nova.chassi is null then
    raise exception 'relatorio_salvar_valor: sem permissão para alterar a célula' using errcode = '42501';
  end if;
  return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
end;
$$;

-- ── 7.5 relatorio_marcar_visita ─────────────────────────────────────────────────
-- Chamar ao abrir o relatório. Retorna { corte, visto_em, primeira }:
--   corte = início da visita ANTERIOR (ou 00:00 de ontem na 1ª abertura).
--   Reabrir em até 30 min = mesma visita (o corte não anda).
create or replace function public.relatorio_marcar_visita(p_relatorio_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v     public.relatorio_visita%rowtype;
begin
  if v_uid is null then
    raise exception 'relatorio_marcar_visita: precisa de login' using errcode = '42501';
  end if;
  if not exists (select 1 from public.relatorio_salvo where id = p_relatorio_id) then
    raise exception 'relatorio_marcar_visita: relatório não encontrado' using errcode = 'no_data_found';
  end if;

  select * into v from public.relatorio_visita
   where relatorio_id = p_relatorio_id and user_id = v_uid for update;

  if not found then
    insert into public.relatorio_visita (relatorio_id, user_id, visto_em, visto_anterior_em)
    values (p_relatorio_id, v_uid, now(), null)
    on conflict (relatorio_id, user_id) do nothing;
    return jsonb_build_object('corte', public.relatorio_corte_padrao(), 'visto_em', now(), 'primeira', true);
  end if;

  if v.visto_em < now() - interval '30 minutes' then
    update public.relatorio_visita
       set visto_anterior_em = v.visto_em, visto_em = now()
     where relatorio_id = p_relatorio_id and user_id = v_uid
    returning * into v;
  end if;

  return jsonb_build_object(
    'corte',    coalesce(v.visto_anterior_em, public.relatorio_corte_padrao()),
    'visto_em', v.visto_em,
    'primeira', v.visto_anterior_em is null);
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 8. FUNÇÕES DEFINER: diff do estoque e purga da lixeira
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 8.1 estoque_registrar_diff ──────────────────────────────────────────────────
-- Compara veiculos_atual (estoque inteiro) + fipe_batch (FIPE confirmada) +
-- aa_avaliacao_vigente (AA confiável) com estoque_estado; grava eventos e atualiza o estado.
--   • 1ª execução (estado vazio): só semeia, 0 eventos.
--   • Rodar 2x seguidas: a 2ª grava 0 eventos (idempotente).
--   • Guarda de sync parcial: estoque atual < 80% dos carros "no estoque" do estado → NÃO
--     grava saídas (entradas, mudanças e campos sim) e registra alerta.
--   • Tipos: entrou · saiu · mudou_patio · mudou_loja (texto antes/depois) · campo (numérico,
--     exato ao centavo). km e dias_patio NÃO são vigiados.
--   • FIPE confirmada = isFipeConfirmado (src/lib/fipe/batch-tipos.ts): score >= 0.6,
--     plausibilidade_verificada, fipe_referencia não vazia, preco_fipe > 0.
--   • Serializado por advisory lock.
-- Quem chama: sync NBS (service_role) no fim de main(); aa_importar_avaliacoes; admin.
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
         case when f.score is not null and f.score >= 0.6
                   and f.plausibilidade_verificada
                   and coalesce(f.fipe_referencia, '') <> ''
                   and f.preco_fipe > 0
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

-- ── 8.2 relatorio_purgar_lixeira ────────────────────────────────────────────────
-- Apaga DE VEZ (com valores, carros, visitas e históricos) os relatórios na lixeira há
-- mais de 30 dias. Chamar 1x por dia (sync NBS) ou pela tela da lixeira. Retorna quantos.
create or replace function public.relatorio_purgar_lixeira()
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  perform public.relatorio_exigir_admin();
  perform set_config('navesa.relatorio_purga', 'on', true);
  delete from public.relatorio_salvo
   where excluido_em is not null and excluido_em < now() - interval '30 days';
  get diagnostics v_n = row_count;
  perform set_config('navesa.relatorio_purga', '', true);
  return v_n;
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 9. RPC aa_importar_avaliacoes (SECURITY INVOKER)
-- ═════════════════════════════════════════════════════════════════════════════
-- p = { arquivo_nome, arquivo_sha256 (hex, 64), linhas: [ { aa_id, data_avaliacao (ISO 8601),
--       status, placa, valor_avaliado, valor_top_dealer } ] }
-- Mesmo sha256 → { novo: false } sem tocar em nada. aa_id repetido no arquivo → vale a
-- ÚLTIMA ocorrência. Upsert por aa_id; linha igual não é regravada. No fim chama o diff
-- (origem 'aa'); erro no diff não desfaz o import (volta em `diff.erro`).
create or replace function public.aa_importar_avaliacoes(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_sha     text;
  v_nome    text;
  v_import  bigint;
  v_lidas   integer;
  v_dist    integer;
  v_ins     integer := 0;
  v_upd     integer := 0;
  v_ruim    integer;
  v_diff    jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'aa_importar_avaliacoes: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_sha  := lower(btrim(coalesce(p ->> 'arquivo_sha256', '')));
  v_nome := left(nullif(btrim(coalesce(p ->> 'arquivo_nome', '')), ''), 255);
  if v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'aa_importar_avaliacoes: arquivo_sha256 inválido' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p -> 'linhas') is distinct from 'array' then
    raise exception 'aa_importar_avaliacoes: linhas deve ser lista' using errcode = 'invalid_parameter_value';
  end if;
  v_lidas := jsonb_array_length(p -> 'linhas');
  if v_lidas = 0 or v_lidas > 50000 then
    raise exception 'aa_importar_avaliacoes: % linhas (esperado 1 a 50000)', v_lidas using errcode = 'invalid_parameter_value';
  end if;

  select i.id into v_import from public.aa_avaliacao_import i where i.arquivo_sha256 = v_sha;
  if found then
    return jsonb_build_object('import_id', v_import, 'novo', false);
  end if;

  select count(*) into v_ruim
    from jsonb_array_elements(p -> 'linhas') l(j)
   where jsonb_typeof(j) <> 'object'
      or coalesce(j ->> 'aa_id', '') !~ '^-?[0-9]{1,18}$'
      or public.aa_status_norm(j ->> 'status') is null;
  if v_ruim > 0 then
    raise exception 'aa_importar_avaliacoes: % linha(s) sem aa_id numérico ou sem status', v_ruim
      using errcode = 'invalid_parameter_value';
  end if;

  insert into public.aa_avaliacao_import (arquivo_nome, arquivo_sha256, linhas_lidas)
  values (v_nome, v_sha, v_lidas)
  on conflict (arquivo_sha256) do nothing
  returning id into v_import;
  if v_import is null then
    select i.id into v_import from public.aa_avaliacao_import i where i.arquivo_sha256 = v_sha;
    return jsonb_build_object('import_id', v_import, 'novo', false);
  end if;

  with src as (
    select distinct on ((j ->> 'aa_id')::bigint)
           (j ->> 'aa_id')::bigint                                               as aa_id,
           nullif(btrim(coalesce(j ->> 'data_avaliacao', '')), '')::timestamptz  as data_avaliacao,
           public.aa_status_norm(j ->> 'status')                                 as status,
           left(nullif(btrim(coalesce(j ->> 'placa', '')), ''), 20)              as placa,
           round(nullif(j ->> 'valor_avaliado', '')::numeric, 2)                 as valor_avaliado,
           round(nullif(j ->> 'valor_top_dealer', '')::numeric, 2)               as valor_top_dealer
      from jsonb_array_elements(p -> 'linhas') with ordinality as l(j, ord)
     order by (j ->> 'aa_id')::bigint, ord desc
  ),
  up as (
    insert into public.aa_avaliacao as a
      (aa_id, data_avaliacao, status, placa, valor_avaliado, valor_top_dealer, import_id, atualizado_em)
    select s.aa_id, s.data_avaliacao, s.status, s.placa, s.valor_avaliado, s.valor_top_dealer, v_import, now()
      from src s
    on conflict (aa_id) do update set
           data_avaliacao   = excluded.data_avaliacao,
           status           = excluded.status,
           placa            = excluded.placa,
           valor_avaliado   = excluded.valor_avaliado,
           valor_top_dealer = excluded.valor_top_dealer,
           import_id        = excluded.import_id,
           atualizado_em    = now()
     where (a.data_avaliacao, a.status, a.placa, a.valor_avaliado, a.valor_top_dealer)
           is distinct from
           (excluded.data_avaliacao, excluded.status, excluded.placa, excluded.valor_avaliado, excluded.valor_top_dealer)
    returning (xmax = 0) as inserida
  )
  select count(*) filter (where inserida), count(*) filter (where not inserida)
    into v_ins, v_upd
    from up;

  select count(distinct (j ->> 'aa_id')::bigint) into v_dist
    from jsonb_array_elements(p -> 'linhas') l(j);

  update public.aa_avaliacao_import set inseridas = v_ins, atualizadas = v_upd where id = v_import;

  begin
    v_diff := public.estoque_registrar_diff('aa');
  exception when others then
    v_diff := jsonb_build_object('erro', sqlerrm, 'sqlstate', sqlstate);
  end;

  return jsonb_build_object(
    'import_id',   v_import,
    'novo',        true,
    'lidas',       v_lidas,
    'distintas',   v_dist,
    'inseridas',   v_ins,
    'atualizadas', v_upd,
    'sem_mudanca', v_dist - v_ins - v_upd,
    'diff',        v_diff);
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 10. RLS (condicional à 059), GRANTS, cerebro_leitor
-- ═════════════════════════════════════════════════════════════════════════════

-- 10.1 Policies permissivas. 's' = authenticated escreve (via RPC INVOKER); 'n' = só lê.
do $$
declare
  cfg constant text[][] := array[
    ['relatorio_salvo',         's'],
    ['relatorio_carro',         's'],
    ['relatorio_valor',         's'],
    ['relatorio_visita',        's'],
    ['aa_avaliacao',            's'],
    ['aa_avaliacao_import',     's'],
    ['relatorio_salvo_evento',  'n'],
    ['relatorio_carro_evento',  'n'],
    ['relatorio_valor_evento',  'n'],
    ['estoque_estado',          'n'],
    ['estoque_evento',          'n'],
    ['estoque_diff_execucao',   'n']
  ];
  i        int;
  t        text;
  v_perfil boolean;
  v_admin  constant text := '(select public.auth_is_admin())';
  v_logado constant text := '(select auth.uid()) is not null';
begin
  v_perfil := to_regprocedure('public.auth_is_admin()') is not null
              and exists (select 1 from pg_policies
                           where schemaname = 'public' and tablename = 'mesa_rodada'
                             and policyname = 'perfil_select');
  perform set_config('navesa.m060_modo', case when v_perfil then 'perfil' else 'logado' end, true);

  for i in 1 .. array_length(cfg, 1) loop
    t := cfg[i][1];
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists authenticated_all_access on public.%I', t);
    execute format('drop policy if exists authenticated_select on public.%I', t);
    execute format('drop policy if exists perfil_select on public.%I', t);
    execute format('drop policy if exists perfil_admin_insert on public.%I', t);
    execute format('drop policy if exists perfil_admin_update on public.%I', t);
    execute format('drop policy if exists perfil_admin_delete on public.%I', t);

    if v_perfil then
      execute format('create policy perfil_select on public.%I for select to authenticated using (%s)', t, v_admin);
      if cfg[i][2] = 's' then
        execute format('create policy perfil_admin_insert on public.%I for insert to authenticated with check (%s)', t, v_admin);
        execute format('create policy perfil_admin_update on public.%I for update to authenticated using (%s) with check (%s)', t, v_admin, v_admin);
        execute format('create policy perfil_admin_delete on public.%I for delete to authenticated using (%s)', t, v_admin);
      end if;
    elsif cfg[i][2] = 's' then
      execute format('create policy authenticated_all_access on public.%I for all to authenticated using (%s) with check (%s)',
                     t, v_logado, v_logado);
    else
      execute format('create policy authenticated_select on public.%I for select to authenticated using (%s)', t, v_logado);
    end if;
  end loop;

  raise notice '060: policies no modo %',
    case when v_perfil then 'PERFIL (059 aplicada: só admin)' else 'LOGADO (059 ainda não aplicada)' end;
end
$$;

-- 10.2 Policies RESTRITIVAS (valem nos dois modos; a 059 não as toca).
--   Relatório privado: só quem criou enxerga/altera o relatório e tudo que é dele.
--   Nas tabelas filhas, o EXISTS consulta relatorio_salvo sob o RLS de quem pergunta, então
--   herda a mesma regra.
drop policy if exists relatorio_privado on public.relatorio_salvo;
create policy relatorio_privado on public.relatorio_salvo
  as restrictive for all to authenticated
  using (not privado or criado_por = (select auth.uid()))
  with check (not privado or criado_por = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['relatorio_carro', 'relatorio_valor', 'relatorio_visita',
                           'relatorio_salvo_evento', 'relatorio_carro_evento', 'relatorio_valor_evento'] loop
    execute format('drop policy if exists relatorio_privado on public.%I', t);
    execute format(
      'create policy relatorio_privado on public.%I as restrictive for all to authenticated '
      'using (exists (select 1 from public.relatorio_salvo r where r.id = relatorio_id)) '
      'with check (exists (select 1 from public.relatorio_salvo r where r.id = relatorio_id))', t);
  end loop;
end
$$;

--   Visita: cada um grava só a própria linha (ler a dos outros é permitido ao admin).
drop policy if exists relatorio_visita_propria_ins on public.relatorio_visita;
create policy relatorio_visita_propria_ins on public.relatorio_visita
  as restrictive for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists relatorio_visita_propria_upd on public.relatorio_visita;
create policy relatorio_visita_propria_upd on public.relatorio_visita
  as restrictive for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 10.3 Privilégios de tabela
do $$
declare t text;
begin
  foreach t in array array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import',
    'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'
  ] loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('revoke truncate on table public.%I from service_role', t);
    execute format('grant select on table public.%I to authenticated, service_role', t);
  end loop;
end
$$;

grant insert, update         on table public.relatorio_salvo     to authenticated;   -- sem DELETE (lixeira)
grant insert, update, delete on table public.relatorio_carro     to authenticated;   -- delete = desfazer
grant insert, update         on table public.relatorio_valor     to authenticated;   -- sem DELETE (NULL apaga)
grant insert, update         on table public.relatorio_visita    to authenticated;
grant insert, update         on table public.aa_avaliacao        to authenticated;
grant insert, update         on table public.aa_avaliacao_import to authenticated;

revoke all on table public.aa_avaliacao_vigente from public, anon;
grant select on table public.aa_avaliacao_vigente to authenticated, service_role;

-- 10.4 Funções
do $$
declare f text;
begin
  foreach f in array array[
    'public.relatorio_salvar(jsonb)',
    'public.relatorio_excluir(uuid)',
    'public.relatorio_restaurar(uuid)',
    'public.relatorio_definir_carro(uuid, text, text, text)',
    'public.relatorio_salvar_valor(uuid, text, uuid, numeric, text, integer, text)',
    'public.relatorio_marcar_visita(uuid)',
    'public.relatorio_purgar_lixeira()',
    'public.relatorio_validar_definicao(jsonb, jsonb)',
    'public.relatorio_corte_padrao()',
    'public.relatorio_exigir_admin()',
    'public.estoque_registrar_diff(text)',
    'public.aa_importar_avaliacoes(jsonb)',
    'public.aa_status_norm(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  foreach f in array array[
    'public.relatorio_trg_bloqueia()',
    'public.relatorio_trg_salvo_antes()',
    'public.relatorio_trg_salvo_log()',
    'public.relatorio_trg_carro_antes()',
    'public.relatorio_trg_carro_log()',
    'public.relatorio_trg_valor_antes()',
    'public.relatorio_trg_valor_log()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;

-- 10.5 cerebro_leitor (051): SELECT em tudo (inclusive privados); escrita/EXECUTE nunca.
do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    raise notice '060: role cerebro_leitor não existe — grants do cérebro ignorados';
    return;
  end if;

  foreach t in array array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import',
    'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'
  ] loop
    execute format('revoke all on table public.%I from cerebro_leitor', t);
    execute format('grant select on table public.%I to cerebro_leitor', t);
    execute format('drop policy if exists cerebro_leitor_select on public.%I', t);
    execute format('create policy cerebro_leitor_select on public.%I for select to cerebro_leitor using (true)', t);
  end loop;

  execute 'revoke all on table public.aa_avaliacao_vigente from cerebro_leitor';
  execute 'grant select on table public.aa_avaliacao_vigente to cerebro_leitor';

  execute 'revoke all on function public.relatorio_salvar(jsonb), public.relatorio_excluir(uuid), '
          'public.relatorio_restaurar(uuid), public.relatorio_definir_carro(uuid, text, text, text), '
          'public.relatorio_salvar_valor(uuid, text, uuid, numeric, text, integer, text), '
          'public.relatorio_marcar_visita(uuid), public.relatorio_purgar_lixeira(), '
          'public.estoque_registrar_diff(text), public.aa_importar_avaliacoes(jsonb) '
          'from cerebro_leitor';
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 11. REALTIME (postgres_changes respeita o RLS: privado e só-admin valem também aqui)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice '060: publication supabase_realtime não existe — Realtime não configurado';
    return;
  end if;
  foreach t in array array['relatorio_valor', 'relatorio_carro', 'relatorio_salvo', 'estoque_diff_execucao'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 12. VERIFICAÇÃO FINAL (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  c_tabs    constant text[] := array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import', 'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'];
  v_modo    text := current_setting('navesa.m060_modo', true);
  v_sem_rls text;
  v_pol     integer;
  v_restr   integer;
  v_esp     integer;
  v_aberta  text;
  v_definer text;
begin
  select string_agg(c.relname, ', ') into v_sem_rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = any (c_tabs) and not c.relrowsecurity;
  if v_sem_rls is not null then
    raise exception '060: RLS desligado em %', v_sem_rls;
  end if;

  select count(*) filter (where permissive = 'PERMISSIVE' and policyname <> 'cerebro_leitor_select'),
         count(*) filter (where permissive = 'RESTRICTIVE')
    into v_pol, v_restr
    from pg_policies where schemaname = 'public' and tablename = any (c_tabs);
  -- perfil: 6×4 + 6×1 = 30 · logado: 12×1 = 12 · restritivas: 7 privado + 2 visita = 9
  v_esp := case when v_modo = 'perfil' then 30 else 12 end;
  if v_pol <> v_esp or v_restr <> 9 then
    raise exception '060: % policies permissivas (esperado % no modo %) e % restritivas (esperado 9)',
      v_pol, v_esp, v_modo, v_restr;
  end if;

  select string_agg(tablename || '.' || policyname, ', ') into v_aberta
    from pg_policies
   where schemaname = 'public' and tablename = any (c_tabs)
     and ('public' = any (roles) or 'anon' = any (roles));
  if v_aberta is not null then
    raise exception '060: policy aberta para public/anon: %', v_aberta;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into v_definer
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and p.proname in ('relatorio_salvar', 'relatorio_excluir', 'relatorio_restaurar', 'relatorio_definir_carro',
                       'relatorio_salvar_valor', 'relatorio_marcar_visita', 'relatorio_purgar_lixeira',
                       'relatorio_validar_definicao', 'relatorio_corte_padrao', 'relatorio_exigir_admin',
                       'estoque_registrar_diff', 'aa_importar_avaliacoes', 'aa_status_norm',
                       'relatorio_trg_bloqueia', 'relatorio_trg_salvo_antes', 'relatorio_trg_salvo_log',
                       'relatorio_trg_carro_antes', 'relatorio_trg_carro_log', 'relatorio_trg_valor_antes',
                       'relatorio_trg_valor_log');
  if v_definer is distinct from
     'estoque_registrar_diff, relatorio_purgar_lixeira, relatorio_trg_carro_log, relatorio_trg_salvo_log, relatorio_trg_valor_log' then
    raise exception '060: funções SECURITY DEFINER inesperadas: %', v_definer;
  end if;

  if has_table_privilege('anon', 'public.relatorio_valor', 'select')
     or has_table_privilege('authenticated', 'public.relatorio_valor_evento', 'insert')
     or has_table_privilege('authenticated', 'public.estoque_evento', 'insert')
     or has_table_privilege('authenticated', 'public.estoque_estado', 'update')
     or has_table_privilege('authenticated', 'public.relatorio_salvo', 'delete')
     or has_function_privilege('anon', 'public.estoque_registrar_diff(text)', 'execute') then
    raise exception '060: grants errados (anon lê / authenticated escreve em log/estado / apaga relatório)';
  end if;

  raise notice '060 OK: modo %, % permissivas + % restritivas; Realtime em relatorio_valor/carro/salvo e estoque_diff_execucao',
    v_modo, v_pol, v_restr;
end
$$;

-- Auditoria (opcional, depois):
--   select tablename, policyname, permissive, cmd, roles, qual from pg_policies
--    where tablename like 'relatorio%' or tablename like 'estoque\_%' or tablename like 'aa\_%' order by 1, 2;
--   select public.estoque_registrar_diff('manual');   -- 1ª vez: semeadura (0 eventos)

-- ═════════════════════════════════════════════════════════════════════════════
-- B1. FIM CÓPIA 060
-- ═════════════════════════════════════════════════════════════════════════════

select ensaio_060.fotografar(1);


-- ═════════════════════════════════════════════════════════════════════════════
-- B2. INÍCIO CÓPIA 060 (supabase/migrations/060_relatorios_salvos.sql) — 2ª aplicação
-- ═════════════════════════════════════════════════════════════════════════════

-- Navesa Mesa — 060: Relatórios salvos (planilhas vivas) + AA + diff global do estoque
--
-- Base: docs/arquitetura/relatorios-salvos.md (Aria, rev. 2, 10/12/2026) §2, §6, §7, §8
-- + decisões do Marcos de 11/12/2026:
--   1 menu "Relatórios" próprio · 2 modo padrão automático (segue filtro) · 3 ocultar carro
--   que entrou pelo filtro (vai para "Saíram" com autor; valores preservados) · 4 relatório
--   visível para os outros admins por padrão, opção PRIVADO · 5 avisos por coluna na v1
--   (front, guardados na definição) · 6 destaque "desde a minha última visita" (1ª abertura:
--   00:00 de ontem) → relatorio_visita · 7 excluir = LIXEIRA 30 dias (excluido_em/por) ·
--   8 Custo real/Valoriza/Custo total sem Forplan AA/NBS = colunas do catálogo (front) ·
--   9 import AA na Fatia 1 · 10 FIPE só confirmada · 12 filtros salváveis (front).
--   Defaults: número não aceita negativo; valores são POR RELATÓRIO; qualquer admin edita,
--   exclui e restaura; 2ª admin com acesso total.
--   Regra AA (validada 22/22 + REU0G14): custo real = "Valor avaliado", valoriza = "Valor
--   Top Dealer"; por placa, UTILIZADO > REPASSE > AGUARDANDO MESA (a mais recente dentro do
--   status); só AVALIADO/DESATIVADO/outros = não confiável → NBS com selo. Sem corte de data.
--
-- O QUE CRIA
--   Relatórios  relatorio_salvo (+ _evento)   definição jsonb, versão, privado, lixeira
--               relatorio_carro (+ _evento)   incluir/ocultar à mão
--               relatorio_valor (+ _evento)   célula preenchível (relatorio, chassi, coluna)
--               relatorio_visita              corte "desde a minha última visita"
--   AA          aa_avaliacao · aa_avaliacao_import · view aa_avaliacao_vigente
--   Estoque     estoque_estado · estoque_evento · estoque_diff_execucao (estoque INTEIRO)
--   RPCs        relatorio_salvar · relatorio_excluir · relatorio_restaurar
--   (INVOKER)   relatorio_definir_carro · relatorio_salvar_valor · relatorio_marcar_visita
--               aa_importar_avaliacoes
--   DEFINER     estoque_registrar_diff · relatorio_purgar_lixeira · 3 triggers de log
--   Aux         relatorio_corte_padrao() · aa_status_norm(text)
--   Realtime    relatorio_valor, relatorio_carro, relatorio_salvo, estoque_diff_execucao
--
-- A ORDEM DAS COLUNAS e os rótulos vivem em relatorio_salvo.definicao (jsonb, gravada pela
-- tela). Não há seed: o "Pátio Aeroporto" é criado pela tela (Q2), com Loja em 1º e Placa
-- em 2º (decisão do Marcos; ver doc §5).
--
-- ACESSO — escolhe o ramo sozinho, para 059→060 e 060→059 darem o MESMO estado:
--   • 059 NÃO aplicada → authenticated_all_access (tabelas com escrita) ou
--     authenticated_select (só leitura), TO authenticated, (select auth.uid()) is not null.
--   • 059 aplicada (auth_is_admin() existe E mesa_rodada tem perfil_select) → perfil_select
--     + perfil_admin_insert/update/delete = (select public.auth_is_admin()) (só admin).
--   A lista só-admin da 059 (branch feat/acesso-por-perfil) tem estas 12 tabelas com os
--   mesmos nomes de policy antiga; o rollback da 059 também.
--   • Em AMBOS os modos, policies RESTRICTIVE (a 059 não as toca):
--       relatorio_privado   privado só aparece para quem criou (relatório e tudo dele)
--       relatorio_visita_propria  cada um grava só a própria visita
--     O cerebro_leitor (sem JWT) lê tudo, inclusive privados (é o agente do Marcos).
--   Logs, estado do estoque e execuções: authenticated só LÊ; escrita por trigger/função
--   DEFINER. cerebro_leitor: SELECT em tudo; escrita e EXECUTE nunca.
--
-- SECURITY DEFINER só em 5 funções (o resto é INVOKER e passa pelo RLS):
--   relatorio_trg_salvo_log · relatorio_trg_carro_log · relatorio_trg_valor_log
--       gravam o histórico (authenticated não tem INSERT nos logs → não forja)
--   estoque_registrar_diff     lê veiculos/fipe_batch/aa e escreve estado/eventos
--   relatorio_purgar_lixeira   apaga de vez relatórios na lixeira há > 30 dias
--   Ambas as duas últimas: guarda interna (auth_exigir_admin() quando a 058 existe), sem
--   parâmetro de dado. Todas com search_path = public, pg_temp e nomes qualificados.
--
-- VOLUME (banco free, 101 MB): índices só os que a tela usa. Estimativa doc §2.8.
--
-- IDEMPOTENTE: if not exists / create or replace / drop ... if exists. Rodar 2x = mesmo
-- estado (o ensaio aplica 2x e compara o catálogo).
--
-- APLICAÇÃO: SQL Editor, arquivo inteiro (uma transação). Antes: supabase/ensaios/060_ensaio.sql
-- com 0 FALHOU. Rollback: supabase/rollback/060_rollback.sql. Não depende da 058/059.
-- Depende da 057 (mesa_rodada, só para detectar o modo) e da 040/052 (veiculos_atual com as
-- 8 categorias). Requer gen_random_uuid (nativo PG 13+).


-- ═════════════════════════════════════════════════════════════════════════════
-- 0. TRAVA DE TRANSAÇÃO ÚNICA
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('navesa.m060_txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('navesa.m060_txid', true), '') <> txid_current()::text then
    raise exception '060 ABORTADA: o script não está rodando como uma transação única (rode o arquivo inteiro de uma vez)';
  end if;
  if to_regclass('public.veiculos_atual') is null or to_regclass('public.fipe_batch') is null then
    raise exception '060 ABORTADA: veiculos_atual/fipe_batch não existem';
  end if;
  -- o WIP anterior (patio_*) nunca foi aplicado; se tiver sido, pare e chame a Dara
  if to_regclass('public.patio_valor') is not null or to_regclass('public.patio_estado') is not null then
    raise exception '060 ABORTADA: existem tabelas patio_* (WIP antigo) — remova-as antes';
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. RELATÓRIOS
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 1.1 relatorio_salvo ─────────────────────────────────────────────────────────
-- definicao (validada por zod no client e por relatorio_validar_definicao no banco):
--   { schemaVersion: 1, modo: "automatico"|"fixo", filtros: {...},
--     colunas: [ {tipo:"catalogo", key, ...} | {tipo:"preenchivel", id: uuid, label,
--                 formato:"moeda"|"numero"|"texto", arquivada?, avisos?: [...] } ],
--     ordenacao?, totais? }
-- Nunca DELETE pelo app: excluir = lixeira (excluido_em). Purga física > 30 dias.
create table if not exists public.relatorio_salvo (
  id                  uuid          primary key default gen_random_uuid(),
  nome                text          not null,
  fonte               text          not null default 'estoque',
  definicao           jsonb         not null,
  privado             boolean       not null default false,
  versao              integer       not null default 1,
  chave_idempotencia  uuid,
  excluido_em         timestamptz,
  excluido_por        uuid,
  criado_em           timestamptz   not null default now(),
  criado_por          uuid          default auth.uid(),
  atualizado_em       timestamptz   not null default now(),
  atualizado_por      uuid          default auth.uid(),
  constraint relatorio_salvo_nome_ck check (char_length(btrim(nome)) between 1 and 120),
  constraint relatorio_salvo_fonte_ck check (fonte in ('estoque')),
  constraint relatorio_salvo_definicao_ck check (
    jsonb_typeof(definicao) = 'object' and jsonb_typeof(definicao -> 'colunas') = 'array'),
  constraint relatorio_salvo_versao_ck check (versao >= 1),
  constraint relatorio_salvo_chave_uk unique (chave_idempotencia)
);

-- nome único entre os que não estão na lixeira
create unique index if not exists relatorio_salvo_nome_uk
  on public.relatorio_salvo (lower(btrim(nome))) where excluido_em is null;

comment on table public.relatorio_salvo is
  'Relatórios salvos (060): definição (filtros + colunas do catálogo + preenchíveis) por nome. '
  'privado = só quem criou vê. excluido_em = lixeira (purga após 30 dias).';

-- ── 1.2 relatorio_salvo_evento: histórico da definição ──────────────────────────
create table if not exists public.relatorio_salvo_evento (
  id            bigint generated always as identity primary key,
  relatorio_id  uuid          not null references public.relatorio_salvo (id) on delete cascade,
  tipo          text          not null,
  versao        integer,
  antes         jsonb,
  depois        jsonb,
  criado_em     timestamptz   not null default now(),
  criado_por    uuid,
  constraint relatorio_salvo_evento_tipo_ck check (tipo in ('criado', 'editado', 'excluido', 'restaurado'))
);

create index if not exists relatorio_salvo_evento_rel_idx
  on public.relatorio_salvo_evento (relatorio_id, id desc);

-- ── 1.3 relatorio_carro: inclusões e ocultações à mão ──────────────────────────
create table if not exists public.relatorio_carro (
  relatorio_id    uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi          text          not null,
  acao            text          not null,
  placa           text,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  atualizado_em   timestamptz   not null default now(),
  atualizado_por  uuid          default auth.uid(),
  constraint relatorio_carro_pkey primary key (relatorio_id, chassi),
  constraint relatorio_carro_acao_ck check (acao in ('incluir', 'ocultar')),
  constraint relatorio_carro_chassi_ck check (char_length(btrim(chassi)) between 1 and 40)
);

create table if not exists public.relatorio_carro_evento (
  id            bigint generated always as identity primary key,
  relatorio_id  uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi        text          not null,
  placa         text,
  acao_antes    text,
  acao_depois   text,
  criado_em     timestamptz   not null default now(),
  criado_por    uuid
);

-- "Saíram"/"ocultado por X em DD/MM" e reconstrução por data
create index if not exists relatorio_carro_evento_rel_idx
  on public.relatorio_carro_evento (relatorio_id, chassi, id desc);

-- ── 1.4 relatorio_valor: célula preenchível ─────────────────────────────────────
-- Uma linha por (relatório, chassi, coluna). NULL = célula apagada (a linha fica).
-- A PK cobre "todas as células do relatório" (prefixo relatorio_id).
create table if not exists public.relatorio_valor (
  relatorio_id    uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi          text          not null,
  coluna_id       uuid          not null,
  valor_num       numeric(12,2),
  valor_texto     text,
  versao          integer       not null default 1,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  atualizado_em   timestamptz   not null default now(),
  atualizado_por  uuid          default auth.uid(),
  constraint relatorio_valor_pkey primary key (relatorio_id, chassi, coluna_id),
  constraint relatorio_valor_chassi_ck check (char_length(btrim(chassi)) between 1 and 40),
  constraint relatorio_valor_num_ck check (valor_num is null or valor_num >= 0),
  constraint relatorio_valor_texto_ck check (valor_texto is null or char_length(valor_texto) <= 1000),
  constraint relatorio_valor_um_tipo_ck check (valor_num is null or valor_texto is null),
  constraint relatorio_valor_versao_ck check (versao >= 1)
);

create table if not exists public.relatorio_valor_evento (
  id            bigint generated always as identity primary key,
  relatorio_id  uuid          not null references public.relatorio_salvo (id) on delete cascade,
  chassi        text          not null,
  coluna_id     uuid          not null,
  coluna_label  text,
  placa         text,
  antes_num     numeric(12,2),
  depois_num    numeric(12,2),
  antes_texto   text,
  depois_texto  text,
  origem        text          not null,
  criado_em     timestamptz   not null default now(),
  criado_por    uuid,
  constraint relatorio_valor_evento_origem_ck check (origem in ('tela', 'sql'))
);

create index if not exists relatorio_valor_evento_celula_idx
  on public.relatorio_valor_evento (relatorio_id, chassi, coluna_id, id desc);
create index if not exists relatorio_valor_evento_criado_idx
  on public.relatorio_valor_evento (relatorio_id, criado_em);

-- ── 1.5 relatorio_visita: corte "desde a minha última visita" ──────────────────
-- visto_em = início da visita atual; visto_anterior_em = início da visita anterior.
-- Reabrir em até 30 min é a MESMA visita (recarregar a página não apaga o destaque).
create table if not exists public.relatorio_visita (
  relatorio_id       uuid          not null references public.relatorio_salvo (id) on delete cascade,
  user_id            uuid          not null default auth.uid(),
  visto_em           timestamptz   not null default now(),
  visto_anterior_em  timestamptz,
  constraint relatorio_visita_pkey primary key (relatorio_id, user_id)
);


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. AUTO AVALIAR
-- ═════════════════════════════════════════════════════════════════════════════

create table if not exists public.aa_avaliacao_import (
  id              bigint generated always as identity primary key,
  arquivo_nome    text,
  arquivo_sha256  text          not null,
  linhas_lidas    integer       not null default 0,
  inseridas       integer       not null default 0,
  atualizadas     integer       not null default 0,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  constraint aa_avaliacao_import_sha_uk unique (arquivo_sha256),
  constraint aa_avaliacao_import_sha_ck check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  constraint aa_avaliacao_import_nome_ck check (arquivo_nome is null or char_length(arquivo_nome) <= 255)
);

-- Só as 6 colunas do relatório do AA (nada de cliente/CPF). aa_id = coluna ID (numérico,
-- 9 dígitos nos 22.863 registros reais de 2026).
create table if not exists public.aa_avaliacao (
  aa_id             bigint        primary key,
  data_avaliacao    timestamptz,
  status            text          not null,
  placa             text,
  placa_norm        text          generated always as (regexp_replace(upper(coalesce(placa, '')), '[^A-Z0-9]', '', 'g')) stored,
  valor_avaliado    numeric(12,2),
  valor_top_dealer  numeric(12,2),
  import_id         bigint        references public.aa_avaliacao_import (id),
  atualizado_em     timestamptz   not null default now(),
  constraint aa_avaliacao_status_ck check (char_length(status) between 1 and 60),
  constraint aa_avaliacao_placa_ck check (placa is null or char_length(placa) <= 20),
  constraint aa_avaliacao_valores_ck check (
    (valor_avaliado is null or valor_avaliado >= 0) and (valor_top_dealer is null or valor_top_dealer >= 0))
);

create index if not exists aa_avaliacao_placa_idx
  on public.aa_avaliacao (placa_norm, data_avaliacao desc);


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. DIFF GLOBAL DO ESTOQUE
-- ═════════════════════════════════════════════════════════════════════════════

-- Último estado BRUTO visto por chassi (estoque inteiro, todas as lojas/pátios).
create table if not exists public.estoque_estado (
  chassi                 text          primary key,
  no_estoque             boolean       not null default true,
  placa                  text,
  cod_empresa            integer,
  patio                  text,
  modelo                 text,
  valor_aquisicao        numeric(12,2),
  valoriza               numeric(12,2),
  custo_total            numeric(12,2),
  custo_revisoes         numeric(12,2),
  custo_forplan          numeric(12,2),
  custo_holdback         numeric(12,2),
  custo_acessorios       numeric(12,2),
  custo_adm              numeric(12,2),
  custo_impostos         numeric(12,2),
  custo_comissoes        numeric(12,2),
  custo_despesas_gerais  numeric(12,2),
  preco_venda            numeric(12,2),
  fipe_confirmada        numeric(12,2),
  aa_id                  bigint,
  aa_valor_avaliado      numeric(12,2),
  aa_valor_top_dealer    numeric(12,2),
  entrou_em              timestamptz,
  saiu_em                timestamptz,
  voltou_em              timestamptz,
  atualizado_em          timestamptz   not null default now()
);

comment on table public.estoque_estado is
  'Diff do estoque (060): último estado bruto por chassi (NBS, FIPE confirmada, AA confiável). '
  'Escrito só por estoque_registrar_diff. entrou_em NULL = já estava no estoque na semeadura.';

create table if not exists public.estoque_diff_execucao (
  id                 bigint generated always as identity primary key,
  origem             text          not null,
  iniciado_em        timestamptz   not null default now(),
  concluido_em       timestamptz,
  snapshot_id        bigint,
  linhas_estoque     integer       not null default 0,
  linhas_estado      integer       not null default 0,
  eventos            integer       not null default 0,
  semeadura          boolean       not null default false,
  saidas_suprimidas  boolean       not null default false,
  alerta             text,
  criado_por         uuid          default auth.uid(),
  constraint estoque_diff_execucao_origem_ck check (origem in ('nbs', 'fipe', 'aa', 'cron', 'manual'))
);

create table if not exists public.estoque_evento (
  id            bigint generated always as identity primary key,
  execucao_id   bigint        not null references public.estoque_diff_execucao (id),
  chassi        text          not null,
  placa         text,
  tipo          text          not null,
  campo         text,
  antes         numeric(12,2),
  depois        numeric(12,2),
  antes_texto   text,
  depois_texto  text,
  origem        text          not null,
  criado_em     timestamptz   not null default now(),
  constraint estoque_evento_tipo_ck check (tipo in ('entrou', 'saiu', 'mudou_patio', 'mudou_loja', 'campo')),
  constraint estoque_evento_campo_ck check (
    (tipo = 'campo') = (campo is not null)
    and (campo is null or campo in (
      'valor_aquisicao', 'valoriza', 'custo_total',
      'custo_revisoes', 'custo_forplan', 'custo_holdback', 'custo_acessorios', 'custo_adm',
      'custo_impostos', 'custo_comissoes', 'custo_despesas_gerais', 'preco_venda',
      'fipe', 'aa_valor_avaliado', 'aa_valor_top_dealer'))),
  constraint estoque_evento_origem_ck check (origem in ('nbs', 'fipe', 'aa'))
);

create index if not exists estoque_evento_criado_idx on public.estoque_evento (criado_em);
create index if not exists estoque_evento_chassi_idx on public.estoque_evento (chassi, id desc);


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. FUNÇÕES AUXILIARES
-- ═════════════════════════════════════════════════════════════════════════════

-- Status do AA normalizado: maiúsculo, sem acento, espaços colapsados; vazio → NULL.
create or replace function public.aa_status_norm(p text)
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select nullif(
    regexp_replace(
      upper(btrim(translate(coalesce(p, ''),
        'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
        'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'))),
      '\s+', ' ', 'g'),
    '')
$$;

-- Corte padrão do destaque (1ª abertura): 00:00 de ONTEM em Brasília.
create or replace function public.relatorio_corte_padrao()
returns timestamptz
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select (((now() at time zone 'America/Sao_Paulo')::date - 1)::timestamp) at time zone 'America/Sao_Paulo'
$$;

-- Guarda das funções DEFINER chamadas pelo sync/admin (sem a 058: logado, service_role ou
-- postgres — hoje só os admins têm login).
create or replace function public.relatorio_exigir_admin()
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if to_regprocedure('public.auth_exigir_admin()') is not null then
    execute 'select public.auth_exigir_admin()';
    return;
  end if;
  if auth.uid() is not null
     or coalesce(v_claims ->> 'role', '') = 'service_role'
     or session_user::text in ('postgres', 'supabase_admin') then
    return;
  end if;
  raise exception 'sem permissão: ação restrita ao administrador' using errcode = '42501';
end;
$$;

-- Valida a forma da definição. p_antes (edição): toda coluna preenchível que existia
-- continua existindo (remover = arquivada:true) e não troca texto ↔ número.
create or replace function public.relatorio_validar_definicao(p_def jsonb, p_antes jsonb default null)
returns void
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ruim  integer;
  v_falta text;
begin
  if p_def is null or jsonb_typeof(p_def) <> 'object' then
    raise exception 'definição deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p_def -> 'colunas') is distinct from 'array' or jsonb_array_length(p_def -> 'colunas') = 0 then
    raise exception 'definição sem colunas' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(p_def ->> 'modo', 'automatico') not in ('automatico', 'fixo') then
    raise exception 'modo inválido (%)', p_def ->> 'modo' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_array_length(p_def -> 'colunas') > 60 then
    raise exception 'definição com mais de 60 colunas' using errcode = 'invalid_parameter_value';
  end if;

  select count(*) into v_ruim
    from jsonb_array_elements(p_def -> 'colunas') c
   where jsonb_typeof(c) <> 'object'
      or coalesce(c ->> 'tipo', '') not in ('catalogo', 'preenchivel')
      or (c ->> 'tipo' = 'catalogo' and coalesce(c ->> 'key', '') = '')
      or (c ->> 'tipo' = 'preenchivel' and (
            coalesce(c ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            or char_length(btrim(coalesce(c ->> 'label', ''))) not between 1 and 80
            or coalesce(c ->> 'formato', '') not in ('moeda', 'numero', 'texto')));
  if v_ruim > 0 then
    raise exception 'definição: % coluna(s) inválida(s) (tipo, key, id uuid minúsculo, label 1–80, formato)', v_ruim
      using errcode = 'invalid_parameter_value';
  end if;

  select count(*) - count(distinct c ->> 'id') into v_ruim
    from jsonb_array_elements(p_def -> 'colunas') c
   where c ->> 'tipo' = 'preenchivel';
  if v_ruim > 0 then
    raise exception 'definição: id de coluna preenchível repetido' using errcode = 'invalid_parameter_value';
  end if;

  if p_antes is not null then
    select string_agg(a ->> 'label', ', ') into v_falta
      from jsonb_array_elements(coalesce(p_antes -> 'colunas', '[]'::jsonb)) a
     where a ->> 'tipo' = 'preenchivel'
       and not exists (
         select 1 from jsonb_array_elements(p_def -> 'colunas') n
          where n ->> 'tipo' = 'preenchivel' and n ->> 'id' = a ->> 'id'
            and ((n ->> 'formato' = 'texto') = (a ->> 'formato' = 'texto')));
    if v_falta is not null then
      raise exception 'definição: coluna(s) preenchível(is) removida(s) ou com tipo trocado (texto ↔ número): %. Use arquivada:true.', v_falta
        using errcode = 'invalid_parameter_value';
    end if;
  end if;
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. TRIGGERS: versão/autoria, histórico e guardas
--    TRUNCATE pula triggers de linha: revogado na seção 10.
--    DELETE físico só pela purga da lixeira (flag local navesa.relatorio_purga = on).
-- ═════════════════════════════════════════════════════════════════════════════

-- Bloqueio genérico (append-only), com exceção da purga
create or replace function public.relatorio_trg_bloqueia()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('navesa.relatorio_purga', true), '') = 'on' then
    return old;
  end if;
  raise exception '%: % não é permitido (registro imutável)', tg_table_name, tg_op
    using errcode = 'check_violation';
end;
$$;

-- relatorio_salvo BEFORE: versão e autoria; nada mudou → linha não é tocada.
create or replace function public.relatorio_trg_salvo_antes()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.versao         := 1;
    new.criado_em      := now();
    new.criado_por     := auth.uid();
    new.atualizado_em  := now();
    new.atualizado_por := auth.uid();
    new.excluido_em    := null;
    new.excluido_por   := null;
    return new;
  end if;
  if new.id is distinct from old.id or new.criado_por is distinct from old.criado_por
     or new.criado_em is distinct from old.criado_em or new.fonte is distinct from old.fonte then
    raise exception 'relatorio_salvo: id/fonte/autor de criação não mudam' using errcode = 'check_violation';
  end if;
  if (new.nome, new.definicao, new.privado, new.excluido_em)
     is not distinct from (old.nome, old.definicao, old.privado, old.excluido_em) then
    return null;
  end if;
  new.versao         := old.versao + 1;
  new.atualizado_em  := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;

-- relatorio_salvo AFTER: histórico da definição (DEFINER: authenticated não grava no log)
create or replace function public.relatorio_trg_salvo_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tipo text;
begin
  if tg_op = 'INSERT' then
    v_tipo := 'criado';
  elsif old.excluido_em is null and new.excluido_em is not null then
    v_tipo := 'excluido';
  elsif old.excluido_em is not null and new.excluido_em is null then
    v_tipo := 'restaurado';
  else
    v_tipo := 'editado';
  end if;

  insert into public.relatorio_salvo_evento (relatorio_id, tipo, versao, antes, depois, criado_por)
  values (new.id, v_tipo, new.versao,
          case when tg_op = 'UPDATE'
               then jsonb_build_object('nome', old.nome, 'privado', old.privado, 'definicao', old.definicao) end,
          jsonb_build_object('nome', new.nome, 'privado', new.privado, 'definicao', new.definicao),
          coalesce(new.atualizado_por, new.criado_por));
  return null;
end;
$$;

-- relatorio_carro BEFORE: autoria
create or replace function public.relatorio_trg_carro_antes()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.criado_em      := now();
    new.criado_por     := auth.uid();
    new.atualizado_em  := now();
    new.atualizado_por := auth.uid();
    return new;
  end if;
  if new.relatorio_id is distinct from old.relatorio_id or new.chassi is distinct from old.chassi then
    raise exception 'relatorio_carro: relatório/chassi não mudam' using errcode = 'check_violation';
  end if;
  if new.acao is not distinct from old.acao then
    return null;
  end if;
  new.criado_em      := old.criado_em;
  new.criado_por     := old.criado_por;
  new.atualizado_em  := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;

-- relatorio_carro AFTER (insert/update/delete): histórico. Na purga, não registra.
create or replace function public.relatorio_trg_carro_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('navesa.relatorio_purga', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'DELETE' then
    insert into public.relatorio_carro_evento (relatorio_id, chassi, placa, acao_antes, acao_depois, criado_por)
    values (old.relatorio_id, old.chassi, old.placa, old.acao, null, auth.uid());
  else
    insert into public.relatorio_carro_evento (relatorio_id, chassi, placa, acao_antes, acao_depois, criado_por)
    values (new.relatorio_id, new.chassi, new.placa,
            case when tg_op = 'UPDATE' then old.acao end, new.acao, new.atualizado_por);
  end if;
  return null;
end;
$$;

-- relatorio_valor BEFORE: versão/autoria (UPDATE direto na tabela também versiona)
create or replace function public.relatorio_trg_valor_antes()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.versao         := 1;
    new.criado_em      := now();
    new.criado_por     := auth.uid();
    new.atualizado_em  := now();
    new.atualizado_por := auth.uid();
    return new;
  end if;
  if (new.relatorio_id, new.chassi, new.coluna_id) is distinct from (old.relatorio_id, old.chassi, old.coluna_id) then
    raise exception 'relatorio_valor: relatório/chassi/coluna de uma célula não mudam' using errcode = 'check_violation';
  end if;
  if (new.valor_num, new.valor_texto) is not distinct from (old.valor_num, old.valor_texto) then
    return null;
  end if;
  new.versao         := old.versao + 1;
  new.criado_em      := old.criado_em;
  new.criado_por     := old.criado_por;
  new.atualizado_em  := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;

-- relatorio_valor AFTER: histórico com rótulo da coluna e placa do momento.
-- Contexto da RPC via set_config local 'navesa.relatorio_ctx' (origem, placa);
-- sem contexto (SQL Editor, UPDATE direto) → origem 'sql'.
create or replace function public.relatorio_trg_valor_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx    jsonb := coalesce(nullif(current_setting('navesa.relatorio_ctx', true), '')::jsonb, '{}'::jsonb);
  v_origem text  := case when v_ctx ->> 'origem' = 'tela' then 'tela' else 'sql' end;
  v_placa  text;
  v_label  text;
begin
  if tg_op = 'INSERT' and new.valor_num is null and new.valor_texto is null then
    return null;
  end if;

  select c ->> 'label' into v_label
    from public.relatorio_salvo r,
         jsonb_array_elements(r.definicao -> 'colunas') c
   where r.id = new.relatorio_id and c ->> 'id' = new.coluna_id::text
   limit 1;

  v_placa := coalesce(nullif(btrim(v_ctx ->> 'placa'), ''),
                      (select e.placa from public.estoque_estado e where e.chassi = new.chassi));

  insert into public.relatorio_valor_evento
    (relatorio_id, chassi, coluna_id, coluna_label, placa,
     antes_num, depois_num, antes_texto, depois_texto, origem, criado_por)
  values
    (new.relatorio_id, new.chassi, new.coluna_id, v_label, v_placa,
     case when tg_op = 'UPDATE' then old.valor_num end, new.valor_num,
     case when tg_op = 'UPDATE' then old.valor_texto end, new.valor_texto,
     v_origem, new.atualizado_por);
  return null;
end;
$$;

drop trigger if exists relatorio_salvo_antes on public.relatorio_salvo;
create trigger relatorio_salvo_antes before insert or update on public.relatorio_salvo
  for each row execute function public.relatorio_trg_salvo_antes();
drop trigger if exists relatorio_salvo_log on public.relatorio_salvo;
create trigger relatorio_salvo_log after insert or update on public.relatorio_salvo
  for each row execute function public.relatorio_trg_salvo_log();
drop trigger if exists relatorio_salvo_sem_delete on public.relatorio_salvo;
create trigger relatorio_salvo_sem_delete before delete on public.relatorio_salvo
  for each row execute function public.relatorio_trg_bloqueia();

drop trigger if exists relatorio_carro_antes on public.relatorio_carro;
create trigger relatorio_carro_antes before insert or update on public.relatorio_carro
  for each row execute function public.relatorio_trg_carro_antes();
drop trigger if exists relatorio_carro_log on public.relatorio_carro;
create trigger relatorio_carro_log after insert or update or delete on public.relatorio_carro
  for each row execute function public.relatorio_trg_carro_log();

drop trigger if exists relatorio_valor_antes on public.relatorio_valor;
create trigger relatorio_valor_antes before insert or update on public.relatorio_valor
  for each row execute function public.relatorio_trg_valor_antes();
drop trigger if exists relatorio_valor_log on public.relatorio_valor;
create trigger relatorio_valor_log after insert or update on public.relatorio_valor
  for each row execute function public.relatorio_trg_valor_log();
drop trigger if exists relatorio_valor_sem_delete on public.relatorio_valor;
create trigger relatorio_valor_sem_delete before delete on public.relatorio_valor
  for each row execute function public.relatorio_trg_bloqueia();

drop trigger if exists relatorio_salvo_evento_imutavel on public.relatorio_salvo_evento;
create trigger relatorio_salvo_evento_imutavel before update or delete on public.relatorio_salvo_evento
  for each row execute function public.relatorio_trg_bloqueia();
drop trigger if exists relatorio_carro_evento_imutavel on public.relatorio_carro_evento;
create trigger relatorio_carro_evento_imutavel before update or delete on public.relatorio_carro_evento
  for each row execute function public.relatorio_trg_bloqueia();
drop trigger if exists relatorio_valor_evento_imutavel on public.relatorio_valor_evento;
create trigger relatorio_valor_evento_imutavel before update or delete on public.relatorio_valor_evento
  for each row execute function public.relatorio_trg_bloqueia();
drop trigger if exists estoque_evento_imutavel on public.estoque_evento;
create trigger estoque_evento_imutavel before update or delete on public.estoque_evento
  for each row execute function public.relatorio_trg_bloqueia();


-- ═════════════════════════════════════════════════════════════════════════════
-- 6. VIEW aa_avaliacao_vigente (security_invoker)
-- ═════════════════════════════════════════════════════════════════════════════
-- UMA avaliação por placa_norm: UTILIZADO(1) > REPASSE(2) > AGUARDANDO MESA(3) > outro(9);
-- dentro da prioridade a data mais recente; empate, maior aa_id. confiavel = status nos 3.
-- FONTE ÚNICA da escolha: o diff usa esta view; a tela deve ler dela (ou espelhar a regra em
-- src/lib/aa/escolher-avaliacao.ts com teste de paridade).
create or replace view public.aa_avaliacao_vigente
with (security_invoker = on) as
select distinct on (a.placa_norm)
       a.placa_norm,
       a.placa,
       a.aa_id,
       a.data_avaliacao,
       a.status,
       a.valor_avaliado,
       a.valor_top_dealer,
       (a.status in ('UTILIZADO', 'REPASSE', 'AGUARDANDO MESA')) as confiavel,
       a.import_id,
       a.atualizado_em
  from public.aa_avaliacao a
 where a.placa_norm <> ''
 order by a.placa_norm,
          case a.status when 'UTILIZADO' then 1
                        when 'REPASSE' then 2
                        when 'AGUARDANDO MESA' then 3
                        else 9 end,
          a.data_avaliacao desc nulls last,
          a.aa_id desc;


-- ═════════════════════════════════════════════════════════════════════════════
-- 7. RPCs DE RELATÓRIO (SECURITY INVOKER: o RLS faz a guarda)
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 7.1 relatorio_salvar ──────────────────────────────────────────────────────
-- Criar:  p = { chave_idempotencia: uuid, nome, definicao, privado? }
--         chave já usada → devolve o existente (criado = false).
-- Editar: p = { id, versao_esperada, nome?, definicao?, privado? } (ausente = mantém)
-- Retorno: { status: ok|sem_mudanca|conflito, criado?: bool, relatorio: {linha} }
--   conflito = outra pessoa salvou antes (versão diferente): nada gravado.
-- Só quem criou pode tornar privado (a policy restritiva também barra).
create or replace function public.relatorio_salvar(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id      uuid;
  v_chave   uuid;
  v_atual   public.relatorio_salvo%rowtype;
  v_nova    public.relatorio_salvo%rowtype;
  v_nome    text;
  v_def     jsonb;
  v_priv    boolean;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'relatorio_salvar: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_id := nullif(p ->> 'id', '')::uuid;

  -- Criar
  if v_id is null then
    v_chave := nullif(p ->> 'chave_idempotencia', '')::uuid;
    if v_chave is null then
      raise exception 'relatorio_salvar: chave_idempotencia obrigatória' using errcode = 'invalid_parameter_value';
    end if;
    select * into v_atual from public.relatorio_salvo where chave_idempotencia = v_chave;
    if found then
      return jsonb_build_object('status', 'ok', 'criado', false, 'relatorio', to_jsonb(v_atual));
    end if;

    v_nome := btrim(coalesce(p ->> 'nome', ''));
    v_def  := p -> 'definicao';
    v_priv := coalesce((p ->> 'privado')::boolean, false);
    perform public.relatorio_validar_definicao(v_def, null);

    insert into public.relatorio_salvo (nome, fonte, definicao, privado, chave_idempotencia)
    values (v_nome, coalesce(nullif(p ->> 'fonte', ''), 'estoque'), v_def, v_priv, v_chave)
    returning * into v_nova;
    return jsonb_build_object('status', 'ok', 'criado', true, 'relatorio', to_jsonb(v_nova));
  end if;

  -- Editar
  select * into v_atual from public.relatorio_salvo where id = v_id for update;
  if not found then
    raise exception 'relatorio_salvar: relatório não encontrado' using errcode = 'no_data_found';
  end if;
  if v_atual.excluido_em is not null then
    raise exception 'relatorio_salvar: relatório está na lixeira (restaure antes)' using errcode = 'check_violation';
  end if;

  v_nome := coalesce(nullif(btrim(coalesce(p ->> 'nome', '')), ''), v_atual.nome);
  v_def  := coalesce(p -> 'definicao', v_atual.definicao);
  v_priv := coalesce((p ->> 'privado')::boolean, v_atual.privado);

  if (v_nome, v_def, v_priv) is not distinct from (v_atual.nome, v_atual.definicao, v_atual.privado) then
    return jsonb_build_object('status', 'sem_mudanca', 'relatorio', to_jsonb(v_atual));
  end if;
  if nullif(p ->> 'versao_esperada', '')::integer is distinct from v_atual.versao then
    return jsonb_build_object('status', 'conflito', 'relatorio', to_jsonb(v_atual));
  end if;
  if v_priv and not v_atual.privado and v_atual.criado_por is distinct from auth.uid() then
    raise exception 'relatorio_salvar: só quem criou o relatório pode torná-lo privado' using errcode = '42501';
  end if;
  perform public.relatorio_validar_definicao(v_def, v_atual.definicao);

  update public.relatorio_salvo
     set nome = v_nome, definicao = v_def, privado = v_priv
   where id = v_id
  returning * into v_nova;
  if v_nova.id is null then
    raise exception 'relatorio_salvar: sem permissão para alterar' using errcode = '42501';
  end if;
  return jsonb_build_object('status', 'ok', 'relatorio', to_jsonb(v_nova));
end;
$$;

-- ── 7.2 lixeira ─────────────────────────────────────────────────────────────────
create or replace function public.relatorio_excluir(p_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v public.relatorio_salvo%rowtype;
begin
  update public.relatorio_salvo
     set excluido_em = now(), excluido_por = auth.uid()
   where id = p_id and excluido_em is null
  returning * into v;
  if v.id is null then
    select * into v from public.relatorio_salvo where id = p_id;
    if not found then
      raise exception 'relatorio_excluir: relatório não encontrado' using errcode = 'no_data_found';
    end if;
  end if;
  return jsonb_build_object('status', 'ok', 'relatorio', to_jsonb(v));
end;
$$;

create or replace function public.relatorio_restaurar(p_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v public.relatorio_salvo%rowtype;
begin
  select * into v from public.relatorio_salvo where id = p_id for update;
  if not found then
    raise exception 'relatorio_restaurar: relatório não encontrado (ou já apagado de vez)' using errcode = 'no_data_found';
  end if;
  if v.excluido_em is null then
    return jsonb_build_object('status', 'sem_mudanca', 'relatorio', to_jsonb(v));
  end if;
  if exists (select 1 from public.relatorio_salvo o
              where o.excluido_em is null and o.id <> v.id and lower(btrim(o.nome)) = lower(btrim(v.nome))) then
    raise exception 'relatorio_restaurar: já existe outro relatório chamado "%" (renomeie o outro antes)', v.nome
      using errcode = 'unique_violation';
  end if;
  update public.relatorio_salvo set excluido_em = null, excluido_por = null
   where id = p_id
  returning * into v;
  return jsonb_build_object('status', 'ok', 'relatorio', to_jsonb(v));
end;
$$;

-- ── 7.3 relatorio_definir_carro ─────────────────────────────────────────────────
-- p_acao: 'incluir' | 'ocultar' | NULL (desfazer = apaga a marcação). 'incluir' exige o
-- chassi no estoque atual (v1). Ocultar mantém os valores (o carro vai para "Saíram").
create or replace function public.relatorio_definir_carro(
  p_relatorio_id uuid,
  p_chassi       text,
  p_acao         text,
  p_placa        text default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_chassi text := nullif(btrim(coalesce(p_chassi, '')), '');
  v_placa  text := nullif(btrim(coalesce(p_placa, '')), '');
  v_rel    public.relatorio_salvo%rowtype;
  v_linha  public.relatorio_carro%rowtype;
begin
  if v_chassi is null or char_length(v_chassi) > 40 then
    raise exception 'relatorio_definir_carro: chassi inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_acao is not null and p_acao not in ('incluir', 'ocultar') then
    raise exception 'relatorio_definir_carro: ação inválida (%)', p_acao using errcode = 'invalid_parameter_value';
  end if;

  select * into v_rel from public.relatorio_salvo where id = p_relatorio_id;
  if not found then
    raise exception 'relatorio_definir_carro: relatório não encontrado' using errcode = 'no_data_found';
  end if;
  if v_rel.excluido_em is not null then
    raise exception 'relatorio_definir_carro: relatório está na lixeira' using errcode = 'check_violation';
  end if;

  if p_acao is null then
    delete from public.relatorio_carro where relatorio_id = p_relatorio_id and chassi = v_chassi;
    return jsonb_build_object('status', 'ok', 'carro', null);
  end if;

  if p_acao = 'incluir' then
    select coalesce(v_placa, v.placa) into v_placa
      from public.veiculos_atual v where v.chassi = v_chassi limit 1;
    if not found then
      raise exception 'relatorio_definir_carro: carro não está no estoque' using errcode = 'check_violation';
    end if;
  end if;

  insert into public.relatorio_carro as c (relatorio_id, chassi, acao, placa)
  values (p_relatorio_id, v_chassi, p_acao, v_placa)
  on conflict (relatorio_id, chassi) do update
     set acao = excluded.acao, placa = coalesce(excluded.placa, c.placa)
  returning * into v_linha;

  if v_linha.chassi is null then   -- mesma ação de antes (trigger não tocou a linha)
    select * into v_linha from public.relatorio_carro where relatorio_id = p_relatorio_id and chassi = v_chassi;
  end if;
  return jsonb_build_object('status', 'ok', 'carro', to_jsonb(v_linha));
end;
$$;

-- ── 7.4 relatorio_salvar_valor (trava otimista por célula) ─────────────────────
-- p_versao_esperada = versão que a tela tinha (0/NULL = célula nova). Retorno:
--   { status: ok | sem_mudanca | conflito, celula: {linha} | null }
--   sem_mudanca: valor igual ao atual (mesmo com versão divergente): nada gravado
--   conflito:    versão diferente: NADA gravado; celula = valor atual, quem e quando
-- A coluna tem de existir na definição como preenchível NÃO arquivada; formato texto
-- grava valor_texto, moeda/numero gravam valor_num (>= 0, arredondado ao centavo).
create or replace function public.relatorio_salvar_valor(
  p_relatorio_id     uuid,
  p_chassi           text,
  p_coluna_id        uuid,
  p_valor_num        numeric,
  p_valor_texto      text,
  p_versao_esperada  integer,
  p_placa            text default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_chassi  text := nullif(btrim(coalesce(p_chassi, '')), '');
  v_rel     public.relatorio_salvo%rowtype;
  v_col     jsonb;
  v_num     numeric(12,2);
  v_txt     text;
  v_atual   public.relatorio_valor%rowtype;
  v_nova    public.relatorio_valor%rowtype;
  v_ctx     text;
begin
  if v_chassi is null or char_length(v_chassi) > 40 then
    raise exception 'relatorio_salvar_valor: chassi inválido' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_rel from public.relatorio_salvo where id = p_relatorio_id;
  if not found then
    raise exception 'relatorio_salvar_valor: relatório não encontrado' using errcode = 'no_data_found';
  end if;
  if v_rel.excluido_em is not null then
    raise exception 'relatorio_salvar_valor: relatório está na lixeira' using errcode = 'check_violation';
  end if;

  select c into v_col
    from jsonb_array_elements(v_rel.definicao -> 'colunas') c
   where c ->> 'tipo' = 'preenchivel' and c ->> 'id' = p_coluna_id::text
   limit 1;
  if v_col is null then
    raise exception 'relatorio_salvar_valor: coluna não existe neste relatório' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce((v_col ->> 'arquivada')::boolean, false) then
    raise exception 'relatorio_salvar_valor: a coluna "%" foi removida do relatório', v_col ->> 'label'
      using errcode = 'check_violation';
  end if;

  if v_col ->> 'formato' = 'texto' then
    if p_valor_num is not null then
      raise exception 'relatorio_salvar_valor: "%" aceita só texto', v_col ->> 'label' using errcode = 'invalid_parameter_value';
    end if;
    v_txt := nullif(btrim(coalesce(p_valor_texto, '')), '');
    if v_txt is not null and char_length(v_txt) > 1000 then
      raise exception 'relatorio_salvar_valor: texto passa de 1000 caracteres' using errcode = 'invalid_parameter_value';
    end if;
  else
    if nullif(btrim(coalesce(p_valor_texto, '')), '') is not null then
      raise exception 'relatorio_salvar_valor: "%" aceita só número', v_col ->> 'label' using errcode = 'invalid_parameter_value';
    end if;
    if p_valor_num is not null and p_valor_num < 0 then
      raise exception 'relatorio_salvar_valor: valor negativo' using errcode = 'invalid_parameter_value';
    end if;
    v_num := round(p_valor_num, 2);
  end if;

  v_ctx := jsonb_build_object('origem', 'tela', 'placa', nullif(btrim(coalesce(p_placa, '')), ''))::text;

  select * into v_atual
    from public.relatorio_valor
   where relatorio_id = p_relatorio_id and chassi = v_chassi and coluna_id = p_coluna_id
   for update;

  if not found then
    if v_num is null and v_txt is null then
      return jsonb_build_object('status', 'sem_mudanca', 'celula', null);
    end if;
    if coalesce(p_versao_esperada, 0) <> 0 then
      return jsonb_build_object('status', 'conflito', 'celula', null);
    end if;

    perform set_config('navesa.relatorio_ctx', v_ctx, true);
    insert into public.relatorio_valor (relatorio_id, chassi, coluna_id, valor_num, valor_texto)
    values (p_relatorio_id, v_chassi, p_coluna_id, v_num, v_txt)
    on conflict (relatorio_id, chassi, coluna_id) do nothing
    returning * into v_nova;
    perform set_config('navesa.relatorio_ctx', '', true);

    if v_nova.chassi is null then
      -- a outra pessoa criou a mesma célula no mesmo instante
      select * into v_atual
        from public.relatorio_valor
       where relatorio_id = p_relatorio_id and chassi = v_chassi and coluna_id = p_coluna_id
       for update;
      return jsonb_build_object(
        'status', case when (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt)
                       then 'sem_mudanca' else 'conflito' end,
        'celula', to_jsonb(v_atual));
    end if;
    return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
  end if;

  if (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt) then
    return jsonb_build_object('status', 'sem_mudanca', 'celula', to_jsonb(v_atual));
  end if;
  if p_versao_esperada is distinct from v_atual.versao then
    return jsonb_build_object('status', 'conflito', 'celula', to_jsonb(v_atual));
  end if;

  perform set_config('navesa.relatorio_ctx', v_ctx, true);
  update public.relatorio_valor
     set valor_num = v_num, valor_texto = v_txt
   where relatorio_id = p_relatorio_id and chassi = v_chassi and coluna_id = p_coluna_id
  returning * into v_nova;
  perform set_config('navesa.relatorio_ctx', '', true);

  if v_nova.chassi is null then
    raise exception 'relatorio_salvar_valor: sem permissão para alterar a célula' using errcode = '42501';
  end if;
  return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
end;
$$;

-- ── 7.5 relatorio_marcar_visita ─────────────────────────────────────────────────
-- Chamar ao abrir o relatório. Retorna { corte, visto_em, primeira }:
--   corte = início da visita ANTERIOR (ou 00:00 de ontem na 1ª abertura).
--   Reabrir em até 30 min = mesma visita (o corte não anda).
create or replace function public.relatorio_marcar_visita(p_relatorio_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v     public.relatorio_visita%rowtype;
begin
  if v_uid is null then
    raise exception 'relatorio_marcar_visita: precisa de login' using errcode = '42501';
  end if;
  if not exists (select 1 from public.relatorio_salvo where id = p_relatorio_id) then
    raise exception 'relatorio_marcar_visita: relatório não encontrado' using errcode = 'no_data_found';
  end if;

  select * into v from public.relatorio_visita
   where relatorio_id = p_relatorio_id and user_id = v_uid for update;

  if not found then
    insert into public.relatorio_visita (relatorio_id, user_id, visto_em, visto_anterior_em)
    values (p_relatorio_id, v_uid, now(), null)
    on conflict (relatorio_id, user_id) do nothing;
    return jsonb_build_object('corte', public.relatorio_corte_padrao(), 'visto_em', now(), 'primeira', true);
  end if;

  if v.visto_em < now() - interval '30 minutes' then
    update public.relatorio_visita
       set visto_anterior_em = v.visto_em, visto_em = now()
     where relatorio_id = p_relatorio_id and user_id = v_uid
    returning * into v;
  end if;

  return jsonb_build_object(
    'corte',    coalesce(v.visto_anterior_em, public.relatorio_corte_padrao()),
    'visto_em', v.visto_em,
    'primeira', v.visto_anterior_em is null);
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 8. FUNÇÕES DEFINER: diff do estoque e purga da lixeira
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 8.1 estoque_registrar_diff ──────────────────────────────────────────────────
-- Compara veiculos_atual (estoque inteiro) + fipe_batch (FIPE confirmada) +
-- aa_avaliacao_vigente (AA confiável) com estoque_estado; grava eventos e atualiza o estado.
--   • 1ª execução (estado vazio): só semeia, 0 eventos.
--   • Rodar 2x seguidas: a 2ª grava 0 eventos (idempotente).
--   • Guarda de sync parcial: estoque atual < 80% dos carros "no estoque" do estado → NÃO
--     grava saídas (entradas, mudanças e campos sim) e registra alerta.
--   • Tipos: entrou · saiu · mudou_patio · mudou_loja (texto antes/depois) · campo (numérico,
--     exato ao centavo). km e dias_patio NÃO são vigiados.
--   • FIPE confirmada = isFipeConfirmado (src/lib/fipe/batch-tipos.ts): score >= 0.6,
--     plausibilidade_verificada, fipe_referencia não vazia, preco_fipe > 0.
--   • Serializado por advisory lock.
-- Quem chama: sync NBS (service_role) no fim de main(); aa_importar_avaliacoes; admin.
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
         case when f.score is not null and f.score >= 0.6
                   and f.plausibilidade_verificada
                   and coalesce(f.fipe_referencia, '') <> ''
                   and f.preco_fipe > 0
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

-- ── 8.2 relatorio_purgar_lixeira ────────────────────────────────────────────────
-- Apaga DE VEZ (com valores, carros, visitas e históricos) os relatórios na lixeira há
-- mais de 30 dias. Chamar 1x por dia (sync NBS) ou pela tela da lixeira. Retorna quantos.
create or replace function public.relatorio_purgar_lixeira()
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  perform public.relatorio_exigir_admin();
  perform set_config('navesa.relatorio_purga', 'on', true);
  delete from public.relatorio_salvo
   where excluido_em is not null and excluido_em < now() - interval '30 days';
  get diagnostics v_n = row_count;
  perform set_config('navesa.relatorio_purga', '', true);
  return v_n;
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 9. RPC aa_importar_avaliacoes (SECURITY INVOKER)
-- ═════════════════════════════════════════════════════════════════════════════
-- p = { arquivo_nome, arquivo_sha256 (hex, 64), linhas: [ { aa_id, data_avaliacao (ISO 8601),
--       status, placa, valor_avaliado, valor_top_dealer } ] }
-- Mesmo sha256 → { novo: false } sem tocar em nada. aa_id repetido no arquivo → vale a
-- ÚLTIMA ocorrência. Upsert por aa_id; linha igual não é regravada. No fim chama o diff
-- (origem 'aa'); erro no diff não desfaz o import (volta em `diff.erro`).
create or replace function public.aa_importar_avaliacoes(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_sha     text;
  v_nome    text;
  v_import  bigint;
  v_lidas   integer;
  v_dist    integer;
  v_ins     integer := 0;
  v_upd     integer := 0;
  v_ruim    integer;
  v_diff    jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'aa_importar_avaliacoes: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_sha  := lower(btrim(coalesce(p ->> 'arquivo_sha256', '')));
  v_nome := left(nullif(btrim(coalesce(p ->> 'arquivo_nome', '')), ''), 255);
  if v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'aa_importar_avaliacoes: arquivo_sha256 inválido' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p -> 'linhas') is distinct from 'array' then
    raise exception 'aa_importar_avaliacoes: linhas deve ser lista' using errcode = 'invalid_parameter_value';
  end if;
  v_lidas := jsonb_array_length(p -> 'linhas');
  if v_lidas = 0 or v_lidas > 50000 then
    raise exception 'aa_importar_avaliacoes: % linhas (esperado 1 a 50000)', v_lidas using errcode = 'invalid_parameter_value';
  end if;

  select i.id into v_import from public.aa_avaliacao_import i where i.arquivo_sha256 = v_sha;
  if found then
    return jsonb_build_object('import_id', v_import, 'novo', false);
  end if;

  select count(*) into v_ruim
    from jsonb_array_elements(p -> 'linhas') l(j)
   where jsonb_typeof(j) <> 'object'
      or coalesce(j ->> 'aa_id', '') !~ '^-?[0-9]{1,18}$'
      or public.aa_status_norm(j ->> 'status') is null;
  if v_ruim > 0 then
    raise exception 'aa_importar_avaliacoes: % linha(s) sem aa_id numérico ou sem status', v_ruim
      using errcode = 'invalid_parameter_value';
  end if;

  insert into public.aa_avaliacao_import (arquivo_nome, arquivo_sha256, linhas_lidas)
  values (v_nome, v_sha, v_lidas)
  on conflict (arquivo_sha256) do nothing
  returning id into v_import;
  if v_import is null then
    select i.id into v_import from public.aa_avaliacao_import i where i.arquivo_sha256 = v_sha;
    return jsonb_build_object('import_id', v_import, 'novo', false);
  end if;

  with src as (
    select distinct on ((j ->> 'aa_id')::bigint)
           (j ->> 'aa_id')::bigint                                               as aa_id,
           nullif(btrim(coalesce(j ->> 'data_avaliacao', '')), '')::timestamptz  as data_avaliacao,
           public.aa_status_norm(j ->> 'status')                                 as status,
           left(nullif(btrim(coalesce(j ->> 'placa', '')), ''), 20)              as placa,
           round(nullif(j ->> 'valor_avaliado', '')::numeric, 2)                 as valor_avaliado,
           round(nullif(j ->> 'valor_top_dealer', '')::numeric, 2)               as valor_top_dealer
      from jsonb_array_elements(p -> 'linhas') with ordinality as l(j, ord)
     order by (j ->> 'aa_id')::bigint, ord desc
  ),
  up as (
    insert into public.aa_avaliacao as a
      (aa_id, data_avaliacao, status, placa, valor_avaliado, valor_top_dealer, import_id, atualizado_em)
    select s.aa_id, s.data_avaliacao, s.status, s.placa, s.valor_avaliado, s.valor_top_dealer, v_import, now()
      from src s
    on conflict (aa_id) do update set
           data_avaliacao   = excluded.data_avaliacao,
           status           = excluded.status,
           placa            = excluded.placa,
           valor_avaliado   = excluded.valor_avaliado,
           valor_top_dealer = excluded.valor_top_dealer,
           import_id        = excluded.import_id,
           atualizado_em    = now()
     where (a.data_avaliacao, a.status, a.placa, a.valor_avaliado, a.valor_top_dealer)
           is distinct from
           (excluded.data_avaliacao, excluded.status, excluded.placa, excluded.valor_avaliado, excluded.valor_top_dealer)
    returning (xmax = 0) as inserida
  )
  select count(*) filter (where inserida), count(*) filter (where not inserida)
    into v_ins, v_upd
    from up;

  select count(distinct (j ->> 'aa_id')::bigint) into v_dist
    from jsonb_array_elements(p -> 'linhas') l(j);

  update public.aa_avaliacao_import set inseridas = v_ins, atualizadas = v_upd where id = v_import;

  begin
    v_diff := public.estoque_registrar_diff('aa');
  exception when others then
    v_diff := jsonb_build_object('erro', sqlerrm, 'sqlstate', sqlstate);
  end;

  return jsonb_build_object(
    'import_id',   v_import,
    'novo',        true,
    'lidas',       v_lidas,
    'distintas',   v_dist,
    'inseridas',   v_ins,
    'atualizadas', v_upd,
    'sem_mudanca', v_dist - v_ins - v_upd,
    'diff',        v_diff);
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 10. RLS (condicional à 059), GRANTS, cerebro_leitor
-- ═════════════════════════════════════════════════════════════════════════════

-- 10.1 Policies permissivas. 's' = authenticated escreve (via RPC INVOKER); 'n' = só lê.
do $$
declare
  cfg constant text[][] := array[
    ['relatorio_salvo',         's'],
    ['relatorio_carro',         's'],
    ['relatorio_valor',         's'],
    ['relatorio_visita',        's'],
    ['aa_avaliacao',            's'],
    ['aa_avaliacao_import',     's'],
    ['relatorio_salvo_evento',  'n'],
    ['relatorio_carro_evento',  'n'],
    ['relatorio_valor_evento',  'n'],
    ['estoque_estado',          'n'],
    ['estoque_evento',          'n'],
    ['estoque_diff_execucao',   'n']
  ];
  i        int;
  t        text;
  v_perfil boolean;
  v_admin  constant text := '(select public.auth_is_admin())';
  v_logado constant text := '(select auth.uid()) is not null';
begin
  v_perfil := to_regprocedure('public.auth_is_admin()') is not null
              and exists (select 1 from pg_policies
                           where schemaname = 'public' and tablename = 'mesa_rodada'
                             and policyname = 'perfil_select');
  perform set_config('navesa.m060_modo', case when v_perfil then 'perfil' else 'logado' end, true);

  for i in 1 .. array_length(cfg, 1) loop
    t := cfg[i][1];
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists authenticated_all_access on public.%I', t);
    execute format('drop policy if exists authenticated_select on public.%I', t);
    execute format('drop policy if exists perfil_select on public.%I', t);
    execute format('drop policy if exists perfil_admin_insert on public.%I', t);
    execute format('drop policy if exists perfil_admin_update on public.%I', t);
    execute format('drop policy if exists perfil_admin_delete on public.%I', t);

    if v_perfil then
      execute format('create policy perfil_select on public.%I for select to authenticated using (%s)', t, v_admin);
      if cfg[i][2] = 's' then
        execute format('create policy perfil_admin_insert on public.%I for insert to authenticated with check (%s)', t, v_admin);
        execute format('create policy perfil_admin_update on public.%I for update to authenticated using (%s) with check (%s)', t, v_admin, v_admin);
        execute format('create policy perfil_admin_delete on public.%I for delete to authenticated using (%s)', t, v_admin);
      end if;
    elsif cfg[i][2] = 's' then
      execute format('create policy authenticated_all_access on public.%I for all to authenticated using (%s) with check (%s)',
                     t, v_logado, v_logado);
    else
      execute format('create policy authenticated_select on public.%I for select to authenticated using (%s)', t, v_logado);
    end if;
  end loop;

  raise notice '060: policies no modo %',
    case when v_perfil then 'PERFIL (059 aplicada: só admin)' else 'LOGADO (059 ainda não aplicada)' end;
end
$$;

-- 10.2 Policies RESTRITIVAS (valem nos dois modos; a 059 não as toca).
--   Relatório privado: só quem criou enxerga/altera o relatório e tudo que é dele.
--   Nas tabelas filhas, o EXISTS consulta relatorio_salvo sob o RLS de quem pergunta, então
--   herda a mesma regra.
drop policy if exists relatorio_privado on public.relatorio_salvo;
create policy relatorio_privado on public.relatorio_salvo
  as restrictive for all to authenticated
  using (not privado or criado_por = (select auth.uid()))
  with check (not privado or criado_por = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['relatorio_carro', 'relatorio_valor', 'relatorio_visita',
                           'relatorio_salvo_evento', 'relatorio_carro_evento', 'relatorio_valor_evento'] loop
    execute format('drop policy if exists relatorio_privado on public.%I', t);
    execute format(
      'create policy relatorio_privado on public.%I as restrictive for all to authenticated '
      'using (exists (select 1 from public.relatorio_salvo r where r.id = relatorio_id)) '
      'with check (exists (select 1 from public.relatorio_salvo r where r.id = relatorio_id))', t);
  end loop;
end
$$;

--   Visita: cada um grava só a própria linha (ler a dos outros é permitido ao admin).
drop policy if exists relatorio_visita_propria_ins on public.relatorio_visita;
create policy relatorio_visita_propria_ins on public.relatorio_visita
  as restrictive for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists relatorio_visita_propria_upd on public.relatorio_visita;
create policy relatorio_visita_propria_upd on public.relatorio_visita
  as restrictive for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 10.3 Privilégios de tabela
do $$
declare t text;
begin
  foreach t in array array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import',
    'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'
  ] loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('revoke truncate on table public.%I from service_role', t);
    execute format('grant select on table public.%I to authenticated, service_role', t);
  end loop;
end
$$;

grant insert, update         on table public.relatorio_salvo     to authenticated;   -- sem DELETE (lixeira)
grant insert, update, delete on table public.relatorio_carro     to authenticated;   -- delete = desfazer
grant insert, update         on table public.relatorio_valor     to authenticated;   -- sem DELETE (NULL apaga)
grant insert, update         on table public.relatorio_visita    to authenticated;
grant insert, update         on table public.aa_avaliacao        to authenticated;
grant insert, update         on table public.aa_avaliacao_import to authenticated;

revoke all on table public.aa_avaliacao_vigente from public, anon;
grant select on table public.aa_avaliacao_vigente to authenticated, service_role;

-- 10.4 Funções
do $$
declare f text;
begin
  foreach f in array array[
    'public.relatorio_salvar(jsonb)',
    'public.relatorio_excluir(uuid)',
    'public.relatorio_restaurar(uuid)',
    'public.relatorio_definir_carro(uuid, text, text, text)',
    'public.relatorio_salvar_valor(uuid, text, uuid, numeric, text, integer, text)',
    'public.relatorio_marcar_visita(uuid)',
    'public.relatorio_purgar_lixeira()',
    'public.relatorio_validar_definicao(jsonb, jsonb)',
    'public.relatorio_corte_padrao()',
    'public.relatorio_exigir_admin()',
    'public.estoque_registrar_diff(text)',
    'public.aa_importar_avaliacoes(jsonb)',
    'public.aa_status_norm(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  foreach f in array array[
    'public.relatorio_trg_bloqueia()',
    'public.relatorio_trg_salvo_antes()',
    'public.relatorio_trg_salvo_log()',
    'public.relatorio_trg_carro_antes()',
    'public.relatorio_trg_carro_log()',
    'public.relatorio_trg_valor_antes()',
    'public.relatorio_trg_valor_log()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;

-- 10.5 cerebro_leitor (051): SELECT em tudo (inclusive privados); escrita/EXECUTE nunca.
do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    raise notice '060: role cerebro_leitor não existe — grants do cérebro ignorados';
    return;
  end if;

  foreach t in array array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import',
    'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'
  ] loop
    execute format('revoke all on table public.%I from cerebro_leitor', t);
    execute format('grant select on table public.%I to cerebro_leitor', t);
    execute format('drop policy if exists cerebro_leitor_select on public.%I', t);
    execute format('create policy cerebro_leitor_select on public.%I for select to cerebro_leitor using (true)', t);
  end loop;

  execute 'revoke all on table public.aa_avaliacao_vigente from cerebro_leitor';
  execute 'grant select on table public.aa_avaliacao_vigente to cerebro_leitor';

  execute 'revoke all on function public.relatorio_salvar(jsonb), public.relatorio_excluir(uuid), '
          'public.relatorio_restaurar(uuid), public.relatorio_definir_carro(uuid, text, text, text), '
          'public.relatorio_salvar_valor(uuid, text, uuid, numeric, text, integer, text), '
          'public.relatorio_marcar_visita(uuid), public.relatorio_purgar_lixeira(), '
          'public.estoque_registrar_diff(text), public.aa_importar_avaliacoes(jsonb) '
          'from cerebro_leitor';
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 11. REALTIME (postgres_changes respeita o RLS: privado e só-admin valem também aqui)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice '060: publication supabase_realtime não existe — Realtime não configurado';
    return;
  end if;
  foreach t in array array['relatorio_valor', 'relatorio_carro', 'relatorio_salvo', 'estoque_diff_execucao'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 12. VERIFICAÇÃO FINAL (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  c_tabs    constant text[] := array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import', 'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'];
  v_modo    text := current_setting('navesa.m060_modo', true);
  v_sem_rls text;
  v_pol     integer;
  v_restr   integer;
  v_esp     integer;
  v_aberta  text;
  v_definer text;
begin
  select string_agg(c.relname, ', ') into v_sem_rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = any (c_tabs) and not c.relrowsecurity;
  if v_sem_rls is not null then
    raise exception '060: RLS desligado em %', v_sem_rls;
  end if;

  select count(*) filter (where permissive = 'PERMISSIVE' and policyname <> 'cerebro_leitor_select'),
         count(*) filter (where permissive = 'RESTRICTIVE')
    into v_pol, v_restr
    from pg_policies where schemaname = 'public' and tablename = any (c_tabs);
  -- perfil: 6×4 + 6×1 = 30 · logado: 12×1 = 12 · restritivas: 7 privado + 2 visita = 9
  v_esp := case when v_modo = 'perfil' then 30 else 12 end;
  if v_pol <> v_esp or v_restr <> 9 then
    raise exception '060: % policies permissivas (esperado % no modo %) e % restritivas (esperado 9)',
      v_pol, v_esp, v_modo, v_restr;
  end if;

  select string_agg(tablename || '.' || policyname, ', ') into v_aberta
    from pg_policies
   where schemaname = 'public' and tablename = any (c_tabs)
     and ('public' = any (roles) or 'anon' = any (roles));
  if v_aberta is not null then
    raise exception '060: policy aberta para public/anon: %', v_aberta;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into v_definer
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and p.proname in ('relatorio_salvar', 'relatorio_excluir', 'relatorio_restaurar', 'relatorio_definir_carro',
                       'relatorio_salvar_valor', 'relatorio_marcar_visita', 'relatorio_purgar_lixeira',
                       'relatorio_validar_definicao', 'relatorio_corte_padrao', 'relatorio_exigir_admin',
                       'estoque_registrar_diff', 'aa_importar_avaliacoes', 'aa_status_norm',
                       'relatorio_trg_bloqueia', 'relatorio_trg_salvo_antes', 'relatorio_trg_salvo_log',
                       'relatorio_trg_carro_antes', 'relatorio_trg_carro_log', 'relatorio_trg_valor_antes',
                       'relatorio_trg_valor_log');
  if v_definer is distinct from
     'estoque_registrar_diff, relatorio_purgar_lixeira, relatorio_trg_carro_log, relatorio_trg_salvo_log, relatorio_trg_valor_log' then
    raise exception '060: funções SECURITY DEFINER inesperadas: %', v_definer;
  end if;

  if has_table_privilege('anon', 'public.relatorio_valor', 'select')
     or has_table_privilege('authenticated', 'public.relatorio_valor_evento', 'insert')
     or has_table_privilege('authenticated', 'public.estoque_evento', 'insert')
     or has_table_privilege('authenticated', 'public.estoque_estado', 'update')
     or has_table_privilege('authenticated', 'public.relatorio_salvo', 'delete')
     or has_function_privilege('anon', 'public.estoque_registrar_diff(text)', 'execute') then
    raise exception '060: grants errados (anon lê / authenticated escreve em log/estado / apaga relatório)';
  end if;

  raise notice '060 OK: modo %, % permissivas + % restritivas; Realtime em relatorio_valor/carro/salvo e estoque_diff_execucao',
    v_modo, v_pol, v_restr;
end
$$;

-- Auditoria (opcional, depois):
--   select tablename, policyname, permissive, cmd, roles, qual from pg_policies
--    where tablename like 'relatorio%' or tablename like 'estoque\_%' or tablename like 'aa\_%' order by 1, 2;
--   select public.estoque_registrar_diff('manual');   -- 1ª vez: semeadura (0 eventos)

-- ═════════════════════════════════════════════════════════════════════════════
-- B2. FIM CÓPIA 060
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_dif   text;
  v_ordem text;
  v_n     integer;
begin
  perform ensaio_060.fotografar(2);
  v_dif   := ensaio_060.diferencas(false);
  v_ordem := ensaio_060.diferencas(true);
  select count(*) into v_n from ensaio_060.cat where passo = 1;
  perform ensaio_060.ok('B idempotência: 2ª aplicação deixa o catálogo idêntico',
    v_n > 0 and v_dif is null,
    case when v_dif is null
         then format('%s itens iguais (relações, colunas, constraints, policies, triggers, índices, funções, ACL como conjunto, publication)', v_n)
         else E'diferenças (categoria objeto: 1ª → 2ª):\n' || v_dif end);
  if v_ordem is not null then
    perform ensaio_060.reg('B-ordem', 'INFO',
      E'só a ORDEM crua dos itens de ACL mudou (permissões iguais):\n' || v_ordem);
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- C. ESTRUTURAIS (como postgres)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  c_tabs constant text[] := array[
    'relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
    'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
    'aa_avaliacao', 'aa_avaliacao_import', 'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'];
  t       text;
  f       text;
  v_ruim  text := '';
  v_modo  text := current_setting('navesa.m060_modo', true);
  v_esp   text;
begin
  v_esp := case when to_regprocedure('public.auth_is_admin()') is not null
                 and exists (select 1 from pg_policies where schemaname = 'public'
                              and tablename = 'mesa_rodada' and policyname = 'perfil_select')
                then 'perfil' else 'logado' end;
  insert into ensaio_060.ctx values ('modo', v_modo);
  perform ensaio_060.ok('C1 modo das policies segue a 059', v_modo = v_esp,
    format('modo = %s (esperado %s: %s)', v_modo, v_esp,
           case v_esp when 'perfil' then '059 aplicada → só admin' else '059 não aplicada → qualquer logado' end));

  perform ensaio_060.ok('C2 Realtime: relatorio_valor, relatorio_carro, relatorio_salvo, estoque_diff_execucao',
    (select count(*) from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename in ('relatorio_valor', 'relatorio_carro', 'relatorio_salvo', 'estoque_diff_execucao')) = 4,
    'supabase_realtime');

  foreach t in array c_tabs || array['aa_avaliacao_vigente'] loop
    if has_table_privilege('anon', format('public.%I', t), 'select') then v_ruim := v_ruim || t || ' '; end if;
  end loop;
  foreach f in array array[
    'public.relatorio_salvar(jsonb)', 'public.relatorio_excluir(uuid)', 'public.relatorio_restaurar(uuid)',
    'public.relatorio_definir_carro(uuid, text, text, text)',
    'public.relatorio_salvar_valor(uuid, text, uuid, numeric, text, integer, text)',
    'public.relatorio_marcar_visita(uuid)', 'public.relatorio_purgar_lixeira()',
    'public.estoque_registrar_diff(text)', 'public.aa_importar_avaliacoes(jsonb)'] loop
    if has_function_privilege('anon', f, 'execute') then v_ruim := v_ruim || f || ' '; end if;
  end loop;
  perform ensaio_060.ok('C3 anon sem SELECT (13 relações) e sem EXECUTE (9 RPCs)', v_ruim = '',
    case when v_ruim = '' then 'nada liberado para anon' else 'liberado: ' || v_ruim end);

  v_ruim := '';
  foreach t in array array['relatorio_salvo_evento', 'relatorio_carro_evento', 'relatorio_valor_evento',
                           'estoque_estado', 'estoque_evento', 'estoque_diff_execucao'] loop
    if has_table_privilege('authenticated', format('public.%I', t), 'insert')
       or has_table_privilege('authenticated', format('public.%I', t), 'update')
       or has_table_privilege('authenticated', format('public.%I', t), 'delete') then
      v_ruim := v_ruim || t || ' ';
    end if;
  end loop;
  foreach t in array c_tabs loop
    if has_table_privilege('authenticated', format('public.%I', t), 'truncate')
       or has_table_privilege('service_role', format('public.%I', t), 'truncate') then
      v_ruim := v_ruim || t || '(truncate) ';
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.relatorio_salvo', 'delete') then v_ruim := v_ruim || 'relatorio_salvo(delete) '; end if;
  if has_table_privilege('authenticated', 'public.relatorio_valor', 'delete') then v_ruim := v_ruim || 'relatorio_valor(delete) '; end if;
  perform ensaio_060.ok('C4 authenticated não escreve em log/estado/execução; ninguém TRUNCATE; sem DELETE de relatório/célula',
    v_ruim = '', case when v_ruim = '' then 'ok' else 'liberado: ' || v_ruim end);

  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    v_ruim := '';
    foreach t in array c_tabs loop
      if not has_table_privilege('cerebro_leitor', format('public.%I', t), 'select')
         or has_table_privilege('cerebro_leitor', format('public.%I', t), 'insert')
         or has_table_privilege('cerebro_leitor', format('public.%I', t), 'update')
         or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                          and policyname = 'cerebro_leitor_select') then
        v_ruim := v_ruim || t || ' ';
      end if;
    end loop;
    if has_function_privilege('cerebro_leitor', 'public.estoque_registrar_diff(text)', 'execute')
       or has_function_privilege('cerebro_leitor', 'public.relatorio_salvar(jsonb)', 'execute') then
      v_ruim := v_ruim || 'EXECUTE ';
    end if;
    perform ensaio_060.ok('C5 cerebro_leitor: lê as 12 tabelas, não escreve, não executa RPC', v_ruim = '',
      case when v_ruim = '' then 'ok' else 'errado: ' || v_ruim end);
  else
    perform ensaio_060.reg('C5', 'ATENÇÃO', 'role cerebro_leitor não existe neste banco');
  end if;

  perform ensaio_060.ok('C6 corte padrão = 00:00 de ontem (Brasília)',
    public.relatorio_corte_padrao() < now() - interval '24 hours'
      and public.relatorio_corte_padrao() >= now() - interval '48 hours'
      and to_char(public.relatorio_corte_padrao() at time zone 'America/Sao_Paulo', 'HH24:MI:SS') = '00:00:00',
    format('corte = %s', public.relatorio_corte_padrao() at time zone 'America/Sao_Paulo'));

  perform ensaio_060.ok('C7 status do AA normalizado',
    public.aa_status_norm('  aguardando   mesa ') = 'AGUARDANDO MESA'
      and public.aa_status_norm('Utilizado') = 'UTILIZADO'
      and public.aa_status_norm('Avaliação') = 'AVALIACAO'
      and public.aa_status_norm('   ') is null,
    'aguardando mesa / Utilizado / Avaliação / vazio');

  perform ensaio_060.ok('C8 policies restritivas: privado em 7 tabelas + visita própria (2)',
    (select count(*) from pg_policies where schemaname = 'public' and permissive = 'RESTRICTIVE'
       and tablename = any (c_tabs)) = 9,
    format('%s restritivas', (select count(*) from pg_policies where schemaname = 'public'
       and permissive = 'RESTRICTIVE' and tablename = any (c_tabs))));
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- D. COMO O ADMIN: relatório, células, carros, visita, privado
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_060.v('admin_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

-- D1–D4 relatório
do $$
declare
  c_min  constant text := 'a0600000-0000-4000-8000-000000000001';
  c_obs  constant text := 'a0600000-0000-4000-8000-000000000002';
  v_def  jsonb;
  r      jsonb;
  r2     jsonb;
  v_id   uuid;
  v_st   text := '';
begin
  -- ordem decidida: Loja, Placa, ... (doc §5)
  v_def := jsonb_build_object(
    'schemaVersion', 1, 'modo', 'automatico',
    'filtros', jsonb_build_object('versao', 1, 'patios', jsonb_build_array('AEROPORTO')),
    'colunas', jsonb_build_array(
      jsonb_build_object('tipo', 'catalogo', 'key', 'loja'),
      jsonb_build_object('tipo', 'catalogo', 'key', 'placa'),
      jsonb_build_object('tipo', 'catalogo', 'key', 'modelo'),
      jsonb_build_object('tipo', 'preenchivel', 'id', c_min, 'label', 'Valor mínimo', 'formato', 'moeda'),
      jsonb_build_object('tipo', 'preenchivel', 'id', c_obs, 'label', 'Observação', 'formato', 'texto')));
  insert into ensaio_060.ctx values ('c_min', c_min), ('c_obs', c_obs);

  r := public.relatorio_salvar(jsonb_build_object(
         'chave_idempotencia', 'a0600000-0000-4000-8000-0000000000a1',
         'nome', 'Ensaio 060 Pátio', 'definicao', v_def));
  v_id := (r -> 'relatorio' ->> 'id')::uuid;
  insert into ensaio_060.ctx values ('rel', v_id::text);
  r2 := public.relatorio_salvar(jsonb_build_object(
         'chave_idempotencia', 'a0600000-0000-4000-8000-0000000000a1',
         'nome', 'outro nome', 'definicao', v_def));
  perform ensaio_060.ok('D1 criar relatório; mesma chave = mesmo relatório (idempotente)',
    (r ->> 'criado')::boolean and not (r2 ->> 'criado')::boolean
      and (r2 -> 'relatorio' ->> 'id')::uuid = v_id
      and (r -> 'relatorio' ->> 'versao')::int = 1
      and (r -> 'relatorio' ->> 'criado_por') = ensaio_060.v('admin_id'),
    format('id %s', v_id));

  begin
    perform public.relatorio_salvar(jsonb_build_object(
      'chave_idempotencia', 'a0600000-0000-4000-8000-0000000000a2', 'nome', '  ENSAIO 060 pátio ', 'definicao', v_def));
    v_st := v_st || 'nome duplicado passou; ';
  exception when others then if sqlstate <> '23505' then v_st := v_st || 'nome ' || sqlstate || '; '; end if; end;
  begin
    perform public.relatorio_salvar(jsonb_build_object(
      'chave_idempotencia', 'a0600000-0000-4000-8000-0000000000a3', 'nome', 'Ensaio 060 ruim',
      'definicao', jsonb_build_object('colunas', jsonb_build_array())));
    v_st := v_st || 'sem colunas passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'sem colunas ' || sqlstate || '; '; end if; end;
  begin
    perform public.relatorio_salvar(jsonb_build_object(
      'chave_idempotencia', 'a0600000-0000-4000-8000-0000000000a4', 'nome', 'Ensaio 060 ruim 2',
      'definicao', jsonb_build_object('colunas', jsonb_build_array(
        jsonb_build_object('tipo', 'preenchivel', 'id', c_min, 'label', 'A', 'formato', 'moeda'),
        jsonb_build_object('tipo', 'preenchivel', 'id', c_min, 'label', 'B', 'formato', 'dinheiro')))));
    v_st := v_st || 'coluna inválida passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'coluna ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('D2 recusa nome repetido (sem caixa/espaços) e definição inválida', v_st = '',
    case when v_st = '' then '23505 / 22023' else v_st end);

  -- D3 editar com trava
  r := public.relatorio_salvar(jsonb_build_object('id', v_id, 'versao_esperada', 1, 'nome', 'Ensaio 060 Pátio Aeroporto'));
  r2 := public.relatorio_salvar(jsonb_build_object('id', v_id, 'versao_esperada', 1, 'nome', 'Ensaio 060 outro'));
  perform ensaio_060.ok('D3 editar definição: versão certa grava; versão velha → conflito sem gravar',
    r ->> 'status' = 'ok' and (r -> 'relatorio' ->> 'versao')::int = 2
      and r2 ->> 'status' = 'conflito' and r2 -> 'relatorio' ->> 'nome' = 'Ensaio 060 Pátio Aeroporto',
    format('%s / %s', r ->> 'status', r2 ->> 'status'));

  -- D4 não pode remover coluna preenchível nem trocar texto ↔ número
  v_st := '';
  begin
    perform public.relatorio_salvar(jsonb_build_object('id', v_id, 'versao_esperada', 2,
      'definicao', v_def #- '{colunas,3}'));
    v_st := v_st || 'remover passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'remover ' || sqlstate || '; '; end if; end;
  begin
    perform public.relatorio_salvar(jsonb_build_object('id', v_id, 'versao_esperada', 2,
      'definicao', jsonb_set(v_def, '{colunas,4,formato}', '"moeda"')));
    v_st := v_st || 'texto→moeda passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'tipo ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('D4 coluna preenchível não some nem troca texto ↔ número (usar arquivada)', v_st = '',
    case when v_st = '' then '22023 nas duas' else v_st end);
end
$$;

-- D5–D9 células
do $$
declare
  v_rel  uuid := ensaio_060.v('rel')::uuid;
  c_min  uuid := ensaio_060.v('c_min')::uuid;
  c_obs  uuid := ensaio_060.v('c_obs')::uuid;
  x      text := ensaio_060.v('x_chassi');
  pl     text := ensaio_060.v('x_placa');
  r      jsonb;
  v_st   text := '';
  v_ev   bigint;
begin
  r := public.relatorio_salvar_valor(v_rel, x, c_min, 50000.004, null, 0, pl);
  perform ensaio_060.ok('D5a célula nova (versão 0) grava, arredonda ao centavo',
    r ->> 'status' = 'ok' and (r -> 'celula' ->> 'valor_num')::numeric = 50000.00
      and (r -> 'celula' ->> 'versao')::int = 1, r::text);

  select count(*) into v_ev from public.relatorio_valor_evento where relatorio_id = v_rel;
  r := public.relatorio_salvar_valor(v_rel, x, c_min, 50000, null, 1);
  perform ensaio_060.ok('D5b mesmo valor → sem_mudanca, sem evento',
    r ->> 'status' = 'sem_mudanca'
      and (select count(*) from public.relatorio_valor_evento where relatorio_id = v_rel) = v_ev, r ->> 'status');

  r := public.relatorio_salvar_valor(v_rel, x, c_min, 51000, null, 1, pl);
  perform ensaio_060.ok('D5c versão certa → grava, versão 2', r ->> 'status' = 'ok' and (r -> 'celula' ->> 'versao')::int = 2, r::text);

  select count(*) into v_ev from public.relatorio_valor_evento where relatorio_id = v_rel;
  r := public.relatorio_salvar_valor(v_rel, x, c_min, 52000, null, 1);
  perform ensaio_060.ok('D5d versão velha → conflito com valor/autor atuais, nada gravado',
    r ->> 'status' = 'conflito' and (r -> 'celula' ->> 'valor_num')::numeric = 51000
      and r -> 'celula' ->> 'atualizado_por' = ensaio_060.v('admin_id')
      and (select count(*) from public.relatorio_valor_evento where relatorio_id = v_rel) = v_ev, r::text);

  r := public.relatorio_salvar_valor(v_rel, x, c_min, 51000, null, 1);
  perform ensaio_060.ok('D5e versão velha com o mesmo valor → sem_mudanca', r ->> 'status' = 'sem_mudanca', r ->> 'status');

  begin perform public.relatorio_salvar_valor(v_rel, x, c_min, null, 'abc', 2); v_st := v_st || 'texto em moeda passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'texto em moeda ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_salvar_valor(v_rel, x, c_obs, 10, null, 0); v_st := v_st || 'número em texto passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'número em texto ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_salvar_valor(v_rel, x, c_min, -1, null, 2); v_st := v_st || 'negativo passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'negativo ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_salvar_valor(v_rel, x, gen_random_uuid(), 1, null, 0); v_st := v_st || 'coluna inexistente passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'coluna ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_salvar_valor(v_rel, ' ', c_min, 1, null, 0); v_st := v_st || 'chassi vazio passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'chassi ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_salvar_valor(v_rel, x, c_obs, null, repeat('x', 1001), 0); v_st := v_st || '1001 chars passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || '1001 ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('D6 validações (texto em moeda, número em texto, negativo, coluna, chassi, 1001 chars)',
    v_st = '', case when v_st = '' then 'todas 22023' else v_st end);

  r := public.relatorio_salvar_valor(v_rel, x, c_obs, null, '  carro bom  ', 0, pl);
  perform ensaio_060.ok('D7a observação grava texto aparado', r -> 'celula' ->> 'valor_texto' = 'carro bom', r::text);
  r := public.relatorio_salvar_valor(v_rel, x, c_min, null, null, 2, pl);
  perform ensaio_060.ok('D7b apagar (NULL) com versão certa: linha fica, valor NULL, versão 3',
    r ->> 'status' = 'ok' and r -> 'celula' ->> 'valor_num' is null and (r -> 'celula' ->> 'versao')::int = 3, r::text);

  perform ensaio_060.ok('D8 histórico por trigger: 4 eventos, rótulo e placa do momento, origem tela, autor',
    (select count(*) from public.relatorio_valor_evento where relatorio_id = v_rel and chassi = x) = 4
      and exists (select 1 from public.relatorio_valor_evento
                   where relatorio_id = v_rel and chassi = x and coluna_id = c_min and depois_num = 50000
                     and coluna_label = 'Valor mínimo' and placa = pl and origem = 'tela'
                     and criado_por = ensaio_060.v('admin_id')::uuid)
      and exists (select 1 from public.relatorio_valor_evento
                   where relatorio_id = v_rel and chassi = x and coluna_id = c_min and antes_num = 51000 and depois_num is null),
    format('%s eventos', (select count(*) from public.relatorio_valor_evento where relatorio_id = v_rel and chassi = x)));

  update public.relatorio_valor set valor_num = 53000 where relatorio_id = v_rel and chassi = x and coluna_id = c_min;
  perform ensaio_060.ok('D9 UPDATE direto versiona (4) e loga com origem sql',
    (select versao from public.relatorio_valor where relatorio_id = v_rel and chassi = x and coluna_id = c_min) = 4
      and exists (select 1 from public.relatorio_valor_evento
                   where relatorio_id = v_rel and chassi = x and depois_num = 53000 and origem = 'sql'),
    'ok');

  v_st := '';
  begin delete from public.relatorio_valor where relatorio_id = v_rel; v_st := v_st || 'delete célula passou; ';
  exception when others then if sqlstate not in ('42501', '23514') then v_st := v_st || 'delete célula ' || sqlstate || '; '; end if; end;
  begin delete from public.relatorio_salvo where id = v_rel; v_st := v_st || 'delete relatório passou; ';
  exception when others then if sqlstate not in ('42501', '23514') then v_st := v_st || 'delete rel ' || sqlstate || '; '; end if; end;
  begin update public.relatorio_valor_evento set depois_num = 1 where relatorio_id = v_rel; v_st := v_st || 'update log passou; ';
  exception when others then if sqlstate not in ('42501', '23514') then v_st := v_st || 'update log ' || sqlstate || '; '; end if; end;
  begin insert into public.relatorio_valor_evento (relatorio_id, chassi, coluna_id, origem) values (v_rel, x, c_min, 'tela');
        v_st := v_st || 'forjar log passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'forjar ' || sqlstate || '; '; end if; end;
  begin update public.estoque_estado set no_estoque = false; v_st := v_st || 'estado passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'estado ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('D10 admin não apaga célula/relatório, não altera nem forja log, não mexe no estado',
    v_st = '', case when v_st = '' then 'tudo recusado' else v_st end);
end
$$;

-- D11 carros à mão, D12 arquivar coluna, D13 histórico da definição, D14 privado
do $$
declare
  v_rel  uuid := ensaio_060.v('rel')::uuid;
  x      text := ensaio_060.v('x_chassi');
  y      text := ensaio_060.v('y_chassi');
  r      jsonb;
  v_def  jsonb;
  v_st   text := '';
  v_priv uuid;
begin
  r := public.relatorio_definir_carro(v_rel, y, 'incluir');
  perform public.relatorio_definir_carro(v_rel, x, 'ocultar');
  perform public.relatorio_definir_carro(v_rel, x, 'ocultar');   -- repetido: sem evento novo
  perform public.relatorio_definir_carro(v_rel, y, null);        -- desfazer
  begin perform public.relatorio_definir_carro(v_rel, 'ENSAIO060NAOEXISTE', 'incluir'); v_st := 'incluir fora do estoque passou';
  exception when others then if sqlstate <> '23514' then v_st := 'incluir fora ' || sqlstate; end if; end;
  perform ensaio_060.ok('D11 incluir (pega a placa do estoque), ocultar, repetir, desfazer; fora do estoque recusado',
    r -> 'carro' ->> 'placa' is not null
      and (select acao from public.relatorio_carro where relatorio_id = v_rel and chassi = x) = 'ocultar'
      and not exists (select 1 from public.relatorio_carro where relatorio_id = v_rel and chassi = y)
      and (select count(*) from public.relatorio_carro_evento where relatorio_id = v_rel) = 3
      and exists (select 1 from public.relatorio_carro_evento
                   where relatorio_id = v_rel and chassi = x and acao_depois = 'ocultar'
                     and criado_por = ensaio_060.v('admin_id')::uuid)
      and v_st = '',
    format('%s eventos; %s', (select count(*) from public.relatorio_carro_evento where relatorio_id = v_rel), v_st));

  -- arquivar a coluna Observação: valores ficam, gravação recusada
  select definicao into v_def from public.relatorio_salvo where id = v_rel;
  r := public.relatorio_salvar(jsonb_build_object('id', v_rel, 'versao_esperada',
         (select versao from public.relatorio_salvo where id = v_rel),
         'definicao', jsonb_set(v_def, '{colunas,4,arquivada}', 'true')));
  v_st := '';
  begin perform public.relatorio_salvar_valor(v_rel, x, ensaio_060.v('c_obs')::uuid, null, 'nova', 1); v_st := 'gravou em arquivada';
  exception when others then if sqlstate <> '23514' then v_st := 'arquivada ' || sqlstate; end if; end;
  perform ensaio_060.ok('D12 coluna arquivada: definição aceita, valor antigo fica, gravação recusada',
    r ->> 'status' = 'ok' and v_st = ''
      and exists (select 1 from public.relatorio_valor where relatorio_id = v_rel and coluna_id = ensaio_060.v('c_obs')::uuid),
    coalesce(nullif(v_st, ''), r ->> 'status'));

  perform ensaio_060.ok('D13 histórico da definição (criado + 2 edições)',
    (select array_agg(tipo order by id) from public.relatorio_salvo_evento where relatorio_id = v_rel)
      = array['criado', 'editado', 'editado'],
    (select array_agg(tipo order by id)::text from public.relatorio_salvo_evento where relatorio_id = v_rel));

  -- relatório PRIVADO do admin
  r := public.relatorio_salvar(jsonb_build_object(
         'chave_idempotencia', 'a0600000-0000-4000-8000-0000000000b1', 'nome', 'Ensaio 060 privado',
         'privado', true, 'definicao', v_def));
  v_priv := (r -> 'relatorio' ->> 'id')::uuid;
  insert into ensaio_060.ctx values ('rel_priv', v_priv::text);
  r := public.relatorio_salvar_valor(v_priv, x, ensaio_060.v('c_min')::uuid, 1234, null, 0);
  perform public.relatorio_definir_carro(v_priv, y, 'incluir');
  perform ensaio_060.ok('D14 admin cria relatório privado e usa normalmente',
    r ->> 'status' = 'ok' and (select privado from public.relatorio_salvo where id = v_priv), r ->> 'status');
end
$$;

-- D15 visita: 1ª abertura e reabertura na mesma visita
do $$
declare
  v_rel uuid := ensaio_060.v('rel')::uuid;
  r1 jsonb;
  r2 jsonb;
begin
  r1 := public.relatorio_marcar_visita(v_rel);
  r2 := public.relatorio_marcar_visita(v_rel);
  perform ensaio_060.ok('D15 1ª visita: corte = 00:00 de ontem; reabrir logo = mesmo corte',
    (r1 ->> 'primeira')::boolean
      and (r1 ->> 'corte')::timestamptz = public.relatorio_corte_padrao()
      and (r2 ->> 'corte')::timestamptz = public.relatorio_corte_padrao(),
    format('%s / %s', r1, r2));
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- visita de 2 h atrás: a próxima abertura vira visita nova e o corte é o início da anterior
update public.relatorio_visita set visto_em = now() - interval '2 hours'
 where relatorio_id = ensaio_060.v('rel')::uuid and user_id = ensaio_060.v('admin_id')::uuid;

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_060.v('admin_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare r jsonb;
begin
  r := public.relatorio_marcar_visita(ensaio_060.v('rel')::uuid);
  perform ensaio_060.ok('D16 nova visita (> 30 min): corte = início da visita anterior',
    not (r ->> 'primeira')::boolean
      and (r ->> 'corte')::timestamptz between now() - interval '2 hours 1 minute' and now() - interval '1 hour 59 minutes',
    r::text);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- E. 2º ADMIN (fictício): vê e edita o relatório público; não vê o privado
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_060.v('b_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_rel  uuid := ensaio_060.v('rel')::uuid;
  v_priv uuid := ensaio_060.v('rel_priv')::uuid;
  x      text := ensaio_060.v('x_chassi');
  r      jsonb;
  v_st   text := '';
  v_n    bigint;
begin
  r := public.relatorio_salvar_valor(v_rel, x, ensaio_060.v('c_min')::uuid, 54000, null, 4);
  perform ensaio_060.ok('E1 2º admin vê o relatório público, os valores e edita',
    exists (select 1 from public.relatorio_salvo where id = v_rel)
      and (select count(*) from public.relatorio_valor where relatorio_id = v_rel) = 2
      and r ->> 'status' = 'ok' and r -> 'celula' ->> 'atualizado_por' = ensaio_060.v('b_id'),
    r::text);

  select (select count(*) from public.relatorio_salvo where id = v_priv)
       + (select count(*) from public.relatorio_valor where relatorio_id = v_priv)
       + (select count(*) from public.relatorio_carro where relatorio_id = v_priv)
       + (select count(*) from public.relatorio_valor_evento where relatorio_id = v_priv)
       + (select count(*) from public.relatorio_carro_evento where relatorio_id = v_priv)
       + (select count(*) from public.relatorio_salvo_evento where relatorio_id = v_priv)
    into v_n;
  perform ensaio_060.ok('E2 relatório privado de outro admin: 0 linhas em tudo', v_n = 0, format('%s linhas', v_n));

  begin perform public.relatorio_salvar_valor(v_priv, x, ensaio_060.v('c_min')::uuid, 1, null, 1); v_st := v_st || 'gravou no privado; ';
  exception when others then if sqlstate <> 'P0002' then v_st := v_st || 'privado ' || sqlstate || '; '; end if; end;
  begin
    perform public.relatorio_salvar(jsonb_build_object('id', v_rel, 'privado', true,
      'versao_esperada', (select versao from public.relatorio_salvo where id = v_rel)));
    v_st := v_st || 'tornou privado o relatório do outro; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'privacidade ' || sqlstate || '; '; end if; end;
  begin
    insert into public.relatorio_visita (relatorio_id, user_id) values (v_rel, ensaio_060.v('admin_id')::uuid);
    v_st := v_st || 'gravou visita de outro; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'visita ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('E3 2º admin não grava no privado, não torna privado o do outro, não grava visita alheia',
    v_st = '', case when v_st = '' then 'P0002 / 42501 / 42501' else v_st end);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- F. LIXEIRA E PURGA
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_060.v('admin_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_rel uuid := ensaio_060.v('rel')::uuid;
  r     jsonb;
  v_st  text := '';
begin
  r := public.relatorio_excluir(v_rel);
  begin perform public.relatorio_salvar_valor(v_rel, ensaio_060.v('x_chassi'), ensaio_060.v('c_min')::uuid, 1, null, 5);
        v_st := 'gravou na lixeira';
  exception when others then if sqlstate <> '23514' then v_st := 'lixeira ' || sqlstate; end if; end;
  perform ensaio_060.ok('F1 excluir = lixeira (excluido_em/por); célula de relatório na lixeira é recusada',
    r -> 'relatorio' ->> 'excluido_em' is not null and r -> 'relatorio' ->> 'excluido_por' = ensaio_060.v('admin_id')
      and v_st = '', coalesce(nullif(v_st, ''), 'ok'));

  r := public.relatorio_restaurar(v_rel);
  perform ensaio_060.ok('F2 restaurar volta o relatório com os valores',
    r ->> 'status' = 'ok' and r -> 'relatorio' ->> 'excluido_em' is null
      and (select count(*) from public.relatorio_valor where relatorio_id = v_rel) = 2, r ->> 'status');
  perform public.relatorio_excluir(v_rel);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- 31 dias na lixeira → purga apaga de vez (com valores e históricos); o privado fica
update public.relatorio_salvo set excluido_em = now() - interval '31 days' where id = ensaio_060.v('rel')::uuid;

do $$
declare
  v_rel uuid := ensaio_060.v('rel')::uuid;
  v_n   integer;
begin
  v_n := public.relatorio_purgar_lixeira();
  perform ensaio_060.ok('F3 purga: relatório > 30 dias na lixeira some com valores, carros, visitas e históricos',
    v_n >= 1
      and not exists (select 1 from public.relatorio_salvo where id = v_rel)
      and not exists (select 1 from public.relatorio_valor where relatorio_id = v_rel)
      and not exists (select 1 from public.relatorio_valor_evento where relatorio_id = v_rel)
      and not exists (select 1 from public.relatorio_carro_evento where relatorio_id = v_rel)
      and not exists (select 1 from public.relatorio_visita where relatorio_id = v_rel)
      and exists (select 1 from public.relatorio_salvo where id = ensaio_060.v('rel_priv')::uuid)
      and coalesce(current_setting('navesa.relatorio_purga', true), '') = '',
    format('%s apagado(s)', v_n));
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- G. DIFF DO ESTOQUE (como postgres = mesmo caminho do service_role)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  r      jsonb;
  v_dist integer;
begin
  select count(distinct chassi) into v_dist from public.veiculos_atual where coalesce(btrim(chassi), '') <> '';
  if exists (select 1 from public.estoque_estado) then
    perform ensaio_060.reg('G0', 'INFO', 'estoque_estado já tinha linhas: zerado só nesta transação para testar a semeadura');
    delete from public.estoque_estado;
  end if;

  r := public.estoque_registrar_diff('manual');
  perform ensaio_060.ok('G1 1ª execução só semeia (0 eventos, estado = estoque inteiro)',
    (r ->> 'semeadura')::boolean
      and (select count(*) from public.estoque_evento where execucao_id = (r ->> 'execucao_id')::bigint) = 0
      and (select count(*) from public.estoque_estado where no_estoque) = v_dist,
    format('%s; estado = %s (esperado %s)', r, (select count(*) from public.estoque_estado), v_dist));

  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G2 2ª execução seguida = 0 eventos (idempotente)',
    not (r ->> 'semeadura')::boolean
      and (select eventos from public.estoque_diff_execucao where id = (r ->> 'execucao_id')::bigint) = 0,
    r::text);
end
$$;

-- G3 gasto novo (revisões +850)
update public.veiculos set custo_revisoes = coalesce(custo_revisoes, 0) + 850
 where id = ensaio_060.v('x_id')::bigint;

do $$
declare r jsonb;
begin
  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G3 gasto por categoria vira 1 evento (custo_revisoes +850)',
    (r ->> 'campos')::int = 1
      and exists (select 1 from public.estoque_evento
                   where execucao_id = (r ->> 'execucao_id')::bigint and chassi = ensaio_060.v('x_chassi')
                     and tipo = 'campo' and campo = 'custo_revisoes' and origem = 'nbs'
                     and coalesce(depois, 0) - coalesce(antes, 0) = 850),
    r::text);
end
$$;

-- G4 mudou de pátio e de loja
update public.veiculos set patio = 'ENSAIO060', cod_empresa = 99960 where id = ensaio_060.v('y_id')::bigint;

do $$
declare r jsonb;
begin
  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G4 mudou_patio e mudou_loja (texto antes/depois)',
    (r ->> 'mudaram_patio')::int = 1 and (r ->> 'mudaram_loja')::int = 1 and (r ->> 'sairam')::int = 0
      and exists (select 1 from public.estoque_evento where execucao_id = (r ->> 'execucao_id')::bigint
                   and chassi = ensaio_060.v('y_chassi') and tipo = 'mudou_patio' and depois_texto = 'ENSAIO060'
                   and antes_texto is not distinct from nullif(ensaio_060.v('y_patio'), ''))
      and exists (select 1 from public.estoque_evento where execucao_id = (r ->> 'execucao_id')::bigint
                   and chassi = ensaio_060.v('y_chassi') and tipo = 'mudou_loja' and depois_texto = '99960'),
    r::text);
end
$$;

update public.veiculos
   set patio = nullif(ensaio_060.v('y_patio'), ''), cod_empresa = nullif(ensaio_060.v('y_loja'), '')::integer
 where id = ensaio_060.v('y_id')::bigint;

-- G5 o carro sai do estoque (some do snapshot atual) e depois volta
create table ensaio_060.bkp_y as select * from public.veiculos where id = ensaio_060.v('y_id')::bigint;
delete from public.veiculos where id = ensaio_060.v('y_id')::bigint;

do $$
declare r jsonb;
begin
  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G5 saída: 1 evento saiu (sem mudou_* junto), estado fora do estoque',
    (r ->> 'sairam')::int = 1 and (r ->> 'mudaram_patio')::int = 0
      and (select not no_estoque and saiu_em is not null from public.estoque_estado where chassi = ensaio_060.v('y_chassi'))
      and exists (select 1 from public.estoque_evento where execucao_id = (r ->> 'execucao_id')::bigint
                   and chassi = ensaio_060.v('y_chassi') and tipo = 'saiu'),
    r::text);
end
$$;

insert into public.veiculos select * from ensaio_060.bkp_y;

do $$
declare r jsonb;
begin
  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G6 volta: 1 evento entrou, voltou_em preenchido (selo "voltou")',
    (r ->> 'entraram')::int = 1 and (r ->> 'sairam')::int = 0 and (r ->> 'campos')::int = 0
      and (select no_estoque and voltou_em is not null from public.estoque_estado where chassi = ensaio_060.v('y_chassi')),
    r::text);
end
$$;

-- G7 sync parcial: 25% do estoque atual some (fica com 75% < 80%)
create table ensaio_060.bkp_parcial as
  select v.* from public.veiculos v
   where v.id in (select id from public.veiculos_atual order by id
                   limit ceil(ensaio_060.v('n_estoque')::numeric * 0.25)::integer);
delete from public.veiculos where id in (select id from ensaio_060.bkp_parcial);

do $$
declare r jsonb;
begin
  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G7 sync parcial (< 80%) NÃO gera saídas e registra alerta',
    (r ->> 'saidas_suprimidas')::boolean and (r ->> 'sairam')::int = 0
      and (select alerta is not null and saidas_suprimidas from public.estoque_diff_execucao
            where id = (r ->> 'execucao_id')::bigint)
      and (select count(*) from public.estoque_estado where not no_estoque) = 0,
    r::text);
end
$$;

insert into public.veiculos select * from ensaio_060.bkp_parcial;

do $$
declare r jsonb;
begin
  r := public.estoque_registrar_diff('nbs');
  perform ensaio_060.ok('G8 sync normal depois do parcial = 0 eventos',
    (select eventos from public.estoque_diff_execucao where id = (r ->> 'execucao_id')::bigint) = 0, r::text);
end
$$;

-- G9 FIPE confirmada muda
do $$
declare
  z text;
  r jsonb;
begin
  select f.chassi into z
    from public.fipe_batch f
    join public.veiculos_atual v on v.chassi = f.chassi
   where f.score >= 0.6 and f.plausibilidade_verificada and coalesce(f.fipe_referencia, '') <> '' and f.preco_fipe > 0
   order by f.chassi limit 1;
  if z is null then
    perform ensaio_060.reg('G9 FIPE confirmada vira evento origem fipe', 'ATENÇÃO', 'nenhum carro com FIPE confirmada');
    return;
  end if;
  update public.fipe_batch set preco_fipe = preco_fipe + 1000 where chassi = z;
  r := public.estoque_registrar_diff('fipe');
  perform ensaio_060.ok('G9 FIPE confirmada vira evento origem fipe (+1000)',
    (r ->> 'campos')::int = 1
      and exists (select 1 from public.estoque_evento
                   where execucao_id = (r ->> 'execucao_id')::bigint and chassi = z
                     and campo = 'fipe' and origem = 'fipe' and depois - antes = 1000),
    r::text);
end
$$;

-- G10 logs append-only até para o dono
do $$
declare v_st text := '';
begin
  begin update public.estoque_evento set antes = 0 where id = (select max(id) from public.estoque_evento);
        v_st := v_st || 'update passou; ';
  exception when others then if sqlstate <> '23514' then v_st := v_st || 'update ' || sqlstate || '; '; end if; end;
  begin delete from public.estoque_evento where id = (select max(id) from public.estoque_evento);
        v_st := v_st || 'delete passou; ';
  exception when others then if sqlstate <> '23514' then v_st := v_st || 'delete ' || sqlstate || '; '; end if; end;
  begin update public.relatorio_salvo_evento set tipo = 'editado' where id = (select max(id) from public.relatorio_salvo_evento);
        v_st := v_st || 'update def passou; ';
  exception when others then if sqlstate <> '23514' then v_st := v_st || 'update def ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('G10 logs append-only até como postgres (fora da purga)', v_st = '',
    case when v_st = '' then 'UPDATE/DELETE barrados pelo trigger' else v_st end);
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- H. IMPORT DO AA (como o admin)
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_060.v('admin_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  pl     text := ensaio_060.v('x_placa');
  pl_h   text;
  v_sha1 text := encode(sha256(convert_to('ensaio-060-arquivo-1', 'UTF8')), 'hex');
  v_sha2 text := encode(sha256(convert_to('ensaio-060-arquivo-2', 'UTF8')), 'hex');
  r      jsonb;
  v_n    bigint;
  v_st   text := '';
  v_aa_x boolean;
begin
  pl_h := lower(left(pl, 3)) || '-' || substr(pl, 4);   -- "abc-1d23": testa a normalização
  select exists (select 1 from public.aa_avaliacao_vigente where placa_norm = pl and confiavel) into v_aa_x;

  r := public.aa_importar_avaliacoes(jsonb_build_object(
    'arquivo_nome', 'ensaio-060.xls',
    'arquivo_sha256', v_sha1,
    'linhas', jsonb_build_array(
      jsonb_build_object('aa_id', -9060001, 'data_avaliacao', '2026-12-09T10:00:00-03:00', 'status', 'Avaliado',        'placa', 'ENS-0A60', 'valor_avaliado', 1000,   'valor_top_dealer', 100),
      jsonb_build_object('aa_id', -9060002, 'data_avaliacao', '2026-12-01T10:00:00-03:00', 'status', 'Aguardando Mesa', 'placa', 'ENS0A60',  'valor_avaliado', 100000, 'valor_top_dealer', 5000),
      jsonb_build_object('aa_id', -9060003, 'data_avaliacao', '2026-11-01T10:00:00-03:00', 'status', 'REPASSE',         'placa', 'ens0a60',  'valor_avaliado', 110000, 'valor_top_dealer', 6000),
      jsonb_build_object('aa_id', -9060004, 'data_avaliacao', '2026-10-01T10:00:00-03:00', 'status', 'Utilizado',       'placa', 'ENS0A60',  'valor_avaliado', 120000, 'valor_top_dealer', 7000),
      jsonb_build_object('aa_id', -9060005, 'data_avaliacao', '2026-12-09T10:00:00-03:00', 'status', 'AVALIADO',        'placa', 'ENS0B60',  'valor_avaliado', 1,      'valor_top_dealer', 1),
      jsonb_build_object('aa_id', -9060006, 'data_avaliacao', '2026-12-08T10:00:00-03:00', 'status', 'Desativado',      'placa', 'ENS0B60',  'valor_avaliado', 2,      'valor_top_dealer', 2),
      jsonb_build_object('aa_id', -9060007, 'data_avaliacao', '2026-11-01T10:00:00-03:00', 'status', 'REPASSE',         'placa', 'ENS0C60',  'valor_avaliado', 1,      'valor_top_dealer', 1),
      jsonb_build_object('aa_id', -9060008, 'data_avaliacao', '2026-11-20T10:00:00-03:00', 'status', 'REPASSE',         'placa', 'ENS0C60',  'valor_avaliado', 2,      'valor_top_dealer', 2),
      jsonb_build_object('aa_id', -9060009, 'data_avaliacao', '2026-12-05T10:00:00-03:00', 'status', 'utilizado',       'placa', pl_h,       'valor_avaliado', 170000, 'valor_top_dealer', 25000),
      jsonb_build_object('aa_id', -9060010, 'data_avaliacao', '2026-12-05T10:00:00-03:00', 'status', 'AVALIADO',        'placa', 'ENS0D60',  'valor_avaliado', 3,      'valor_top_dealer', 3),
      jsonb_build_object('aa_id', -9060010, 'data_avaliacao', '2026-12-05T10:00:00-03:00', 'status', 'Repasse',         'placa', 'ENS0D60',  'valor_avaliado', 4,      'valor_top_dealer', 4)
    )));
  perform ensaio_060.ok('H1 import: 11 lidas, 10 distintas, 10 inseridas',
    (r ->> 'novo')::boolean and (r ->> 'lidas')::int = 11 and (r ->> 'distintas')::int = 10
      and (r ->> 'inseridas')::int = 10 and (r ->> 'atualizadas')::int = 0,
    r::text);

  perform ensaio_060.ok('H2a prioridade: UTILIZADO antigo vence REPASSE/AGUARDANDO MESA/AVALIADO mais novos',
    (select aa_id = -9060004 and confiavel and valor_avaliado = 120000 and valor_top_dealer = 7000
       from public.aa_avaliacao_vigente where placa_norm = 'ENS0A60'),
    (select format('escolhida %s (%s)', aa_id, status) from public.aa_avaliacao_vigente where placa_norm = 'ENS0A60'));
  perform ensaio_060.ok('H2b só AVALIADO/DESATIVADO → não confiável (usa NBS)',
    (select not confiavel from public.aa_avaliacao_vigente where placa_norm = 'ENS0B60'),
    (select format('escolhida %s (%s) confiavel=%s', aa_id, status, confiavel) from public.aa_avaliacao_vigente where placa_norm = 'ENS0B60'));
  perform ensaio_060.ok('H2c mesmo status → a mais recente',
    (select aa_id = -9060008 from public.aa_avaliacao_vigente where placa_norm = 'ENS0C60'),
    (select format('escolhida %s', aa_id) from public.aa_avaliacao_vigente where placa_norm = 'ENS0C60'));
  perform ensaio_060.ok('H2d aa_id repetido no arquivo → vale a última ocorrência',
    (select status = 'REPASSE' and confiavel from public.aa_avaliacao_vigente where placa_norm = 'ENS0D60'),
    (select format('status %s', status) from public.aa_avaliacao_vigente where placa_norm = 'ENS0D60'));
  perform ensaio_060.ok('H2e status normalizado; placa com hífen/minúscula casa',
    (select status from public.aa_avaliacao where aa_id = -9060002) = 'AGUARDANDO MESA'
      and (select placa_norm from public.aa_avaliacao where aa_id = -9060009) = pl,
    format('placa enviada %s → %s', pl_h, (select placa_norm from public.aa_avaliacao where aa_id = -9060009)));

  if v_aa_x then
    perform ensaio_060.reg('H3 import do AA dispara o diff (origem aa)', 'ATENÇÃO',
      'carro X já tinha avaliação confiável real; conferir r.diff: ' || coalesce(r ->> 'diff', ''));
  else
    perform ensaio_060.ok('H3 import do AA dispara o diff: X ganha custo AA 170000 e valoriza 25000',
      r -> 'diff' ->> 'erro' is null
        and exists (select 1 from public.estoque_evento
                     where chassi = ensaio_060.v('x_chassi') and campo = 'aa_valor_avaliado' and depois = 170000 and origem = 'aa')
        and exists (select 1 from public.estoque_evento
                     where chassi = ensaio_060.v('x_chassi') and campo = 'aa_valor_top_dealer' and depois = 25000 and origem = 'aa'),
      coalesce(r ->> 'diff', 'sem diff'));
  end if;

  select count(*) into v_n from public.aa_avaliacao;
  r := public.aa_importar_avaliacoes(jsonb_build_object('arquivo_nome', 'ensaio-060 (cópia).xls',
         'arquivo_sha256', upper(v_sha1),
         'linhas', jsonb_build_array(jsonb_build_object('aa_id', -9060099, 'status', 'REPASSE', 'placa', 'ENS0Z60'))));
  perform ensaio_060.ok('H4 mesmo sha256 (até em maiúsculas) = no-op',
    not (r ->> 'novo')::boolean and (select count(*) from public.aa_avaliacao) = v_n, r::text);

  r := public.aa_importar_avaliacoes(jsonb_build_object('arquivo_nome', 'ensaio-060-2.xls',
         'arquivo_sha256', v_sha2,
         'linhas', jsonb_build_array(
           jsonb_build_object('aa_id', -9060009, 'data_avaliacao', '2026-12-05T10:00:00-03:00', 'status', 'AVALIADO',
                              'placa', pl_h, 'valor_avaliado', 170000, 'valor_top_dealer', 25000),
           jsonb_build_object('aa_id', -9060004, 'data_avaliacao', '2026-10-01T10:00:00-03:00', 'status', 'Utilizado',
                              'placa', 'ENS0A60', 'valor_avaliado', 120000, 'valor_top_dealer', 7000))));
  perform ensaio_060.ok('H5 reimport: 1 atualizada, 1 sem mudança; X volta para NBS (evento depois = NULL)',
    (r ->> 'atualizadas')::int = 1 and (r ->> 'sem_mudanca')::int = 1 and (r ->> 'inseridas')::int = 0
      and (v_aa_x or exists (select 1 from public.estoque_evento
                              where chassi = ensaio_060.v('x_chassi') and campo = 'aa_valor_avaliado'
                                and antes = 170000 and depois is null)),
    r::text);

  begin perform public.aa_importar_avaliacoes(jsonb_build_object('arquivo_sha256', 'xyz', 'linhas', jsonb_build_array()));
        v_st := v_st || 'sha ruim passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'sha ' || sqlstate || '; '; end if; end;
  begin perform public.aa_importar_avaliacoes(jsonb_build_object('arquivo_sha256', repeat('c', 64),
          'linhas', jsonb_build_array(jsonb_build_object('aa_id', 1, 'placa', 'ABC1D23'))));
        v_st := v_st || 'sem status passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'sem status ' || sqlstate || '; '; end if; end;
  begin perform public.aa_importar_avaliacoes(jsonb_build_object('arquivo_sha256', repeat('d', 64),
          'linhas', jsonb_build_array(jsonb_build_object('aa_id', 'A12', 'status', 'REPASSE'))));
        v_st := v_st || 'aa_id texto passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'aa_id ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('H6 import recusa sha inválido, linha sem status, aa_id não numérico', v_st = '',
    case when v_st = '' then 'todas 22023' else v_st end);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- I. VENDEDOR DE TESTE (só com a 059 aplicada: modo perfil)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_cod text;
  v_uid uuid;
begin
  if ensaio_060.v('modo') <> 'perfil' then
    insert into ensaio_060.ctx values ('vend_id', '');
    perform ensaio_060.reg('I vendedor não vê relatórios/estoque_*', 'INFO',
      'modo logado (059 não aplicada): qualquer logado vê, como o resto do app hoje. '
      'O teste do vendedor está no ensaio da 059 (T4/T15).');
    return;
  end if;

  select vendedor_codigo into v_cod
    from public.vendas where cod_empresa = 71 and vendedor_codigo is not null
   group by vendedor_codigo order by count(*) desc, vendedor_codigo limit 1;

  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, is_sso_user, is_anonymous)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ensaio-060-vendedor@exemplo.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
          now(), now(), false, false)
  returning id into v_uid;
  insert into ensaio_060.ctx values ('vend_id', v_uid::text);

  perform public.admin_salvar_perfil('ensaio-060-vendedor@exemplo.invalid', 'vendedor',
                                     'Vendedor de teste (ensaio 060)', v_cod, array[71]);
end
$$;

select set_config('request.jwt.claims',
  case when ensaio_060.v('vend_id') = '' then ''
       else json_build_object('sub', ensaio_060.v('vend_id'), 'role', 'authenticated')::text end, true);
set local role authenticated;

do $$
declare
  t     text;
  v_n   bigint;
  v_dif text := '';
  v_st  text := '';
begin
  if ensaio_060.v('vend_id') = '' then
    return;
  end if;

  foreach t in array array['relatorio_salvo', 'relatorio_salvo_evento', 'relatorio_carro', 'relatorio_carro_evento',
                           'relatorio_valor', 'relatorio_valor_evento', 'relatorio_visita',
                           'aa_avaliacao', 'aa_avaliacao_import', 'estoque_estado', 'estoque_evento',
                           'estoque_diff_execucao', 'aa_avaliacao_vigente'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> 0 then v_dif := v_dif || format('%s=%s; ', t, v_n); end if;
  end loop;
  perform ensaio_060.ok('I1 vendedor vê 0 linhas nas 12 tabelas e na view', v_dif = '',
    case when v_dif = '' then 'tudo vazio' else v_dif end);

  begin perform public.relatorio_salvar(jsonb_build_object('chave_idempotencia', 'a0600000-0000-4000-8000-0000000000c1',
          'nome', 'Ensaio 060 vendedor', 'definicao', jsonb_build_object('colunas',
            jsonb_build_array(jsonb_build_object('tipo', 'catalogo', 'key', 'placa')))));
        v_st := v_st || 'criou relatório; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'criar ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_salvar_valor(ensaio_060.v('rel_priv')::uuid, ensaio_060.v('x_chassi'),
          ensaio_060.v('c_min')::uuid, 1, null, 0);
        v_st := v_st || 'gravou célula; ';
  exception when others then if sqlstate not in ('42501', 'P0002') then v_st := v_st || 'célula ' || sqlstate || '; '; end if; end;
  begin perform public.aa_importar_avaliacoes(jsonb_build_object('arquivo_sha256', repeat('e', 64),
          'linhas', jsonb_build_array(jsonb_build_object('aa_id', -9060500, 'status', 'REPASSE'))));
        v_st := v_st || 'importou AA; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'import ' || sqlstate || '; '; end if; end;
  begin perform public.estoque_registrar_diff('manual'); v_st := v_st || 'rodou diff; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'diff ' || sqlstate || '; '; end if; end;
  begin perform public.relatorio_purgar_lixeira(); v_st := v_st || 'purgou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'purga ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('I2 vendedor não cria relatório, não grava célula, não importa AA, não roda diff/purga',
    v_st = '', case when v_st = '' then 'tudo barrado' else v_st end);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- J. ANON (sem login)
-- ═════════════════════════════════════════════════════════════════════════════

set local role anon;

do $$
declare
  t    text;
  v_n  bigint;
  v_st text := '';
begin
  foreach t in array array['relatorio_salvo', 'relatorio_valor', 'relatorio_valor_evento', 'aa_avaliacao',
                           'estoque_estado', 'estoque_evento', 'aa_avaliacao_vigente'] loop
    begin
      execute format('select count(*) from public.%I', t) into v_n;
      v_st := v_st || format('%s=%s; ', t, v_n);
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin perform public.estoque_registrar_diff('manual'); v_st := v_st || 'diff passou; ';
  exception when insufficient_privilege then null; end;
  begin perform public.relatorio_salvar('{}'::jsonb); v_st := v_st || 'salvar passou; ';
  exception when insufficient_privilege then null; end;
  perform ensaio_060.ok('J anon: permissão negada em tudo', v_st = '',
    case when v_st = '' then 'SELECT e EXECUTE negados' else v_st end);
end
$$;

reset role;


-- ═════════════════════════════════════════════════════════════════════════════
-- K. RELATÓRIO + ROLLBACK
-- ═════════════════════════════════════════════════════════════════════════════

-- A exceção abaixo é PROPOSITAL: mostra o relatório e desfaz TUDO (060 nas duas aplicações,
-- relatórios, células, import, mudanças em veiculos/fipe_batch, usuários fictícios, schema
-- ensaio_060). Nada deste script fica no banco.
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
    from ensaio_060.resultado;

  select string_agg(format('[%s] %s — %s', status, teste, detalhe), E'\n' order by n)
    into v_rel from ensaio_060.resultado;

  raise exception using
    message = format(E'ENSAIO 060 — RESULTADO: %s PASSOU, %s FALHOU, %s ATENÇÃO (tudo desfeito, nada gravado)\n%s',
                     v_passou, v_falhou, v_atencao, v_rel),
    hint = 'Erro proposital: é o rollback do ensaio. Só aplique a 060 com 0 FALHOU.';
end
$$;
