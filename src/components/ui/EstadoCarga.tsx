"use client";

/**
 * Peças de estado de carga compartilhadas (auditoria UX, achado 4).
 *
 * Regra: erro de carga NUNCA aparece como lista vazia. O erro vira uma faixa
 * persistente (não some sozinha como o toast) com "Tentar de novo". A decisão de
 * qual estado mostrar fica em `estadoDaLista` (`@/lib/ui/estado-lista`).
 *
 * `FaixaErro` nasceu na Mesa (`@/components/mesa/comum`, que reexporta daqui).
 */

import { AlertCircle } from "lucide-react";

export function FaixaErro({ mensagem, onTentar }: { mensagem: string; onTentar?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="flex-1">{mensagem}</span>
      {onTentar && (
        <button type="button" onClick={onTentar} className="shrink-0 font-semibold underline">
          Tentar de novo
        </button>
      )}
    </div>
  );
}
