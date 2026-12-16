import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  dominioComZero,
  easeOutCubic,
  escalaLinear,
  formatarCurtoBRL,
  formatarEixoBRL,
  interpolarMapa,
  ticks,
} from "@/lib/graficos/escala";

describe("escala do kit de gráficos", () => {
  it("ticks redondos cobrindo o domínio", () => {
    assert.deepEqual(ticks(0, 6_900_000, 4), [0, 2_000_000, 4_000_000, 6_000_000]);
    assert.deepEqual(ticks(-16_000, 6_000, 4), [-15_000, -10_000, -5_000, 0, 5_000]);
    assert.deepEqual(ticks(0, 9, 4), [0, 2, 4, 6, 8]);
    assert.deepEqual(ticks(0, 0, 4), [0, 0.2, 0.4, 0.6, 0.8, 1].filter((v) => v <= 0));
  });

  it("domínio sempre inclui o zero, com folga só do lado que tem valor", () => {
    assert.deepEqual(dominioComZero([10, 50], 0.1), [0, 55]);
    assert.deepEqual(dominioComZero([-20, -5], 0.1), [-22, 0]);
    const [a, b] = dominioComZero([-10, 30], 0.1);
    assert.equal(a, -14);
    assert.equal(b, 34);
    assert.deepEqual(dominioComZero([], 0.1), [0, 0.1]);
  });

  it("escala linear e domínio degenerado", () => {
    const y = escalaLinear([0, 100], [200, 0]);
    assert.equal(y(0), 200);
    assert.equal(y(100), 0);
    assert.equal(y(25), 150);
    assert.equal(escalaLinear([5, 5], [0, 10])(5), 5);
  });

  it("formatação em reais com sinal tipográfico", () => {
    assert.equal(formatarEixoBRL(6_000_000), "6,0 mi");
    assert.equal(formatarEixoBRL(-155_000), "−155 mil");
    assert.equal(formatarEixoBRL(0), "0");
    assert.equal(formatarCurtoBRL(6_685_050), "R$ 6,69 mi");
    assert.equal(formatarCurtoBRL(-123_005), "−R$ 123 mil");
    assert.equal(formatarCurtoBRL(812.4), "R$ 812");
    assert.equal(formatarCurtoBRL(null), "—");
  });

  it("transição parte do valor antigo (nunca do zero) e itens novos partem da base", () => {
    const de = new Map([["a", 10]]);
    const para = new Map([["a", 20], ["b", 8]]);
    assert.deepEqual([...interpolarMapa(de, para, 0)], [["a", 10], ["b", 0]]);
    assert.deepEqual([...interpolarMapa(de, para, 0.5)], [["a", 15], ["b", 4]]);
    assert.deepEqual([...interpolarMapa(de, para, 1)], [["a", 20], ["b", 8]]);
    assert.equal(easeOutCubic(0), 0);
    assert.equal(easeOutCubic(1), 1);
    assert.equal(easeOutCubic(2), 1);
  });
});
