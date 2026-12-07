"use client";

import { useCallback, useState } from "react";
import { useInventory } from "@/lib/store/inventory";
import {
  runFipeBatch,
  batchIdadeHoras,
  clearBatch,
  contarFipeConfirmada,
  type BatchProgress,
} from "@/lib/fipe/batch";
import { clearFipeLocalCache } from "@/lib/fipe/service";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";

/**
 * Estado + ações do batch FIPE do estoque (antes era o card FipeBatchRunner;
 * desde 07/12/2026 vira chip "Saúde dos dados" + itens do menu ⋯ em /veiculos).
 * Lógica idêntica à do card antigo — só separada da apresentação.
 */
export function useFipeBatchAcoes() {
  const { veiculos } = useInventory();
  const batch = useFipeBatch();
  const [rodando, setRodando] = useState(false);
  const [progresso, setProgresso] = useState<BatchProgress | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  /**
   * Roda o batch. `forcarRebusca` descarta o cache local de chamadas da API antes.
   *
   * O caminho normal NÃO limpa o cache: com as chaves por referência o valor de um
   * mês fechado é imutável — re-buscar devolve número idêntico, e limpar só
   * custaria milhares de requisições contra uma API gratuita (risco de 429).
   */
  const rodar = useCallback(async (forcarRebusca = false) => {
    setRodando(true);
    setErro(null);
    setProgresso(null);
    try {
      if (forcarRebusca) clearFipeLocalCache();
      const r = await runFipeBatch(veiculos, (p) => setProgresso(p));
      // Persistência que falha em silêncio vira erro visível.
      if (r.persistenciaErro) setErro(r.persistenciaErro);
    } catch (err) {
      setErro(err instanceof Error ? err.message : String(err));
    } finally {
      setRodando(false);
    }
  }, [veiculos]);

  /** Escape hatch: descarta o cache local e re-busca tudo (pede confirmação). */
  const forcarRebusca = useCallback(() => {
    if (
      !confirm(
        "Descartar o cache local da FIPE e buscar tudo de novo?\n\n" +
          "Use só se desconfiar que algum preço veio corrompido da API. " +
          "A busca refaz marcas, modelos, anos e valores do zero e leva alguns minutos.",
      )
    )
      return;
    void rodar(true);
  }, [rodar]);

  /** Limpa a tabela `fipe_batch` + cache em memória (não o cache de chamadas da API). */
  const limpar = useCallback(() => {
    if (!confirm("Limpar os preços FIPE salvos? Você vai precisar rodar de novo.")) return;
    clearBatch();
    setProgresso(null);
  }, []);

  // Cobertura conta só match CONFIRMADO.
  const confirmados = contarFipeConfirmada(batch);
  const naoConfirmados = batch ? Object.keys(batch.items).length - confirmados : 0;
  // Erros que NÃO produziram linha (os gravados-mas-não-confiáveis já estão em naoConfirmados).
  const semMatch = batch ? batch.erros.filter((e) => !batch.items[e.chassi]).length : 0;
  const emRevisao = batch ? batch.erros.filter((e) => e.motivo === "revisao-recomendada").length : 0;

  const idadeHoras = batchIdadeHoras();
  const idadeLabel =
    idadeHoras == null
      ? null
      : idadeHoras < 1
        ? "agora há pouco"
        : idadeHoras < 24
          ? `há ${Math.floor(idadeHoras)}h`
          : `há ${Math.floor(idadeHoras / 24)}d`;

  return {
    batch,
    rodando,
    progresso,
    erro,
    rodar,
    forcarRebusca,
    limpar,
    confirmados,
    naoConfirmados,
    semMatch,
    emRevisao,
    idadeLabel,
    totalVeiculos: batch?.totalVeiculos ?? veiculos.length,
  };
}

export type FipeBatchAcoes = ReturnType<typeof useFipeBatchAcoes>;
