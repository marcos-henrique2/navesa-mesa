import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * tailwind-merge sem configuração acha que `text-corpo` (tamanho da escala da repaginada) é
 * uma COR e apaga um dos dois em `cn("text-corpo", "text-white")`. Aqui ele aprende os
 * tamanhos e os raios próprios do globals.css (@theme).
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["rotulo", "apoio", "corpo", "secao", "titulo", "numero"] }],
      rounded: [{ rounded: ["controle", "superficie"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBRL(value: number | null | undefined): string {
  if (value == null) return "—";
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

/**
 * Formato BRL com 2 casas decimais (centavos preservados).
 * Use quando o valor representa um cálculo que precisa ser fiel ao centavo:
 * lucro bruto, diferenças, breakdown de custos.
 */
export function formatBRLCents(value: number | null | undefined): string {
  if (value == null) return "—";
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatInt(value: number | null | undefined): string {
  if (value == null) return "—";
  return value.toLocaleString("pt-BR");
}

const decimalFormatters = new Map<number, Intl.NumberFormat>();

/**
 * Número com casas decimais fixas no padrão pt-BR (vírgula decimal, ponto de milhar).
 * Substitui `toFixed` em texto de tela: `formatDecimal(12.345, 1)` → "12,3".
 */
export function formatDecimal(value: number, casas = 1): string {
  let nf = decimalFormatters.get(casas);
  if (!nf) {
    nf = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
    decimalFormatters.set(casas, nf);
  }
  return nf.format(value);
}
