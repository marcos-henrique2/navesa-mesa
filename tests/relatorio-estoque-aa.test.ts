/**
 * H1: o export do Relatório customizado do Estoque precisa da avaliação AA na linha
 * (`montarLinha` com `aaPorPlaca`), senão as colunas "AA/NBS" saem do NBS rotuladas AA/NBS.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { construirDefEstoque, gerarRelatorioEstoque } from "@/lib/export/relatorio/estoque";
import { montarLinha } from "@/lib/relatorios/linhas";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import { veiculo } from "./_mocks";

async function linhas(blob: Blob): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await blob.arrayBuffer());
  const ws = wb.worksheets[0]!;
  const out: unknown[][] = [];
  ws.eachRow((r) => out.push((r.values as unknown[]).slice(1)));
  return out;
}

const AA: AvaliacaoAA = {
  placa_norm: "RBN2B89",
  aa_id: 1,
  status: "UTILIZADO",
  data_avaliacao: "2026-12-01T10:00:00-03:00",
  valor_avaliado: 180000,
  valor_top_dealer: 9999,
  confiavel: true,
};

const V = veiculo({
  placa: "RBN-2B89",
  chassi: "8AFAR23L1NJ263961",
  valor_aquisicao: 192000,
  valoriza: 0,
  custo_total: 466735.78,
  custo_forplan: 236715.94,
});

const apoio = (aa: Map<string, AvaliacaoAA>) => ({
  nomeLoja: () => "NAVESA FORD AEROPORTO",
  fipe: new Map<string, number>(),
  fipeConfirmada: new Map<string, number>(),
  aaPorPlaca: aa,
});

const def = construirDefEstoque({
  colunas: ["placa", "custo_real_aa", "valoriza_aa", "custo_total_sem_forplan_aa", "fonte_custo"],
  ordem: ["col:placa", "col:custo_real_aa", "col:valoriza_aa", "col:custo_total_sem_forplan_aa", "col:fonte_custo"],
  filtroLoja: "TODAS",
  incluirTotais: false,
  incluirMedia: false,
});

describe("export do Estoque com AA (H1)", () => {
  it("com a avaliação AA vigente na linha, as colunas AA/NBS vêm do AA", async () => {
    const rows = await linhas(await gerarRelatorioEstoque(def, [montarLinha(V, apoio(new Map([["RBN2B89", AA]])))]));
    const dado = rows[3]!;
    assert.equal(dado[0], "RBN-2B89");
    assert.equal(dado[1], 180000); // custo real = valor avaliado do AA
    assert.equal(dado[2], 12000); // valoriza = aquisição − avaliado (192000 − 180000), não o Top Dealer (9999)
    // despesas = 466735,78 − 192000 = 274735,78; sem Forplan = 180000 + 274735,78 − 236715,94
    assert.equal(dado[3], 218019.84);
    assert.equal(dado[4], "AA");
  });

  it("sem AA (060 ausente ou placa sem avaliação) cai para NBS e diz NBS", async () => {
    const rows = await linhas(await gerarRelatorioEstoque(def, [montarLinha(V, apoio(new Map()))]));
    const dado = rows[3]!;
    assert.equal(dado[1], 192000);
    assert.equal(dado[3], 230019.84);
    assert.equal(dado[4], "NBS");
  });
});
