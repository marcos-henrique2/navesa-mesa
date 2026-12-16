/**
 * Mapa Anunciante do Auto Avaliar → Loja do NBS (`cod_empresa`) — CA30 da Story 2.3, decisão C5
 * da arquitetura. ÚNICO lugar desta configuração: revisável, nunca inferida por texto.
 *
 * ⚠️ A CONFIRMAR PELO MARCOS. Os valores abaixo vieram de cruzamento empírico (16/12/2026,
 * somente leitura): placas da Listagem de Anúncios real × `veiculos_atual`, pelo Anúncio mais
 * recente de cada placa.
 *
 *  - "NAVESA - GO/GWM": 24 placas; das que estão no estoque, 15 na Loja 86 (NAVESA - GWM) e 1 na
 *    31. → 86.
 *  - "NAVESA - GO/MATRIZ": 163 placas; das que estão no estoque, 93 na Loja 2 (NAVESA FORD
 *    AEROPORTO) e 35 na Loja 86 (NAVESA - GWM), quase todas no Pátio AEROPORTO; 1 cada nas 9, 82,
 *    89 e 93. → 2 (maioria), MAS o anunciante não é 1:1 com a Loja: parece seguir o pátio
 *    Aeroporto. Por isso a tela nunca esconde o caso: placa no estoque de Loja fora do mapa
 *    aparece com aviso próprio, não some do cruzamento.
 *
 * Anunciante sem entrada aqui → cruzamento por Loja daquela loja é PULADO, com aviso visível
 * (lição do R3 da 2.2).
 */

export type AnuncianteMapeado = {
  /** Como o portal escreve, sem o sufixo de cidade. */
  anunciante: string;
  /** Lojas do NBS que este anunciante anuncia. */
  cod_empresas: readonly number[];
  /** `false` enquanto o Marcos não confirmar. A tela mostra "a confirmar". */
  confirmado: boolean;
};

export const ANUNCIANTES_AUTO_AVALIAR: readonly AnuncianteMapeado[] = [
  { anunciante: "NAVESA - GO/MATRIZ", cod_empresas: [2], confirmado: false },
  { anunciante: "NAVESA - GO/GWM", cod_empresas: [86], confirmado: false },
];

/**
 * Loja Aeroporto para "No estoque e não anunciado" (CA32, Q7): fixada pela story
 * (`cod_empresa = 2`), não depende do mapa acima.
 */
export const COD_EMPRESA_AEROPORTO = 2;

function chave(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const POR_CHAVE = new Map(ANUNCIANTES_AUTO_AVALIAR.map((a) => [chave(a.anunciante), a]));

/** Mapeamento do anunciante, comparado sem caixa/acento/sufixo de cidade. `null` = sem mapa. */
export function mapeamentoDoAnunciante(
  anunciante: string,
  mapa: readonly AnuncianteMapeado[] = ANUNCIANTES_AUTO_AVALIAR,
): AnuncianteMapeado | null {
  if (mapa === ANUNCIANTES_AUTO_AVALIAR) return POR_CHAVE.get(chave(anunciante)) ?? null;
  return mapa.find((a) => chave(a.anunciante) === chave(anunciante)) ?? null;
}
