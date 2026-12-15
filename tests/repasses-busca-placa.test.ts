/**
 * Testes da busca por placa (helper puro `placaCasa`) do /repasses.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { placaCasa } from "@/lib/utils/placa";

describe("placaCasa — busca tolerante a hífen/espaço/case", () => {
  it("acha 'QKF-2016' buscando 'QKF2016' (sem hífen do lado da busca)", () => {
    assert.equal(placaCasa("QKF-2016", "QKF2016"), true);
  });

  it("acha parcial e case-insensitive: 'qkf' casa com 'QKF-2016'", () => {
    assert.equal(placaCasa("QKF-2016", "qkf"), true);
  });

  it("acha buscando com hífen quando a placa não tem: 'QKF-2016' casa 'QKF2016'", () => {
    assert.equal(placaCasa("QKF2016", "QKF-2016"), true);
    assert.equal(placaCasa("QKF2016", "qkf 2016"), true);
  });

  it("termo vazio casa com tudo (filtro inativo); não-match retorna false", () => {
    assert.equal(placaCasa("QKF-2016", ""), true);
    assert.equal(placaCasa("QKF-2016", "   "), true);
    assert.equal(placaCasa("QKF-2016", "XYZ"), false);
    assert.equal(placaCasa(null, "qkf"), false);
  });
});
