/**
 * FIPE — token, API v2, ritmo, parada no 429 e retentativa 1x/dia.
 *
 * Contexto (10/12/2026): o sync de 2h estourava a cota anônima da API FIPE
 * (500 req/dia) cedo no dia, porque reprocessava a cada rodada todo carro que
 * já tinha falhado e não guardava cache entre rodadas. Resultado: quase todo
 * `sync_log` fonte='fipe' com `FIPE 429 ... limite de taxa excedido`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  configurarClienteFipe,
  __resetClienteFipe,
  __setFipeCacheStorage,
  headersFipe,
  usandoApiV2,
  getMarcas,
  getModelos,
  getAnos,
  getValor,
  getReferencias,
  parseReferencias,
  parseModelos,
  parseValorV2,
  ehErroLimiteTaxa,
  FipeLimiteTaxaError,
  podarOutrasReferencias,
} from "@/lib/fipe/service";
import {
  runFipeBatch,
  filtrarVeiculosPendentesFipe,
  registrarTentativasFipe,
  referenciaMaisNovaNoBanco,
  type BatchResult,
  type FipeBatchStatusRow,
  type FipeTentativa,
} from "@/lib/fipe/batch";
import { FipeCacheEmArquivo, lerTentativasFipe, gravarTentativasFipe } from "../scripts/sync-nbs/fipe-estado-local";
import { veiculo } from "./_mocks";

// ═══════════════════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════════════════

class MemStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
  get length(): number {
    return this.map.size;
  }
}

type Chamada = { url: string; headers: Record<string, string> };
type Rota = (url: string) => Response | null;

let chamadas: Chamada[] = [];
const fetchOriginal = globalThis.fetch;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function instalarFetch(rota: Rota): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    chamadas.push({ url, headers });
    return rota(url) ?? json({ error: `rota não simulada: ${url}` }, 404);
  }) as typeof globalThis.fetch;
}

function setup(rota: Rota): MemStorage {
  const st = new MemStorage();
  __setFipeCacheStorage(st);
  __resetClienteFipe();
  chamadas = [];
  instalarFetch(rota);
  return st;
}

function teardown(): void {
  __setFipeCacheStorage(null);
  __resetClienteFipe();
  globalThis.fetch = fetchOriginal;
  chamadas = [];
}

/** Rotas v1 (português) com 3 anos-modelo da Ranger, todos com preço. */
const rotaV1: Rota = (url) => {
  if (url.includes("/referencias")) return json([{ Codigo: 340, Mes: "dezembro/2026" }]);
  const anoV1 = /\/anos\/(\d+)-/.exec(url);
  if (anoV1) {
    return json({
      TipoVeiculo: 1,
      Valor: "R$ 275.379,00",
      Marca: "Ford",
      Modelo: "Ranger Limited",
      AnoModelo: Number(anoV1[1]),
      Combustivel: "Diesel",
      CodigoFipe: "003498-3",
      MesReferencia: "dezembro de 2026",
      SiglaCombustivel: "D",
    });
  }
  if (url.includes("/anos")) {
    return json([
      { codigo: "2024-3", nome: "2024 Diesel" },
      { codigo: "2023-3", nome: "2023 Diesel" },
      { codigo: "2022-3", nome: "2022 Diesel" },
    ]);
  }
  if (url.includes("/modelos")) return json({ modelos: [{ codigo: 8000, nome: "Ranger Limited" }] });
  if (url.includes("/marcas")) return json([{ codigo: "22", nome: "Ford" }]);
  return null;
};

/** Mesmas respostas no formato documentado da v2 (inglês, códigos string). */
const rotaV2: Rota = (url) => {
  if (url.includes("/references")) return json([{ code: "340", month: "dezembro/2026" }]);
  if (/\/years\/[^/?]+/.test(url)) {
    return json({
      vehicleType: 1,
      price: "R$ 275.379,00",
      brand: "Ford",
      model: "Ranger Limited",
      modelYear: 2024,
      fuel: "Diesel",
      codeFipe: "003498-3",
      referenceMonth: "dezembro de 2026",
      fuelAcronym: "D",
    });
  }
  if (url.includes("/years")) return json([{ code: "2024-3", name: "2024 Diesel" }]);
  if (url.includes("/models")) return json([{ code: "8000", name: "Ranger Limited" }]);
  if (url.includes("/brands")) return json([{ code: "22", name: "Ford" }]);
  return null;
};

const REF = { codigo: 340, mes: "dezembro/2026" };

// ═══════════════════════════════════════════════════════════════════════════
// 1) Token → header + v2; sem token → v1 sem header
// ═══════════════════════════════════════════════════════════════════════════

test("sem token: v1, parâmetro `referencia` e nenhum header de autenticação", async () => {
  setup(rotaV1);
  try {
    assert.equal(usandoApiV2(), false);
    assert.deepEqual(headersFipe(), {});
    await getMarcas(340);
    const c = chamadas[0];
    assert.ok(c.url.startsWith("https://parallelum.com.br/fipe/api/v1/carros/marcas"), c.url);
    assert.equal(new URL(c.url).searchParams.get("referencia"), "340");
    assert.equal(c.headers["x-subscription-token"], undefined);
    assert.equal(c.headers.authorization, undefined);
  } finally {
    teardown();
  }
});

test("com token: v2, parâmetro `reference` e header X-Subscription-Token", async () => {
  setup(rotaV2);
  try {
    configurarClienteFipe({ token: "tok-teste" });
    assert.equal(usandoApiV2(), true);
    await getMarcas(340);
    const c = chamadas[0];
    assert.ok(c.url.startsWith("https://fipe.parallelum.com.br/api/v2/cars/brands"), c.url);
    assert.equal(new URL(c.url).searchParams.get("reference"), "340");
    assert.equal(c.headers["x-subscription-token"], "tok-teste");
  } finally {
    teardown();
  }
});

test("token vazio/só espaços é tratado como ausente (continua v1)", () => {
  __resetClienteFipe();
  configurarClienteFipe({ token: "   " });
  assert.equal(usandoApiV2(), false);
  assert.deepEqual(headersFipe(), {});
  __resetClienteFipe();
});

// ═══════════════════════════════════════════════════════════════════════════
// 2) Parsing v2 → mesmos tipos (e mesmos códigos de referência) da v1
// ═══════════════════════════════════════════════════════════════════════════

test("parseReferencias: v2 (`code` string) e v1 produzem o mesmo código numérico", () => {
  assert.deepEqual(parseReferencias([{ code: "340", month: "dezembro/2026" }]), [REF]);
  assert.deepEqual(parseReferencias([{ Codigo: 340, Mes: "dezembro/2026" }]), [REF]);
  // Malformados são descartados.
  assert.deepEqual(parseReferencias([{ code: "abc", month: "x" }, { code: "339" }]), []);
});

test("parseModelos aceita lista direta (v2) e envelope `modelos` (v1)", () => {
  const esperado = [{ codigo: 8000, nome: "Ranger Limited" }];
  assert.deepEqual(parseModelos([{ code: "8000", name: "Ranger Limited" }]), esperado);
  assert.deepEqual(parseModelos({ modelos: [{ codigo: 8000, nome: "Ranger Limited" }] }), esperado);
});

test("parseValorV2 converte pro formato FipeValor", () => {
  const v = parseValorV2({
    vehicleType: 1,
    price: "R$ 10.000,00",
    brand: "Ford",
    model: "Ka",
    modelYear: 2014,
    fuel: "Gasolina",
    codeFipe: "003000-1",
    referenceMonth: "abril de 2024",
    fuelAcronym: "G",
  });
  assert.equal(v.Valor, "R$ 10.000,00");
  assert.equal(v.MesReferencia, "abril de 2024");
  assert.equal(v.CodigoFipe, "003000-1");
  assert.equal(v.AnoModelo, 2014);
});

test("fluxo completo na v2: marcas → modelos → anos → valor com conferência do mês", async () => {
  setup(rotaV2);
  try {
    configurarClienteFipe({ token: "tok-teste" });
    const refs = await getReferencias();
    assert.deepEqual(refs, [REF]);
    const marcas = await getMarcas(340);
    assert.deepEqual(marcas, [{ codigo: "22", nome: "Ford" }]);
    const modelos = await getModelos(340, "22");
    assert.deepEqual(modelos, [{ codigo: 8000, nome: "Ranger Limited" }]);
    const anos = await getAnos(340, "22", 8000);
    assert.deepEqual(anos, [{ codigo: "2024-3", nome: "2024 Diesel" }]);
    const valor = await getValor(REF, "22", 8000, "2024-3");
    assert.equal(valor.Valor, "R$ 275.379,00");
    assert.ok(chamadas.every((c) => c.headers["x-subscription-token"] === "tok-teste"));
  } finally {
    teardown();
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 3) Retentativa no máximo 1x/dia
// ═══════════════════════════════════════════════════════════════════════════

test("filtrarVeiculosPendentesFipe com retentativa diária", () => {
  const REF_ATUAL = 340;
  // 10/12/2026 12:00 em Brasília.
  const agora = new Date("2026-12-10T15:00:00Z");
  const hoje = "2026-12-10T11:00:00Z"; // 08:00 BRT de hoje
  const ontem = "2026-12-09T20:00:00Z"; // 17:00 BRT de ontem
  // 23:30 BRT de ONTEM — em UTC já é dia 10. Tem que contar como ontem.
  const ontemNoiteUtcHoje = "2026-12-10T02:30:00Z";

  const linha = (chassi: string, over: Partial<FipeBatchStatusRow>): FipeBatchStatusRow => ({
    chassi,
    score: 0.3,
    plausibilidade_verificada: false,
    fipe_referencia_cod: REF_ATUAL,
    atualizado_em: hoje,
    ...over,
  });

  const batch: FipeBatchStatusRow[] = [
    linha("FALHOU-HOJE", {}),
    linha("FALHOU-ONTEM", { atualizado_em: ontem }),
    linha("FALHOU-ONTEM-NOITE", { atualizado_em: ontemNoiteUtcHoje }),
    linha("REF-ANTIGA-HOJE", { fipe_referencia_cod: 339 }),
    linha("CONFIRMADO", { score: 0.9, plausibilidade_verificada: true }),
  ];
  const tentativas: Record<string, FipeTentativa> = {
    "SEM-MATCH-HOJE": { refCod: REF_ATUAL, em: hoje },
    "SEM-MATCH-ONTEM": { refCod: REF_ATUAL, em: ontem },
    "SEM-MATCH-REF-ANTIGA": { refCod: 339, em: hoje },
  };
  const chassis = [
    "NUNCA-TENTADO",
    "FALHOU-HOJE",
    "FALHOU-ONTEM",
    "FALHOU-ONTEM-NOITE",
    "REF-ANTIGA-HOJE",
    "CONFIRMADO",
    "SEM-MATCH-HOJE",
    "SEM-MATCH-ONTEM",
    "SEM-MATCH-REF-ANTIGA",
  ];
  const veiculos = chassis.map((c) => veiculo({ chassi: c }));

  const pendentes = filtrarVeiculosPendentesFipe(veiculos, batch, REF_ATUAL, { agora, tentativas }).map(
    (v) => v.chassi,
  );
  assert.deepEqual(pendentes.sort(), [
    "FALHOU-ONTEM",
    "FALHOU-ONTEM-NOITE",
    "NUNCA-TENTADO",
    "REF-ANTIGA-HOJE",
    "SEM-MATCH-ONTEM",
    "SEM-MATCH-REF-ANTIGA",
  ]);

  // Sem as opções, o comportamento antigo (só pula confirmados) é mantido.
  const semOpcoes = filtrarVeiculosPendentesFipe(veiculos, batch, REF_ATUAL).map((v) => v.chassi);
  assert.equal(semOpcoes.length, chassis.length - 1);
  assert.ok(!semOpcoes.includes("CONFIRMADO"));
});

test("registrarTentativasFipe: grava falhas (inclusive erro-api), ignora só limite-taxa, limpa confirmado e poda velho", () => {
  const agora = new Date("2026-12-10T15:00:00Z");
  const anteriores: Record<string, FipeTentativa> = {
    "VIROU-CONFIRMADO": { refCod: 340, em: "2026-12-09T15:00:00Z" },
    "REF-ANTIGA": { refCod: 339, em: "2026-12-10T10:00:00Z" },
    "MUITO-VELHO": { refCod: 340, em: "2026-12-01T10:00:00Z" },
    "MANTEM": { refCod: 340, em: "2026-12-09T15:00:00Z" },
  };
  const itemConfirmado = {
    chassi: "VIROU-CONFIRMADO",
    precoFipe: 100_000,
    match: { marcaCod: "22", marcaNome: "Ford", modeloCod: 1, modeloNome: "X", anoCod: "2024-1", anoNome: "2024" },
    score: 0.9,
    plausibilidadeVerificada: true,
    fipeReferencia: "dezembro/2026",
    fipeReferenciaCod: 340,
  };
  const resultado: BatchResult = {
    timestamp: agora.getTime(),
    items: { "VIROU-CONFIRMADO": itemConfirmado },
    erros: [
      { chassi: "SEM-MARCA", modelo: "X", motivo: "marca-nao-encontrada" },
      { chassi: "IMPLAUSIVEL", modelo: "X", motivo: "preco-implausivel" },
      { chassi: "ERRO-API-REAL", modelo: "X", motivo: "erro-api", detalhe: "Valor inválido" },
      { chassi: "PAROU-NO-429", modelo: "X", motivo: "limite-taxa" },
    ],
    totalGrupos: 3,
    totalVeiculos: 3,
    persistenciaErro: null,
  };
  const out = registrarTentativasFipe(anteriores, resultado, 340, agora);
  assert.deepEqual(Object.keys(out).sort(), ["ERRO-API-REAL", "IMPLAUSIVEL", "MANTEM", "SEM-MARCA"]);
  assert.equal(out["PAROU-NO-429"], undefined, "não consultado por 429 tem que voltar na próxima rodada");
  assert.deepEqual(out["SEM-MARCA"], { refCod: 340, em: agora.toISOString() });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4) 429: para cedo, grava o obtido, sinaliza
// ═══════════════════════════════════════════════════════════════════════════

test("runFipeBatch para no primeiro 429, não consulta mais nada e grava o que obteve", async () => {
  let valoresPedidos = 0;
  setup((url) => {
    if (/\/anos\/[^/?]+/.test(url)) {
      valoresPedidos++;
      if (valoresPedidos >= 2) {
        return json({ error: "limite de taxa excedido." }, 429, { "retry-after": "600" });
      }
    }
    return rotaV1(url);
  });
  try {
    const v = (chassi: string, ano: number) =>
      veiculo({
        chassi,
        marca: "Ford",
        modelo: "RANGER LIMITED",
        ano_modelo: ano,
        combustivel: "Diesel",
        custo_total: 250_000,
      });
    const veiculos = [v("G1", 2024), v("G2", 2023), v("G3", 2022)];

    const gravados: Record<string, unknown>[] = [];
    const sbFake = {
      from: () => ({
        upsert: (rows: Record<string, unknown>[]) => {
          gravados.push(...rows);
          return Promise.resolve({ error: null });
        },
      }),
    } as unknown as SupabaseClient;

    const r = await runFipeBatch(veiculos, undefined, sbFake);

    // Grupo 3 nunca foi consultado: a última chamada foi o 429 do grupo 2.
    const ultima = chamadas[chamadas.length - 1].url;
    assert.ok(ultima.includes("/anos/2023-3"), `última chamada deveria ser o 429; foi ${ultima}`);
    assert.ok(!chamadas.some((c) => c.url.includes("2022-3")), "grupo 3 não pode ser consultado após o 429");

    assert.ok(r.interrompidoPorLimite, "resultado precisa sinalizar a interrupção");
    assert.match(r.interrompidoPorLimite!, /429/);
    assert.deepEqual(Object.keys(r.items), ["G1"]);
    assert.deepEqual(
      r.erros.filter((e) => e.motivo === "limite-taxa").map((e) => e.chassi).sort(),
      ["G2", "G3"],
    );
    assert.equal(r.persistenciaErro, null);
    assert.deepEqual(gravados.map((g) => g.chassi), ["G1"], "o obtido antes do 429 tem que ser gravado");
  } finally {
    teardown();
  }
});

test("429 vira FipeLimiteTaxaError com Retry-After", async () => {
  setup(() => json({ error: "limite de taxa excedido." }, 429, { "retry-after": "10840" }));
  try {
    await assert.rejects(
      () => getMarcas(340),
      (err: unknown) => {
        assert.ok(ehErroLimiteTaxa(err));
        assert.ok(err instanceof FipeLimiteTaxaError);
        assert.equal(err.retryAfterSeg, 10840);
        assert.match(err.message, /FIPE_API_TOKEN/);
        return true;
      },
    );
  } finally {
    teardown();
  }
});

test("referências: 429 com lista conhecida (vencida) usa a lista em vez de abortar", async () => {
  const st = setup(rotaV1);
  try {
    await getReferencias(); // popula o cache
    // Vence o TTL de 6h da lista.
    const k = "navesa-mesa:fipe-cache-v2:refs";
    const parsed = JSON.parse(st.getItem(k)!) as { v: unknown };
    st.setItem(k, JSON.stringify({ v: parsed.v, exp: Date.now() - 1 }));

    instalarFetch(() => json({ error: "limite de taxa excedido." }, 429));
    const avisoOriginal = console.warn;
    console.warn = () => {};
    try {
      assert.deepEqual(await getReferencias(), [REF]);
    } finally {
      console.warn = avisoOriginal;
    }
  } finally {
    teardown();
  }
});

test("referências: 429 SEM lista conhecida continua derrubando (preço sem tabela não é auditável)", async () => {
  setup(() => json({ error: "limite de taxa excedido." }, 429));
  try {
    await assert.rejects(() => getReferencias(), (err: unknown) => ehErroLimiteTaxa(err));
  } finally {
    teardown();
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 5) Ritmo entre requisições reais
// ═══════════════════════════════════════════════════════════════════════════

test("intervaloMinimoMs espaça requisições reais; cache hit não espera", async () => {
  setup(rotaV1);
  try {
    configurarClienteFipe({ intervaloMinimoMs: 80 });
    const t0 = Date.now();
    await getMarcas(340);
    await getModelos(340, "22");
    const decorrido = Date.now() - t0;
    assert.ok(decorrido >= 70, `2 requisições reais deveriam levar ≥ ~80ms; levaram ${decorrido}ms`);

    const t1 = Date.now();
    await getMarcas(340); // cache hit
    assert.ok(Date.now() - t1 < 40, "cache hit não pode esperar o intervalo");
    assert.equal(chamadas.length, 2);
  } finally {
    teardown();
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 6) Estado local do sync (cache em disco + tentativas)
// ═══════════════════════════════════════════════════════════════════════════

test("FipeCacheEmArquivo e tentativas sobrevivem entre rodadas (processos)", () => {
  const dir = mkdtempSync(join(tmpdir(), "fipe-estado-"));
  try {
    const caminhoCache = join(dir, "cache.json");
    const a = new FipeCacheEmArquivo(caminhoCache);
    a.setItem("k1", "v1");
    a.salvar();
    assert.ok(existsSync(caminhoCache));
    const b = new FipeCacheEmArquivo(caminhoCache);
    assert.equal(b.getItem("k1"), "v1");
    assert.equal(b.length, 1);

    const caminhoTent = join(dir, "tent.json");
    assert.deepEqual(lerTentativasFipe(caminhoTent), {}, "arquivo ausente = vazio");
    gravarTentativasFipe({ X: { refCod: 340, em: "2026-12-10T11:00:00Z" } }, caminhoTent);
    assert.deepEqual(lerTentativasFipe(caminhoTent), { X: { refCod: 340, em: "2026-12-10T11:00:00Z" } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 7) Review do Quinn (c1502f2): v1/v2 não compartilham cache; ano/modelo
//    conferidos; referência mais nova no banco aborta; price só string
// ═══════════════════════════════════════════════════════════════════════════

test("cache v1 → depois token: v2 NÃO reaproveita o cache da v1", async () => {
  const st = setup((url) => (url.includes("/api/v2/") ? rotaV2(url) : rotaV1(url)));
  try {
    // Sem token: popula o cache pela v1.
    await getMarcas(340);
    await getValor(REF, "22", 8000, "2024-3");
    const chamadasV1 = chamadas.length;

    // Ativou o token: as mesmas consultas têm que ir pra rede (v2).
    configurarClienteFipe({ token: "tok-teste" });
    await getMarcas(340);
    await getValor(REF, "22", 8000, "2024-3");
    const novas = chamadas.slice(chamadasV1);
    assert.equal(novas.length, 2, "v2 não pode ler o cache gravado pela v1");
    assert.ok(novas.every((c) => c.url.includes("/api/v2/")));

    const chaves = Array.from({ length: st.length }, (_, i) => st.key(i) ?? "");
    assert.ok(chaves.some((k) => k.endsWith(":marcas:340") && !k.includes(":v2:")), "chave v1 sem prefixo");
    assert.ok(chaves.some((k) => k.endsWith(":v2:marcas:340")), "chave v2 com prefixo");
    assert.ok(chaves.some((k) => k.endsWith(":v2:valor:340:22:8000:2024-3")));

    // A poda mensal reconhece as chaves v2 também.
    assert.equal(podarOutrasReferencias(341), 4);
  } finally {
    teardown();
  }
});

test("getValor recusa (e não cacheia) preço de ano-modelo diferente do pedido", async () => {
  const st = setup((url) => {
    if (/\/anos\/[^/?]+/.test(url)) {
      return json({
        TipoVeiculo: 1,
        Valor: "R$ 275.379,00",
        Marca: "Ford",
        Modelo: "Ranger Limited",
        AnoModelo: 2019,
        Combustivel: "Diesel",
        CodigoFipe: "003498-3",
        MesReferencia: "dezembro de 2026",
        SiglaCombustivel: "D",
      });
    }
    return rotaV1(url);
  });
  try {
    await assert.rejects(() => getValor(REF, "22", 8000, "2024-3"), /ano-modelo 2019/);
    const chaves = Array.from({ length: st.length }, (_, i) => st.key(i) ?? "");
    assert.ok(!chaves.some((k) => k.includes(":valor:")), "preço recusado não pode ir pro cache");
  } finally {
    teardown();
  }
});

test("runFipeBatch (v2/token) recusa preço cujo modelo diverge do escolhido, aceita diferença cosmética; v1 não confere nome", async () => {
  const rodar = async (modeloResposta: string, comToken: boolean): Promise<BatchResult> => {
    setup((url) => {
      if (comToken && /\/years\/[^/?]+/.test(url)) {
        return json({
          vehicleType: 1,
          price: "R$ 275.379,00",
          brand: "Ford",
          model: modeloResposta,
          modelYear: 2024,
          fuel: "Diesel",
          codeFipe: "003498-3",
          referenceMonth: "dezembro de 2026",
          fuelAcronym: "D",
        });
      }
      if (!comToken && /\/anos\/[^/?]+/.test(url)) {
        return json({
          TipoVeiculo: 1,
          Valor: "R$ 275.379,00",
          Marca: "Ford",
          Modelo: modeloResposta,
          AnoModelo: 2024,
          Combustivel: "Diesel",
          CodigoFipe: "003498-3",
          MesReferencia: "dezembro de 2026",
          SiglaCombustivel: "D",
        });
      }
      return comToken ? rotaV2(url) : rotaV1(url);
    });
    if (comToken) configurarClienteFipe({ token: "tok-teste" });
    const sbFake = {
      from: () => ({ upsert: () => Promise.resolve({ error: null }) }),
    } as unknown as SupabaseClient;
    try {
      return await runFipeBatch(
        [
          veiculo({
            chassi: "R1",
            marca: "Ford",
            modelo: "RANGER LIMITED",
            ano_modelo: 2024,
            combustivel: "Diesel",
            custo_total: 250_000,
          }),
        ],
        undefined,
        sbFake,
      );
    } finally {
      teardown();
    }
  };

  const outro = await rodar("Fiesta 1.6 Flex", true);
  assert.deepEqual(Object.keys(outro.items), []);
  assert.equal(outro.erros[0].motivo, "erro-api");
  assert.match(outro.erros[0].detalhe ?? "", /Fiesta/);

  // Caixa, espaços extras e acento não podem derrubar um match legítimo.
  const cosmetico = await rodar("  RANGER   LÍMITED ", true);
  assert.deepEqual(Object.keys(cosmetico.items), ["R1"]);

  // v1 (sem token): conferência de nome desligada — comportamento de produção preservado.
  const v1 = await rodar("Ranger Limited Cabine Dupla", false);
  assert.deepEqual(Object.keys(v1.items), ["R1"]);
});

test("referenciaMaisNovaNoBanco: banco com referência mais nova que a da rodada aborta", () => {
  const linha = (chassi: string, cod: number | null): FipeBatchStatusRow => ({
    chassi,
    score: 0.9,
    plausibilidade_verificada: true,
    fipe_referencia_cod: cod,
  });
  const banco = [linha("A", 339), linha("B", 341), linha("C", null)];
  assert.equal(referenciaMaisNovaNoBanco(banco, 340), 341, "lista defasada (340) com banco em 341");
  assert.equal(referenciaMaisNovaNoBanco(banco, 341), null, "mesma referência segue");
  assert.equal(referenciaMaisNovaNoBanco(banco, 342), null, "referência nova (virada) segue");
  assert.equal(referenciaMaisNovaNoBanco([], 340), null);
});

test("parseValorV2 recusa price que não seja string", () => {
  const base = { vehicleType: 1, brand: "Ford", model: "Ka", modelYear: 2014, referenceMonth: "abril de 2024" };
  assert.throws(() => parseValorV2({ ...base, price: 10000 }), /price/);
  assert.throws(() => parseValorV2({ ...base }), /price/);
});
