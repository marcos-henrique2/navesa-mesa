import { Handshake } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Selo "Consignado" (verde-água, ícone de aperto de mão) — carro de terceiro que a loja vende
 * por ele (065). Usado na lista do Estoque e nas vendas do painel Vendas.
 */
export function SeloConsignado({ className, titulo }: { className?: string; titulo?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-full bg-consbg px-1.5 py-0.5 text-[11px] font-semibold uppercase leading-4 tracking-wider text-cons ring-1 ring-inset ring-consline",
        className,
      )}
      title={titulo ?? "Consignado: o carro é de terceiro, a loja vende por ele"}
    >
      <Handshake className="h-2.5 w-2.5" aria-hidden="true" /> Consignado
    </span>
  );
}
