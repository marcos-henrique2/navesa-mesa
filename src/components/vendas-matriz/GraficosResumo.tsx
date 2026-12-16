"use client";

import { useMemo, useState } from "react";
import { Cascata, type DegrauCascata, type TomBarra } from "@/components/graficos/Cascata";
import { BarrasDivergentes } from "@/components/graficos/BarrasDivergentes";
import { DicaTip, LinhaTip, TituloTip } from "@/components/graficos/useFocoGrafico";
import { SegmentedToggle } from "@/components/ui/SegmentedToggle";
import { Tabela, Td, Th } from "@/components/ui/Tabela";
import { Painel } from "@/components/ui/Painel";
import {
  margensPorVenda,
  montarPonte,
  resumoLucroPrejuizo,
  type ChaveDegrau,
  type Degrau,
  type MargemVenda,
  type Ponte,
} from "@/lib/export/vendas-matriz/graficos-painel";
import { chaveVendedor, rotuloVendedor } from "@/lib/export/vendas-matriz/filtrar-vendas";
import type { LinhaVendaMatriz } from "@/lib/export/vendas-matriz/tipos";
import { formatarCurtoBRL } from "@/lib/graficos/escala";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import { InfoTooltip } from "./BlocoKpis";
import { fmtFrac } from "./comum";
import { GraficoOuDados, useVerDados } from "./VerDados";

const ROTULO_EIXO: Record<ChaveDegrau, { linhas: [string] | [string, string]; curto: string }> = {
  receita: { linhas: ["Receita"], curto: "Receita" },
  custo: { linhas: ["Custo", "de entrada"], curto: "Custo" },
  lucroBruto: { linhas: ["Lucro", "bruto"], curto: "L. bruto" },
  despesaGeral: { linhas: ["Despesa", "geral"], curto: "Desp." },
  forplan: { linhas: ["F Plan"], curto: "F Plan" },
  impostos: { linhas: ["Impostos"], curto: "Imp." },
  comissao: { linhas: ["Comissão"], curto: "Com." },
  adm: { linhas: ["ADM"], curto: "ADM" },
  margem: { linhas: ["Margem", "gerencial"], curto: "Margem" },
};

function tomDegrau(d: Degrau): TomBarra {
  if (d.tipo === "desconto") return "cst";
  if (d.tipo === "total") return "acc";
  return d.valor < 0 ? "neg" : "pos";
}

/** Vendas com valor no degrau (diferente de zero). */
function comValor(p: Ponte, d: Degrau): LinhaVendaMatriz[] {
  return p.linhas.filter((l) => (d.porVenda(l) ?? 0) !== 0);
}

/** Id estável da venda (para animação e chave React). */
export function idVenda(l: LinhaVendaMatriz): string {
  return `${l.chassi}|${l.placa}|${l.dataVenda?.getTime() ?? ""}`;
}

// ═══════════════════════════════════════════════════════════════════════════
// Ponte
// ═══════════════════════════════════════════════════════════════════════════

export function BlocoPonte({ linhas, onAbrirDegrau }: { linhas: LinhaVendaMatriz[]; onAbrirDegrau: (k: ChaveDegrau) => void }) {
  const [zoom, setZoom] = useState<"cheia" | "zoom">("cheia");
  const { ver, botao, idGrafico, idTabela } = useVerDados("ponte");
  const ponte = useMemo(() => montarPonte(linhas), [linhas]);
  const porChave = new Map(ponte.degraus.map((d) => [d.chave, d]));
  const visiveis = zoom === "zoom" ? ponte.degraus.slice(2) : ponte.degraus;
  const pctReceita = (v: number) => (ponte.receita > 0 ? fmtFrac(v / ponte.receita) : "—");
  const despesas = ponte.degraus.filter((d) => d.tipo === "desconto" && d.chave !== "custo").reduce((s, d) => s + d.valor, 0);
  const margem = porChave.get("margem")?.valor ?? 0;
  const lucroBruto = porChave.get("lucroBruto")?.valor ?? 0;

  const degraus: DegrauCascata<ChaveDegrau>[] = visiveis.map((d) => ({
    chave: d.chave,
    rotulo: ROTULO_EIXO[d.chave].linhas,
    rotuloCurto: ROTULO_EIXO[d.chave].curto,
    de: d.de,
    ate: d.ate,
    valor: d.valor,
    tom: tomDegrau(d),
    desconto: d.tipo === "desconto",
    aria: `${d.tipo === "desconto" ? "Menos " : ""}${d.rotulo}: ${formatBRL(d.valor)}, ${pctReceita(d.valor)} da receita. Abrir as vendas.`,
  }));

  const tooltip = (k: ChaveDegrau) => {
    const d = porChave.get(k);
    if (!d) return null;
    const lista = comValor(ponte, d);
    const lucro = d.tipo === "resultado" ? ponte.linhas.filter((l) => (d.porVenda(l) ?? 0) > 0) : [];
    const prej = d.tipo === "resultado" ? ponte.linhas.filter((l) => (d.porVenda(l) ?? 0) < 0) : [];
    const soma = (ls: LinhaVendaMatriz[]) => ls.reduce((s, l) => s + (d.porVenda(l) ?? 0), 0);
    return (
      <>
        <TituloTip>
          {d.tipo === "desconto" ? "(−) " : ""}
          {d.rotulo}
        </TituloTip>
        <LinhaTip rotulo="Valor" valor={formatBRL(d.valor)} />
        <LinhaTip rotulo="% da receita" valor={pctReceita(d.valor)} />
        {d.tipo === "resultado" ? (
          <>
            <LinhaTip rotulo="Carros com lucro" valor={`${formatInt(lucro.length)} · ${formatarCurtoBRL(soma(lucro))}`} cor="var(--pos)" />
            <LinhaTip rotulo="Carros com prejuízo" valor={`${formatInt(prej.length)} · ${formatarCurtoBRL(soma(prej))}`} cor="var(--neg)" />
          </>
        ) : (
          <LinhaTip rotulo="Carros" valor={`${formatInt(lista.length)} de ${formatInt(ponte.linhas.length)}`} />
        )}
        <DicaTip>{d.chave === "adm" && d.valor === 0 ? "ADM ainda sem fonte automática (fica 0 até o upload manual)" : "Clique para ver as vendas deste degrau"}</DicaTip>
      </>
    );
  };

  return (
    <Painel
      aria-labelledby="h-ponte"
      titulo={
        <span id="h-ponte" className="inline-flex items-center gap-1.5">
          Da receita à margem gerencial
          <InfoTooltip
            rotulo="Da receita à margem gerencial"
            texto="Soma das vendas do mês sem as consignadas (ficam fora de toda margem). Mesmas linhas da aba Margens e da aba MARGENS do Excel: custo de entrada, lucro bruto, despesas e margem gerencial."
          />
        </span>
      }
      acoes={
        <>
          <SegmentedToggle
            opcoes={[{ valor: "cheia", label: "Desde a receita" }, { valor: "zoom", label: "Zoom no resultado" }] as const}
            valor={zoom}
            onChange={setZoom}
            ariaLabel="Escala da ponte"
          />
          {botao}
        </>
      }
    >
      <p className="-mt-1 mb-2.5 flex flex-wrap gap-x-[18px] gap-y-1.5 text-apoio text-[var(--text-muted)] tabular-nums">
        <span>
          Receita <b className="text-[var(--text-strong)]">{formatBRL(ponte.receita)}</b>
        </span>
        <span>
          Lucro bruto <b className={lucroBruto < 0 ? "text-neg" : "text-[var(--text-strong)]"}>{formatBRL(lucroBruto)}</b>
        </span>
        <span>
          Despesas <b className="text-[var(--text-strong)]">{formatBRL(-despesas)}</b>
        </span>
        <span>
          Margem gerencial <b className={margem < 0 ? "text-neg" : "text-[var(--text-strong)]"}>{formatBRL(margem)}</b>
        </span>
        {ponte.consignadas > 0 && (
          <span>
            {formatInt(ponte.consignadas)} consignada{ponte.consignadas === 1 ? "" : "s"} fora
          </span>
        )}
      </p>
      <GraficoOuDados
        ver={ver}
        idGrafico={idGrafico}
        idTabela={idTabela}
        grafico={
          <Cascata
            id={`vm-ponte-${zoom}`}
            degraus={degraus}
            ariaLabel={`Ponte da receita à margem gerencial: ${visiveis.map((d) => `${d.rotulo} ${formatBRL(d.valor)}`).join(", ")}`}
            tooltip={tooltip}
            onAtivar={onAbrirDegrau}
          />
        }
        tabela={
          <Tabela rotulo="Ponte da receita à margem gerencial">
            <thead>
              <tr>
                <Th>Degrau</Th>
                <Th alinhar="direita">Valor</Th>
                <Th alinhar="direita">% da receita</Th>
                <Th alinhar="direita">Carros</Th>
              </tr>
            </thead>
            <tbody>
              {ponte.degraus.map((d) => (
                <tr key={d.chave} className={cn(d.tipo !== "desconto" && "font-semibold text-[var(--text-strong)]")}>
                  <Td>
                    {d.tipo === "desconto" ? "(−) " : ""}
                    {d.rotulo}
                  </Td>
                  <Td alinhar="direita" className={cn(d.tipo === "resultado" && d.valor < 0 && "text-neg")}>
                    {formatBRL(d.valor)}
                  </Td>
                  <Td alinhar="direita">{pctReceita(d.valor)}</Td>
                  <Td alinhar="direita">
                    {d.tipo === "resultado"
                      ? `${formatInt(ponte.linhas.filter((l) => (d.porVenda(l) ?? 0) > 0).length)} lucro · ${formatInt(ponte.linhas.filter((l) => (d.porVenda(l) ?? 0) < 0).length)} prejuízo`
                      : formatInt(comValor(ponte, d).length)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Tabela>
        }
      />
      <Legenda />
    </Painel>
  );
}

function Legenda() {
  const itens = [
    ["var(--accfill)", "Receita"],
    ["var(--cst)", "Custos e despesas"],
    ["var(--pos)", "Resultado positivo"],
    ["var(--neg)", "Resultado negativo"],
  ] as const;
  return (
    <p className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-rotulo text-[var(--text-muted)]">
      {itens.map(([cor, r]) => (
        <span key={r} className="inline-flex items-center gap-1.5">
          <i className="inline-block size-2.5 rounded-[3px]" style={{ background: cor }} aria-hidden="true" />
          {r}
        </span>
      ))}
      <span>Passe o mouse ou toque num degrau; clique para ver as vendas.</span>
    </p>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Lucro e prejuízo por venda
// ═══════════════════════════════════════════════════════════════════════════

export function TipVenda({ v }: { v: MargemVenda }) {
  const l = v.linha;
  return (
    <>
      <TituloTip>
        {l.placa} · {l.descricaoVeiculo}
      </TituloTip>
      <LinhaTip rotulo="Vendedor" valor={rotuloVendedor(chaveVendedor(l))} />
      <LinhaTip rotulo="Venda" valor={formatBRL(l.valorVenda)} />
      <LinhaTip rotulo="Margem gerencial" valor={formatBRL(v.margem)} cor={v.margem < 0 ? "var(--neg)" : "var(--pos)"} />
      <LinhaTip rotulo="Margem %" valor={l.valorVenda != null && l.valorVenda > 0 ? fmtFrac(v.margem / l.valorVenda) : "—"} />
      <LinhaTip rotulo="Dias em estoque" valor={l.diasEstoque != null ? formatInt(l.diasEstoque) : "—"} />
      <DicaTip>Clique para abrir a conta do carro</DicaTip>
    </>
  );
}

export function BlocoLucroPrejuizo({ linhas, onAbrirConta }: { linhas: LinhaVendaMatriz[]; onAbrirConta: (l: LinhaVendaMatriz) => void }) {
  const { ver, botao, idGrafico, idTabela } = useVerDados("lucro-prejuizo");
  const vendas = useMemo(() => margensPorVenda(linhas), [linhas]);
  const r = resumoLucroPrejuizo(vendas);
  const porId = new Map(vendas.map((v) => [idVenda(v.linha), v]));
  const semMargem = linhas.filter((l) => !l.consignado).length - vendas.length;

  return (
    <Painel
      aria-labelledby="h-lucro-prejuizo"
      titulo={
        <span id="h-lucro-prejuizo" className="inline-flex items-center gap-1.5">
          Lucro e prejuízo por venda
          <InfoTooltip
            rotulo="Lucro e prejuízo por venda"
            texto="Cada venda do mês (sem consignadas) pela Margem gerencial. Verde = deu lucro; vermelho = deu prejuízo. Vendas sem NF de entrada não têm margem e ficam de fora."
          />
        </span>
      }
      acoes={botao}
    >
      <p className="-mt-1 mb-2.5 flex flex-wrap gap-x-[18px] gap-y-1 text-apoio text-[var(--text-muted)] tabular-nums">
        <span>
          <b className="text-[var(--text-strong)]">{formatInt(r.qtdLucro)}</b> com lucro somam <b className="text-[var(--text-strong)]">{formatBRL(r.somaLucro)}</b>
        </span>
        <span>
          <b className="text-[var(--text-strong)]">{formatInt(r.qtdPrejuizo)}</b> com prejuízo somam <b className="text-neg">{formatBRL(r.somaPrejuizo)}</b>
        </span>
        {semMargem > 0 && <span>{formatInt(semMargem)} sem NF de entrada (sem margem)</span>}
      </p>
      {vendas.length === 0 ? (
        <p className="py-6 text-center text-corpo text-[var(--text-muted)]">Nenhuma venda com margem calculável neste recorte.</p>
      ) : (
        <GraficoOuDados
          ver={ver}
          idGrafico={idGrafico}
          idTabela={idTabela}
          grafico={
            <BarrasDivergentes
              id="vm-lucro-prejuizo"
              itens={vendas.map((v) => ({
                chave: idVenda(v.linha),
                valor: v.margem,
                aria: `${v.linha.placa}, ${v.linha.descricaoVeiculo}: margem gerencial ${formatBRL(v.margem)}. Abrir a conta do carro.`,
              }))}
              ariaLabel={`Margem gerencial de cada venda, da maior para a menor: ${r.qtdLucro} com lucro e ${r.qtdPrejuizo} com prejuízo`}
              tooltip={(k) => {
                const v = porId.get(k);
                return v ? <TipVenda v={v} /> : null;
              }}
              onAtivar={(k) => {
                const v = porId.get(k);
                if (v) onAbrirConta(v.linha);
              }}
            />
          }
          tabela={
            <Tabela rotulo="Margem gerencial por venda" clicavel>
              <thead>
                <tr>
                  <Th>Placa</Th>
                  <Th>Modelo</Th>
                  <Th>Vendedor</Th>
                  <Th alinhar="direita">Dias em estoque</Th>
                  <Th alinhar="direita">Venda</Th>
                  <Th alinhar="direita">Margem gerencial</Th>
                  <Th alinhar="direita">Margem %</Th>
                </tr>
              </thead>
              <tbody>
                {vendas.map((v) => (
                  <tr key={idVenda(v.linha)} onClick={() => onAbrirConta(v.linha)}>
                    <Td>
                      <button type="button" onClick={() => onAbrirConta(v.linha)} className="font-semibold text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc">
                        {v.linha.placa}
                      </button>
                    </Td>
                    <Td className="max-w-[16rem] truncate">{v.linha.descricaoVeiculo}</Td>
                    <Td>{rotuloVendedor(chaveVendedor(v.linha))}</Td>
                    <Td alinhar="direita">{v.linha.diasEstoque != null ? formatInt(v.linha.diasEstoque) : "—"}</Td>
                    <Td alinhar="direita">{formatBRL(v.linha.valorVenda)}</Td>
                    <Td alinhar="direita" className={cn(v.margem < 0 && "text-neg")}>
                      {formatBRL(v.margem)}
                    </Td>
                    <Td alinhar="direita">{v.linha.valorVenda != null && v.linha.valorVenda > 0 ? fmtFrac(v.margem / v.linha.valorVenda) : "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabela>
          }
        />
      )}
    </Painel>
  );
}
