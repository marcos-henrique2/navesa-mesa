-- Navesa Mesa — ENSAIO da 060 (controle diário do pátio)
--
-- O QUE FAZ: aplica a 060 DUAS VEZES dentro de uma transação (prova de idempotência),
-- impersona o(s) admin(s), testa a trava otimista, o log por trigger, o diff do sync
-- (semeadura, idempotência, custo, saída, volta, sync parcial, FIPE), o import do AA
-- (prioridade de status, placa com hífen, sha256 repetido) e o acesso (anon, cérebro e,
-- se a 059 já estiver aplicada, um vendedor de teste). No fim DESFAZ TUDO.
-- Nada fica gravado: nem a 060, nem as mudanças de teste em veiculos/fipe_batch.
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
-- FUNCIONA NOS DOIS MOMENTOS: antes da 058/059 (modo "logado": admin = o usuário mais
-- antigo de auth.users) e depois da 059 (modo "perfil": todos os admins ativos são testados
-- e um vendedor FICTÍCIO da loja 71 tem de ver 0 linhas). Pode rodar com a 060 já aplicada.
--
-- MEXE (SÓ DENTRO DA TRANSAÇÃO) EM DADO REAL: soma R$ 850 em custo_revisoes de 1 carro, tira
-- 1 carro e depois 60% dos carros do pátio (patio = 'ENSAIO060*') e soma R$ 1.000 na FIPE
-- de 1 carro. Tudo volta no rollback final. Triggers de veiculos (veiculos_origem_cache)
-- disparam e também são desfeitos.
--
-- SEQUÊNCIAS NÃO VOLTAM COM O ROLLBACK (normal do Postgres): os ids de patio_* e do import
-- podem pular números depois do ensaio. Inofensivo.
--
-- As seções "INÍCIO CÓPIA 060 … FIM CÓPIA 060" (B1 e B2) são cópias literais de
-- supabase/migrations/060_controle_patio.sql. Se a 060 mudar, refazer as duas cópias.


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

-- impressão digital do catálogo da 060 (para comparar a 1ª e a 2ª aplicação)
create function ensaio_060.digital() returns text
language sql stable as $$
  select md5(
    coalesce((select string_agg(tablename || ':' || policyname || ':' || cmd || ':' || roles::text || ':' ||
                                coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by 1)
                from pg_policies
               where schemaname = 'public'
                 and (tablename like 'patio\_%' or tablename like 'aa\_avaliacao%')), '') ||
    coalesce((select string_agg(c.relname || ':' || t.tgname, '|' order by 1)
                from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where not t.tgisinternal and c.relname like 'patio\_%'), '') ||
    coalesce((select string_agg(indexname || ':' || indexdef, '|' order by 1)
                from pg_indexes where schemaname = 'public'
                 and (tablename like 'patio\_%' or tablename like 'aa\_avaliacao%')), '') ||
    coalesce((select string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, ''), '|' order by 1)
                from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public'
                 and p.proname in ('patio_salvar_celula', 'aa_importar_avaliacoes', 'patio_registrar_diff',
                                   'patio_corte_destaque', 'aa_status_norm', 'patio_trg_bloqueia',
                                   'patio_trg_valor_antes', 'patio_trg_valor_log')), '') ||
    coalesce((select string_agg(tablename, '|' order by 1) from pg_publication_tables
               where pubname = 'supabase_realtime' and tablename like 'patio\_%'), '') ||
    coalesce((select string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), '|' order by 1)
                from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public'
                 and (c.relname like 'patio\_%' or c.relname like 'aa\_avaliacao%')
                 and c.relkind in ('r', 'v')), ''))
$$;

grant usage on schema ensaio_060 to authenticated, anon;
grant select, insert on all tables in schema ensaio_060 to authenticated, anon;
grant usage on all sequences in schema ensaio_060 to authenticated, anon;
grant execute on all functions in schema ensaio_060 to authenticated, anon;

-- contexto: admin(s), carros de teste
do $$
declare
  v_admin  uuid;
  v_admins text;
  v_x      record;
  v_y      record;
  v_n      integer;
begin
  if to_regclass('public.perfis') is not null then
    select user_id into v_admin from public.perfis where papel = 'admin' and ativo order by criado_em limit 1;
    select string_agg(user_id::text, ',' order by criado_em) into v_admins
      from public.perfis where papel = 'admin' and ativo;
  end if;
  if v_admin is null then
    select id into v_admin from auth.users where deleted_at is null order by created_at limit 1;
    v_admins := v_admin::text;
  end if;
  if v_admin is null then
    raise exception 'ENSAIO 060: nenhum usuário em auth.users para impersonar';
  end if;

  select count(*) into v_n from public.veiculos_atual where patio = 'AEROPORTO';
  if v_n < 4 then
    raise exception 'ENSAIO 060: só % carro(s) no pátio AEROPORTO — ensaio precisa de pelo menos 4', v_n;
  end if;

  select id, chassi, placa into v_x
    from public.veiculos_atual
   where patio = 'AEROPORTO' and placa ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'
   order by chassi limit 1;
  select id, chassi, placa into v_y
    from public.veiculos_atual
   where patio = 'AEROPORTO' and chassi <> v_x.chassi
   order by chassi limit 1;
  if v_x.chassi is null or v_y.chassi is null then
    raise exception 'ENSAIO 060: não achei 2 carros de teste no pátio (placa sem hífen)';
  end if;

  insert into ensaio_060.ctx values
    ('admin_id', v_admin::text),
    ('admins', v_admins),
    ('x_id', v_x.id::text), ('x_chassi', v_x.chassi), ('x_placa', v_x.placa),
    ('y_id', v_y.id::text), ('y_chassi', v_y.chassi),
    ('n_patio', v_n::text),
    ('ja_aplicada', (to_regclass('public.patio_valor') is not null)::text);

  perform ensaio_060.reg('A0', 'INFO',
    format('admin(s) testado(s): %s; carro X = %s (%s); carro Y = %s; %s carros no pátio; 060 já aplicada antes = %s',
           array_length(string_to_array(v_admins, ','), 1), v_x.chassi, v_x.placa, v_y.chassi, v_n,
           ensaio_060.v('ja_aplicada')));
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- B1. INÍCIO CÓPIA 060 (supabase/migrations/060_controle_patio.sql) — 1ª aplicação
-- ═════════════════════════════════════════════════════════════════════════════

-- Navesa Mesa — 060: Controle diário do Pátio AEROPORTO (modelo de dados)
--
-- Base: docs/arquitetura/controle-patio-diario.md (Aria, 10/12/2026) §2, §2.5, §5, §7, §7A
-- + decisões fechadas do Marcos (10/12/2026):
--   Q1 2ª pessoa = ADMIN (vê tudo, igual ao Marcos) · Q3 carro que sai e volta mantém os
--   valores (chave chassi) com selo "voltou" · Q5 feed por CATEGORIA (8 custos da 040) +
--   custo_total + preço de venda · Q6 observação = um texto por carro (log guarda versões)
--   · Q7 sync continua a cada 2 h · Q8 destaque "mudou" desde 00:00 (Brasília) de ontem
--   · Regra AA (validada 22/22 + REU0G14): custo real = "Valor avaliado", valoriza = "Valor
--   Top Dealer". Avaliação por placa: prioridade de status UTILIZADO > REPASSE > AGUARDANDO
--   MESA (a mais recente dentro do status). Só AVALIADO/DESATIVADO/outros = NÃO confiável
--   → usar NBS e marcar. SEM corte de 60 dias. Placa normalizada (sem separador, maiúscula).
--
-- O QUE CRIA
--   Tabelas  patio_valor          estado atual das 4 células manuais (chassi, campo), versão
--            patio_valor_evento   log append-only das células (escrito por TRIGGER)
--            aa_avaliacao         avaliações do Auto Avaliar (só 6 colunas; sem dado pessoal)
--            aa_avaliacao_import  um registro por arquivo importado (sha256 UNIQUE)
--            patio_estado         último valor BRUTO visto por chassi (NBS/FIPE/AA)
--            patio_sync_evento    log append-only do que mudou no sync (entrou/saiu/campo)
--            patio_sync_execucao  uma linha por execução do diff (selo "NBS de HH:MM")
--   Views    aa_avaliacao_vigente (1 avaliação por placa, com `confiavel`)
--            patio_feed           (UNION ALL dos dois logs, colunas comuns)
--   Funções  patio_salvar_celula  (RPC, INVOKER, trava otimista por célula)
--            aa_importar_avaliacoes (RPC, INVOKER, idempotente por sha256)
--            patio_registrar_diff (DEFINER, set-based, idempotente; 1ª execução só semeia;
--                                  guarda de sync parcial < 50%)
--            patio_corte_destaque (00:00 de ontem em Brasília) · aa_status_norm
--   Triggers patio_valor (versão/autoria + log) · guardas append-only
--   Realtime patio_valor e patio_sync_execucao na publication supabase_realtime
--
-- ACESSO (doc §2.5) — escolhe o ramo sozinho, para 059→060 e 060→059 darem o MESMO estado:
--   • 059 ainda NÃO aplicada → `authenticated_all_access` (tabelas com escrita) ou
--     `authenticated_select` (só leitura), TO authenticated, (select auth.uid()) is not null.
--   • 059 aplicada (auth_is_admin() existe E mesa_rodada tem perfil_select) → perfil_select
--     + perfil_admin_insert/update/delete = (select public.auth_is_admin()), só admin.
--   A 059 (branch feat/acesso-por-perfil) tem estas 7 tabelas na lista só-admin, com os
--   mesmos nomes de policy antiga; o rollback da 059 também. Escrita no log e no estado:
--   NUNCA por authenticated (só pelo trigger/função DEFINER).
--   cerebro_leitor: SELECT nas 7 tabelas e 2 views; escrita e EXECUTE nunca.
--
-- SECURITY DEFINER só em 2 lugares (o resto é INVOKER e passa pelo RLS):
--   patio_trg_valor_log   grava o log (authenticated não tem INSERT no log → não forja)
--   patio_registrar_diff  lê veiculos/fipe_batch/aa e escreve estado/eventos para o sync
--                         (service_role) e o admin; guarda interna (auth_exigir_admin()
--                         quando a 058 existe). Sem parâmetro de dado (só p_origem, CHECK).
--   Ambos com search_path = public, pg_temp e nomes qualificados.
--
-- VOLUME (banco free, 101 MB): índices só os que as consultas da tela usam. Estimativa
-- < 10 MB/ano somando os dois logs (doc §2.2 e §7A).
--
-- IDEMPOTENTE: if not exists / create or replace / drop ... if exists. Rodar 2x = mesmo
-- estado (o ensaio 060 roda a migration 2x e compara o catálogo).
--
-- APLICAÇÃO: o Marcos cola no SQL Editor (arquivo inteiro = uma transação). Antes: rodar
-- supabase/ensaios/060_ensaio.sql (0 FALHOU). Rollback: supabase/rollback/060_rollback.sql.
-- Não depende da 058/059 (funciona antes e depois). Depende da 057 (mesa_rodada, só para
-- detectar o modo) e da 040/052 (veiculos_atual com as 8 categorias).


-- ═════════════════════════════════════════════════════════════════════════════
-- 0. TRAVA DE TRANSAÇÃO ÚNICA (a verificação final só desfaz tudo se for uma transação)
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('navesa.m060_txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('navesa.m060_txid', true), '') <> txid_current()::text then
    raise exception '060 ABORTADA: o script não está rodando como uma transação única (rode o arquivo inteiro de uma vez)';
  end if;
  if to_regclass('public.veiculos_atual') is null then
    raise exception '060 ABORTADA: view veiculos_atual não existe';
  end if;
  if to_regclass('public.fipe_batch') is null then
    raise exception '060 ABORTADA: tabela fipe_batch não existe';
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. TABELAS
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 1.1 patio_valor: estado atual, uma linha por (chassi, campo) ────────────────
-- Valor NULL = célula apagada (a linha fica; o log registra). Sem CHECK compre_ja >= minimo
-- (edição por célula travaria a digitação no meio; vira aviso na tela). DELETE proibido.
create table if not exists public.patio_valor (
  chassi          text          not null,
  campo           text          not null,
  valor_num       numeric(12,2),
  valor_texto     text,
  versao          integer       not null default 1,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  atualizado_em   timestamptz   not null default now(),
  atualizado_por  uuid          default auth.uid(),
  constraint patio_valor_pkey primary key (chassi, campo),
  constraint patio_valor_chassi_ck check (char_length(btrim(chassi)) between 1 and 40),
  constraint patio_valor_campo_ck check (campo in ('minimo', 'compre_ja', 'webmotors', 'observacao')),
  constraint patio_valor_num_ck check (valor_num is null or valor_num >= 0),
  constraint patio_valor_texto_ck check (valor_texto is null or char_length(valor_texto) <= 500),
  constraint patio_valor_tipo_ck check (
    case when campo = 'observacao' then valor_num is null else valor_texto is null end),
  constraint patio_valor_versao_ck check (versao >= 1)
);

comment on table public.patio_valor is
  'Pátio (060): célula manual atual (Mínimo, Compre já, Webmotors, Observação) por chassi. '
  'Escrita pela RPC patio_salvar_celula (trava otimista por versao). Histórico em patio_valor_evento.';

-- ── 1.2 patio_valor_evento: log append-only das células ────────────────────────
create table if not exists public.patio_valor_evento (
  id                  bigint generated always as identity primary key,
  chassi              text          not null,
  campo               text          not null,
  placa               text,
  antes_num           numeric(12,2),
  depois_num          numeric(12,2),
  antes_texto         text,
  depois_texto        text,
  origem              text          not null,
  custo_real_momento  numeric(12,2),
  fipe_momento        numeric(12,2),
  criado_em           timestamptz   not null default now(),
  criado_por          uuid,
  constraint patio_valor_evento_campo_ck check (campo in ('minimo', 'compre_ja', 'webmotors', 'observacao')),
  constraint patio_valor_evento_origem_ck check (origem in ('tela', 'xlsx', 'sql'))
);

-- histórico da célula (relógio) e reconstrução "como estava em" (DISTINCT ON coberto)
create index if not exists patio_valor_evento_celula_idx
  on public.patio_valor_evento (chassi, campo, id desc);
-- feed "desde ontem"
create index if not exists patio_valor_evento_criado_em_idx
  on public.patio_valor_evento (criado_em);

comment on table public.patio_valor_evento is
  'Pátio (060): log append-only de patio_valor, escrito só pelo trigger patio_trg_valor_log. '
  'UPDATE/DELETE proibidos; TRUNCATE revogado.';

-- ── 1.3 aa_avaliacao_import: um registro por arquivo ───────────────────────────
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

comment on table public.aa_avaliacao_import is
  'Pátio (060): import do relatório de avaliações do Auto Avaliar. Mesmo arquivo (sha256) = no-op.';

-- ── 1.4 aa_avaliacao: só as 6 colunas do relatório do AA ───────────────────────
-- Nada de nome de cliente/CPF. aa_id = coluna ID do AA (estável; reimport atualiza status).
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

-- escolha por placa (view aa_avaliacao_vigente e join do diff)
create index if not exists aa_avaliacao_placa_idx
  on public.aa_avaliacao (placa_norm, data_avaliacao desc);

comment on table public.aa_avaliacao is
  'Pátio (060): avaliações do AA (ID, data, status normalizado, placa, Valor avaliado, Valor Top Dealer). '
  'Upsert por aa_id via aa_importar_avaliacoes. import_id = último import que MUDOU a linha.';

-- ── 1.5 patio_estado: último valor bruto visto por chassi ──────────────────────
-- entrou_em/saiu_em/voltou_em alimentam o selo "novo" / "saíram" / "voltou · valores de".
-- Selo "voltou" na tela: voltou_em not null e patio_valor.atualizado_em < voltou_em.
create table if not exists public.patio_estado (
  chassi                 text          primary key,
  no_patio               boolean       not null default true,
  placa                  text,
  cod_empresa            integer,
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

comment on table public.patio_estado is
  'Pátio (060): último estado BRUTO visto pelo diff (NBS, FIPE confirmada, AA confiável). '
  'Escrito só por patio_registrar_diff. entrou_em NULL = já estava no pátio na semeadura.';

-- ── 1.6 patio_sync_execucao: uma linha por execução do diff ────────────────────
create table if not exists public.patio_sync_execucao (
  id                 bigint generated always as identity primary key,
  origem             text          not null,
  iniciado_em        timestamptz   not null default now(),
  concluido_em       timestamptz,
  snapshot_id        bigint,
  linhas_patio       integer       not null default 0,
  linhas_estado      integer       not null default 0,
  eventos            integer       not null default 0,
  semeadura          boolean       not null default false,
  saidas_suprimidas  boolean       not null default false,
  alerta             text,
  criado_por         uuid          default auth.uid(),
  constraint patio_sync_execucao_origem_ck check (origem in ('nbs', 'fipe', 'aa', 'cron', 'manual'))
);

comment on table public.patio_sync_execucao is
  'Pátio (060): execuções do diff. snapshot_id sem FK (a 055 poda snapshots). '
  'saidas_suprimidas = guarda de sync parcial (< 50% do estado).';

-- ── 1.7 patio_sync_evento: log append-only do sync ──────────────────────────────
create table if not exists public.patio_sync_evento (
  id           bigint generated always as identity primary key,
  execucao_id  bigint        not null references public.patio_sync_execucao (id),
  chassi       text          not null,
  placa        text,
  tipo         text          not null,
  campo        text,
  antes        numeric(12,2),
  depois       numeric(12,2),
  origem       text          not null,
  criado_em    timestamptz   not null default now(),
  constraint patio_sync_evento_tipo_ck check (tipo in ('entrou', 'saiu', 'campo')),
  constraint patio_sync_evento_campo_ck check (
    (tipo = 'campo') = (campo is not null)
    and (campo is null or campo in (
      'cod_empresa', 'valor_aquisicao', 'valoriza', 'custo_total',
      'custo_revisoes', 'custo_forplan', 'custo_holdback', 'custo_acessorios', 'custo_adm',
      'custo_impostos', 'custo_comissoes', 'custo_despesas_gerais', 'preco_venda',
      'fipe', 'aa_valor_avaliado', 'aa_valor_top_dealer'))),
  constraint patio_sync_evento_origem_ck check (origem in ('nbs', 'fipe', 'aa'))
);

create index if not exists patio_sync_evento_criado_em_idx
  on public.patio_sync_evento (criado_em);
create index if not exists patio_sync_evento_chassi_idx
  on public.patio_sync_evento (chassi, id desc);

comment on table public.patio_sync_evento is
  'Pátio (060): o que mudou no estoque do pátio entre dois diffs (entrou, saiu, campo). '
  'Append-only; escrito só por patio_registrar_diff.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. FUNÇÕES AUXILIARES
-- ═════════════════════════════════════════════════════════════════════════════

-- Status do AA normalizado: maiúsculo, sem acento, espaços colapsados.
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

-- Corte padrão do destaque "mudou" (Q8): 00:00 de ONTEM no horário de Brasília.
create or replace function public.patio_corte_destaque()
returns timestamptz
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select (((now() at time zone 'America/Sao_Paulo')::date - 1)::timestamp) at time zone 'America/Sao_Paulo'
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. TRIGGERS: versão/autoria, log e guardas append-only
--    TRUNCATE pula triggers de linha: por isso é revogado na seção 8.
-- ═════════════════════════════════════════════════════════════════════════════

-- Bloqueio genérico
create or replace function public.patio_trg_bloqueia()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  raise exception 'pátio: % em % não é permitido (registro imutável)', tg_op, tg_table_name
    using errcode = 'check_violation';
end;
$$;

-- patio_valor BEFORE: versão e autoria são do banco (UPDATE direto na tabela também versiona).
-- Valor igual ao atual → a linha não é tocada (sem versão nova, sem evento).
create or replace function public.patio_trg_valor_antes()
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

  if new.chassi is distinct from old.chassi or new.campo is distinct from old.campo then
    raise exception 'pátio: chassi/campo de uma célula não mudam'
      using errcode = 'check_violation';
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

-- patio_valor AFTER: grava o evento. DEFINER porque authenticated não tem INSERT no log.
-- Contexto (origem, placa, custo/FIPE do momento) vem da RPC por set_config local
-- 'navesa.patio_ctx'; sem contexto (SQL Editor, UPDATE direto) → origem 'sql'.
create or replace function public.patio_trg_valor_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx    jsonb := coalesce(nullif(current_setting('navesa.patio_ctx', true), '')::jsonb, '{}'::jsonb);
  v_origem text  := coalesce(v_ctx ->> 'origem', 'sql');
  v_placa  text;
begin
  if tg_op = 'INSERT' and new.valor_num is null and new.valor_texto is null then
    return null;
  end if;
  if v_origem not in ('tela', 'xlsx', 'sql') then
    v_origem := 'sql';
  end if;

  v_placa := coalesce(nullif(btrim(v_ctx ->> 'placa'), ''),
                      (select e.placa from public.patio_estado e where e.chassi = new.chassi));

  insert into public.patio_valor_evento
    (chassi, campo, placa, antes_num, depois_num, antes_texto, depois_texto,
     origem, custo_real_momento, fipe_momento, criado_por)
  values
    (new.chassi, new.campo, v_placa,
     case when tg_op = 'UPDATE' then old.valor_num end, new.valor_num,
     case when tg_op = 'UPDATE' then old.valor_texto end, new.valor_texto,
     v_origem,
     round((v_ctx ->> 'custo_real')::numeric, 2),
     round((v_ctx ->> 'fipe')::numeric, 2),
     new.atualizado_por);

  return null;
end;
$$;

drop trigger if exists patio_valor_antes on public.patio_valor;
create trigger patio_valor_antes
  before insert or update on public.patio_valor
  for each row execute function public.patio_trg_valor_antes();

drop trigger if exists patio_valor_log on public.patio_valor;
create trigger patio_valor_log
  after insert or update on public.patio_valor
  for each row execute function public.patio_trg_valor_log();

drop trigger if exists patio_valor_sem_delete on public.patio_valor;
create trigger patio_valor_sem_delete
  before delete on public.patio_valor
  for each row execute function public.patio_trg_bloqueia();

drop trigger if exists patio_valor_evento_imutavel on public.patio_valor_evento;
create trigger patio_valor_evento_imutavel
  before update or delete on public.patio_valor_evento
  for each row execute function public.patio_trg_bloqueia();

drop trigger if exists patio_sync_evento_imutavel on public.patio_sync_evento;
create trigger patio_sync_evento_imutavel
  before update or delete on public.patio_sync_evento
  for each row execute function public.patio_trg_bloqueia();


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. VIEWS (security_invoker = on: o RLS de quem consulta vale nas tabelas base)
-- ═════════════════════════════════════════════════════════════════════════════

-- 4.1 aa_avaliacao_vigente: UMA avaliação por placa_norm.
--   Prioridade: UTILIZADO(1) > REPASSE(2) > AGUARDANDO MESA(3) > qualquer outro(9);
--   dentro da prioridade, data_avaliacao mais recente; empate, maior aa_id.
--   confiavel = status ∈ {UTILIZADO, REPASSE, AGUARDANDO MESA}. Não confiável → a tela usa
--   NBS e mostra o selo (ex.: "AA: AVALIADO, não usado"). Sem corte por data (decisão).
--   É a FONTE ÚNICA da escolha: o diff usa esta view; a tela deve ler dela também.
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

comment on view public.aa_avaliacao_vigente is
  'Pátio (060): avaliação do AA escolhida por placa (UTILIZADO > REPASSE > AGUARDANDO MESA, mais recente). '
  'confiavel=false → usar NBS e marcar.';

-- 4.2 patio_feed: os dois logs com colunas comuns. quem NULL = sistema (NBS/FIPE/AA).
--   Filtrar sempre por quando >= corte (índices em criado_em nos dois lados).
create or replace view public.patio_feed
with (security_invoker = on) as
select 'sync'::text        as fonte,
       s.id                as evento_id,
       s.criado_em         as quando,
       s.chassi,
       s.placa,
       s.tipo,
       s.campo,
       s.antes,
       s.depois,
       null::text          as antes_texto,
       null::text          as depois_texto,
       s.origem,
       null::uuid          as quem,
       s.execucao_id
  from public.patio_sync_evento s
union all
select 'manual'::text,
       m.id,
       m.criado_em,
       m.chassi,
       m.placa,
       'valor'::text,
       m.campo,
       m.antes_num,
       m.depois_num,
       m.antes_texto,
       m.depois_texto,
       m.origem,
       m.criado_por,
       null::bigint
  from public.patio_valor_evento m;

comment on view public.patio_feed is
  'Pátio (060): feed "o que mudou" = patio_sync_evento (fonte sync) ∪ patio_valor_evento (fonte manual). '
  'Corte padrão do destaque: patio_corte_destaque().';


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. RPC patio_salvar_celula (SECURITY INVOKER: o RLS faz a guarda)
-- ═════════════════════════════════════════════════════════════════════════════
-- Trava otimista POR CÉLULA. p_versao_esperada = versão que a tela tinha (0/NULL = célula
-- ainda não existe). Retorno:
--   { status: 'ok' | 'sem_mudanca' | 'conflito', celula: {linha atual de patio_valor} | null }
--   ok          gravou (versão nova em celula.versao)
--   sem_mudanca valor igual ao atual: nada gravado, sem evento (mesmo se a versão divergir)
--   conflito    versão diferente: NADA gravado; celula = valor atual, quem e quando
--               ("Manter o meu" = reenviar com celula.versao)
-- p_placa/p_custo_real/p_fipe = contexto do evento (custo/FIPE contra os quais decidiu).
create or replace function public.patio_salvar_celula(
  p_chassi           text,
  p_campo            text,
  p_valor_num        numeric,
  p_valor_texto      text,
  p_versao_esperada  integer,
  p_placa            text    default null,
  p_custo_real       numeric default null,
  p_fipe             numeric default null,
  p_origem           text    default 'tela'
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_chassi text := nullif(btrim(coalesce(p_chassi, '')), '');
  v_num    numeric(12,2);
  v_txt    text;
  v_atual  public.patio_valor%rowtype;
  v_nova   public.patio_valor%rowtype;
  v_ctx    text;
begin
  if v_chassi is null or char_length(v_chassi) > 40 then
    raise exception 'patio_salvar_celula: chassi inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_campo is null or p_campo not in ('minimo', 'compre_ja', 'webmotors', 'observacao') then
    raise exception 'patio_salvar_celula: campo inválido (%)', p_campo using errcode = 'invalid_parameter_value';
  end if;
  if p_origem is null or p_origem not in ('tela', 'xlsx') then
    raise exception 'patio_salvar_celula: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;

  if p_campo = 'observacao' then
    if p_valor_num is not null then
      raise exception 'patio_salvar_celula: observação aceita só texto' using errcode = 'invalid_parameter_value';
    end if;
    v_txt := nullif(btrim(coalesce(p_valor_texto, '')), '');
    if v_txt is not null and char_length(v_txt) > 500 then
      raise exception 'patio_salvar_celula: observação passa de 500 caracteres' using errcode = 'invalid_parameter_value';
    end if;
  else
    if nullif(btrim(coalesce(p_valor_texto, '')), '') is not null then
      raise exception 'patio_salvar_celula: % aceita só número', p_campo using errcode = 'invalid_parameter_value';
    end if;
    if p_valor_num is not null and p_valor_num < 0 then
      raise exception 'patio_salvar_celula: valor negativo' using errcode = 'invalid_parameter_value';
    end if;
    v_num := round(p_valor_num, 2);
  end if;

  v_ctx := jsonb_build_object(
             'origem',     p_origem,
             'placa',      nullif(btrim(coalesce(p_placa, '')), ''),
             'custo_real', round(p_custo_real, 2),
             'fipe',       round(p_fipe, 2))::text;

  select * into v_atual
    from public.patio_valor
   where chassi = v_chassi and campo = p_campo
   for update;

  -- Célula nova
  if not found then
    if v_num is null and v_txt is null then
      return jsonb_build_object('status', 'sem_mudanca', 'celula', null);
    end if;
    if coalesce(p_versao_esperada, 0) <> 0 then
      return jsonb_build_object('status', 'conflito', 'celula', null);
    end if;

    perform set_config('navesa.patio_ctx', v_ctx, true);
    insert into public.patio_valor (chassi, campo, valor_num, valor_texto)
    values (v_chassi, p_campo, v_num, v_txt)
    on conflict (chassi, campo) do nothing
    returning * into v_nova;
    perform set_config('navesa.patio_ctx', '', true);

    if v_nova.chassi is null then
      -- a outra pessoa criou a mesma célula no mesmo instante
      select * into v_atual
        from public.patio_valor
       where chassi = v_chassi and campo = p_campo
       for update;
      if (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt) then
        return jsonb_build_object('status', 'sem_mudanca', 'celula', to_jsonb(v_atual));
      end if;
      return jsonb_build_object('status', 'conflito', 'celula', to_jsonb(v_atual));
    end if;

    return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
  end if;

  -- Célula existente
  if (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt) then
    return jsonb_build_object('status', 'sem_mudanca', 'celula', to_jsonb(v_atual));
  end if;
  if p_versao_esperada is distinct from v_atual.versao then
    return jsonb_build_object('status', 'conflito', 'celula', to_jsonb(v_atual));
  end if;

  perform set_config('navesa.patio_ctx', v_ctx, true);
  update public.patio_valor
     set valor_num = v_num,
         valor_texto = v_txt
   where chassi = v_chassi and campo = p_campo
  returning * into v_nova;
  perform set_config('navesa.patio_ctx', '', true);

  if v_nova.chassi is null then
    raise exception 'patio_salvar_celula: sem permissão para alterar a célula' using errcode = '42501';
  end if;

  return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
end;
$$;

comment on function public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text) is
  'Pátio (060): grava uma célula manual com trava otimista (versao). Retorna status ok|sem_mudanca|conflito.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 6. patio_registrar_diff (SECURITY DEFINER, set-based, idempotente)
-- ═════════════════════════════════════════════════════════════════════════════
-- Compara veiculos_atual (patio AEROPORTO) + fipe_batch (FIPE confirmada) +
-- aa_avaliacao_vigente (AA confiável) com patio_estado; grava eventos e atualiza o estado.
--   • 1ª execução (estado vazio): só semeia, 0 eventos (evita 273 "entrou" falsos).
--   • Rodar 2x seguidas: a 2ª grava 0 eventos.
--   • Guarda de sync parcial: estoque atual < 50% dos carros no pátio segundo o estado →
--     NÃO grava saídas (entradas e campos sim) e registra alerta na execução.
--   • Comparação exata ao centavo (round 2 dos dois lados, IS DISTINCT FROM).
--     km e dias_patio NÃO são vigiados (mudam todo dia, sem informação).
--   • FIPE confirmada = regra de isFipeConfirmado (src/lib/fipe/batch-tipos.ts):
--     score >= 0.6 (FIPE_SCORE_MIN), plausibilidade_verificada, fipe_referencia não vazia,
--     preco_fipe > 0. Duplicação consciente: tests/patio-fipe-paridade.test.ts fixa os dois.
--   • Serializado por advisory lock (sync e import do AA ao mesmo tempo não duplicam).
-- Quem chama: sync NBS (service_role) ao fim de main(); aa_importar_avaliacoes; admin.
create or replace function public.patio_registrar_diff(p_origem text default 'nbs')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  c_patio     constant text := 'AEROPORTO';
  v_claims    jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_exec      bigint;
  v_snap      bigint;
  v_n_atual   integer;
  v_n_total   integer;
  v_n_patio   integer;
  v_semeia    boolean;
  v_suprime   boolean := false;
  v_alerta    text;
  v_ent       integer := 0;
  v_sai       integer := 0;
  v_campo     integer := 0;
begin
  if p_origem is null or p_origem not in ('nbs', 'fipe', 'aa', 'cron', 'manual') then
    raise exception 'patio_registrar_diff: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;

  -- Guarda: com a 058, só admin/service_role/postgres. Antes da 058: logado, service_role
  -- ou postgres (hoje só o Marcos tem login).
  if to_regprocedure('public.auth_exigir_admin()') is not null then
    execute 'select public.auth_exigir_admin()';
  elsif not (auth.uid() is not null
             or coalesce(v_claims ->> 'role', '') = 'service_role'
             or session_user::text in ('postgres', 'supabase_admin')) then
    raise exception 'sem permissão: patio_registrar_diff' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('navesa.patio_registrar_diff'));

  -- Estoque atual do pátio, já no formato do estado (round 2 = mesma régua do numeric(12,2))
  drop table if exists pg_temp.patio_diff_atual;
  create temporary table patio_diff_atual on commit drop as
  select distinct on (v.chassi)
         v.chassi,
         v.placa,
         v.snapshot_id,
         v.cod_empresa,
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
   where v.patio = c_patio
     and coalesce(btrim(v.chassi), '') <> ''
   order by v.chassi, v.id desc;

  select count(*), max(snapshot_id) into v_n_atual, v_snap from pg_temp.patio_diff_atual;
  select count(*), count(*) filter (where no_patio) into v_n_total, v_n_patio from public.patio_estado;

  v_semeia := (v_n_total = 0);

  if v_semeia and v_n_atual = 0 then
    v_alerta := 'estoque do pátio veio vazio: nada semeado';
  elsif not v_semeia and v_n_patio > 0 and v_n_atual < v_n_patio * 0.5 then
    v_suprime := true;
    v_alerta := format('estoque do pátio veio com %s carros contra %s no estado (< 50%%): saídas NÃO registradas',
                       v_n_atual, v_n_patio);
  end if;

  insert into public.patio_sync_execucao
    (origem, snapshot_id, linhas_patio, linhas_estado, semeadura, saidas_suprimidas, alerta)
  values
    (p_origem, v_snap, v_n_atual, v_n_patio, v_semeia, v_suprime, v_alerta)
  returning id into v_exec;

  if not v_semeia then
    -- entrou: novo no estado, ou estava fora do pátio (voltou)
    insert into public.patio_sync_evento (execucao_id, chassi, placa, tipo, origem)
    select v_exec, a.chassi, a.placa, 'entrou', 'nbs'
      from pg_temp.patio_diff_atual a
      left join public.patio_estado e on e.chassi = a.chassi
     where e.chassi is null or not e.no_patio;
    get diagnostics v_ent = row_count;

    -- saiu: estava no pátio e não veio agora (salvo guarda de sync parcial)
    if not v_suprime then
      insert into public.patio_sync_evento (execucao_id, chassi, placa, tipo, origem)
      select v_exec, e.chassi, e.placa, 'saiu', 'nbs'
        from public.patio_estado e
       where e.no_patio
         and not exists (select 1 from pg_temp.patio_diff_atual a where a.chassi = e.chassi);
      get diagnostics v_sai = row_count;
    end if;

    -- campo: só para quem já estava no pátio (quem entrou/voltou gera só "entrou")
    insert into public.patio_sync_evento (execucao_id, chassi, placa, tipo, campo, antes, depois, origem)
    select v_exec, a.chassi, a.placa, 'campo', x.campo, x.antes, x.depois, x.origem
      from pg_temp.patio_diff_atual a
      join public.patio_estado e on e.chassi = a.chassi and e.no_patio
     cross join lateral (values
       ('cod_empresa',           e.cod_empresa::numeric,    a.cod_empresa::numeric,    'nbs'),
       ('valor_aquisicao',       e.valor_aquisicao,         a.valor_aquisicao,         'nbs'),
       ('valoriza',              e.valoriza,                a.valoriza,                'nbs'),
       ('custo_total',           e.custo_total,             a.custo_total,             'nbs'),
       ('custo_revisoes',        e.custo_revisoes,          a.custo_revisoes,          'nbs'),
       ('custo_forplan',         e.custo_forplan,           a.custo_forplan,           'nbs'),
       ('custo_holdback',        e.custo_holdback,          a.custo_holdback,          'nbs'),
       ('custo_acessorios',      e.custo_acessorios,        a.custo_acessorios,        'nbs'),
       ('custo_adm',             e.custo_adm,               a.custo_adm,               'nbs'),
       ('custo_impostos',        e.custo_impostos,          a.custo_impostos,          'nbs'),
       ('custo_comissoes',       e.custo_comissoes,         a.custo_comissoes,         'nbs'),
       ('custo_despesas_gerais', e.custo_despesas_gerais,   a.custo_despesas_gerais,   'nbs'),
       ('preco_venda',           e.preco_venda,             a.preco_venda,             'nbs'),
       ('fipe',                  e.fipe_confirmada,         a.fipe_confirmada,         'fipe'),
       ('aa_valor_avaliado',     e.aa_valor_avaliado,       a.aa_valor_avaliado,       'aa'),
       ('aa_valor_top_dealer',   e.aa_valor_top_dealer,     a.aa_valor_top_dealer,     'aa')
     ) as x (campo, antes, depois, origem)
     where x.antes is distinct from x.depois;
    get diagnostics v_campo = row_count;
  end if;

  -- estado: upsert de quem está no pátio (só toca a linha se algo mudou)
  insert into public.patio_estado as e
    (chassi, no_patio, placa, cod_empresa, valor_aquisicao, valoriza, custo_total,
     custo_revisoes, custo_forplan, custo_holdback, custo_acessorios, custo_adm,
     custo_impostos, custo_comissoes, custo_despesas_gerais, preco_venda, fipe_confirmada,
     aa_id, aa_valor_avaliado, aa_valor_top_dealer, entrou_em, saiu_em, voltou_em, atualizado_em)
  select a.chassi, true, a.placa, a.cod_empresa, a.valor_aquisicao, a.valoriza, a.custo_total,
         a.custo_revisoes, a.custo_forplan, a.custo_holdback, a.custo_acessorios, a.custo_adm,
         a.custo_impostos, a.custo_comissoes, a.custo_despesas_gerais, a.preco_venda, a.fipe_confirmada,
         a.aa_id, a.aa_valor_avaliado, a.aa_valor_top_dealer,
         case when v_semeia then null else now() end, null, null, now()
    from pg_temp.patio_diff_atual a
  on conflict (chassi) do update set
         no_patio              = true,
         placa                 = excluded.placa,
         cod_empresa           = excluded.cod_empresa,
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
         entrou_em             = case when e.no_patio then e.entrou_em else now() end,
         voltou_em             = case when e.no_patio then e.voltou_em else now() end,
         atualizado_em         = now()
   where (e.no_patio, e.placa, e.cod_empresa, e.valor_aquisicao, e.valoriza, e.custo_total,
          e.custo_revisoes, e.custo_forplan, e.custo_holdback, e.custo_acessorios, e.custo_adm,
          e.custo_impostos, e.custo_comissoes, e.custo_despesas_gerais, e.preco_venda,
          e.fipe_confirmada, e.aa_id, e.aa_valor_avaliado, e.aa_valor_top_dealer)
         is distinct from
         (true, excluded.placa, excluded.cod_empresa, excluded.valor_aquisicao, excluded.valoriza,
          excluded.custo_total, excluded.custo_revisoes, excluded.custo_forplan, excluded.custo_holdback,
          excluded.custo_acessorios, excluded.custo_adm, excluded.custo_impostos, excluded.custo_comissoes,
          excluded.custo_despesas_gerais, excluded.preco_venda, excluded.fipe_confirmada, excluded.aa_id,
          excluded.aa_valor_avaliado, excluded.aa_valor_top_dealer);

  -- estado: saídas
  if not v_semeia and not v_suprime then
    update public.patio_estado e
       set no_patio = false,
           saiu_em = now(),
           atualizado_em = now()
     where e.no_patio
       and not exists (select 1 from pg_temp.patio_diff_atual a where a.chassi = e.chassi);
  end if;

  update public.patio_sync_execucao
     set eventos = v_ent + v_sai + v_campo,
         concluido_em = now()
   where id = v_exec;

  drop table if exists pg_temp.patio_diff_atual;

  return jsonb_build_object(
    'execucao_id',       v_exec,
    'semeadura',         v_semeia,
    'linhas_patio',      v_n_atual,
    'entraram',          v_ent,
    'sairam',            v_sai,
    'campos',            v_campo,
    'saidas_suprimidas', v_suprime,
    'alerta',            v_alerta);
end;
$$;

comment on function public.patio_registrar_diff(text) is
  'Pátio (060): diff estoque do pátio × patio_estado → patio_sync_evento. Idempotente; 1ª execução só '
  'semeia; sync parcial (< 50%) não gera saídas. Chamar ao fim do sync NBS e do import AA.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 7. RPC aa_importar_avaliacoes (SECURITY INVOKER)
-- ═════════════════════════════════════════════════════════════════════════════
-- p = { arquivo_nome, arquivo_sha256 (hex minúsculo, 64),
--       linhas: [ { aa_id, data_avaliacao (ISO), status, placa, valor_avaliado,
--                   valor_top_dealer } ] }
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

  -- mesmo arquivo = no-op
  select i.id into v_import from public.aa_avaliacao_import i where i.arquivo_sha256 = v_sha;
  if found then
    return jsonb_build_object('import_id', v_import, 'novo', false);
  end if;

  -- validação das linhas antes de gravar (aa_id e status obrigatórios)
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
           (j ->> 'aa_id')::bigint                                        as aa_id,
           nullif(btrim(coalesce(j ->> 'data_avaliacao', '')), '')::timestamptz as data_avaliacao,
           public.aa_status_norm(j ->> 'status')                          as status,
           left(nullif(btrim(coalesce(j ->> 'placa', '')), ''), 20)       as placa,
           round(nullif(j ->> 'valor_avaliado', '')::numeric, 2)          as valor_avaliado,
           round(nullif(j ->> 'valor_top_dealer', '')::numeric, 2)        as valor_top_dealer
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

  update public.aa_avaliacao_import
     set inseridas = v_ins, atualizadas = v_upd
   where id = v_import;

  begin
    v_diff := public.patio_registrar_diff('aa');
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

comment on function public.aa_importar_avaliacoes(jsonb) is
  'Pátio (060): importa o relatório de avaliações do AA (upsert por aa_id). Idempotente por sha256; '
  'chama patio_registrar_diff(''aa'') no fim.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 8. RLS (condicional à 059), GRANTS, cerebro_leitor
-- ═════════════════════════════════════════════════════════════════════════════

-- 8.1 Policies. 's' = tem escrita por authenticated (via RPC INVOKER); 'n' = só leitura.
do $$
declare
  cfg constant text[][] := array[
    ['patio_valor',          's'],
    ['aa_avaliacao',         's'],
    ['aa_avaliacao_import',  's'],
    ['patio_valor_evento',   'n'],
    ['patio_estado',         'n'],
    ['patio_sync_evento',    'n'],
    ['patio_sync_execucao',  'n']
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
      -- mesmo formato da 059 (tabelas só-admin)
      execute format('create policy perfil_select on public.%I for select to authenticated using (%s)', t, v_admin);
      if cfg[i][2] = 's' then
        execute format('create policy perfil_admin_insert on public.%I for insert to authenticated with check (%s)', t, v_admin);
        execute format('create policy perfil_admin_update on public.%I for update to authenticated using (%s) with check (%s)', t, v_admin, v_admin);
        execute format('create policy perfil_admin_delete on public.%I for delete to authenticated using (%s)', t, v_admin);
      end if;
    else
      -- forma da 054 (antes da 059)
      if cfg[i][2] = 's' then
        execute format('create policy authenticated_all_access on public.%I for all to authenticated using (%s) with check (%s)',
                       t, v_logado, v_logado);
      else
        execute format('create policy authenticated_select on public.%I for select to authenticated using (%s)',
                       t, v_logado);
      end if;
    end if;
  end loop;

  raise notice '060: policies no modo %', case when v_perfil then 'PERFIL (059 aplicada: só admin)' else 'LOGADO (059 ainda não aplicada)' end;
end
$$;

-- 8.2 Privilégios de tabela: anon nada; authenticated lê tudo e escreve só onde a RPC
--     INVOKER precisa; logs e estado sem escrita; TRUNCATE de ninguém além do dono.
do $$
declare t text;
begin
  foreach t in array array[
    'patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
    'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'
  ] loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('revoke truncate on table public.%I from service_role', t);
    execute format('grant select on table public.%I to authenticated, service_role', t);
  end loop;
end
$$;

grant insert, update on table public.patio_valor  to authenticated;
grant insert, update on table public.aa_avaliacao to authenticated;
grant insert, update on table public.aa_avaliacao_import to authenticated;

revoke all on table public.aa_avaliacao_vigente, public.patio_feed from public, anon;
grant select on table public.aa_avaliacao_vigente, public.patio_feed to authenticated, service_role;

-- 8.3 Funções: RPCs para authenticated/service_role; triggers para ninguém.
do $$
declare f text;
begin
  foreach f in array array[
    'public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text)',
    'public.aa_importar_avaliacoes(jsonb)',
    'public.patio_registrar_diff(text)',
    'public.patio_corte_destaque()',
    'public.aa_status_norm(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  foreach f in array array[
    'public.patio_trg_bloqueia()',
    'public.patio_trg_valor_antes()',
    'public.patio_trg_valor_log()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;

-- 8.4 cerebro_leitor (051): SELECT nas 7 tabelas e 2 views; escrita e EXECUTE nunca.
do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    raise notice '060: role cerebro_leitor não existe — grants do cérebro ignorados';
    return;
  end if;

  foreach t in array array[
    'patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
    'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'
  ] loop
    execute format('revoke all on table public.%I from cerebro_leitor', t);
    execute format('grant select on table public.%I to cerebro_leitor', t);
    execute format('drop policy if exists cerebro_leitor_select on public.%I', t);
    execute format('create policy cerebro_leitor_select on public.%I for select to cerebro_leitor using (true)', t);
  end loop;

  execute 'revoke all on table public.aa_avaliacao_vigente, public.patio_feed from cerebro_leitor';
  execute 'grant select on table public.aa_avaliacao_vigente, public.patio_feed to cerebro_leitor';

  execute 'revoke all on function '
          'public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text), '
          'public.aa_importar_avaliacoes(jsonb), public.patio_registrar_diff(text), '
          'public.patio_trg_bloqueia(), public.patio_trg_valor_antes(), public.patio_trg_valor_log() '
          'from cerebro_leitor';
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 9. REALTIME (doc §7A): edição do outro usuário em ~1 s; fim do sync recarrega a grade
--    postgres_changes respeita o RLS (com a 059: só admin recebe).
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice '060: publication supabase_realtime não existe — Realtime não configurado';
    return;
  end if;
  foreach t in array array['patio_valor', 'patio_sync_execucao'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 10. VERIFICAÇÃO FINAL (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_modo    text := current_setting('navesa.m060_modo', true);
  v_sem_rls text;
  v_pol     integer;
  v_esp     integer;
  v_aberta  text;
  v_definer text;
begin
  select string_agg(c.relname, ', ') into v_sem_rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                       'patio_estado', 'patio_sync_evento', 'patio_sync_execucao')
     and not c.relrowsecurity;
  if v_sem_rls is not null then
    raise exception '060: RLS desligado em %', v_sem_rls;
  end if;

  select count(*) into v_pol
    from pg_policies
   where schemaname = 'public'
     and tablename in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                       'patio_estado', 'patio_sync_evento', 'patio_sync_execucao')
     and policyname <> 'cerebro_leitor_select';
  -- perfil: 3×4 + 4×1 = 16 · logado: 7×1 = 7
  v_esp := case when v_modo = 'perfil' then 16 else 7 end;
  if v_pol <> v_esp then
    raise exception '060: % policies nas tabelas do pátio (esperado % no modo %)', v_pol, v_esp, v_modo;
  end if;

  select string_agg(tablename || '.' || policyname, ', ') into v_aberta
    from pg_policies
   where schemaname = 'public'
     and tablename in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                       'patio_estado', 'patio_sync_evento', 'patio_sync_execucao')
     and ('public' = any (roles) or 'anon' = any (roles));
  if v_aberta is not null then
    raise exception '060: policy aberta para public/anon: %', v_aberta;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into v_definer
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('patio_salvar_celula', 'aa_importar_avaliacoes', 'patio_registrar_diff',
                       'patio_corte_destaque', 'aa_status_norm', 'patio_trg_bloqueia',
                       'patio_trg_valor_antes', 'patio_trg_valor_log')
     and p.prosecdef;
  if v_definer is distinct from 'patio_registrar_diff, patio_trg_valor_log' then
    raise exception '060: funções SECURITY DEFINER inesperadas: %', v_definer;
  end if;

  if has_table_privilege('anon', 'public.patio_valor', 'select')
     or has_table_privilege('authenticated', 'public.patio_valor_evento', 'insert')
     or has_table_privilege('authenticated', 'public.patio_sync_evento', 'insert')
     or has_table_privilege('authenticated', 'public.patio_estado', 'update')
     or has_function_privilege('anon', 'public.patio_registrar_diff(text)', 'execute') then
    raise exception '060: grants errados (anon lê / authenticated escreve em log ou estado)';
  end if;

  raise notice '060 OK: modo %, % policies, Realtime em patio_valor/patio_sync_execucao', v_modo, v_pol;
end
$$;

-- Auditoria (opcional, depois):
--   select tablename, policyname, cmd, roles, qual from pg_policies
--    where tablename like 'patio%' or tablename like 'aa\_%' order by 1, 2;
--   select public.patio_registrar_diff('manual');   -- 1ª vez: semeadura (0 eventos)

-- ═════════════════════════════════════════════════════════════════════════════
-- B1. FIM CÓPIA 060
-- ═════════════════════════════════════════════════════════════════════════════

insert into ensaio_060.ctx values ('digital_1', ensaio_060.digital());


-- ═════════════════════════════════════════════════════════════════════════════
-- B2. INÍCIO CÓPIA 060 (supabase/migrations/060_controle_patio.sql) — 2ª aplicação
-- ═════════════════════════════════════════════════════════════════════════════

-- Navesa Mesa — 060: Controle diário do Pátio AEROPORTO (modelo de dados)
--
-- Base: docs/arquitetura/controle-patio-diario.md (Aria, 10/12/2026) §2, §2.5, §5, §7, §7A
-- + decisões fechadas do Marcos (10/12/2026):
--   Q1 2ª pessoa = ADMIN (vê tudo, igual ao Marcos) · Q3 carro que sai e volta mantém os
--   valores (chave chassi) com selo "voltou" · Q5 feed por CATEGORIA (8 custos da 040) +
--   custo_total + preço de venda · Q6 observação = um texto por carro (log guarda versões)
--   · Q7 sync continua a cada 2 h · Q8 destaque "mudou" desde 00:00 (Brasília) de ontem
--   · Regra AA (validada 22/22 + REU0G14): custo real = "Valor avaliado", valoriza = "Valor
--   Top Dealer". Avaliação por placa: prioridade de status UTILIZADO > REPASSE > AGUARDANDO
--   MESA (a mais recente dentro do status). Só AVALIADO/DESATIVADO/outros = NÃO confiável
--   → usar NBS e marcar. SEM corte de 60 dias. Placa normalizada (sem separador, maiúscula).
--
-- O QUE CRIA
--   Tabelas  patio_valor          estado atual das 4 células manuais (chassi, campo), versão
--            patio_valor_evento   log append-only das células (escrito por TRIGGER)
--            aa_avaliacao         avaliações do Auto Avaliar (só 6 colunas; sem dado pessoal)
--            aa_avaliacao_import  um registro por arquivo importado (sha256 UNIQUE)
--            patio_estado         último valor BRUTO visto por chassi (NBS/FIPE/AA)
--            patio_sync_evento    log append-only do que mudou no sync (entrou/saiu/campo)
--            patio_sync_execucao  uma linha por execução do diff (selo "NBS de HH:MM")
--   Views    aa_avaliacao_vigente (1 avaliação por placa, com `confiavel`)
--            patio_feed           (UNION ALL dos dois logs, colunas comuns)
--   Funções  patio_salvar_celula  (RPC, INVOKER, trava otimista por célula)
--            aa_importar_avaliacoes (RPC, INVOKER, idempotente por sha256)
--            patio_registrar_diff (DEFINER, set-based, idempotente; 1ª execução só semeia;
--                                  guarda de sync parcial < 50%)
--            patio_corte_destaque (00:00 de ontem em Brasília) · aa_status_norm
--   Triggers patio_valor (versão/autoria + log) · guardas append-only
--   Realtime patio_valor e patio_sync_execucao na publication supabase_realtime
--
-- ACESSO (doc §2.5) — escolhe o ramo sozinho, para 059→060 e 060→059 darem o MESMO estado:
--   • 059 ainda NÃO aplicada → `authenticated_all_access` (tabelas com escrita) ou
--     `authenticated_select` (só leitura), TO authenticated, (select auth.uid()) is not null.
--   • 059 aplicada (auth_is_admin() existe E mesa_rodada tem perfil_select) → perfil_select
--     + perfil_admin_insert/update/delete = (select public.auth_is_admin()), só admin.
--   A 059 (branch feat/acesso-por-perfil) tem estas 7 tabelas na lista só-admin, com os
--   mesmos nomes de policy antiga; o rollback da 059 também. Escrita no log e no estado:
--   NUNCA por authenticated (só pelo trigger/função DEFINER).
--   cerebro_leitor: SELECT nas 7 tabelas e 2 views; escrita e EXECUTE nunca.
--
-- SECURITY DEFINER só em 2 lugares (o resto é INVOKER e passa pelo RLS):
--   patio_trg_valor_log   grava o log (authenticated não tem INSERT no log → não forja)
--   patio_registrar_diff  lê veiculos/fipe_batch/aa e escreve estado/eventos para o sync
--                         (service_role) e o admin; guarda interna (auth_exigir_admin()
--                         quando a 058 existe). Sem parâmetro de dado (só p_origem, CHECK).
--   Ambos com search_path = public, pg_temp e nomes qualificados.
--
-- VOLUME (banco free, 101 MB): índices só os que as consultas da tela usam. Estimativa
-- < 10 MB/ano somando os dois logs (doc §2.2 e §7A).
--
-- IDEMPOTENTE: if not exists / create or replace / drop ... if exists. Rodar 2x = mesmo
-- estado (o ensaio 060 roda a migration 2x e compara o catálogo).
--
-- APLICAÇÃO: o Marcos cola no SQL Editor (arquivo inteiro = uma transação). Antes: rodar
-- supabase/ensaios/060_ensaio.sql (0 FALHOU). Rollback: supabase/rollback/060_rollback.sql.
-- Não depende da 058/059 (funciona antes e depois). Depende da 057 (mesa_rodada, só para
-- detectar o modo) e da 040/052 (veiculos_atual com as 8 categorias).


-- ═════════════════════════════════════════════════════════════════════════════
-- 0. TRAVA DE TRANSAÇÃO ÚNICA (a verificação final só desfaz tudo se for uma transação)
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('navesa.m060_txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('navesa.m060_txid', true), '') <> txid_current()::text then
    raise exception '060 ABORTADA: o script não está rodando como uma transação única (rode o arquivo inteiro de uma vez)';
  end if;
  if to_regclass('public.veiculos_atual') is null then
    raise exception '060 ABORTADA: view veiculos_atual não existe';
  end if;
  if to_regclass('public.fipe_batch') is null then
    raise exception '060 ABORTADA: tabela fipe_batch não existe';
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. TABELAS
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 1.1 patio_valor: estado atual, uma linha por (chassi, campo) ────────────────
-- Valor NULL = célula apagada (a linha fica; o log registra). Sem CHECK compre_ja >= minimo
-- (edição por célula travaria a digitação no meio; vira aviso na tela). DELETE proibido.
create table if not exists public.patio_valor (
  chassi          text          not null,
  campo           text          not null,
  valor_num       numeric(12,2),
  valor_texto     text,
  versao          integer       not null default 1,
  criado_em       timestamptz   not null default now(),
  criado_por      uuid          default auth.uid(),
  atualizado_em   timestamptz   not null default now(),
  atualizado_por  uuid          default auth.uid(),
  constraint patio_valor_pkey primary key (chassi, campo),
  constraint patio_valor_chassi_ck check (char_length(btrim(chassi)) between 1 and 40),
  constraint patio_valor_campo_ck check (campo in ('minimo', 'compre_ja', 'webmotors', 'observacao')),
  constraint patio_valor_num_ck check (valor_num is null or valor_num >= 0),
  constraint patio_valor_texto_ck check (valor_texto is null or char_length(valor_texto) <= 500),
  constraint patio_valor_tipo_ck check (
    case when campo = 'observacao' then valor_num is null else valor_texto is null end),
  constraint patio_valor_versao_ck check (versao >= 1)
);

comment on table public.patio_valor is
  'Pátio (060): célula manual atual (Mínimo, Compre já, Webmotors, Observação) por chassi. '
  'Escrita pela RPC patio_salvar_celula (trava otimista por versao). Histórico em patio_valor_evento.';

-- ── 1.2 patio_valor_evento: log append-only das células ────────────────────────
create table if not exists public.patio_valor_evento (
  id                  bigint generated always as identity primary key,
  chassi              text          not null,
  campo               text          not null,
  placa               text,
  antes_num           numeric(12,2),
  depois_num          numeric(12,2),
  antes_texto         text,
  depois_texto        text,
  origem              text          not null,
  custo_real_momento  numeric(12,2),
  fipe_momento        numeric(12,2),
  criado_em           timestamptz   not null default now(),
  criado_por          uuid,
  constraint patio_valor_evento_campo_ck check (campo in ('minimo', 'compre_ja', 'webmotors', 'observacao')),
  constraint patio_valor_evento_origem_ck check (origem in ('tela', 'xlsx', 'sql'))
);

-- histórico da célula (relógio) e reconstrução "como estava em" (DISTINCT ON coberto)
create index if not exists patio_valor_evento_celula_idx
  on public.patio_valor_evento (chassi, campo, id desc);
-- feed "desde ontem"
create index if not exists patio_valor_evento_criado_em_idx
  on public.patio_valor_evento (criado_em);

comment on table public.patio_valor_evento is
  'Pátio (060): log append-only de patio_valor, escrito só pelo trigger patio_trg_valor_log. '
  'UPDATE/DELETE proibidos; TRUNCATE revogado.';

-- ── 1.3 aa_avaliacao_import: um registro por arquivo ───────────────────────────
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

comment on table public.aa_avaliacao_import is
  'Pátio (060): import do relatório de avaliações do Auto Avaliar. Mesmo arquivo (sha256) = no-op.';

-- ── 1.4 aa_avaliacao: só as 6 colunas do relatório do AA ───────────────────────
-- Nada de nome de cliente/CPF. aa_id = coluna ID do AA (estável; reimport atualiza status).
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

-- escolha por placa (view aa_avaliacao_vigente e join do diff)
create index if not exists aa_avaliacao_placa_idx
  on public.aa_avaliacao (placa_norm, data_avaliacao desc);

comment on table public.aa_avaliacao is
  'Pátio (060): avaliações do AA (ID, data, status normalizado, placa, Valor avaliado, Valor Top Dealer). '
  'Upsert por aa_id via aa_importar_avaliacoes. import_id = último import que MUDOU a linha.';

-- ── 1.5 patio_estado: último valor bruto visto por chassi ──────────────────────
-- entrou_em/saiu_em/voltou_em alimentam o selo "novo" / "saíram" / "voltou · valores de".
-- Selo "voltou" na tela: voltou_em not null e patio_valor.atualizado_em < voltou_em.
create table if not exists public.patio_estado (
  chassi                 text          primary key,
  no_patio               boolean       not null default true,
  placa                  text,
  cod_empresa            integer,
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

comment on table public.patio_estado is
  'Pátio (060): último estado BRUTO visto pelo diff (NBS, FIPE confirmada, AA confiável). '
  'Escrito só por patio_registrar_diff. entrou_em NULL = já estava no pátio na semeadura.';

-- ── 1.6 patio_sync_execucao: uma linha por execução do diff ────────────────────
create table if not exists public.patio_sync_execucao (
  id                 bigint generated always as identity primary key,
  origem             text          not null,
  iniciado_em        timestamptz   not null default now(),
  concluido_em       timestamptz,
  snapshot_id        bigint,
  linhas_patio       integer       not null default 0,
  linhas_estado      integer       not null default 0,
  eventos            integer       not null default 0,
  semeadura          boolean       not null default false,
  saidas_suprimidas  boolean       not null default false,
  alerta             text,
  criado_por         uuid          default auth.uid(),
  constraint patio_sync_execucao_origem_ck check (origem in ('nbs', 'fipe', 'aa', 'cron', 'manual'))
);

comment on table public.patio_sync_execucao is
  'Pátio (060): execuções do diff. snapshot_id sem FK (a 055 poda snapshots). '
  'saidas_suprimidas = guarda de sync parcial (< 50% do estado).';

-- ── 1.7 patio_sync_evento: log append-only do sync ──────────────────────────────
create table if not exists public.patio_sync_evento (
  id           bigint generated always as identity primary key,
  execucao_id  bigint        not null references public.patio_sync_execucao (id),
  chassi       text          not null,
  placa        text,
  tipo         text          not null,
  campo        text,
  antes        numeric(12,2),
  depois       numeric(12,2),
  origem       text          not null,
  criado_em    timestamptz   not null default now(),
  constraint patio_sync_evento_tipo_ck check (tipo in ('entrou', 'saiu', 'campo')),
  constraint patio_sync_evento_campo_ck check (
    (tipo = 'campo') = (campo is not null)
    and (campo is null or campo in (
      'cod_empresa', 'valor_aquisicao', 'valoriza', 'custo_total',
      'custo_revisoes', 'custo_forplan', 'custo_holdback', 'custo_acessorios', 'custo_adm',
      'custo_impostos', 'custo_comissoes', 'custo_despesas_gerais', 'preco_venda',
      'fipe', 'aa_valor_avaliado', 'aa_valor_top_dealer'))),
  constraint patio_sync_evento_origem_ck check (origem in ('nbs', 'fipe', 'aa'))
);

create index if not exists patio_sync_evento_criado_em_idx
  on public.patio_sync_evento (criado_em);
create index if not exists patio_sync_evento_chassi_idx
  on public.patio_sync_evento (chassi, id desc);

comment on table public.patio_sync_evento is
  'Pátio (060): o que mudou no estoque do pátio entre dois diffs (entrou, saiu, campo). '
  'Append-only; escrito só por patio_registrar_diff.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. FUNÇÕES AUXILIARES
-- ═════════════════════════════════════════════════════════════════════════════

-- Status do AA normalizado: maiúsculo, sem acento, espaços colapsados.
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

-- Corte padrão do destaque "mudou" (Q8): 00:00 de ONTEM no horário de Brasília.
create or replace function public.patio_corte_destaque()
returns timestamptz
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select (((now() at time zone 'America/Sao_Paulo')::date - 1)::timestamp) at time zone 'America/Sao_Paulo'
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. TRIGGERS: versão/autoria, log e guardas append-only
--    TRUNCATE pula triggers de linha: por isso é revogado na seção 8.
-- ═════════════════════════════════════════════════════════════════════════════

-- Bloqueio genérico
create or replace function public.patio_trg_bloqueia()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  raise exception 'pátio: % em % não é permitido (registro imutável)', tg_op, tg_table_name
    using errcode = 'check_violation';
end;
$$;

-- patio_valor BEFORE: versão e autoria são do banco (UPDATE direto na tabela também versiona).
-- Valor igual ao atual → a linha não é tocada (sem versão nova, sem evento).
create or replace function public.patio_trg_valor_antes()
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

  if new.chassi is distinct from old.chassi or new.campo is distinct from old.campo then
    raise exception 'pátio: chassi/campo de uma célula não mudam'
      using errcode = 'check_violation';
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

-- patio_valor AFTER: grava o evento. DEFINER porque authenticated não tem INSERT no log.
-- Contexto (origem, placa, custo/FIPE do momento) vem da RPC por set_config local
-- 'navesa.patio_ctx'; sem contexto (SQL Editor, UPDATE direto) → origem 'sql'.
create or replace function public.patio_trg_valor_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx    jsonb := coalesce(nullif(current_setting('navesa.patio_ctx', true), '')::jsonb, '{}'::jsonb);
  v_origem text  := coalesce(v_ctx ->> 'origem', 'sql');
  v_placa  text;
begin
  if tg_op = 'INSERT' and new.valor_num is null and new.valor_texto is null then
    return null;
  end if;
  if v_origem not in ('tela', 'xlsx', 'sql') then
    v_origem := 'sql';
  end if;

  v_placa := coalesce(nullif(btrim(v_ctx ->> 'placa'), ''),
                      (select e.placa from public.patio_estado e where e.chassi = new.chassi));

  insert into public.patio_valor_evento
    (chassi, campo, placa, antes_num, depois_num, antes_texto, depois_texto,
     origem, custo_real_momento, fipe_momento, criado_por)
  values
    (new.chassi, new.campo, v_placa,
     case when tg_op = 'UPDATE' then old.valor_num end, new.valor_num,
     case when tg_op = 'UPDATE' then old.valor_texto end, new.valor_texto,
     v_origem,
     round((v_ctx ->> 'custo_real')::numeric, 2),
     round((v_ctx ->> 'fipe')::numeric, 2),
     new.atualizado_por);

  return null;
end;
$$;

drop trigger if exists patio_valor_antes on public.patio_valor;
create trigger patio_valor_antes
  before insert or update on public.patio_valor
  for each row execute function public.patio_trg_valor_antes();

drop trigger if exists patio_valor_log on public.patio_valor;
create trigger patio_valor_log
  after insert or update on public.patio_valor
  for each row execute function public.patio_trg_valor_log();

drop trigger if exists patio_valor_sem_delete on public.patio_valor;
create trigger patio_valor_sem_delete
  before delete on public.patio_valor
  for each row execute function public.patio_trg_bloqueia();

drop trigger if exists patio_valor_evento_imutavel on public.patio_valor_evento;
create trigger patio_valor_evento_imutavel
  before update or delete on public.patio_valor_evento
  for each row execute function public.patio_trg_bloqueia();

drop trigger if exists patio_sync_evento_imutavel on public.patio_sync_evento;
create trigger patio_sync_evento_imutavel
  before update or delete on public.patio_sync_evento
  for each row execute function public.patio_trg_bloqueia();


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. VIEWS (security_invoker = on: o RLS de quem consulta vale nas tabelas base)
-- ═════════════════════════════════════════════════════════════════════════════

-- 4.1 aa_avaliacao_vigente: UMA avaliação por placa_norm.
--   Prioridade: UTILIZADO(1) > REPASSE(2) > AGUARDANDO MESA(3) > qualquer outro(9);
--   dentro da prioridade, data_avaliacao mais recente; empate, maior aa_id.
--   confiavel = status ∈ {UTILIZADO, REPASSE, AGUARDANDO MESA}. Não confiável → a tela usa
--   NBS e mostra o selo (ex.: "AA: AVALIADO, não usado"). Sem corte por data (decisão).
--   É a FONTE ÚNICA da escolha: o diff usa esta view; a tela deve ler dela também.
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

comment on view public.aa_avaliacao_vigente is
  'Pátio (060): avaliação do AA escolhida por placa (UTILIZADO > REPASSE > AGUARDANDO MESA, mais recente). '
  'confiavel=false → usar NBS e marcar.';

-- 4.2 patio_feed: os dois logs com colunas comuns. quem NULL = sistema (NBS/FIPE/AA).
--   Filtrar sempre por quando >= corte (índices em criado_em nos dois lados).
create or replace view public.patio_feed
with (security_invoker = on) as
select 'sync'::text        as fonte,
       s.id                as evento_id,
       s.criado_em         as quando,
       s.chassi,
       s.placa,
       s.tipo,
       s.campo,
       s.antes,
       s.depois,
       null::text          as antes_texto,
       null::text          as depois_texto,
       s.origem,
       null::uuid          as quem,
       s.execucao_id
  from public.patio_sync_evento s
union all
select 'manual'::text,
       m.id,
       m.criado_em,
       m.chassi,
       m.placa,
       'valor'::text,
       m.campo,
       m.antes_num,
       m.depois_num,
       m.antes_texto,
       m.depois_texto,
       m.origem,
       m.criado_por,
       null::bigint
  from public.patio_valor_evento m;

comment on view public.patio_feed is
  'Pátio (060): feed "o que mudou" = patio_sync_evento (fonte sync) ∪ patio_valor_evento (fonte manual). '
  'Corte padrão do destaque: patio_corte_destaque().';


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. RPC patio_salvar_celula (SECURITY INVOKER: o RLS faz a guarda)
-- ═════════════════════════════════════════════════════════════════════════════
-- Trava otimista POR CÉLULA. p_versao_esperada = versão que a tela tinha (0/NULL = célula
-- ainda não existe). Retorno:
--   { status: 'ok' | 'sem_mudanca' | 'conflito', celula: {linha atual de patio_valor} | null }
--   ok          gravou (versão nova em celula.versao)
--   sem_mudanca valor igual ao atual: nada gravado, sem evento (mesmo se a versão divergir)
--   conflito    versão diferente: NADA gravado; celula = valor atual, quem e quando
--               ("Manter o meu" = reenviar com celula.versao)
-- p_placa/p_custo_real/p_fipe = contexto do evento (custo/FIPE contra os quais decidiu).
create or replace function public.patio_salvar_celula(
  p_chassi           text,
  p_campo            text,
  p_valor_num        numeric,
  p_valor_texto      text,
  p_versao_esperada  integer,
  p_placa            text    default null,
  p_custo_real       numeric default null,
  p_fipe             numeric default null,
  p_origem           text    default 'tela'
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_chassi text := nullif(btrim(coalesce(p_chassi, '')), '');
  v_num    numeric(12,2);
  v_txt    text;
  v_atual  public.patio_valor%rowtype;
  v_nova   public.patio_valor%rowtype;
  v_ctx    text;
begin
  if v_chassi is null or char_length(v_chassi) > 40 then
    raise exception 'patio_salvar_celula: chassi inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_campo is null or p_campo not in ('minimo', 'compre_ja', 'webmotors', 'observacao') then
    raise exception 'patio_salvar_celula: campo inválido (%)', p_campo using errcode = 'invalid_parameter_value';
  end if;
  if p_origem is null or p_origem not in ('tela', 'xlsx') then
    raise exception 'patio_salvar_celula: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;

  if p_campo = 'observacao' then
    if p_valor_num is not null then
      raise exception 'patio_salvar_celula: observação aceita só texto' using errcode = 'invalid_parameter_value';
    end if;
    v_txt := nullif(btrim(coalesce(p_valor_texto, '')), '');
    if v_txt is not null and char_length(v_txt) > 500 then
      raise exception 'patio_salvar_celula: observação passa de 500 caracteres' using errcode = 'invalid_parameter_value';
    end if;
  else
    if nullif(btrim(coalesce(p_valor_texto, '')), '') is not null then
      raise exception 'patio_salvar_celula: % aceita só número', p_campo using errcode = 'invalid_parameter_value';
    end if;
    if p_valor_num is not null and p_valor_num < 0 then
      raise exception 'patio_salvar_celula: valor negativo' using errcode = 'invalid_parameter_value';
    end if;
    v_num := round(p_valor_num, 2);
  end if;

  v_ctx := jsonb_build_object(
             'origem',     p_origem,
             'placa',      nullif(btrim(coalesce(p_placa, '')), ''),
             'custo_real', round(p_custo_real, 2),
             'fipe',       round(p_fipe, 2))::text;

  select * into v_atual
    from public.patio_valor
   where chassi = v_chassi and campo = p_campo
   for update;

  -- Célula nova
  if not found then
    if v_num is null and v_txt is null then
      return jsonb_build_object('status', 'sem_mudanca', 'celula', null);
    end if;
    if coalesce(p_versao_esperada, 0) <> 0 then
      return jsonb_build_object('status', 'conflito', 'celula', null);
    end if;

    perform set_config('navesa.patio_ctx', v_ctx, true);
    insert into public.patio_valor (chassi, campo, valor_num, valor_texto)
    values (v_chassi, p_campo, v_num, v_txt)
    on conflict (chassi, campo) do nothing
    returning * into v_nova;
    perform set_config('navesa.patio_ctx', '', true);

    if v_nova.chassi is null then
      -- a outra pessoa criou a mesma célula no mesmo instante
      select * into v_atual
        from public.patio_valor
       where chassi = v_chassi and campo = p_campo
       for update;
      if (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt) then
        return jsonb_build_object('status', 'sem_mudanca', 'celula', to_jsonb(v_atual));
      end if;
      return jsonb_build_object('status', 'conflito', 'celula', to_jsonb(v_atual));
    end if;

    return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
  end if;

  -- Célula existente
  if (v_atual.valor_num, v_atual.valor_texto) is not distinct from (v_num, v_txt) then
    return jsonb_build_object('status', 'sem_mudanca', 'celula', to_jsonb(v_atual));
  end if;
  if p_versao_esperada is distinct from v_atual.versao then
    return jsonb_build_object('status', 'conflito', 'celula', to_jsonb(v_atual));
  end if;

  perform set_config('navesa.patio_ctx', v_ctx, true);
  update public.patio_valor
     set valor_num = v_num,
         valor_texto = v_txt
   where chassi = v_chassi and campo = p_campo
  returning * into v_nova;
  perform set_config('navesa.patio_ctx', '', true);

  if v_nova.chassi is null then
    raise exception 'patio_salvar_celula: sem permissão para alterar a célula' using errcode = '42501';
  end if;

  return jsonb_build_object('status', 'ok', 'celula', to_jsonb(v_nova));
end;
$$;

comment on function public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text) is
  'Pátio (060): grava uma célula manual com trava otimista (versao). Retorna status ok|sem_mudanca|conflito.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 6. patio_registrar_diff (SECURITY DEFINER, set-based, idempotente)
-- ═════════════════════════════════════════════════════════════════════════════
-- Compara veiculos_atual (patio AEROPORTO) + fipe_batch (FIPE confirmada) +
-- aa_avaliacao_vigente (AA confiável) com patio_estado; grava eventos e atualiza o estado.
--   • 1ª execução (estado vazio): só semeia, 0 eventos (evita 273 "entrou" falsos).
--   • Rodar 2x seguidas: a 2ª grava 0 eventos.
--   • Guarda de sync parcial: estoque atual < 50% dos carros no pátio segundo o estado →
--     NÃO grava saídas (entradas e campos sim) e registra alerta na execução.
--   • Comparação exata ao centavo (round 2 dos dois lados, IS DISTINCT FROM).
--     km e dias_patio NÃO são vigiados (mudam todo dia, sem informação).
--   • FIPE confirmada = regra de isFipeConfirmado (src/lib/fipe/batch-tipos.ts):
--     score >= 0.6 (FIPE_SCORE_MIN), plausibilidade_verificada, fipe_referencia não vazia,
--     preco_fipe > 0. Duplicação consciente: tests/patio-fipe-paridade.test.ts fixa os dois.
--   • Serializado por advisory lock (sync e import do AA ao mesmo tempo não duplicam).
-- Quem chama: sync NBS (service_role) ao fim de main(); aa_importar_avaliacoes; admin.
create or replace function public.patio_registrar_diff(p_origem text default 'nbs')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  c_patio     constant text := 'AEROPORTO';
  v_claims    jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_exec      bigint;
  v_snap      bigint;
  v_n_atual   integer;
  v_n_total   integer;
  v_n_patio   integer;
  v_semeia    boolean;
  v_suprime   boolean := false;
  v_alerta    text;
  v_ent       integer := 0;
  v_sai       integer := 0;
  v_campo     integer := 0;
begin
  if p_origem is null or p_origem not in ('nbs', 'fipe', 'aa', 'cron', 'manual') then
    raise exception 'patio_registrar_diff: origem inválida (%)', p_origem using errcode = 'invalid_parameter_value';
  end if;

  -- Guarda: com a 058, só admin/service_role/postgres. Antes da 058: logado, service_role
  -- ou postgres (hoje só o Marcos tem login).
  if to_regprocedure('public.auth_exigir_admin()') is not null then
    execute 'select public.auth_exigir_admin()';
  elsif not (auth.uid() is not null
             or coalesce(v_claims ->> 'role', '') = 'service_role'
             or session_user::text in ('postgres', 'supabase_admin')) then
    raise exception 'sem permissão: patio_registrar_diff' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('navesa.patio_registrar_diff'));

  -- Estoque atual do pátio, já no formato do estado (round 2 = mesma régua do numeric(12,2))
  drop table if exists pg_temp.patio_diff_atual;
  create temporary table patio_diff_atual on commit drop as
  select distinct on (v.chassi)
         v.chassi,
         v.placa,
         v.snapshot_id,
         v.cod_empresa,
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
   where v.patio = c_patio
     and coalesce(btrim(v.chassi), '') <> ''
   order by v.chassi, v.id desc;

  select count(*), max(snapshot_id) into v_n_atual, v_snap from pg_temp.patio_diff_atual;
  select count(*), count(*) filter (where no_patio) into v_n_total, v_n_patio from public.patio_estado;

  v_semeia := (v_n_total = 0);

  if v_semeia and v_n_atual = 0 then
    v_alerta := 'estoque do pátio veio vazio: nada semeado';
  elsif not v_semeia and v_n_patio > 0 and v_n_atual < v_n_patio * 0.5 then
    v_suprime := true;
    v_alerta := format('estoque do pátio veio com %s carros contra %s no estado (< 50%%): saídas NÃO registradas',
                       v_n_atual, v_n_patio);
  end if;

  insert into public.patio_sync_execucao
    (origem, snapshot_id, linhas_patio, linhas_estado, semeadura, saidas_suprimidas, alerta)
  values
    (p_origem, v_snap, v_n_atual, v_n_patio, v_semeia, v_suprime, v_alerta)
  returning id into v_exec;

  if not v_semeia then
    -- entrou: novo no estado, ou estava fora do pátio (voltou)
    insert into public.patio_sync_evento (execucao_id, chassi, placa, tipo, origem)
    select v_exec, a.chassi, a.placa, 'entrou', 'nbs'
      from pg_temp.patio_diff_atual a
      left join public.patio_estado e on e.chassi = a.chassi
     where e.chassi is null or not e.no_patio;
    get diagnostics v_ent = row_count;

    -- saiu: estava no pátio e não veio agora (salvo guarda de sync parcial)
    if not v_suprime then
      insert into public.patio_sync_evento (execucao_id, chassi, placa, tipo, origem)
      select v_exec, e.chassi, e.placa, 'saiu', 'nbs'
        from public.patio_estado e
       where e.no_patio
         and not exists (select 1 from pg_temp.patio_diff_atual a where a.chassi = e.chassi);
      get diagnostics v_sai = row_count;
    end if;

    -- campo: só para quem já estava no pátio (quem entrou/voltou gera só "entrou")
    insert into public.patio_sync_evento (execucao_id, chassi, placa, tipo, campo, antes, depois, origem)
    select v_exec, a.chassi, a.placa, 'campo', x.campo, x.antes, x.depois, x.origem
      from pg_temp.patio_diff_atual a
      join public.patio_estado e on e.chassi = a.chassi and e.no_patio
     cross join lateral (values
       ('cod_empresa',           e.cod_empresa::numeric,    a.cod_empresa::numeric,    'nbs'),
       ('valor_aquisicao',       e.valor_aquisicao,         a.valor_aquisicao,         'nbs'),
       ('valoriza',              e.valoriza,                a.valoriza,                'nbs'),
       ('custo_total',           e.custo_total,             a.custo_total,             'nbs'),
       ('custo_revisoes',        e.custo_revisoes,          a.custo_revisoes,          'nbs'),
       ('custo_forplan',         e.custo_forplan,           a.custo_forplan,           'nbs'),
       ('custo_holdback',        e.custo_holdback,          a.custo_holdback,          'nbs'),
       ('custo_acessorios',      e.custo_acessorios,        a.custo_acessorios,        'nbs'),
       ('custo_adm',             e.custo_adm,               a.custo_adm,               'nbs'),
       ('custo_impostos',        e.custo_impostos,          a.custo_impostos,          'nbs'),
       ('custo_comissoes',       e.custo_comissoes,         a.custo_comissoes,         'nbs'),
       ('custo_despesas_gerais', e.custo_despesas_gerais,   a.custo_despesas_gerais,   'nbs'),
       ('preco_venda',           e.preco_venda,             a.preco_venda,             'nbs'),
       ('fipe',                  e.fipe_confirmada,         a.fipe_confirmada,         'fipe'),
       ('aa_valor_avaliado',     e.aa_valor_avaliado,       a.aa_valor_avaliado,       'aa'),
       ('aa_valor_top_dealer',   e.aa_valor_top_dealer,     a.aa_valor_top_dealer,     'aa')
     ) as x (campo, antes, depois, origem)
     where x.antes is distinct from x.depois;
    get diagnostics v_campo = row_count;
  end if;

  -- estado: upsert de quem está no pátio (só toca a linha se algo mudou)
  insert into public.patio_estado as e
    (chassi, no_patio, placa, cod_empresa, valor_aquisicao, valoriza, custo_total,
     custo_revisoes, custo_forplan, custo_holdback, custo_acessorios, custo_adm,
     custo_impostos, custo_comissoes, custo_despesas_gerais, preco_venda, fipe_confirmada,
     aa_id, aa_valor_avaliado, aa_valor_top_dealer, entrou_em, saiu_em, voltou_em, atualizado_em)
  select a.chassi, true, a.placa, a.cod_empresa, a.valor_aquisicao, a.valoriza, a.custo_total,
         a.custo_revisoes, a.custo_forplan, a.custo_holdback, a.custo_acessorios, a.custo_adm,
         a.custo_impostos, a.custo_comissoes, a.custo_despesas_gerais, a.preco_venda, a.fipe_confirmada,
         a.aa_id, a.aa_valor_avaliado, a.aa_valor_top_dealer,
         case when v_semeia then null else now() end, null, null, now()
    from pg_temp.patio_diff_atual a
  on conflict (chassi) do update set
         no_patio              = true,
         placa                 = excluded.placa,
         cod_empresa           = excluded.cod_empresa,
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
         entrou_em             = case when e.no_patio then e.entrou_em else now() end,
         voltou_em             = case when e.no_patio then e.voltou_em else now() end,
         atualizado_em         = now()
   where (e.no_patio, e.placa, e.cod_empresa, e.valor_aquisicao, e.valoriza, e.custo_total,
          e.custo_revisoes, e.custo_forplan, e.custo_holdback, e.custo_acessorios, e.custo_adm,
          e.custo_impostos, e.custo_comissoes, e.custo_despesas_gerais, e.preco_venda,
          e.fipe_confirmada, e.aa_id, e.aa_valor_avaliado, e.aa_valor_top_dealer)
         is distinct from
         (true, excluded.placa, excluded.cod_empresa, excluded.valor_aquisicao, excluded.valoriza,
          excluded.custo_total, excluded.custo_revisoes, excluded.custo_forplan, excluded.custo_holdback,
          excluded.custo_acessorios, excluded.custo_adm, excluded.custo_impostos, excluded.custo_comissoes,
          excluded.custo_despesas_gerais, excluded.preco_venda, excluded.fipe_confirmada, excluded.aa_id,
          excluded.aa_valor_avaliado, excluded.aa_valor_top_dealer);

  -- estado: saídas
  if not v_semeia and not v_suprime then
    update public.patio_estado e
       set no_patio = false,
           saiu_em = now(),
           atualizado_em = now()
     where e.no_patio
       and not exists (select 1 from pg_temp.patio_diff_atual a where a.chassi = e.chassi);
  end if;

  update public.patio_sync_execucao
     set eventos = v_ent + v_sai + v_campo,
         concluido_em = now()
   where id = v_exec;

  drop table if exists pg_temp.patio_diff_atual;

  return jsonb_build_object(
    'execucao_id',       v_exec,
    'semeadura',         v_semeia,
    'linhas_patio',      v_n_atual,
    'entraram',          v_ent,
    'sairam',            v_sai,
    'campos',            v_campo,
    'saidas_suprimidas', v_suprime,
    'alerta',            v_alerta);
end;
$$;

comment on function public.patio_registrar_diff(text) is
  'Pátio (060): diff estoque do pátio × patio_estado → patio_sync_evento. Idempotente; 1ª execução só '
  'semeia; sync parcial (< 50%) não gera saídas. Chamar ao fim do sync NBS e do import AA.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 7. RPC aa_importar_avaliacoes (SECURITY INVOKER)
-- ═════════════════════════════════════════════════════════════════════════════
-- p = { arquivo_nome, arquivo_sha256 (hex minúsculo, 64),
--       linhas: [ { aa_id, data_avaliacao (ISO), status, placa, valor_avaliado,
--                   valor_top_dealer } ] }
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

  -- mesmo arquivo = no-op
  select i.id into v_import from public.aa_avaliacao_import i where i.arquivo_sha256 = v_sha;
  if found then
    return jsonb_build_object('import_id', v_import, 'novo', false);
  end if;

  -- validação das linhas antes de gravar (aa_id e status obrigatórios)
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
           (j ->> 'aa_id')::bigint                                        as aa_id,
           nullif(btrim(coalesce(j ->> 'data_avaliacao', '')), '')::timestamptz as data_avaliacao,
           public.aa_status_norm(j ->> 'status')                          as status,
           left(nullif(btrim(coalesce(j ->> 'placa', '')), ''), 20)       as placa,
           round(nullif(j ->> 'valor_avaliado', '')::numeric, 2)          as valor_avaliado,
           round(nullif(j ->> 'valor_top_dealer', '')::numeric, 2)        as valor_top_dealer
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

  update public.aa_avaliacao_import
     set inseridas = v_ins, atualizadas = v_upd
   where id = v_import;

  begin
    v_diff := public.patio_registrar_diff('aa');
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

comment on function public.aa_importar_avaliacoes(jsonb) is
  'Pátio (060): importa o relatório de avaliações do AA (upsert por aa_id). Idempotente por sha256; '
  'chama patio_registrar_diff(''aa'') no fim.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 8. RLS (condicional à 059), GRANTS, cerebro_leitor
-- ═════════════════════════════════════════════════════════════════════════════

-- 8.1 Policies. 's' = tem escrita por authenticated (via RPC INVOKER); 'n' = só leitura.
do $$
declare
  cfg constant text[][] := array[
    ['patio_valor',          's'],
    ['aa_avaliacao',         's'],
    ['aa_avaliacao_import',  's'],
    ['patio_valor_evento',   'n'],
    ['patio_estado',         'n'],
    ['patio_sync_evento',    'n'],
    ['patio_sync_execucao',  'n']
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
      -- mesmo formato da 059 (tabelas só-admin)
      execute format('create policy perfil_select on public.%I for select to authenticated using (%s)', t, v_admin);
      if cfg[i][2] = 's' then
        execute format('create policy perfil_admin_insert on public.%I for insert to authenticated with check (%s)', t, v_admin);
        execute format('create policy perfil_admin_update on public.%I for update to authenticated using (%s) with check (%s)', t, v_admin, v_admin);
        execute format('create policy perfil_admin_delete on public.%I for delete to authenticated using (%s)', t, v_admin);
      end if;
    else
      -- forma da 054 (antes da 059)
      if cfg[i][2] = 's' then
        execute format('create policy authenticated_all_access on public.%I for all to authenticated using (%s) with check (%s)',
                       t, v_logado, v_logado);
      else
        execute format('create policy authenticated_select on public.%I for select to authenticated using (%s)',
                       t, v_logado);
      end if;
    end if;
  end loop;

  raise notice '060: policies no modo %', case when v_perfil then 'PERFIL (059 aplicada: só admin)' else 'LOGADO (059 ainda não aplicada)' end;
end
$$;

-- 8.2 Privilégios de tabela: anon nada; authenticated lê tudo e escreve só onde a RPC
--     INVOKER precisa; logs e estado sem escrita; TRUNCATE de ninguém além do dono.
do $$
declare t text;
begin
  foreach t in array array[
    'patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
    'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'
  ] loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('revoke truncate on table public.%I from service_role', t);
    execute format('grant select on table public.%I to authenticated, service_role', t);
  end loop;
end
$$;

grant insert, update on table public.patio_valor  to authenticated;
grant insert, update on table public.aa_avaliacao to authenticated;
grant insert, update on table public.aa_avaliacao_import to authenticated;

revoke all on table public.aa_avaliacao_vigente, public.patio_feed from public, anon;
grant select on table public.aa_avaliacao_vigente, public.patio_feed to authenticated, service_role;

-- 8.3 Funções: RPCs para authenticated/service_role; triggers para ninguém.
do $$
declare f text;
begin
  foreach f in array array[
    'public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text)',
    'public.aa_importar_avaliacoes(jsonb)',
    'public.patio_registrar_diff(text)',
    'public.patio_corte_destaque()',
    'public.aa_status_norm(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  foreach f in array array[
    'public.patio_trg_bloqueia()',
    'public.patio_trg_valor_antes()',
    'public.patio_trg_valor_log()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;

-- 8.4 cerebro_leitor (051): SELECT nas 7 tabelas e 2 views; escrita e EXECUTE nunca.
do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    raise notice '060: role cerebro_leitor não existe — grants do cérebro ignorados';
    return;
  end if;

  foreach t in array array[
    'patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
    'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'
  ] loop
    execute format('revoke all on table public.%I from cerebro_leitor', t);
    execute format('grant select on table public.%I to cerebro_leitor', t);
    execute format('drop policy if exists cerebro_leitor_select on public.%I', t);
    execute format('create policy cerebro_leitor_select on public.%I for select to cerebro_leitor using (true)', t);
  end loop;

  execute 'revoke all on table public.aa_avaliacao_vigente, public.patio_feed from cerebro_leitor';
  execute 'grant select on table public.aa_avaliacao_vigente, public.patio_feed to cerebro_leitor';

  execute 'revoke all on function '
          'public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text), '
          'public.aa_importar_avaliacoes(jsonb), public.patio_registrar_diff(text), '
          'public.patio_trg_bloqueia(), public.patio_trg_valor_antes(), public.patio_trg_valor_log() '
          'from cerebro_leitor';
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 9. REALTIME (doc §7A): edição do outro usuário em ~1 s; fim do sync recarrega a grade
--    postgres_changes respeita o RLS (com a 059: só admin recebe).
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice '060: publication supabase_realtime não existe — Realtime não configurado';
    return;
  end if;
  foreach t in array array['patio_valor', 'patio_sync_execucao'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 10. VERIFICAÇÃO FINAL (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_modo    text := current_setting('navesa.m060_modo', true);
  v_sem_rls text;
  v_pol     integer;
  v_esp     integer;
  v_aberta  text;
  v_definer text;
begin
  select string_agg(c.relname, ', ') into v_sem_rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                       'patio_estado', 'patio_sync_evento', 'patio_sync_execucao')
     and not c.relrowsecurity;
  if v_sem_rls is not null then
    raise exception '060: RLS desligado em %', v_sem_rls;
  end if;

  select count(*) into v_pol
    from pg_policies
   where schemaname = 'public'
     and tablename in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                       'patio_estado', 'patio_sync_evento', 'patio_sync_execucao')
     and policyname <> 'cerebro_leitor_select';
  -- perfil: 3×4 + 4×1 = 16 · logado: 7×1 = 7
  v_esp := case when v_modo = 'perfil' then 16 else 7 end;
  if v_pol <> v_esp then
    raise exception '060: % policies nas tabelas do pátio (esperado % no modo %)', v_pol, v_esp, v_modo;
  end if;

  select string_agg(tablename || '.' || policyname, ', ') into v_aberta
    from pg_policies
   where schemaname = 'public'
     and tablename in ('patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                       'patio_estado', 'patio_sync_evento', 'patio_sync_execucao')
     and ('public' = any (roles) or 'anon' = any (roles));
  if v_aberta is not null then
    raise exception '060: policy aberta para public/anon: %', v_aberta;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into v_definer
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('patio_salvar_celula', 'aa_importar_avaliacoes', 'patio_registrar_diff',
                       'patio_corte_destaque', 'aa_status_norm', 'patio_trg_bloqueia',
                       'patio_trg_valor_antes', 'patio_trg_valor_log')
     and p.prosecdef;
  if v_definer is distinct from 'patio_registrar_diff, patio_trg_valor_log' then
    raise exception '060: funções SECURITY DEFINER inesperadas: %', v_definer;
  end if;

  if has_table_privilege('anon', 'public.patio_valor', 'select')
     or has_table_privilege('authenticated', 'public.patio_valor_evento', 'insert')
     or has_table_privilege('authenticated', 'public.patio_sync_evento', 'insert')
     or has_table_privilege('authenticated', 'public.patio_estado', 'update')
     or has_function_privilege('anon', 'public.patio_registrar_diff(text)', 'execute') then
    raise exception '060: grants errados (anon lê / authenticated escreve em log ou estado)';
  end if;

  raise notice '060 OK: modo %, % policies, Realtime em patio_valor/patio_sync_execucao', v_modo, v_pol;
end
$$;

-- Auditoria (opcional, depois):
--   select tablename, policyname, cmd, roles, qual from pg_policies
--    where tablename like 'patio%' or tablename like 'aa\_%' order by 1, 2;
--   select public.patio_registrar_diff('manual');   -- 1ª vez: semeadura (0 eventos)

-- ═════════════════════════════════════════════════════════════════════════════
-- B2. FIM CÓPIA 060
-- ═════════════════════════════════════════════════════════════════════════════

do $$
begin
  perform ensaio_060.ok('B idempotência: 2ª aplicação deixa o catálogo idêntico',
    ensaio_060.digital() = ensaio_060.v('digital_1'),
    'policies, triggers, índices, funções (corpo + ACL), grants de tabela e publication');
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- C. ESTRUTURAIS (como postgres)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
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

  perform ensaio_060.ok('C2 Realtime: patio_valor e patio_sync_execucao na publication',
    (select count(*) from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename in ('patio_valor', 'patio_sync_execucao')) = 2,
    'supabase_realtime');

  foreach t in array array['patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                           'patio_estado', 'patio_sync_evento', 'patio_sync_execucao',
                           'aa_avaliacao_vigente', 'patio_feed'] loop
    if has_table_privilege('anon', format('public.%I', t), 'select') then v_ruim := v_ruim || t || ' '; end if;
  end loop;
  foreach f in array array[
    'public.patio_salvar_celula(text, text, numeric, text, integer, text, numeric, numeric, text)',
    'public.aa_importar_avaliacoes(jsonb)', 'public.patio_registrar_diff(text)',
    'public.patio_corte_destaque()', 'public.aa_status_norm(text)'] loop
    if has_function_privilege('anon', f, 'execute') then v_ruim := v_ruim || f || ' '; end if;
  end loop;
  perform ensaio_060.ok('C3 anon sem SELECT nas 9 relações e sem EXECUTE nas 5 funções', v_ruim = '',
    case when v_ruim = '' then 'nada liberado para anon' else 'liberado: ' || v_ruim end);

  v_ruim := '';
  foreach t in array array['patio_valor_evento', 'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'] loop
    if has_table_privilege('authenticated', format('public.%I', t), 'insert')
       or has_table_privilege('authenticated', format('public.%I', t), 'update')
       or has_table_privilege('authenticated', format('public.%I', t), 'delete') then
      v_ruim := v_ruim || t || ' ';
    end if;
  end loop;
  foreach t in array array['patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                           'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'] loop
    if has_table_privilege('authenticated', format('public.%I', t), 'truncate')
       or has_table_privilege('service_role', format('public.%I', t), 'truncate') then
      v_ruim := v_ruim || t || '(truncate) ';
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.patio_valor', 'delete') then v_ruim := v_ruim || 'patio_valor(delete) '; end if;
  perform ensaio_060.ok('C4 authenticated não escreve em log/estado/execução; ninguém faz TRUNCATE/DELETE de célula',
    v_ruim = '', case when v_ruim = '' then 'ok' else 'liberado: ' || v_ruim end);

  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    v_ruim := '';
    foreach t in array array['patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                             'patio_estado', 'patio_sync_evento', 'patio_sync_execucao'] loop
      if not has_table_privilege('cerebro_leitor', format('public.%I', t), 'select')
         or has_table_privilege('cerebro_leitor', format('public.%I', t), 'insert')
         or has_table_privilege('cerebro_leitor', format('public.%I', t), 'update')
         or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                          and policyname = 'cerebro_leitor_select') then
        v_ruim := v_ruim || t || ' ';
      end if;
    end loop;
    if has_function_privilege('cerebro_leitor', 'public.patio_registrar_diff(text)', 'execute')
       or has_function_privilege('cerebro_leitor', 'public.aa_importar_avaliacoes(jsonb)', 'execute') then
      v_ruim := v_ruim || 'EXECUTE ';
    end if;
    perform ensaio_060.ok('C5 cerebro_leitor: lê as 7 tabelas, não escreve, não executa RPC', v_ruim = '',
      case when v_ruim = '' then 'ok' else 'errado: ' || v_ruim end);
  else
    perform ensaio_060.reg('C5', 'ATENÇÃO', 'role cerebro_leitor não existe neste banco');
  end if;

  perform ensaio_060.ok('C6 corte do destaque = 00:00 de ontem (Brasília)',
    public.patio_corte_destaque() < now() - interval '24 hours'
      and public.patio_corte_destaque() >= now() - interval '48 hours'
      and to_char(public.patio_corte_destaque() at time zone 'America/Sao_Paulo', 'HH24:MI:SS') = '00:00:00',
    format('corte = %s', public.patio_corte_destaque() at time zone 'America/Sao_Paulo'));

  perform ensaio_060.ok('C7 status do AA normalizado',
    public.aa_status_norm('  aguardando   mesa ') = 'AGUARDANDO MESA'
      and public.aa_status_norm('Utilizado') = 'UTILIZADO'
      and public.aa_status_norm('Avaliação') = 'AVALIACAO'
      and public.aa_status_norm('   ') is null,
    'aguardando mesa / Utilizado / Avaliação / vazio');
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- D. CÉLULAS COMO O ADMIN (trava otimista + log por trigger)
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('request.jwt.claims',
  json_build_object('sub', ensaio_060.v('admin_id'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  x      text := ensaio_060.v('x_chassi');
  pl     text := ensaio_060.v('x_placa');
  r      jsonb;
  v_st   text;
  v_ev0  bigint;
  v_ev   bigint;
  v_rows bigint;
begin
  select count(*) into v_ev0 from public.patio_valor_evento where chassi = x;
  -- limpa o que já houver na célula de teste (ensaio sobre banco com dados reais)
  if exists (select 1 from public.patio_valor where chassi = x and campo = 'minimo') then
    perform ensaio_060.reg('D0', 'INFO', 'carro X já tinha Mínimo gravado: testes de versão partem da versão atual');
  end if;

  -- D1 célula nova (versão esperada 0)
  r := public.patio_salvar_celula(x, 'minimo', 50000.004, null,
         coalesce((select versao from public.patio_valor where chassi = x and campo = 'minimo'), 0),
         pl, 40000, 60000, 'tela');
  perform ensaio_060.ok('D1 grava Mínimo (arredonda ao centavo)',
    r ->> 'status' = 'ok' and (r -> 'celula' ->> 'valor_num')::numeric = 50000.00,
    r::text);
  insert into ensaio_060.ctx values ('x_versao', r -> 'celula' ->> 'versao');

  -- D2 mesmo valor = sem mudança, sem evento
  select count(*) into v_ev from public.patio_valor_evento where chassi = x;
  r := public.patio_salvar_celula(x, 'minimo', 50000, null, ensaio_060.v('x_versao')::integer);
  perform ensaio_060.ok('D2 mesmo valor → sem_mudanca e nenhum evento',
    r ->> 'status' = 'sem_mudanca'
      and (select count(*) from public.patio_valor_evento where chassi = x) = v_ev,
    r ->> 'status');

  -- D3 versão certa → versão +1
  r := public.patio_salvar_celula(x, 'minimo', 51000, null, ensaio_060.v('x_versao')::integer, pl, 40000, 60000);
  perform ensaio_060.ok('D3 versão certa grava e incrementa',
    r ->> 'status' = 'ok' and (r -> 'celula' ->> 'versao')::integer = ensaio_060.v('x_versao')::integer + 1,
    format('versão %s → %s', ensaio_060.v('x_versao'), r -> 'celula' ->> 'versao'));

  -- D4 versão velha → conflito, nada gravado, devolve o valor atual
  select count(*) into v_ev from public.patio_valor_evento where chassi = x;
  r := public.patio_salvar_celula(x, 'minimo', 52000, null, ensaio_060.v('x_versao')::integer);
  perform ensaio_060.ok('D4 versão velha → conflito com valor atual, sem gravar',
    r ->> 'status' = 'conflito'
      and (r -> 'celula' ->> 'valor_num')::numeric = 51000
      and r -> 'celula' ->> 'atualizado_por' = ensaio_060.v('admin_id')
      and (select valor_num from public.patio_valor where chassi = x and campo = 'minimo') = 51000
      and (select count(*) from public.patio_valor_evento where chassi = x) = v_ev,
    r::text);

  -- D5 versão velha mas valor igual ao atual → sem_mudanca (não incomoda a pessoa)
  r := public.patio_salvar_celula(x, 'minimo', 51000, null, ensaio_060.v('x_versao')::integer);
  perform ensaio_060.ok('D5 versão velha com o mesmo valor → sem_mudanca', r ->> 'status' = 'sem_mudanca', r ->> 'status');

  -- D6 validações
  v_st := '';
  begin perform public.patio_salvar_celula(x, 'observacao', 10, null, 0); v_st := v_st || 'obs-num passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'obs-num ' || sqlstate || '; '; end if; end;
  begin perform public.patio_salvar_celula(x, 'compre_ja', -1, null, 0); v_st := v_st || 'negativo passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'negativo ' || sqlstate || '; '; end if; end;
  begin perform public.patio_salvar_celula(x, 'preco', 1, null, 0); v_st := v_st || 'campo passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'campo ' || sqlstate || '; '; end if; end;
  begin perform public.patio_salvar_celula(x, 'webmotors', null, 'abc', 0); v_st := v_st || 'texto-em-valor passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'texto-em-valor ' || sqlstate || '; '; end if; end;
  begin perform public.patio_salvar_celula(x, 'observacao', null, repeat('x', 501), 0); v_st := v_st || '501 chars passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || '501 chars ' || sqlstate || '; '; end if; end;
  begin perform public.patio_salvar_celula('  ', 'minimo', 1, null, 0); v_st := v_st || 'chassi vazio passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'chassi vazio ' || sqlstate || '; '; end if; end;
  begin perform public.patio_salvar_celula(x, 'minimo', 1, null, 0, null, null, null, 'sql'); v_st := v_st || 'origem sql passou; ';
  exception when others then if sqlstate <> '22023' then v_st := v_st || 'origem ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('D6 validações (obs com número, negativo, campo, texto em valor, 501 chars, chassi, origem)',
    v_st = '', case when v_st = '' then 'todas recusadas com 22023' else v_st end);

  -- D7 observação (um texto por carro; espaços aparados)
  r := public.patio_salvar_celula(x, 'observacao', null, '  ensaio 060  ',
         coalesce((select versao from public.patio_valor where chassi = x and campo = 'observacao'), 0));
  perform ensaio_060.ok('D7 observação grava texto aparado',
    r ->> 'status' in ('ok', 'sem_mudanca') and r -> 'celula' ->> 'valor_texto' = 'ensaio 060', r::text);

  -- D8 apagar (NULL) com a versão certa: a linha fica, valor NULL
  r := public.patio_salvar_celula(x, 'minimo', null, null, ensaio_060.v('x_versao')::integer + 1);
  perform ensaio_060.ok('D8 apagar célula = NULL com versão nova (linha fica)',
    r ->> 'status' = 'ok' and r -> 'celula' ->> 'valor_num' is null
      and exists (select 1 from public.patio_valor where chassi = x and campo = 'minimo'),
    r::text);

  -- D9 log: eventos com origem tela, autor, contexto do momento
  perform ensaio_060.ok('D9 log por trigger (3 de Mínimo + 1 de observação, origem tela, autor, custo/FIPE do momento)',
    (select count(*) from public.patio_valor_evento where chassi = x) - v_ev0 = 4
      and exists (select 1 from public.patio_valor_evento
                   where chassi = x and campo = 'minimo' and depois_num = 50000 and origem = 'tela'
                     and custo_real_momento = 40000 and fipe_momento = 60000 and placa = pl
                     and criado_por = ensaio_060.v('admin_id')::uuid)
      and exists (select 1 from public.patio_valor_evento
                   where chassi = x and campo = 'minimo' and antes_num = 51000 and depois_num is null),
    format('%s eventos novos', (select count(*) from public.patio_valor_evento where chassi = x) - v_ev0));

  -- D10 UPDATE direto na tabela (fora da RPC) também versiona e loga (origem sql)
  update public.patio_valor set valor_num = 53000 where chassi = x and campo = 'minimo';
  perform ensaio_060.ok('D10 UPDATE direto versiona e loga com origem sql',
    (select versao from public.patio_valor where chassi = x and campo = 'minimo') = ensaio_060.v('x_versao')::integer + 2
      and exists (select 1 from public.patio_valor_evento
                   where chassi = x and campo = 'minimo' and depois_num = 53000 and origem = 'sql'),
    format('versão = %s', (select versao from public.patio_valor where chassi = x and campo = 'minimo')));

  -- D11 o que o admin NÃO consegue fazer
  v_st := '';
  begin delete from public.patio_valor where chassi = x; v_st := v_st || 'delete célula passou; ';
  exception when others then if sqlstate not in ('42501', '23514') then v_st := v_st || 'delete célula ' || sqlstate || '; '; end if; end;
  begin update public.patio_valor_evento set depois_num = 1 where chassi = x; v_st := v_st || 'update log passou; ';
  exception when others then if sqlstate not in ('42501', '23514') then v_st := v_st || 'update log ' || sqlstate || '; '; end if; end;
  begin insert into public.patio_valor_evento (chassi, campo, origem) values (x, 'minimo', 'tela'); v_st := v_st || 'forjar log passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'forjar log ' || sqlstate || '; '; end if; end;
  begin insert into public.patio_sync_evento (execucao_id, chassi, tipo, origem) values (1, x, 'saiu', 'nbs'); v_st := v_st || 'forjar sync passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'forjar sync ' || sqlstate || '; '; end if; end;
  begin update public.patio_estado set no_patio = false; v_st := v_st || 'mexer no estado passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'estado ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('D11 admin não apaga célula, não altera nem forja log, não mexe no estado',
    v_st = '', case when v_st = '' then 'tudo recusado' else v_st end);

  -- D12 feed
  perform ensaio_060.ok('D12 patio_feed mostra os eventos manuais desde o corte',
    (select count(*) from public.patio_feed
      where chassi = x and fonte = 'manual' and quando >= public.patio_corte_destaque()) >= 5,
    format('%s eventos manuais de X no feed', (select count(*) from public.patio_feed
      where chassi = x and fonte = 'manual' and quando >= public.patio_corte_destaque())));
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- D13: os OUTROS admins ativos (2º admin): enxergam e editam o mesmo
do $$
declare
  a     text;
  r     jsonb;
  v_n   bigint;
  v_pg  bigint := (select count(*) from public.patio_valor);
  v_res text := '';
  v_ok  boolean := true;
  v_qtd integer := 0;
begin
  foreach a in array string_to_array(ensaio_060.v('admins'), ',') loop
    continue when a = ensaio_060.v('admin_id');
    v_qtd := v_qtd + 1;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_n from public.patio_valor;
    r := public.patio_salvar_celula(ensaio_060.v('x_chassi'), 'webmotors', 61000,
           null, coalesce((select versao from public.patio_valor
                            where chassi = ensaio_060.v('x_chassi') and campo = 'webmotors'), 0));
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    v_res := v_res || format('%s: vê %s/%s, salvar=%s; ', left(a, 8), v_n, v_pg, r ->> 'status');
    if v_n <> v_pg or r ->> 'status' <> 'ok' then v_ok := false; end if;
  end loop;
  if v_qtd = 0 then
    perform ensaio_060.reg('D13 2º admin vê e edita patio_valor', 'INFO',
      'só 1 admin ativo agora (cadastre o 2º com admin_salvar_perfil e rode o ensaio de novo para testar)');
  else
    perform ensaio_060.ok('D13 2º admin vê e edita patio_valor', v_ok, v_res);
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- E. DIFF DO SYNC (como postgres = o mesmo caminho do service_role)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  r      jsonb;
  v_n    integer := ensaio_060.v('n_patio')::integer;
  v_dist integer;
begin
  select count(distinct chassi) into v_dist from public.veiculos_atual where patio = 'AEROPORTO';
  if exists (select 1 from public.patio_estado) then
    perform ensaio_060.reg('E0', 'INFO', 'patio_estado já tinha linhas: zerado só nesta transação para testar a semeadura');
    delete from public.patio_estado;
  end if;

  r := public.patio_registrar_diff('manual');
  perform ensaio_060.ok('E1 1ª execução só semeia (0 eventos)',
    (r ->> 'semeadura')::boolean and (r ->> 'entraram')::int = 0 and (r ->> 'campos')::int = 0
      and (select count(*) from public.patio_sync_evento where execucao_id = (r ->> 'execucao_id')::bigint) = 0
      and (select count(*) from public.patio_estado where no_patio) = v_dist,
    format('%s; estado = %s (esperado %s)', r, (select count(*) from public.patio_estado), v_dist));

  r := public.patio_registrar_diff('nbs');
  perform ensaio_060.ok('E2 2ª execução seguida = 0 eventos (idempotente)',
    not (r ->> 'semeadura')::boolean
      and (select eventos from public.patio_sync_execucao where id = (r ->> 'execucao_id')::bigint) = 0,
    r::text);
end
$$;

-- E3 gasto novo (revisões +850) num carro
update public.veiculos
   set custo_revisoes = coalesce(custo_revisoes, 0) + 850
 where id = ensaio_060.v('x_id')::bigint;

do $$
declare r jsonb;
begin
  r := public.patio_registrar_diff('nbs');
  perform ensaio_060.ok('E3 gasto por categoria vira 1 evento (custo_revisoes +850)',
    (r ->> 'campos')::int = 1
      and exists (select 1 from public.patio_sync_evento
                   where execucao_id = (r ->> 'execucao_id')::bigint and chassi = ensaio_060.v('x_chassi')
                     and tipo = 'campo' and campo = 'custo_revisoes' and origem = 'nbs'
                     and coalesce(depois, 0) - coalesce(antes, 0) = 850),
    r::text);
end
$$;

-- E4 carro sai do pátio
update public.veiculos set patio = 'ENSAIO060' where id = ensaio_060.v('y_id')::bigint;

do $$
declare r jsonb;
begin
  r := public.patio_registrar_diff('nbs');
  perform ensaio_060.ok('E4 saída: 1 evento saiu, estado fora do pátio',
    (r ->> 'sairam')::int = 1 and (r ->> 'entraram')::int = 0
      and (select not no_patio and saiu_em is not null from public.patio_estado where chassi = ensaio_060.v('y_chassi')),
    r::text);
end
$$;

-- E5 o mesmo carro volta
update public.veiculos set patio = 'AEROPORTO' where id = ensaio_060.v('y_id')::bigint;

do $$
declare r jsonb;
begin
  r := public.patio_registrar_diff('nbs');
  perform ensaio_060.ok('E5 volta: 1 evento entrou, voltou_em preenchido (selo "voltou")',
    (r ->> 'entraram')::int = 1 and (r ->> 'sairam')::int = 0 and (r ->> 'campos')::int = 0
      and (select no_patio and voltou_em is not null and entrou_em is not null
             from public.patio_estado where chassi = ensaio_060.v('y_chassi')),
    r::text);
end
$$;

-- E6 sync parcial: 60% do pátio "some"
update public.veiculos set patio = 'ENSAIO060P'
 where id in (select id from public.veiculos_atual where patio = 'AEROPORTO'
               order by id limit ceil(ensaio_060.v('n_patio')::numeric * 0.6)::integer);

do $$
declare r jsonb;
begin
  r := public.patio_registrar_diff('nbs');
  perform ensaio_060.ok('E6 sync parcial (< 50%) NÃO gera saídas e registra alerta',
    (r ->> 'saidas_suprimidas')::boolean and (r ->> 'sairam')::int = 0
      and (select alerta is not null and saidas_suprimidas from public.patio_sync_execucao
            where id = (r ->> 'execucao_id')::bigint)
      and (select count(*) from public.patio_estado where not no_patio) = 0,
    r::text);
end
$$;

update public.veiculos set patio = 'AEROPORTO' where patio = 'ENSAIO060P';

do $$
declare r jsonb;
begin
  r := public.patio_registrar_diff('nbs');
  perform ensaio_060.ok('E6b sync normal depois do parcial = 0 eventos',
    (select eventos from public.patio_sync_execucao where id = (r ->> 'execucao_id')::bigint) = 0, r::text);
end
$$;

-- E7 FIPE confirmada muda (só carro com FIPE confirmada pela regra do isFipeConfirmado)
do $$
declare
  z text;
  r jsonb;
begin
  select f.chassi into z
    from public.fipe_batch f
    join public.veiculos_atual v on v.chassi = f.chassi and v.patio = 'AEROPORTO'
   where f.score >= 0.6 and f.plausibilidade_verificada and coalesce(f.fipe_referencia, '') <> '' and f.preco_fipe > 0
   order by f.chassi limit 1;
  if z is null then
    perform ensaio_060.reg('E7 FIPE confirmada vira evento origem fipe', 'ATENÇÃO', 'nenhum carro do pátio com FIPE confirmada');
    return;
  end if;
  update public.fipe_batch set preco_fipe = preco_fipe + 1000 where chassi = z;
  r := public.patio_registrar_diff('fipe');
  perform ensaio_060.ok('E7 FIPE confirmada vira evento origem fipe (+1000)',
    (r ->> 'campos')::int = 1
      and exists (select 1 from public.patio_sync_evento
                   where execucao_id = (r ->> 'execucao_id')::bigint and chassi = z
                     and campo = 'fipe' and origem = 'fipe' and depois - antes = 1000),
    r::text);
end
$$;

-- E8 feed mistura sync e manual
do $$
begin
  perform ensaio_060.ok('E8 patio_feed traz eventos do sync e manuais desde o corte',
    exists (select 1 from public.patio_feed where fonte = 'sync' and quando >= public.patio_corte_destaque())
      and exists (select 1 from public.patio_feed where fonte = 'manual' and quando >= public.patio_corte_destaque()),
    format('sync=%s manual=%s',
      (select count(*) from public.patio_feed where fonte = 'sync' and quando >= public.patio_corte_destaque()),
      (select count(*) from public.patio_feed where fonte = 'manual' and quando >= public.patio_corte_destaque())));
end
$$;

-- E9 log do sync é imutável (até para o dono)
do $$
declare v_st text := '';
begin
  begin update public.patio_sync_evento set antes = 0 where id = (select max(id) from public.patio_sync_evento);
        v_st := v_st || 'update passou; ';
  exception when others then if sqlstate <> '23514' then v_st := v_st || 'update ' || sqlstate || '; '; end if; end;
  begin delete from public.patio_sync_evento where id = (select max(id) from public.patio_sync_evento);
        v_st := v_st || 'delete passou; ';
  exception when others then if sqlstate <> '23514' then v_st := v_st || 'delete ' || sqlstate || '; '; end if; end;
  begin update public.patio_valor_evento set depois_num = 0 where id = (select max(id) from public.patio_valor_evento);
        v_st := v_st || 'update manual passou; ';
  exception when others then if sqlstate <> '23514' then v_st := v_st || 'update manual ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('E9 logs append-only até como postgres', v_st = '',
    case when v_st = '' then 'UPDATE/DELETE barrados pelo trigger' else v_st end);
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- F. IMPORT DO AA (como o admin)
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
  -- X já tinha avaliação confiável real? (aí o teste do diff do AA vira ATENÇÃO)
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
  insert into ensaio_060.ctx values ('aa_r1', r::text);
  perform ensaio_060.ok('F1 import: 11 lidas, 10 distintas, 10 inseridas',
    (r ->> 'novo')::boolean and (r ->> 'lidas')::int = 11 and (r ->> 'distintas')::int = 10
      and (r ->> 'inseridas')::int = 10 and (r ->> 'atualizadas')::int = 0,
    r::text);

  perform ensaio_060.ok('F2a prioridade: UTILIZADO antigo vence REPASSE/AGUARDANDO MESA/AVALIADO mais novos',
    (select aa_id = -9060004 and confiavel and valor_avaliado = 120000 and valor_top_dealer = 7000
       from public.aa_avaliacao_vigente where placa_norm = 'ENS0A60'),
    (select format('escolhida %s (%s)', aa_id, status) from public.aa_avaliacao_vigente where placa_norm = 'ENS0A60'));
  perform ensaio_060.ok('F2b só AVALIADO/DESATIVADO → não confiável (usa NBS)',
    (select not confiavel from public.aa_avaliacao_vigente where placa_norm = 'ENS0B60'),
    (select format('escolhida %s (%s) confiavel=%s', aa_id, status, confiavel) from public.aa_avaliacao_vigente where placa_norm = 'ENS0B60'));
  perform ensaio_060.ok('F2c mesmo status → a mais recente',
    (select aa_id = -9060008 from public.aa_avaliacao_vigente where placa_norm = 'ENS0C60'),
    (select format('escolhida %s', aa_id) from public.aa_avaliacao_vigente where placa_norm = 'ENS0C60'));
  perform ensaio_060.ok('F2d aa_id repetido no arquivo → vale a última ocorrência',
    (select status = 'REPASSE' and confiavel from public.aa_avaliacao_vigente where placa_norm = 'ENS0D60'),
    (select format('status %s', status) from public.aa_avaliacao_vigente where placa_norm = 'ENS0D60'));
  perform ensaio_060.ok('F2e status gravado normalizado e placa com hífen/minúscula casa',
    (select status from public.aa_avaliacao where aa_id = -9060002) = 'AGUARDANDO MESA'
      and (select placa_norm from public.aa_avaliacao where aa_id = -9060009) = pl,
    format('placa enviada %s → %s', pl_h, (select placa_norm from public.aa_avaliacao where aa_id = -9060009)));

  -- F3 diff disparado pelo import: X ganha AA (avaliado 170000 / top dealer 25000)
  if v_aa_x then
    perform ensaio_060.reg('F3 import do AA dispara o diff (origem aa)', 'ATENÇÃO',
      'carro X já tinha avaliação confiável real; conferir r.diff: ' || coalesce(r ->> 'diff', ''));
  else
    perform ensaio_060.ok('F3 import do AA dispara o diff: X ganha custo AA 170000 e valoriza 25000',
      r -> 'diff' ->> 'erro' is null
        and exists (select 1 from public.patio_feed
                     where fonte = 'sync' and chassi = ensaio_060.v('x_chassi') and campo = 'aa_valor_avaliado'
                       and depois = 170000 and origem = 'aa')
        and exists (select 1 from public.patio_feed
                     where fonte = 'sync' and chassi = ensaio_060.v('x_chassi') and campo = 'aa_valor_top_dealer'
                       and depois = 25000 and origem = 'aa'),
      coalesce(r ->> 'diff', 'sem diff'));
  end if;

  -- F4 mesmo arquivo de novo = no-op
  select count(*) into v_n from public.aa_avaliacao;
  r := public.aa_importar_avaliacoes(jsonb_build_object('arquivo_nome', 'ensaio-060 (cópia).xls',
         'arquivo_sha256', upper(v_sha1),
         'linhas', jsonb_build_array(jsonb_build_object('aa_id', -9060099, 'status', 'REPASSE', 'placa', 'ENS0Z60'))));
  perform ensaio_060.ok('F4 mesmo sha256 (até em maiúsculas) = no-op',
    not (r ->> 'novo')::boolean and (select count(*) from public.aa_avaliacao) = v_n, r::text);

  -- F5 arquivo novo: X passa a AVALIADO → perde o AA confiável (volta para NBS)
  r := public.aa_importar_avaliacoes(jsonb_build_object('arquivo_nome', 'ensaio-060-2.xls',
         'arquivo_sha256', v_sha2,
         'linhas', jsonb_build_array(
           jsonb_build_object('aa_id', -9060009, 'data_avaliacao', '2026-12-05T10:00:00-03:00', 'status', 'AVALIADO',
                              'placa', pl_h, 'valor_avaliado', 170000, 'valor_top_dealer', 25000),
           jsonb_build_object('aa_id', -9060004, 'data_avaliacao', '2026-10-01T10:00:00-03:00', 'status', 'Utilizado',
                              'placa', 'ENS0A60', 'valor_avaliado', 120000, 'valor_top_dealer', 7000))));
  perform ensaio_060.ok('F5 reimport: 1 atualizada, 1 sem mudança; X volta para NBS (evento depois = NULL)',
    (r ->> 'atualizadas')::int = 1 and (r ->> 'sem_mudanca')::int = 1 and (r ->> 'inseridas')::int = 0
      and (v_aa_x or exists (select 1 from public.patio_sync_evento
                              where chassi = ensaio_060.v('x_chassi') and campo = 'aa_valor_avaliado'
                                and antes = 170000 and depois is null)),
    r::text);

  -- F6 validações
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
  perform ensaio_060.ok('F6 import recusa sha inválido, linha sem status, aa_id não numérico', v_st = '',
    case when v_st = '' then 'todas recusadas com 22023' else v_st end);

  perform ensaio_060.ok('F7 import registrado com autor e contagens',
    (select count(*) from public.aa_avaliacao_import
      where arquivo_sha256 in (v_sha1, v_sha2) and criado_por = ensaio_060.v('admin_id')::uuid) = 2,
    'aa_avaliacao_import');
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- G. VENDEDOR DE TESTE (só se a 059 estiver aplicada: modo perfil)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_cod text;
  v_uid uuid;
begin
  if ensaio_060.v('modo') <> 'perfil' then
    insert into ensaio_060.ctx values ('vend_id', '');
    perform ensaio_060.reg('G vendedor não vê o pátio', 'INFO',
      'modo logado (059 não aplicada): qualquer logado vê o pátio, como o resto do app hoje. '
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

  foreach t in array array['patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'aa_avaliacao_import',
                           'patio_estado', 'patio_sync_evento', 'patio_sync_execucao',
                           'aa_avaliacao_vigente', 'patio_feed'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> 0 then v_dif := v_dif || format('%s=%s; ', t, v_n); end if;
  end loop;
  perform ensaio_060.ok('G1 vendedor vê 0 linhas nas 7 tabelas e 2 views do pátio', v_dif = '',
    case when v_dif = '' then 'tudo vazio' else v_dif end);

  begin perform public.patio_salvar_celula(ensaio_060.v('x_chassi'), 'minimo', 1, null, 0);
        v_st := v_st || 'salvar passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'salvar ' || sqlstate || '; '; end if; end;
  begin perform public.aa_importar_avaliacoes(jsonb_build_object('arquivo_sha256', repeat('e', 64),
          'linhas', jsonb_build_array(jsonb_build_object('aa_id', -9060500, 'status', 'REPASSE'))));
        v_st := v_st || 'import passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'import ' || sqlstate || '; '; end if; end;
  begin perform public.patio_registrar_diff('manual');
        v_st := v_st || 'diff passou; ';
  exception when others then if sqlstate <> '42501' then v_st := v_st || 'diff ' || sqlstate || '; '; end if; end;
  perform ensaio_060.ok('G2 vendedor não salva célula, não importa AA, não roda o diff (42501)', v_st = '',
    case when v_st = '' then 'tudo barrado' else v_st end);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ═════════════════════════════════════════════════════════════════════════════
-- H. ANON (sem login)
-- ═════════════════════════════════════════════════════════════════════════════

set local role anon;

do $$
declare
  t    text;
  v_n  bigint;
  v_st text := '';
begin
  foreach t in array array['patio_valor', 'patio_valor_evento', 'aa_avaliacao', 'patio_estado',
                           'patio_sync_evento', 'patio_feed', 'aa_avaliacao_vigente'] loop
    begin
      execute format('select count(*) from public.%I', t) into v_n;
      v_st := v_st || format('%s=%s; ', t, v_n);
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin perform public.patio_registrar_diff('manual'); v_st := v_st || 'diff passou; ';
  exception when insufficient_privilege then null; end;
  begin perform public.patio_salvar_celula('X', 'minimo', 1, null, 0); v_st := v_st || 'salvar passou; ';
  exception when insufficient_privilege then null; end;
  perform ensaio_060.ok('H anon: permissão negada em tudo do pátio', v_st = '',
    case when v_st = '' then 'SELECT e EXECUTE negados' else v_st end);
end
$$;

reset role;


-- ═════════════════════════════════════════════════════════════════════════════
-- I. RELATÓRIO + ROLLBACK
-- ═════════════════════════════════════════════════════════════════════════════

-- A exceção abaixo é PROPOSITAL: mostra o relatório e desfaz TUDO (060 nas duas aplicações,
-- células, eventos, import, mudanças em veiculos/fipe_batch, vendedor de teste, schema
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
