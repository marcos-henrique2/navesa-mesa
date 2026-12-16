import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cn } from "@/lib/utils";

describe("cn com os tokens da repaginada", () => {
  it("tamanho da escala (text-corpo) não briga com cor (text-white)", () => {
    assert.equal(cn("text-corpo", "text-white"), "text-corpo text-white");
    assert.equal(cn("text-apoio", "text-[var(--text-strong)]"), "text-apoio text-[var(--text-strong)]");
  });

  it("dois tamanhos: vale o último", () => {
    assert.equal(cn("text-corpo", "text-apoio"), "text-apoio");
    assert.equal(cn("text-sm", "text-rotulo"), "text-rotulo");
  });

  it("raio de controle/superfície se resolve com outros raios", () => {
    assert.equal(cn("rounded-controle", "rounded-[9px]"), "rounded-[9px]");
    assert.equal(cn("rounded-lg", "rounded-superficie"), "rounded-superficie");
  });
});
