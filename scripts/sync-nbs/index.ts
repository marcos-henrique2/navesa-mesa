import { createClient } from "@supabase/supabase-js";
import type { Connection } from "oracledb";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import {
  getReferenciaAtual,
  getMarcas,
  getModelos,
  getValor,
  __setFipeCacheStorage,
  configurarClienteFipe,
  usandoApiV2,
} from "@/lib/fipe/service";
import {
  runFipeBatch,
  filtrarVeiculosPendentesFipe,
  registrarTentativasFipe,
  referenciaMaisNovaNoBanco,
  revalidarConfirmadosFipe,
  decidirRebaixamentosFipe,
  reconsultarManuaisComVersao,
  registrarFalhasReconsulta,
  type FipeBatchStatusRow,
} from "@/lib/fipe/batch";
import { atualizarManualReconsultado, rebaixarLinhasFipe } from "@/lib/data/fipe-batch";
import { FipeCacheEmArquivo, lerTentativasFipe, gravarTentativasFipe } from "./fipe-estado-local";
import { aplicarCustoTotalDoBanco, mapaCustoTotalPorChassi } from "./custo-total-fipe";
import { selectAll } from "@/lib/data/supabase";
import { purgarLixeiraUmaVezPorDia, registrarDiffEstoque } from "./relatorios-diff";
import { executarCustosVendidos, lerOpcoesCustos } from "./executar-custos-vendidos";
import { abrirConexaoOracle, modoThinAtivo } from "./conexao-oracle";
import { MAX_CONSIGNADOS_PLAUSIVEL, avisoConsignadosSumiram, syncVeiculos } from "./sync-veiculos";
import { confirmarVendasNoNbs, syncVendas } from "./sync-vendas";
import { gravarVeiculosNode, gravarVendasNode, removerVendasFantasma } from "./gravar";
import {
  processarMarkupOficialEstoque,
  gravarMarkupPilotoDebug,
  construirRegistroDebug,
} from "./calcular-markup-estoque";
import { deveRodarPoda, podarSnapshotsVeiculos } from "./podar-snapshots";
import { gravarRenavams, montarPayloadRenavam } from "./renavam";

/**
 * Orquestrador da sincronização NBS (Oracle) → Supabase.
 *
 * Conecta no Oracle, roda as queries validadas, mapeia pros tipos
 * VeiculoParsed/VendaParsed, imprime resumo + amostra, e GRAVA de verdade
 * (veículos vira um novo snapshot completo em `estoque_snapshots`/`veiculos`,
 * vendas é upsert idempotente por chassi em `vendas`) sempre que
 * SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY estiverem configurados em
 * .env.nbs-sync.local. Sem essas credenciais, roda só como leitura (mesmo
 * comportamento de antes) e reporta a pendência no console — não trava.
 */

function supabaseDisponivel(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function criarClienteSupabaseServiceRole() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

/**
 * Espaço mínimo entre requisições reais à API FIPE no sync (~55 req/min). A
 * FIPE recomenda ficar em 50–60 req/min; o antigo 100ms (10 req/s) estava bem
 * acima. Cache hit (a maioria, com o cache em disco) não espera nada.
 */
const FIPE_INTERVALO_MS = 1100;

async function gravarSyncLog(fonte: "veiculos" | "vendas" | "fipe" | "markup_piloto" | "retencao", linha: {
  iniciado_em: Date;
  finalizado_em: Date;
  status: "sucesso" | "erro";
  linhas_lidas: number | null;
  linhas_gravadas: number | null;
  erro_mensagem: string | null;
}): Promise<void> {
  if (!supabaseDisponivel()) return;

  const sb = criarClienteSupabaseServiceRole();

  const duracao_ms = linha.finalizado_em.getTime() - linha.iniciado_em.getTime();

  const { error } = await sb.from("sync_log").insert({
    fonte,
    iniciado_em: linha.iniciado_em.toISOString(),
    finalizado_em: linha.finalizado_em.toISOString(),
    status: linha.status,
    linhas_lidas: linha.linhas_lidas,
    linhas_gravadas: linha.linhas_gravadas,
    erro_mensagem: linha.erro_mensagem,
    duracao_ms,
  });

  if (error) {
    console.warn(`  (aviso) falha ao gravar sync_log[${fonte}]: ${error.message}`);
  } else {
    console.log(`  sync_log[${fonte}] gravado (status=${linha.status}).`);
  }
}

/**
 * Bloco MARKUP OFICIAL extraído pra função própria — reusado tanto no fluxo
 * completo (agora rodando por padrão, sem precisar de flag — ver nota de
 * 22/10/2026 abaixo) quanto no modo isolado (--somente-markup-piloto), que
 * pula VEÍCULOS/VENDAS/CUSTOS/FIPE pra não precisar esperar o sync inteiro só
 * pra testar esta parte. Ver docs/sync-custos-markup-acesso.md,
 * mapear-markup-oficial.ts e calcular-markup-estoque.ts.
 *
 * VALIDADO E LIGADO POR PADRÃO em 22/10/2026 (piloto rodou pro estoque
 * INTEIRO em produção — 1097/1097 veículos, zero falhas Oracle, zero
 * divergências de reconciliação, 1097/1097 gravados): este bloco agora roda
 * em TODA execução de `npm run sync-nbs`, inclusive o ciclo automático de 2h
 * do servidor, sem precisar de nenhuma flag manual. Processa TODO o estoque
 * do filtro e GRAVA de verdade as 8 categorias oficiais + custo_total no
 * snapshot desta rodada (`snapshotId`), quando a reconciliação confirmar o
 * valor (ver processarMarkupOficialEstoque). `--markup-piloto-limite=N`
 * continua disponível pra cortar a rodada manualmente (útil pra um rollout
 * gradual futuro de alguma mudança neste bloco) e `--markup-piloto-placa=XXX`
 * pra mirar 1 carro (debug/investigação pontual). Em emergência, dá pra
 * desligar SÓ este bloco (mantendo o resto do sync normal) com
 * `--sem-markup-oficial` — ver lerOpcoesCustos.
 *
 * `snapshotId` null (bloco VEÍCULOS falhou ou filtro não plausível nesta
 * rodada, ou modo `--somente-markup-piloto` que nunca roda VEÍCULOS) faz a
 * gravação real ser pulada inteiramente — processarMarkupOficialEstoque só
 * lê/diagnostica (ver aviso que ele mesmo gera nesse caso).
 *
 * Gravação em `markup_piloto_debug` (jsonb bruto, só inspeção manual) agora
 * só acontece no modo `placaAlvo` (debug de 1 carro específico) — decisão
 * de 22/10/2026: gravar 1 linha de debug por veículo em TODA rodada de
 * ~1089 carros faria a tabela crescer sem limite (ela nunca é podada); o
 * resumo em `sync_log` + as próprias colunas gravadas em `veiculos` já são o
 * rastro de auditoria da rodada em escala.
 */
async function executarBlocoMarkupPiloto(
  conn: Connection,
  placaAlvo?: string,
  snapshotId?: number | null,
  limite?: number,
): Promise<void> {
  console.log("\n--- MARKUP OFICIAL (NBS.PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE) ---");
  if (placaAlvo) console.log(`Mirando placa específica: ${placaAlvo} (ignora limite).`);
  else console.log(limite != null ? `Limite manual: ${limite} veículo(s) (rollout gradual).` : "Processando TODO o estoque do filtro (sem limite).");
  if (!placaAlvo && snapshotId == null) {
    console.warn(
      "  (aviso) snapshot de veículos desta rodada indisponível (bloco VEÍCULOS falhou/filtro não plausível, " +
        "ou modo --somente-markup-piloto) — gravação real será pulada, só leitura/diagnóstico.",
    );
  }
  const inicioMarkupPiloto = new Date();
  let linhasGravadasMarkupPiloto: number | null = null;
  try {
    const sbEscrita = supabaseDisponivel() ? criarClienteSupabaseServiceRole() : null;
    const resumo = await processarMarkupOficialEstoque(conn, sbEscrita, snapshotId ?? null, { placaAlvo, limite });

    console.log(
      JSON.stringify({
        candidatos: resumo.candidatosAvaliados,
        sucesso_oracle: resumo.sucessosOracle,
        falha_oracle: resumo.falhasOracle,
        divergentes: resumo.divergentes,
        gravados: resumo.gravados,
        sem_chassi: resumo.semChassiParaGravar,
        sem_correspondencia_no_snapshot: resumo.semCorrespondenciaNoSnapshot,
        falha_gravacao: resumo.falhasGravacao.length,
      }),
    );
    for (const aviso of resumo.avisos) console.warn(`  ${aviso}`);

    // Debug bruto (jsonb) só no modo 1-carro — ver nota no topo da função.
    if (sbEscrita && placaAlvo && resumo.sucessos.length > 0) {
      const registros = resumo.sucessos.map((s) =>
        construirRegistroDebug(s.candidato, s.linhas, s.resultado, s.parametrosFinais),
      );
      await gravarMarkupPilotoDebug(sbEscrita, registros);
      console.log(`Debug bruto: ${registros.length} registro(s) em markup_piloto_debug.`);
    }

    linhasGravadasMarkupPiloto = resumo.gravados;
    const fimMarkupPiloto = new Date();
    await gravarSyncLog("markup_piloto", {
      iniciado_em: inicioMarkupPiloto,
      finalizado_em: fimMarkupPiloto,
      status: resumo.falhasOracle > 0 && resumo.sucessosOracle === 0 ? "erro" : "sucesso",
      linhas_lidas: resumo.candidatosAvaliados,
      linhas_gravadas: linhasGravadasMarkupPiloto,
      erro_mensagem: resumo.avisos.length > 0 ? resumo.avisos.slice(0, 20).join("; ") : null,
    });
  } catch (err) {
    const fimMarkupPiloto = new Date();
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`ERRO no bloco MARKUP OFICIAL: ${msg}`);
    await gravarSyncLog("markup_piloto", {
      iniciado_em: inicioMarkupPiloto,
      finalizado_em: fimMarkupPiloto,
      status: "erro",
      linhas_lidas: null,
      linhas_gravadas: linhasGravadasMarkupPiloto,
      erro_mensagem: msg,
    });
  }
}

/**
 * Consignados que o `estoque_estado` (065) ainda tem no estoque. `null` se não deu pra contar
 * (ex.: 065 ainda não aplicada) — só alimenta um aviso, nunca derruba o sync.
 */
async function contarConsignadosNoEstado(sb: ReturnType<typeof criarClienteSupabaseServiceRole>): Promise<number | null> {
  const { count, error } = await sb
    .from("estoque_estado")
    .select("chassi", { count: "exact", head: true })
    .eq("consignado", true)
    .eq("no_estoque", true);
  if (error) {
    console.warn(`  (aviso) não consegui contar consignados no estoque_estado: ${error.message}`);
    return null;
  }
  return count ?? 0;
}

async function main() {
  const opcoesCustos = lerOpcoesCustos(process.argv.slice(2));
  console.log("=== Sync NBS (Oracle) -> Supabase ===\n");

  const conn = await abrirConexaoOracle();
  console.log(`Conectado ao Oracle. Modo: ${modoThinAtivo() ? "THIN" : "THICK"}.\n`);

  // Chassis em estoque HOJE (filtro validado, ver FILTRO_ESTOQUE em
  // sync-veiculos.ts — recall 98,7% / precisão 99,9%), preenchido no bloco de
  // VEÍCULOS abaixo e reusado no bloco de VENDAS pra limpar vendas fantasma.
  let chassisEmEstoqueAtual: string[] = [];
  // Veículos em estoque mapeados (mesmo filtro acima), reusados no bloco FIPE
  // pra não reconsultar o Supabase — já estão em memória.
  let veiculosEmEstoqueAtual: VeiculoParsed[] = [];
  let filtroVeiculosPlausivel = false;
  // snapshot_id criado pelo bloco VEÍCULOS desta rodada — o bloco MARKUP
  // OFICIAL grava em cima dele (ver executarBlocoMarkupPiloto). null quando
  // a gravação de veículos não rodou (SUPABASE indisponível, filtro não
  // plausível, ou o bloco falhou) — nesse caso o markup fica só leitura.
  let snapshotIdAtual: number | null = null;

  try {
    if (opcoesCustos.somenteCustos) {
      await executarCustosVendidos(conn, opcoesCustos);
      return;
    }
    if (opcoesCustos.somenteMarkupPiloto) {
      // --somente-markup-piloto nunca roda o bloco VEÍCULOS -> não há
      // snapshot desta rodada pra gravar em cima; passa null de propósito
      // (ver aviso em executarBlocoMarkupPiloto) — modo fica só leitura/
      // diagnóstico, igual já era antes de escalar.
      await executarBlocoMarkupPiloto(conn, opcoesCustos.placaAlvo, null, opcoesCustos.markupPilotoLimite);
      return;
    }
    // ─── VEÍCULOS ─────────────────────────────────────────────────────────
    console.log("--- VEÍCULOS ---");
    const inicioVeiculos = new Date();
    let linhasGravadasVeiculos: number | null = null;
    try {
      const resultadoVeiculos = await syncVeiculos(conn);

      console.log(
        `Contagem filtro "em estoque" (DATA_VENDA NULL/sentinela): ${resultadoVeiculos.contagemFiltroEstoque} ` +
          `(${resultadoVeiculos.contagemProprios} próprios + ${resultadoVeiculos.contagemConsignados} consignados)`,
      );
      console.log(
        `Filtro plausível (esperado ~900-1.300 próprios e até ${MAX_CONSIGNADOS_PLAUSIVEL} consignados): ${resultadoVeiculos.filtroPlausivel ? "SIM" : "NÃO"}`,
      );
      console.log(`Veículos mapeados: ${resultadoVeiculos.veiculos.length}`);
      console.log(`Tempo da query de valoriza/bônus (NBS.VEICULOS_CUSTOS_ESPECIFICOS, sem JOIN): ${resultadoVeiculos.tempoMsMapaValoriza}ms`);
      console.log(`Tempo das 6 queries sequenciais de custos detalhados: ${resultadoVeiculos.tempoMsCustosDetalhados}ms`);
      console.log(`Tabelas candidatas a lookup de cor/combustível: ${resultadoVeiculos.lookupsEncontrados.tabelasCombustivelOuCor.join(", ") || "(nenhuma encontrada)"}`);
      console.log(`NBS.PRODUTOS_MODELOS existe: ${resultadoVeiculos.lookupsEncontrados.produtosModelosExiste ? "SIM" : "NÃO"}`);

      if (resultadoVeiculos.filtroPlausivel && resultadoVeiculos.contagemConsignados === 0 && supabaseDisponivel()) {
        const aviso = avisoConsignadosSumiram(0, await contarConsignadosNoEstado(criarClienteSupabaseServiceRole()));
        if (aviso) resultadoVeiculos.warnings.push(aviso);
      }

      if (resultadoVeiculos.warnings.length > 0) {
        console.log(`\n${resultadoVeiculos.warnings.length} warning(s):`);
        for (const w of resultadoVeiculos.warnings) console.log(`  - ${w}`);
      }

      if (resultadoVeiculos.amostra.length > 0) {
        console.log(`\nAmostra (${resultadoVeiculos.amostra.length} de ${resultadoVeiculos.veiculos.length}):`);
        console.log(JSON.stringify(resultadoVeiculos.amostra, null, 2));
      }

      if (resultadoVeiculos.filtroPlausivel) {
        chassisEmEstoqueAtual = resultadoVeiculos.veiculos.map((v) => v.chassi);
        veiculosEmEstoqueAtual = resultadoVeiculos.veiculos;
        filtroVeiculosPlausivel = true;
      }

      if (supabaseDisponivel() && resultadoVeiculos.filtroPlausivel && resultadoVeiculos.veiculos.length > 0) {
        const sbEscrita = criarClienteSupabaseServiceRole();
        const totalLojas = new Set(resultadoVeiculos.veiculos.map((v) => v.cod_empresa)).size;
        const gravacao = await gravarVeiculosNode(sbEscrita, resultadoVeiculos.veiculos, {
          arquivo_nome: `sync-oracle-${new Date().toISOString()}`,
          data_geracao: new Date(),
          total_veiculos: resultadoVeiculos.veiculos.length,
          total_lojas: totalLojas,
        });
        linhasGravadasVeiculos = gravacao.inseridos;
        snapshotIdAtual = gravacao.snapshotId;
        console.log(`\nGravação real: snapshot ${gravacao.snapshotId} criado, ${gravacao.inseridos} veículo(s) inserido(s).`);

        // RENAVAM → veiculo_renavam (066, só admin). NÃO fatal: erro (ex.: 066 não aplicada) é aviso
        // e o snapshot acima continua valendo.
        try {
          const linhasRenavam = montarPayloadRenavam(resultadoVeiculos.renavams, new Date());
          const gravadosRenavam = await gravarRenavams(sbEscrita, linhasRenavam);
          console.log(`RENAVAM: ${gravadosRenavam} carro(s) gravado(s) em veiculo_renavam.`);
        } catch (errRenavam) {
          console.warn(`  (aviso) RENAVAM não gravado (snapshot segue): ${errRenavam instanceof Error ? errRenavam.message : String(errRenavam)}`);
        }
      }

      const fimVeiculos = new Date();
      await gravarSyncLog("veiculos", {
        iniciado_em: inicioVeiculos,
        finalizado_em: fimVeiculos,
        status: "sucesso",
        linhas_lidas: resultadoVeiculos.contagemFiltroEstoque,
        linhas_gravadas: linhasGravadasVeiculos,
        erro_mensagem: resultadoVeiculos.filtroPlausivel ? null : "Filtro fora da faixa plausível — ver warnings.",
      });
    } catch (err) {
      const fimVeiculos = new Date();
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`ERRO em syncVeiculos: ${msg}`);
      await gravarSyncLog("veiculos", {
        iniciado_em: inicioVeiculos,
        finalizado_em: fimVeiculos,
        status: "erro",
        linhas_lidas: null,
        linhas_gravadas: linhasGravadasVeiculos,
        erro_mensagem: msg,
      });
    }

    // ─── VENDAS ───────────────────────────────────────────────────────────
    console.log("\n--- VENDAS (últimos 90 dias) ---");
    const inicioVendas = new Date();
    let linhasGravadasVendas: number | null = null;
    try {
      const resultadoVendas = await syncVendas(conn);

      console.log(`Contagem janela 90 dias: ${resultadoVendas.contagemJanela}`);
      console.log(`Filtro plausível (esperado ~500-1.500): ${resultadoVendas.filtroPlausivel ? "SIM" : "NÃO"}`);
      console.log(`Vendas mapeadas: ${resultadoVendas.vendas.length}`);
      console.log(`Tempo da query de valoriza/bônus (NBS.VEICULOS_CUSTOS_ESPECIFICOS, sem JOIN): ${resultadoVendas.tempoMsMapaValoriza}ms`);

      if (resultadoVendas.warnings.length > 0) {
        console.log(`\n${resultadoVendas.warnings.length} warning(s):`);
        for (const w of resultadoVendas.warnings) console.log(`  - ${w}`);
      }

      if (resultadoVendas.amostra.length > 0) {
        console.log(`\nAmostra (${resultadoVendas.amostra.length} de ${resultadoVendas.vendas.length}):`);
        console.log(JSON.stringify(resultadoVendas.amostra, null, 2));
      }

      if (supabaseDisponivel() && resultadoVendas.filtroPlausivel && resultadoVendas.vendas.length > 0) {
        const sbEscrita = criarClienteSupabaseServiceRole();
        const gravacao = await gravarVendasNode(sbEscrita, resultadoVendas.vendas);
        linhasGravadasVendas = gravacao.total;
        console.log(
          `\nGravação real: ${gravacao.total} venda(s) gravada(s) (upsert por chassi)` +
            (gravacao.duplicatasIgnoradas > 0 ? `, ${gravacao.duplicatasIgnoradas} duplicata(s) de chassi ignorada(s).` : "."),
        );
      }

      // Limpeza de vendas fantasma: qualquer chassi que esteja em `vendas`
      // mas que HOJE está em estoque (chassisEmEstoqueAtual, calculado no
      // bloco de VEÍCULOS acima) é um upsert antigo que nunca foi desfeito —
      // o sync normal só faz UPSERT em `vendas` (nunca DELETE), então quando
      // uma venda é desfeita no NBS (devolução, financiamento caiu, troca
      // reentra como usado etc) e o chassi volta pro estoque, o registro
      // antigo em `vendas` fica órfão pra sempre se ninguém remover. Desde
      // os consignados (065), venda de passagem ANTERIOR (dia < entrada atual)
      // que o NBS reconfirma (linha antiga com DATA_VENDA) é histórico e fica.
      // Ver removerVendasFantasma() em gravar.ts.
      let avisoLimpezaFantasma: string | null = null;
      if (supabaseDisponivel() && chassisEmEstoqueAtual.length > 0) {
        const sbEscrita = criarClienteSupabaseServiceRole();
        const remocao = await removerVendasFantasma(sbEscrita, veiculosEmEstoqueAtual, (chassis) =>
          confirmarVendasNoNbs(conn, chassis),
        );
        if (remocao.falhaNbs) {
          avisoLimpezaFantasma =
            `Limpeza de vendas fantasma pulada: falhou a reconfirmação no NBS (${remocao.falhaNbs}). ` +
            `Nada foi apagado de vendas; a próxima rodada tenta de novo.`;
          console.warn(`\n(aviso) ${avisoLimpezaFantasma}`);
        } else {
          console.log(
            `\nLimpeza de vendas fantasma: ${remocao.removidos} chassi(s) removido(s) de \`vendas\` ` +
              `por estarem em estoque hoje ` +
              `(${remocao.preservadas} venda(s) de passagem anterior reconfirmada(s) no NBS e preservada(s); ` +
              `de ${chassisEmEstoqueAtual.length} chassi(s) em estoque verificados).`,
          );
        }
      }

      const fimVendas = new Date();
      await gravarSyncLog("vendas", {
        iniciado_em: inicioVendas,
        finalizado_em: fimVendas,
        status: "sucesso",
        linhas_lidas: resultadoVendas.contagemJanela,
        linhas_gravadas: linhasGravadasVendas,
        // status segue 'sucesso' (o upsert foi feito); o aviso da limpeza pulada fica registrado aqui.
        erro_mensagem:
          [resultadoVendas.filtroPlausivel ? null : "Filtro fora da faixa plausível — ver warnings.", avisoLimpezaFantasma]
            .filter((m): m is string => m !== null)
            .join(" ") || null,
      });
    } catch (err) {
      const fimVendas = new Date();
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`ERRO em syncVendas: ${msg}`);
      await gravarSyncLog("vendas", {
        iniciado_em: inicioVendas,
        finalizado_em: fimVendas,
        status: "erro",
        linhas_lidas: null,
        linhas_gravadas: linhasGravadasVendas,
        erro_mensagem: msg,
      });
    }

    await executarCustosVendidos(conn, opcoesCustos);

    // ─── MARKUP OFICIAL (padrão, rodando sempre) ─────────────────────────────
    // Roda em TODA rodada, inclusive o ciclo automático de 2h do servidor —
    // sem flag nenhuma (ver nota de 22/10/2026 em executarBlocoMarkupPiloto).
    // --sem-markup-oficial é o escape hatch de emergência: desliga só este
    // bloco, sem afetar VEÍCULOS/VENDAS/CUSTOS/FIPE. Ver
    // scripts/sync-nbs/calcular-markup-estoque.ts e
    // docs/sync-custos-markup-acesso.md pro contexto completo (chamada real a
    // NBS.PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE).
    if (opcoesCustos.semMarkupOficial) {
      console.log("\n--- MARKUP OFICIAL: PULADO (--sem-markup-oficial) ---");
    } else {
      await executarBlocoMarkupPiloto(conn, opcoesCustos.placaAlvo, snapshotIdAtual, opcoesCustos.markupPilotoLimite);
    }

    // ─── DIFF DO ESTOQUE (relatórios salvos, migration 060) ──────────────────
    // `estoque_registrar_diff` compara TUDO (veiculos_atual + FIPE confirmada + AA vigente) com
    // estoque_estado; `p_origem` é só o rótulo dos eventos. Roda aqui, depois de gravar
    // veículos/custos e ANTES do bloco FIPE, para que entradas/saídas/custos desta rodada saiam
    // como 'nbs'; o que o bloco FIPE mudar sai no diff 'fipe' logo depois dele. (A 060 cita "fim
    // de main()" — desvio consciente, só muda o rótulo.) Nunca derruba o sync: sem a 060, só avisa.
    if (supabaseDisponivel() && filtroVeiculosPlausivel) {
      const r = await registrarDiffEstoque(criarClienteSupabaseServiceRole(), "nbs");
      (r.ok ? console.log : console.warn)(`  ${r.ok ? "" : "(aviso) "}${r.mensagem}`);
    }

    // ─── FIPE ───────────────────────────────────────────────────────────────
    console.log("\n--- FIPE ---");
    const inicioFipe = new Date();
    let linhasGravadasFipe: number | null = null;
    if (supabaseDisponivel() && filtroVeiculosPlausivel) {
      try {
        const sbEscrita = criarClienteSupabaseServiceRole();

        // Cache HTTP persistido em disco entre as rodadas (em Node não existe
        // localStorage) — ver scripts/sync-nbs/fipe-estado-local.ts.
        const cacheFipe = new FipeCacheEmArquivo();
        __setFipeCacheStorage(cacheFipe);
        // Token opcional (fipe.api.br): com ele a cota sobe de 500 pra 1.000
        // req/dia e as consultas vão pra v2. Nunca logar o valor.
        configurarClienteFipe({
          token: process.env.FIPE_API_TOKEN ?? null,
          intervaloMinimoMs: FIPE_INTERVALO_MS,
        });
        console.log(
          usandoApiV2()
            ? "API FIPE: v2 com token (FIPE_API_TOKEN configurado)."
            : "API FIPE: v1 sem token (cota anônima de 500 req/dia) — configure FIPE_API_TOKEN em .env.nbs-sync.local.",
        );
        try {
          // Preço FIPE só muda uma vez por mês — rodar o batch inteiro pra todo
          // o estoque a cada 2h é desperdício e martela a API gratuita sem
          // necessidade. Descobre a referência corrente primeiro e pula quem já
          // está confirmado NELA (já rodou com sucesso este mês); carros nunca
          // tentados e de mês anterior entram sempre. Os que falharam
          // (plausibilidade, score baixo, sem match) entram de novo no máximo
          // 1x/dia — o matcher pode ter melhorado ou o custo ter sido
          // corrigido, mas isso não muda de 2 em 2 horas.
          const ref = await getReferenciaAtual();
          console.log(`Referência FIPE corrente: ${ref.mes} (cod ${ref.codigo}).`);

          const agora = new Date();
          const batchExistente = await selectAll<FipeBatchStatusRow>(sbEscrita, "fipe_batch", { orderBy: "chassi" });
          // Lista de referências defasada (cache/fallback) na virada do mês:
          // não sobrescreve preço da tabela nova com o da velha. O throw cai no
          // catch externo, que grava sync_log status='erro' com o motivo.
          const refMaisNova = referenciaMaisNovaNoBanco(batchExistente, ref.codigo);
          if (refMaisNova != null) {
            throw new Error(
              `Bloco FIPE abortado: o banco já tem preços da referência ${refMaisNova}, mais nova que a ` +
                `${ref.codigo} (${ref.mes}) devolvida agora pela lista de referências (provável cache/fallback ` +
                `defasado na virada do mês). Nada foi consultado nem gravado; a próxima rodada tenta de novo.`,
            );
          }
          // custo_total do Oracle (CUSTO_TOTAL_FINAL) vem vazio pra carro em
          // estoque; o oficial (COD_CUSTO=105) só existe no banco, gravado pelo
          // bloco MARKUP OFICIAL acima. Sem ele a plausibilidade nunca é
          // verificada e nenhum preço do sync conta como confirmado — ver
          // custo-total-fipe.ts.
          const linhasCusto = await selectAll<{ chassi: string | null; custo_total: number | string | null }>(
            sbEscrita,
            "veiculos_atual",
            { orderBy: "chassi" },
          );
          const comCusto = aplicarCustoTotalDoBanco(veiculosEmEstoqueAtual, mapaCustoTotalPorChassi(linhasCusto));
          const veiculosFipe = comCusto.veiculos;
          console.log(
            `custo_total do banco (veiculos_atual) em ${comCusto.doBanco}/${veiculosFipe.length} veículo(s); ` +
              `${comCusto.semCusto} sem custo (plausibilidade não verificável).`,
          );

          // Revalida as linhas já confirmadas com o matcher atual (listas de
          // modelos do cache em disco): uma correção do matcher chega ao
          // relatório na próxima rodada, não só na virada da tabela.
          const fipeMarcas = await getMarcas(ref.codigo);
          // FIPE_REVALIDAR_FORCAR=1: aplica a revalidação mesmo acima do teto de
          // divergência (ver docs/sync-fipe-token.md). Só depois de conferir o motivo.
          const forcarRevalidacao = process.env.FIPE_REVALIDAR_FORCAR === "1";
          if (forcarRevalidacao) console.warn("  (aviso) FIPE_REVALIDAR_FORCAR=1 — teto de divergência da revalidação ignorado.");
          const revalidacao = await revalidarConfirmadosFipe(
            veiculosFipe,
            batchExistente,
            fipeMarcas,
            (cod) => getModelos(ref.codigo, cod),
            { forcar: forcarRevalidacao },
          );
          console.log(
            `Revalidação: ${revalidacao.conferidos} linha(s) confirmada(s) conferida(s) com o matcher atual, ` +
              `${revalidacao.desconfiados.size} não sustentada(s) (reprocessa; sem match seguro → rebaixa).`,
          );
          if (revalidacao.interrompidoPorLimite) console.warn(`  (aviso) ${revalidacao.interrompidoPorLimite}`);
          if (revalidacao.suspeita) console.warn(`  (aviso) ${revalidacao.suspeita}`);

          const tentativas = lerTentativasFipe();
          const naoConfirmados = filtrarVeiculosPendentesFipe(veiculosFipe, batchExistente, ref.codigo);
          // Falhou hoje nesta referência → só tenta de novo amanhã. Os
          // desconfiados da revalidação entram sempre.
          const pendentesDoDia = filtrarVeiculosPendentesFipe(veiculosFipe, batchExistente, ref.codigo, {
            agora,
            tentativas,
          });
          const chassisPendentes = new Set(pendentesDoDia.map((v) => v.chassi));
          const veiculosPendentes = [
            ...pendentesDoDia,
            ...revalidacao.reprocessar.filter((v) => !chassisPendentes.has(v.chassi)),
          ];
          const confirmados = veiculosFipe.length - naoConfirmados.length;
          console.log(
            `${veiculosFipe.length} veículo(s) em estoque, ${confirmados} já confirmado(s) ` +
              `nesta referência, ${naoConfirmados.length - pendentesDoDia.length} já tentado(s) hoje sem sucesso ` +
              `(retentativa amanhã), ${veiculosPendentes.length} a processar.`,
          );

          const resultado = await runFipeBatch(
            veiculosPendentes,
            (p) => console.log(`  [FIPE ${p.fase}] ${p.atual}/${p.total} — ${p.mensagem}`),
            sbEscrita,
          );
          linhasGravadasFipe = Object.keys(resultado.items).length;
          console.log(`FIPE: ${linhasGravadasFipe} carro(s) com match, ${resultado.erros.length} erro(s)/pendência(s).`);

          // Linha confirmada que o matcher não sustenta mais (ou de tabela
          // anterior que falhou de vez) e não ganhou preço novo nesta rodada:
          // sai do relatório. FIPE errada é pior que vazio.
          const { rebaixar, semConsulta } = decidirRebaixamentosFipe(
            veiculosPendentes,
            batchExistente,
            revalidacao.desconfiados,
            resultado,
            ref.codigo,
          );
          if (rebaixar.length > 0) {
            const naoConsultados = new Set(semConsulta);
            // Parou num 429 antes de consultar: rebaixa sem carimbar hoje — volta na próxima rodada.
            await rebaixarLinhasFipe(sbEscrita, rebaixar.filter((c) => !naoConsultados.has(c)), agora);
            await rebaixarLinhasFipe(sbEscrita, semConsulta, null);
            console.log(`FIPE: ${rebaixar.length} linha(s) confirmada(s) rebaixada(s) (sem match seguro no matcher atual).`);
          }
          let novasTentativas = registrarTentativasFipe(tentativas, resultado, ref.codigo, agora);

          // Virada da tabela: "Definir FIPE" (manual COM versão) ganha o preço do mês novo da
          // MESMA versão escolhida, continuando manual. Falha mantém o preço antigo. A FIPE
          // digitada (sem versão) não entra. Depois de um 429 na rodada, fica para a próxima.
          const errosManuais: string[] = [];
          if (!resultado.interrompidoPorLimite) {
            const manuais = await reconsultarManuaisComVersao(
              veiculosFipe,
              batchExistente,
              ref,
              (marcaCod, modeloCod, anoCod) => getValor(ref, marcaCod, modeloCod, anoCod),
              agora,
              tentativas,
            );
            // UPDATE condicional por carro: só grava se a linha ainda é a que foi lida (manual,
            // mesma referência e modelo). Apagada (↺) ou trocada no meio da rodada → não mexe.
            let gravados = 0;
            let mudaram = 0;
            for (const m of manuais.itens) {
              try {
                if ((await atualizarManualReconsultado(sbEscrita, m.item, m.lido)) > 0) gravados++;
                else mudaram++;
              } catch (err) {
                errosManuais.push(`Falha ao gravar FIPE manual reconsultada (${m.item.chassi}): ${err instanceof Error ? err.message : String(err)}`);
              }
            }
            if (gravados > 0) console.log(`FIPE manual (Definir FIPE): ${gravados} preço(s) atualizado(s) para ${ref.mes}, mesma versão.`);
            if (mudaram > 0) console.log(`FIPE manual: ${mudaram} linha(s) mudaram durante a rodada (apagadas/editadas) — mantidas como estão.`);
            for (const f of manuais.falhas) console.warn(`  (aviso) FIPE manual ${f.chassi} mantém o preço anterior (tenta de novo amanhã): ${f.detalhe}`);
            novasTentativas = registrarFalhasReconsulta(novasTentativas, manuais.falhas, ref.codigo, agora);
            if (manuais.interrompidoPorLimite) errosManuais.push(manuais.interrompidoPorLimite);
            for (const e of errosManuais) console.warn(`  (aviso) ${e}`);
          }
          try {
            gravarTentativasFipe(novasTentativas);
          } catch (err) {
            // Só custa retentativa extra na próxima rodada — não derruba o sync_log.
            console.warn(`  (aviso) falha ao salvar tentativas FIPE em disco: ${err instanceof Error ? err.message : String(err)}`);
          }
          const erroManuais = errosManuais.length > 0 ? errosManuais.join(" | ") : null;

          // 429 no meio: o obtido foi gravado, mas a rodada está incompleta —
          // fica como 'erro' no sync_log pra não parecer que está tudo em dia.
          // Revalidação suspensa também vai pro sync_log: sem isso o relatório
          // seguiria com linhas que o matcher não sustenta e ninguém veria.
          const erroRodada = [resultado.persistenciaErro, resultado.interrompidoPorLimite, revalidacao.suspeita, erroManuais]
            .filter((m): m is string => Boolean(m))
            .join(" | ");
          if (resultado.interrompidoPorLimite) console.warn(`  (aviso) ${resultado.interrompidoPorLimite}`);

          const fimFipe = new Date();
          await gravarSyncLog("fipe", {
            iniciado_em: inicioFipe,
            finalizado_em: fimFipe,
            status: erroRodada ? "erro" : "sucesso",
            linhas_lidas: veiculosPendentes.length,
            linhas_gravadas: linhasGravadasFipe,
            erro_mensagem: erroRodada || null,
          });
        } finally {
          // Salva o cache mesmo se a rodada falhou: o que já foi baixado não
          // precisa ser pago de novo na próxima.
          try {
            cacheFipe.salvar();
          } catch (err) {
            console.warn(`  (aviso) falha ao salvar cache FIPE em disco: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      } catch (err) {
        const fimFipe = new Date();
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`ERRO no bloco FIPE: ${msg}`);
        await gravarSyncLog("fipe", {
          iniciado_em: inicioFipe,
          finalizado_em: fimFipe,
          status: "erro",
          linhas_lidas: null,
          linhas_gravadas: linhasGravadasFipe,
          erro_mensagem: msg,
        });
      }
    } else {
      console.log(
        supabaseDisponivel()
          ? "Filtro de veículos fora da faixa plausível — bloco FIPE pulado (não processa estoque suspeito)."
          : "(pendência) SUPABASE não configurado — bloco FIPE pulado.",
      );
    }

    // Diff de novo depois do FIPE: mudanças de FIPE confirmada saem com origem 'fipe'.
    if (supabaseDisponivel() && filtroVeiculosPlausivel && (linhasGravadasFipe ?? 0) > 0) {
      const r = await registrarDiffEstoque(criarClienteSupabaseServiceRole(), "fipe");
      (r.ok ? console.log : console.warn)(`  ${r.ok ? "" : "(aviso) "}${r.mensagem}`);
    }

    // ─── RETENÇÃO DE SNAPSHOTS (migration 055) ──────────────────────────────
    // Só roda se ESTA rodada gravou snapshot novo: se o sync parar de gravar,
    // nada é podado. Falha aqui nunca derruba o sync (podarSnapshotsVeiculos não
    // lança). Escape hatch: --sem-poda-snapshots.
    if (deveRodarPoda({ supabaseDisponivel: supabaseDisponivel(), snapshotIdAtual, argv: process.argv })) {
      console.log("\n--- RETENÇÃO DE SNAPSHOTS ---");
      const inicioPoda = new Date();
      const poda = await podarSnapshotsVeiculos(criarClienteSupabaseServiceRole());
      if (poda.ok) {
        console.log(
          `Poda: ${poda.linhasApagadas} linha(s) de ${poda.snapshotsTocados} snapshot(s) antigo(s), ` +
            `${poda.cabecalhosApagados} cabeçalho(s) vazio(s) removido(s)` +
            (poda.podeHaverMais ? " — ainda há backlog, continua na próxima rodada." : "."),
        );
      } else {
        console.warn(`  (aviso) poda de snapshots falhou (sync segue normal): ${poda.erro}`);
      }
      await gravarSyncLog("retencao", {
        iniciado_em: inicioPoda,
        finalizado_em: new Date(),
        status: poda.ok ? "sucesso" : "erro",
        linhas_lidas: null,
        linhas_gravadas: poda.ok ? poda.linhasApagadas : null,
        erro_mensagem: poda.ok ? null : poda.erro,
      });
    }

    // Lixeira de relatórios salvos: apaga de vez os excluídos há > 30 dias, 1x por dia.
    if (supabaseDisponivel()) {
      const r = await purgarLixeiraUmaVezPorDia(criarClienteSupabaseServiceRole());
      if (r) (r.ok ? console.log : console.warn)(`\n${r.ok ? "" : "(aviso) "}${r.mensagem}`);
    }

    if (!supabaseDisponivel()) {
      console.log(
        "\n(pendência) SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY não configurados em .env.nbs-sync.local — " +
          "sync_log e a gravação real de veículos/vendas NÃO rodaram nesta rodada (só leitura do Oracle).",
      );
    }
  } finally {
    await conn.close();
  }

  console.log("\n=== Fim. ===");
}

main().catch((err) => {
  console.error("Erro fatal:", err);
  process.exit(1);
});
