/**
 * Testes de valoriza / Ganhos Indiretos no sync Oracle -> Supabase.
 *
 * Regra (decisão Marcos, 07/12/2026): valoriza = coluna "Ganhos Indiretos"
 * do relatório NBS "Custos de Veículos em Estoque" = SUM(VALOR_FINAL) de
 * NBS.VEICULOS_CUSTOS_ESPECIFICOS pra TODOS os CODIGO_CUSTO com
 * NBS.CUSTOS_ESPECIFICOS.TIPO = 11, por chassi_resumido+loja atual.
 * Validado 297/297 ao centavo contra o PDF (a regra antiga 620+462 batia
 * 294/297). Ver scripts/sync-nbs/valoriza.ts — construirMapaValoriza/
 * buscarValoriza são puras; a query (agregada no Oracle, sem JOIN) é
 * verificada aqui só como texto e exercitada contra o Oracle real em
 * scripts/sync-nbs/index.ts.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  construirMapaValoriza,
  buscarValoriza,
  chaveValoriza,
  SQL_SELECT_CUSTOS_VALORIZA,
  TIPO_CUSTO_GANHOS_INDIRETOS,
} from "../scripts/sync-nbs/valoriza";
import { mapearVeiculo } from "../scripts/sync-nbs/mapear-veiculo";
import { mapearVenda } from "../scripts/sync-nbs/mapear-venda";

/** Normaliza espaços pra comparar o SQL sem depender da indentação. */
function sqlNormalizado(sql: string): string {
  return sql.replace(/\s+/g, " ").trim().toUpperCase();
}

describe("SQL_SELECT_CUSTOS_VALORIZA — regra TIPO = 11 agregada no Oracle", () => {
  const sql = sqlNormalizado(SQL_SELECT_CUSTOS_VALORIZA);

  it("TIPO_CUSTO_GANHOS_INDIRETOS é 11", () => {
    assert.equal(TIPO_CUSTO_GANHOS_INDIRETOS, 11);
  });

  it("filtra por subquery de classificação TIPO = 11 em NBS.CUSTOS_ESPECIFICOS (não lista fixa)", () => {
    assert.ok(
      sql.includes("WHERE CODIGO_CUSTO IN ( SELECT CODIGO_CUSTO FROM NBS.CUSTOS_ESPECIFICOS WHERE TIPO = 11 )"),
      sql,
    );
  });

  it("não tem mais a lista hardcoded 620/462", () => {
    assert.ok(!/\b620\b/.test(sql));
    assert.ok(!/\b462\b/.test(sql));
  });

  it("agrega no Oracle: SUM(VALOR_FINAL) AS VALOR_FINAL + GROUP BY CHASSI_RESUMIDO, COD_EMPRESA", () => {
    assert.ok(sql.includes("SELECT CHASSI_RESUMIDO, COD_EMPRESA, SUM(VALOR_FINAL) AS VALOR_FINAL"), sql);
    assert.ok(sql.endsWith("GROUP BY CHASSI_RESUMIDO, COD_EMPRESA"), sql);
  });

  it("descarta linhas zeradas (VALOR_FINAL <> 0) pra reduzir volume", () => {
    assert.ok(sql.includes("AND VALOR_FINAL <> 0"), sql);
  });

  it("não faz JOIN com NBS.VEICULOS (60-150s medido)", () => {
    assert.ok(!sql.includes("JOIN"));
    assert.ok(!sql.includes("NBS.VEICULOS "));
  });
});

describe("construirMapaValoriza — casos validados contra o PDF de estoque (07/12/2026)", () => {
  it("SDL6D60: vários códigos TIPO=11 somam 37.266,76 (regra antiga 620+462 dava 30.000)", () => {
    const mapa = construirMapaValoriza([{ chassiResumido: "SDL6D60", codEmpresa: 2, valorFinal: 37266.76 }]);
    assert.equal(buscarValoriza(mapa, "SDL6D60", 2), 37266.76);
  });

  it("valores negativos de ajuste (estorno) entram na soma", () => {
    const mapa = construirMapaValoriza([
      { chassiResumido: "ABC123", codEmpresa: 2, valorFinal: 3500 },
      { chassiResumido: "ABC123", codEmpresa: 2, valorFinal: -500 },
    ]);
    assert.equal(mapa.get(chaveValoriza("ABC123", 2)), 3000);
  });
});

describe("construirMapaValoriza — agregação por chassi_resumido+cod_empresa", () => {
  it("soma múltiplas linhas do MESMO chassi+empresa (ex.: 620 Ford Valoriza + 600 Venda+Ganhe)", () => {
    const mapa = construirMapaValoriza([
      { chassiResumido: "ABC123", codEmpresa: 2, valorFinal: 20000 },
      { chassiResumido: "ABC123", codEmpresa: 2, valorFinal: 10000 },
    ]);
    assert.equal(mapa.get(chaveValoriza("ABC123", 2)), 30000);
  });

  it("mantém chaves separadas pro MESMO chassi em empresas diferentes", () => {
    const mapa = construirMapaValoriza([
      { chassiResumido: "ABC123", codEmpresa: 2, valorFinal: 30000 },
      { chassiResumido: "ABC123", codEmpresa: 9, valorFinal: 5000 },
    ]);
    assert.equal(mapa.get(chaveValoriza("ABC123", 2)), 30000);
    assert.equal(mapa.get(chaveValoriza("ABC123", 9)), 5000);
  });

  it("ignora linha sem chassi_resumido", () => {
    const mapa = construirMapaValoriza([{ chassiResumido: "", codEmpresa: 2, valorFinal: 30000 }]);
    assert.equal(mapa.size, 0);
  });

  it("lista vazia -> Map vazio", () => {
    const mapa = construirMapaValoriza([]);
    assert.equal(mapa.size, 0);
  });
});

describe("buscarValoriza — caso validado (SCR3B78, Bronco Sport Wildtrak, loja 2)", () => {
  it("SCR3B78 na loja 2 dá exatamente 30000 (match exato com o relatório oficial NBS)", () => {
    const mapa = construirMapaValoriza([{ chassiResumido: "SCR3B78", codEmpresa: 2, valorFinal: 30000 }]);
    assert.equal(buscarValoriza(mapa, "SCR3B78", 2), 30000);
  });
});

describe("buscarValoriza — regras gerais", () => {
  it("chassi+empresa sem linha no Map -> 0 (fato conhecido: sem bônus), nunca null/undefined", () => {
    const mapa = construirMapaValoriza([{ chassiResumido: "XYZ999", codEmpresa: 2, valorFinal: 15000 }]);
    assert.equal(buscarValoriza(mapa, "OUTRO_CHASSI", 2), 0);
  });

  it("mesmo chassi em loja diferente da que tem o custo lançado -> 0 (chave não bate)", () => {
    const mapa = construirMapaValoriza([{ chassiResumido: "XYZ999", codEmpresa: 2, valorFinal: 15000 }]);
    assert.equal(buscarValoriza(mapa, "XYZ999", 9), 0);
  });

  it("chassi_resumido ausente (null/undefined) -> 0, não lança erro", () => {
    const mapa = construirMapaValoriza([]);
    assert.equal(buscarValoriza(mapa, null, 2), 0);
    assert.equal(buscarValoriza(mapa, undefined, 2), 0);
  });

  it("cod_empresa ausente (null/undefined) -> 0, não lança erro", () => {
    const mapa = construirMapaValoriza([{ chassiResumido: "ABC", codEmpresa: 2, valorFinal: 100 }]);
    assert.equal(buscarValoriza(mapa, "ABC", null), 0);
    assert.equal(buscarValoriza(mapa, "ABC", undefined), 0);
  });

  it("Map vazio (loja sem programa de bônus, ex: 71-Renault/91-Geely) -> sempre 0", () => {
    const mapa = new Map<string, number>();
    assert.equal(buscarValoriza(mapa, "QUALQUER", 71), 0);
    assert.equal(buscarValoriza(mapa, "QUALQUER", 91), 0);
  });
});

describe("mapearVeiculo — valoriza via mapaValoriza (CHASSI_RESUMIDO + LOJA_ATUAL da row)", () => {
  it("row com CHASSI_RESUMIDO/LOJA_ATUAL presentes no Map -> valoriza preenchido", () => {
    const mapaValoriza = construirMapaValoriza([{ chassiResumido: "SCR3B78", codEmpresa: 2, valorFinal: 30000 }]);
    const { veiculo } = mapearVeiculo({ CHASSI_RESUMIDO: "SCR3B78", LOJA_ATUAL: 2 }, { mapaValoriza });
    assert.equal(veiculo.valoriza, 30000);
  });

  it("row sem entrada correspondente no Map -> valoriza 0 (não null)", () => {
    const mapaValoriza = construirMapaValoriza([{ chassiResumido: "OUTRO", codEmpresa: 2, valorFinal: 30000 }]);
    const { veiculo } = mapearVeiculo({ CHASSI_RESUMIDO: "SCR3B78", LOJA_ATUAL: 2 }, { mapaValoriza });
    assert.equal(veiculo.valoriza, 0);
  });

  it("sem mapaValoriza nos lookups (não fornecido) -> valoriza 0, não lança erro", () => {
    const { veiculo } = mapearVeiculo({ CHASSI_RESUMIDO: "SCR3B78", LOJA_ATUAL: 2 });
    assert.equal(veiculo.valoriza, 0);
  });

  it("valoriza nunca é reportado em camposSemFonte (é campo computado, não coluna direta)", () => {
    const { camposSemFonte } = mapearVeiculo({});
    assert.ok(!camposSemFonte.includes("valoriza"));
  });
});

describe("mapearVenda — valoriza via mapaValoriza (CHASSI_RESUMIDO + LOJA_ATUAL da row)", () => {
  it("row com CHASSI_RESUMIDO/LOJA_ATUAL presentes no Map -> valoriza preenchido", () => {
    const mapaValoriza = construirMapaValoriza([{ chassiResumido: "SCR3B78", codEmpresa: 2, valorFinal: 30000 }]);
    const { venda } = mapearVenda({ CHASSI_RESUMIDO: "SCR3B78", LOJA_ATUAL: 2 }, { mapaValoriza });
    assert.equal(venda.valoriza, 30000);
  });

  it("row sem entrada correspondente no Map -> valoriza 0 (não null)", () => {
    const mapaValoriza = construirMapaValoriza([{ chassiResumido: "OUTRO", codEmpresa: 2, valorFinal: 30000 }]);
    const { venda } = mapearVenda({ CHASSI_RESUMIDO: "SCR3B78", LOJA_ATUAL: 2 }, { mapaValoriza });
    assert.equal(venda.valoriza, 0);
  });

  it("sem lookups fornecidos -> valoriza 0, não lança erro", () => {
    const { venda } = mapearVenda({ CHASSI_RESUMIDO: "SCR3B78", LOJA_ATUAL: 2 });
    assert.equal(venda.valoriza, 0);
  });
});
