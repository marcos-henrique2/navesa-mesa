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
