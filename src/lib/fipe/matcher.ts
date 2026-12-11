import type { FipeMarca, FipeModelo, FipeAno } from "./types";
import { FIPE_SCORE_MIN } from "./batch-tipos";

// Aliases para mapear o nome da marca do NBS para o nome usado na FIPE.
// Cobre tanto a coluna 445 'Marca' (nomes completos: 'Ford Autos', 'VolksWagen', 'LandRover')
// quanto a col 4 'Linha' (abreviações de 6 chars: 'CHEVRO', 'RAMPAG', 'RENEG').
// Aliases NBS → nome EXATO da FIPE. Chave em UPPERCASE.
// Os nomes FIPE foram conferidos via API: https://parallelum.com.br/fipe/api/v1/carros/marcas
const MARCA_ALIASES: Record<string, string> = {
  // === Col 445 'Marca' — nomes completos do NBS ===
  CHEVROLET: "GM - Chevrolet",
  VOLKSWAGEN: "VW - VolksWagen",
  "FORD AUTOS": "Ford",
  LANDROVER: "Land Rover",
  CHERY: "Caoa Chery",
  // (Toyota, Jeep, Fiat, Renault, Mitsubishi, Honda, Hyundai, RAM,
  //  Audi, Nissan, BMW, BYD, Peugeot, Volvo, Suzuki, GWM, GEELY,
  //  Jaecoo, Mercedes-Benz, Citroen, Kia Motors, Troller já casam direto.)

  // === Col 4 'Linha' — abreviações de 6 chars (fallback) ===
  CHEVRO: "GM - Chevrolet",
  VOLKSW: "VW - VolksWagen",
  VW: "VW - VolksWagen",
  RENAUL: "Renault",
  MITSUB: "Mitsubishi",
  HYUNDA: "Hyundai",
  CITROE: "Citroën",
  MERCED: "Mercedes-Benz",
  PEUGEO: "Peugeot",
  "LAND R": "Land Rover",

  // === Modelos que aparecem no campo 'Linha' (são modelos, não marcas) ===
  TERRIT: "Ford",
  RANGER: "Ford",
  BRONCO: "Ford",
  "F-150": "Ford",
  RAMPAG: "RAM",
  RAMPAGE: "RAM",
  RENEG: "Jeep",
  COMPASS: "Jeep",
  COMMANDER: "Jeep",
  TRACKER: "GM - Chevrolet",
  CRETA: "Hyundai",
  COROLLA: "Toyota",
  HILUX: "Toyota",
  TROLLE: "Troller",
};

/**
 * Pesos dos tokens — quanto maior o peso, mais o token discrimina entre versões.
 *
 * CRITICAL (peso 3): trims/versões/pacotes — diferenciam "Q3 Black 240cv" de "Q3 normal 150cv"
 * IMPORTANT (peso 2): carroceria importante
 * STOPWORDS (peso 0): ruído genérico, ignorados na conta
 * Normal (peso 1): palavras restantes que ajudam mas não são decisivas
 *
 * Combustível, câmbio, tração, cabine e cilindrada NÃO entram aqui: são
 * ATRIBUTOS (ver `ATRIBUTOS`), comparados à parte — conflito explícito elimina
 * o candidato; ausência de um dos lados é neutra.
 */

/**
 * Versões/acabamentos. Além do peso 3, alimentam a trava de "versão trocada":
 * se o NBS diz XLS e o candidato FIPE diz XLT, o candidato é descartado — versão
 * errada é pior que FIPE em branco.
 */
const TRIM_TOKENS = new Set([
  // Ford
  "XL", "XLS", "XLT", "LIMITED", "LIMITEDPLUS", "STORM", "BLACK", "FX4", "RAPTOR", "WILDTRAK",
  "TITANIUM", "SEL", "LARIAT", "PLATINUM", "TREMOR", "FREESTYLE", "BADLANDS",
  // Toyota
  "SR", "SRV", "SRX", "SR5", "GRS", "DIAMOND", "CONQUEST", "DLX", "XEI", "XLI", "GLI",
  "ALTIS", "XR", "XRE", "XRX", "XRV", "CHALLENGE",
  // GM
  "LS", "LT", "LTZ", "WT", "Z71", "HIGHCOUNTRY", "MIDNIGHT", "PREMIUM", "RS", "TRAILBOSS",
  // Jeep / RAM
  "LONGITUDE", "OVERLAND", "TRAILHAWK", "BLACKHAWK", "LATITUDE", "RUBICON", "LARAMIE", "REBEL",
  "BIGHORN", "RT", "WARLOCK",
  // Fiat
  "FREEDOM", "VOLCANO", "RANCH", "ENDURANCE", "ULTRA", "AUDACE", "IMPETUS", "DRIVE", "ABARTH", "TRIBUTO",
  // Renault
  "EXPRESSION", "INTENSE", "ICONIC", "ZEN", "OUTSIDER", "PRO",
  // Mitsubishi
  "HPE", "HPES", "GLS", "GLX", "SAVANA", "OUTDOOR", "KATANA", "SERTOES", "LEGEND",
  // Nissan
  "LE", "XE", "SE", "ATTACK", "PRO4X", "XGEAR",
  // Land Rover
  "HSE", "RDYNAMIC", "DYNAMIC", "LANDMARK", "TEMPEST", "LUXURY",
  // VW
  "COMFORTLINE", "HIGHLINE", "TRENDLINE", "EXTREME",
  // Audi / BMW
  "PERFORMANCE", "SLINE", "MSPORT",
  // Nissan (Frontier/Kicks/Versa)
  "SL", "AX", "SV", "EXCLUSIVE", "ADVANCE", "SENSE",
  // Citroën / Peugeot
  "XTR", "FIRSTEDITION", "SHINE", "FEEL", "LIVE", "ORIGINE", "TENDANCE", "ALLURE", "GRIFFE", "GTLINE",
  "ACTIVE", "GT",
  // Hyundai / Kia / Honda
  "ULTIMATE", "VISION", "UNIQUE", "EVOLUTION", "LX", "EX", "EXL", "TOURING", "LXR",
  // Fiat / Chevrolet / Renault / VW
  "ATTRACTIVE", "TREKKING", "ESSENCE", "SPORTING", "ADVENTURE", "JOY", "LIFE", "AUTHENTIQUE", "CONVENIENCE",
  "EL", "ELX", "HLX", "SPORTLINE",
  // Outros ("SRX Plus", "Onix Plus" são versões/modelos à parte)
  "TXS", "CONNECT", "PLUS", "STYLE",
]);

const CRITICAL_TOKENS = new Set([
  ...TRIM_TOKENS,
  // Audi
  "TFSI", "TDI", "QUATTRO", "SPORTBACK", "ALLROAD",
  // BMW
  "ACTIVEFLEX", "GRAN", "COUPE",
  // Mercedes
  "AMG", "BLUETEC", "EQ",
  // Jeep
  "SPORT", "RENEGADE",
  // Ford
  "BIG", "ECOBOOST",
  // Chevrolet / GM
  "TRACKER", "TRAILBLAZER", "ACTIV", "ADVANTAGE",
  // VW
  "GTS", "GTI", "RLINE", "ALLSPACE", "SAVEIRO",
  // Toyota
  "ALTITUDE", "VELOZ", "GR",
  // Honda
  "TYPE",
  // Hyundai / Kia
  "CRDI",
  // Genérico premium/versões
  "SUPER", "ELITE", "TOP",
  // Padrões alfanuméricos (motores premium)
  "20TFSI", "40TFSI", "45TFSI", "55TFSI", "30TDI", "40TDI",
  "T200", "T270", "T300",
  "M40I", "M50I", "M340I",
]);

const IMPORTANT_TOKENS = new Set([
  "SEDAN", "HATCH", "HATCHBACK", "SUV", "WAGON", "CABRIO", "CABRIOLET",
  "TRACK", "BLINDADO",
]);

const STOPWORDS = new Set([
  "7L", "5L",
  "VVT", "VVTI", "VVTIE", "IVTEC", "MIVEC", "DOHC", "SOHC", "DI", "MPFI", "MPI", "GDI",
  "D4D", "INTERCOOLER", "INTERCOLER", "INTERC", "INT", "TOTAL", "PICKUP",
  "L",
]);

/**
 * Atributos comparados por CONFLITO, não por presença. Chave = grupo; valores
 * canônicos produzidos por `canonico()`.
 *
 * - ambos os lados declaram e são disjuntos → candidato descartado
 *   (Ranger 4X4 não casa com "Ranger XLS 2.0 4x2"; Aut. não casa com Mec.);
 * - ambos declaram e batem → conta como acerto (peso do grupo);
 * - um dos lados omite → neutro (a FIPE omite "Gasolina", o NBS omite "CD" em SUV).
 */
const ATRIBUTOS: Record<string, { valores: Set<string>; peso: number }> = {
  combustivel: { valores: new Set(["DIESEL", "FLEX", "GASOLINA", "HIBRIDO", "ELETRICO", "ETANOL"]), peso: 2 },
  cambio: { valores: new Set(["AUT", "MEC"]), peso: 1 },
  tracao: { valores: new Set(["4X4", "4X2"]), peso: 1 },
  cabine: { valores: new Set(["CD", "CS", "CHASSI"]), peso: 2 },
  // 3p e 5p viram 2P/4P em `SINONIMOS` (Cooper S 2p = "3p" na FIPE).
  portas: { valores: new Set(["2P", "4P"]), peso: 1 },
  // Fox/Saveiro 1.6 8V × 16V são motores (e preços) diferentes.
  valvulas: { valores: new Set(["6V", "8V", "12V", "16V", "20V", "24V"]), peso: 1 },
};

/**
 * Combustíveis que a FIPE costuma declarar no nome. "Flex" e "Gasolina" ela
 * omite com frequência ("C3 XTR 1.0 6V 5p") — omissão desses não pesa contra.
 */
const COMBUSTIVEL_DECLARADO = new Set(["DIESEL", "HIBRIDO", "ELETRICO"]);

/**
 * Código numérico de combustível do NBS (COD_COMBUSTIVEL), conferido contra os
 * nomes dos carros em estoque (12/2026): 22 → 456 de 472 com "Diesel" no nome,
 * 17 → 423/443 com "Flex", 23 → 91/106 com "Gasolina", 31 → híbridos. Os
 * demais códigos têm 1-2 carros e não dão pra afirmar — ficam sem combustível.
 * O código só vale quando o NOME não declara combustível (o nome é mais
 * confiável: há Ranger Flex cadastrada com código 22).
 */
const COMBUSTIVEL_POR_CODIGO_NBS: Record<string, string> = {
  "22": "DIESEL",
  "17": "FLEX",
  "23": "GASOLINA",
  "31": "HIBRIDO",
};

/** Grafias do NBS (truncadas em 30 chars) e abreviações da FIPE → forma canônica. */
const SINONIMOS: Record<string, string> = {
  // Carroceria / versão
  HATCHBACK: "HATCH", LUX: "LUXURY",
  // Combustível
  DIES: "DIESEL", DIESE: "DIESEL", DIE: "DIESEL",
  HYBRID: "HIBRIDO", HIB: "HIBRIDO", MHEV: "HIBRIDO", HEV: "HIBRIDO", PHEV: "HIBRIDO",
  ELECTRIC: "ELETRICO",
  // Câmbio
  AUTO: "AUT", AUTOM: "AUT", AUTOMA: "AUT", AUTOMAT: "AUT", AUTOMATI: "AUT", AUTOMATIC: "AUT",
  AUTOMATICO: "AUT", AUTOMATICA: "AUT", AT: "AUT", AT6: "AUT", AT8: "AUT", AT9: "AUT", CVT: "AUT",
  DCT: "AUT", "7GDCT": "AUT", "8GDCT": "AUT", "9GTRONIC": "AUT", TIPTRONIC: "AUT", TIPTRO: "AUT",
  TIP: "AUT", STEPTRONIC: "AUT", GEARTRONIC: "AUT", MULTIDRIVE: "AUT", STRONIC: "AUT", DSG: "AUT",
  SELECTSHIFT: "AUT", SELECTSH: "AUT", POWERSHIFT: "AUT",
  EAT6: "AUT", EAT8: "AUT", XTRONIC: "AUT", EDC: "AUT", ECOSHIFT: "AUT",
  // BMW ActiveFlex = flex; FIPE escreve "Acti.Flex". VW "Allspac." = Allspace.
  ACTIVEFLEX: "FLEX", ALLSPAC: "ALLSPACE",
  // O NBS corta o nome em 30 caracteres: "MANU", "AU", "STEPTRO".
  AU: "AUT", STEPTRO: "AUT", STEPT: "AUT",
  MANUAL: "MEC", MAN: "MEC", MANU: "MEC", MANUA: "MEC", MT: "MEC",
  // Portas: 3p = 2 portas (hatch), 5p = 4 portas (hatch) — a FIPE usa as duas grafias.
  "3P": "2P", "5P": "4P",
  // Tração
  "4WD": "4X4", AWD: "4X4", "4MOTION": "4X4", XDRIVE: "4X4", "2WD": "4X2", FWD: "4X2", SDRIVE: "4X2",
  // Motor
  TB: "TURBO", BITURBO: "TURBO", BITB: "TURBO",
  // Abreviações da FIPE
  LONG: "LONGITUDE", OVER: "OVERLAND", OVERL: "OVERLAND", PERF: "PERFORMANCE", PERFOR: "PERFORMANCE",
  // "Prem." na FIPE é Premier (GM) ou Premium (Toyota/Peugeot) — um rótulo só.
  PREM: "PREMIUM", PREMI: "PREMIUM", PREMIU: "PREMIUM", PREMIER: "PREMIUM", PLAT: "PLATINUM", PLATI: "PLATINUM", DIAMO: "DIAMOND",
  LARAM: "LARAMIE", LAR: "LARAMIE", HURRIC: "HURRICANE", HURR: "HURRICANE",
  COMFOR: "COMFORTLINE", COMFORT: "COMFORTLINE", HIG: "HIGHLINE", HIGH: "HIGHLINE", HIGHL: "HIGHLINE",
  // GM: "LT2"/"LT1" são pacotes da versão LT.
  LT1: "LT", LT2: "LT", LTZ1: "LTZ", LTZ2: "LTZ",
  FIRST: "FIRSTEDITION",
  EXC: "EXCLUSIVE", EXCL: "EXCLUSIVE", EXCLU: "EXCLUSIVE", EXCLUS: "EXCLUSIVE", ADVANCED: "ADVANCE", EXT: "EXTREME", GRSPORT: "GRS", ATTAC: "ATTACK", QUAT: "QUATTRO", QUA: "QUATTRO",
  TRI: "TRITON", TRIT: "TRITON", SAV: "SAVANA", OUTD: "OUTDOOR", OUTDO: "OUTDOOR",
  DYN: "DYNAMIC", DYNA: "DYNAMIC", DYNAMIQ: "DYNAMIC", DYNAMIQUE: "DYNAMIC", RDYN: "RDYNAMIC",
  EXP: "EXPRESSION", SP: "SPORT", ECOBO: "ECOBOOST", EXEC: "EXECUTIVE", CHALL: "CHALLENGE",
  PUP: "PICKUP",
};

/** Pares/trincas de tokens que viram um só (após a normalização). */
const TOKEN_COMBINATIONS: [string[], string][] = [
  [["20", "TFSI"], "20TFSI"], [["40", "TFSI"], "40TFSI"], [["45", "TFSI"], "45TFSI"], [["55", "TFSI"], "55TFSI"],
  [["30", "TDI"], "30TDI"], [["40", "TDI"], "40TDI"],
  [["S", "LINE"], "SLINE"], [["R", "LINE"], "RLINE"], [["GT", "LINE"], "GTLINE"], [["X", "LINE"], "XLINE"],
  [["M", "SPORT"], "MSPORT"],
  [["HIGH", "COUNTRY"], "HIGHCOUNTRY"], [["H", "COUNTRY"], "HIGHCOUNTRY"],
  [["TRAIL", "BOSS"], "TRAILBOSS"], [["BIG", "HORN"], "BIGHORN"],
  [["DIRECT", "SHIFT"], "AUT"], [["S", "TRONIC"], "AUT"],
  [["R", "DYNAMIC"], "RDYNAMIC"], [["R", "DYN"], "RDYNAMIC"], [["R", "T"], "RT"],
  [["X", "GEAR"], "XGEAR"], [["ACTI", "FLEX"], "FLEX"],
  // VW "I-Motion" é o câmbio automatizado.
  [["I", "MOTION"], "AUT"],
  [["FIRST", "EDITION"], "FIRSTEDITION"], [["FIRST", "ED"], "FIRSTEDITION"],
  // "Hurricane 4" é o nome do motor; o "4" solto não é modelo nem versão.
  [["HURRICANE", "4"], "HURRICANE"], [["HURRIC", "4"], "HURRICANE"], [["HURR", "4"], "HURRICANE"],
  // Fiat Strada: "CS Plus" é a cabine (o NBS escreve só "CS"), não a versão.
  [["CS", "PLUS"], "CS"],
  // Jeep: na FIPE a versão Blackhawk do motor Hurricane aparece como "Black Hurricane".
  [["BLACK", "HURRICANE"], "BLACKHAWK HURRICANE"], [["BLACK", "HURRIC"], "BLACKHAWK HURRICANE"],
];

/**
 * Palavras que mudam o MODELO (não a versão): "Hilux SW4" ≠ "Hilux",
 * "Corolla Cross" ≠ "Corolla". Se só um dos lados tem, o candidato é descartado.
 */
const FAMILIA_OBRIGATORIA = new Set(["SW4", "SW", "CROSS", "EVOQUE", "VELAR", "OROCH", "STEPWAY", "CABRIO"]);

/**
 * Número/código que completa o nome do modelo logo após ele: "Tiggo 7" ≠
 * "Tiggo 5X", "Haval H6" ≠ "Haval H9", "XC90 T8". (V6/I6 é motor, não modelo.)
 */
const SUFIXO_MODELO_RE = /^([0-9]{1,2}[A-Z]?|(?![VI][0-9])[A-Z][0-9]{1,2})$/;

function sufixoModelo(p: Perfil): string | null {
  const t = p.geral[1];
  return t && SUFIXO_MODELO_RE.test(t) ? t : null;
}

const CYLINDER_RE = /^[1-9]\.[0-9]$/;

function grupoAtributo(t: string): string | null {
  for (const [g, def] of Object.entries(ATRIBUTOS)) if (def.valores.has(t)) return g;
  return null;
}

function tokenWeight(t: string): number {
  if (STOPWORDS.has(t)) return 0;
  // Potência ("163CV") não discrimina — a FIPE nem sempre escreve.
  if (/^[0-9]+CV$/.test(t)) return 0;
  if (CRITICAL_TOKENS.has(t)) return 3;
  if (IMPORTANT_TOKENS.has(t)) return 2;
  return 1;
}

function normalize(s: string): string {
  return (
    s
      .toUpperCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      // "Limited+" é OUTRA versão que "Limited": não pode sumir na limpeza.
      .replace(/([A-Z0-9])\+/g, "$1PLUS")
      // Hífen dentro de palavra une: GR-S, D-4D, F-150, HPE-S, R-Dynamic, C-200.
      .replace(/([A-Z0-9])-(?=[A-Z0-9])/g, "$1")
      // Potência em kW ("ORA 03 48 KW") não é parte do nome.
      .replace(/\b\d+\s?KW\b/g, " ")
      // Letra colada na cilindrada ("Max Drive1.5 TB") → "DRIVE 1.5".
      .replace(/([A-Z])(\d\.\d)/g, "$1 $2")
      // "1.5T"/"2.5TB" = 1.5/2.5 turbo; "2.8TDI" = 2.8 TDI.
      .replace(/(\d\.\d)TB?\b/g, "$1 TURBO")
      .replace(/(\d\.\d)(TDI|TSI|TFSI)\b/g, "$1 $2")
      // "SDRIVE20I"/"XDRIVE30E"/"PHEV19" (NBS) → "SDRIVE 20I"/"PHEV 19", como a FIPE escreve.
      .replace(/\b([SX]DRIVE|P?HEV)(\d)/g, "$1 $2")
      // Ponto só sobrevive como separador decimal de cilindrada ("2.8").
      .replace(/(\d)\.(?=\d)/g, "$1§")
      .replace(/[^A-Z0-9§\s]/g, " ")
      .replace(/§/g, ".")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Último token de 1 letra no nome do NBS: é o câmbio/combustível cortado pelo
 * limite de 30 caracteres ("... 4P A", "... INTERCOOLER D"). Só no fim do nome
 * e só do lado do NBS — no meio ("COOPER S", "R-DYNAMIC S") é versão.
 */
const LETRA_FINAL_NBS: Record<string, string> = { A: "AUT", M: "MEC", D: "DIESEL" };

function tokens(s: string, ehNbs = false): string[] {
  let toks = normalize(s)
    .split(" ")
    .filter((t) => t.length > 0);

  // "GLB 200" / "C 200" / "XC 60" / "GLC 220D" (nome do modelo, 1ª posição),
  // "TD 350" e "320 IA" → um token, como a FIPE escreve. Fora da 1ª posição
  // não junta: "JETTA GLI 350 TSI" não pode virar "GLI350".
  const juntos: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const a = toks[i];
    const b = toks[i + 1];
    if (b && (i === 0 ? /^[A-Z]{1,3}$/.test(a) : a === "TD") && /^[0-9]{2,3}[A-Z]?$/.test(b)) {
      juntos.push(a + b);
      i++;
    } else if (b && /^[0-9]{3}$/.test(a) && /^(I|IA|D|E)$/.test(b)) {
      juntos.push(a + b);
      i++;
    } else {
      juntos.push(a);
    }
  }
  toks = juntos;

  for (const [seq, joined] of TOKEN_COMBINATIONS) {
    for (let i = 0; i + seq.length <= toks.length; i++) {
      if (seq.every((t, k) => toks[i + k] === t)) toks.splice(i, seq.length, ...joined.split(" "));
    }
  }

  const out = toks.map((t) => SINONIMOS[t] ?? t);
  // "HSE L." / "HSE Lux." (FIPE) = HSE Luxury: "L" logo após uma versão.
  for (let i = 1; i < out.length; i++) if (out[i] === "L" && TRIM_TOKENS.has(out[i - 1])) out[i] = "LUXURY";
  if (ehNbs && out.length > 1) {
    const ult = out[out.length - 1];
    if (LETRA_FINAL_NBS[ult]) out[out.length - 1] = LETRA_FINAL_NBS[ult];
  }
  return out;
}

type Perfil = {
  /** Tokens com peso > 0 que não são atributo, em ordem. */
  geral: string[];
  atributos: Map<string, Set<string>>;
  cilindradas: Set<string>;
  /**
   * Palavras logo após "/" que não aparecem no resto do nome: na FIPE são
   * ALTERNATIVAS ("307 Feline/Griff/Premi.", "Si4 SE 2.0 Aut.5p/Flex"). Contam
   * como acerto se o NBS tiver, mas não penalizam nem disparam as travas.
   */
  alternativos: Set<string>;
};

const ALTERNATIVA_RE = /\/\s*([A-Za-z]+)/g;

function perfil(nome: string, ehNbs = false): Perfil {
  const geral: string[] = [];
  const atributos = new Map<string, Set<string>>();
  const cilindradas = new Set<string>();
  const principal = tokens(nome.replace(ALTERNATIVA_RE, " "), ehNbs);
  const presentes = new Set(principal);
  const alternativos = new Set(
    [...nome.matchAll(ALTERNATIVA_RE)].flatMap((m) => tokens(m[1])).filter((t) => !presentes.has(t) && tokenWeight(t) > 0),
  );
  for (const t of principal) {
    if (CYLINDER_RE.test(t)) {
      cilindradas.add(t);
      continue;
    }
    const g = grupoAtributo(t);
    if (g) {
      if (!atributos.has(g)) atributos.set(g, new Set());
      atributos.get(g)!.add(t);
      continue;
    }
    if (tokenWeight(t) > 0) geral.push(t);
  }
  return { geral, atributos, cilindradas, alternativos };
}

function intersecta(a: Set<string>, b: Set<string>): boolean {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

export function findMarca(nbsMarca: string, fipeMarcas: FipeMarca[]): FipeMarca | null {
  const alvo = nbsMarca.trim();
  const upper = alvo.toUpperCase();
  const aliasName = MARCA_ALIASES[upper];

  const candidates = aliasName ? [aliasName, alvo] : [alvo];

  for (const cand of candidates) {
    const candN = normalize(cand);
    const direct = fipeMarcas.find((m) => normalize(m.nome) === candN);
    if (direct) return direct;

    const prefix = fipeMarcas.find((m) => {
      const mn = normalize(m.nome);
      return mn.startsWith(candN.slice(0, Math.max(3, Math.floor(candN.length * 0.7))));
    });
    if (prefix) return prefix;
  }

  return null;
}

type ModeloMatch = { modelo: FipeModelo; score: number };

/**
 * Combustível canônico do campo do NBS: aceita o código numérico
 * (`COMBUSTIVEL_POR_CODIGO_NBS`) ou o nome ("Diesel", "Flex").
 */
export function combustivelDoNbs(combNbs: string | null | undefined): string | null {
  if (!combNbs) return null;
  const bruto = combNbs.toUpperCase().trim();
  const t = COMBUSTIVEL_POR_CODIGO_NBS[bruto] ?? SINONIMOS[bruto] ?? bruto;
  return ATRIBUTOS.combustivel.valores.has(t) ? t : null;
}

/** Prioridade quando o nome declara mais de um ("DIESEL MHEV" → diesel; "HYBRID FLEX" → híbrido). */
const ORDEM_COMBUSTIVEL = ["DIESEL", "HIBRIDO", "ELETRICO", "FLEX", "GASOLINA", "ETANOL"];

/**
 * Combustível do carro para escolher o ANO FIPE: o declarado no nome do NBS
 * (mais confiável) ou, se o nome cala, o do código. Passar isto ao `findAno`.
 */
export function combustivelEfetivo(nbsModelo: string, combNbs: string | null | undefined): string | null {
  const doNome = perfil(nbsModelo, true).atributos.get("combustivel");
  const doCodigo = combustivelDoNbs(combNbs);
  if (doNome && doNome.size > 0) {
    // Diesel com hibridização leve (MHEV): a FIPE rotula o ano como "Híbrido"
    // ("Discovery Sp. SE R-Dyn 2.0 TB Die.(Híb.)"). Nome diesel + híbrido no
    // nome ou no código → aceita os dois rótulos, e só eles.
    if (doNome.has("DIESEL") && (doNome.has("HIBRIDO") || doCodigo === "HIBRIDO")) return DIESEL_HIBRIDO;
    return ORDEM_COMBUSTIVEL.find((c) => doNome.has(c)) ?? null;
  }
  return doCodigo;
}

/** Combustível "diesel híbrido" (só para o ano FIPE — ver `combustivelEfetivo`). */
const DIESEL_HIBRIDO = "DIESEL_HIBRIDO";

/**
 * Match com score ponderado e travas de versão.
 *
 * Um candidato FIPE é DESCARTADO (não vira nem sugestão) quando:
 *   - o nome do modelo não bate: o 1º token do NBS tem que estar na FIPE e o
 *     1º token da FIPE tem que estar no NBS ("COMPASS" ≠ "Commander", "X1" ≠ "320iA");
 *   - só um dos lados tem SW4/CROSS/CABRIO ("Hilux SW4" ≠ "Hilux", "Corolla Cross" ≠ "Corolla");
 *   - cilindrada declarada dos dois lados e diferente (2.0 ≠ 2.8);
 *   - combustível/câmbio/tração/cabine/portas declarados no NOME dos dois lados
 *     e disjuntos (Aut. ≠ Mec., 4x4 ≠ 4x2, CD ≠ CS, Diesel ≠ Flex, 2p ≠ 4p);
 *   - versão: a FIPE declara uma versão que o NBS não tem (XLS ≠ XLT,
 *     Highline ≠ "Hig.Ultimate", Limited ≠ Limited+), ou o NBS declara versão e
 *     o candidato não tem nenhuma delas. Se o NBS não declara versão, vale a
 *     versão-base da FIPE; sem base, só passa se a FIPE tiver UMA versão só
 *     (ZR-V = só Touring) — com duas ou mais, não há como saber qual é.
 *
 * O combustível vindo do CÓDIGO do NBS (não do nome) é só indício: o cadastro
 * tem erro (Ranger Flex com código de diesel), então conflito pesa contra mas
 * não descarta, e acerto não conta como evidência.
 *
 * Para os que sobram:
 *   score = acertos / (peso_nbs + 0.5 × crítico_extra_fipe + 0.25 × outro_extra_fipe) + 0.1
 * onde atributos (combustível, câmbio, tração, cabine, portas, cilindrada) só
 * entram quando os DOIS lados declaram — a FIPE não escreve "Gasolina" nem "CD" em SUV.
 * O +0.1 é o bônus histórico de nome do modelo (hoje garantido pela trava),
 * mantido pra não deslocar a escala de `FIPE_SCORE_MIN`. Sem evidência além do
 * nome do modelo (e da cilindrada), o score fica abaixo do mínimo: vira
 * sugestão pro drawer, nunca preço confirmado.
 */
export function findModelos(
  nbsModelo: string,
  fipeModelos: FipeModelo[],
  topN = 5,
  combNbs: string | null = null,
): ModeloMatch[] {
  const nbs = perfil(nbsModelo, true);
  if (nbs.geral.length === 0) return [];

  // Combustível do código do NBS: só quando o nome não declara (ver acima).
  const combCodigo = nbs.atributos.has("combustivel") ? null : combustivelDoNbs(combNbs);

  const nbsSet = new Set(nbs.geral);
  const nbsWeight = nbs.geral.reduce((s, t) => s + tokenWeight(t), 0);
  const nbsHead = nbs.geral[0];
  const nbsTrims = nbs.geral.filter((t) => TRIM_TOKENS.has(t));

  type Candidato = ModeloMatch & {
    acertoAtrib: number;
    trimsExtras: string;
    confirmaComb: boolean;
    assinatura: string;
    /** Palavras do nome FIPE (peso > 0, fora atributos) que o NBS não tem. */
    extras: Set<string>;
    /** Palavras do NBS que o nome FIPE tem. */
    cobre: Set<string>;
    /** Nome FIPE declara híbrido. */
    hibrido: boolean;
  };
  const combNbsDeclarado = nbs.atributos.get("combustivel") ?? (combCodigo ? new Set([combCodigo]) : null);
  const combNome = nbs.atributos.get("combustivel");
  const exigeHibrido = !!combNome?.has("HIBRIDO") && !combNome.has("DIESEL");
  const scored: Candidato[] = [];
  for (const m of fipeModelos) {
    const fipe = perfil(m.nome);
    if (fipe.geral.length === 0) continue;
    const fipeSet = new Set([...fipe.geral, ...fipe.alternativos]);

    // Trava 1: nome do modelo, nos dois sentidos. Exceções: a FIPE prefixa o
    // modelo-pai ("DUSTER OROCH" ↔ NBS "OROCH") ou começa pela sub-família
    // ("STEPWAY Iconic" ↔ NBS "SANDERO ... STEPWAY ICONIC").
    const fipeHead = fipe.geral[0];
    const headNbsOk = fipeSet.has(nbsHead) || FAMILIA_OBRIGATORIA.has(fipeHead);
    const headFipeOk = nbsSet.has(fipeHead) || fipe.geral[1] === nbsHead;
    if (!headNbsOk || !headFipeOk) continue;
    // Trava 2: sub-família (SW4, CROSS, OROCH...) e número do modelo (Tiggo 7 × 5X).
    let familiaOk = true;
    for (const f of FAMILIA_OBRIGATORIA) if (nbsSet.has(f) !== fipeSet.has(f)) familiaOk = false;
    const sufNbs = sufixoModelo(nbs);
    const sufFipe = sufixoModelo(fipe);
    if (sufNbs && !fipeSet.has(sufNbs)) familiaOk = false;
    if (sufFipe && !nbsSet.has(sufFipe)) familiaOk = false;
    if (!familiaOk) continue;
    // Trava 3: cilindrada.
    if (nbs.cilindradas.size > 0 && fipe.cilindradas.size > 0 && !intersecta(nbs.cilindradas, fipe.cilindradas)) continue;
    // Trava 4: atributos declarados no nome dos dois lados.
    let acertoAtrib = 0;
    let faltaAtrib = 0;
    let conflito = false;
    for (const [g, def] of Object.entries(ATRIBUTOS)) {
      const a = nbs.atributos.get(g);
      const b = fipe.atributos.get(g);
      if (!a) continue;
      if (!b) {
        // A FIPE omite "Gasolina" e, muitas vezes, "Flex"; Diesel/Híbrido/Elétrico
        // ela costuma declarar. Sem trava (há nomes que omitem), mas o NBS diesel
        // contra um nome FIPE mudo perde para o candidato que declara Diesel.
        if (g === "combustivel" && intersecta(a, COMBUSTIVEL_DECLARADO)) faltaAtrib += def.peso;
        continue;
      }
      if (!intersecta(a, b)) {
        conflito = true;
        continue;
      }
      acertoAtrib += def.peso;
      // "Dies Aut.(Híb.)" contra NBS só "Diesel": a FIPE declara algo a mais.
      for (const v of b) if (!a.has(v)) faltaAtrib += def.peso;
    }
    if (conflito) continue;
    const acertoAtribSemCilindrada = acertoAtrib;
    if (nbs.cilindradas.size > 0 && fipe.cilindradas.size > 0) acertoAtrib += 2;
    // Combustível pelo código: indício, não trava.
    let acertoCodigo = 0;
    const combFipe = fipe.atributos.get("combustivel");
    if (combCodigo && combFipe) {
      if (combFipe.has(combCodigo)) acertoCodigo = ATRIBUTOS.combustivel.peso;
      else faltaAtrib += ATRIBUTOS.combustivel.peso * 2;
    } else if (combCodigo && !combFipe && COMBUSTIVEL_DECLARADO.has(combCodigo)) {
      faltaAtrib += ATRIBUTOS.combustivel.peso;
    }
    // Trava 5: versão. A FIPE não pode declarar versão que o NBS não tem; se o
    // NBS declara, o candidato tem que ter ao menos uma delas.
    const fipeTrims = fipe.geral.filter((t) => TRIM_TOKENS.has(t));
    const trimsExtras = fipeTrims.filter((t) => !nbsSet.has(t));
    if (nbsTrims.length > 0 && trimsExtras.length > 0) continue;
    const trimConfirmado = nbsTrims.some((t) => fipeSet.has(t));
    if (nbsTrims.length > 0 && !trimConfirmado) continue;

    let intersectWeight = 0;
    let acertosGerais = 0;
    for (const t of nbsSet) {
      if (!fipeSet.has(t)) continue;
      intersectWeight += tokenWeight(t);
      acertosGerais++;
    }
    // Só o nome do modelo em comum, sem cilindrada nem atributo batendo, não é
    // evidência de nada (ex.: NBS "HILUX SWSRXA4FD" × "Hilux 4x2 2.4 Diesel").
    if (nbsSet.size >= 2 && acertosGerais < 2 && acertoAtrib === 0) continue;

    let extraFipe = 0;
    for (const t of new Set(fipe.geral)) {
      if (nbsSet.has(t)) continue;
      extraFipe += CRITICAL_TOKENS.has(t) ? tokenWeight(t) * 0.5 : tokenWeight(t) * 0.25;
    }

    const denom = Math.max(1, nbsWeight + acertoAtrib + acertoCodigo + faltaAtrib + extraFipe);
    let score = (intersectWeight + acertoAtrib + acertoCodigo) / denom + 0.1;
    // Evidência mínima pra CONFIRMAR: além do nome do modelo (e da cilindrada),
    // precisa bater versão, um atributo do nome (combustível/câmbio/tração/
    // cabine/portas) ou outra palavra. "DUSTER 1.6" sozinho não diz qual Duster
    // é: o candidato fica como sugestão (abaixo do mínimo), não como preço.
    const temEvidencia = trimConfirmado || acertoAtribSemCilindrada > 0 || acertosGerais >= 2;
    if (!temEvidencia) score = Math.min(score, FIPE_SCORE_MIN - 0.01);
    // Confirma o combustível do NBS (nome ou código), inclusive em "…/Flex".
    const combDeclaradoFipe = new Set([
      ...(fipe.atributos.get("combustivel") ?? []),
      ...[...fipe.alternativos].filter((t) => ATRIBUTOS.combustivel.valores.has(t)),
    ]);
    const confirmaComb = !!combNbsDeclarado && intersecta(combNbsDeclarado, combDeclaradoFipe);
    if (score > 0.15) {
      scored.push({
        modelo: m,
        score,
        acertoAtrib,
        trimsExtras: [...new Set(trimsExtras)].sort().join(" "),
        confirmaComb,
        assinatura: [...new Set(tokens(m.nome))].sort().join(" "),
        extras: new Set(fipe.geral.filter((t) => !nbsSet.has(t))),
        cobre: new Set([...nbsSet].filter((t) => fipeSet.has(t))),
        hibrido: !!fipe.atributos.get("combustivel")?.has("HIBRIDO"),
      });
    }
  }

  // Trava 5: NOME do NBS declara híbrido (não diesel MHEV) e a família tem
  // versão híbrida na FIPE → só ela serve. "TIGGO 5X PRO ... FLEX HYBRID" não é
  // o "Turbo Flex" a combustão, mesmo que "Flex" bata (híbrido prevalece sobre
  // flex). Família sem nenhuma versão híbrida declarada (Wey 07, só PHEV, a
  // FIPE não escreve "Híbrido") segue sem a trava.
  if (exigeHibrido && scored.some((c) => c.hibrido)) {
    for (let i = scored.length - 1; i >= 0; i--) if (!scored[i].hibrido) scored.splice(i, 1);
  }

  // NBS sem versão: vale a versão-base; sem base, só uma versão única na FIPE.
  let aceitos = scored;
  if (nbsTrims.length === 0) {
    const base = scored.filter((c) => c.trimsExtras === "");
    const versoes = new Set(scored.map((c) => c.trimsExtras));
    aceitos = base.length > 0 ? base : versoes.size === 1 ? scored : [];
    // Versões fora da lista de versões ("Lo. Night Eagle", "Sahara", "Willys")
    // também deixam o NBS sem versão ambíguo. Só confirma quem tem o MENOR
    // conjunto de palavras a mais, contido no de todos os outros (a base de
    // fato); se não há um mínimo comum, nenhum confirma — viram sugestões.
    // A comparação é só entre os que cobrem o máximo do nome do NBS: quem perde
    // uma palavra que outro tem ("TIGUAN 1.4 TSI" × NBS "… ALLSPACE") não confirma.
    const contido = (a: Set<string>, b: Set<string>) => [...a].every((t) => b.has(t));
    const estrito = (a: Set<string>, b: Set<string>) => a.size < b.size && contido(a, b);
    const elegiveis = aceitos.filter((c) => c.score >= FIPE_SCORE_MIN);
    const completos = elegiveis.filter((c) => !elegiveis.some((o) => estrito(c.cobre, o.cobre)));
    const minimos = completos.filter((c) => completos.every((o) => contido(c.extras, o.extras)));
    for (const c of elegiveis) if (!minimos.includes(c)) c.score = FIPE_SCORE_MIN - 0.01;
  }

  // Ordem: acima do mínimo primeiro; entre esses, quem CONFIRMA o combustível
  // do NBS vence quem se cala ("2008 GT … Flex" × "2008 GT … 200", que é o
  // híbrido 2026+); depois score e atributos confirmados.
  const acima = (c: Candidato) => (c.score >= FIPE_SCORE_MIN ? 1 : 0);
  const ordenados = aceitos.sort(
    (a, b) =>
      acima(b) - acima(a) ||
      Number(b.confirmaComb) - Number(a.confirmaComb) ||
      b.score - a.score ||
      b.acertoAtrib - a.acertoAtrib,
  );
  // Empate exato entre nomes diferentes (Aut × Mec, 4x2 × 4x4, Hatch × Sedan
  // que o NBS não declara): a ordem da lista FIPE não é critério. Nenhum
  // confirma — os dois ficam como sugestão pro drawer.
  const [p, q] = ordenados;
  if (
    p &&
    q &&
    acima(p) &&
    p.confirmaComb === q.confirmaComb &&
    Math.abs(p.score - q.score) < 1e-9 &&
    p.acertoAtrib === q.acertoAtrib &&
    p.assinatura !== q.assinatura
  ) {
    // Nenhum confirma — nem um 3º colocado, que perdeu justamente para os empatados.
    for (const c of ordenados) if (c.score >= FIPE_SCORE_MIN) c.score = FIPE_SCORE_MIN - 0.01;
  }
  return ordenados.slice(0, topN).map(({ modelo, score }) => ({ modelo, score }));
}

/**
 * Distância máxima (em anos) tolerada no fallback do `findAno`.
 *
 * Antes não havia limite: uma Ranger 2024 sem geração correspondente caía no ano
 * mais próximo disponível — que podia ser 2005 — e herdava o preço daquela geração
 * (caso real: FIPE de R$ 75.042 numa Ranger Limited+ 2024 de ~R$ 280 mil).
 * Fora dessa janela preferimos NENHUM match a um match errado.
 */
export const ANO_DIST_MAX = 1;

export function findAno(
  anoModeloNbs: number | null,
  combNbs: string | null,
  fipeAnos: FipeAno[],
): FipeAno | null {
  // Sem ano do NBS não há como escolher: devolver `fipeAnos[0]` é o mesmo
  // "pega o primeiro da lista" que produziu Ranger 2026 casada com 2012 — só
  // que sem nem a distância de ano pra limitar o estrago. Hoje nenhum registro
  // de `veiculos`/`vendas` tem ano_modelo nulo, então isso está inerte; se um
  // import degradado passar a produzir nulos, a resposta certa é "sem FIPE".
  if (!anoModeloNbs) return null;

  // Aceita o código do NBS ("22") além do nome — ver `combustivelDoNbs`.
  const combCanonico = combNbs?.trim().toUpperCase() === DIESEL_HIBRIDO ? DIESEL_HIBRIDO : combustivelDoNbs(combNbs);
  const aceitos = combCanonico ? COMBUSTIVEL_ANO_COMPATIVEL[combCanonico] : null;

  // O sufixo do ano na FIPE é o combustível ("2025 Flex", "2026 Híbrido").
  // Combustível incompatível nunca é aceito — nem no ano exato, nem no
  // fallback por distância: Flex 2025 não pode virar "2026 Híbrido".
  const opcoes = fipeAnos
    .map((a) => {
      const [anoTxt, ...resto] = a.nome.split(" ");
      const y = parseInt(anoTxt, 10);
      const comb = combustivelDoAnoFipe(resto.join(" "));
      return { ano: a, y, comb };
    })
    .filter((o) => Number.isFinite(o.y) && (!aceitos || !o.comb || aceitos.includes(o.comb)));

  // Ano exato: o mesmo combustível antes do compatível (Flex antes de Gasolina).
  const noAno = opcoes.filter((o) => o.y === anoModeloNbs);
  if (noAno.length > 0) return (noAno.find((o) => o.comb === combCanonico) ?? noAno[0]).ano;

  const best = opcoes
    .map((o) => ({ ...o, dist: Math.abs(o.y - anoModeloNbs) }))
    .sort((a, b) => a.dist - b.dist)[0];
  if (!best || best.dist > ANO_DIST_MAX) return null;
  return best.ano;
}

/** `true` se o ano FIPE escolhido é o próprio ano-modelo do NBS (não veio do fallback por distância). */
export function anoFipeExato(anoModeloNbs: number | null, ano: FipeAno): boolean {
  return anoModeloNbs != null && parseInt(ano.nome.split(" ")[0], 10) === anoModeloNbs;
}

/**
 * Combustíveis de ano FIPE aceitos para cada combustível do NBS. A FIPE já
 * rotulou flex como "Gasolina" (tabelas antigas) e híbrido como gasolina/flex
 * antes de existir o rótulo "Híbrido"; o inverso não vale.
 */
const COMBUSTIVEL_ANO_COMPATIVEL: Record<string, string[]> = {
  FLEX: ["FLEX", "GASOLINA"],
  GASOLINA: ["GASOLINA", "FLEX"],
  DIESEL: ["DIESEL"],
  DIESEL_HIBRIDO: ["DIESEL", "HIBRIDO"],
  HIBRIDO: ["HIBRIDO", "GASOLINA", "FLEX"],
  ELETRICO: ["ELETRICO"],
  ETANOL: ["ETANOL", "FLEX"],
};

function combustivelDoAnoFipe(sufixo: string): string | null {
  const t = normalize(sufixo);
  if (!t) return null;
  if (t.startsWith("FLEX")) return "FLEX";
  if (t.startsWith("GASOLINA")) return "GASOLINA";
  if (t.startsWith("DIESEL")) return "DIESEL";
  if (t.startsWith("HIBRIDO")) return "HIBRIDO";
  if (t.startsWith("ELETRICO")) return "ELETRICO";
  if (t.startsWith("ALCOOL")) return "ETANOL";
  return null;
}
