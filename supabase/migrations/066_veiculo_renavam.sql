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
