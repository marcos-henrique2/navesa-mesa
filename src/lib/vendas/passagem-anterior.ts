/**
 * Venda de uma PASSAGEM ANTERIOR do carro (PURO).
 *
 * Um chassi pode ser vendido, sair e voltar ao estoque (reentrada: no NBS é uma linha nova em
 * NBS.VEICULOS; a antiga continua vendida). Desde os consignados (065) o sync preserva essa
 * venda antiga em `vendas`. Quem cruza "está vendido?" precisa ignorá-la quando o carro está no
 * estoque de novo: a venda só conta se for do dia da entrada atual ou depois.
 *
 * Datas: "YYYY-MM-DD" (data pura) ou timestamptz/ISO (convertido para o dia de Brasília).
 * Sem uma das datas, a venda CONTA (conservador: sem prova de que é antiga, vale a venda).
 */
import { hojeLocal } from "@/lib/utils/data-local";

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Dia "YYYY-MM-DD" no calendário de Brasília (null se vazio/inválido). */
export function diaDaData(valor: string | null | undefined): string | null {
  if (!valor) return null;
  if (RE_DIA.test(valor)) return valor;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? null : hojeLocal(d);
}

/** `true` quando a venda é de DIA anterior à entrada atual no estoque (passagem antiga, não conta). */
export function ehVendaDePassagemAnterior(dataVenda: string | null | undefined, dataEntradaAtual: string | null | undefined): boolean {
  const venda = diaDaData(dataVenda);
  const entrada = diaDaData(dataEntradaAtual);
  return venda != null && entrada != null && venda < entrada;
}
