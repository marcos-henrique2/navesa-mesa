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
