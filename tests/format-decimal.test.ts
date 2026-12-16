/**
 * Testes de `formatDecimal` — número com casas fixas em pt-BR, usado no lugar
 * de `toFixed` em texto de tela (vírgula decimal, ponto de milhar).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatDecimal } from "@/lib/utils";

describe("formatDecimal", () => {
  it("usa vírgula decimal", () => {
    assert.equal(formatDecimal(12.345, 1), "12,3");
    assert.equal(formatDecimal(7.5, 2), "7,50");
  });

  it("usa 1 casa por padrão", () => {
    assert.equal(formatDecimal(3), "3,0");
  });

  it("usa ponto de milhar", () => {
    assert.equal(formatDecimal(1234.5, 1), "1.234,5");
  });

  it("mantém o sinal negativo", () => {
    assert.equal(formatDecimal(-0.25, 2), "-0,25");
  });
});
