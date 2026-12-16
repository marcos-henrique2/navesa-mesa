import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  consumirNavegacaoSeca,
  deveSerSeco,
  estiloIndicador,
  marcarNavegacaoSeca,
} from "@/lib/ui/indicador";

describe("estiloIndicador", () => {
  const m = { left: 12, top: 84, width: 230, height: 40 };

  it("pílula cobre o item inteiro (posição e tamanho)", () => {
    assert.deepEqual(estiloIndicador(m, "pilula"), {
      transform: "translate(12px, 84px)",
      width: "230px",
      height: "40px",
      opacity: "1",
    });
  });

  it("barra das abas só anda no X e não define altura", () => {
    const e = estiloIndicador(m, "barra");
    assert.equal(e.transform, "translateX(12px)");
    assert.equal(e.width, "230px");
    assert.equal(e.height, undefined);
  });

  it("sem item ativo (rota fora do menu) o indicador some", () => {
    assert.equal(estiloIndicador(null, "pilula").opacity, "0");
    assert.equal(estiloIndicador({ ...m, width: 0 }, "pilula").opacity, "0");
  });
});

describe("deveSerSeco", () => {
  it("1º posicionamento nunca anima (montagem)", () => {
    assert.equal(deveSerSeco({ jaPosicionado: false, motivo: "ativo", navegacaoSeca: false }), true);
  });

  it("resize (menu recolhendo, janela) nunca anima", () => {
    assert.equal(deveSerSeco({ jaPosicionado: true, motivo: "resize", navegacaoSeca: false }), true);
  });

  it("troca de item por clique desliza", () => {
    assert.equal(deveSerSeco({ jaPosicionado: true, motivo: "ativo", navegacaoSeca: false }), false);
  });

  it("navegação pelo Ctrl+K não desliza", () => {
    assert.equal(deveSerSeco({ jaPosicionado: true, motivo: "ativo", navegacaoSeca: true }), true);
  });
});

describe("marca de navegação seca (Ctrl+K)", () => {
  it("vale uma vez: o 2º consumo já desliza", () => {
    marcarNavegacaoSeca(1_000);
    assert.equal(consumirNavegacaoSeca(1_200), true);
    assert.equal(consumirNavegacaoSeca(1_300), false);
  });

  it("expira: não vaza para um clique bem depois", () => {
    marcarNavegacaoSeca(1_000);
    assert.equal(consumirNavegacaoSeca(60_000), false);
  });

  it("sem marca, nada é seco", () => {
    assert.equal(consumirNavegacaoSeca(5_000), false);
  });
});
