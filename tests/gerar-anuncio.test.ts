/**
 * Testes da função pura `gerarAnuncioRepasse`.
 *
 * Cobre IPVA e doc (sempre presentes, com fallback de confirmação), a lógica
 * condicional de observações, a omissão de cautelar, a presença das seções
 * fixas e a formatação de KM/ano.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gerarAnuncioRepasse } from "@/lib/repasses/gerar-anuncio";
import { isIpvaResponsavel } from "@/lib/repasses/types";
import { repasse } from "./_mocks";

describe("gerarAnuncioRepasse", () => {
  it("IPVA pago + doc ok → linhas corretas", () => {
    const txt = gerarAnuncioRepasse(repasse({ ipva_status: "pago", documentacao_status: "ok" }));
    assert.ok(txt.includes("- IPVA: PAGO"));
    assert.ok(txt.includes("- Documentação: APROVADA, em ordem"));
  });

  it("CONDIÇÕES → informa ATPV-e + comunicado de venda (R$ 500) com taxas à parte", () => {
    const txt = gerarAnuncioRepasse(repasse({}));
    assert.ok(txt.includes("ATPV + comunicado de venda"));
    assert.ok(/R\$\s*500/.test(txt));
    assert.ok(txt.includes("taxas de transferência à parte"));
  });

  it("IPVA em_aberto + responsavel comprador → 'EM ABERTO (por conta do comprador)'", () => {
    const txt = gerarAnuncioRepasse(
      repasse({ ipva_status: "em_aberto", ipva_responsavel: "comprador" }),
    );
    assert.ok(txt.includes("- IPVA: EM ABERTO (por conta do comprador)"));
  });

  it("IPVA em_aberto + responsavel null → assume comprador (default de negócio)", () => {
    const txt = gerarAnuncioRepasse(repasse({ ipva_status: "em_aberto", ipva_responsavel: null }));
    assert.ok(txt.includes("- IPVA: EM ABERTO (por conta do comprador)"));
  });

  it("IPVA em_aberto + responsavel navesa → 'será quitado pela Mesa antes da entrega'", () => {
    const txt = gerarAnuncioRepasse(
      repasse({ ipva_status: "em_aberto", ipva_responsavel: "navesa" }),
    );
    assert.ok(txt.includes("- IPVA: EM ABERTO (será quitado pela Mesa antes da entrega)"));
  });

  it("IPVA em_aberto → NUNCA cita valor do IPVA", () => {
    const comprador = gerarAnuncioRepasse(
      repasse({ ipva_status: "em_aberto", ipva_responsavel: "comprador" }),
    );
    const navesa = gerarAnuncioRepasse(
      repasse({ ipva_status: "em_aberto", ipva_responsavel: "navesa" }),
    );
    // A linha de IPVA não contém "R$" nem dígitos de valor.
    for (const txt of [comprador, navesa]) {
      const linha = txt.split("\n").find((l) => l.startsWith("- IPVA")) ?? "";
      assert.ok(!linha.includes("R$"));
      assert.ok(!/\d/.test(linha));
    }
  });

  it("IPVA nao_verificado → mostra mensagem de confirmação com a Mesa", () => {
    const txt = gerarAnuncioRepasse(repasse({ ipva_status: "nao_verificado" }));
    assert.ok(txt.includes("- IPVA: confirme com a Mesa de Repasse antes do lance"));
  });

  it("IPVA null → mostra mensagem de confirmação com a Mesa", () => {
    const txt = gerarAnuncioRepasse(repasse({ ipva_status: null }));
    assert.ok(txt.includes("- IPVA: confirme com a Mesa de Repasse antes do lance"));
  });

  it("doc pendente → 'Documentação: PENDENTE'", () => {
    const txt = gerarAnuncioRepasse(repasse({ documentacao_status: "pendente" }));
    assert.ok(txt.includes("- Documentação: PENDENTE"));
  });

  it("doc irregular → texto de alerta correto", () => {
    const txt = gerarAnuncioRepasse(repasse({ documentacao_status: "irregular" }));
    assert.ok(txt.includes("- Documentação: IRREGULAR — verifique antes do lance"));
  });

  it("doc null/nao_verificado → mostra mensagem de confirmação com a Mesa", () => {
    const esperado = "- Documentação: confirme com a Mesa de Repasse antes do lance";
    const txtNull = gerarAnuncioRepasse(repasse({ documentacao_status: null }));
    assert.ok(txtNull.includes(esperado));
    const txtNv = gerarAnuncioRepasse(repasse({ documentacao_status: "nao_verificado" }));
    assert.ok(txtNv.includes(esperado));
  });

  it("cautelar conforme → 'LAUDO CAUTELAR: CONFORME' em destaque", () => {
    const txt = gerarAnuncioRepasse(repasse({ cautelar_status_manual: "conforme" }));
    assert.ok(txt.includes("LAUDO CAUTELAR: CONFORME"));
  });

  it("cautelar nao_conforme → 'LAUDO CAUTELAR: NÃO CONFORME'", () => {
    const txt = gerarAnuncioRepasse(repasse({ cautelar_status_manual: "nao_conforme" }));
    assert.ok(txt.includes("LAUDO CAUTELAR: NÃO CONFORME"));
  });

  it("cautelar nao_verificado → NÃO inclui linha de LAUDO CAUTELAR", () => {
    const txt = gerarAnuncioRepasse(repasse({ cautelar_status_manual: "nao_verificado" }));
    assert.ok(!txt.includes("LAUDO CAUTELAR"));
  });

  it("cautelar null → NÃO inclui linha de LAUDO CAUTELAR", () => {
    const txt = gerarAnuncioRepasse(repasse({ cautelar_status_manual: null }));
    assert.ok(!txt.includes("LAUDO CAUTELAR"));
  });

  it("cautelar conforme → laudo é a primeira linha da SITUAÇÃO DOCUMENTAL", () => {
    const txt = gerarAnuncioRepasse(
      repasse({ cautelar_status_manual: "conforme", ipva_status: "pago", documentacao_status: "ok" }),
    );
    const linhas = txt.split("\n");
    const idxSecao = linhas.indexOf("SITUAÇÃO DOCUMENTAL");
    // pula o separador logo após o título da seção
    assert.equal(linhas[idxSecao + 2], ">> LAUDO CAUTELAR: CONFORME");
  });

  it("observacoes preenchido → inclui seção OBSERVAÇÕES com o conteúdo", () => {
    const txt = gerarAnuncioRepasse(repasse({ observacoes: "Pneus novos, único dono." }));
    assert.ok(txt.includes("OBSERVAÇÕES"));
    assert.ok(txt.includes("Pneus novos, único dono."));
  });

  it("observacoes vazio/null → NÃO inclui seção OBSERVAÇÕES", () => {
    assert.ok(!gerarAnuncioRepasse(repasse({ observacoes: null })).includes("OBSERVAÇÕES"));
    assert.ok(!gerarAnuncioRepasse(repasse({ observacoes: "   " })).includes("OBSERVAÇÕES"));
  });

  it("sempre inclui as seções fixas", () => {
    const txt = gerarAnuncioRepasse(repasse());
    assert.ok(txt.includes("CONDIÇÕES DA OPERAÇÃO"));
    assert.ok(txt.includes("SITUAÇÃO DOCUMENTAL"));
    assert.ok(txt.includes("LIBERAÇÃO DO VEÍCULO"));
    assert.ok(txt.includes("RETIRADA E CONTATO"));
    assert.ok(txt.includes("IMPORTANTE"));
    assert.ok(txt.includes(">> VENDA EXCLUSIVA PARA REVENDEDORES (B2B) - Grupo Navesa / Repasse"));
  });

  it("tempo de entrega da documentação sempre aparece (config fixa)", () => {
    const txt = gerarAnuncioRepasse(repasse());
    assert.ok(txt.includes("- Tempo de entrega da documentação: de 10 a 15 dias"));
  });

  it("NÃO inclui linha de estrutura jurídica da venda", () => {
    const txt = gerarAnuncioRepasse(repasse());
    assert.ok(!txt.includes("Estrutura da venda"));
    assert.ok(!/procura[çc][ãa]o/i.test(txt));
  });

  it("RETIRADA E CONTATO tem WhatsApp e E-mail reais, sem Telefone", () => {
    const txt = gerarAnuncioRepasse(repasse());
    assert.ok(!txt.includes("Telefone"));
    assert.ok(txt.includes("WhatsApp: (62) 98226-2543 - Marcos Henrique"));
    assert.ok(txt.includes("WhatsApp: (62) 98113-0266 - Viviane Ferreira"));
    assert.ok(!txt.includes("99884-2066"));
    assert.ok(txt.includes("E-mail: marcos.jesus@navesa.com.br"));
  });

  it("inclui o prazo de retirada de 10 dias", () => {
    const txt = gerarAnuncioRepasse(repasse());
    assert.ok(txt.includes("Retirada em até 10 dias"));
  });

  it("formata KM com ponto de milhar (BR)", () => {
    const txt = gerarAnuncioRepasse(repasse({ km: 134694 }));
    assert.ok(txt.includes("134.694 km"));
  });

  it("formata ano fab/modelo no título", () => {
    const txt = gerarAnuncioRepasse(repasse({ ano_fabricacao: 2020, ano_modelo: 2021 }));
    assert.ok(txt.includes("2020/2021"));
  });

  it("ano com um dos campos null usa o que tiver", () => {
    const soFab = gerarAnuncioRepasse(repasse({ ano_fabricacao: 2019, ano_modelo: null }));
    assert.ok(soFab.includes("- 2019"));
    assert.ok(!soFab.includes("2019/"));
    const soModelo = gerarAnuncioRepasse(repasse({ ano_fabricacao: null, ano_modelo: 2022 }));
    assert.ok(soModelo.includes("- 2022"));
  });

  it("KM null → não exibe ' km'", () => {
    const txt = gerarAnuncioRepasse(repasse({ km: null, cor: "BRANCO" }));
    assert.ok(!txt.includes(" km"));
    assert.ok(txt.includes("BRANCO"));
  });

  it("título começa com o modelo", () => {
    const txt = gerarAnuncioRepasse(repasse({ modelo: "ONIX LT 1.0" }));
    assert.ok(txt.startsWith("ONIX LT 1.0 - "));
  });
});

describe("isIpvaResponsavel", () => {
  it("aceita os valores válidos", () => {
    assert.equal(isIpvaResponsavel("comprador"), true);
    assert.equal(isIpvaResponsavel("navesa"), true);
  });

  it("rejeita valores inválidos", () => {
    assert.equal(isIpvaResponsavel("outro"), false);
    assert.equal(isIpvaResponsavel(""), false);
    assert.equal(isIpvaResponsavel(null), false);
    assert.equal(isIpvaResponsavel(undefined), false);
    assert.equal(isIpvaResponsavel(123), false);
  });
});
