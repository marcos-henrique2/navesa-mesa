"use client";

import { useCallback, useState } from "react";
import { useInventory } from "@/lib/store/inventory";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";
import { useCautelares } from "@/lib/inventory/cautelar";
import { gerarExcelConsolidado } from "@/lib/export/excel-consolidado";
import { showErrorToast } from "@/components/ui/Toast";

/**
 * "Excel consolidado (contabilidade)" — 1 .xlsx com 4 abas (Resumo, Estoque,
 * Vendas, Custos) a partir do estado atual da aplicação, que o Marcos manda pro
 * contador/sócio. Antes era o botão verde da tela /upload; desde 07/12/2026 é um
 * item do menu "Exportar" do Estoque. Mesma geração de antes.
 */
export function useExcelConsolidado() {
  const { veiculos, vendas, custosPorPlaca, lojas } = useInventory();
  const fipeBatch = useFipeBatch();
  const cautelares = useCautelares();
  const [gerando, setGerando] = useState(false);

  const gerar = useCallback(async () => {
    if (gerando) return;
    setGerando(true);
    try {
      // Deixa o "Gerando…" pintar antes do cálculo síncrono travar a thread.
      await new Promise((r) => setTimeout(r, 16));
      const blob = gerarExcelConsolidado({ veiculos, vendas, custosPorPlaca, lojas, fipeBatch, cautelares });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const hoje = new Date();
      const dataStr = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
      a.href = url;
      a.download = `navesa-mesa-consolidado-${dataStr}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      showErrorToast(`Erro ao gerar Excel: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGerando(false);
    }
  }, [gerando, veiculos, vendas, custosPorPlaca, lojas, fipeBatch, cautelares]);

  return { gerar, gerando, disponivel: veiculos.length > 0 || vendas.length > 0 };
}
