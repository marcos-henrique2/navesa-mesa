/**
 * Busca de placa tolerante a formato antigo (LLLDDDD) × Mercosul (LLLDLDD).
 * Caso real: OYP9I91 está gravado como OYP-9891 (o NBS de estoque manda no formato antigo).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { placaCanonica, placaCasa } from "@/lib/utils/placa";

describe("placaCasa — antigo × Mercosul", () => {
  it("placa completa nos dois sentidos", () => {
    assert.equal(placaCasa("OYP-9891", "OYP9I91"), true);
    assert.equal(placaCasa("OYP9I91", "OYP-9891"), true);
    assert.equal(placaCasa("QKF-8670", "qkf8g70"), true);
    assert.equal(placaCasa("QKF8G70", "QKF 8670"), true);
  });

  it("termo parcial começando com LLLD + letra A–J", () => {
    assert.equal(placaCasa("OYP-9891", "OYP9I"), true);
    assert.equal(placaCasa("OYP-9891", "OYP9I9"), true);
    assert.equal(placaCasa("OYP9I91", "OYP98"), true);
    assert.equal(placaCasa("OYP9I91", "OYP989"), true);
  });

  it("final da placa: DLDD e DDDD acham os dois formatos", () => {
    for (const termo of ["9I91", "9891"]) {
      assert.equal(placaCasa("OYP-9891", termo), true, termo);
      assert.equal(placaCasa("OYP9I91", termo), true, termo);
    }
    assert.equal(placaCasa("OYP-9891", "P9I91"), true);
    assert.equal(placaCasa("OYP-9891", "YP9I91"), true);
  });

  it("termo literal Mercosul continua casando com a própria placa", () => {
    assert.equal(placaCasa("QKF8G70", "8G7"), true);
    assert.equal(placaCasa("QKF8G70", "F8G"), true);
    assert.equal(placaCasa("ABC1K23", "ABC1K"), true);
  });

  it("termo curto/ambíguo não é convertido (sem falso positivo)", () => {
    // "9I" e "P9I9" não têm posição inequívoca: não viram "98"/"P989".
    assert.equal(placaCasa("OYP-9891", "9I"), false);
    assert.equal(placaCasa("OYP-9891", "P9I9"), false);
    assert.equal(placaCasa("XYZ-1989", "9I"), false);
    assert.equal(placaCasa("OYP-9891", "8G7"), false);
  });

  it("Mercosul com 5ª letra depois de J não tem forma antiga", () => {
    assert.equal(placaCasa("ABC1K23", "ABC1023"), false);
    assert.equal(placaCasa("ABC-1023", "ABC1K23"), false);
    assert.equal(placaCasa("ABC-1023", "1K23"), false);
  });

  it("não confunde placas diferentes", () => {
    assert.equal(placaCasa("OYP-9891", "OYP9J91"), false); // J = 9, não 8
    assert.equal(placaCasa("OYP-9891", "OYQ9I91"), false);
    assert.equal(placaCasa("OYP9I91", "OYP9A91"), false);
  });

  it("termo sem alfanumérico continua casando com tudo", () => {
    assert.equal(placaCasa("OYP-9891", "-"), true);
  });
});

describe("placaCanonica", () => {
  it("Mercosul A–J vira antigo; o resto fica igual", () => {
    assert.equal(placaCanonica("OYP9I91"), "OYP9891");
    assert.equal(placaCanonica("QKF8A70"), "QKF8070");
    assert.equal(placaCanonica("OYP9891"), "OYP9891");
    assert.equal(placaCanonica("ABC1K23"), "ABC1K23");
    assert.equal(placaCanonica("OYP9I9"), "OYP9I9");
    assert.equal(placaCanonica(""), "");
  });
});
