import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  THEME_INIT_SCRIPT,
  TEMA_KEY,
  TEMA_PADRAO,
  normalizarTema,
  proximoTema,
  temaDoEventoStorage,
  temaEhEscuro,
} from "@/lib/tema";

describe("tema padrão", () => {
  it("escuro para quem nunca escolheu", () => {
    assert.equal(TEMA_PADRAO, "dark");
    assert.equal(normalizarTema(null), "dark");
    assert.equal(normalizarTema(undefined), "dark");
  });

  it("valor salvo inválido cai no escuro", () => {
    assert.equal(normalizarTema(""), "dark");
    assert.equal(normalizarTema("azul"), "dark");
  });

  it("quem já escolheu Claro ou Sistema mantém", () => {
    assert.equal(normalizarTema("light"), "light");
    assert.equal(normalizarTema("system"), "system");
    assert.equal(normalizarTema("dark"), "dark");
  });
});

describe("temaEhEscuro", () => {
  it("escuro e claro ignoram o sistema", () => {
    assert.equal(temaEhEscuro("dark", false), true);
    assert.equal(temaEhEscuro("light", true), false);
  });

  it("sistema segue o SO", () => {
    assert.equal(temaEhEscuro("system", true), true);
    assert.equal(temaEhEscuro("system", false), false);
  });
});

describe("proximoTema", () => {
  it("cicla Escuro → Claro → Sistema → Escuro", () => {
    assert.equal(proximoTema("dark"), "light");
    assert.equal(proximoTema("light"), "system");
    assert.equal(proximoTema("system"), "dark");
  });
});

describe("THEME_INIT_SCRIPT", () => {
  type Ambiente = { salvo: string | null; sistemaEscuro: boolean; lancar?: boolean };

  // Roda o script num DOM falso e devolve se a classe .dark ficou no <html>.
  function rodar({ salvo, sistemaEscuro, lancar = false }: Ambiente): boolean {
    let escuro = true; // SSR manda <html class="dark">
    const localStorage = {
      getItem: (k: string) => {
        if (lancar) throw new Error("modo privado");
        return k === TEMA_KEY ? salvo : null;
      },
    };
    const document = {
      documentElement: {
        classList: {
          toggle: (_c: string, ligar: boolean) => {
            escuro = ligar;
          },
        },
      },
    };
    const window = { matchMedia: () => ({ matches: sistemaEscuro }) };
    new Function("localStorage", "document", "window", THEME_INIT_SCRIPT)(localStorage, document, window);
    return escuro;
  }

  it("sem preferência salva fica escuro, mesmo com SO claro", () => {
    assert.equal(rodar({ salvo: null, sistemaEscuro: false }), true);
  });

  it("Claro salvo tira o escuro", () => {
    assert.equal(rodar({ salvo: "light", sistemaEscuro: true }), false);
  });

  it("Sistema salvo segue o SO", () => {
    assert.equal(rodar({ salvo: "system", sistemaEscuro: false }), false);
    assert.equal(rodar({ salvo: "system", sistemaEscuro: true }), true);
  });

  it("localStorage indisponível mantém o escuro do SSR", () => {
    assert.equal(rodar({ salvo: null, sistemaEscuro: false, lancar: true }), true);
  });
});

describe("tema trocado em outra aba (evento storage)", () => {
  it("aplica o tema novo quando a chave é a do tema", () => {
    assert.equal(temaDoEventoStorage(TEMA_KEY, "light"), "light");
    assert.equal(temaDoEventoStorage(TEMA_KEY, "system"), "system");
    assert.equal(temaDoEventoStorage(TEMA_KEY, "dark"), "dark");
  });

  it("chave removida ou valor inválido volta ao padrão (escuro)", () => {
    assert.equal(temaDoEventoStorage(TEMA_KEY, null), "dark");
    assert.equal(temaDoEventoStorage(TEMA_KEY, "azul"), "dark");
  });

  it("localStorage.clear() (chave null) volta ao padrão", () => {
    assert.equal(temaDoEventoStorage(null, null), "dark");
  });

  it("outra chave do localStorage não mexe no tema", () => {
    assert.equal(temaDoEventoStorage("navesa-mesa:sidebar-collapsed", "true"), null);
  });
});
