/**
 * Limites de "valor absurdo" da Mesa (arquitetura §3.4, decisão A4).
 *
 * Fonte única: o upload, a digitação e os testes leem daqui, e o objeto inteiro
 * vai gravado em `mesa_upload.limites` (os números, não só a versão). Para
 * calibrar depois da 1ª rodada, mude aqui e suba a `versao`.
 *
 * Razões em PERCENTUAL inteiro: a comparação é feita em centavos inteiros
 * (`valor * 100 < pct * base`), exata nas bordas (85%, 100%, 140%, 300%).
 * Bordas: "abaixo de X" é estrito (X exato passa) e "acima de X" também.
 */
export const LIMITES_MESA = {
  versao: 1,
  /** Mínimo ÷ custo real: aviso abaixo de 100% (prejuízo) ou acima de 140%. */
  minimoCustoAvisoAbaixoPct: 100,
  minimoCustoAvisoAcimaPct: 140,
  /** Mínimo ÷ custo real: bloqueio abaixo de 85% ou acima de 300%. */
  minimoCustoBloqueioAbaixoPct: 85,
  minimoCustoBloqueioAcimaPct: 300,
  /** Mínimo e Compre por ÷ FIPE: aviso acima de 100%, bloqueio acima de 150%. */
  fipeAvisoAcimaPct: 100,
  fipeBloqueioAcimaPct: 150,
  /** Compre por ÷ Mínimo: aviso acima de 120% (sem bloqueio). */
  compreMinimoAvisoAcimaPct: 120,
  /** Valor absoluto abaixo disto (R$) = "faltou um zero?" (bloqueio). */
  valorMinimoAbsoluto: 1000,
  /** |custo atual − custo do snapshot| a partir disto (R$) = aviso "custo mudou". */
  custoMudouTolerancia: 1,
  /** Teto da validação de dados do Excel (R$). */
  valorMaximoExcel: 5_000_000,
  /** Arquivo aceito. */
  arquivoMaxBytes: 5 * 1024 * 1024,
  arquivoMaxLinhas: 2000,
  observacaoMaxChars: 500,
} as const;

export type LimitesMesa = typeof LIMITES_MESA;
