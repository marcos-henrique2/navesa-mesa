/**
 * Contrato entre a FONTE dos anúncios do Auto Avaliar e a Conferência (Story 2.3, decisão C2
 * de `docs/arquitetura/conferencia-auto-avaliar-coleta.md`).
 *
 * Hoje (2.3a) a única fonte é o upload das duas exportações `.xlsx` (Listagem de Anúncios +
 * Resultados Gerenciais), lidas por `@/lib/parsers/auto-avaliar-anuncios-xlsx`. Na 2.3b a última
 * coleta gravada no banco entra por um adaptador que produz o MESMO `AnuncioLido[]`; tudo a
 * jusante (agrupamento por placa, alertas, equivalência, `classificarConferencia`) não muda.
 *
 * ⚠️ LGPD (CA9): a coluna "Participantes que visualizaram" NÃO existe aqui de propósito. O parser
 * nem localiza essa coluna; ela não chega ao estado da tela, ao banco, ao log nem ao export.
 */

/** Situação de um Anúncio no portal, comparada sem caixa (CA7). `desconhecida` gera aviso (E7). */
export type SituacaoAA =
  | "em_oferta"
  | "esperando_aprovacao"
  | "pendente"
  | "inativo"
  | "suspenso"
  | "vendido"
  | "desconhecida";

/** Uma linha por Anúncio, juntando a Listagem e os Resultados pelo número do anúncio (CA5). */
export type AnuncioLido = {
  /** `Anúncio` da Listagem = `ID da Avaliação` dos Resultados. Identidade do anúncio (C1). */
  numero: number;
  /** Anunciante do portal, sem o sufixo " (Goiania/GO)" dos Resultados. */
  anunciante: string;
  placa_raw: string;
  placa_norm: string;
  /** Texto "Veículos" da Listagem (marca, modelo, versão e ano numa string só). */
  veiculo_descricao: string | null;
  marca: string | null;
  modelo: string | null;
  versao: string | null;
  ano_fabricacao: number | null;
  km: number | null;
  cor: string | null;
  situacao: SituacaoAA;
  /** Texto da situação como veio no arquivo. */
  situacao_texto: string;
  /** Instantes em ISO (UTC), lidos no fuso America/Sao_Paulo. */
  inclusao: string | null;
  inicio: string | null;
  validade: string | null;
  /** "Dias em Estoque" do portal. NÃO é o Dias em estoque do NBS (Q2). */
  dias_no_auto_avaliar: number | null;
  /** "Compra" do portal — sem regra nenhuma até a verificação da CA49 ser aceita. */
  compra: number | null;
  minimo: number | null;
  compre_por: number | null;
  fipe: number | null;
  web: number | null;
  aav: number | null;
  /** 0 é zero real (CA7). `null` = não veio (sem Resultados). */
  qtd_ofertas: number | null;
  maior_oferta: number | null;
  visualizacoes: number | null;
  lojas_que_visualizaram: number | null;
  /** De que arquivo(s) o anúncio veio — anúncio sem par fica com campos vazios (E2). */
  na_listagem: boolean;
  nos_resultados: boolean;
};

export type TipoArquivoAA = "listagem" | "resultados";

/** Metadados da leitura, para selo, avisos e grupos vazios com motivo. */
export type MetaFonteAA = {
  /** Nome dos arquivos lidos. */
  arquivos: Partial<Record<TipoArquivoAA, string>>;
  /** Faltou um dos dois arquivos (CA10). */
  falta: TipoArquivoAA | null;
  total_anuncios: number;
  /** Situações que aparecem no(s) arquivo(s) — detecta exportação filtrada (CA12). */
  situacoes_presentes: SituacaoAA[];
  /** Menor e maior Inclusão do arquivo (ISO). */
  periodo: { de: string | null; ate: string | null };
  /**
   * Quando o Auto Avaliar gerou a exportação: o carimbo em ms do nome do arquivo quando der
   * para ler; senão a maior Inclusão. ISO.
   */
  gerado_em: string | null;
  /** Avisos de leitura em pt-BR (placa vazia, situação desconhecida, anúncio sem par…). */
  avisos: string[];
};
