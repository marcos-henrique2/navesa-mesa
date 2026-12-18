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
