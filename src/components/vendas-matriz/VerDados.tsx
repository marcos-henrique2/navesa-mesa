"use client";

import { useState, type ReactNode } from "react";
import { Botao } from "@/components/ui/Botao";

/**
 * "Ver dados": alterna o gráfico ↔ uma tabela com os MESMOS números (para conferir, copiar e
 * para quem usa leitor de tela). O estado vale enquanto a aba está aberta.
 */
export function useVerDados(id: string) {
  const [ver, setVer] = useState(false);
  const idGrafico = `g-${id}`;
  const idTabela = `t-${id}`;
  const botao = (
    <Botao tamanho="xs" aria-pressed={ver} aria-controls={ver ? idTabela : idGrafico} onClick={() => setVer((v) => !v)}>
      {ver ? "Ver gráfico" : "Ver dados"}
    </Botao>
  );
  return { ver, botao, idGrafico, idTabela };
}

/** Mostra só um dos dois; a tabela entra com um fade curto (sem movimento com menos movimento). */
export function GraficoOuDados({
  ver,
  idGrafico,
  idTabela,
  grafico,
  tabela,
}: {
  ver: boolean;
  idGrafico: string;
  idTabela: string;
  grafico: ReactNode;
  tabela: ReactNode;
}) {
  return ver ? (
    <div id={idTabela} className="overflow-x-auto transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none">
      {tabela}
    </div>
  ) : (
    <div id={idGrafico}>{grafico}</div>
  );
}
