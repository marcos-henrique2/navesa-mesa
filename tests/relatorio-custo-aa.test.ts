/**
 * Colunas AA/NBS do catálogo (src/lib/aa/custo-aa.ts), centavo a centavo.
 * Ouro: RBN2B89 (sem AA, dados reais de veiculos_atual em 11/12/2026) → custo real 192.000,
 * valoriza 0; REU0G14 com e sem a avaliação AA.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { avaliacaoUsavel, calcularCustoAA, escolherAvaliacao, normalizarStatusAA, type AvaliacaoAA } from "@/lib/aa/custo-aa";
import { CATALOGO_ESTOQUE, type VeiculoExportavel } from "@/lib/export/colunas-estoque";

const RBN2B89 = {
  valor_aquisicao: 192000,
  valoriza: 0,
  custo_total: 466735.78,
  custo_forplan: 236715.94,
};
const REU0G14 = { valor_aquisicao: 195000, valoriza: 25000, custo_total: 178670.17, custo_forplan: 3441.67 };

const aa = (over: Partial<AvaliacaoAA>): AvaliacaoAA => ({
  aa_id: 1,
  placa_norm: "REU0G14",
  status: "UTILIZADO",
  data_avaliacao: "2026-11-01T10:00:00-03:00",
  valor_avaliado: 170000,
  valor_top_dealer: 25000,
  confiavel: true,
  ...over,
});

describe("custo AA/NBS", () => {
  it("ouro RBN2B89 sem AA: custo real 192.000, valoriza 0, sem Forplan 230.019,84, fonte NBS", () => {
    const r = calcularCustoAA({ ...RBN2B89, aa: null });
    assert.deepEqual(r, { fonte: "NBS", custoReal: 192000, valoriza: 0, custoTotalSemForplan: 230019.84 });
  });

  it("REU0G14 pelo NBS: custo real = aquisição − valoriza; despesas = total − (aquisição − valoriza)", () => {
    const r = calcularCustoAA(REU0G14);
    // despesas = 178670,17 − 170000 = 8670,17 ; sem Forplan = 170000 + 8670,17 − 3441,67
    assert.deepEqual(r, { fonte: "NBS", custoReal: 170000, valoriza: 25000, custoTotalSemForplan: 175228.5 });
  });

  // Antes: valoriza AA = "Valor Top Dealer" (26.000 aqui). Agora é aquisição − avaliado
  // (195.000 − 168.500,10 = 26.499,90), para custo real + valoriza = entrada. O Top Dealer é ignorado
  // quando há aquisição; o custo real e o "sem Forplan" não mudam.
  it("REU0G14 com AA confiável: custo real = valor avaliado, valoriza = aquisição − avaliado", () => {
    const r = calcularCustoAA({ ...REU0G14, aa: aa({ valor_avaliado: 168500.1, valor_top_dealer: 26000 }) });
    assert.deepEqual(r, { fonte: "AA", custoReal: 168500.1, valoriza: 26499.9, custoTotalSemForplan: 173728.6 });
  });

  it("AA não confiável ou sem valor avaliado cai no NBS", () => {
    assert.equal(calcularCustoAA({ ...REU0G14, aa: aa({ confiavel: false, status: "AVALIADO" }) }).fonte, "NBS");
    assert.equal(calcularCustoAA({ ...REU0G14, aa: aa({ valor_avaliado: null }) }).fonte, "NBS");
  });

  it("AA confiável com valor avaliado 0 cai no NBS (nunca custo real R$ 0)", () => {
    const nbs = calcularCustoAA(REU0G14);
    const r = calcularCustoAA({ ...REU0G14, aa: aa({ valor_avaliado: 0 }) });
    assert.deepEqual(r, nbs);
    assert.equal(r.fonte, "NBS");
    assert.equal(r.custoReal, 170000);
    assert.equal(avaliacaoUsavel(aa({ valor_avaliado: 0 })), false);
    assert.equal(avaliacaoUsavel(aa({ valor_avaliado: null })), false);
    assert.equal(avaliacaoUsavel(aa({ valor_avaliado: 0.01 })), true);
  });

  it("SDK8E98: Top Dealer vazio (0), entrada − avaliado = 30.000 → valoriza 30.000; custo real intacto", () => {
    const SDK8E98 = { valor_aquisicao: 205000, valoriza: 30000, custo_total: 180000, custo_forplan: 1000 };
    const r = calcularCustoAA({ ...SDK8E98, aa: aa({ valor_avaliado: 175000, valor_top_dealer: 0 }) });
    // despesas = 180000 − (205000 − 30000) = 5000 ; sem Forplan = 175000 + 5000 − 1000
    assert.deepEqual(r, { fonte: "AA", custoReal: 175000, valoriza: 30000, custoTotalSemForplan: 179000 });
    assert.equal(r.custoReal! + r.valoriza!, SDK8E98.valor_aquisicao);
    // Top Dealer nulo dá o mesmo.
    assert.deepEqual(calcularCustoAA({ ...SDK8E98, aa: aa({ valor_avaliado: 175000, valor_top_dealer: null }) }), r);
  });

  it("QTO8C64: avaliado acima da entrada → valoriza 0 (sem bônus negativo); custo real = avaliado", () => {
    const r = calcularCustoAA({ valor_aquisicao: 75000, valoriza: 0, custo_total: 77000, custo_forplan: 0, aa: aa({ valor_avaliado: 80000, valor_top_dealer: 0 }) });
    // despesas = 77000 − 75000 = 2000 ; sem Forplan = 80000 + 2000
    assert.deepEqual(r, { fonte: "AA", custoReal: 80000, valoriza: 0, custoTotalSemForplan: 82000 });
  });

  it("aquisição nula com AA: valoriza = Top Dealer (regra anterior); custo real = avaliado", () => {
    const r = calcularCustoAA({ valor_aquisicao: null, valoriza: 0, custo_total: null, custo_forplan: 0, aa: aa({ valor_avaliado: 170000, valor_top_dealer: 25000.55 }) });
    assert.deepEqual(r, { fonte: "AA", custoReal: 170000, valoriza: 25000.55, custoTotalSemForplan: null });
    const semTd = calcularCustoAA({ valor_aquisicao: null, valoriza: 0, custo_total: null, custo_forplan: 0, aa: aa({ valor_top_dealer: null }) });
    assert.equal(semTd.valoriza, 0);
  });

  it("(b) não mexe no custo: custo real e sem Forplan iguais com qualquer Top Dealer", () => {
    const base = calcularCustoAA({ ...REU0G14, aa: aa({ valor_avaliado: 168500.1, valor_top_dealer: 0 }) });
    for (const td of [null, 0, 26000, 99999.99]) {
      const r = calcularCustoAA({ ...REU0G14, aa: aa({ valor_avaliado: 168500.1, valor_top_dealer: td }) });
      assert.equal(r.custoReal, base.custoReal);
      assert.equal(r.custoTotalSemForplan, base.custoTotalSemForplan);
      assert.equal(r.valoriza, 26499.9);
    }
  });

  it("sem aquisição: custo real e sem Forplan ficam vazios (nunca negativo inventado)", () => {
    const r = calcularCustoAA({ valor_aquisicao: null, valoriza: 1000, custo_total: 5000, custo_forplan: 0 });
    assert.equal(r.custoReal, null);
    assert.equal(r.custoTotalSemForplan, null);
  });

  it("soma em centavos não desvia (0,1 + 0,2)", () => {
    const r = calcularCustoAA({ valor_aquisicao: 0.1, valoriza: 0, custo_total: 0.3, custo_forplan: 0.2 });
    assert.equal(r.custoTotalSemForplan, 0.1);
  });

  it("catálogo: colunas novas leem a mesma regra; fipe_confirmada não mexe na fipe antiga", () => {
    const v = { ...RBN2B89, chassi: "X", placa: "RBN2B89", fipe: 200000, fipe_confirmada: null } as unknown as VeiculoExportavel;
    assert.equal(CATALOGO_ESTOQUE.get("custo_real_aa")!.getValor(v), 192000);
    assert.equal(CATALOGO_ESTOQUE.get("valoriza_aa")!.getValor(v), 0);
    assert.equal(CATALOGO_ESTOQUE.get("custo_total_sem_forplan_aa")!.getValor(v), 230019.84);
    assert.equal(CATALOGO_ESTOQUE.get("fonte_custo")!.getValor(v), "NBS");
    assert.equal(CATALOGO_ESTOQUE.get("fipe")!.getValor(v), 200000);
    assert.equal(CATALOGO_ESTOQUE.get("fipe_confirmada")!.getValor(v), null);
  });

  it("catálogo (Excel/export AA/NBS): AA com avaliado 0 sai NBS; Top Dealer 0 sai valoriza = entrada − avaliado", () => {
    const base = { ...RBN2B89, chassi: "X", placa: "RBN2B89", fipe: null, fipe_confirmada: null };
    const zero = { ...base, aa: aa({ valor_avaliado: 0 }) } as unknown as VeiculoExportavel;
    assert.equal(CATALOGO_ESTOQUE.get("fonte_custo")!.getValor(zero), "NBS");
    assert.equal(CATALOGO_ESTOQUE.get("custo_real_aa")!.getValor(zero), 192000);
    const td0 = { ...base, aa: aa({ valor_avaliado: 180000, valor_top_dealer: 0 }) } as unknown as VeiculoExportavel;
    assert.equal(CATALOGO_ESTOQUE.get("fonte_custo")!.getValor(td0), "AA");
    assert.equal(CATALOGO_ESTOQUE.get("custo_real_aa")!.getValor(td0), 180000);
    assert.equal(CATALOGO_ESTOQUE.get("valoriza_aa")!.getValor(td0), 12000);
  });
});

describe("escolha da avaliação (espelho da view aa_avaliacao_vigente)", () => {
  it("UTILIZADO > REPASSE > AGUARDANDO MESA > outro; depois data; depois aa_id", () => {
    const l = [
      aa({ aa_id: 1, status: "AVALIADO", data_avaliacao: "2026-12-01T00:00:00-03:00" }),
      aa({ aa_id: 2, status: "REPASSE", data_avaliacao: "2026-11-01T00:00:00-03:00" }),
      aa({ aa_id: 3, status: "UTILIZADO", data_avaliacao: "2026-01-01T00:00:00-03:00" }),
      aa({ aa_id: 4, status: "UTILIZADO", data_avaliacao: "2026-02-01T00:00:00-03:00" }),
      aa({ aa_id: 5, status: "UTILIZADO", data_avaliacao: "2026-02-01T00:00:00-03:00" }),
    ];
    assert.equal(escolherAvaliacao(l)?.aa_id, 5);
    assert.equal(escolherAvaliacao(l.slice(0, 2))?.aa_id, 2);
  });

  it("status normalizado como no banco", () => {
    assert.equal(normalizarStatusAA("  aguardando   mesa "), "AGUARDANDO MESA");
    assert.equal(normalizarStatusAA("Utilizádo"), "UTILIZADO");
    assert.equal(normalizarStatusAA(""), null);
  });
});
