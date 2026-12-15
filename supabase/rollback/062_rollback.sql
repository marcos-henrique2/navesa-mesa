-- Navesa Mesa — ROLLBACK da 062 (Sumido sinalizado)
--
-- Remove o índice e a coluna `repasses.sumido_em`. Perde os sinais de Sumido gravados (não apaga
-- nenhum repasse). Volte o front para antes desta mudança ANTES de rodar: o front lê e filtra a
-- coluna e quebra sem ela.
--
-- IDEMPOTENTE. APLICAÇÃO: SQL Editor, o arquivo inteiro.

drop index if exists public.idx_repasses_sumido_em;
alter table public.repasses drop column if exists sumido_em;
