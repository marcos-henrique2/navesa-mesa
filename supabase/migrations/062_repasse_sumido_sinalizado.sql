-- Navesa Mesa — 062: Sumido é sinalizado, nunca apagado
--
-- REGRA (Marcos, 15/12/2026 — GLOSSARY.md, "Sumido"; docs/adr/0001-sumido-nunca-apagado-automaticamente.md):
-- o veículo que estava Publicado no Auto Avaliar e saiu do arquivo sem registro de venda nunca é
-- apagado sozinho nem em lote. Só fica sinalizado para conferência.
--
-- ANTES: o painel "Saíram do Auto Avaliar" (SumidosDoArquivoPainel.tsx) tinha "Remover" em lote,
-- que fazia DELETE físico em `repasses` e levava `repasse_gastos`, `repasse_documentos`,
-- `repasse_fotos` e `repasse_interessados` por ON DELETE CASCADE (008:61,75,91; 016:18). Foi assim que a PRD2189
-- sumiu do banco em agosto/2026.
--
-- AGORA: a ação do painel grava `repasses.sumido_em` (instante em que alguém sinalizou o carro
-- como Sumido). NULL = não é Sumido. O /repasses mostra o sinal para conferência e o "Conferido"
-- volta a coluna para NULL. A remoção em lote do /repasses filtra `sumido_em IS NULL`, então um
-- Sumido só sai do banco pela remoção unitária, com confirmação.
--
-- ADITIVO PURO: uma coluna nullable sem default (nenhuma linha existente muda) e um índice
-- parcial. Nenhuma função, trigger, constraint ou policy alterada.
--
-- IDEMPOTENTE (ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS). APLICAÇÃO: SQL Editor, o
-- arquivo inteiro, ANTES de publicar o front desta mudança (o front lê e filtra a coluna).
-- Rollback: supabase/rollback/062_rollback.sql.

do $$
begin
  if to_regclass('public.repasses') is null then
    raise exception '062 ABORTADA: repasses não existe';
  end if;
end $$;

alter table public.repasses
  add column if not exists sumido_em timestamptz;

comment on column public.repasses.sumido_em is
  'Sumido (GLOSSARY.md): instante em que o repasse foi sinalizado por ter saído do arquivo do '
  'Auto Avaliar sem registro de venda. NULL = não é Sumido. Só sinaliza para conferência: '
  'Sumido nunca é apagado automaticamente nem em lote (062, ADR 0001).';

-- O /repasses conta e filtra os Sumidos; quase toda linha tem NULL, então o índice parcial é
-- minúsculo.
create index if not exists idx_repasses_sumido_em
  on public.repasses (sumido_em)
  where sumido_em is not null;
