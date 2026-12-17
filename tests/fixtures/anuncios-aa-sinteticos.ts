/**
 * Fixtures SINTÉTICAS das exportações novas do Auto Avaliar (Story 2.3a, CA46).
 *
 * Nada aqui vem das planilhas reais (que têm contatos de lojistas — LGPD): placas, valores,
 * números de anúncio e "participantes" são inventados. Só a ESTRUTURA é a real: os mesmos
 * cabeçalhos, tudo como texto, número com ponto decimal, Status com caixa diferente entre os dois
 * arquivos e o sufixo " (Goiania/GO)" na Loja dos Resultados.
 *
 * As planilhas são montadas em memória com o SheetJS (`.xlsx` de verdade, zip), então o teste
 * exercita o mesmo caminho do upload.
 */

import * as XLSX from "xlsx";

export const CAB_LISTAGEM = [
  "Anúncio", "Anunciante", "Placa", "Dias em Estoque", "Quantidade", "Status", "Veículos", "Inclusão",
  "Inicial", "Validade", "Compra", "Mínimo", "Compre Por", "Fipe", "Web", "AAV",
] as const;

export const CAB_RESULTADOS = [
  "Loja", "Grupo (Anunciantes)", "Data Cadastro", "ID da Avaliação", "Data Inicial", "Hora Inicial", "Data Final",
  "Hora Final", "Placa", "Marca", "Modelo", "Versão", "Ano Fab.", "Ano Mod", "Km", "Cor", "Em Aberto", "R$ Compra",
  "R$ Custos", "R$ Mínimo", "Compre por", "Status", "Qtde Ofertas", "Valor Maior Oferta", "Tipo", "Laudo", "CRV",
  "Qtde Total Visual.", "Qtde Lojas Visual.", "Participantes que visualizaram", "Razão Social do Comprador",
] as const;

/** Marcador inventado: se aparecer em qualquer saída do parser, a CA9 quebrou. */
export const PARTICIPANTE_FALSO = "LOJISTA FICTICIO 0000 - contato@exemplo.invalid - (00) 0000-0000";

export type AnuncioSintetico = {
  numero: number;
  anunciante?: string;
  placa: string;
  dias?: string;
  status: string;
  /** "dd/mm/aaaa hh:mm" */
  inclusao: string;
  validade: string;
  compra?: string;
  minimo?: string;
  comprePor?: string;
  fipe?: string;
  ofertas?: string;
  maiorOferta?: string;
  visualizacoes?: string;
  lojas?: string;
  /** Só numa das planilhas. */
  so?: "listagem" | "resultados";
};

const MATRIZ = "NAVESA - GO/MATRIZ";

function linhaListagem(a: AnuncioSintetico): string[] {
  return [
    String(a.numero), a.anunciante ?? MATRIZ, a.placa, a.dias ?? "10", "1", a.status,
    "MARCA MODELO 1.0 FLEX 2022", a.inclusao, a.inclusao, a.validade, a.compra ?? "90000.00",
    a.minimo ?? "100000.00", a.comprePor ?? "110000", a.fipe ?? "120000.00", "", "95000.50",
  ];
}

function linhaResultados(a: AnuncioSintetico): string[] {
  const [data, hora] = a.inclusao.split(" ");
  const [dataF, horaF] = a.validade.split(" ");
  const status = a.status.toLowerCase() === "em oferta" ? "Em oferta" : a.status; // caixa diferente da Listagem
  return [
    `${a.anunciante ?? MATRIZ} (Goiania/GO)`, "Grupo Navesa", data, String(a.numero), data, `${hora}:00`, dataF, `${horaF}:00`,
    a.placa, "MARCA", "MODELO", "1.0 FLEX", "2022", "", "45000", "PRATA", "0", (a.compra ?? "90000.00").replace(".00", ""), "",
    (a.minimo ?? "100000.00").replace(".00", ""), a.comprePor ?? "110000", status, a.ofertas ?? "0", a.maiorOferta ?? "",
    "", "Não", "Não", a.visualizacoes ?? "3", a.lojas ?? "2", PARTICIPANTE_FALSO, "",
  ];
}

function xlsx(cabecalho: readonly string[], linhas: string[][], aba: string): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet([[...cabecalho], ...linhas]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, aba);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

export function planilhaListagem(anuncios: ReadonlyArray<AnuncioSintetico>, cabecalho: readonly string[] = CAB_LISTAGEM): Uint8Array {
  return xlsx(cabecalho, anuncios.filter((a) => a.so !== "resultados").map(linhaListagem), "Anúncios");
}

export function planilhaResultados(anuncios: ReadonlyArray<AnuncioSintetico>): Uint8Array {
  return xlsx(CAB_RESULTADOS, anuncios.filter((a) => a.so !== "listagem").map(linhaResultados), "Resultados Gerenciais");
}

/**
 * "Agora" dos testes: quarta-feira 16/12/2026 14:20 em São Paulo (17:20 UTC).
 *
 * Cenário (placas inventadas):
 *  - TST1A11: 3 anúncios, Mínimo mudou (100k → 95k), Em oferta, 120 dias, oferta a 80% do Mínimo
 *  - TST2B22: Vendido no Auto Avaliar
 *  - TST3C33: Suspenso FORA da carência (validade quinta 10/12) — no estoque da Loja Aeroporto
 *  - TST4D44: Suspenso DENTRO da carência (validade ontem)
 *  - TST5E55: Em oferta, Mínimo > Compre por (> 0)
 *  - TST6F66: Em oferta, Compre por = 0 · TST7G77: Em oferta, Compre por vazio
 *  - TST8H88: anúncio só na Listagem (sem par nos Resultados)
 *  - TST9J99: Em oferta, 0 visualização nos últimos 7 dias, no ar há mais de 1 dia
 *  - GWM1K11: Em oferta, anunciante GWM
 */
export const AGORA = new Date("2026-12-16T17:20:00.000Z");

export const CENARIO: AnuncioSintetico[] = [
  { numero: 1001, placa: "TST1A11", dias: "118", status: "Suspenso", inclusao: "10/12/2026 09:03", validade: "10/12/2026 18:00", minimo: "100000.00" },
  { numero: 1050, placa: "TST1A11", dias: "120", status: "Suspenso", inclusao: "14/12/2026 09:03", validade: "14/12/2026 18:00", minimo: "100000.00" },
  { numero: 1100, placa: "TST1A11", dias: "120", status: "Em Oferta", inclusao: "16/12/2026 09:03", validade: "16/12/2026 18:00", minimo: "95000.00", ofertas: "2", maiorOferta: "76000", visualizacoes: "5" },
  { numero: 1101, placa: "TST2B22", status: "Vendido", inclusao: "15/12/2026 09:00", validade: "15/12/2026 18:00" },
  { numero: 1102, placa: "TST3C33", status: "Suspenso", inclusao: "10/12/2026 09:00", validade: "10/12/2026 18:00" },
  { numero: 1103, placa: "TST4D44", status: "Suspenso", inclusao: "15/12/2026 09:00", validade: "15/12/2026 18:00" },
  { numero: 1104, placa: "TST5E55", status: "Em Oferta", inclusao: "16/12/2026 09:00", validade: "16/12/2026 18:00", minimo: "130000.00", comprePor: "120000" },
  { numero: 1105, placa: "TST6F66", status: "Em Oferta", inclusao: "16/12/2026 09:00", validade: "16/12/2026 18:00", comprePor: "0" },
  { numero: 1106, placa: "TST7G77", status: "Em Oferta", inclusao: "16/12/2026 09:00", validade: "16/12/2026 18:00", comprePor: "" },
  { numero: 1107, placa: "TST8H88", status: "Em Oferta", inclusao: "16/12/2026 09:00", validade: "16/12/2026 18:00", so: "listagem" },
  { numero: 1090, placa: "TST9J99", status: "Suspenso", inclusao: "13/12/2026 09:00", validade: "13/12/2026 18:00", visualizacoes: "0" },
  { numero: 1108, placa: "TST9J99", status: "Em Oferta", inclusao: "16/12/2026 09:00", validade: "16/12/2026 18:00", visualizacoes: "0" },
  { numero: 1109, anunciante: "NAVESA - GO/GWM", placa: "GWM1K11", status: "Em Oferta", inclusao: "16/12/2026 10:00", validade: "17/12/2026 09:00" },
];
