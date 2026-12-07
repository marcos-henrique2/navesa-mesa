import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decomporCustoEstoque } from "@/lib/veiculos/demonstrativo-lucro";
import { veiculo } from "./_mocks";

const base = {
  valor_aquisicao: 80000,
  custo_revisoes: 1000,
  custo_forplan: 500.5,
  custo_acessorios: 0,
  custo_adm: null,
  custo_impostos: 2000.25,
  custo_comissoes: 0,
  custo_despesas_gerais: 100.1,
  custo_holdback: 0,
  valoriza: 1500.5,
};
// 80000 + 1000 + 500,50 + 2000,25 + 100,10 − 1500,50 = 82100,35
const FECHA = 82100.35;

describe("decomporCustoEstoque (centavos inteiros)", () => {
  it("fecha ao centavo → residual 0 e só linhas ≠ 0", () => {
    const d = decomporCustoEstoque(veiculo(base), FECHA);
    assert.equal(d.naoDetalhadoCentavos, 0);
    assert.deepEqual(d.gastos.map((l) => l.chave), ["revisoes", "forplan", "impostos", "desp_gerais"]);
    assert.deepEqual(d.ganhos, [{ chave: "valoriza", centavos: 150050 }]);
  });

  it("residual de exatamente +R$ 0,01 aparece (float escondia com >= 0.01)", () => {
    const v = veiculo({ ...base, valor_aquisicao: 87654.32, custo_revisoes: 0, custo_forplan: 0, custo_impostos: 0, custo_despesas_gerais: 0, valoriza: 0 });
    assert.ok(Math.abs(87654.33 - 87654.32) < 0.01, "premissa: em float a diferença é < 0.01");
    assert.equal(decomporCustoEstoque(v, 87654.33).naoDetalhadoCentavos, 1);
  });

  it("residual de exatamente −R$ 0,01 e negativo maior", () => {
    const v = veiculo({ ...base, valor_aquisicao: 87654.33, custo_revisoes: 0, custo_forplan: 0, custo_impostos: 0, custo_despesas_gerais: 0, valoriza: 0 });
    assert.equal(decomporCustoEstoque(v, 87654.32).naoDetalhadoCentavos, -1);
    assert.equal(decomporCustoEstoque(veiculo(base), FECHA - 250).naoDetalhadoCentavos, -25000);
  });

  it("valor_aquisicao null conta como 0 (residual mostra a aquisição faltante)", () => {
    const d = decomporCustoEstoque(veiculo({ ...base, valor_aquisicao: null }), FECHA);
    assert.equal(d.aquisicaoCentavos, 0);
    assert.equal(d.naoDetalhadoCentavos, 8000000);
  });

  it("HoldBack ≠ 0 vira linha de ganho e abate da soma", () => {
    const d = decomporCustoEstoque(veiculo({ ...base, custo_holdback: 300 }), FECHA - 300);
    assert.deepEqual(d.ganhos.map((l) => l.chave), ["valoriza", "holdback"]);
    assert.equal(d.naoDetalhadoCentavos, 0);
  });
});
