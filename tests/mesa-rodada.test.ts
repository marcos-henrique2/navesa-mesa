/**
 * LOW 2 (QA da Fatia 1): carro sem placa/chassi não derruba a geração da rodada.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { itensDaRodada, separarParaRodada } from "@/lib/mesa/rodada";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";
import { veiculo } from "./_mocks";

// O NBS manda null em runtime mesmo com o tipo dizendo string.
const semPlaca = { ...veiculo({ chassi: "9BFSEMPLACA000001" }), placa: null } as unknown as VeiculoExportavel;
const placaVazia = veiculo({ chassi: "9BFSEMPLACA000002", placa: "  " });
const semChassi = { ...veiculo({ placa: "XYZ9A88" }), chassi: null } as unknown as VeiculoExportavel;
const ok = veiculo({ chassi: "9bfok0000000001", placa: " ABC1D23 " });

describe("separarParaRodada", () => {
  it("tira sem placa / placa em branco / sem chassi e mantém a ordem dos aptos", () => {
    const { aptos, excluidos } = separarParaRodada([semPlaca, ok, placaVazia, semChassi]);
    assert.deepEqual(aptos, [ok]);
    assert.deepEqual(excluidos, [semPlaca, placaVazia, semChassi]);
  });

  it("itensDaRodada dos aptos não lança e normaliza placa/chassi", () => {
    const { aptos } = separarParaRodada([semPlaca, ok]);
    const [item] = itensDaRodada(aptos);
    assert.equal(item.placa, "ABC1D23");
    assert.equal(item.chassi, "9BFOK0000000001");
    assert.equal(item.ordem, 1);
  });

  it("itensDaRodada com pátio null não lança", () => {
    const v = { ...ok, patio: null } as unknown as VeiculoExportavel;
    assert.equal(itensDaRodada([v])[0].patio, null);
  });
});
