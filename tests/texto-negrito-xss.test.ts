/**
 * M2 — a narrativa do "Mês a mês" leva nomes de modelo vindos dos relatórios
 * importados. O negrito tem que sair como <strong> e qualquer HTML no nome,
 * escapado (sem dangerouslySetInnerHTML).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { separarNegrito, TextoNegrito } from "@/components/TextoNegrito";

const render = (texto: string) => renderToStaticMarkup(createElement(TextoNegrito, { texto }));

describe("TextoNegrito", () => {
  it("separa trechos em negrito", () => {
    assert.deepEqual(separarNegrito("a **b** c **d**"), [
      { texto: "a ", negrito: false },
      { texto: "b", negrito: true },
      { texto: " c ", negrito: false },
      { texto: "d", negrito: true },
    ]);
  });

  it("`**` sem par fica como texto", () => {
    assert.deepEqual(separarNegrito("só ** um"), [{ texto: "só ** um", negrito: false }]);
  });

  it("escapa HTML no nome do modelo (XSS)", () => {
    const html = render("🟢 Modelos que mais cresceram: **<img src=x onerror=alert(1)>** (+3).");
    assert.ok(!html.includes("<img"), html);
    assert.ok(html.includes("<strong>&lt;img src=x onerror=alert(1)&gt;</strong>"), html);
  });

  it("escapa aspas e & fora do negrito", () => {
    const html = render(`"x" & <script>alert(1)</script>`);
    assert.ok(!html.includes("<script>"), html);
    assert.ok(html.includes("&quot;x&quot; &amp; &lt;script&gt;"), html);
  });
});
