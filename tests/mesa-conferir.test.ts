import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { conferirMesa } from "@/lib/mesa/conferir";
import type { DecisaoVigente, ItemRodada } from "@/lib/mesa/tipos";

function item(id: number, placa: string): ItemRodada {
  return {
    id, ordem: id, chassi: `CH${id}`, placa, cod_empresa: 2, loja_nome: null, patio: null, marca: null, modelo: "KA",
    ano_fabricacao: null, ano_modelo: null, km: null, cor: null, dias_patio: null, custo_entrada: null, valoriza: null,
    custo_real: null, fipe: null, preco_venda: null,
  };
}

function dec(itemId: number, min: number | null, cp: number | null, publicado: boolean): DecisaoVigente {
  return { id: itemId * 10, item_id: itemId, valor_minimo: min, valor_compre_por: cp, observacao: null, origem: "xlsx", publicado_em: publicado ? "2026-12-09T10:00:00Z" : null, criado_em: "2026-12-09T09:00:00Z" };
}

describe("conferirMesa", () => {
  const itens = [item(1, "ABC-1234"), item(2, "QWE4R56"), item(3, "RTY7U89"), item(4, "ZXC0V12"), item(5, "MNB6V54"), item(6, "POI9U87")];
  const vigentes = new Map([
    [1, dec(1, 55000, 58900, true)],
    [2, dec(2, 47000, 49900, true)],
    [3, dec(3, 62000, 64900, true)],
    [4, dec(4, 30000, 31000, false)],
    [6, dec(6, 40000, 41000, false)],
  ]);
  const aa = [
    { placa_norm: "ABC1234", valor_minimo: 55000, valor_compre_por: 58900 },
    { placa_norm: "QWE4R56", valor_minimo: 47000, valor_compre_por: 94900 },
    { placa_norm: "ZXC0V12", valor_minimo: 30000, valor_compre_por: 31000 },
    { placa_norm: "MNB6V54", valor_minimo: 10000, valor_compre_por: 11000 },
  ];
  const r = conferirMesa(aa, itens, vigentes);
  const st = Object.fromEntries(r.itens.map((i) => [i.item_id, i.status]));

  it("os 5 status (placa com e sem hífen)", () => {
    assert.deepEqual(st, { 1: "ok", 2: "divergente", 3: "nao_esta_no_aa", 4: "no_aa_sem_ja_subi", 5: "sem_decisao" });
  });

  it("completa, não publicada e fora do AA não é conferida (pendente)", () => {
    assert.equal(r.resumo.pendentes, 1);
    assert.equal(r.itens.some((i) => i.item_id === 6), false);
  });

  it("guarda os valores do AA e a decisão comparada", () => {
    const d = r.itens.find((i) => i.item_id === 2)!;
    assert.deepEqual(d, { item_id: 2, decisao_id: 20, aa_valor_minimo: 47000, aa_valor_compre_por: 94900, status: "divergente" });
    assert.deepEqual(
      { ok: r.resumo.ok, divergente: r.resumo.divergente, nao: r.resumo.nao_esta_no_aa, sem: r.resumo.sem_decisao, aa: r.resumo.linhas_aa_casadas },
      { ok: 1, divergente: 1, nao: 1, sem: 1, aa: 4 },
    );
  });

  it("igualdade ao centavo: R$ 0,01 de diferença diverge", () => {
    const x = conferirMesa(
      [{ placa_norm: "ABC1234", valor_minimo: 55000.01, valor_compre_por: 58900 }],
      [itens[0]],
      new Map([[1, dec(1, 55000, 58900, true)]]),
    );
    assert.equal(x.itens[0].status, "divergente");
    const y = conferirMesa(
      [{ placa_norm: "ABC1234", valor_minimo: 0.1 + 0.2, valor_compre_por: 58900 }],
      [itens[0]],
      new Map([[1, dec(1, 0.3, 58900, true)]]),
    );
    assert.equal(y.itens[0].status, "ok");
  });
});
