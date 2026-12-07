import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// O WinSW (System.Xml) recusa o arquivo se um comentário tiver "--" ou terminar em "-".
// Quebrou a instalação no servidor em 07/12/2026.
test("NavesaCerebro.xml: comentários XML válidos (sem '--' dentro, sem '-' no fim)", () => {
  const xml = readFileSync(fileURLToPath(new URL("../deploy/windows/NavesaCerebro.xml", import.meta.url)), "utf8");
  const comentarios = [...xml.matchAll(/<!--([\s\S]*?)-->/g)].map((m) => m[1]);
  assert.ok(comentarios.length > 0);
  for (const c of comentarios) {
    assert.ok(!c.includes("--"), `comentário com '--': ${c.trim().slice(0, 80)}`);
    assert.ok(!c.endsWith("-"), `comentário terminando em '-': ${c.trim().slice(0, 80)}`);
  }
  assert.match(xml, /<service>[\s\S]*<\/service>/);
});
