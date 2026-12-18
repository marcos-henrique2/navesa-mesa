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
