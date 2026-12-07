"use client";

import { useCallback, useRef, useState } from "react";
import { useInventory } from "@/lib/store/inventory";
import {
  useCautelares,
  setMultipleCautelares,
  aprovarTodosSemCautelar,
  type StatusCautelar,
} from "@/lib/inventory/cautelar";
import { importarCautelaresDeXlsx } from "@/lib/inventory/cautelar-import";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";

/**
 * Estado + ações de cautelar em lote (antes era o card CautelarBatchActions;
 * desde 07/12/2026 vira chip "Saúde dos dados" + itens do menu ⋯ em /veiculos).
 * Feedback agora sai em toast (o card tinha uma caixa inline).
 *
 * O `<input type="file">` precisa estar montado: renderize
 * `<input ref={fileInputRef} … onChange={onFile} />` uma vez na tela.
 */
export function useCautelarAcoes() {
  const { veiculos } = useInventory();
  const cautelares = useCautelares();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importando, setImportando] = useState(false);

  const porStatus: Record<StatusCautelar, number> = { aprovado: 0, com_restricao: 0, reprovado: 0 };
  let comCautelar = 0;
  for (const v of veiculos) {
    const c = cautelares[v.chassi];
    if (c) {
      porStatus[c]++;
      comCautelar++;
    }
  }

  const escolherPlanilha = useCallback(() => fileInputRef.current?.click(), []);

  const onFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setImportando(true);
      try {
        const buf = await file.arrayBuffer();
        const result = await importarCautelaresDeXlsx(buf);

        // placa → chassi usando o estoque atual
        const placaParaChassi = new Map<string, string>();
        for (const v of veiculos) {
          if (v.placa) placaParaChassi.set(v.placa.trim().toUpperCase(), v.chassi);
        }

        const aplicar: Record<string, StatusCautelar> = {};
        let semCorrespondencia = 0;
        for (const [placa, status] of Object.entries(result.placas)) {
          const chassi = placaParaChassi.get(placa);
          if (chassi) aplicar[chassi] = status;
          else semCorrespondencia++;
        }

        const { aplicados, ignorados } = setMultipleCautelares(aplicar, { overwrite: false });

        const partes: string[] = [`${aplicados} cautelares aplicadas`];
        if (ignorados > 0) partes.push(`${ignorados} já estavam definidas`);
        if (semCorrespondencia > 0) partes.push(`${semCorrespondencia} placas não encontradas no estoque atual`);
        if (result.ignorados > 0) partes.push(`${result.ignorados} sem status reconhecido (ex: "sem laudo")`);
        showSuccessToast(`Sheets lidas: ${result.sheetsLidas.join(", ")}. ${partes.join(" · ")}`);
      } catch (err) {
        showErrorToast(err instanceof Error ? err.message : String(err));
      } finally {
        setImportando(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [veiculos],
  );

  const aprovarTodos = useCallback(() => {
    const chassisSemCautelar = veiculos.filter((v) => !cautelares[v.chassi]).map((v) => v.chassi);
    if (chassisSemCautelar.length === 0) {
      showSuccessToast("Todos os carros já têm cautelar definida.");
      return;
    }
    if (
      !confirm(
        `Marcar ${chassisSemCautelar.length} carros sem cautelar como "Aprovado"?\n\nVocê depois pode editar as exceções individualmente.`,
      )
    )
      return;
    const { aprovados } = aprovarTodosSemCautelar(chassisSemCautelar);
    showSuccessToast(`${aprovados} carros marcados como Aprovado.`);
  }, [veiculos, cautelares]);

  return {
    fileInputRef,
    onFile,
    importando,
    escolherPlanilha,
    aprovarTodos,
    total: veiculos.length,
    comCautelar,
    semCautelar: veiculos.length - comCautelar,
    porStatus,
  };
}

export type CautelarAcoes = ReturnType<typeof useCautelarAcoes>;
