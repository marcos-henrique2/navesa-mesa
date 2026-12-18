/**
 * Aviso "carro já vendido" da busca do Estoque (mockup aprovado, 18/12/2026).
 *
 * Só dispara quando a busca é uma PLACA completa (7 caracteres, antiga ou Mercosul) ou um
 * CHASSI completo (17). Busca parcial ou por modelo não dispara. Usa só as vendas que já
 * vieram para o cliente (a RLS recorta por perfil). Puro: sem I/O, testável.
 */
import type { VeiculoParsed, VendaParsed } from "@/lib/parsers/tipos-nbs";
import { normalizarIdentificador, placaOutroFormato } from "@/lib/utils/placa";
import { formatarDataBR, hojeLocal } from "@/lib/utils/data-local";

export type TipoBusca = "placa" | "chassi";

/**
 * - `vendido`: há venda e o carro não está no estoque.
 * - `reentrada`: está no estoque e a venda é anterior à entrada atual (recompra/volta).
 * - `vendido_no_estoque`: está no estoque, mas a venda é da entrada atual ou depois
 *   (venda ainda não refletida ou desfeita) — confira no NBS.
 */
export type SituacaoAvisoVendido = "vendido" | "reentrada" | "vendido_no_estoque";

export type AvisoVendido = {
  situacao: SituacaoAvisoVendido;
  tipo: TipoBusca;
  /** Venda mais recente do carro. */
  venda: VendaParsed;
  /** Vendas distintas encontradas (≥ 1). */
  qtVendas: number;
  placa: string;
  modelo: string;
  ano: number | null;
  /** dd/mm/aaaa no calendário de Brasília; null se a venda não tem data. */
  dataVenda: string | null;
  /** Entrada atual no estoque (só quando está no estoque e tem data). */
  dataEntrada: string | null;
  loja: string | null;
  vendedor: string | null;
};

const RE_PLACA = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/;
const RE_CHASSI = /^[A-Z0-9]{17}$/;

/** Classifica a busca: placa/chassi completos (normalizados) ou null (não dispara aviso). */
export function identificarBusca(busca: string): { tipo: TipoBusca; valor: string } | null {
  const valor = normalizarIdentificador(busca);
  if (RE_PLACA.test(valor)) return { tipo: "placa", valor };
  if (RE_CHASSI.test(valor) && /\d/.test(valor)) return { tipo: "chassi", valor };
  return null;
}

/** Dia (YYYY-MM-DD, Brasília) — compara por calendário, não por hora. */
function dia(d: Date | null): string | null {
  return d ? hojeLocal(d) : null;
}

function texto(s: string | null | undefined): string | null {
  const t = s?.trim();
  return t ? t : null;
}

export function avaliarAvisoVendido(
  busca: string,
  vendas: readonly VendaParsed[],
  veiculos: readonly VeiculoParsed[],
  nomeLoja?: (codEmpresa: number) => string | null,
): AvisoVendido | null {
  const id = identificarBusca(busca);
  if (!id) return null;

  const chaves = new Set<string>([id.valor]);
  if (id.tipo === "placa") {
    const outro = placaOutroFormato(id.valor);
    if (outro) chaves.add(outro);
  }
  const casa = (v: { placa: string; chassi: string }): boolean =>
    chaves.has(normalizarIdentificador(id.tipo === "placa" ? v.placa : v.chassi));

  // Mesma venda pode vir repetida (snapshots): conta por chassi + dia da venda.
  const porChave = new Map<string, VendaParsed>();
  for (const v of vendas) {
    if (!casa(v)) continue;
    const k = `${normalizarIdentificador(v.chassi)}|${dia(v.data_venda) ?? ""}`;
    if (!porChave.has(k)) porChave.set(k, v);
  }
  if (porChave.size === 0) return null;

  const encontradas = [...porChave.values()].sort(
    (a, b) => (b.data_venda?.getTime() ?? -Infinity) - (a.data_venda?.getTime() ?? -Infinity),
  );
  const venda = encontradas[0];
  const noEstoque = veiculos.find(casa) ?? null;

  const diaVenda = dia(venda.data_venda);
  const diaEntrada = noEstoque ? dia(noEstoque.data_entrada) : null;

  let situacao: SituacaoAvisoVendido;
  if (!noEstoque) situacao = "vendido";
  else if (diaVenda && diaEntrada && diaVenda < diaEntrada) situacao = "reentrada";
  else situacao = "vendido_no_estoque";

  return {
    situacao,
    tipo: id.tipo,
    venda,
    qtVendas: encontradas.length,
    placa: texto(venda.placa) ?? texto(noEstoque?.placa) ?? id.valor,
    modelo: texto(venda.modelo) ?? texto(noEstoque?.modelo) ?? "",
    ano: venda.ano_modelo ?? venda.ano_fabricacao ?? null,
    dataVenda: diaVenda ? formatarDataBR(diaVenda) : null,
    dataEntrada: diaEntrada ? formatarDataBR(diaEntrada) : null,
    loja: texto(venda.empresa_nome) ?? texto(nomeLoja?.(venda.cod_empresa)),
    vendedor: texto(venda.vendedor_nome),
  };
}
