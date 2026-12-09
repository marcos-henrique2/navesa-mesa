/**
 * Anúncio do Auto Avaliar para carro da mesa (arquitetura §4.1).
 *
 * `gerarAnuncioRepasse` recebe um `AnuncioInput` (subconjunto de `Repasse`).
 * Com repasse ativo do mesmo chassi, usa o repasse inteiro: o texto fica
 * IDÊNTICO ao da tela de repasses. Sem repasse, monta do snapshot do item com
 * IPVA, documentação, cautelar e observações nulos, e o template já imprime
 * "confirme com a Mesa". A observação da mesa é nota interna: não entra.
 */

import { gerarAnuncioRepasse, type AnuncioInput } from "@/lib/repasses/gerar-anuncio";
import type { Repasse } from "@/lib/repasses/types";
import type { ItemRodada } from "@/lib/mesa/tipos";

export function anuncioInputDeItemMesa(item: ItemRodada, repasseAtivo: Repasse | null): AnuncioInput {
  if (repasseAtivo) return repasseAtivo;
  return {
    modelo: item.modelo ?? "",
    ano_fabricacao: item.ano_fabricacao,
    ano_modelo: item.ano_modelo,
    km: item.km,
    cor: item.cor,
    ipva_status: null,
    ipva_responsavel: null,
    documentacao_status: null,
    cautelar_status_manual: null,
    observacoes: null,
  };
}

export type AnuncioMesa = {
  texto: string;
  /** true quando não há repasse ativo: IPVA/documentação/cautelar saem como "confirme". */
  semDadosRepasse: boolean;
};

export function gerarAnuncioMesa(item: ItemRodada, repasseAtivo: Repasse | null): AnuncioMesa {
  return {
    texto: gerarAnuncioRepasse(anuncioInputDeItemMesa(item, repasseAtivo)),
    semDadosRepasse: repasseAtivo == null,
  };
}
