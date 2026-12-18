"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { calcMargemVenda } from "@/lib/analytics/margem";
import { formatBRL, formatInt, cn } from "@/lib/utils";
import { normalizarIdentificador } from "@/lib/utils/placa";
import { Painel } from "@/components/ui/Painel";
import { Tabela, Td, Th } from "@/components/ui/Tabela";
import { Placa } from "@/components/ui/Placa";
import { SeloConsignado } from "@/components/ui/SeloConsignado";

/**
 * "Minhas vendas" (`/vendas` do vendedor; docs/arquitetura/acesso-por-perfil.md §5.3).
 *
 * Lista as vendas que o banco devolve para a sessão: o RLS da 059 entrega ao vendedor só as
 * vendas em que ele é o vendedor (`vendedor_codigo`), de qualquer loja; `vendedor_recebeu` não
 * conta. Somente leitura. O admin não chega aqui: `/vendas` o manda para o painel por loja.
 */
export function MinhasVendas() {
  const { vendas, lojas, custosPorPlaca, isHydrated } = useInventory();
  const router = useRouter();
  const [busca, setBusca] = useState("");

  const linhas = useMemo(() => {
    const termo = normalizarIdentificador(busca);
    const texto = busca.trim().toLowerCase();
    return vendas
      .filter((v) => {
        if (!texto) return true;
        return (
          (termo !== "" && (normalizarIdentificador(v.placa).includes(termo) || normalizarIdentificador(v.chassi).includes(termo))) ||
          `${v.marca ?? ""} ${v.modelo}`.toLowerCase().includes(texto)
        );
      })
      .map((v) => ({ v, m: calcMargemVenda(v, custosPorPlaca) }))
      .sort((a, b) => (b.v.data_venda?.getTime() ?? 0) - (a.v.data_venda?.getTime() ?? 0));
  }, [vendas, custosPorPlaca, busca]);

  if (!isHydrated) return <p className="text-sm text-[var(--text-muted)]">Carregando…</p>;

  if (vendas.length === 0) {
    return (
      <Painel className="text-center">
        <p className="text-[var(--text-muted)]">Nenhuma venda sua por aqui ainda. Os dados chegam pelo sync com o NBS, a cada 2h.</p>
      </Painel>
    );
  }

  const totalVendido = linhas.reduce((s, l) => s + l.m.valor, 0);

  return (
    <Painel
      semPadding
      titulo="Minhas vendas"
      apoio={`${formatInt(linhas.length)} venda${linhas.length === 1 ? "" : "s"} · ${formatBRL(totalVendido)} vendidos`}
      acoes={
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar placa, chassi ou modelo"
          aria-label="Buscar nas minhas vendas"
          className="h-9 w-64 rounded-controle border border-line2 bg-[var(--bg-surface)] px-3 text-sm focus:border-acc focus:outline-none max-md:w-full"
        />
      }
    >
      <Tabela clicavel rotulo="Minhas vendas" className="mt-3">
        <thead>
          <tr>
            <Th>Data</Th>
            <Th>Placa</Th>
            <Th>Veículo</Th>
            <Th>Loja</Th>
            <Th alinhar="direita">Valor de venda</Th>
            <Th alinhar="direita">Margem</Th>
          </tr>
        </thead>
        <tbody>
          {linhas.map(({ v, m }) => (
            <tr key={v.chassi} onClick={() => router.push(`/vendas/${v.chassi}`)}>
              <Td>{v.data_venda ? v.data_venda.toLocaleDateString("pt-BR") : "—"}</Td>
              <Td>
                <Link href={`/vendas/${v.chassi}`} onClick={(e) => e.stopPropagation()} className="rounded focus-visible:outline-2 focus-visible:outline-acc">
                  <Placa placa={v.placa} />
                </Link>
              </Td>
              <Td className="max-w-[320px] truncate">
                <span className="inline-flex items-center gap-1.5">
                  {v.marca} {v.modelo}
                  {v.consignado && <SeloConsignado />}
                </span>
              </Td>
              <Td>{nomeOuCodigo(lojas, v.cod_empresa)}</Td>
              <Td alinhar="direita">{formatBRL(m.valor)}</Td>
              <Td alinhar="direita" className={cn(m.margem < 0 && "text-neg")}>
                {formatBRL(m.margem)}
              </Td>
            </tr>
          ))}
        </tbody>
      </Tabela>
      {linhas.length === 0 && <p className="px-5 py-6 text-sm text-[var(--text-muted)]">Nenhuma venda bate com a busca.</p>}
    </Painel>
  );
}
