import { cn } from "@/lib/utils";

/**
 * Placa no estilo Mercosul (`.placa` do protótipo): branca de verdade nos dois temas, com a
 * tarja azul em cima. Só apresentação: a placa chega já formatada.
 */
export function Placa({ placa, grande = false, className }: { placa: string; grande?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap rounded-[4px] border-[1.5px] border-[#131922] bg-white font-extrabold leading-none tracking-[0.05em] text-[#131922] dark:border-[#C9D2DE]",
        grande
          ? "border-t-[5px] border-t-[#1F4E8C] px-2 py-1 text-[15px] dark:border-t-[#2D62AA]"
          : "border-t-4 border-t-[#1F4E8C] px-1.5 py-[3px] text-[11.5px] dark:border-t-[#2D62AA]",
        className,
      )}
    >
      {placa}
    </span>
  );
}
