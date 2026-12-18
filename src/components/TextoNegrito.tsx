/**
 * Renderiza `**trecho**` como <strong> SEM HTML cru: o texto vira nós do React,
 * que escapam `<`, `>`, `&` e aspas. A narrativa do /insights leva nomes de
 * modelos/lojas vindos dos relatórios importados — não é texto confiável.
 */

export type TrechoNegrito = { texto: string; negrito: boolean };

/** Quebra "a **b** c" em [{a}, {b, negrito}, {c}]. `**` sem par fica como texto. */
export function separarNegrito(s: string): TrechoNegrito[] {
  const out: TrechoNegrito[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let ultimo = 0;
  for (const m of s.matchAll(re)) {
    const inicio = m.index;
    if (inicio > ultimo) out.push({ texto: s.slice(ultimo, inicio), negrito: false });
    out.push({ texto: m[1], negrito: true });
    ultimo = inicio + m[0].length;
  }
  if (ultimo < s.length) out.push({ texto: s.slice(ultimo), negrito: false });
  return out;
}

export function TextoNegrito({ texto }: { texto: string }) {
  return (
    <>
      {separarNegrito(texto).map((t, i) => (t.negrito ? <strong key={i}>{t.texto}</strong> : <span key={i}>{t.texto}</span>))}
    </>
  );
}
