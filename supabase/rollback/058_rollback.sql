-- Navesa Mesa — ROLLBACK da 058 (acesso por perfil, fase 1)
--
-- ANTES DE TUDO: reverter o deploy do app que lê o papel (proxy por papel, /sem-acesso,
-- exigirPapel). Sem `perfis` e sem `app_metadata.papel`, o proxy falha fechado e manda
-- TODO MUNDO, inclusive o Marcos, para /sem-acesso; e `rpc("auth_papel")` passa a dar erro.
--
-- ORDEM: se a 059 estiver aplicada, rode ANTES supabase/rollback/059_rollback.sql
-- (a view veiculos_atual e as policies da 059 dependem dos helpers daqui). Este arquivo
-- aborta sozinho se ainda houver policy perfil_* fora de `perfis`.
--
-- Remove: funções admin, helpers, triggers, tabela perfis e a chave `papel` de
-- auth.users.raw_app_meta_data (o resto do app_metadata fica como estava).
-- IDEMPOTENTE. APLICAÇÃO: SQL Editor, o arquivo inteiro.

do $$
begin
  if exists (select 1 from pg_policies
              where schemaname = 'public' and policyname like 'perfil\_%' and tablename <> 'perfis') then
    raise exception '058_rollback ABORTADO: a 059 ainda está aplicada — rode 059_rollback.sql primeiro';
  end if;
end
$$;

-- tira o espelho do papel antes de apagar a tabela (o trigger de DELETE faria isso, mas
-- o drop table não dispara trigger de linha)
update auth.users
   set raw_app_meta_data = raw_app_meta_data - 'papel'
 where raw_app_meta_data ? 'papel';

-- usuários desativados pela admin_definir_ativo ficaram com banned_until; não é desfeito
-- aqui de propósito (desbanir no Dashboard se for o caso).

drop function if exists public.admin_salvar_perfil(text, text, text, text, integer[]);
drop function if exists public.admin_definir_ativo(text, boolean);

drop table if exists public.perfis;   -- leva policy e triggers junto

drop function if exists public.perfis_trg_espelha_app_metadata();
drop function if exists public.perfis_trg_atualizado_em();
drop function if exists public.auth_exigir_admin();
drop function if exists public.auth_chassis_visiveis();
drop function if exists public.auth_placas_visiveis();
drop function if exists public.estoque_snapshot_atual_id();
drop function if exists public.auth_vendedor_codigo();
drop function if exists public.auth_lojas();
drop function if exists public.auth_is_admin();
drop function if exists public.auth_papel();
