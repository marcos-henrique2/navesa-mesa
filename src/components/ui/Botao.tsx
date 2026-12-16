import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Botão da repaginada (`.btn` do protótipo). Hover muda só a cor; ao apertar encolhe para
 * 97% em 120 ms (desligado com menos movimento). Raio de controle, nunca pílula.
 *
 * Use `botaoClasses()` para dar o mesmo visual a um `<Link>`/`<a>`.
 */
export const botaoClasses = cva(
  [
    "inline-flex items-center justify-center gap-[7px] whitespace-nowrap rounded-controle border font-semibold no-underline",
    "transition-[background-color,border-color,color,transform] duration-[120ms] ease-out",
    "active:not-disabled:scale-[0.97] motion-reduce:active:scale-100",
    "disabled:cursor-not-allowed disabled:opacity-50",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
    "[&_svg]:size-4 [&_svg]:shrink-0",
  ],
  {
    variants: {
      variante: {
        /** Ação comum (Imprimir, Excel, Filtros). */
        padrao:
          "border-line2 bg-[var(--bg-surface)] text-[var(--text-strong)] hover:not-disabled:bg-surf2",
        /** A ação principal da tela — uma por tela. */
        primario:
          "border-accfill bg-accfill text-white hover:not-disabled:border-accfillh hover:not-disabled:bg-accfillh",
        /** Ação secundária com cor de destaque, sem caixa. */
        fantasma: "border-transparent bg-transparent text-acc hover:not-disabled:bg-accbg",
        /** Ação de apoio (fechar, limpar), cinza até o hover. */
        discreto:
          "border-transparent bg-transparent text-[var(--text-muted)] hover:not-disabled:bg-surf2 hover:not-disabled:text-[var(--text-strong)]",
      },
      tamanho: {
        md: "min-h-10 px-[15px] text-corpo",
        sm: "min-h-[34px] px-[11px] text-apoio",
        xs: "min-h-[30px] rounded-lg px-[9px] text-[12.5px]",
      },
    },
    defaultVariants: { variante: "padrao", tamanho: "md" },
  },
);

export type BotaoProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof botaoClasses>;

export const Botao = forwardRef<HTMLButtonElement, BotaoProps>(function Botao(
  { variante, tamanho, className, type = "button", ...props },
  ref,
) {
  return <button ref={ref} type={type} className={cn(botaoClasses({ variante, tamanho }), className)} {...props} />;
});
