import type { FipeMarca, FipeModelo, FipeAno, FipeValor, FipeReferencia } from "./types";

const BASE = "https://parallelum.com.br/fipe/api/v1/carros";
/** As referências NÃO ficam sob /carros — é uma rota de primeiro nível da API. */
const REFERENCIAS_URL = "https://parallelum.com.br/fipe/api/v1/referencias";

/**
 * API v2 (mesmo provedor). Só é usada quando há token configurado
 * (`configurarClienteFipe({ token })`): a documentação oficial
 * (fipe.api.br/docs/api/fipe) descreve o header `X-Subscription-Token` APENAS
 * pra v2 — não há garantia de que a v1 conte o token, e mandar token pra uma API
 * que o ignora continuaria queimando a cota anônima de 500 req/dia.
 *
 * Numeração das referências é a MESMA da v1 (conferido em 10/12/2026:
 * v2 `/references` → `{"code":"340","month":"dezembro/2026"}`, igual ao cod 340
 * da v1), então `fipe_referencia_cod`/`fipe_referencia` gravados antes seguem
 * válidos. Códigos de marca também coincidem (Acura=1, Agrale=2, Ford=22).
 */
const V2_CARROS = "https://fipe.parallelum.com.br/api/v2/cars";
const V2_REFERENCIAS_URL = "https://fipe.parallelum.com.br/api/v2/references";
/** Header de autenticação documentado em fipe.api.br/docs/api/fipe. */
const HEADER_TOKEN = "X-Subscription-Token";

/**
 * v2 do prefixo. A troca é intencional e obrigatória: o esquema v1 guardava o
 * valor SEM a referência na chave, então toda entrada antiga é potencialmente de
 * uma tabela FIPE diferente da corrente. Mudar o prefixo aposenta esse cache
 * inteiro de uma vez, sem precisar migrar entrada por entrada.
 */
const CACHE_PREFIX = "navesa-mesa:fipe-cache-v2:";
/** Prefixo aposentado — só existe pra `clearFipeLocalCache` conseguir varrê-lo. */
const CACHE_PREFIX_LEGADO = "navesa-mesa:fipe-cache-v1:";

/**
 * Único dado com validade: a LISTA de referências.
 *
 * Ela é a única coisa que muda sozinha (quando a FIPE publica o mês novo), e o
 * TTL curto existe só pra detectar essa virada — não pra "refrescar" preço.
 */
const REFS_TTL_MS = 6 * 60 * 60 * 1000; // 6h

/** Chave que guarda a última referência corrente conhecida (pra detectar virada de mês). */
const KEY_REF_ATUAL = "ref-atual";

// ───── Storage ──────────────────────────────────────────────────────────────

/** Subconjunto de `Storage` que o cache usa. Permite injetar um stub nos testes. */
export type CacheStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
};

let storageOverride: CacheStorageLike | null = null;

/**
 * Seam de teste: injeta um storage em memória. Passar `null` volta pro
 * `window.localStorage`. Não usar em código de produção.
 */
export function __setFipeCacheStorage(s: CacheStorageLike | null): void {
  storageOverride = s;
}

function storage(): CacheStorageLike | null {
  if (storageOverride) return storageOverride;
  if (typeof window === "undefined") return null;
  return window.localStorage;
}

// ───── Cache ────────────────────────────────────────────────────────────────

/** `exp: null` = nunca expira (valor de uma referência fechada é imutável). */
type CacheEntry<T> = { v: T; exp: number | null };

function cacheGet<T>(key: string): T | null {
  const st = storage();
  if (!st) return null;
  try {
    const raw = st.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (parsed.exp != null && Date.now() > parsed.exp) return null;
    return parsed.v;
  } catch {
    return null;
  }
}

function cacheSet<T>(key: string, value: T, ttlMs?: number): void {
  const st = storage();
  if (!st) return;
  const payload = JSON.stringify({
    v: value,
    exp: ttlMs == null ? null : Date.now() + ttlMs,
  } satisfies CacheEntry<T>);
  try {
    st.setItem(CACHE_PREFIX + key, payload);
  } catch {
    // Provável QuotaExceededError. Como as chaves passaram a acumular POR
    // REFERÊNCIA, o crescimento é previsível — e as referências antigas são
    // exatamente o lixo descartável. Poda e tenta uma vez só.
    const refAtual = cacheGet<number>(KEY_REF_ATUAL);
    if (refAtual != null) podarOutrasReferencias(refAtual);
    try {
      st.setItem(CACHE_PREFIX + key, payload);
    } catch (err) {
      console.warn("FIPE cache write falhou mesmo após poda:", err);
    }
  }
}

/** Extrai o código da referência embutido na chave, ou `null` se a chave não for por-referência. */
function refDaChave(chaveSemPrefixo: string): number | null {
  const m = /^(?:v2:)?(?:marcas|modelos|anos|valor):(\d+)(?::|$)/.exec(chaveSemPrefixo);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Remove do localStorage tudo que pertence a uma referência diferente da atual.
 *
 * Por que isso é necessário: no esquema por-referência as chaves nunca expiram,
 * então cada mês novo ADICIONA uma safra inteira (marcas + a lista de modelos de
 * cada marca tocada + anos + valores). A lista de modelos é a pesada — algumas
 * centenas de itens por marca. Deixar acumular estoura os ~5MB do localStorage
 * em poucos meses, e o modo de falha do estouro é o pior possível: o
 * `setItem` do VALOR começa a falhar silenciosamente e o batch volta a bater na
 * API pra tudo.
 *
 * Podar é seguro porque o localStorage aqui é só cache de chamada HTTP: o valor
 * que precisa sobreviver já está no Supabase (`fipe_batch.fipe_referencia`), e
 * uma referência passada nunca mais é consultada — o batch sempre roda na
 * corrente.
 *
 * Retorna quantas chaves foram removidas.
 */
export function podarOutrasReferencias(refAtual: number): number {
  const st = storage();
  if (!st) return 0;
  try {
    const alvos: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX)) continue;
      const ref = refDaChave(k.slice(CACHE_PREFIX.length));
      if (ref != null && ref !== refAtual) alvos.push(k);
    }
    for (const k of alvos) st.removeItem(k);
    return alvos.length;
  } catch (err) {
    console.warn("Falha ao podar referências FIPE antigas:", err);
    return 0;
  }
}

// ───── Cliente (token + ritmo) ──────────────────────────────────────────────

/**
 * Configuração do cliente HTTP da FIPE.
 *
 * - `token`: token gratuito/pago de fipe.api.br. Quando presente, as consultas
 *   vão pra v2 com o header `X-Subscription-Token` (cota de 1.000 req/dia no
 *   plano gratuito, contra 500 sem token). SÓ o script de sync (Node) configura
 *   isso — o token nunca pode ir pro bundle do browser.
 * - `intervaloMinimoMs`: espaço mínimo entre duas requisições REAIS (cache hit
 *   não conta). A FIPE recomenda ≤ 50–60 req/min; o sync usa ~1,1s.
 */
export type ConfigClienteFipe = {
  token: string | null;
  intervaloMinimoMs: number;
};

const CONFIG_PADRAO: ConfigClienteFipe = { token: null, intervaloMinimoMs: 0 };
let configCliente: ConfigClienteFipe = { ...CONFIG_PADRAO };
let ultimaRequisicaoEm = 0;

/** Ajusta token/ritmo do cliente. Campos omitidos mantêm o valor atual. */
export function configurarClienteFipe(c: Partial<ConfigClienteFipe>): void {
  const token = c.token === undefined ? configCliente.token : c.token?.trim() || null;
  configCliente = {
    token,
    intervaloMinimoMs: Math.max(0, c.intervaloMinimoMs ?? configCliente.intervaloMinimoMs),
  };
}

/** Volta ao padrão (sem token, sem ritmo). Seam de teste. */
export function __resetClienteFipe(): void {
  configCliente = { ...CONFIG_PADRAO };
  ultimaRequisicaoEm = 0;
}

/** `true` quando há token configurado e, portanto, as consultas vão pra v2. */
export function usandoApiV2(): boolean {
  return configCliente.token != null;
}

/**
 * A API recusou por limite de taxa (HTTP 429). Tipado pra o batch conseguir
 * PARAR na primeira ocorrência em vez de seguir martelando a API grupo a grupo
 * (cada tentativa depois de um 429 só gasta tempo e devolve outro 429).
 */
export class FipeLimiteTaxaError extends Error {
  readonly status = 429;
  /** Segundos sugeridos pelo header `Retry-After`, quando a API manda. */
  readonly retryAfterSeg: number | null;
  constructor(url: string, detalhe: string, retryAfterSeg: number | null) {
    const espera =
      retryAfterSeg != null ? ` A API pede pra esperar ~${Math.ceil(retryAfterSeg / 60)} min.` : "";
    super(
      `FIPE 429 em ${url}${detalhe} — cota diária da API FIPE esgotada.${espera}` +
          // A dica só faz sentido no sync (Node): no browser o token nunca é usado.
        (configCliente.token || typeof window !== "undefined"
          ? ""
          : " Configure FIPE_API_TOKEN (token gratuito em fipe.api.br) pra dobrar a cota."),
    );
    this.name = "FipeLimiteTaxaError";
    this.retryAfterSeg = retryAfterSeg;
  }
}

export function ehErroLimiteTaxa(err: unknown): err is FipeLimiteTaxaError {
  return err instanceof FipeLimiteTaxaError;
}

// ───── HTTP ─────────────────────────────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Espera o necessário pra respeitar `intervaloMinimoMs` desde a última requisição real. */
async function aguardarRitmo(): Promise<void> {
  const intervalo = configCliente.intervaloMinimoMs;
  if (intervalo > 0) {
    const falta = ultimaRequisicaoEm + intervalo - Date.now();
    if (falta > 0) await sleep(falta);
  }
  ultimaRequisicaoEm = Date.now();
}

/** Headers da requisição. Exportado só pra teste — o token nunca é logado. */
export function headersFipe(): Record<string, string> {
  return configCliente.token ? { [HEADER_TOKEN]: configCliente.token } : {};
}

function lerRetryAfter(res: Response): number | null {
  const bruto = res.headers.get("retry-after");
  if (!bruto) return null;
  const n = Number(bruto);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function fetchJson<T>(url: string): Promise<T> {
  await aguardarRitmo();
  const res = await fetch(url, { headers: headersFipe() });
  if (!res.ok) {
    // O corpo costuma trazer a explicação real e acionável — o caso concreto é
    // pedir uma referência fora do plano gratuito, que responde HTTP 402 com
    // "apenas assinantes pagos podem acessar o histórico de preços extendido".
    // Sem isso o usuário via só "FIPE 402", que não diz o que fazer.
    const detalhe = await res
      .json()
      .then((body: unknown) =>
        isRecord(body) && typeof body.error === "string" ? ` — ${body.error}` : "",
      )
      .catch(() => "");
    if (res.status === 429) throw new FipeLimiteTaxaError(url, detalhe, lerRetryAfter(res));
    throw new Error(`FIPE ${res.status} em ${url}${detalhe}`);
  }
  const data: unknown = await res.json();
  if (isRecord(data) && typeof data.error === "string") {
    throw new Error(`FIPE: ${data.error}`);
  }
  return data as T;
}

/**
 * Monta a URL já com a referência fixada.
 *
 * ATENÇÃO — o parâmetro é `referencia` (português), NÃO `reference`.
 * Verificado contra a API em 20/07/2026:
 *
 *   ?referencia=334 → R$ 84.317,00  "junho de 2026"   ✅ fixou
 *   ?reference=334  → R$ 83.627,00  "julho de 2026"   ❌ ignorado, devolve a corrente
 *
 * O nome errado NÃO dá erro: a API descarta o parâmetro e responde com o mês
 * corrente. É exatamente o tipo de falha que reintroduz o bug de defasagem sem
 * nenhum sintoma — por isso `getValor` confere o `MesReferencia` da resposta.
 */
function comReferencia(path: string, ref: number): string {
  return `${BASE}${path}?referencia=${ref}`;
}

/**
 * Mesma consulta na v2: rotas em inglês (`/brands/{m}/models/{mo}/years/{a}`)
 * e parâmetro `reference` (documentado assim na v2). Se a v2 ignorar o
 * parâmetro como a v1 ignora `reference`, a conferência de `MesReferencia` em
 * `getValor` recusa o preço — a falha é ruidosa, nunca silenciosa.
 */
function urlDados(pathV1: string, pathV2: string, ref: number): string {
  if (!usandoApiV2()) return comReferencia(pathV1, ref);
  return `${V2_CARROS}${pathV2}?reference=${ref}`;
}

// ───── Normalização (v1 em português, v2 em inglês) ─────────────────────────

function texto(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** `[{codigo,nome}]` (v1) ou `[{code,name}]` (v2) → pares código/nome. */
function parseListaCodigoNome(data: unknown): { codigo: string; nome: string }[] {
  if (!Array.isArray(data)) {
    throw new Error("FIPE: resposta em formato inesperado (esperava uma lista).");
  }
  const out: { codigo: string; nome: string }[] = [];
  for (const item of data) {
    if (!isRecord(item)) continue;
    const codigo = texto(item.codigo ?? item.code);
    const nome = texto(item.nome ?? item.name);
    if (codigo == null || nome == null) continue;
    out.push({ codigo, nome });
  }
  return out;
}

export function parseMarcas(data: unknown): FipeMarca[] {
  return parseListaCodigoNome(data);
}

/** v1: `{ modelos: [...] }`; v2: lista direta (ou `{ models: [...] }`, por defesa). */
export function parseModelos(data: unknown): FipeModelo[] {
  const lista = isRecord(data) && !Array.isArray(data) ? (data.modelos ?? data.models) : data;
  const out: FipeModelo[] = [];
  for (const m of parseListaCodigoNome(lista)) {
    const codigo = Number(m.codigo);
    if (Number.isFinite(codigo)) out.push({ codigo, nome: m.nome });
  }
  return out;
}

export function parseAnos(data: unknown): FipeAno[] {
  return parseListaCodigoNome(data);
}

/** Converte a resposta de preço da v2 pro formato v1 (`FipeValor`) que o resto do código usa. */
export function parseValorV2(data: unknown): FipeValor {
  if (!isRecord(data)) throw new Error("FIPE: resposta de valor em formato inesperado.");
  // Preço só como string BR ("R$ 10.000,00"), igual à v1. Número ou outro tipo
  // indicaria formato diferente do documentado — sem saber a unidade/escala,
  // melhor recusar do que gravar um número possivelmente errado.
  if (typeof data.price !== "string") {
    throw new Error(`FIPE v2: campo price em formato inesperado (${typeof data.price}). Preço descartado.`);
  }
  return {
    TipoVeiculo: typeof data.vehicleType === "number" ? data.vehicleType : 1,
    Valor: data.price,
    Marca: texto(data.brand) ?? "",
    Modelo: texto(data.model) ?? "",
    AnoModelo: typeof data.modelYear === "number" ? data.modelYear : Number(data.modelYear),
    Combustivel: texto(data.fuel) ?? "",
    CodigoFipe: texto(data.codeFipe) ?? "",
    MesReferencia: texto(data.referenceMonth) ?? "",
    SiglaCombustivel: texto(data.fuelAcronym) ?? "",
  };
}

// ───── Referências ──────────────────────────────────────────────────────────

/** v1: `{Codigo: 340, Mes: "dezembro/2026"}`; v2: `{code: "340", month: "dezembro/2026"}`. */
export function parseReferencias(data: unknown): FipeReferencia[] {
  if (!Array.isArray(data)) return [];
  const out: FipeReferencia[] = [];
  for (const item of data) {
    if (!isRecord(item)) continue;
    // v1 sempre mandou `Codigo` numérico — string ali é resposta malformada.
    // A v2 manda `code` como string de dígitos ("340"), documentado assim.
    const codigo =
      "Codigo" in item
        ? item.Codigo
        : typeof item.code === "string" && /^\d+$/.test(item.code.trim())
          ? Number(item.code)
          : item.code;
    const mes = item.Mes ?? item.month;
    if (typeof codigo !== "number" || !Number.isInteger(codigo) || typeof mes !== "string") continue;
    out.push({ codigo, mes: mes.trim() });
  }
  return out;
}

/** Lê uma entrada do cache mesmo vencida — só pra fallback quando a API falha. */
function cacheGetMesmoVencido<T>(key: string): T | null {
  const st = storage();
  if (!st) return null;
  try {
    const raw = st.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    return (JSON.parse(raw) as CacheEntry<T>).v;
  } catch {
    return null;
  }
}

/**
 * Lista de referências FIPE, da mais recente pra mais antiga.
 *
 * Só o plano gratuito: a corrente + 2 meses anteriores respondem; além disso a
 * API devolve `error` de assinatura paga. A lista em si vem completa.
 */
export async function getReferencias(): Promise<FipeReferencia[]> {
  const cached = cacheGet<FipeReferencia[]>("refs");
  if (cached && cached.length > 0) return cached;
  let bruto: unknown;
  try {
    bruto = await fetchJson<unknown>(usandoApiV2() ? V2_REFERENCIAS_URL : REFERENCIAS_URL);
  } catch (err) {
    // A lista só muda uma vez por mês. Se a API falhou (o caso real é 429 de
    // cota) e existe uma lista conhecida, mesmo com o TTL de 6h vencido, ela é
    // uma inferência muito melhor do que abortar: na pior hipótese o batch
    // roda na referência anterior — e cada preço sai CARIMBADO com ela, então
    // continua auditável. Sem lista nenhuma, o erro sobe como antes.
    const vencida = cacheGetMesmoVencido<FipeReferencia[]>("refs");
    if (vencida && vencida.length > 0) {
      const detalhe = err instanceof Error ? err.message : String(err);
      console.warn(`FIPE: lista de referências indisponível (${detalhe}); usando a última lista conhecida.`);
      return vencida;
    }
    throw err;
  }
  const refs = parseReferencias(bruto);
  if (refs.length === 0) {
    throw new Error("FIPE: lista de referências veio vazia ou em formato inesperado.");
  }
  cacheSet("refs", refs, REFS_TTL_MS);
  return refs;
}

/**
 * Referência corrente da tabela FIPE (ex.: `{ codigo: 335, mes: "julho/2026" }`).
 *
 * É o pivô de todo o cache: sem ela não se busca nem se grava preço nenhum.
 * Quando detecta virada de mês, poda a safra da referência anterior.
 */
export async function getReferenciaAtual(): Promise<FipeReferencia> {
  const refs = await getReferencias();
  // A API já devolve ordenado desc, mas não dependemos disso.
  const atual = refs.reduce((a, b) => (b.codigo > a.codigo ? b : a));
  const anterior = cacheGet<number>(KEY_REF_ATUAL);
  if (anterior !== atual.codigo) {
    podarOutrasReferencias(atual.codigo);
    cacheSet(KEY_REF_ATUAL, atual.codigo);
  }
  return atual;
}

/**
 * Compara dois rótulos de mês FIPE ignorando as diferenças de formatação entre
 * endpoints: `/referencias` devolve `"julho/2026"`, o endpoint de valor devolve
 * `"julho de 2026"`. A diferença medida é o separador (" de " vs "/"); o `trim`
 * e a normalização de espaços são defesa contra variação futura, não descrição
 * de um espaço que exista hoje.
 */
export function mesmoMesReferencia(a: string, b: string): boolean {
  return normalizarMes(a) === normalizarMes(b);
}

function normalizarMes(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/\s+de\s+/g, "/")
    .replace(/\s+/g, "");
}

const MESES_CURTOS: Record<string, string> = {
  janeiro: "jan",
  fevereiro: "fev",
  março: "mar",
  marco: "mar",
  abril: "abr",
  maio: "mai",
  junho: "jun",
  julho: "jul",
  agosto: "ago",
  setembro: "set",
  outubro: "out",
  novembro: "nov",
  dezembro: "dez",
};

/**
 * `"julho/2026"` → `"jul/2026"`. Para exibição discreta ao lado do valor.
 * Devolve a entrada normalizada quando não reconhece o mês (nunca quebra a UI).
 */
export function formatReferenciaCurta(mes: string | null | undefined): string | null {
  if (!mes) return null;
  const norm = normalizarMes(mes);
  const [nome, ano] = norm.split("/");
  const curto = MESES_CURTOS[nome];
  if (!curto || !ano) return norm || null;
  return `${curto}/${ano}`;
}

// ───── Endpoints de dados (todos fixados numa referência) ───────────────────

/**
 * Chave de cache dos dados por referência. Com token (v2) ganha o prefixo
 * `v2:` pra NUNCA misturar respostas das duas APIs: um cache populado pela v1
 * (browser ou sync antes do token) não é reaproveitado pela v2 e vice-versa —
 * se algum código divergir entre elas, o erro não fica escondido no cache.
 */
function chaveDados(chave: string): string {
  return usandoApiV2() ? `v2:${chave}` : chave;
}

/** `"2024-3"` → 2024; `"32000-1"` (zero km) → 32000. `null` se não reconhecer. */
function anoDoCodigo(anoCod: string): number | null {
  const m = /^(\d+)-/.exec(anoCod.trim());
  return m ? Number(m[1]) : null;
}

/**
 * Nome de modelo normalizado pra comparar a resposta do valor com o modelo
 * escolhido no matcher: sem acento, sem caixa e sem pontuação/espaços — pra não
 * recusar um match legítimo por diferença cosmética ("Limited+ 3.0" vs
 * "LIMITED+ 3.0 ").
 */
export function normalizarNomeModeloFipe(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export async function getMarcas(ref: number): Promise<FipeMarca[]> {
  const key = chaveDados(`marcas:${ref}`);
  const cached = cacheGet<FipeMarca[]>(key);
  if (cached) return cached;
  const data = parseMarcas(await fetchJson<unknown>(urlDados("/marcas", "/brands", ref)));
  cacheSet(key, data);
  return data;
}

export async function getModelos(ref: number, marcaCod: string): Promise<FipeModelo[]> {
  const key = chaveDados(`modelos:${ref}:${marcaCod}`);
  const cached = cacheGet<FipeModelo[]>(key);
  if (cached) return cached;
  const data = parseModelos(
    await fetchJson<unknown>(urlDados(`/marcas/${marcaCod}/modelos`, `/brands/${marcaCod}/models`, ref)),
  );
  cacheSet(key, data);
  return data;
}

export async function getAnos(
  ref: number,
  marcaCod: string,
  modeloCod: number,
): Promise<FipeAno[]> {
  const key = chaveDados(`anos:${ref}:${marcaCod}:${modeloCod}`);
  const cached = cacheGet<FipeAno[]>(key);
  if (cached) return cached;
  const data = parseAnos(
    await fetchJson<unknown>(
      urlDados(
        `/marcas/${marcaCod}/modelos/${modeloCod}/anos`,
        `/brands/${marcaCod}/models/${modeloCod}/years`,
        ref,
      ),
    ),
  );
  cacheSet(key, data);
  return data;
}

/**
 * Valor FIPE de um veículo numa referência específica.
 *
 * Recebe a referência inteira (e não só o código) porque CONFERE o
 * `MesReferencia` da resposta contra o mês esperado antes de cachear. Sem essa
 * conferência, qualquer regressão no parâmetro de query (nome trocado, typo,
 * mudança na API) volta a gravar valor da tabela corrente sob a chave de outra
 * referência — silenciosamente, que é como o bug original passou despercebido.
 *
 * O valor nunca expira: preço de uma referência fechada é imutável por definição.
 */
export async function getValor(
  ref: FipeReferencia,
  marcaCod: string,
  modeloCod: number,
  anoCod: string,
): Promise<FipeValor> {
  const key = chaveDados(`valor:${ref.codigo}:${marcaCod}:${modeloCod}:${anoCod}`);
  const cached = cacheGet<FipeValor>(key);
  if (cached) return cached;

  const url = urlDados(
    `/marcas/${marcaCod}/modelos/${modeloCod}/anos/${anoCod}`,
    `/brands/${marcaCod}/models/${modeloCod}/years/${anoCod}`,
    ref.codigo,
  );
  const data = usandoApiV2()
    ? parseValorV2(await fetchJson<unknown>(url))
    : await fetchJson<FipeValor>(url);

  if (typeof data.MesReferencia !== "string" || !data.MesReferencia.trim()) {
    throw new Error(
      `FIPE devolveu valor sem MesReferencia (esperado ${ref.mes}). Preço descartado: sem referência não há como auditar.`,
    );
  }
  if (!mesmoMesReferencia(data.MesReferencia, ref.mes)) {
    throw new Error(
      `FIPE respondeu com a referência "${data.MesReferencia.trim()}" para uma consulta fixada em "${ref.mes}". ` +
        `Preço descartado pra não misturar tabelas.`,
    );
  }
  // O ano do preço tem que ser o ano pedido: confirma que o código consultado
  // aponta pro mesmo veículo (defesa contra divergência de códigos entre APIs).
  const anoPedido = anoDoCodigo(anoCod);
  if (anoPedido != null && Number(data.AnoModelo) !== anoPedido) {
    throw new Error(
      `FIPE respondeu ano-modelo ${String(data.AnoModelo)} para a consulta do ano "${anoCod}". Preço descartado.`,
    );
  }

  cacheSet(key, data);
  return data;
}

/**
 * Apaga TODO o cache FIPE do localStorage (referências, marcas, modelos, anos e
 * valores), incluindo o prefixo v1 aposentado.
 *
 * Com o cache por referência isso deixou de ser remédio de rotina: valores de
 * referências fechadas são imutáveis, então re-buscar devolve exatamente os
 * mesmos números — a limpeza custa milhares de requisições e não compra
 * correção nenhuma. Ficou como ferramenta de exceção (resposta corrompida da
 * API, depuração), não como parte do fluxo de "rodar o batch de novo".
 *
 * Retorna quantas chaves foram removidas.
 */
export function clearFipeLocalCache(): number {
  const st = storage();
  if (!st) return 0;
  try {
    const alvos: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && (k.startsWith(CACHE_PREFIX) || k.startsWith(CACHE_PREFIX_LEGADO))) alvos.push(k);
    }
    for (const k of alvos) st.removeItem(k);
    return alvos.length;
  } catch (err) {
    console.warn("Falha ao limpar cache FIPE local:", err);
    return 0;
  }
}

export function parseFipeValor(brValue: string): number {
  // "R$ 67.295,00" → 67295
  const cleaned = brValue.replace(/[R$\s.]/g, "").replace(",", ".");
  return Number.parseFloat(cleaned);
}
