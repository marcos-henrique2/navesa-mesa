/**
 * PARSER do "relatorio_avaliacoes" do Auto Avaliar (PURO). O arquivo vem com extensão .xls mas
 * é xlsx (às vezes HTML disfarçado): o SheetJS detecta o formato pelo conteúdo.
 *
 * Só 6 colunas entram no banco (nada de cliente/CPF): ID (idx 0), Data (3), Status (13),
 * Placa (16), Valor avaliado (20), Valor Top Dealer (36). As colunas são achadas pelo
 * CABEÇALHO; o índice esperado é só conferência (vira aviso se mudou, erro se faltar).
 * Data sai em ISO 8601 com fuso de Brasília (-03:00).
 */
import * as XLSX from "xlsx";
import { parseValorBR } from "@/lib/utils/parse-br";
import { normalizarPlaca } from "@/lib/utils/placa";
export { sha256Hex } from "@/lib/aa/lotes-import";
import { escolherAvaliacao, normalizarStatusAA, avaliacaoUsavel, type AvaliacaoAA } from "@/lib/aa/custo-aa";

export type LinhaAA = {
  aa_id: number;
  data_avaliacao: string | null;
  status: string;
  placa: string | null;
  valor_avaliado: number | null;
  valor_top_dealer: number | null;
};

export type ResultadoParserAA =
  | { ok: true; linhas: LinhaAA[]; ignoradas: { linha: number; motivo: string }[]; avisos: string[] }
  | { ok: false; erro: string };

type Campo = keyof LinhaAA;

// O export atual do AA (dez/2026) usa "ID Avaliação", "Data de Avaliação" e "Placa da Avaliação";
// o antigo usava "ID", "Data" e "Placa". Os dois são aceitos.
const ehCabId = (h: string) => h === "id" || h === "id avaliacao" || h === "id da avaliacao";
const ehCabPlaca = (h: string) => h === "placa" || h === "placa da avaliacao";

const COLUNAS: { campo: Campo; idx: number; nome: string; casa: (h: string) => boolean }[] = [
  { campo: "aa_id", idx: 0, nome: "ID", casa: ehCabId },
  {
    campo: "data_avaliacao",
    idx: 3,
    nome: "Data",
    casa: (h) => h === "data" || h === "data avaliacao" || h === "data da avaliacao" || h === "data de avaliacao",
  },
  { campo: "status", idx: 13, nome: "Status", casa: (h) => h === "status" },
  { campo: "placa", idx: 16, nome: "Placa", casa: ehCabPlaca },
  { campo: "valor_avaliado", idx: 20, nome: "Valor avaliado", casa: (h) => h === "valor avaliado" },
  { campo: "valor_top_dealer", idx: 36, nome: "Valor Top Dealer", casa: (h) => h.includes("top dealer") },
];

const normH = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const pad = (n: number) => String(n).padStart(2, "0");

/** Data do AA → ISO com fuso de Brasília. Aceita serial do Excel, Date e "dd/mm/aaaa hh:mm:ss" (hora opcional). */
export function dataAAParaIso(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "number" && Number.isFinite(v)) {
    const d = XLSX.SSF.parse_date_code(v);
    if (!d || !d.y) return null;
    return `${d.y}-${pad(d.m)}-${pad(d.d)}T${pad(d.H)}:${pad(d.M)}:${pad(Math.floor(d.S))}-03:00`;
  }
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}T${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}-03:00`;
  }
  const s = String(v).trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (br) {
    const ano = br[3].length === 2 ? 2000 + Number(br[3]) : Number(br[3]);
    const [dia, mes] = [Number(br[1]), Number(br[2])];
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
    return `${ano}-${pad(mes)}-${pad(dia)}T${pad(Number(br[4] ?? 0))}:${br[5] ?? "00"}:${br[6] ?? "00"}-03:00`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}T${iso[4] ?? "00"}:${iso[5] ?? "00"}:${iso[6] ?? "00"}-03:00`;
  return null;
}

function valor(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
  return parseValorBR(String(v));
}

export function lerAvaliacoesAA(arquivo: ArrayBuffer | Uint8Array): ResultadoParserAA {
  let matriz: unknown[][];
  try {
    const wb = XLSX.read(arquivo instanceof Uint8Array ? arquivo : new Uint8Array(arquivo), { type: "array" });
    const sheet = wb.Sheets[wb.SheetNames[0] ?? ""];
    if (!sheet) return { ok: false, erro: "Arquivo sem planilha." };
    matriz = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, blankrows: false, raw: true });
  } catch {
    return { ok: false, erro: "Não consegui ler o arquivo. É o relatorio_avaliacoes do Auto Avaliar?" };
  }

  const iCab = matriz.findIndex((r) => ehCabId(normH(r?.[0])) && r.some((c) => ehCabPlaca(normH(c))));
  if (iCab < 0) return { ok: false, erro: 'Não achei o cabeçalho (coluna "ID" na 1ª coluna e "Placa"). É o relatorio_avaliacoes do Auto Avaliar?' };
  const cab = matriz[iCab].map(normH);

  const idx = new Map<Campo, number>();
  const avisos: string[] = [];
  const faltando: string[] = [];
  for (const c of COLUNAS) {
    const noLugar = c.casa(cab[c.idx] ?? "");
    const achado = noLugar ? c.idx : cab.findIndex((h) => c.casa(h));
    if (achado < 0) faltando.push(c.nome);
    else {
      idx.set(c.campo, achado);
      if (!noLugar) avisos.push(`Coluna "${c.nome}" mudou de lugar (esperada na ${c.idx + 1}ª, achada na ${achado + 1}ª).`);
    }
  }
  if (faltando.length) return { ok: false, erro: `Faltam colunas no arquivo: ${faltando.join(", ")}. O layout do Auto Avaliar mudou?` };

  const linhas: LinhaAA[] = [];
  const ignoradas: { linha: number; motivo: string }[] = [];
  for (let r = iCab + 1; r < matriz.length; r++) {
    const row = matriz[r] ?? [];
    const get = (c: Campo) => row[idx.get(c)!];
    const idRaw = String(get("aa_id") ?? "").trim();
    if (idRaw === "" && row.every((x) => x == null || String(x).trim() === "")) continue;
    if (!/^\d{1,18}$/.test(idRaw)) {
      ignoradas.push({ linha: r + 1, motivo: "sem ID numérico" });
      continue;
    }
    const status = normalizarStatusAA(String(get("status") ?? ""));
    if (!status) {
      ignoradas.push({ linha: r + 1, motivo: "sem status" });
      continue;
    }
    const placaTxt = String(get("placa") ?? "").trim();
    linhas.push({
      aa_id: Number(idRaw),
      data_avaliacao: dataAAParaIso(get("data_avaliacao")),
      status,
      placa: placaTxt ? placaTxt.slice(0, 20) : null,
      valor_avaliado: valor(get("valor_avaliado")),
      valor_top_dealer: valor(get("valor_top_dealer")),
    });
  }
  if (linhas.length === 0) return { ok: false, erro: "Nenhuma avaliação válida no arquivo." };
  return { ok: true, linhas, ignoradas, avisos };
}

/** sha256 hex do arquivo (Web Crypto: browser e Node 22). */

export type ResumoImportAA = {
  lidas: number;
  distintas: number;
  placasDoRelatorio: number;
  /** Carros do relatório que hoje caem no NBS e passariam a usar o AA. */
  nbsParaAA: number;
};

/** Prévia antes de gravar (a regra final é a da view no banco). */
export function resumirImportAA(
  linhas: readonly LinhaAA[],
  placasRelatorio: readonly string[],
  vigenteAtual: ReadonlyMap<string, AvaliacaoAA>,
): ResumoImportAA {
  const porPlaca = new Map<string, AvaliacaoAA[]>();
  const ids = new Set<number>();
  for (const l of linhas) {
    ids.add(l.aa_id);
    const p = normalizarPlaca(l.placa);
    if (!p) continue;
    const a: AvaliacaoAA = {
      aa_id: l.aa_id,
      placa_norm: p,
      status: l.status,
      data_avaliacao: l.data_avaliacao,
      valor_avaliado: l.valor_avaliado,
      valor_top_dealer: l.valor_top_dealer,
      confiavel: ["UTILIZADO", "REPASSE", "AGUARDANDO MESA"].includes(l.status),
    };
    porPlaca.set(p, [...(porPlaca.get(p) ?? []), a]);
  }
  let afetadas = 0, nbsParaAA = 0;
  for (const placa of new Set(placasRelatorio.map(normalizarPlaca))) {
    const novas = porPlaca.get(placa);
    if (!novas) continue;
    afetadas++;
    const atual = vigenteAtual.get(placa) ?? null;
    const escolhida = escolherAvaliacao(atual ? [atual, ...novas] : novas);
    if (!avaliacaoUsavel(atual) && avaliacaoUsavel(escolhida)) nbsParaAA++;
  }
  return { lidas: linhas.length, distintas: ids.size, placasDoRelatorio: afetadas, nbsParaAA };
}

