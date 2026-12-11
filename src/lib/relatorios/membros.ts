/**
 * QUAIS CARROS ESTÃO NO RELATÓRIO (PURO).
 *
 *   Automático: filtro salvo (mesma `filtrarEstoque` do Estoque) ∪ incluídos à mão − ocultados.
 *   Lista fixa: incluídos à mão − ocultados (o filtro não traz carro novo).
 *
 * "Saíram" = carros com valor preenchido ou marcação manual que não são membros hoje (os
 * valores ficam guardados; se o carro voltar, voltam junto, com o selo "voltou").
 */
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { ApoioFiltrosEstoque } from "@/lib/inventory/filtros-estoque";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import { filtroSalvoParaFiltrosEstoque, type FiltroSalvo } from "@/lib/relatorios/filtro-salvo";
import type { ModoRelatorio } from "@/lib/relatorios/definicao";
import { diaBrt } from "@/lib/inventory/filtros-estoque";

export type CarroManual = {
  chassi: string;
  acao: "incluir" | "ocultar";
  placa: string | null;
  atualizado_em: string;
  atualizado_por: string | null;
};

export type OrigemMembro = "filtro" | "manual";

export type Membro<V extends VeiculoParsed> = { veiculo: V; origem: OrigemMembro };

export type MotivoSaida = "ocultado" | "fora_do_estoque" | "fora_do_filtro";

export type Saiu<V extends VeiculoParsed> = {
  chassi: string;
  placa: string | null;
  /** O carro ainda no estoque (saiu só do filtro / foi ocultado), ou null (saiu do estoque). */
  veiculo: V | null;
  motivo: MotivoSaida;
  manual: CarroManual | null;
};

export type ResultadoMembros<V extends VeiculoParsed> = { membros: Membro<V>[]; sairam: Saiu<V>[] };

export function calcularMembros<V extends VeiculoParsed>(p: {
  veiculos: readonly V[];
  modo: ModoRelatorio;
  /** null = filtro com erro: nenhum carro entra pelo filtro (os manuais continuam). */
  filtro: FiltroSalvo | null;
  apoio: ApoioFiltrosEstoque;
  manuais: ReadonlyMap<string, CarroManual>;
  chassisComValor: ReadonlySet<string>;
  /** Placa do último valor guardado (para "Saíram" de carro fora do estoque). */
  placaGuardada?: (chassi: string) => string | null;
}): ResultadoMembros<V> {
  const pelofiltro =
    p.modo === "automatico" && p.filtro
      ? new Set(filtrarEstoque(p.veiculos, filtroSalvoParaFiltrosEstoque(p.filtro), p.apoio).map((v) => v.chassi))
      : new Set<string>();

  const membros: Membro<V>[] = [];
  const ehMembro = new Set<string>();
  const porChassi = new Map<string, V>();
  for (const v of p.veiculos) {
    porChassi.set(v.chassi, v);
    const m = p.manuais.get(v.chassi);
    if (m?.acao === "ocultar") continue;
    if (pelofiltro.has(v.chassi)) {
      membros.push({ veiculo: v, origem: "filtro" });
      ehMembro.add(v.chassi);
    } else if (m?.acao === "incluir") {
      membros.push({ veiculo: v, origem: "manual" });
      ehMembro.add(v.chassi);
    }
  }

  const candidatos = new Set<string>([...p.chassisComValor, ...p.manuais.keys()]);
  const sairam: Saiu<V>[] = [];
  for (const chassi of candidatos) {
    if (ehMembro.has(chassi)) continue;
    const m = p.manuais.get(chassi) ?? null;
    const v = porChassi.get(chassi) ?? null;
    // Marcação manual entra mesmo sem valor: ocultar/incluir foi decisão de alguém (mostra quem).
    sairam.push({
      chassi,
      placa: v?.placa ?? m?.placa ?? p.placaGuardada?.(chassi) ?? null,
      veiculo: v,
      motivo: m?.acao === "ocultar" ? "ocultado" : v ? "fora_do_filtro" : "fora_do_estoque",
      manual: m,
    });
  }
  sairam.sort((a, b) => (a.placa ?? a.chassi).localeCompare(b.placa ?? b.chassi));
  return { membros, sairam };
}

/** Evento do diff global do estoque (060 §3). */
export type EventoEstoque = {
  id: number;
  chassi: string;
  placa: string | null;
  tipo: "entrou" | "saiu" | "mudou_patio" | "mudou_loja" | "campo";
  campo: string | null;
  antes: number | null;
  depois: number | null;
  antes_texto: string | null;
  depois_texto: string | null;
  origem: "nbs" | "fipe" | "aa";
  criado_em: string;
};

export type SeloEntrada = "novo" | "voltou";

/**
 * Selo de entrada desde o corte ("desde a sua última visita"):
 *   - voltou: entrou de novo (evento de entrada/mudança depois do corte) e já tinha valor
 *     preenchido ANTES dessa entrada;
 *   - novo: entrou depois do corte (evento), incluído à mão depois do corte, ou — sem o diff
 *     ligado ainda — data de entrada no NBS no dia do corte ou depois.
 */
export function selosEntrada(p: {
  membros: readonly Membro<VeiculoParsed>[];
  corte: string;
  eventos: readonly EventoEstoque[];
  manuais: ReadonlyMap<string, CarroManual>;
  /** chassi → último atualizado_em de valor preenchido. */
  ultimoValorEm: ReadonlyMap<string, string>;
  diffLigado: boolean;
}): Map<string, SeloEntrada> {
  const corteMs = Date.parse(p.corte);
  const entradaPorChassi = new Map<string, number>();
  for (const e of p.eventos) {
    if (e.tipo !== "entrou" && e.tipo !== "mudou_patio" && e.tipo !== "mudou_loja") continue;
    const t = Date.parse(e.criado_em);
    if (t < corteMs) continue;
    entradaPorChassi.set(e.chassi, Math.max(t, entradaPorChassi.get(e.chassi) ?? 0));
  }
  const diaCorte = diaBrt(p.corte);
  const out = new Map<string, SeloEntrada>();
  for (const { veiculo: v, origem } of p.membros) {
    const ent = entradaPorChassi.get(v.chassi);
    const valorEm = p.ultimoValorEm.get(v.chassi);
    if (ent != null) {
      out.set(v.chassi, valorEm && Date.parse(valorEm) < ent ? "voltou" : "novo");
      continue;
    }
    const m = p.manuais.get(v.chassi);
    if (origem === "manual" && m && Date.parse(m.atualizado_em) >= corteMs) {
      out.set(v.chassi, "novo");
      continue;
    }
    if (!p.diffLigado) {
      const dia = diaBrt(v.data_entrada);
      if (dia && diaCorte && dia >= diaCorte) out.set(v.chassi, "novo");
    }
  }
  return out;
}
