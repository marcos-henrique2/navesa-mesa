/**
 * Matcher FIPE × nomes reais do NBS — picapes/SUVs diesel e afins.
 *
 * Em 11/12/2026 o pátio Aeroporto tinha 72 carros sem FIPE e 21 com score < 0.6.
 * Causas (todas cobertas abaixo, com os nomes EXATOS do NBS, truncados em 50
 * chars, e da tabela FIPE v1):
 *   - abreviações: "Die."/"Dies." vs DIESEL, "TB" vs TURBO, "Aut." vs AUTOMATICO,
 *     "LONG."/"Overl."/"Plat."/"H.Country", "GR-S" partido em "GR"+"S", "Limited+"
 *     virando "Limited" (versão diferente!);
 *   - câmbio/tração como stopword: "Ranger XLT 3.2 Aut." empatava com a versão
 *     manual (sem o ano do carro) e "XLS 4x4" casava com "XLS 4x2";
 *   - nome do modelo sem trava: COMPASS casava Commander, X1 casava 320iA,
 *     HILUX SW4 casava "Hilux CD", COROLLA CROSS casava Corolla Fielder;
 *   - versão sem trava: TERRITORY Titanium empatava com SEL.
 *
 * Regra de ouro: versão errada é PIOR que FIPE em branco.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { findMarca, findModelos } from "@/lib/fipe/matcher";
import { FIPE_SCORE_MIN } from "@/lib/fipe/batch";
import type { FipeMarca, FipeModelo } from "@/lib/fipe/types";

function lista(nomes: string[]): FipeModelo[] {
  return nomes.map((nome, i) => ({ codigo: i + 1, nome }));
}

/** Melhor candidato (ou null) — o que o batch usa. */
function melhor(nbs: string, fipe: FipeModelo[]): { nome: string; score: number } | null {
  const r = findModelos(nbs, fipe, 1, null)[0];
  return r ? { nome: r.modelo.nome, score: r.score } : null;
}

function assertCasa(nbs: string, fipe: FipeModelo[], esperado: string) {
  const r = melhor(nbs, fipe);
  assert.ok(r, `"${nbs}" deveria casar com "${esperado}", não casou com nada`);
  assert.equal(r.nome, esperado, `"${nbs}"`);
  assert.ok(r.score >= FIPE_SCORE_MIN, `"${nbs}" → "${esperado}" com score ${r.score.toFixed(3)} < ${FIPE_SCORE_MIN}`);
}

function assertNaoCasa(nbs: string, fipe: FipeModelo[]) {
  const r = melhor(nbs, fipe);
  assert.equal(r, null, `"${nbs}" não deveria casar, casou com "${r?.nome}"`);
}

// ─── Listas FIPE reais (recortes da API v1, dez/2026) ────────────────────────

const RANGER = lista([
  "Ranger Black 2.0 4x2 CD TB Diesel Aut.",
  "Ranger FX4 3.2 20V 4x4 CD Diesel Aut.",
  "Ranger Limited 3.0 PSE 4x4 CD TB Diesel",
  "Ranger Limited 3.0 V6 4x4 CD TB Die. Aut",
  "Ranger Limited 3.2 4x4 CD Diesel Aut.",
  "Ranger Limited+ 3.0 V6 4x4 CD TB Die Aut",
  "Ranger Raptor 3.0 V6 Bi-Turbo 4WD AUT.",
  "Ranger Storm 3.2 20V 4x4 CD Diesel Aut.",
  "Ranger XL 2.0 4x4 CD Diesel Mec. ",
  "Ranger XLS 2.0 4x2 CD Diesel Aut. ",
  "Ranger XLS 2.0 4x4 CD Diesel Aut. ",
  "Ranger XLS 3.0 PSE 163cv 4x2 CD TB Dies.",
  "Ranger XLS 3.0 PSE 163cv 4x4 CD TB Dies.",
  "Ranger XLS 3.0 V6 4x4 CD Diesel Aut. ",
  "Ranger XLS 3.2 20V 4x4 CD Diesel Aut.",
  "Ranger XLT 3.0 V6 4x4 CD TB  Die. Aut.",
  "Ranger XLT 3.2 20V 4x4 CD Diesel",
  "Ranger XLT 3.2 20V 4x4 CD Diesel Aut.",
  "TERRITORY SEL 1.5 GTDi EcoBoost Aut.",
  "TERRITORY Titanium 1.5 GTDi EcoBo. Aut.",
]);

const TOYOTA = lista([
  "Corolla Altis 1.8 16V Aut. (Híbrido)",
  "Corolla Altis Prem. 1.8 Aut. (Híbrido)",
  "Corolla Cross XRX 1.8 16V Aut. (Híbrido)",
  "Corolla Cross XRX 2.0 16V Flex Aut.",
  "Corolla Fielder SW SE-G 1.8 Flex 16V Aut",
  "Corolla XEi 2.0 Flex 16V Aut.",
  "Hilux CD 4x4 2.8  Diesel Aut.",
  "Hilux CD GR-S 4x4 2.8 TDI Dies. Aut.",
  "Hilux CD SR 4x4 2.8 TDI Diesel Aut.",
  "Hilux CD SR CHALL. 4x4 2.8 TDI Dies Aut.",
  "Hilux CD SRV 4x4 2.8 TDI Diesel Aut.",
  "Hilux CD SRX 4x4 2.8 TDI 16V Diesel Aut.",
  "Hilux CD SRX Limited 4x4 2.8 TDI Die.Aut",
  "Hilux CD SRX Plus 4x4 2.8 TDI Die. Aut.",
  "Hilux SW4 4x4 2.8 Diesel",
  "Hilux SW4 Diamond 2.8 TB 4x4 Die. Aut.",
  "Hilux SW4 GRS 2.8 TB 4x4 Diesel Aut.",
  "Hilux SW4 SRX 4x4 2.8 TDI 16V Dies. Aut.",
  "Hilux SW4 SRX Diamo. 4x4 2.8 TB Die Aut.",
  "Hilux SW4 SRX Plat. 4x4 2.8 TB Die. Aut.",
]);

const RAM = lista([
  "RAMPAGE LAR. HURR. 4 2.0 TB CD 4X4  Aut.",
  "RAMPAGE LARAMIE 2.0 TB CD 4X4 Die. Aut.",
  "RAMPAGE LARAMIE 2.0 TURBO CD 4X4 Aut.",
  "RAMPAGE R/T HURRICANE 2.0 TURBO CD 4X4 Aut.",
  "RAMPAGE REBEL 2.0 TB CD 4X4 Diesel Aut.",
  "RAMPAGE REBEL HURR.4 2.0 TB CD 4X4 Aut.",
  "RAMPAGE REBEL IGNIT. 2.0 TB CD 4X4 Aut.",
]);

const JEEP = lista([
  "COMPASS LIMITED 2.0 4x4 Diesel 16V Aut.",
  "COMPASS LONG. T270 1.3 TB 4x2 Flex Aut.",
  "COMPASS LONG. TD 350 2.0 4x4 Diesel Aut.",
  "COMPASS TRAILHAWK 2.0 4x4 Dies. 16V Aut.",
  "COMPASS TRAILHAWK TD350 2.0 4x4 Die. Aut",
  "Commander Black Hurricane 2.0 4x4 TB Aut",
  "Commander Black Hurricane 2.0 4x4 TB Flex Aut.",
  "Commander Limited TD380 2.0 4x4 Die.Aut.",
  "Commander Longitude T270 1.3 TB Flex Aut",
  "Commander Overl. TD380 2.0 4x4 Die. Aut.",
  "Commander Overland Hurric 2.0 4x4 TB Aut",
]);

const S10 = lista([
  "S10 Blazer  DTi 2.8 4x2 Turbo Diesel",
  "S10 P-Up H.Country 2.8 4x4 CD Dies.Aut.",
  "S10 Pick-Up LT 2.8 TDI 4x4 CD Diesel",
  "S10 Pick-Up LT 2.8 TDI 4x4 CD Diesel Aut",
  "S10 Pick-Up LTZ 2.8 TDI 4x4 CD Dies.Aut",
  "S10 Pick-Up Z71 2.8 TDI 4x4 CD Dies. Aut",
]);

const LAND_ROVER = lista([
  "Discovery R-Dynamic S 3.0 4x4 Die (Hib.)",
  "Discovery S 3.0 V6 4x4 TD6 Diesel Aut.",
  "Discovery Sp. SE 2.0 4x4 Dies Aut.(Híb.)",
  "Discovery Sp. SE R-Dyn 2.0 TB Die.(Híb.)",
  "Discovery Sport HSE 2.0 4x4 Diesel Aut.",
  "Discovery Sport SE 2.2 4x4 Diesel Aut.",
]);

// ─── Acertos ─────────────────────────────────────────────────────────────────

test("Ranger 3.0 V6 Limited+ (NBS) casa Limited+ — não a Limited, nem a 3.0 PSE antiga", () => {
  assertCasa("RANGER 3.0 V6 TURBO DIESEL CD LIMITED+ 4X4 AUTOMÁT", RANGER, "Ranger Limited+ 3.0 V6 4x4 CD TB Die Aut");
});

test("Ranger 3.0 V6 Limited (NBS) casa Limited V6 — não a Limited+", () => {
  assertCasa("RANGER 3.0 V6 TURBO DIESEL CD LIMITED 4X4 AUTOMATI", RANGER, "Ranger Limited 3.0 V6 4x4 CD TB Die. Aut");
});

test("Ranger 3.2 XLT automática casa a versão Aut. (a manual não tem os anos 2019+)", () => {
  assertCasa("RANGER 3.2 XLT 4X4 CD 20V DIESEL 4P AUTOMATICO", RANGER, "Ranger XLT 3.2 20V 4x4 CD Diesel Aut.");
});

test("Ranger 2.0 XLS 4X4 casa a 4x4, não a 4x2", () => {
  assertCasa("RANGER 2.0 TURBO DIESEL CD XLS 4X4 AUTOMÁTICO", RANGER, "Ranger XLS 2.0 4x4 CD Diesel Aut. ");
});

test("Ranger XLS 3.0 (nova geração) casa XLS 3.0 V6 Aut. — nunca XLT", () => {
  assertCasa("RANGER XLS CD 3.0 4X4 AUTOMATICA", RANGER, "Ranger XLS 3.0 V6 4x4 CD Diesel Aut. ");
});

test("Territory Titanium casa Titanium (\"EcoBo.\"), não SEL", () => {
  assertCasa("TERRITORY 1.5 ECOBOOST GTDI GASOLINA TITANIUM AUTO", RANGER, "TERRITORY Titanium 1.5 GTDi EcoBo. Aut.");
});

test("Hilux SW4 SRX 7 lugares (D-4D) casa SW4 SRX — não Hilux CD, não Platinum/Diamond", () => {
  assertCasa("HILUX SW4 2.8 D-4D TURBO DIESEL SRX 7L 4X4 AUTOMÁT", TOYOTA, "Hilux SW4 SRX 4x4 2.8 TDI 16V Dies. Aut.");
});

test("Hilux SW4 SRX Platinum casa \"SRX Plat.\"", () => {
  assertCasa("HILUX SW4 2.8 D-4D TURBO DIESEL SRX PLATINUM 4X4 A", TOYOTA, "Hilux SW4 SRX Plat. 4x4 2.8 TB Die. Aut.");
});

test("Hilux SW4 GR-S casa SW4 GRS", () => {
  assertCasa("HILUX SW4 2.8 D-4D TURBO DIESEL GR-S 7L 4X4 AUTOMÁ", TOYOTA, "Hilux SW4 GRS 2.8 TB 4x4 Diesel Aut.");
});

test("Hilux CD GR-S casa CD GR-S — não a Hilux CD básica", () => {
  assertCasa("HILUX 2.8 D-4D TURBO DIESEL CD GR-S 4X4 AUTOMÁTICO", TOYOTA, "Hilux CD GR-S 4x4 2.8 TDI Dies. Aut.");
});

test("Hilux CD SRX (sem 'Diesel' no nome) casa SRX — não SRX Plus/Limited nem SR Challenge", () => {
  assertCasa("HILUX CD SRX 4X4 2.8 TDI 16V", TOYOTA, "Hilux CD SRX 4x4 2.8 TDI 16V Diesel Aut.");
  assertCasa("HILUX 2.8 SRX 4X4 CD 16V DIESEL 4P AUTOMATICO", TOYOTA, "Hilux CD SRX 4x4 2.8 TDI 16V Diesel Aut.");
});

test("Corolla Cross híbrido casa Cross XRX 1.8 (Híbrido) — não a 2.0 Flex nem o Fielder", () => {
  assertCasa("COROLLA CROSS 1.8 VVT-I HYBRID FLEX XRX CVT", TOYOTA, "Corolla Cross XRX 1.8 16V Aut. (Híbrido)");
});

test("Corolla Altis híbrido casa Altis 1.8 (Híbrido) — não o Cross nem o Altis Premium", () => {
  assertCasa("COROLLA 1.8 VVT-I HYBRID FLEX ALTIS CVT", TOYOTA, "Corolla Altis 1.8 16V Aut. (Híbrido)");
});

test("Rampage diesel Laramie casa a diesel, não a Laramie gasolina", () => {
  assertCasa("RAMPAGE 2.0 TURBO DIESEL LARAMIE 4X4 AUTOMÁTICO", RAM, "RAMPAGE LARAMIE 2.0 TB CD 4X4 Die. Aut.");
});

test("Rampage Hurricane Rebel/Laramie casa as abreviações \"HURR.4\"/\"LAR. HURR.\"", () => {
  assertCasa("RAMPAGE 2.0 HURRICANE 4 TURBO GASOLINA REBEL 4X4 A", RAM, "RAMPAGE REBEL HURR.4 2.0 TB CD 4X4 Aut.");
  assertCasa("RAMPAGE 2.0 HURRICANE 4 TURBO GASOLINA LARAMIE 4X4", RAM, "RAMPAGE LAR. HURR. 4 2.0 TB CD 4X4  Aut.");
});

test("Commander TD380 Overland casa \"Overl. TD380\" — nunca um Compass", () => {
  assertCasa("COMMANDER 2.0 TD380 TURBO DIESEL OVERLAND AT9", JEEP, "Commander Overl. TD380 2.0 4x4 Die. Aut.");
  assertCasa("COMMANDER 2.0 TD380 TURBO DIESEL LIMITED AT9", JEEP, "Commander Limited TD380 2.0 4x4 Die.Aut.");
});

test("Commander Hurricane Blackhawk GASOLINA casa \"Black Hurricane\" sem Flex", () => {
  assertCasa("COMMANDER 2.0 HURRICANE 4 TURBO GASOLINA BLACKHAWK", JEEP, "Commander Black Hurricane 2.0 4x4 TB Aut");
});

test("Compass Trailhawk diesel e Compass Longitude T270 casam Compass — nunca Commander", () => {
  assertCasa("COMPASS 2.0 16V DIESEL TRAILHAWK 4X4 AUTOMATICO", JEEP, "COMPASS TRAILHAWK 2.0 4x4 Dies. 16V Aut.");
  assertCasa("COMPASS 1.3 T270 TURBO FLEX LONGITUDE AT6", JEEP, "COMPASS LONG. T270 1.3 TB 4x2 Flex Aut.");
});

test("S10 High Country / LT / Z71 casam a picape certa — não a S10 Blazer", () => {
  assertCasa("S10 2.8 16V TURBO DIESEL HIGH COUNTRY CD 4X4 AUTOM", S10, "S10 P-Up H.Country 2.8 4x4 CD Dies.Aut.");
  assertCasa("S10 2.8 LT 4X4 CD 16V TURBO DIESEL 4P AUTOMATICO", S10, "S10 Pick-Up LT 2.8 TDI 4x4 CD Diesel Aut");
  assertCasa("S10 2.8 16V TURBO DIESEL Z71 CD 4X4 AUTOMÁTICO", S10, "S10 Pick-Up Z71 2.8 TDI 4x4 CD Dies. Aut");
});

test("Discovery Sport D200: R-Dynamic SE e SE puro casam cada um a sua versão", () => {
  assertCasa("DISCOVERY SPORT 2.0 D200 TURBO DIESEL R-DYNAMIC SE", LAND_ROVER, "Discovery Sp. SE R-Dyn 2.0 TB Die.(Híb.)");
  assertCasa("DISCOVERY SPORT 2.0 D200 TURBO DIESEL SE AUTOMATIC", LAND_ROVER, "Discovery Sp. SE 2.0 4x4 Dies Aut.(Híb.)");
  assertCasa("DISCOVERY 3.0 D300 TURBO DIESEL MHEV R-DYNAMIC S A", LAND_ROVER, "Discovery R-Dynamic S 3.0 4x4 Die (Hib.)");
});

test("Amarok V6 Comfortline casa \"Comfor. 3.0 V6\" — não a 2.0", () => {
  const amarok = lista([
    "AMAROK CD2.0 16V/S CD2.0 16V TDI 4x4 Die",
    "AMAROK Comfor. 3.0 V6 TDI 4x4 Dies. Aut.",
    "AMAROK Highline CD 3.0 4x4 TB Dies. Aut.",
    "AMAROK SE CD 2.0 16V TDI 4x4 Diesel",
  ]);
  assertCasa("AMAROK 3.0 V6 TDI DIESEL COMFORTLINE CD 4MOTION AU", amarok, "AMAROK Comfor. 3.0 V6 TDI 4x4 Dies. Aut.");
});

test("BMW \"320 IA\" casa \"320iA\"; X1 sDrive20i nunca casa 320iA", () => {
  const bmw = lista([
    "125i M Sport/Active Flex 2.0 TB Aut. 5p",
    "320iA 2.0 TB M Sport A.Flex/M.Sport 4p",
    "320iA 2.0 Turbo/ActiveFlex 16V/GP  4p",
    "X1 SDRIVE 20i 2.0/2.0 TB Acti.Flex Aut.",
    "X1 XDRIVE 28i Sport 2.0 ActiveFlex Aut.",
  ]);
  assertCasa("320 IA 2.0 TB M SPORT A. FLEX/M. 4P", bmw, "320iA 2.0 TB M Sport A.Flex/M.Sport 4p");
  // sDrive (4x2) × xDrive (4x4) é conflito de tração.
  assertCasa("X1 2.0 16V TURBO ACTIVEFLEX SDRIVE20I 4P AUTOMATIC", bmw, "X1 SDRIVE 20i 2.0/2.0 TB Acti.Flex Aut.");
});

// ─── Não-casamentos: versão errada é pior que vazio ─────────────────────────

test("Ranger XLS não casa com nenhuma XLT (só há XLT na lista)", () => {
  const soXlt = lista(["Ranger XLT 3.0 V6 4x4 CD TB  Die. Aut.", "Ranger XLT 3.2 20V 4x4 CD Diesel Aut."]);
  assertNaoCasa("RANGER XLS CD 3.0 4X4 AUTOMATICA", soXlt);
});

test("Ranger Limited não casa Limited+ e vice-versa", () => {
  assertNaoCasa("RANGER 3.0 V6 TURBO DIESEL CD LIMITED 4X4 AUTOMATI", lista(["Ranger Limited+ 3.0 V6 4x4 CD TB Die Aut"]));
  assertNaoCasa("RANGER 3.0 V6 TURBO DIESEL CD LIMITED+ 4X4 AUTOMÁT", lista(["Ranger Limited 3.0 V6 4x4 CD TB Die. Aut"]));
});

test("Hilux SRX não cai na SR, na SRX Plus nem na Hilux CD básica", () => {
  const semSrx = lista([
    "Hilux CD 4x4 2.8  Diesel Aut.",
    "Hilux CD SR 4x4 2.8 TDI Diesel Aut.",
    "Hilux CD SRX Plus 4x4 2.8 TDI Die. Aut.",
  ]);
  assertNaoCasa("HILUX 2.8 SRX 4X4 CD 16V DIESEL 4P AUTOMATICO", semSrx);
});

test("Hilux SW4 não casa Hilux cabine dupla (e vice-versa)", () => {
  assertNaoCasa("HILUX SW4 2.8 D-4D TURBO DIESEL SRX 4X4 AUTOMÁTICO", lista(["Hilux CD SRX 4x4 2.8 TDI 16V Diesel Aut."]));
  assertNaoCasa("HILUX 2.8 D-4D TURBO DIESEL CD SRX 4X4 AUTOMÁTICO", lista(["Hilux SW4 SRX 4x4 2.8 TDI 16V Dies. Aut."]));
});

test("Ranger 4X4 automática não casa 4x2 nem manual", () => {
  assertNaoCasa(
    "RANGER 2.0 TURBO DIESEL CD XLS 4X4 AUTOMÁTICO",
    lista(["Ranger XLS 2.0 4x2 CD Diesel Aut. ", "Ranger XLS 2.0 4x4 CD Diesel Mec."]),
  );
});

test("Territory Titanium não casa SEL", () => {
  assertNaoCasa("TERRITORY 1.5 ECOBOOST GTDI GASOLINA TITANIUM AUTO", lista(["TERRITORY SEL 1.5 GTDi EcoBoost Aut."]));
});

test("Compass nunca casa Commander (nome do modelo é trava, não bônus)", () => {
  assertNaoCasa("COMPASS 1.3 T270 TURBO FLEX LONGITUDE AT6", lista(["Commander Longitude T270 1.3 TB Flex Aut"]));
});

test("Corolla Cross não casa Corolla (sub-família obrigatória)", () => {
  assertNaoCasa("COROLLA CROSS 1.8 VVT-I HYBRID FLEX XRX CVT", lista(["Corolla Fielder SW SE-G 1.8 Flex 16V Aut", "Corolla Altis 1.8 16V Aut. (Híbrido)"]));
});

test("Diesel não casa versão Flex/gasolina explícita; cilindrada diferente não casa", () => {
  assertNaoCasa("RAMPAGE 2.0 TURBO DIESEL LARAMIE 4X4 AUTOMÁTICO", lista(["RAMPAGE LARAMIE 2.0 TURBO Flex CD 4X4 Aut."]));
  assertNaoCasa("COROLLA CROSS 1.8 VVT-I HYBRID FLEX XRX CVT", lista(["Corolla Cross XRX 2.0 16V Flex Aut."]));
});

test("Troller T4 XLT: a FIPE não tem a versão XLT → em branco, não chuta TX4/Connect", () => {
  const troller = lista([
    "T-4 4x4 3.2 20V Tdi Cap. Rígida Diesel",
    "T-4 TX4 4x4 3.2 20V Cap. Rígido Diesel",
    "T-4 TX4 Connect 4x4 3.2 Cap.Ríg.Die.Mec.",
  ]);
  assertNaoCasa("T4 3.2 XLT 4X4 20V TURBO INTERCOOLER DIESEL 2P MAN", troller);
});

// ─── Marcas com grafia diferente no NBS ──────────────────────────────────────

test("findMarca: LandRover, VolksWagen, RAM e Ford Autos do NBS", () => {
  const marcas: FipeMarca[] = [
    { codigo: "22", nome: "Ford" },
    { codigo: "33", nome: "Land Rover" },
    { codigo: "59", nome: "VW - VolksWagen" },
    { codigo: "185", nome: "RAM" },
    { codigo: "29", nome: "Jeep" },
  ];
  assert.equal(findMarca("LandRover", marcas)?.codigo, "33");
  assert.equal(findMarca("VolksWagen", marcas)?.codigo, "59");
  assert.equal(findMarca("RAM", marcas)?.codigo, "185");
  assert.equal(findMarca("Ford Autos", marcas)?.codigo, "22");
});
