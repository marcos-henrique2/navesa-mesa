-- Navesa Mesa — 058: acesso por perfil, FASE 1 (fundação)
--
-- Base: docs/arquitetura/acesso-por-perfil.md (Aria, 10/12/2026), §2, §3.2, §6 e §7,
-- com as decisões D1–D11 do Marcos (§11).
--
-- O QUE CRIA
--   Tabela   perfis (papel admin|vendedor, vendedor_codigo, cod_empresas int[], ativo)
--   Helpers  auth_papel() · auth_is_admin() · auth_lojas() · auth_vendedor_codigo()
--            auth_chassis_visiveis() · auth_placas_visiveis() · estoque_snapshot_atual_id()
--            auth_exigir_admin()  (guarda: levanta 42501 se quem chama não é admin)
--   Admin    admin_salvar_perfil(email, papel, nome, vendedor_codigo, cod_empresas)
--            admin_definir_ativo(email, ativo)
--   Trigger  perfis → auth.users.raw_app_meta_data.papel (espelho para o proxy do Next)
--   Seed     o ÚNICO usuário de auth.users vira admin ativo (ver PREMISSA abaixo)
--
-- É INÓCUA: nenhuma policy existente é tocada. `authenticated_all_access` continua valendo
-- em todas as tabelas; nenhuma view muda. O único efeito visível fora das objetos novos é
-- `app_metadata.papel = 'admin'` no usuário do Marcos (o proxy atual não lê isso).
--
-- PREMISSA DO SEED (conferida em 10/12/2026, só leitura): auth.users tem exatamente 1
-- usuário (o Marcos). A migration NÃO guarda e-mail em claro: ela pega esse único usuário.
--   • Já existe admin ativo em perfis  → não faz nada (idempotente).
--   • Exatamente 1 usuário em auth.users → ele vira admin.
--   • 0 ou 2+ usuários e nenhum admin   → ABORTA a migration inteira (nada fica criado).
--     Nesse caso: comente a seção 6 e a 7, aplique, e rode no SQL Editor
--       select public.admin_salvar_perfil('<seu e-mail>', 'admin', 'Marcos');
--     depois descomente e rode de novo (idempotente) para a verificação final.
--
-- DECISÕES (doc §11): D1 vendedor fixo a 1 loja (o modelo aceita várias; o check exige
-- pelo menos 1) · D2 vendas por vendedor_codigo, sem filtro de loja · D3 vendedor_recebeu
-- não dá visibilidade · D11 (revista 11/12/2026) DOIS admins com acesso total: aplique a 058
-- com 1 usuário só, crie a 2ª conta no Dashboard e rode admin_salvar_perfil(..., 'admin', ...);
-- a função continua impedindo desativar/rebaixar o ÚLTIMO admin ativo.
--
-- SEGURANÇA DOS HELPERS
--   language sql/plpgsql · stable · SECURITY DEFINER · set search_path = '' · sem parâmetro.
--   Só leem a linha do próprio auth.uid() ou derivam dela. FALHA FECHADA: sem perfil ou
--   ativo=false → null / false / '{}'. Dono = postgres (dono das tabelas, BYPASSRLS), então
--   ler `perfis` dentro do helper não recursa no RLS de `perfis`.
--   Nas policies (059) SEMPRE no formato `(select public.fn())` → InitPlan, 1x por consulta;
--   com array, cast explícito: `col = any ((select public.auth_lojas())::integer[])` (sem o
--   cast o parser lê ANY(subquery) e dá 42883 "integer = integer[]").
--
-- IDEMPOTENTE: create ... if not exists / create or replace / drop ... if exists.
-- APLICAÇÃO: o Marcos cola no SQL Editor (roda tudo numa transação).
--
-- ROLLBACK: supabase/rollback/058_rollback.sql (só depois do 059_rollback, se a 059 já
-- tiver sido aplicada: a view veiculos_atual da 059 depende de estoque_snapshot_atual_id).


-- ═════════════════════════════════════════════════════════════════════════════
-- 0. TRAVA DE TRANSAÇÃO ÚNICA
-- ═════════════════════════════════════════════════════════════════════════════
-- O seed e a verificação final só desfazem o resto se tudo estiver numa transação. Se o
-- editor rodasse instrução por instrução, a configuração LOCAL abaixo some no commit da 1ª
-- instrução, a conferência falha e nada além dela roda.
select set_config('navesa.m058_txid', txid_current()::text, true);

do $$
begin
  if coalesce(current_setting('navesa.m058_txid', true), '') <> txid_current()::text then
    raise exception '058 ABORTADA: o script não está rodando como uma transação única (rode o arquivo inteiro de uma vez)';
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. TABELA perfis
-- ═════════════════════════════════════════════════════════════════════════════

create table if not exists public.perfis (
  user_id          uuid        primary key references auth.users(id) on delete cascade,
  papel            text        not null,
  nome             text        not null,
  vendedor_codigo  text,
  cod_empresas     integer[]   not null default '{}',
  ativo            boolean     not null default true,
  criado_em        timestamptz not null default now(),
  criado_por       uuid,
  atualizado_em    timestamptz not null default now(),
  atualizado_por   uuid,
  -- check em vez de enum: acrescentar 'gerente'/'diretor' depois é só trocar o check
  constraint perfis_papel_valido      check (papel in ('admin', 'vendedor')),
  constraint perfis_nome_preenchido   check (length(btrim(nome)) > 0),
  constraint perfis_lojas_sem_nulo    check (array_position(cod_empresas, null) is null),
  -- vendedor precisa do código do NBS (vendas.vendedor_codigo) e de pelo menos 1 loja (D1)
  constraint perfis_vendedor_completo check (
    papel <> 'vendedor'
    or (vendedor_codigo is not null and length(btrim(vendedor_codigo)) > 0
        and cardinality(cod_empresas) >= 1)
  )
);

comment on table public.perfis is
  'Papel e escopo de cada usuário do app (058). Fonte da verdade do RLS (helpers auth_*). '
  'Escrita só via admin_salvar_perfil/admin_definir_ativo. Espelho do papel em '
  'auth.users.raw_app_meta_data.papel (trigger) para o proxy do Next.';
comment on column public.perfis.vendedor_codigo is
  'Login do vendedor no NBS = vendas.vendedor_codigo (global ao grupo, 1:1 com CPF; doc §2.3).';
comment on column public.perfis.cod_empresas is
  'Lojas (cod_empresa) cujo estoque o vendedor vê. D1: uso real = 1 loja; o modelo aceita várias.';

alter table public.perfis enable row level security;

-- Leitura: a própria linha; admin lê todas. Nenhuma policy de escrita (só via funções admin).
-- (a policy é criada depois dos helpers, seção 3)

revoke all on table public.perfis from public, anon;
revoke insert, update, delete, truncate on table public.perfis from authenticated;
grant select on table public.perfis to authenticated;
grant all on table public.perfis to service_role;


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. HELPERS (SECURITY DEFINER, sem parâmetro, falha fechada)
-- ═════════════════════════════════════════════════════════════════════════════

create or replace function public.auth_papel()
returns text
language sql stable security definer
set search_path = ''
as $$
  select p.papel
    from public.perfis p
   where p.user_id = auth.uid()
     and p.ativo
$$;

create or replace function public.auth_is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(public.auth_papel() = 'admin', false)
$$;

create or replace function public.auth_lojas()
returns integer[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select p.cod_empresas from public.perfis p where p.user_id = auth.uid() and p.ativo),
    '{}'::integer[]
  )
$$;

create or replace function public.auth_vendedor_codigo()
returns text
language sql stable security definer
set search_path = ''
as $$
  select p.vendedor_codigo
    from public.perfis p
   where p.user_id = auth.uid()
     and p.ativo
$$;

-- Snapshot de estoque "atual" = o mais recente que TEM linhas em veiculos, calculado SEM
-- RLS (risco R2 do doc). Antes isso era um subselect dentro da view veiculos_atual e, sob
-- RLS por loja, ficaria "o último snapshot com linhas VISÍVEIS" — um vendedor cuja loja veio
-- vazia veria um snapshot velho como se fosse o atual. A 059 troca a view para usar isto.
create or replace function public.estoque_snapshot_atual_id()
returns bigint
language sql stable security definer
set search_path = ''
as $$
  select s.id
    from public.estoque_snapshots s
   where exists (select 1 from public.veiculos x where x.snapshot_id = s.id)
   order by s.id desc
   limit 1
$$;

-- Chassis que o usuário pode ver nas tabelas "por chassi" (cautelar, fipe_batch, preco_alvo,
-- reprecificacao_sugerida, veiculos_flags, veiculos_origem_cache):
--   estoque ATUAL das lojas do perfil  ∪  chassis das vendas em que ele é o vendedor (D2).
-- Admin não precisa (as policies fazem curto-circuito em auth_is_admin()); devolve '{}'.
create or replace function public.auth_chassis_visiveis()
returns text[]
language sql stable security definer
set search_path = ''
as $$
  select case
    when (select public.auth_is_admin()) then '{}'::text[]
    else coalesce((
      select array_agg(distinct c.chassi)
        from (
          select v.chassi
            from public.veiculos v
           where v.snapshot_id = (select public.estoque_snapshot_atual_id())
             and v.cod_empresa = any ((select public.auth_lojas())::integer[])
          union
          select vd.chassi
            from public.vendas vd
           where vd.vendedor_codigo = (select public.auth_vendedor_codigo())
        ) c
       where c.chassi is not null
    ), '{}'::text[])
  end
$$;

-- Placas (normalizadas: maiúsculas, só A-Z0-9 — mesma expressão de idx_vendas_placa_norm)
-- das vendas em que o usuário é o vendedor. Usado por custos_detalhados, que não tem
-- chassi nem cod_empresa.
create or replace function public.auth_placas_visiveis()
returns text[]
language sql stable security definer
set search_path = ''
as $$
  select case
    when (select public.auth_is_admin()) then '{}'::text[]
    else coalesce((
      select array_agg(distinct regexp_replace(upper(vd.placa), '[^A-Z0-9]', '', 'g'))
        from public.vendas vd
       where vd.vendedor_codigo = (select public.auth_vendedor_codigo())
         and vd.placa is not null
    ), '{}'::text[])
  end
$$;

-- Guarda para funções/RPCs restritas ao admin. Passa quando:
--   • o usuário logado (JWT) tem perfil admin ativo; ou
--   • a chamada vem com JWT de service_role (sync NBS, scripts); ou
--   • é o SQL Editor/conexão direta como postgres SEM JWT de usuário (manutenção do Marcos).
-- No ensaio, `set local role authenticated` + jwt.claims com `sub` faz auth.uid() não ser
-- nulo, então a exceção do SQL Editor NÃO se aplica ao usuário impersonado.
create or replace function public.auth_exigir_admin()
returns void
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if public.auth_is_admin() then
    return;
  end if;
  if coalesce(v_claims ->> 'role', '') = 'service_role' then
    return;
  end if;
  if auth.uid() is null and session_user::text in ('postgres', 'supabase_admin') then
    return;
  end if;
  raise exception 'sem permissão: ação restrita ao administrador'
    using errcode = '42501';
end;
$$;

-- Permissões: nada para public/anon; authenticated executa (as policies chamam como
-- authenticated); service_role por garantia.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.auth_papel()',
    'public.auth_is_admin()',
    'public.auth_lojas()',
    'public.auth_vendedor_codigo()',
    'public.auth_chassis_visiveis()',
    'public.auth_placas_visiveis()',
    'public.estoque_snapshot_atual_id()',
    'public.auth_exigir_admin()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  -- A view veiculos_atual (059) chama estoque_snapshot_atual_id() como o INVOKER; o cérebro
  -- (051) lê a view como cerebro_leitor, então precisa de EXECUTE. Só nessa função.
  if exists (select 1 from pg_roles where rolname = 'cerebro_leitor') then
    execute 'grant execute on function public.estoque_snapshot_atual_id() to cerebro_leitor';
  else
    raise notice '058: role cerebro_leitor não existe — grant do cérebro ignorado';
  end if;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 3. POLICY de perfis (depende dos helpers)
-- ═════════════════════════════════════════════════════════════════════════════

drop policy if exists perfis_select on public.perfis;
create policy perfis_select on public.perfis
  for select to authenticated
  using ( user_id = (select auth.uid()) or (select public.auth_is_admin()) );


-- ═════════════════════════════════════════════════════════════════════════════
-- 4. TRIGGERS de perfis: atualizado_em + espelho do papel em auth.users
-- ═════════════════════════════════════════════════════════════════════════════

create or replace function public.perfis_trg_atualizado_em()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.atualizado_em := now();
  return new;
end;
$$;

drop trigger if exists perfis_atualizado_em on public.perfis;
create trigger perfis_atualizado_em
  before update on public.perfis
  for each row execute function public.perfis_trg_atualizado_em();

-- Espelho para o proxy (doc §5.1): app_metadata.papel = papel se ativo; sem a chave se
-- inativo ou apagado (o proxy é falha fechada: sem papel = sem acesso).
-- Um ponto de escrita só: quem muda perfis não precisa lembrar do app_metadata.
create or replace function public.perfis_trg_espelha_app_metadata()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update auth.users u
       set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) - 'papel'
     where u.id = old.user_id;
    return old;
  end if;

  update auth.users u
     set raw_app_meta_data = case
           when new.ativo then coalesce(u.raw_app_meta_data, '{}'::jsonb)
                               || jsonb_build_object('papel', new.papel)
           else coalesce(u.raw_app_meta_data, '{}'::jsonb) - 'papel'
         end
   where u.id = new.user_id;
  return new;
end;
$$;

drop trigger if exists perfis_espelha_app_metadata on public.perfis;
create trigger perfis_espelha_app_metadata
  after insert or update of papel, ativo or delete on public.perfis
  for each row execute function public.perfis_trg_espelha_app_metadata();

revoke all on function public.perfis_trg_atualizado_em() from public, anon, authenticated;
revoke all on function public.perfis_trg_espelha_app_metadata() from public, anon, authenticated;


-- ═════════════════════════════════════════════════════════════════════════════
-- 5. FUNÇÕES ADMIN (D9: piloto com conta criada no Dashboard + esta função)
-- ═════════════════════════════════════════════════════════════════════════════
-- Uso no SQL Editor (o Marcos, sem JWT, passa na guarda):
--   select public.admin_salvar_perfil('<e-mail da conta>', 'vendedor', '<Nome>', '<COD_NBS>', array[71]);
--   select public.admin_definir_ativo('<e-mail da conta>', false);   -- desativa
-- Também chamável via RPC pelo app quando existir a tela de usuários (guarda = admin).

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

-- Desativar = perfis.ativo=false (o RLS corta os dados na PRÓXIMA consulta) + banned_until
-- em auth.users (bloqueia login e refresh de token). Reativar desfaz os dois.
create or replace function public.admin_definir_ativo(p_email text, p_ativo boolean)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user_id     uuid;
  v_atual       public.perfis%rowtype;
  v_outros_adm  integer;
begin
  perform public.auth_exigir_admin();

  if p_ativo is null then
    raise exception 'p_ativo é obrigatório (true/false)';
  end if;

  select u.id into v_user_id
    from auth.users u
   where lower(u.email) = lower(btrim(coalesce(p_email, '')))
     and u.deleted_at is null;
  if v_user_id is null then
    raise exception 'nenhuma conta com esse e-mail em auth.users';
  end if;

  select * into v_atual from public.perfis where user_id = v_user_id;
  if not found then
    raise exception 'essa conta não tem perfil; use admin_salvar_perfil primeiro';
  end if;

  if not p_ativo and v_atual.papel = 'admin' and v_atual.ativo then
    select count(*) into v_outros_adm
      from public.perfis where papel = 'admin' and ativo and user_id <> v_user_id;
    if v_outros_adm = 0 then
      raise exception 'não é possível desativar o último admin ativo';
    end if;
  end if;

  update public.perfis
     set ativo = p_ativo, atualizado_por = auth.uid()
   where user_id = v_user_id;

  update auth.users
     set banned_until = case when p_ativo then null else now() + interval '100 years' end
   where id = v_user_id;

  return jsonb_build_object('user_id', v_user_id, 'ativo', p_ativo);
end;
$$;

revoke all on function public.admin_salvar_perfil(text, text, text, text, integer[]) from public, anon;
grant execute on function public.admin_salvar_perfil(text, text, text, text, integer[]) to authenticated, service_role;
revoke all on function public.admin_definir_ativo(text, boolean) from public, anon;
grant execute on function public.admin_definir_ativo(text, boolean) to authenticated, service_role;


-- ═════════════════════════════════════════════════════════════════════════════
-- 6. SEED: o único usuário existente vira admin (sem e-mail no arquivo)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_n     integer;
  v_id    uuid;
  v_nome  text;
begin
  if exists (select 1 from public.perfis where papel = 'admin' and ativo) then
    raise notice '058: já existe admin ativo em perfis — seed ignorado';
    return;
  end if;

  select count(*) into v_n from auth.users where deleted_at is null;
  if v_n <> 1 then
    raise exception
      '058 ABORTADA: esperado exatamente 1 usuário em auth.users para virar admin; há %. '
      'Veja o cabeçalho da migration (cadastrar o admin com admin_salvar_perfil).', v_n;
  end if;

  select u.id,
         coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                  'Marcos')
    into v_id, v_nome
    from auth.users u
   where u.deleted_at is null;

  insert into public.perfis (user_id, papel, nome, ativo)
  values (v_id, 'admin', v_nome, true)
  on conflict (user_id) do update
     set papel = 'admin', ativo = true;   -- trigger espelha app_metadata.papel = 'admin'

  raise notice '058: admin cadastrado (user_id %)', v_id;
end
$$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 7. VERIFICAÇÃO FINAL (aborta tudo se falhar)
-- ═════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_admins integer;
  v_espelho integer;
  v_pol integer;
begin
  select count(*) into v_admins from public.perfis where papel = 'admin' and ativo;
  if v_admins < 1 then
    raise exception '058: nenhum admin ativo em perfis';
  end if;

  select count(*) into v_espelho
    from public.perfis p join auth.users u on u.id = p.user_id
   where p.papel = 'admin' and p.ativo
     and u.raw_app_meta_data ->> 'papel' = 'admin';
  if v_espelho <> v_admins then
    raise exception '058: app_metadata.papel não espelhou para todos os admins (% de %)', v_espelho, v_admins;
  end if;

  -- inócua: a 058 não pode ter mexido nas policies antigas
  select count(*) into v_pol from pg_policies
   where schemaname = 'public' and policyname = 'authenticated_all_access';
  if v_pol = 0 then
    raise exception '058: authenticated_all_access sumiu — isso é papel da 059, não da 058';
  end if;

  raise notice '058 OK: % admin(s) ativo(s); policies antigas intactas (% authenticated_all_access)', v_admins, v_pol;
end
$$;

-- Conferência manual (opcional):
--   select user_id, papel, nome, ativo from public.perfis;
--   select raw_app_meta_data from auth.users;      -- deve ter "papel": "admin"
