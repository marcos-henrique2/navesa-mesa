-- Navesa Mesa — ENSAIO da 066 (RENAVAM só admin)
--
-- O QUE FAZ: aplica a 066 DUAS VEZES (idempotência), confere estrutura (RLS, 1 policy, grants,
-- dígito verificador, coluna gerada, trigger), grava 2 carros de mentira e testa QUEM LÊ:
--   • authenticated sem perfil admin (uuid qualquer)  → 0 linhas, não escreve
--   • vendedor real (se existir perfil não admin)     → 0 linhas
--   • admin real (perfis.papel = 'admin')             → lê os 2
--   • anon                                            → sem permissão (42501)
--   • cerebro_leitor                                  → sem permissão (42501)
-- confere as travas da 059 (5.1, 5.5, 5.6) sobre a tabela nova, depois aplica o ROLLBACK DUAS
-- VEZES e confere que não sobrou nada. No fim DESFAZ TUDO.
--
-- COMO RODAR
--   1. SQL Editor → New query → cole ESTE ARQUIVO INTEIRO → Run (sem selecionar trecho).
--   2. O resultado aparece como ERRO, de propósito: a última instrução levanta uma exceção com o
--      relatório ("ENSAIO 066 — RESULTADO ..."). A exceção é o rollback de tudo.
--   3. Se aparecer outro erro antes do relatório, nada foi gravado. Mande o erro.
--
-- Exige 058 (auth_is_admin, perfis). Funciona com ou sem a 059. Pode rodar com a 066 já aplicada
-- (o rollback do ensaio derruba a tabela só dentro da transação; nada é gravado).
--
-- As seções "INÍCIO CÓPIA …" são cópias literais de supabase/migrations/066_veiculo_renavam.sql
-- e supabase/rollback/066_rollback.sql. Se um deles mudar, refazer as cópias.

-- ═════════════════════════════════════════════════════════════════════════════
-- A. PREPARAÇÃO
-- ═════════════════════════════════════════════════════════════════════════════

select set_config('ensaio.txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('ensaio.txid', true), '') <> txid_current()::text then
    raise exception 'ENSAIO 066 ABORTADO: o editor não está rodando o script como uma transação única. Nada foi criado.';
  end if;
  if to_regprocedure('public.auth_is_admin()') is null or to_regclass('public.perfis') is null then
    raise exception 'ENSAIO 066 ABORTADO: falta a 058 (auth_is_admin / perfis)';
  end if;
end
$$;

drop schema if exists ensaio_066 cascade;
create schema ensaio_066;

create table ensaio_066.resultado (
  n       serial primary key,
  teste   text,
  status  text,       -- PASSOU | FALHOU | ATENÇÃO | INFO
  detalhe text
);

create function ensaio_066.ok(p_teste text, p_cond boolean, p_detalhe text) returns void
language sql as $$
  insert into ensaio_066.resultado (teste, status, detalhe)
  values (p_teste, case when coalesce(p_cond, false) then 'PASSOU' else 'FALHOU' end, p_detalhe)
$$;

create function ensaio_066.reg(p_teste text, p_status text, p_detalhe text) returns void
language sql as $$
  insert into ensaio_066.resultado (teste, status, detalhe) values (p_teste, p_status, p_detalhe)
$$;

-- Lê veiculo_renavam como um papel/usuário. Devolve a contagem, 'ERRO <sqlstate>' do SELECT ou
-- 'ERRO SETROLE <sqlstate>' quando nem o SET ROLE passou.
-- p_sub NULL = sem JWT. Roda no contexto de quem chama (postgres), que é membro dos papéis.
create function ensaio_066.ler_como(p_role text, p_sub uuid, p_filtro text default null)
returns text
language plpgsql as $$
declare
  v_n bigint;
  v_r text;
begin
  perform set_config('request.jwt.claims',
    case when p_sub is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_sub, 'role', p_role)::text end, true);
  -- SET ROLE à parte: falhar aqui (postgres sem SET no papel) NÃO é "sem acesso à tabela".
  begin
    execute format('set local role %I', p_role);
  exception when others then
    perform set_config('request.jwt.claims', '', true);
    return 'ERRO SETROLE ' || sqlstate;
  end;
  begin
    execute 'select count(*) from public.veiculo_renavam'
            || case when p_filtro is null then '' else ' where ' || p_filtro end
      into v_n;
    v_r := v_n::text;
  exception when others then
    v_r := 'ERRO ' || sqlstate;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_r;
end
$$;

-- Confere o resultado de ler_como/gravar_como. Se nem deu para virar o papel ('ERRO SETROLE …'),
-- o teste não prova nada: registra ATENÇÃO (nunca PASSOU por engano).
create function ensaio_066.ok_como(p_teste text, p_r text, p_esperado text) returns void
language plpgsql as $$
begin
  if p_r like 'ERRO SETROLE%' then
    perform ensaio_066.reg(p_teste, 'ATENÇÃO', 'não deu para virar o papel (' || p_r || '): teste não executado');
  else
    perform ensaio_066.ok(p_teste, p_r = p_esperado, p_r);
  end if;
end
$$;

-- Tenta gravar como um papel/usuário. Devolve 'gravou' ou o SQLSTATE.
create function ensaio_066.gravar_como(p_role text, p_sub uuid)
returns text
language plpgsql as $$
declare
  v_r text;
begin
  perform set_config('request.jwt.claims',
    case when p_sub is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_sub, 'role', p_role)::text end, true);
  -- SET ROLE à parte (ver ler_como).
  begin
    execute format('set local role %I', p_role);
  exception when others then
    perform set_config('request.jwt.claims', '', true);
    return 'ERRO SETROLE ' || sqlstate;
  end;
  begin
    execute $q$insert into public.veiculo_renavam (chassi, renavam) values ('ENSAIO066INTRUSO', '12345678900')$q$;
    v_r := 'gravou';
  exception when others then
    v_r := 'ERRO ' || sqlstate;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_r;
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA 066 (1)
-- Navesa Mesa — 066: RENAVAM dos carros do estoque (SÓ ADMIN)
--
-- PEDIDO (Marcos, 18/12/2026): o RENAVAM aparece no Relatório customizado (e nos relatórios
-- salvos) como coluna opcional. Só o admin vê. Vendedor (perfis da 058/059) NÃO vê, e o cérebro
-- (cerebro_leitor) também não.
--
-- FONTE: NBS.VEICULOS.RENAVAM (VARCHAR2(15)); o `SELECT v.*` do sync de estoque já traz a coluna.
--
-- POR QUE UMA TABELA SEPARADA (e não veiculos.renavam)
--   • A 059 dá ao vendedor SELECT em veiculos/veiculos_atual com RLS POR LINHA (loja dele), sem
--     recorte por coluna. Uma coluna em veiculos seria lida pelo vendedor e exposta pela view.
--   • cerebro_leitor tem SELECT em veiculos/veiculos_atual (051): também leria.
--   • Tabela à parte = uma regra só ("só admin") que não depende de grant por coluna nem de
--     lembrar de tirar a coluna de cada view nova.
--
-- O QUE MUDA NO BANCO
--   1. public.renavam_dv_confere(text)  função IMMUTABLE: confere formato + dígito verificador
--   2. public.veiculo_renavam            1 linha por CHASSI (o RENAVAM é do carro; a reentrada no
--                                        NBS cria outra linha com o mesmo chassi → mesma chave)
--   3. trigger atualizado_em             só muda quando o RENAVAM muda (visto_em muda a cada sync)
--   4. RLS + policy perfil_select        SELECT só para (select public.auth_is_admin())
--   5. grants                            anon/PUBLIC/cerebro_leitor: nada. authenticated: só SELECT
--                                        (o RLS filtra). service_role: escreve (bypassa RLS).
--
-- CHAVE = CHASSI. Sem UNIQUE em renavam: no estoque de hoje há 2 RENAVAMs repetidos em chassis
-- diferentes (erro de cadastro no NBS). UNIQUE faria o upsert do sync FALHAR e travar a carga;
-- a tabela guarda o que o NBS diz e o relatório mostra. renavam_valido marca formato/DV inválido.
--
-- GRANTS (063 no ar): o default ACL do postgres em public dá a authenticated arwdDxtm e a
-- service_role arwdDxtm (anon fora). Aqui é tudo explícito: revoke all de PUBLIC/anon/
-- authenticated/cerebro_leitor e grant mínimo. Resultado compatível com as travas da 059
-- (5.1 sem policy "authenticated_*"; 5.5 anon sem grant; 5.6 authenticated sem TRUNCATE).
--
-- CONVIVÊNCIA COM A 059: a policy se chama perfil_select e usa a mesma expressão de admin da 059
-- ((select public.auth_is_admin())). Aplicar antes ou depois da 059 dá o mesmo estado.
--
-- ORDEM DE DEPLOY: 1) esta migration; 2) sync que grava veiculo_renavam; 3) front (coluna no
-- Relatório customizado só para admin). Sync novo antes da 066 = upsert falha (tabela não
-- existe); o sync deve tratar esse passo como NÃO fatal para o snapshot de estoque.
--
-- PRÉ-REQUISITO: 058 (auth_is_admin). IDEMPOTENTE: rodar 2x = mesmo estado.
-- Rollback: supabase/rollback/066_rollback.sql. Ensaio: supabase/ensaios/066_ensaio.sql.

set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.auth_is_admin()') is null then
    raise exception '066: public.auth_is_admin() não existe (aplique a 058 antes)';
  end if;
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. Dígito verificador do RENAVAM
-- ═════════════════════════════════════════════════════════════════════════════
-- Aceita 9 a 11 dígitos (o RENAVAM antigo de 9 é completado com zeros à esquerda), ignorando
-- espaço, ponto e hífen. Letras ou outro tamanho = inválido. Tudo zero = inválido.
-- DV: pesos 3,2,9,8,7,6,5,4,3,2 nos 10 primeiros dígitos; dv = (soma*10) mod 11, 10 → 0.
-- IMMUTABLE porque alimenta coluna gerada. Se a regra mudar, recalcular com
-- `update public.veiculo_renavam set renavam = renavam;` (coluna gerada só recalcula na escrita).
create or replace function public.renavam_dv_confere(p_renavam text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  with n as (
    select case when d ~ '^[0-9]{9,11}$' then lpad(d, 11, '0') end as r
      from (select regexp_replace(btrim(coalesce(p_renavam, '')), '[.\- ]', '', 'g') as d) x
  )
  select coalesce((
    select (n.r !~ '^0+$')
           and ((sum(substr(n.r, i, 1)::int * (array[3,2,9,8,7,6,5,4,3,2])[i]) * 10) % 11) % 10
               = substr(n.r, 11, 1)::int
      from generate_series(1, 10) as i
     where n.r is not null
  ), false)
  from n
$$;

comment on function public.renavam_dv_confere(text) is
  'RENAVAM com formato (9–11 dígitos, completado a 11) e dígito verificador corretos (066).';

revoke all on function public.renavam_dv_confere(text) from public, anon;
grant execute on function public.renavam_dv_confere(text) to authenticated, service_role;

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. Tabela
-- ═════════════════════════════════════════════════════════════════════════════
create table if not exists public.veiculo_renavam (
  chassi          text        primary key check (btrim(chassi) <> ''),
  renavam         text        not null check (length(renavam) between 1 and 15),
  renavam_valido  boolean     generated always as (public.renavam_dv_confere(renavam)) stored,
  visto_em        timestamptz not null default now(),   -- último sync que viu o carro no estoque
  atualizado_em   timestamptz not null default now()    -- última vez que o RENAVAM mudou
);

comment on table public.veiculo_renavam is
  'RENAVAM por chassi (NBS.VEICULOS.RENAVAM), gravado pelo sync (service_role). SÓ ADMIN lê '
  '(RLS perfil_select). Vendedor, anon e cerebro_leitor não têm acesso. Linhas de carros que '
  'saíram do estoque são mantidas (relatórios salvos mostram carros que saíram). 066.';
comment on column public.veiculo_renavam.chassi is
  'Mesmo valor de veiculos.chassi. Reentrada no NBS (outra linha, mesmo chassi) cai na mesma chave.';
comment on column public.veiculo_renavam.renavam is
  'Como veio do NBS, só com btrim. Sem UNIQUE: há RENAVAM repetido em chassis diferentes no NBS.';
comment on column public.veiculo_renavam.renavam_valido is
  'public.renavam_dv_confere(renavam): formato e dígito verificador corretos.';
comment on column public.veiculo_renavam.visto_em is
  'Último sync em que o carro estava no estoque com RENAVAM preenchido.';
comment on column public.veiculo_renavam.atualizado_em is
  'Última mudança do RENAVAM (trigger; upsert com o mesmo valor não mexe).';

-- Sem índice extra: a leitura é por chassi (PK) ou a tabela inteira (poucos milhares de linhas).

-- ═════════════════════════════════════════════════════════════════════════════
-- 3. atualizado_em só quando o RENAVAM muda
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function public.veiculo_renavam_toca_atualizado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.renavam is distinct from old.renavam then
    new.atualizado_em := now();
  else
    new.atualizado_em := old.atualizado_em;
  end if;
  return new;
end
$$;

revoke all on function public.veiculo_renavam_toca_atualizado() from public, anon, authenticated;

drop trigger if exists veiculo_renavam_atualizado on public.veiculo_renavam;
create trigger veiculo_renavam_atualizado
  before update on public.veiculo_renavam
  for each row execute function public.veiculo_renavam_toca_atualizado();

-- ═════════════════════════════════════════════════════════════════════════════
-- 4. RLS: só admin lê; ninguém escreve pelo app (só service_role, que bypassa RLS)
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.veiculo_renavam enable row level security;

drop policy if exists perfil_select on public.veiculo_renavam;
create policy perfil_select on public.veiculo_renavam
  for select to authenticated
  using ((select public.auth_is_admin()));

-- ═════════════════════════════════════════════════════════════════════════════
-- 5. Grants explícitos (não confiar no default ACL)
-- ═════════════════════════════════════════════════════════════════════════════
revoke all on table public.veiculo_renavam from public, anon, authenticated;
grant select on table public.veiculo_renavam to authenticated;
grant select, insert, update, delete on table public.veiculo_renavam to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    execute 'revoke all on table public.veiculo_renavam from cerebro_leitor';
    execute 'revoke all on function public.renavam_dv_confere(text) from cerebro_leitor';
  end if;
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 6. Verificação (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════
do $$
begin
  if has_table_privilege('anon', 'public.veiculo_renavam', 'SELECT')
     or has_table_privilege('anon', 'public.veiculo_renavam', 'INSERT') then
    raise exception '066: anon tem acesso a veiculo_renavam';
  end if;
  if has_table_privilege('authenticated', 'public.veiculo_renavam', 'INSERT')
     or has_table_privilege('authenticated', 'public.veiculo_renavam', 'UPDATE')
     or has_table_privilege('authenticated', 'public.veiculo_renavam', 'DELETE')
     or has_table_privilege('authenticated', 'public.veiculo_renavam', 'TRUNCATE') then
    raise exception '066: authenticated pode escrever em veiculo_renavam';
  end if;
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor')
     and has_table_privilege('cerebro_leitor', 'public.veiculo_renavam', 'SELECT') then
    raise exception '066: cerebro_leitor lê veiculo_renavam';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.veiculo_renavam'::regclass) then
    raise exception '066: RLS desligado em veiculo_renavam';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam') <> 1 then
    raise exception '066: veiculo_renavam deveria ter exatamente 1 policy (perfil_select)';
  end if;
end
$$;
-- FIM CÓPIA 066 (1)
-- ═════════════════════════════════════════════════════════════════════════════

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA 066 (2)
-- Navesa Mesa — 066: RENAVAM dos carros do estoque (SÓ ADMIN)
--
-- PEDIDO (Marcos, 18/12/2026): o RENAVAM aparece no Relatório customizado (e nos relatórios
-- salvos) como coluna opcional. Só o admin vê. Vendedor (perfis da 058/059) NÃO vê, e o cérebro
-- (cerebro_leitor) também não.
--
-- FONTE: NBS.VEICULOS.RENAVAM (VARCHAR2(15)); o `SELECT v.*` do sync de estoque já traz a coluna.
--
-- POR QUE UMA TABELA SEPARADA (e não veiculos.renavam)
--   • A 059 dá ao vendedor SELECT em veiculos/veiculos_atual com RLS POR LINHA (loja dele), sem
--     recorte por coluna. Uma coluna em veiculos seria lida pelo vendedor e exposta pela view.
--   • cerebro_leitor tem SELECT em veiculos/veiculos_atual (051): também leria.
--   • Tabela à parte = uma regra só ("só admin") que não depende de grant por coluna nem de
--     lembrar de tirar a coluna de cada view nova.
--
-- O QUE MUDA NO BANCO
--   1. public.renavam_dv_confere(text)  função IMMUTABLE: confere formato + dígito verificador
--   2. public.veiculo_renavam            1 linha por CHASSI (o RENAVAM é do carro; a reentrada no
--                                        NBS cria outra linha com o mesmo chassi → mesma chave)
--   3. trigger atualizado_em             só muda quando o RENAVAM muda (visto_em muda a cada sync)
--   4. RLS + policy perfil_select        SELECT só para (select public.auth_is_admin())
--   5. grants                            anon/PUBLIC/cerebro_leitor: nada. authenticated: só SELECT
--                                        (o RLS filtra). service_role: escreve (bypassa RLS).
--
-- CHAVE = CHASSI. Sem UNIQUE em renavam: no estoque de hoje há 2 RENAVAMs repetidos em chassis
-- diferentes (erro de cadastro no NBS). UNIQUE faria o upsert do sync FALHAR e travar a carga;
-- a tabela guarda o que o NBS diz e o relatório mostra. renavam_valido marca formato/DV inválido.
--
-- GRANTS (063 no ar): o default ACL do postgres em public dá a authenticated arwdDxtm e a
-- service_role arwdDxtm (anon fora). Aqui é tudo explícito: revoke all de PUBLIC/anon/
-- authenticated/cerebro_leitor e grant mínimo. Resultado compatível com as travas da 059
-- (5.1 sem policy "authenticated_*"; 5.5 anon sem grant; 5.6 authenticated sem TRUNCATE).
--
-- CONVIVÊNCIA COM A 059: a policy se chama perfil_select e usa a mesma expressão de admin da 059
-- ((select public.auth_is_admin())). Aplicar antes ou depois da 059 dá o mesmo estado.
--
-- ORDEM DE DEPLOY: 1) esta migration; 2) sync que grava veiculo_renavam; 3) front (coluna no
-- Relatório customizado só para admin). Sync novo antes da 066 = upsert falha (tabela não
-- existe); o sync deve tratar esse passo como NÃO fatal para o snapshot de estoque.
--
-- PRÉ-REQUISITO: 058 (auth_is_admin). IDEMPOTENTE: rodar 2x = mesmo estado.
-- Rollback: supabase/rollback/066_rollback.sql. Ensaio: supabase/ensaios/066_ensaio.sql.

set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.auth_is_admin()') is null then
    raise exception '066: public.auth_is_admin() não existe (aplique a 058 antes)';
  end if;
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. Dígito verificador do RENAVAM
-- ═════════════════════════════════════════════════════════════════════════════
-- Aceita 9 a 11 dígitos (o RENAVAM antigo de 9 é completado com zeros à esquerda), ignorando
-- espaço, ponto e hífen. Letras ou outro tamanho = inválido. Tudo zero = inválido.
-- DV: pesos 3,2,9,8,7,6,5,4,3,2 nos 10 primeiros dígitos; dv = (soma*10) mod 11, 10 → 0.
-- IMMUTABLE porque alimenta coluna gerada. Se a regra mudar, recalcular com
-- `update public.veiculo_renavam set renavam = renavam;` (coluna gerada só recalcula na escrita).
create or replace function public.renavam_dv_confere(p_renavam text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  with n as (
    select case when d ~ '^[0-9]{9,11}$' then lpad(d, 11, '0') end as r
      from (select regexp_replace(btrim(coalesce(p_renavam, '')), '[.\- ]', '', 'g') as d) x
  )
  select coalesce((
    select (n.r !~ '^0+$')
           and ((sum(substr(n.r, i, 1)::int * (array[3,2,9,8,7,6,5,4,3,2])[i]) * 10) % 11) % 10
               = substr(n.r, 11, 1)::int
      from generate_series(1, 10) as i
     where n.r is not null
  ), false)
  from n
$$;

comment on function public.renavam_dv_confere(text) is
  'RENAVAM com formato (9–11 dígitos, completado a 11) e dígito verificador corretos (066).';

revoke all on function public.renavam_dv_confere(text) from public, anon;
grant execute on function public.renavam_dv_confere(text) to authenticated, service_role;

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. Tabela
-- ═════════════════════════════════════════════════════════════════════════════
create table if not exists public.veiculo_renavam (
  chassi          text        primary key check (btrim(chassi) <> ''),
  renavam         text        not null check (length(renavam) between 1 and 15),
  renavam_valido  boolean     generated always as (public.renavam_dv_confere(renavam)) stored,
  visto_em        timestamptz not null default now(),   -- último sync que viu o carro no estoque
  atualizado_em   timestamptz not null default now()    -- última vez que o RENAVAM mudou
);

comment on table public.veiculo_renavam is
  'RENAVAM por chassi (NBS.VEICULOS.RENAVAM), gravado pelo sync (service_role). SÓ ADMIN lê '
  '(RLS perfil_select). Vendedor, anon e cerebro_leitor não têm acesso. Linhas de carros que '
  'saíram do estoque são mantidas (relatórios salvos mostram carros que saíram). 066.';
comment on column public.veiculo_renavam.chassi is
  'Mesmo valor de veiculos.chassi. Reentrada no NBS (outra linha, mesmo chassi) cai na mesma chave.';
comment on column public.veiculo_renavam.renavam is
  'Como veio do NBS, só com btrim. Sem UNIQUE: há RENAVAM repetido em chassis diferentes no NBS.';
comment on column public.veiculo_renavam.renavam_valido is
  'public.renavam_dv_confere(renavam): formato e dígito verificador corretos.';
comment on column public.veiculo_renavam.visto_em is
  'Último sync em que o carro estava no estoque com RENAVAM preenchido.';
comment on column public.veiculo_renavam.atualizado_em is
  'Última mudança do RENAVAM (trigger; upsert com o mesmo valor não mexe).';

-- Sem índice extra: a leitura é por chassi (PK) ou a tabela inteira (poucos milhares de linhas).

-- ═════════════════════════════════════════════════════════════════════════════
-- 3. atualizado_em só quando o RENAVAM muda
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function public.veiculo_renavam_toca_atualizado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.renavam is distinct from old.renavam then
    new.atualizado_em := now();
  else
    new.atualizado_em := old.atualizado_em;
  end if;
  return new;
end
$$;

revoke all on function public.veiculo_renavam_toca_atualizado() from public, anon, authenticated;

drop trigger if exists veiculo_renavam_atualizado on public.veiculo_renavam;
create trigger veiculo_renavam_atualizado
  before update on public.veiculo_renavam
  for each row execute function public.veiculo_renavam_toca_atualizado();

-- ═════════════════════════════════════════════════════════════════════════════
-- 4. RLS: só admin lê; ninguém escreve pelo app (só service_role, que bypassa RLS)
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.veiculo_renavam enable row level security;

drop policy if exists perfil_select on public.veiculo_renavam;
create policy perfil_select on public.veiculo_renavam
  for select to authenticated
  using ((select public.auth_is_admin()));

-- ═════════════════════════════════════════════════════════════════════════════
-- 5. Grants explícitos (não confiar no default ACL)
-- ═════════════════════════════════════════════════════════════════════════════
revoke all on table public.veiculo_renavam from public, anon, authenticated;
grant select on table public.veiculo_renavam to authenticated;
grant select, insert, update, delete on table public.veiculo_renavam to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    execute 'revoke all on table public.veiculo_renavam from cerebro_leitor';
    execute 'revoke all on function public.renavam_dv_confere(text) from cerebro_leitor';
  end if;
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 6. Verificação (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════
do $$
begin
  if has_table_privilege('anon', 'public.veiculo_renavam', 'SELECT')
     or has_table_privilege('anon', 'public.veiculo_renavam', 'INSERT') then
    raise exception '066: anon tem acesso a veiculo_renavam';
  end if;
  if has_table_privilege('authenticated', 'public.veiculo_renavam', 'INSERT')
     or has_table_privilege('authenticated', 'public.veiculo_renavam', 'UPDATE')
     or has_table_privilege('authenticated', 'public.veiculo_renavam', 'DELETE')
     or has_table_privilege('authenticated', 'public.veiculo_renavam', 'TRUNCATE') then
    raise exception '066: authenticated pode escrever em veiculo_renavam';
  end if;
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor')
     and has_table_privilege('cerebro_leitor', 'public.veiculo_renavam', 'SELECT') then
    raise exception '066: cerebro_leitor lê veiculo_renavam';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.veiculo_renavam'::regclass) then
    raise exception '066: RLS desligado em veiculo_renavam';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam') <> 1 then
    raise exception '066: veiculo_renavam deveria ter exatamente 1 policy (perfil_select)';
  end if;
end
$$;
-- FIM CÓPIA 066 (2)
-- ═════════════════════════════════════════════════════════════════════════════

-- ═════════════════════════════════════════════════════════════════════════════
-- C. ESTRUTURA (depois de aplicar 2x)
-- ═════════════════════════════════════════════════════════════════════════════
do $$
declare
  v_pol record;
begin
  perform ensaio_066.ok('C1 tabela existe', to_regclass('public.veiculo_renavam') is not null, '');
  perform ensaio_066.ok('C2 RLS ligado',
    (select relrowsecurity from pg_class where oid = 'public.veiculo_renavam'::regclass), '');
  perform ensaio_066.ok('C3 exatamente 1 policy',
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam') = 1,
    (select string_agg(policyname, ', ') from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam'));
  select * into v_pol from pg_policies
   where schemaname = 'public' and tablename = 'veiculo_renavam' and policyname = 'perfil_select';
  perform ensaio_066.ok('C4 perfil_select: SELECT, só authenticated, usa auth_is_admin',
    v_pol.cmd = 'SELECT' and v_pol.roles = array['authenticated']::name[]
    and v_pol.qual like '%auth_is_admin()%' and v_pol.with_check is null,
    format('cmd=%s roles=%s qual=%s', v_pol.cmd, v_pol.roles, v_pol.qual));

  -- grants
  perform ensaio_066.ok('C5 anon sem NENHUM privilégio na tabela',
    not exists (select 1 from pg_class c cross join lateral aclexplode(c.relacl) a
                 where c.oid = 'public.veiculo_renavam'::regclass and a.grantee in (0, 'anon'::regrole)),
    (select relacl::text from pg_class where oid = 'public.veiculo_renavam'::regclass));
  perform ensaio_066.ok('C6 authenticated só SELECT (sem INSERT/UPDATE/DELETE/TRUNCATE)',
    has_table_privilege('authenticated', 'public.veiculo_renavam', 'SELECT')
    and not has_table_privilege('authenticated', 'public.veiculo_renavam', 'INSERT')
    and not has_table_privilege('authenticated', 'public.veiculo_renavam', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.veiculo_renavam', 'DELETE')
    and not has_table_privilege('authenticated', 'public.veiculo_renavam', 'TRUNCATE'), '');
  perform ensaio_066.ok('C7 service_role escreve',
    has_table_privilege('service_role', 'public.veiculo_renavam', 'SELECT')
    and has_table_privilege('service_role', 'public.veiculo_renavam', 'INSERT')
    and has_table_privilege('service_role', 'public.veiculo_renavam', 'UPDATE')
    and has_table_privilege('service_role', 'public.veiculo_renavam', 'DELETE'), '');
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    perform ensaio_066.ok('C8 cerebro_leitor sem privilégio na tabela',
      not exists (select 1 from pg_class c cross join lateral aclexplode(c.relacl) a
                   where c.oid = 'public.veiculo_renavam'::regclass and a.grantee = 'cerebro_leitor'::regrole), '');
    perform ensaio_066.ok('C9 nenhuma policy para cerebro_leitor',
      not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam'
                   and 'cerebro_leitor' = any (roles)), '');
  else
    perform ensaio_066.reg('C8 cerebro_leitor', 'INFO', 'papel não existe neste banco');
  end if;
  perform ensaio_066.ok('C10 funções sem EXECUTE para PUBLIC/anon',
    not exists (select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where p.oid in ('public.renavam_dv_confere(text)'::regprocedure,
                                 'public.veiculo_renavam_toca_atualizado()'::regprocedure)
                   and a.grantee in (0, 'anon'::regrole)), '');

  -- dígito verificador
  perform ensaio_066.ok('C11 DV válido (11 dígitos)', public.renavam_dv_confere('12345678900'), '');
  perform ensaio_066.ok('C12 DV errado', not public.renavam_dv_confere('12345678901'), '');
  perform ensaio_066.ok('C13 9 dígitos completa com zeros', public.renavam_dv_confere('123456789')
    and not public.renavam_dv_confere('123456788'), '');
  perform ensaio_066.ok('C14 pontuação e espaço ignorados', public.renavam_dv_confere(' 1234567890-0 '), '');
  perform ensaio_066.ok('C15 inválidos: zeros, letras, 12 dígitos, vazio, NULL',
    not public.renavam_dv_confere('00000000000') and not public.renavam_dv_confere('ABC12345678900')
    and not public.renavam_dv_confere('123456789012') and not public.renavam_dv_confere('')
    and not public.renavam_dv_confere(null), '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- D. QUEM LÊ (carros de mentira, gravados como postgres = como o sync/service_role)
-- ═════════════════════════════════════════════════════════════════════════════
insert into public.veiculo_renavam (chassi, renavam) values
  ('ENSAIO066A0000001', '12345678900'),
  ('ENSAIO066B0000002', '12345678901')
on conflict (chassi) do update set renavam = excluded.renavam;

do $$
declare
  v_admin    uuid;
  v_vend     uuid;
  v_r        text;
  v_atu      timestamptz;
  v_atu2     timestamptz;
begin
  -- coluna gerada
  perform ensaio_066.ok('D1 renavam_valido gerado (true/false)',
    (select array_agg(renavam_valido order by chassi) from public.veiculo_renavam where chassi like 'ENSAIO066%')
      = array[true, false], '');

  -- trigger atualizado_em
  update public.veiculo_renavam set atualizado_em = now() - interval '1 day' where chassi = 'ENSAIO066A0000001';
  select atualizado_em into v_atu from public.veiculo_renavam where chassi = 'ENSAIO066A0000001';
  -- o update acima tenta mexer só em atualizado_em (renavam igual): o trigger mantém o antigo
  perform ensaio_066.ok('D2 update sem mudar o renavam não mexe em atualizado_em',
    v_atu = now(), v_atu::text);
  update public.veiculo_renavam set renavam = '12345678900', visto_em = now() where chassi = 'ENSAIO066A0000001';
  select atualizado_em into v_atu2 from public.veiculo_renavam where chassi = 'ENSAIO066A0000001';
  perform ensaio_066.ok('D3 mesmo renavam + visto_em: atualizado_em igual', v_atu2 = v_atu, '');
  -- D4 precisa partir de um atualizado_em ANTIGO (senão "= now()" já era verdade antes do update):
  -- desliga o trigger só para envelhecer o valor, religa e então muda o RENAVAM.
  alter table public.veiculo_renavam disable trigger veiculo_renavam_atualizado;
  update public.veiculo_renavam set atualizado_em = now() - interval '1 day' where chassi = 'ENSAIO066A0000001';
  alter table public.veiculo_renavam enable trigger veiculo_renavam_atualizado;
  select atualizado_em into v_atu from public.veiculo_renavam where chassi = 'ENSAIO066A0000001';
  perform ensaio_066.ok('D4a atualizado_em envelhecido antes do teste', v_atu = now() - interval '1 day', v_atu::text);
  update public.veiculo_renavam set renavam = '123456789' where chassi = 'ENSAIO066A0000001';
  select atualizado_em into v_atu2 from public.veiculo_renavam where chassi = 'ENSAIO066A0000001';
  perform ensaio_066.ok('D4 renavam mudou: trigger levou atualizado_em de now()-1 dia para now()',
    v_atu2 = now() and v_atu2 > v_atu
    and (select renavam_valido from public.veiculo_renavam where chassi = 'ENSAIO066A0000001'), v_atu2::text);

  -- authenticated SEM perfil (uuid aleatório): 0 linhas e não grava
  v_r := ensaio_066.ler_como('authenticated', gen_random_uuid());
  perform ensaio_066.ok_como('D5 authenticated sem perfil lê 0 linhas', v_r, '0');
  v_r := ensaio_066.gravar_como('authenticated', gen_random_uuid());
  perform ensaio_066.ok_como('D6 authenticated sem perfil não grava', v_r, 'ERRO 42501');

  -- vendedor real (perfil ativo não admin)
  select user_id into v_vend from public.perfis where ativo and papel <> 'admin' limit 1;
  if v_vend is null then
    perform ensaio_066.reg('D7 vendedor real lê 0 linhas', 'INFO', 'nenhum perfil ativo não admin cadastrado; D5 cobre o caso');
  else
    v_r := ensaio_066.ler_como('authenticated', v_vend);
    perform ensaio_066.ok_como('D7 vendedor real lê 0 linhas', v_r, '0');
  end if;

  -- admin real
  select user_id into v_admin from public.perfis where ativo and papel = 'admin' limit 1;
  if v_admin is null then
    perform ensaio_066.reg('D8 admin lê', 'ATENÇÃO', 'nenhum perfil admin ativo: ninguém leria a tabela');
  else
    v_r := ensaio_066.ler_como('authenticated', v_admin, $f$chassi like 'ENSAIO066%'$f$);
    perform ensaio_066.ok_como('D8 admin lê os 2 carros de ensaio', v_r, '2');
    v_r := ensaio_066.ler_como('authenticated', v_admin);
    perform ensaio_066.ok_como('D9 admin vê tudo (= postgres)',
      v_r, (select count(*) from public.veiculo_renavam)::text);
    v_r := ensaio_066.gravar_como('authenticated', v_admin);
    perform ensaio_066.ok_como('D10 nem o admin grava pelo app (só o sync/service_role)', v_r, 'ERRO 42501');
  end if;

  -- anon
  v_r := ensaio_066.ler_como('anon', null);
  perform ensaio_066.ok_como('D11 anon sem acesso', v_r, 'ERRO 42501');

  -- cerebro_leitor
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    -- SET (não MEMBER): o postgres pode ser MEMBER sem poder fazer SET ROLE (PG16+).
    if pg_has_role(current_user, 'cerebro_leitor', 'SET') then
      v_r := ensaio_066.ler_como('cerebro_leitor', null);
      perform ensaio_066.ok_como('D12 cerebro_leitor sem acesso', v_r, 'ERRO 42501');
    else
      perform ensaio_066.reg('D12 cerebro_leitor', 'INFO',
        'postgres não pode fazer SET ROLE cerebro_leitor; coberto por C8/C9');
    end if;
  end if;

  -- service_role grava (como o sync)
  v_r := ensaio_066.gravar_como('service_role', null);
  perform ensaio_066.ok_como('D13 service_role grava', v_r, 'gravou');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- E. TRAVAS DA 059 SOBRE A TABELA NOVA (para aplicar a 059 depois sem abortar)
-- ═════════════════════════════════════════════════════════════════════════════
do $$
begin
  perform ensaio_066.ok('E1 (059 §5.1) sem policy antiga/aberta',
    not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam'
                 and (policyname in ('authenticated_all_access', 'authenticated_read_sync_log',
                                     'authenticated_read_markup_piloto_debug', 'authenticated_select')
                      or qual = '(( SELECT auth.uid() AS uid) IS NOT NULL)'
                      or with_check = '(( SELECT auth.uid() AS uid) IS NOT NULL)'
                      or 'public' = any (roles))), '');
  perform ensaio_066.ok('E2 (059 §5.5) anon/PUBLIC sem grant na tabela',
    not exists (select 1 from pg_class c cross join lateral aclexplode(c.relacl) a
                 where c.oid = 'public.veiculo_renavam'::regclass and a.grantee in (0, 'anon'::regrole)), '');
  perform ensaio_066.ok('E3 (059 §5.6) authenticated sem TRUNCATE',
    not has_table_privilege('authenticated', 'public.veiculo_renavam', 'TRUNCATE'), '');
  perform ensaio_066.ok('E4 policy tem o nome que a 059 recria (perfil_select)',
    exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'veiculo_renavam'
             and policyname = 'perfil_select'), '');
  perform ensaio_066.ok('E5 veiculos e veiculos_atual sem coluna renavam (vendedor não vê)',
    not exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name in ('veiculos', 'veiculos_atual') and column_name = 'renavam'), '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA ROLLBACK 066 (1)
-- Navesa Mesa — ROLLBACK da 066 (RENAVAM só admin)
--
-- Remove a tabela veiculo_renavam (com policy e trigger) e as duas funções da 066.
-- PERDE os RENAVAMs gravados: o próximo sync (depois de reaplicar a 066) regrava os do estoque
-- atual; os de carros que já saíram só voltam se o sync fizer carga histórica.
-- Antes: tirar a coluna RENAVAM do front e o passo do sync (ou deixar o passo NÃO fatal).
--
-- FRONT REVERTIDO: relatório salvo que tenha a coluna "renavam" deixa de ABRIR num front sem ela
-- (lerDefinicao, src/lib/relatorios/definicao.ts: coluna de catálogo desconhecida = erro "não existe
-- mais no catálogo"). Antes de reverter o front, tirar a coluna Renavam desses relatórios (Editar
-- colunas) ou limpar a definição no banco; reverter só o banco (este rollback) não tem esse efeito.
--
-- IDEMPOTENTE. APLICAÇÃO: SQL Editor, o arquivo inteiro.

set local lock_timeout = '5s';

drop table if exists public.veiculo_renavam;                       -- leva policy e trigger
drop function if exists public.veiculo_renavam_toca_atualizado();
drop function if exists public.renavam_dv_confere(text);

do $$
begin
  if to_regclass('public.veiculo_renavam') is not null
     or to_regprocedure('public.renavam_dv_confere(text)') is not null
     or to_regprocedure('public.veiculo_renavam_toca_atualizado()') is not null then
    raise exception '066 rollback: sobrou objeto da 066';
  end if;
end
$$;
-- FIM CÓPIA ROLLBACK 066 (1)
-- ═════════════════════════════════════════════════════════════════════════════

-- ═════════════════════════════════════════════════════════════════════════════
-- INÍCIO CÓPIA ROLLBACK 066 (2)
-- Navesa Mesa — ROLLBACK da 066 (RENAVAM só admin)
--
-- Remove a tabela veiculo_renavam (com policy e trigger) e as duas funções da 066.
-- PERDE os RENAVAMs gravados: o próximo sync (depois de reaplicar a 066) regrava os do estoque
-- atual; os de carros que já saíram só voltam se o sync fizer carga histórica.
-- Antes: tirar a coluna RENAVAM do front e o passo do sync (ou deixar o passo NÃO fatal).
--
-- FRONT REVERTIDO: relatório salvo que tenha a coluna "renavam" deixa de ABRIR num front sem ela
-- (lerDefinicao, src/lib/relatorios/definicao.ts: coluna de catálogo desconhecida = erro "não existe
-- mais no catálogo"). Antes de reverter o front, tirar a coluna Renavam desses relatórios (Editar
-- colunas) ou limpar a definição no banco; reverter só o banco (este rollback) não tem esse efeito.
--
-- IDEMPOTENTE. APLICAÇÃO: SQL Editor, o arquivo inteiro.

set local lock_timeout = '5s';

drop table if exists public.veiculo_renavam;                       -- leva policy e trigger
drop function if exists public.veiculo_renavam_toca_atualizado();
drop function if exists public.renavam_dv_confere(text);

do $$
begin
  if to_regclass('public.veiculo_renavam') is not null
     or to_regprocedure('public.renavam_dv_confere(text)') is not null
     or to_regprocedure('public.veiculo_renavam_toca_atualizado()') is not null then
    raise exception '066 rollback: sobrou objeto da 066';
  end if;
end
$$;
-- FIM CÓPIA ROLLBACK 066 (2)
-- ═════════════════════════════════════════════════════════════════════════════

-- ═════════════════════════════════════════════════════════════════════════════
-- R. DEPOIS DO ROLLBACK 2x
-- ═════════════════════════════════════════════════════════════════════════════
do $$
begin
  perform ensaio_066.ok('R1 tabela removida', to_regclass('public.veiculo_renavam') is null, '');
  perform ensaio_066.ok('R2 funções removidas',
    to_regprocedure('public.renavam_dv_confere(text)') is null
    and to_regprocedure('public.veiculo_renavam_toca_atualizado()') is null, '');
  perform ensaio_066.ok('R3 nenhuma policy órfã',
    not exists (select 1 from pg_policies where tablename = 'veiculo_renavam'), '');
end
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- K. RELATÓRIO + ROLLBACK
-- ═════════════════════════════════════════════════════════════════════════════
-- A exceção abaixo é PROPOSITAL: mostra o relatório e desfaz TUDO.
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
    from ensaio_066.resultado;
  select string_agg(format('[%s] %s — %s', status, teste, detalhe), E'\n' order by n)
    into v_rel from ensaio_066.resultado;
  raise exception using
    message = format(E'ENSAIO 066 — RESULTADO: %s PASSOU, %s FALHOU, %s ATENÇÃO (tudo desfeito, nada gravado)\n%s',
                     v_passou, v_falhou, v_atencao, v_rel),
    hint = 'Erro proposital: é o rollback do ensaio. Só aplique a 066 com 0 FALHOU.';
end
$$;
