"use client";

import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AvisoVendido as Aviso } from "@/lib/veiculos/aviso-vendido";

/**
 * Faixa da busca do Estoque quando a placa/chassi buscado já foi vendido (mockup aprovado,
 * 18/12/2026). Fica entre os filtros e a tabela; nada mais da tela muda.
 */
export function AvisoVendido({ aviso }: { aviso: Aviso }) {
  const info = aviso.situacao === "reentrada";
  const Icone = info ? Info : AlertTriangle;
  const em = aviso.dataVenda ? ` em ${aviso.dataVenda}` : "";

  let titulo: string;
  let detalhe: string | null = null;
  if (aviso.situacao === "vendido") {
    titulo = [aviso.placa, [aviso.modelo, aviso.ano].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
    detalhe = [
      `VENDIDO${em}`,
      aviso.loja,
      aviso.vendedor ? `vendedor ${aviso.vendedor}` : null,
    ].filter(Boolean).join(" · ") + (aviso.qtVendas > 1 ? ` (vendido ${aviso.qtVendas} vezes)` : "");
  } else if (info) {
    const loja = aviso.loja ? ` (${aviso.loja})` : "";
    const volta = aviso.dataEntrada ? ` em ${aviso.dataEntrada}` : "";
    titulo = `${aviso.placa} já foi vendido antes${em ? `,${em}` : ""}${loja}, e voltou ao estoque${volta}.`;
  } else {
    titulo = `${aviso.placa} consta como vendido${em}, mas ainda aparece no estoque. Confira no NBS.`;
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-superficie border border-l-4 border-line px-[18px] py-3 text-[13px]",
        info ? "border-l-acc bg-accbg" : "border-l-warnbar bg-warnbg",
      )}
    >
      <Icone className={cn("mt-0.5 h-4 w-4 shrink-0", info ? "text-acc" : "text-warn")} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className={cn("font-semibold break-words", info ? "text-[var(--text-strong)]" : "text-warn")}>{titulo}</p>
        {aviso.situacao === "vendido" && (
          <>
            <p className="break-words text-[var(--text-body)]">{detalhe}</p>
            <p className="text-[var(--text-muted)]">Não está mais no estoque.</p>
          </>
        )}
      </div>
      {aviso.venda.chassi.trim() !== "" && (
      <Link
        href={`/vendas/${encodeURIComponent(aviso.venda.chassi)}`}
        className={cn(
          "shrink-0 rounded text-[13px] font-semibold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 print:hidden",
          info ? "text-acc focus-visible:outline-acc" : "text-warn focus-visible:outline-warn",
        )}
      >
        Ver venda →
      </Link>
      )}
    </div>
  );
}
