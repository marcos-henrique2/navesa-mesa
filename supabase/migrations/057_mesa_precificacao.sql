-- Navesa Mesa — 057: Mesa de Precificação Digital, Fatia 1 (modelo de dados)
--
-- Base: docs/arquitetura/mesa-precificacao.md §1 (Aria, 09/12/2026) + decisões aprovadas
-- pelo Marcos (mesmo doc, seção "Decisões aprovadas").
--
-- O QUE CRIA
--   Tabelas  mesa_rodada · mesa_rodada_item · mesa_upload · mesa_decisao
--            mesa_conferencia · mesa_conferencia_item
--   Views    mesa_decisao_vigente · mesa_rodada_resumo (security_invoker, status derivado)
--   RPCs     mesa_criar_rodada · mesa_aplicar_decisoes · mesa_marcar_publicado
--            mesa_registrar_conferencia · mesa_explicar_divergencia
--            mesa_cancelar_rodada · mesa_excluir_rodada
--            (todas SECURITY INVOKER, JSONB, uma transação; idempotentes)
--   Guardas  triggers que tornam snapshot, uploads e decisões imutáveis (append-only)
--
-- REGRAS DE DESENHO (não mudar sem a Aria)
--   • SEM FK e SEM cascata a partir de `repasses` (D1). O vínculo com repasse é por chassi,
--     em tempo de leitura. A frente dos "sumidos" (DELETE físico em repasses) não alcança
--     nada daqui. Também sem FK para `veiculos`/`estoque_snapshots` (a 055 poda snapshots).
--   • Identidade do carro = chassi (D2). Snapshot completo na geração (D3).
--   • Decisão append-only, uma linha `vigente` por item (D4). Corrigir = inserir.
--   • Status da rodada é DERIVADO (D7): só `cancelada_em` é gravado.
--   • Dinheiro numeric(12,2) (padrão do repo: veiculos, repasses), arredondado ao centavo
--     dentro das RPCs.
--   • Rodada só é EXCLUÍDA (DELETE físico) enquanto "aguardando planilha" (nenhum upload,
--     nenhuma conferência, não cancelada) — decisão do Marcos. Depois disso, só cancelar.
--
-- ACESSO
--   • RLS em todas as tabelas: `authenticated_all_access` com (select auth.uid()) is not null
--     (forma da 054). Hoje só o Marcos usa.
--   • anon: nada. authenticated: SELECT/INSERT/UPDATE; DELETE só em mesa_rodada e
--     mesa_rodada_item (exclusão de rodada "aguardando planilha"); TRUNCATE de ninguém
--     além do dono (TRUNCATE pula os triggers de guarda).
--   • cerebro_leitor (051): SELECT nas 6 tabelas e nas 2 views + policy
--     cerebro_leitor_select, para os agentes lerem as decisões. Escrita NUNCA (a role já é
--     default_transaction_read_only; aqui ela também não recebe INSERT/UPDATE/DELETE nem
--     EXECUTE nas RPCs).
--
-- IDEMPOTENTE: create ... if not exists / create or replace / drop ... if exists.
-- Rodar 2x produz o mesmo estado.
--
-- APLICAÇÃO: o Marcos cola no SQL Editor do Supabase. Não depende da 055 (ainda não
-- aplicada em produção) nem da 056. Requer pgcrypto/gen_random_uuid (nativo no PG 13+).
--
-- ROLLBACK (manual, só se nenhuma rodada real existir):
--   drop view if exists public.mesa_rodada_resumo, public.mesa_decisao_vigente;
--   drop function if exists public.mesa_criar_rodada(jsonb), public.mesa_aplicar_decisoes(jsonb),
--     public.mesa_marcar_publicado(bigint, boolean), public.mesa_registrar_conferencia(jsonb),
--     public.mesa_explicar_divergencia(bigint, text), public.mesa_cancelar_rodada(uuid, text),
--     public.mesa_excluir_rodada(uuid), public.mesa_num(jsonb, text), public.mesa_texto(jsonb, text, integer);
--   drop table if exists public.mesa_conferencia_item, public.mesa_conferencia, public.mesa_decisao,
--     public.mesa_upload, public.mesa_rodada_item, public.mesa_rodada;   -- (triggers caem junto)
--   drop function if exists public.mesa_trg_rodada_upd(), public.mesa_trg_rodada_del(),
--     public.mesa_trg_item_del(), public.mesa_trg_imutavel(), public.mesa_trg_decisao_upd(),
--     public.mesa_trg_conf_item_upd(), public.mesa_trg_item_ins(), public.mesa_trg_decisao_ins();


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. TABELAS
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 1.1 mesa_rodada: uma por clique em "Relatório da mesa" ────────────────────
create table if not exists public.mesa_rodada (
  id                  uuid        primary key default gen_random_uuid(),
  numero              bigint      generated always as identity,
  criado_em           timestamptz not null default now(),
  criado_por          uuid        default auth.uid(),
  chave_idempotencia  uuid        not null,
  filtros             jsonb       not null,
  relatorio_def       jsonb       not null,
  estoque_snapshot_id bigint,                         -- SEM FK: a 055 poda snapshots
  formato_arquivo     smallint    not null default 1,
  total_itens         integer     not null,
  cancelada_em        timestamptz,
  cancelada_motivo    text,
  constraint mesa_rodada_numero_uniq            unique (numero),
  constraint mesa_rodada_chave_uniq             unique (chave_idempotencia),
  constraint mesa_rodada_filtros_obj_chk        check (jsonb_typeof(filtros) = 'object'),
  constraint mesa_rodada_relatorio_def_obj_chk  check (jsonb_typeof(relatorio_def) = 'object'),
  constraint mesa_rodada_formato_chk            check (formato_arquivo >= 1),
  constraint mesa_rodada_total_itens_chk        check (total_itens > 0),
  constraint mesa_rodada_motivo_len_chk         check (cancelada_motivo is null or char_length(cancelada_motivo) <= 500),
  constraint mesa_rodada_motivo_so_cancelada_chk check (cancelada_motivo is null or cancelada_em is not null)
);

comment on table public.mesa_rodada is
  'Mesa de precificação (057): uma rodada por geração do "Relatório da mesa". Nunca é apagada '
  'depois do primeiro upload; antes disso pode ser excluída (mesa_excluir_rodada). Status derivado '
  'em mesa_rodada_resumo.';

-- ── 1.2 mesa_rodada_item: o carro exatamente como saiu no arquivo ─────────────
create table if not exists public.mesa_rodada_item (
  id                bigint        generated always as identity primary key,  -- ID de linha do XLSX
  rodada_id         uuid          not null references public.mesa_rodada(id) on delete restrict,
  ordem             integer       not null,
  chassi            text          not null,
  placa             text          not null,
  placa_norm        text          generated always as (regexp_replace(upper(placa), '[^A-Z0-9]', '', 'g')) stored,
  cod_empresa       integer,
  loja_nome         text,
  patio             text,
  marca             text,
  modelo            text,
  ano_fabricacao    smallint,
  ano_modelo        smallint,
  km                integer,
  cor               text,
  dias_patio        integer,
  custo_entrada     numeric(12,2),   -- veiculos.valor_aquisicao
  valoriza          numeric(12,2),   -- sem CHECK: snapshot fiel do NBS
  custo_real        numeric(12,2),   -- calcularCustoReal() = Entrada − Valoriza (coluna da planilha)
  fipe              numeric(12,2),
  preco_venda       numeric(12,2),
  veiculo_id_origem bigint,          -- SEM FK: só auditoria
  constraint mesa_item_rodada_ordem_uniq  unique (rodada_id, ordem),
  constraint mesa_item_rodada_chassi_uniq unique (rodada_id, chassi),
  constraint mesa_item_ordem_chk          check (ordem >= 1),
  constraint mesa_item_chassi_chk         check (btrim(chassi) <> ''),
  constraint mesa_item_placa_chk          check (btrim(placa) <> ''),
  constraint mesa_item_custo_entrada_chk  check (custo_entrada is null or custo_entrada >= 0),
  constraint mesa_item_fipe_chk           check (fipe is null or fipe >= 0),
  constraint mesa_item_preco_venda_chk    check (preco_venda is null or preco_venda >= 0)
);

comment on table public.mesa_rodada_item is
  'Mesa (057): snapshot do carro na geração da rodada. Imutável (UPDATE/DELETE bloqueados; '
  'DELETE só na exclusão de rodada sem upload). id = ID de linha que vai oculto no XLSX.';

-- ── 1.3 mesa_upload: cada aplicação confirmada (Excel ou digitação) ───────────
create table if not exists public.mesa_upload (
  id                 bigint      generated always as identity primary key,
  rodada_id          uuid        not null references public.mesa_rodada(id) on delete restrict,
  chave_idempotencia uuid        not null,
  origem             text        not null,
  arquivo_nome       text,
  arquivo_sha256     text,
  arquivo_bytes      integer,
  rodada_no_arquivo  uuid,
  casamento          jsonb       not null default '{}'::jsonb,
  limites            jsonb       not null,
  resumo             jsonb       not null,
  criado_em          timestamptz not null default now(),
  criado_por         uuid        default auth.uid(),
  constraint mesa_upload_chave_uniq      unique (chave_idempotencia),
  constraint mesa_upload_origem_chk      check (origem in ('xlsx', 'manual')),
  constraint mesa_upload_sha_chk         check (arquivo_sha256 is null or arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  constraint mesa_upload_bytes_chk       check (arquivo_bytes is null or arquivo_bytes >= 0),
  constraint mesa_upload_manual_sem_arquivo_chk
    check (origem = 'xlsx' or (arquivo_nome is null and arquivo_sha256 is null and arquivo_bytes is null)),
  constraint mesa_upload_limites_obj_chk check (jsonb_typeof(limites) = 'object'),
  constraint mesa_upload_resumo_obj_chk  check (jsonb_typeof(resumo) = 'object'),
  constraint mesa_upload_casamento_obj_chk check (jsonb_typeof(casamento) = 'object')
);

comment on table public.mesa_upload is
  'Mesa (057): cada aplicação confirmada de decisões (upload de XLSX ou digitação). Imutável. '
  'resumo guarda as contagens do client + alteradas/inalteradas calculadas pela RPC.';

-- ── 1.4 mesa_decisao: append-only, uma linha por versão ───────────────────────
create table if not exists public.mesa_decisao (
  id                   bigint        generated always as identity primary key,
  item_id              bigint        not null references public.mesa_rodada_item(id) on delete restrict,
  rodada_id            uuid          not null,   -- denormalizado (conferido pela RPC)
  upload_id            bigint        not null references public.mesa_upload(id) on delete restrict,
  origem               text          not null,
  valor_minimo         numeric(12,2),
  valor_compre_por     numeric(12,2),
  observacao           text,
  custo_real_no_upload numeric(12,2),
  avisos               jsonb         not null default '[]'::jsonb,
  vigente              boolean       not null default true,
  publicado_em         timestamptz,
  publicado_por        uuid,
  criado_em            timestamptz   not null default now(),
  criado_por           uuid          default auth.uid(),
  constraint mesa_decisao_origem_chk       check (origem in ('xlsx', 'manual')),
  constraint mesa_decisao_minimo_chk       check (valor_minimo is null or valor_minimo >= 0),
  constraint mesa_decisao_compre_chk       check (valor_compre_por is null or valor_compre_por >= 0),
  constraint mesa_decisao_compre_ge_min_chk
    check (valor_minimo is null or valor_compre_por is null or valor_compre_por >= valor_minimo),
  constraint mesa_decisao_obs_len_chk      check (observacao is null or char_length(observacao) <= 500),
  constraint mesa_decisao_avisos_arr_chk   check (jsonb_typeof(avisos) = 'array'),
  -- "Já subi" só existe em decisão completa (os dois valores preenchidos)
  constraint mesa_decisao_publicado_completa_chk
    check (publicado_em is null or (valor_minimo is not null and valor_compre_por is not null))
);

comment on table public.mesa_decisao is
  'Mesa (057): decisão de Mínimo/Compre por, append-only. Uma linha vigente por item (UNIQUE '
  'parcial). Os dois valores NULL = sem decisão/removida; só um = incompleta (fora da publicação). '
  'UPDATE só em vigente/publicado_em/publicado_por; DELETE bloqueado.';

-- ── 1.5 mesa_conferencia + mesa_conferencia_item: vínculo com o import do AA ──
create table if not exists public.mesa_conferencia (
  id             bigint      generated always as identity primary key,
  rodada_id      uuid        not null references public.mesa_rodada(id) on delete restrict,
  arquivo_nome   text,
  arquivo_sha256 text        not null,
  linhas_arquivo integer,
  resumo         jsonb       not null default '{}'::jsonb,
  criado_em      timestamptz not null default now(),
  criado_por     uuid        default auth.uid(),
  constraint mesa_conferencia_rodada_sha_uniq unique (rodada_id, arquivo_sha256),
  constraint mesa_conferencia_sha_chk         check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  constraint mesa_conferencia_linhas_chk      check (linhas_arquivo is null or linhas_arquivo >= 0),
  constraint mesa_conferencia_resumo_obj_chk  check (jsonb_typeof(resumo) = 'object')
);

create table if not exists public.mesa_conferencia_item (
  id                  bigint      generated always as identity primary key,
  conferencia_id      bigint      not null references public.mesa_conferencia(id) on delete restrict,
  item_id             bigint      not null references public.mesa_rodada_item(id) on delete restrict,
  decisao_id          bigint      references public.mesa_decisao(id) on delete restrict,
  aa_valor_minimo     numeric(12,2),
  aa_valor_compre_por numeric(12,2),
  status              text        not null,
  explicacao          text,
  explicado_em        timestamptz,
  constraint mesa_conf_item_uniq        unique (conferencia_id, item_id),
  constraint mesa_conf_item_status_chk
    check (status in ('ok', 'divergente', 'nao_esta_no_aa', 'no_aa_sem_ja_subi', 'sem_decisao')),
  constraint mesa_conf_item_aa_min_chk  check (aa_valor_minimo is null or aa_valor_minimo >= 0),
  constraint mesa_conf_item_aa_cp_chk   check (aa_valor_compre_por is null or aa_valor_compre_por >= 0),
  constraint mesa_conf_item_expl_len_chk check (explicacao is null or char_length(explicacao) <= 500),
  constraint mesa_conf_item_expl_par_chk check ((explicacao is null) = (explicado_em is null))
);

comment on table public.mesa_conferencia is
  'Mesa (057): conferência de uma rodada contra o VeiculosEmOferta do Auto Avaliar. '
  'Idempotente por (rodada_id, arquivo_sha256).';
comment on table public.mesa_conferencia_item is
  'Mesa (057): resultado por carro da conferência. Só explicacao/explicado_em mudam depois.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. ÍNDICES (FKs indexadas + caminhos de leitura das telas)
-- ═════════════════════════════════════════════════════════════════════════════
-- /mesa lista mais recente primeiro
create index if not exists idx_mesa_rodada_criado_em      on public.mesa_rodada (criado_em desc);
-- Casamento do parser por placa dentro da rodada (§3.2)
create index if not exists idx_mesa_item_rodada_placa     on public.mesa_rodada_item (rodada_id, placa_norm);
-- EM_RODADA_MAIS_NOVA e vínculo com repasse/estoque por chassi
create index if not exists idx_mesa_item_chassi           on public.mesa_rodada_item (chassi);
create index if not exists idx_mesa_upload_rodada         on public.mesa_upload (rodada_id, criado_em desc);
-- 1 vigente por item (D4)
create unique index if not exists uq_mesa_decisao_vigente on public.mesa_decisao (item_id) where vigente;
-- Histórico por item + FK item_id
create index if not exists idx_mesa_decisao_item          on public.mesa_decisao (item_id, criado_em desc);
-- Listar as vigentes de uma rodada (tela da rodada, publicação, resumo)
create index if not exists idx_mesa_decisao_rodada_vig    on public.mesa_decisao (rodada_id) where vigente;
create index if not exists idx_mesa_decisao_upload        on public.mesa_decisao (upload_id);
create index if not exists idx_mesa_conferencia_rodada    on public.mesa_conferencia (rodada_id, criado_em desc);
create index if not exists idx_mesa_conf_item_item        on public.mesa_conferencia_item (item_id);
create index if not exists idx_mesa_conf_item_decisao     on public.mesa_conferencia_item (decisao_id) where decisao_id is not null;


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. GUARDAS (triggers) — imutabilidade e append-only
--    TRUNCATE pula triggers de linha: por isso ele é revogado na seção 7.
-- ═════════════════════════════════════════════════════════════════════════════

-- Bloqueio genérico (UPDATE/DELETE proibidos)
create or replace function public.mesa_trg_imutavel()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  raise exception 'mesa: % em % não é permitido (registro imutável; corrigir = inserir)',
    tg_op, tg_table_name
    using errcode = 'check_violation';
end;
$$;

-- mesa_rodada: UPDATE só cancela (cancelada_em/motivo, NULL → valor, uma vez)
create or replace function public.mesa_trg_rodada_upd()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if (to_jsonb(new) - array['cancelada_em', 'cancelada_motivo'])
       is distinct from (to_jsonb(old) - array['cancelada_em', 'cancelada_motivo']) then
    raise exception 'mesa_rodada: só cancelada_em/cancelada_motivo podem mudar'
      using errcode = 'check_violation';
  end if;
  if old.cancelada_em is not null
     and (new.cancelada_em is distinct from old.cancelada_em
          or new.cancelada_motivo is distinct from old.cancelada_motivo) then
    raise exception 'mesa_rodada: rodada já cancelada não muda mais'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- mesa_rodada: DELETE só "aguardando planilha" (sem upload, sem conferência, não cancelada)
create or replace function public.mesa_trg_rodada_del()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if old.cancelada_em is not null
     or exists (select 1 from public.mesa_upload u where u.rodada_id = old.id)
     or exists (select 1 from public.mesa_conferencia c where c.rodada_id = old.id) then
    raise exception 'mesa_rodada: só rodada "aguardando planilha" pode ser excluída (use mesa_cancelar_rodada)'
      using errcode = 'check_violation';
  end if;
  return old;
end;
$$;

-- mesa_rodada_item: DELETE só quando a rodada inteira está sendo excluída (sem upload)
create or replace function public.mesa_trg_item_del()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if exists (select 1 from public.mesa_upload u where u.rodada_id = old.rodada_id)
     or exists (select 1 from public.mesa_conferencia c where c.rodada_id = old.rodada_id)
     or exists (select 1 from public.mesa_rodada r where r.id = old.rodada_id and r.cancelada_em is not null) then
    raise exception 'mesa_rodada_item: snapshot imutável depois do primeiro upload'
      using errcode = 'check_violation';
  end if;
  return old;
end;
$$;

-- mesa_decisao: UPDATE só em vigente (true → false) e publicado_em/publicado_por
create or replace function public.mesa_trg_decisao_upd()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if (to_jsonb(new) - array['vigente', 'publicado_em', 'publicado_por'])
       is distinct from (to_jsonb(old) - array['vigente', 'publicado_em', 'publicado_por']) then
    raise exception 'mesa_decisao: valor nunca é reescrito (corrigir = inserir nova versão)'
      using errcode = 'check_violation';
  end if;
  if new.vigente and not old.vigente then
    raise exception 'mesa_decisao: versão substituída não volta a ser vigente'
      using errcode = 'check_violation';
  end if;
  if (new.publicado_em is distinct from old.publicado_em
      or new.publicado_por is distinct from old.publicado_por)
     and not old.vigente then
    raise exception 'mesa_decisao: "Já subi" só na versão vigente'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- mesa_conferencia_item: UPDATE só em explicacao/explicado_em
create or replace function public.mesa_trg_conf_item_upd()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if (to_jsonb(new) - array['explicacao', 'explicado_em'])
       is distinct from (to_jsonb(old) - array['explicacao', 'explicado_em']) then
    raise exception 'mesa_conferencia_item: só explicacao/explicado_em podem mudar'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- mesa_rodada_item: INSERT só enquanto a rodada aceita snapshot (sem upload,
-- sem conferência, não cancelada). Guarda fora das RPCs: INSERT direto por
-- authenticated não acrescenta carro a rodada já decidida.
create or replace function public.mesa_trg_item_ins()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if exists (select 1 from public.mesa_upload u where u.rodada_id = new.rodada_id)
     or exists (select 1 from public.mesa_conferencia c where c.rodada_id = new.rodada_id)
     or exists (select 1 from public.mesa_rodada r where r.id = new.rodada_id and r.cancelada_em is not null) then
    raise exception 'mesa_rodada_item: rodada já recebeu planilha (ou foi cancelada); gere uma rodada nova'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- mesa_decisao: INSERT tem que apontar para item e upload da MESMA rodada
-- (rodada_id é denormalizado; a RPC confere, o gatilho garante para INSERT direto).
create or replace function public.mesa_trg_decisao_ins()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not exists (select 1 from public.mesa_rodada_item i where i.id = new.item_id and i.rodada_id = new.rodada_id) then
    raise exception 'mesa_decisao: item % não pertence à rodada %', new.item_id, new.rodada_id
      using errcode = 'foreign_key_violation';
  end if;
  if not exists (select 1 from public.mesa_upload u where u.id = new.upload_id and u.rodada_id = new.rodada_id) then
    raise exception 'mesa_decisao: upload % não pertence à rodada %', new.upload_id, new.rodada_id
      using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$$;

-- Gatilhos (create or replace trigger: PG 14+, mesmo padrão da 056)
create or replace trigger mesa_rodada_upd_guard
  before update on public.mesa_rodada
  for each row execute function public.mesa_trg_rodada_upd();
create or replace trigger mesa_rodada_del_guard
  before delete on public.mesa_rodada
  for each row execute function public.mesa_trg_rodada_del();

create or replace trigger mesa_item_ins_guard
  before insert on public.mesa_rodada_item
  for each row execute function public.mesa_trg_item_ins();
create or replace trigger mesa_item_upd_guard
  before update on public.mesa_rodada_item
  for each row execute function public.mesa_trg_imutavel();
create or replace trigger mesa_item_del_guard
  before delete on public.mesa_rodada_item
  for each row execute function public.mesa_trg_item_del();

create or replace trigger mesa_upload_upd_guard
  before update on public.mesa_upload
  for each row execute function public.mesa_trg_imutavel();
create or replace trigger mesa_upload_del_guard
  before delete on public.mesa_upload
  for each row execute function public.mesa_trg_imutavel();

create or replace trigger mesa_decisao_ins_guard
  before insert on public.mesa_decisao
  for each row execute function public.mesa_trg_decisao_ins();
create or replace trigger mesa_decisao_upd_guard
  before update on public.mesa_decisao
  for each row execute function public.mesa_trg_decisao_upd();
create or replace trigger mesa_decisao_del_guard
  before delete on public.mesa_decisao
  for each row execute function public.mesa_trg_imutavel();

create or replace trigger mesa_conferencia_upd_guard
  before update on public.mesa_conferencia
  for each row execute function public.mesa_trg_imutavel();
create or replace trigger mesa_conferencia_del_guard
  before delete on public.mesa_conferencia
  for each row execute function public.mesa_trg_imutavel();

create or replace trigger mesa_conf_item_upd_guard
  before update on public.mesa_conferencia_item
  for each row execute function public.mesa_trg_conf_item_upd();
create or replace trigger mesa_conf_item_del_guard
  before delete on public.mesa_conferencia_item
  for each row execute function public.mesa_trg_imutavel();


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. VIEWS (security_invoker = on, conforme a 012)
-- ═════════════════════════════════════════════════════════════════════════════

create or replace view public.mesa_decisao_vigente
with (security_invoker = on) as
select d.id, d.item_id, d.rodada_id, d.upload_id, d.origem,
       d.valor_minimo, d.valor_compre_por, d.observacao, d.custo_real_no_upload, d.avisos,
       d.vigente, d.publicado_em, d.publicado_por, d.criado_em, d.criado_por,
       (d.valor_minimo is not null and d.valor_compre_por is not null) as completa
  from public.mesa_decisao d
 where d.vigente;

comment on view public.mesa_decisao_vigente is
  'Mesa (057): só a versão vigente de cada decisão. completa = Mínimo e Compre por preenchidos.';

-- Status derivado (D7 + estados do mockup da Uma):
--   cancelada › aguardando_planilha (nenhum upload) › conferida (há conferência e 0
--   divergências NÃO explicadas na última) › publicada (decididos > 0 e pendentes = 0)
--   › publicando (algum publicado) › decidida.
-- divergência = status in (divergente, nao_esta_no_aa, no_aa_sem_ja_subi) na ÚLTIMA
-- conferência da rodada. pendentes_publicacao não desconta carro que saiu do estoque
-- (isso é filtro de tela, contra veiculos_atual).
create or replace view public.mesa_rodada_resumo
with (security_invoker = on) as
select r.id,
       r.numero,
       r.criado_em,
       r.criado_por,
       r.filtros,
       r.estoque_snapshot_id,
       r.formato_arquivo,
       r.total_itens,
       r.cancelada_em,
       r.cancelada_motivo,
       up.uploads,
       up.ultimo_upload_em,
       dec.decididos,
       dec.incompletos,
       dec.publicados,
       (dec.decididos - dec.publicados)        as pendentes_publicacao,
       cf.ultima_conferencia_id,
       cf.ultima_conferencia_em,
       coalesce(cf.divergencias_total, 0)      as divergencias_total,
       coalesce(cf.divergencias_abertas, 0)    as divergencias_abertas,
       case
         when r.cancelada_em is not null                                   then 'cancelada'
         when up.uploads = 0                                               then 'aguardando_planilha'
         when cf.ultima_conferencia_id is not null
              and coalesce(cf.divergencias_abertas, 0) = 0                 then 'conferida'
         when dec.decididos > 0 and dec.decididos = dec.publicados         then 'publicada'
         when dec.publicados > 0                                           then 'publicando'
         else 'decidida'
       end                                     as status,
       (r.cancelada_em is null and up.uploads = 0
        and cf.ultima_conferencia_id is null)  as pode_excluir
  from public.mesa_rodada r
  cross join lateral (
    select count(*)::int as uploads, max(u.criado_em) as ultimo_upload_em
      from public.mesa_upload u
     where u.rodada_id = r.id
  ) up
  cross join lateral (
    select count(*) filter (where d.valor_minimo is not null and d.valor_compre_por is not null)::int
             as decididos,
           count(*) filter (where (d.valor_minimo is null) <> (d.valor_compre_por is null))::int
             as incompletos,
           count(*) filter (where d.valor_minimo is not null and d.valor_compre_por is not null
                              and d.publicado_em is not null)::int
             as publicados
      from public.mesa_decisao d
     where d.rodada_id = r.id
       and d.vigente
  ) dec
  left join lateral (
    select c.id as ultima_conferencia_id,
           c.criado_em as ultima_conferencia_em,
           (select count(*)::int from public.mesa_conferencia_item ci
             where ci.conferencia_id = c.id
               and ci.status in ('divergente', 'nao_esta_no_aa', 'no_aa_sem_ja_subi'))
             as divergencias_total,
           (select count(*)::int from public.mesa_conferencia_item ci
             where ci.conferencia_id = c.id
               and ci.status in ('divergente', 'nao_esta_no_aa', 'no_aa_sem_ja_subi')
               and ci.explicacao is null)
             as divergencias_abertas
      from public.mesa_conferencia c
     where c.rodada_id = r.id
     order by c.criado_em desc, c.id desc
     limit 1
  ) cf on true;

comment on view public.mesa_rodada_resumo is
  'Mesa (057): uma linha por rodada com contagens e status derivado '
  '(cancelada | aguardando_planilha | conferida | publicada | publicando | decidida). '
  'pode_excluir = aguardando planilha e sem conferência.';


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. HELPERS (puros) — leitura tipada do payload
-- ═════════════════════════════════════════════════════════════════════════════

-- Dinheiro: number → numeric arredondado ao centavo; ausente/null → NULL; outro tipo → erro.
-- (O parse BR de texto acontece no client; o banco só aceita número JSON.)
create or replace function public.mesa_num(p jsonb, p_chave text)
returns numeric
language plpgsql
immutable
security invoker
set search_path = public
as $$
declare
  v jsonb := p -> p_chave;
begin
  if v is null or jsonb_typeof(v) = 'null' then
    return null;
  end if;
  if jsonb_typeof(v) <> 'number' then
    raise exception 'mesa: campo % deve ser número (veio %)', p_chave, jsonb_typeof(v)
      using errcode = 'invalid_parameter_value';
  end if;
  return round((v #>> '{}')::numeric, 2);
end;
$$;

-- Texto: string aparada; vazia → NULL; acima de p_max → erro.
create or replace function public.mesa_texto(p jsonb, p_chave text, p_max integer)
returns text
language plpgsql
immutable
security invoker
set search_path = public
as $$
declare
  v jsonb := p -> p_chave;
  t text;
begin
  if v is null or jsonb_typeof(v) = 'null' then
    return null;
  end if;
  if jsonb_typeof(v) <> 'string' then
    raise exception 'mesa: campo % deve ser texto (veio %)', p_chave, jsonb_typeof(v)
      using errcode = 'invalid_parameter_value';
  end if;
  t := nullif(btrim(v #>> '{}'), '');
  if t is not null and char_length(t) > p_max then
    raise exception 'mesa: campo % passa de % caracteres', p_chave, p_max
      using errcode = 'invalid_parameter_value';
  end if;
  return t;
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 6. RPCs (SECURITY INVOKER, uma transação cada)
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 6.1 mesa_criar_rodada ─────────────────────────────────────────────────────
-- p = { chave_idempotencia: uuid, filtros: {}, relatorio_def: {}, estoque_snapshot_id?: n,
--       formato_arquivo?: n,
--       itens: [ { ordem, chassi, placa, cod_empresa?, loja_nome?, patio?, marca?, modelo?,
--                  ano_fabricacao?, ano_modelo?, km?, cor?, dias_patio?, custo_entrada?,
--                  valoriza?, custo_real?, fipe?, preco_venda?, veiculo_id_origem? } ] }
-- Retorno: { rodada_id, numero, criada: bool, itens: [ {id, ordem, chassi} ] }
-- Idempotência: chave já usada → devolve a rodada existente (criada = false).
create or replace function public.mesa_criar_rodada(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_chave  uuid;
  v_id     uuid;
  v_numero bigint;
  v_n      integer;
  v_criada boolean := false;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'mesa_criar_rodada: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_chave := nullif(p ->> 'chave_idempotencia', '')::uuid;
  if v_chave is null then
    raise exception 'mesa_criar_rodada: chave_idempotencia obrigatória' using errcode = 'invalid_parameter_value';
  end if;

  -- Já existe? (caminho do duplo clique)
  select r.id, r.numero into v_id, v_numero
    from public.mesa_rodada r where r.chave_idempotencia = v_chave;

  if v_id is null then
    if jsonb_typeof(p -> 'itens') is distinct from 'array' or jsonb_array_length(p -> 'itens') = 0 then
      raise exception 'mesa_criar_rodada: itens deve ser lista não vazia' using errcode = 'invalid_parameter_value';
    end if;
    v_n := jsonb_array_length(p -> 'itens');
    if v_n > 2000 then
      raise exception 'mesa_criar_rodada: % itens (máximo 2000)', v_n using errcode = 'invalid_parameter_value';
    end if;
    if exists (
      select upper(btrim(e ->> 'chassi'))
        from jsonb_array_elements(p -> 'itens') e
       group by 1 having count(*) > 1
    ) then
      raise exception 'mesa_criar_rodada: chassi repetido na lista' using errcode = 'unique_violation';
    end if;

    insert into public.mesa_rodada
      (chave_idempotencia, filtros, relatorio_def, estoque_snapshot_id, formato_arquivo, total_itens)
    values
      (v_chave,
       coalesce(p -> 'filtros', '{}'::jsonb),
       coalesce(p -> 'relatorio_def', '{}'::jsonb),
       (p ->> 'estoque_snapshot_id')::bigint,
       coalesce((p ->> 'formato_arquivo')::smallint, 1),
       v_n)
    on conflict (chave_idempotencia) do nothing
    returning id, numero into v_id, v_numero;

    if v_id is null then
      -- Corrida: outra transação com a mesma chave acabou de commitar.
      select r.id, r.numero into v_id, v_numero
        from public.mesa_rodada r where r.chave_idempotencia = v_chave;
    else
      v_criada := true;
      insert into public.mesa_rodada_item
        (rodada_id, ordem, chassi, placa, cod_empresa, loja_nome, patio, marca, modelo,
         ano_fabricacao, ano_modelo, km, cor, dias_patio,
         custo_entrada, valoriza, custo_real, fipe, preco_venda, veiculo_id_origem)
      select v_id,
             (e ->> 'ordem')::integer,
             upper(btrim(e ->> 'chassi')),
             btrim(e ->> 'placa'),
             (e ->> 'cod_empresa')::integer,
             public.mesa_texto(e, 'loja_nome', 200),
             public.mesa_texto(e, 'patio', 200),
             public.mesa_texto(e, 'marca', 200),
             public.mesa_texto(e, 'modelo', 300),
             (e ->> 'ano_fabricacao')::smallint,
             (e ->> 'ano_modelo')::smallint,
             (e ->> 'km')::integer,
             public.mesa_texto(e, 'cor', 100),
             (e ->> 'dias_patio')::integer,
             public.mesa_num(e, 'custo_entrada'),
             public.mesa_num(e, 'valoriza'),
             public.mesa_num(e, 'custo_real'),
             public.mesa_num(e, 'fipe'),
             public.mesa_num(e, 'preco_venda'),
             (e ->> 'veiculo_id_origem')::bigint
        from jsonb_array_elements(p -> 'itens') e;
    end if;
  end if;

  return jsonb_build_object(
    'rodada_id', v_id,
    'numero',    v_numero,
    'criada',    v_criada,
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'ordem', i.ordem, 'chassi', i.chassi) order by i.ordem)
        from public.mesa_rodada_item i where i.rodada_id = v_id
    ), '[]'::jsonb)
  );
end;
$$;

-- ── 6.2 mesa_aplicar_decisoes ─────────────────────────────────────────────────
-- p = { rodada_id, chave_idempotencia, origem: 'xlsx'|'manual',
--       arquivo_nome?, arquivo_sha256?, arquivo_bytes?, rodada_no_arquivo?,
--       casamento: {por_id, por_placa, por_chassi}, limites: {...}, resumo: {...},
--       decisoes: [ { item_id, origem?, valor_minimo?, valor_compre_por?, observacao?,
--                     custo_real_no_upload?, avisos?: [] } ] }
-- Só grava versão nova quando (minimo, compre_por, observacao) muda em relação à vigente.
-- Item sem vigente + linha vazia = nada a gravar (não é "mudança").
-- Retorno: { upload_id, ja_aplicado, alteradas, inalteradas, decisoes_gravadas }
create or replace function public.mesa_aplicar_decisoes(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_rodada     uuid;
  v_chave      uuid;
  v_origem     text;
  v_cancelada  timestamptz;
  v_upload     public.mesa_upload%rowtype;
  v_upload_id  bigint;
  v_alteradas  integer;
  v_inalt      integer;
  v_total      integer;
  v_resumo     jsonb;
  v_ruins      text;
  v_dec        jsonb;
  v_mud        bigint[];
  v_pub        jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'mesa_aplicar_decisoes: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_rodada := nullif(p ->> 'rodada_id', '')::uuid;
  v_chave  := nullif(p ->> 'chave_idempotencia', '')::uuid;
  v_origem := p ->> 'origem';
  if v_rodada is null or v_chave is null then
    raise exception 'mesa_aplicar_decisoes: rodada_id e chave_idempotencia obrigatórios'
      using errcode = 'invalid_parameter_value';
  end if;
  if v_origem is null or v_origem not in ('xlsx', 'manual') then
    raise exception 'mesa_aplicar_decisoes: origem deve ser xlsx ou manual' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p -> 'decisoes') is distinct from 'array' then
    raise exception 'mesa_aplicar_decisoes: decisoes deve ser lista' using errcode = 'invalid_parameter_value';
  end if;

  -- Serializa aplicações na mesma rodada (duplo clique, duas abas).
  select r.cancelada_em into v_cancelada
    from public.mesa_rodada r where r.id = v_rodada
     for update;
  if not found then
    raise exception 'mesa_aplicar_decisoes: rodada % não existe', v_rodada using errcode = 'no_data_found';
  end if;

  -- Idempotência: checada DEPOIS do lock, para enxergar o commit de quem segurava a rodada.
  select * into v_upload from public.mesa_upload u where u.chave_idempotencia = v_chave;
  if found then
    if v_upload.rodada_id <> v_rodada then
      raise exception 'mesa_aplicar_decisoes: chave_idempotencia já usada em outra rodada'
        using errcode = 'unique_violation';
    end if;
    return jsonb_build_object(
      'upload_id',         v_upload.id,
      'ja_aplicado',       true,
      'alteradas',         coalesce((v_upload.resumo ->> 'alteradas')::int, 0),
      'inalteradas',       coalesce((v_upload.resumo ->> 'inalteradas')::int, 0),
      'decisoes_gravadas', (select count(*)::int from public.mesa_decisao d where d.upload_id = v_upload.id)
    );
  end if;

  if v_cancelada is not null then
    raise exception 'mesa_aplicar_decisoes: rodada cancelada não recebe decisões' using errcode = 'check_violation';
  end if;

  -- Linhas do payload, já tipadas e normalizadas (helpers abortam em tipo errado).
  -- Guardadas em jsonb (sem tabela temporária: não depende do privilégio TEMP).
  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id',              (e ->> 'item_id')::bigint,
           'origem',               coalesce(e ->> 'origem', v_origem),
           'valor_minimo',         public.mesa_num(e, 'valor_minimo'),
           'valor_compre_por',     public.mesa_num(e, 'valor_compre_por'),
           'observacao',           public.mesa_texto(e, 'observacao', 500),
           'custo_real_no_upload', public.mesa_num(e, 'custo_real_no_upload'),
           'avisos',               coalesce(e -> 'avisos', '[]'::jsonb))), '[]'::jsonb)
    into v_dec
    from jsonb_array_elements(p -> 'decisoes') e;

  -- Validações (o client já validou; isto é a guarda final)
  if exists (select 1 from jsonb_to_recordset(v_dec) t(item_id bigint) where t.item_id is null) then
    raise exception 'mesa_aplicar_decisoes: decisão sem item_id' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_dec) t(item_id bigint) group by t.item_id having count(*) > 1) then
    raise exception 'mesa_aplicar_decisoes: item repetido no payload' using errcode = 'unique_violation';
  end if;
  select string_agg(t.item_id::text, ', ') into v_ruins
    from jsonb_to_recordset(v_dec) t(item_id bigint)
   where not exists (select 1 from public.mesa_rodada_item i where i.id = t.item_id and i.rodada_id = v_rodada);
  if v_ruins is not null then
    raise exception 'mesa_aplicar_decisoes: itens fora da rodada: %', v_ruins using errcode = 'foreign_key_violation';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_dec) t(origem text)
              where t.origem not in ('xlsx', 'manual') or (v_origem = 'manual' and t.origem <> 'manual')) then
    raise exception 'mesa_aplicar_decisoes: origem de linha inválida' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_dec) t(avisos jsonb) where jsonb_typeof(t.avisos) <> 'array') then
    raise exception 'mesa_aplicar_decisoes: avisos deve ser lista' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_dec) t(valor_minimo numeric, valor_compre_por numeric)
              where t.valor_minimo < 0 or t.valor_compre_por < 0 or t.valor_compre_por < t.valor_minimo) then
    raise exception 'mesa_aplicar_decisoes: valor negativo ou Compre por menor que Mínimo'
      using errcode = 'check_violation';
  end if;

  -- Diff contra a vigente (ausência de vigente ≡ tudo NULL)
  select coalesce(array_agg(t.item_id), '{}'::bigint[]) into v_mud
    from jsonb_to_recordset(v_dec) t(item_id bigint, valor_minimo numeric(12,2),
                                      valor_compre_por numeric(12,2), observacao text)
    left join public.mesa_decisao d on d.item_id = t.item_id and d.vigente
   where (t.valor_minimo, t.valor_compre_por, t.observacao)
         is distinct from (d.valor_minimo, d.valor_compre_por, d.observacao);

  v_alteradas := cardinality(v_mud);
  v_total     := jsonb_array_length(v_dec);
  v_inalt     := v_total - v_alteradas;

  v_resumo := coalesce(p -> 'resumo', '{}'::jsonb);
  if jsonb_typeof(v_resumo) <> 'object' then
    raise exception 'mesa_aplicar_decisoes: resumo deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_resumo := v_resumo || jsonb_build_object('alteradas', v_alteradas, 'inalteradas', v_inalt,
                                             'linhas_payload', v_total);

  insert into public.mesa_upload
    (rodada_id, chave_idempotencia, origem, arquivo_nome, arquivo_sha256, arquivo_bytes,
     rodada_no_arquivo, casamento, limites, resumo)
  values
    (v_rodada, v_chave, v_origem,
     case when v_origem = 'xlsx' then public.mesa_texto(p, 'arquivo_nome', 300) end,
     case when v_origem = 'xlsx' then lower(nullif(p ->> 'arquivo_sha256', '')) end,
     case when v_origem = 'xlsx' then (p ->> 'arquivo_bytes')::integer end,
     nullif(p ->> 'rodada_no_arquivo', '')::uuid,
     coalesce(p -> 'casamento', '{}'::jsonb),
     coalesce(p -> 'limites', '{}'::jsonb),
     v_resumo)
  returning id into v_upload_id;

  -- "Já subi" sobrevive quando só a observação mudou: os valores no portal continuam certos.
  select coalesce(jsonb_object_agg(d.item_id::text,
           jsonb_build_object('em', d.publicado_em, 'por', d.publicado_por)), '{}'::jsonb)
    into v_pub
    from jsonb_to_recordset(v_dec) t(item_id bigint, valor_minimo numeric(12,2), valor_compre_por numeric(12,2))
    join public.mesa_decisao d on d.item_id = t.item_id and d.vigente
   where t.item_id = any(v_mud)
     and d.publicado_em is not null
     and (t.valor_minimo, t.valor_compre_por) is not distinct from (d.valor_minimo, d.valor_compre_por);

  -- Aposenta a vigente dos itens que mudaram e insere a versão nova (nesta ordem: UNIQUE parcial)
  update public.mesa_decisao d
     set vigente = false
   where d.item_id = any(v_mud)
     and d.vigente;

  insert into public.mesa_decisao
    (item_id, rodada_id, upload_id, origem, valor_minimo, valor_compre_por, observacao,
     custo_real_no_upload, avisos, vigente, publicado_em, publicado_por)
  select t.item_id, v_rodada, v_upload_id, t.origem, t.valor_minimo, t.valor_compre_por, t.observacao,
         t.custo_real_no_upload, t.avisos, true,
         (v_pub -> t.item_id::text ->> 'em')::timestamptz,
         (v_pub -> t.item_id::text ->> 'por')::uuid
    from jsonb_to_recordset(v_dec) t(item_id bigint, origem text, valor_minimo numeric(12,2),
                                      valor_compre_por numeric(12,2), observacao text,
                                      custo_real_no_upload numeric(12,2), avisos jsonb)
   where t.item_id = any(v_mud);

  return jsonb_build_object(
    'upload_id',         v_upload_id,
    'ja_aplicado',       false,
    'alteradas',         v_alteradas,
    'inalteradas',       v_inalt,
    'decisoes_gravadas', v_alteradas
  );
end;
$$;

-- ── 6.3 mesa_marcar_publicado ("Já subi" / "Desfazer") ────────────────────────
create or replace function public.mesa_marcar_publicado(p_decisao_id bigint, p_publicado boolean)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  d public.mesa_decisao%rowtype;
begin
  if p_decisao_id is null or p_publicado is null then
    raise exception 'mesa_marcar_publicado: parâmetros obrigatórios' using errcode = 'invalid_parameter_value';
  end if;

  select * into d from public.mesa_decisao where id = p_decisao_id for update;
  if not found then
    raise exception 'mesa_marcar_publicado: decisão % não existe', p_decisao_id using errcode = 'no_data_found';
  end if;
  if not d.vigente then
    raise exception 'mesa_marcar_publicado: decisão substituída; use a vigente' using errcode = 'check_violation';
  end if;
  if d.valor_minimo is null or d.valor_compre_por is null then
    raise exception 'mesa_marcar_publicado: decisão incompleta não entra na publicação' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.mesa_rodada r where r.id = d.rodada_id and r.cancelada_em is not null) then
    raise exception 'mesa_marcar_publicado: rodada cancelada' using errcode = 'check_violation';
  end if;

  if p_publicado and d.publicado_em is null then
    update public.mesa_decisao
       set publicado_em = now(), publicado_por = auth.uid()
     where id = p_decisao_id
    returning * into d;
  elsif not p_publicado and d.publicado_em is not null then
    update public.mesa_decisao
       set publicado_em = null, publicado_por = null
     where id = p_decisao_id
    returning * into d;
  end if;

  return jsonb_build_object('decisao_id', d.id, 'publicado_em', d.publicado_em);
end;
$$;

-- ── 6.4 mesa_registrar_conferencia ────────────────────────────────────────────
-- p = { rodada_id, arquivo_nome?, arquivo_sha256, linhas_arquivo?, resumo?,
--       itens: [ { item_id, decisao_id?, aa_valor_minimo?, aa_valor_compre_por?, status } ] }
-- Idempotência: mesmo arquivo (sha256) na mesma rodada → devolve a conferência existente.
create or replace function public.mesa_registrar_conferencia(p jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_rodada    uuid;
  v_sha       text;
  v_cancelada timestamptz;
  v_id        bigint;
  v_ruins     text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'mesa_registrar_conferencia: payload deve ser objeto' using errcode = 'invalid_parameter_value';
  end if;
  v_rodada := nullif(p ->> 'rodada_id', '')::uuid;
  v_sha    := lower(nullif(p ->> 'arquivo_sha256', ''));
  if v_rodada is null or v_sha is null then
    raise exception 'mesa_registrar_conferencia: rodada_id e arquivo_sha256 obrigatórios'
      using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p -> 'itens') is distinct from 'array' then
    raise exception 'mesa_registrar_conferencia: itens deve ser lista' using errcode = 'invalid_parameter_value';
  end if;

  select r.cancelada_em into v_cancelada from public.mesa_rodada r where r.id = v_rodada for update;
  if not found then
    raise exception 'mesa_registrar_conferencia: rodada % não existe', v_rodada using errcode = 'no_data_found';
  end if;

  select c.id into v_id from public.mesa_conferencia c
   where c.rodada_id = v_rodada and c.arquivo_sha256 = v_sha;
  if v_id is not null then
    return jsonb_build_object('conferencia_id', v_id, 'ja_registrada', true,
      'itens', (select count(*)::int from public.mesa_conferencia_item ci where ci.conferencia_id = v_id));
  end if;

  if v_cancelada is not null then
    raise exception 'mesa_registrar_conferencia: rodada cancelada' using errcode = 'check_violation';
  end if;

  -- Itens precisam ser da rodada; decisao_id (se houver) precisa ser do item
  select string_agg(coalesce(e ->> 'item_id', '?'), ', ') into v_ruins
    from jsonb_array_elements(p -> 'itens') e
   where not exists (select 1 from public.mesa_rodada_item i
                      where i.id = (e ->> 'item_id')::bigint and i.rodada_id = v_rodada)
      or ((e ->> 'decisao_id') is not null
          and not exists (select 1 from public.mesa_decisao d
                           where d.id = (e ->> 'decisao_id')::bigint
                             and d.item_id = (e ->> 'item_id')::bigint));
  if v_ruins is not null then
    raise exception 'mesa_registrar_conferencia: item/decisão fora da rodada: %', v_ruins
      using errcode = 'foreign_key_violation';
  end if;

  insert into public.mesa_conferencia (rodada_id, arquivo_nome, arquivo_sha256, linhas_arquivo, resumo)
  values (v_rodada, public.mesa_texto(p, 'arquivo_nome', 300), v_sha,
          (p ->> 'linhas_arquivo')::integer, coalesce(p -> 'resumo', '{}'::jsonb))
  on conflict (rodada_id, arquivo_sha256) do nothing
  returning id into v_id;

  if v_id is null then
    select c.id into v_id from public.mesa_conferencia c
     where c.rodada_id = v_rodada and c.arquivo_sha256 = v_sha;
    return jsonb_build_object('conferencia_id', v_id, 'ja_registrada', true,
      'itens', (select count(*)::int from public.mesa_conferencia_item ci where ci.conferencia_id = v_id));
  end if;

  insert into public.mesa_conferencia_item
    (conferencia_id, item_id, decisao_id, aa_valor_minimo, aa_valor_compre_por, status)
  select v_id,
         (e ->> 'item_id')::bigint,
         (e ->> 'decisao_id')::bigint,
         public.mesa_num(e, 'aa_valor_minimo'),
         public.mesa_num(e, 'aa_valor_compre_por'),
         e ->> 'status'
    from jsonb_array_elements(p -> 'itens') e;

  return jsonb_build_object('conferencia_id', v_id, 'ja_registrada', false,
    'itens', (select count(*)::int from public.mesa_conferencia_item ci where ci.conferencia_id = v_id));
end;
$$;

-- ── 6.5 mesa_explicar_divergencia ─────────────────────────────────────────────
-- Texto vazio/NULL reabre a divergência (limpa a explicação).
create or replace function public.mesa_explicar_divergencia(p_conf_item_id bigint, p_texto text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_texto  text := nullif(btrim(coalesce(p_texto, '')), '');
  ci       public.mesa_conferencia_item%rowtype;
begin
  if v_texto is not null and char_length(v_texto) > 500 then
    raise exception 'mesa_explicar_divergencia: explicação passa de 500 caracteres'
      using errcode = 'invalid_parameter_value';
  end if;

  select * into ci from public.mesa_conferencia_item where id = p_conf_item_id for update;
  if not found then
    raise exception 'mesa_explicar_divergencia: item de conferência % não existe', p_conf_item_id
      using errcode = 'no_data_found';
  end if;
  if ci.status not in ('divergente', 'nao_esta_no_aa', 'no_aa_sem_ja_subi') then
    raise exception 'mesa_explicar_divergencia: status % não é divergência', ci.status
      using errcode = 'check_violation';
  end if;

  if ci.explicacao is distinct from v_texto then
    update public.mesa_conferencia_item
       set explicacao   = v_texto,
           explicado_em = case when v_texto is null then null else now() end
     where id = p_conf_item_id
    returning * into ci;
  end if;

  return jsonb_build_object('conf_item_id', ci.id, 'explicacao', ci.explicacao, 'explicado_em', ci.explicado_em);
end;
$$;

-- ── 6.6 mesa_cancelar_rodada ──────────────────────────────────────────────────
-- Idempotente: rodada já cancelada devolve o cancelamento existente (motivo não muda).
create or replace function public.mesa_cancelar_rodada(p_rodada_id uuid, p_motivo text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  r public.mesa_rodada%rowtype;
begin
  if v_motivo is not null and char_length(v_motivo) > 500 then
    raise exception 'mesa_cancelar_rodada: motivo passa de 500 caracteres' using errcode = 'invalid_parameter_value';
  end if;

  select * into r from public.mesa_rodada where id = p_rodada_id for update;
  if not found then
    raise exception 'mesa_cancelar_rodada: rodada % não existe', p_rodada_id using errcode = 'no_data_found';
  end if;

  if r.cancelada_em is null then
    update public.mesa_rodada
       set cancelada_em = now(), cancelada_motivo = v_motivo
     where id = p_rodada_id
    returning * into r;
  end if;

  return jsonb_build_object('rodada_id', r.id, 'cancelada_em', r.cancelada_em, 'cancelada_motivo', r.cancelada_motivo);
end;
$$;

-- ── 6.7 mesa_excluir_rodada (decisão do Marcos: só "aguardando planilha") ─────
-- Idempotente: rodada inexistente devolve { excluida: false, motivo: 'nao_existe' }.
create or replace function public.mesa_excluir_rodada(p_rodada_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  r public.mesa_rodada%rowtype;
  v_itens integer;
begin
  select * into r from public.mesa_rodada where id = p_rodada_id for update;
  if not found then
    return jsonb_build_object('rodada_id', p_rodada_id, 'excluida', false, 'motivo', 'nao_existe');
  end if;

  if r.cancelada_em is not null
     or exists (select 1 from public.mesa_upload u where u.rodada_id = r.id)
     or exists (select 1 from public.mesa_conferencia c where c.rodada_id = r.id) then
    raise exception 'mesa_excluir_rodada: Rodada % não está "aguardando planilha"; use Cancelar rodada', r.numero
      using errcode = 'check_violation';
  end if;

  delete from public.mesa_rodada_item where rodada_id = r.id;
  get diagnostics v_itens = row_count;
  delete from public.mesa_rodada where id = r.id;

  return jsonb_build_object('rodada_id', r.id, 'numero', r.numero, 'excluida', true, 'itens_excluidos', v_itens);
end;
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 7. RLS, GRANTS e cerebro_leitor
-- ═════════════════════════════════════════════════════════════════════════════

-- 7.1 RLS: padrão do projeto, forma da 054
do $$
declare t text;
begin
  foreach t in array array[
    'mesa_rodada', 'mesa_rodada_item', 'mesa_upload', 'mesa_decisao',
    'mesa_conferencia', 'mesa_conferencia_item'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "authenticated_all_access" on public.%I', t);
    execute format(
      'create policy "authenticated_all_access" on public.%I for all '
      'using ((select auth.uid()) is not null) with check ((select auth.uid()) is not null)', t);
  end loop;
end $$;

-- 7.2 Privilégios de tabela: anon nada; authenticated sem TRUNCATE; DELETE só onde há
--     caminho legítimo (exclusão de rodada "aguardando planilha").
do $$
declare t text;
begin
  foreach t in array array[
    'mesa_rodada', 'mesa_rodada_item', 'mesa_upload', 'mesa_decisao',
    'mesa_conferencia', 'mesa_conferencia_item'
  ]
  loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('revoke truncate on table public.%I from service_role', t);
    execute format('grant select, insert, update on table public.%I to authenticated', t);
  end loop;
end $$;

grant delete on table public.mesa_rodada, public.mesa_rodada_item to authenticated;

revoke all on table public.mesa_decisao_vigente, public.mesa_rodada_resumo from public, anon;
grant select on table public.mesa_decisao_vigente, public.mesa_rodada_resumo to authenticated, service_role;

-- 7.3 Funções: EXECUTE só authenticated/service_role (padrão 026/036).
--     Funções de trigger: ninguém (o trigger dispara mesmo assim — padrão 056).
do $$
declare f text;
begin
  foreach f in array array[
    'public.mesa_criar_rodada(jsonb)',
    'public.mesa_aplicar_decisoes(jsonb)',
    'public.mesa_marcar_publicado(bigint, boolean)',
    'public.mesa_registrar_conferencia(jsonb)',
    'public.mesa_explicar_divergencia(bigint, text)',
    'public.mesa_cancelar_rodada(uuid, text)',
    'public.mesa_excluir_rodada(uuid)',
    'public.mesa_num(jsonb, text)',
    'public.mesa_texto(jsonb, text, integer)'
  ]
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  foreach f in array array[
    'public.mesa_trg_imutavel()',
    'public.mesa_trg_rodada_upd()',
    'public.mesa_trg_rodada_del()',
    'public.mesa_trg_item_del()',
    'public.mesa_trg_decisao_upd()',
    'public.mesa_trg_conf_item_upd()',
    'public.mesa_trg_item_ins()',
    'public.mesa_trg_decisao_ins()'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;

-- 7.4 cerebro_leitor (051): SELECT nas tabelas e views da mesa, escrita nunca.
--     Tabelas: GRANT SELECT + policy própria (a authenticated_all_access exige JWT; a role
--     do cérebro conecta sem JWT). Views security_invoker checam as tabelas base como
--     cerebro_leitor, então o GRANT nas tabelas é o que vale; o da view é para enxergá-la.
--     Texto livre lido pelo cérebro: observacao, explicacao, cancelada_motivo (notas do
--     próprio Marcos sobre preço; não há dado de cliente nessas tabelas).
do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    raise notice '057: role cerebro_leitor não existe — grants do cérebro ignorados (rode a 051 antes)';
    return;
  end if;

  foreach t in array array[
    'mesa_rodada', 'mesa_rodada_item', 'mesa_upload', 'mesa_decisao',
    'mesa_conferencia', 'mesa_conferencia_item'
  ]
  loop
    execute format('revoke all on table public.%I from cerebro_leitor', t);
    execute format('grant select on table public.%I to cerebro_leitor', t);
    execute format('drop policy if exists "cerebro_leitor_select" on public.%I', t);
    execute format(
      'create policy "cerebro_leitor_select" on public.%I for select to cerebro_leitor using (true)', t);
  end loop;

  execute 'revoke all on table public.mesa_decisao_vigente, public.mesa_rodada_resumo from cerebro_leitor';
  execute 'grant select on table public.mesa_decisao_vigente, public.mesa_rodada_resumo to cerebro_leitor';

  -- Nenhuma RPC/trigger da mesa para o cérebro (ele já perdeu PUBLIC acima; isto é explícito)
  execute 'revoke all on function public.mesa_criar_rodada(jsonb), public.mesa_aplicar_decisoes(jsonb), '
          'public.mesa_marcar_publicado(bigint, boolean), public.mesa_registrar_conferencia(jsonb), '
          'public.mesa_explicar_divergencia(bigint, text), public.mesa_cancelar_rodada(uuid, text), '
          'public.mesa_excluir_rodada(uuid), public.mesa_num(jsonb, text), public.mesa_texto(jsonb, text, integer), '
          'public.mesa_trg_imutavel(), public.mesa_trg_rodada_upd(), public.mesa_trg_rodada_del(), '
          'public.mesa_trg_item_del(), public.mesa_trg_decisao_upd(), public.mesa_trg_conf_item_upd(), '
          'public.mesa_trg_item_ins(), public.mesa_trg_decisao_ins() '
          'from cerebro_leitor';
end $$;

-- Comentários das RPCs
comment on function public.mesa_criar_rodada(jsonb) is
  'Mesa (057): cria rodada + itens (snapshot). Idempotente por chave_idempotencia.';
comment on function public.mesa_aplicar_decisoes(jsonb) is
  'Mesa (057): grava upload e as decisões que mudaram vs a vigente. Idempotente por chave_idempotencia; '
  'reenvio com chave nova = 0 alteradas.';
comment on function public.mesa_marcar_publicado(bigint, boolean) is
  'Mesa (057): "Já subi"/"Desfazer" na decisão vigente e completa.';
comment on function public.mesa_registrar_conferencia(jsonb) is
  'Mesa (057): grava conferência contra o VeiculosEmOferta. Idempotente por (rodada_id, arquivo_sha256).';
comment on function public.mesa_explicar_divergencia(bigint, text) is
  'Mesa (057): grava/limpa a explicação de uma divergência da conferência.';
comment on function public.mesa_cancelar_rodada(uuid, text) is
  'Mesa (057): cancela a rodada (nunca apaga). Idempotente.';
comment on function public.mesa_excluir_rodada(uuid) is
  'Mesa (057): exclui fisicamente rodada "aguardando planilha" (sem upload/conferência, não cancelada).';


-- ═════════════════════════════════════════════════════════════════════════════
-- VERIFICAÇÃO PÓS-MIGRATION (rodar manualmente no SQL Editor depois de aplicar)
-- ═════════════════════════════════════════════════════════════════════════════
-- 1) RLS ligado nas 6 tabelas (esperado: 6 linhas, relrowsecurity = t):
--      select relname, relrowsecurity from pg_class
--       where relnamespace = 'public'::regnamespace and relname like 'mesa\_%' and relkind = 'r';
--
-- 2) Policies (esperado: 12 — authenticated_all_access + cerebro_leitor_select por tabela):
--      select tablename, policyname, cmd, roles from pg_policies
--       where schemaname = 'public' and tablename like 'mesa\_%' order by 1, 2;
--
-- 3) Grants do cérebro (esperado: select = t, insert/update/delete = f em todas):
--      select c.relname,
--             has_table_privilege('cerebro_leitor', c.oid, 'SELECT') as sel,
--             has_table_privilege('cerebro_leitor', c.oid, 'INSERT') as ins,
--             has_table_privilege('cerebro_leitor', c.oid, 'UPDATE') as upd,
--             has_table_privilege('cerebro_leitor', c.oid, 'DELETE') as del
--        from pg_class c
--       where c.relnamespace = 'public'::regnamespace and c.relname like 'mesa\_%' order by 1;
--
-- 4) anon sem nada (esperado: f em tudo):
--      select has_table_privilege('anon', 'public.mesa_decisao', 'SELECT'),
--             has_function_privilege('anon', 'public.mesa_aplicar_decisoes(jsonb)', 'EXECUTE'),
--             has_function_privilege('cerebro_leitor', 'public.mesa_aplicar_decisoes(jsonb)', 'EXECUTE');
--
-- 5) Nenhuma RPC é SECURITY DEFINER (esperado: 0 linhas):
--      select proname from pg_proc
--       where pronamespace = 'public'::regnamespace and proname like 'mesa\_%' and prosecdef;
--
-- 6) Nenhuma FK aponta para repasses/veiculos (esperado: 0 linhas):
--      select conname, conrelid::regclass, confrelid::regclass from pg_constraint
--       where contype = 'f' and conrelid::regclass::text like 'mesa\_%'
--         and confrelid::regclass::text not like 'mesa\_%';
--
-- 7) Smoke (dentro de transação com ROLLBACK, logado como authenticated no app ou via
--    set local role authenticated + request.jwt.claims):
--      begin;
--        select mesa_criar_rodada('{"chave_idempotencia":"00000000-0000-4000-8000-000000000001",
--          "filtros":{"versao":1},"relatorio_def":{},"itens":[{"ordem":1,"chassi":"9BWTESTE","placa":"ABC1D23"}]}');
--        -- 2ª chamada com a mesma chave: criada = false, mesmo rodada_id
--      rollback;
-- ═════════════════════════════════════════════════════════════════════════════
-- FIM da migration 057
-- ═════════════════════════════════════════════════════════════════════════════
