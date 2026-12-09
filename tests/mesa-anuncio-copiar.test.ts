/**
 * Adaptador do anúncio (arquitetura §4.1) e helpers de cópia/atalhos da
 * lista de publicação (decisão A5).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { anuncioInputDeItemMesa, gerarAnuncioMesa } from "@/lib/mesa/anuncio";
import { gerarAnuncioRepasse } from "@/lib/repasses/gerar-anuncio";
import { MSG_CONFIRME_MESA } from "@/lib/repasses/anuncio-config";
import { acaoDaTecla, placaParaCopia, valorParaCopia } from "@/lib/mesa/copiar";
import { numeroDoSegmento, rotuloRodada } from "@/lib/mesa/tipos";
import type { ItemRodada } from "@/lib/mesa/tipos";
import { repasse } from "./_mocks";

const ITEM: ItemRodada = {
  id: 1, ordem: 1, chassi: "9BF1", placa: "QWE4R56", cod_empresa: 2, loja_nome: null, patio: "AEROPORTO",
  marca: "FORD", modelo: "ECOSPORT FREESTYLE 1.5", ano_fabricacao: 2018, ano_modelo: 2019, km: 91004, cor: "PRATA",
  dias_patio: 143, custo_entrada: null, valoriza: null, custo_real: 52870, fipe: null, preco_venda: null,
};

describe("anúncio da mesa", () => {
  it("com repasse ativo: texto IDÊNTICO ao da tela de repasses", () => {
    const rep = repasse({ ipva_status: "pago", documentacao_status: "ok", cautelar_status_manual: "conforme", observacoes: "Pneus novos" });
    const m = gerarAnuncioMesa(ITEM, rep);
    assert.equal(m.texto, gerarAnuncioRepasse(rep));
    assert.equal(m.semDadosRepasse, false);
  });

  it("sem repasse: usa o snapshot e pede confirmação de IPVA/documentação", () => {
    const m = gerarAnuncioMesa(ITEM, null);
    assert.equal(m.semDadosRepasse, true);
    assert.ok(m.texto.startsWith("ECOSPORT FREESTYLE 1.5 - 2018/2019\nPRATA | 91.004 km"));
    assert.ok(m.texto.includes(`- IPVA: ${MSG_CONFIRME_MESA}`));
    assert.ok(m.texto.includes(`- Documentação: ${MSG_CONFIRME_MESA}`));
    assert.ok(!m.texto.includes("LAUDO CAUTELAR"));
    assert.ok(!m.texto.includes("OBSERVAÇÕES"));
  });

  it("adaptador sem repasse zera só os campos do repasse", () => {
    const a = anuncioInputDeItemMesa({ ...ITEM, modelo: null }, null);
    assert.equal(a.modelo, "");
    assert.equal(a.km, 91004);
    assert.equal(a.ipva_status, null);
  });
});

describe("cópia na publicação", () => {
  it("valores só com dígitos", () => {
    assert.equal(valorParaCopia(55000), "55000");
    assert.equal(valorParaCopia(139900), "139900");
    assert.equal(valorParaCopia(45000.5), "45000,50");
    assert.equal(valorParaCopia(0.1 + 0.2), "0,30");
  });
  it("placa sem hífen nem espaço", () => {
    assert.equal(placaParaCopia("abc-1d23 "), "ABC1D23");
  });
  it("atalhos 1–4, Enter, J/K, U", () => {
    assert.deepEqual(acaoDaTecla("1"), { tipo: "copiar", campo: 1 });
    assert.deepEqual(acaoDaTecla("4"), { tipo: "copiar", campo: 4 });
    assert.equal(acaoDaTecla("5"), null);
    assert.deepEqual(acaoDaTecla("Enter"), { tipo: "ja_subi" });
    assert.deepEqual(acaoDaTecla("J"), { tipo: "proximo" });
    assert.deepEqual(acaoDaTecla("k"), { tipo: "anterior" });
    assert.deepEqual(acaoDaTecla("u"), { tipo: "desfazer" });
  });
});

describe("rótulo e URL da rodada", () => {
  it("R014 e segmentos aceitos", () => {
    assert.equal(rotuloRodada(14), "R014");
    assert.equal(rotuloRodada(1234), "R1234");
    assert.equal(numeroDoSegmento("14"), 14);
    assert.equal(numeroDoSegmento("R014"), 14);
    assert.equal(numeroDoSegmento("r14"), 14);
    assert.equal(numeroDoSegmento("abc"), null);
    assert.equal(numeroDoSegmento("0"), null);
    // URI malformada não lança (LOW 5: vira 404, não 500)
    assert.equal(numeroDoSegmento("%E0%A4%A"), null);
    assert.equal(numeroDoSegmento("%"), null);
  });
});
