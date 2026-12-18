/**
 * Aviso "carro já vendido" na busca do Estoque (18/12/2026).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { avaliarAvisoVendido, identificarBusca } from "@/lib/veiculos/aviso-vendido";
import { vendaMaisRecenteDoChassi } from "@/lib/vendas/venda-mais-recente";
import { veiculo, venda } from "./_mocks";

const CHASSI = "9BWZZZ377VT004251";
// Meio-dia em Brasília: o dia não muda com fuso.
const d = (iso: string): Date => new Date(`${iso}T15:00:00Z`);

const vendaQae = venda({
  chassi: CHASSI,
  placa: "QAE-2606",
  modelo: "RANGER XLT",
  ano_modelo: 2022,
  cod_empresa: 2,
  empresa_nome: "NAVESA FORD AEROPORTO",
  vendedor_nome: "JOÃO SILVA",
  data_venda: d("2026-11-10"),
});

describe("identificarBusca", () => {
  it("placa antiga com hífen, sem hífen, minúscula e com espaço", () => {
    for (const b of ["QAE-2606", "QAE2606", "qae2606", " qae 2606 "]) {
      assert.deepEqual(identificarBusca(b), { tipo: "placa", valor: "QAE2606" });
    }
  });

  it("placa Mercosul", () => {
    assert.deepEqual(identificarBusca("rfa1d23"), { tipo: "placa", valor: "RFA1D23" });
  });

  it("chassi completo (17)", () => {
    assert.deepEqual(identificarBusca(CHASSI.toLowerCase()), { tipo: "chassi", valor: CHASSI });
  });

  it("busca parcial ou por modelo não dispara", () => {
    for (const b of ["", "QAE", "QAE260", "2606", "RANGER", "9BWZZZ377VT00425", "RANGERXLTLIMITED17"]) {
      assert.equal(identificarBusca(b), null, b);
    }
  });
});

describe("avaliarAvisoVendido", () => {
  it("carro nunca vendido: sem aviso", () => {
    assert.equal(avaliarAvisoVendido("ABC1234", [vendaQae], []), null);
  });

  it("busca parcial com venda existente: sem aviso", () => {
    assert.equal(avaliarAvisoVendido("QAE", [vendaQae], []), null);
  });

  it("vendido e fora do estoque, achado pela placa (com/sem hífen, minúscula)", () => {
    for (const b of ["QAE-2606", "qae2606"]) {
      const a = avaliarAvisoVendido(b, [vendaQae], []);
      assert.ok(a);
      assert.equal(a.situacao, "vendido");
      assert.equal(a.tipo, "placa");
      assert.equal(a.placa, "QAE-2606");
      assert.equal(a.modelo, "RANGER XLT");
      assert.equal(a.ano, 2022);
      assert.equal(a.dataVenda, "10/11/2026");
      assert.equal(a.loja, "NAVESA FORD AEROPORTO");
      assert.equal(a.vendedor, "JOÃO SILVA");
      assert.equal(a.qtVendas, 1);
      assert.equal(a.venda.chassi, CHASSI);
    }
  });

  it("placa Mercosul acha a venda gravada no formato antigo (mesmo carro)", () => {
    const a = avaliarAvisoVendido("QAE2G06", [vendaQae], []);
    assert.equal(a?.situacao, "vendido");
  });

  it("chassi completo acha a venda", () => {
    const a = avaliarAvisoVendido(CHASSI.toLowerCase(), [vendaQae], []);
    assert.equal(a?.tipo, "chassi");
    assert.equal(a?.situacao, "vendido");
  });

  it("campos ausentes viram null; loja cai no cadastro", () => {
    const v = { ...vendaQae, empresa_nome: null, vendedor_nome: "  " };
    const sem = avaliarAvisoVendido("QAE2606", [v], []);
    assert.equal(sem?.loja, null);
    assert.equal(sem?.vendedor, null);
    const com = avaliarAvisoVendido("QAE2606", [v], [], (cod) => (cod === 2 ? "Aeroporto" : null));
    assert.equal(com?.loja, "Aeroporto");
  });

  it("várias vendas: usa a mais recente e conta as distintas (repetidas não contam)", () => {
    const antiga = { ...vendaQae, data_venda: d("2024-03-05"), vendedor_nome: "ANA" };
    const recente = { ...vendaQae, data_venda: d("2026-11-10"), vendedor_nome: "JOÃO SILVA" };
    const a = avaliarAvisoVendido("QAE2606", [antiga, recente, { ...recente }], []);
    assert.equal(a?.qtVendas, 2);
    assert.equal(a?.dataVenda, "10/11/2026");
    assert.equal(a?.vendedor, "JOÃO SILVA");
  });

  it("reentrada: está no estoque e a venda é anterior à entrada atual", () => {
    const noEstoque = veiculo({ chassi: CHASSI, placa: "QAE-2606", data_entrada: d("2026-12-01") });
    const a = avaliarAvisoVendido("QAE2606", [vendaQae], [noEstoque]);
    assert.equal(a?.situacao, "reentrada");
    assert.equal(a?.dataEntrada, "01/12/2026");
  });

  it("venda no mesmo dia ou depois da entrada: vendido mas ainda no estoque", () => {
    for (const entrada of ["2026-11-10", "2026-10-01"]) {
      const noEstoque = veiculo({ chassi: CHASSI, placa: "QAE-2606", data_entrada: d(entrada) });
      assert.equal(avaliarAvisoVendido("QAE2606", [vendaQae], [noEstoque])?.situacao, "vendido_no_estoque", entrada);
    }
  });

  it("no estoque sem data de entrada: pede conferência no NBS", () => {
    const noEstoque = veiculo({ chassi: CHASSI, placa: "QAE-2606", data_entrada: null });
    assert.equal(avaliarAvisoVendido(CHASSI, [vendaQae], [noEstoque])?.situacao, "vendido_no_estoque");
  });

  it("reentrada: estoque em placa Mercosul, venda gravada na placa antiga", () => {
    const noEstoque = veiculo({ chassi: CHASSI, placa: "QAE2G06", data_entrada: d("2026-12-01") });
    for (const b of ["QAE2G06", "QAE-2606"]) {
      const a = avaliarAvisoVendido(b, [vendaQae], [noEstoque]);
      assert.equal(a?.situacao, "reentrada", b);
      assert.equal(a?.dataEntrada, "01/12/2026");
    }
  });

  it("duas vendas: antiga antes da entrada e recente depois → vendido_no_estoque", () => {
    const antiga = { ...vendaQae, data_venda: d("2025-01-15") };
    const recente = { ...vendaQae, data_venda: d("2026-12-05") };
    const noEstoque = veiculo({ chassi: CHASSI, placa: "QAE-2606", data_entrada: d("2026-12-01") });
    const a = avaliarAvisoVendido("QAE2606", [recente, antiga], [noEstoque]);
    assert.equal(a?.situacao, "vendido_no_estoque");
    assert.equal(a?.dataVenda, "05/12/2026");
    assert.equal(a?.qtVendas, 2);
  });

  it("venda sem data junto com venda datada: a datada vale", () => {
    const semData = { ...vendaQae, data_venda: null, vendedor_nome: "SEM DATA" };
    const a = avaliarAvisoVendido("QAE2606", [semData, vendaQae], []);
    assert.equal(a?.qtVendas, 2);
    assert.equal(a?.dataVenda, "10/11/2026");
    assert.equal(a?.vendedor, "JOÃO SILVA");
  });
});

describe("vendaMaisRecenteDoChassi (detalhe da venda)", () => {
  it("lista em data ascendente: abre a mais recente, não a primeira", () => {
    const antiga = { ...vendaQae, data_venda: d("2024-03-05"), vendedor_nome: "ANA" };
    const outra = { ...vendaQae, chassi: "OUTRO", data_venda: d("2027-01-01") };
    assert.equal(vendaMaisRecenteDoChassi([antiga, vendaQae, outra], CHASSI), vendaQae);
  });

  it("sem data perde para datada; só sem data devolve a primeira; nenhuma → undefined", () => {
    const semData = { ...vendaQae, data_venda: null };
    assert.equal(vendaMaisRecenteDoChassi([vendaQae, semData], CHASSI), vendaQae);
    assert.equal(vendaMaisRecenteDoChassi([semData, vendaQae], CHASSI), vendaQae);
    assert.equal(vendaMaisRecenteDoChassi([semData], CHASSI), semData);
    assert.equal(vendaMaisRecenteDoChassi([vendaQae], "NADA"), undefined);
  });
});
