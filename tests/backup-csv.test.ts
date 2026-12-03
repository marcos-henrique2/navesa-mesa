import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { campoCsv, dataBrasilia, exportarTabela, linhaCsv, type Linha } from "../scripts/backup-csv";

describe("campoCsv (padrão COPY CSV do Postgres)", () => {
  it("NULL/undefined viram campo vazio; string vazia vira \"\"", () => {
    assert.equal(campoCsv(null), "");
    assert.equal(campoCsv(undefined), "");
    assert.equal(campoCsv(""), '""');
  });

  it("valores simples passam sem aspas", () => {
    assert.equal(campoCsv("ABC1D23"), "ABC1D23");
    assert.equal(campoCsv(12345.67), "12345.67");
    assert.equal(campoCsv(0), "0");
    assert.equal(campoCsv(true), "true");
    assert.equal(campoCsv("2026-12-03T09:00:00+00:00"), "2026-12-03T09:00:00+00:00");
  });

  it("vírgula, aspas, quebra de linha e espaço nas pontas vão entre aspas com \"\" escapado", () => {
    assert.equal(campoCsv("KA SE 1.0, FLEX"), '"KA SE 1.0, FLEX"');
    assert.equal(campoCsv('RODA 17" LIGA'), '"RODA 17"" LIGA"');
    assert.equal(campoCsv("linha1\nlinha2"), '"linha1\nlinha2"');
    assert.equal(campoCsv("a\r\nb"), '"a\r\nb"');
    assert.equal(campoCsv(" PATIO "), '" PATIO "');
  });

  it("objeto/array (jsonb) vira JSON escapado", () => {
    assert.equal(campoCsv({ a: 1, b: "x,y" }), '"{""a"":1,""b"":""x,y""}"');
    assert.equal(campoCsv([1, 2]), '"[1,2]"');
  });

  it("linhaCsv junta com vírgula e termina em \\n", () => {
    assert.equal(linhaCsv([1, null, "", "a,b"]), '1,,"","a,b"\n');
  });
});

/** Tabela falsa que imita o PostgREST: filtra id > após, ordena, e corta em `maxRows`. */
function fonteFalsa(linhas: Linha[], maxRows = 1000) {
  const chamadas: { aposId: number | null; lote: number }[] = [];
  const buscar = async (aposId: number | null, lote: number) => {
    chamadas.push({ aposId, lote });
    return linhas
      .filter((r) => aposId === null || Number(r.id) > aposId)
      .sort((a, b) => Number(a.id) - Number(b.id))
      .slice(0, Math.min(lote, maxRows));
  };
  return { buscar, chamadas };
}

describe("exportarTabela (keyset por id)", () => {
  it("exporta tudo mesmo com o PostgREST cortando em 1.000 (< lote) — só para na página vazia", async () => {
    // ids com buraco (linhas podadas) e fora de ordem na origem
    const linhas: Linha[] = [];
    for (let i = 2500; i >= 1; i--) if (i % 7 !== 0) linhas.push({ id: i, chassi: `CH${i}`, km: i % 3 === 0 ? null : i });
    const { buscar, chamadas } = fonteFalsa(linhas, 1000);
    let saida = "";
    const r = await exportarTabela(buscar, async (t) => { saida += t; }, 5000);

    assert.equal(r.linhas, linhas.length);
    assert.deepEqual(r.colunas, ["id", "chassi", "km"]);
    assert.equal(r.ultimoId, 2500);
    const linhasCsv = saida.trimEnd().split("\n");
    assert.equal(linhasCsv[0], "id,chassi,km");
    assert.equal(linhasCsv.length, linhas.length + 1);
    assert.equal(linhasCsv[1], "1,CH1,1");
    assert.equal(linhasCsv[3], "3,CH3,"); // km null → vazio
    // keyset: cada chamada começa depois do último id da anterior; última página vazia
    assert.deepEqual(chamadas.map((c) => c.aposId), [null, 1166, 2333, 2500]);
    assert.ok(chamadas.every((c) => c.lote === 5000));
  });

  it("tabela vazia: nenhuma linha, nem cabeçalho", async () => {
    const { buscar } = fonteFalsa([]);
    let saida = "";
    const r = await exportarTabela(buscar, async (t) => { saida += t; });
    assert.deepEqual(r, { linhas: 0, colunas: [], ultimoId: null });
    assert.equal(saida, "");
  });

  it("aborta se a fonte devolver id repetido/fora de ordem (evita laço ou buraco)", async () => {
    const buscar = async () => [{ id: 5 }, { id: 5 }];
    await assert.rejects(exportarTabela(buscar, async () => {}), /fora de ordem/);
  });

  it("aborta se uma linha vier com colunas diferentes do cabeçalho", async () => {
    let n = 0;
    const buscar = async () => (n++ === 0 ? [{ id: 1, a: 1 }, { id: 2, b: 2 }] : []);
    await assert.rejects(exportarTabela(buscar, async () => {}), /colunas diferentes/);
  });

  it("aborta se a tabela não tiver id", async () => {
    const buscar = async () => [{ chassi: "X" }];
    await assert.rejects(exportarTabela(buscar, async () => {}), /sem coluna id/);
  });
});

describe("dataBrasilia", () => {
  it("usa o dia de Brasília (02:30 UTC ainda é o dia anterior)", () => {
    assert.equal(dataBrasilia(new Date("2026-12-04T02:30:00Z")), "2026-12-03");
    assert.equal(dataBrasilia(new Date("2026-12-04T12:00:00Z")), "2026-12-04");
  });
});
