/**
 * AUTORIA (PURO): quem mudou o quê e quando, como a grade mostra.
 * Nomes vêm de `perfis` (058); antes dela só sabemos "Você" ou "Outro admin".
 */

export type ContextoAutor = { meuId: string | null; nomes: ReadonlyMap<string, string> };

export function nomeAutor(id: string | null | undefined, c: ContextoAutor): string {
  if (!id) return "Sistema";
  if (id === c.meuId) return "Você";
  return c.nomes.get(id) ?? "Outro admin";
}

/** Iniciais para o avatar da placa ("Ana Paula" → "AP"; "Você" → minhas iniciais ou "EU"). */
export function iniciaisAutor(id: string | null | undefined, c: ContextoAutor): string {
  if (!id) return "NB";
  const nome = c.nomes.get(id);
  if (nome) {
    const p = nome.trim().split(/\s+/).filter(Boolean);
    return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : (p[0]?.[1] ?? ""))).toUpperCase();
  }
  return id === c.meuId ? "EU" : "OA";
}

const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const DIA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
const DIA_ISO = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });

/** "14:02" se hoje (Brasília), "ontem 14:02", senão "10/12 14:02". */
export function quandoCurto(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hoje = DIA_ISO.format(agora);
  const ontem = DIA_ISO.format(new Date(agora.getTime() - 86_400_000));
  const dia = DIA_ISO.format(d);
  if (dia === hoje) return HORA.format(d);
  if (dia === ontem) return `ontem ${HORA.format(d)}`;
  return `${DIA.format(d)} ${HORA.format(d)}`;
}
