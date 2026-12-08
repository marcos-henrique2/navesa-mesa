import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import DOMPurify from "dompurify";
import { markdownParaHtml } from "./markdown";
import { EMBED, avisarSite } from "./embed";
import {
  ErroApi, api, definirSessaoEmbed, perguntar,
  type InfoArquivo, type MensagemConversa, type Modo, type ResumoConversa, type Status,
} from "./api";

const ROTULO_TOOL: Record<string, string> = {
  resumo_estoque: "Lendo o estoque",
  carros_parados: "Procurando carros parados",
  buscar_veiculo: "Buscando o veículo",
  vendas_periodo: "Somando as vendas",
  comparar_fipe: "Comparando com a FIPE",
  resumo_executivo: "Montando o resumo executivo",
  listar_lojas: "Listando as lojas",
  descrever_dados: "Conferindo as tabelas",
  consulta_sql: "Consultando o banco",
  carros_prejuizo: "Analisando prejuízo",
  exportar_planilha: "Gerando a planilha",
};
const rotuloTool = (nome: string) => ROTULO_TOOL[nome.replace(/^mcp__navesa__/, "")] ?? "Consultando dados";

function Markdown({ texto }: { texto: string }) {
  const html = useMemo(() => DOMPurify.sanitize(markdownParaHtml(texto), { FORBID_TAGS: ["style", "form", "input", "img"] }), [texto]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Arquivos({ arquivos }: { arquivos?: InfoArquivo[] }) {
  if (!arquivos?.length) return null;
  return (
    <div className="arquivos">
      {arquivos.map((a) => (
        <a key={a.id} className="chip" href={a.url ?? `/api/arquivos/${a.id}`} download={a.nome}>
          <span className="chip-fmt">{a.formato.toUpperCase()}</span>
          <span>{a.nome}</span>
          <span className="chip-linhas">{a.linhas.toLocaleString("pt-BR")} linhas</span>
        </a>
      ))}
    </div>
  );
}

function Login({ aoEntrar, avisoInicial }: { aoEntrar: () => void; avisoInicial?: string | null }) {
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(avisoInicial ?? null);
  const [enviando, setEnviando] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      await api.entrar(senha);
      aoEntrar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : "Falha ao entrar.");
      setSenha("");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <div className="login">
      <form className="login-caixa" onSubmit={enviar}>
        <h1>Cérebro Navesa</h1>
        <p className="mudo">Assistente de análise da mesa de precificação</p>
        <input type="password" autoFocus autoComplete="current-password" placeholder="Senha"
          value={senha} onChange={(e) => setSenha(e.target.value)} />
        {erro && <p className="erro">{erro}</p>}
        <button className="primario" disabled={enviando || !senha}>{enviando ? "Entrando…" : "Entrar"}</button>
      </form>
    </div>
  );
}

/**
 * Embed sem sessão (expirou, saiu ou SSO falhou): nunca mostra a senha (o cookie seria
 * descartado no iframe). "Entrar de novo" pede um token novo ao site.
 */
function ForaEmbed({ mensagem }: { mensagem: string }) {
  return (
    <div className="login">
      <div className="login-caixa">
        <h1>Chat IA</h1>
        <p className="mudo">{mensagem}</p>
        <button className="primario" onClick={() => avisarSite("cerebro:reentrar")}>Entrar de novo</button>
      </div>
    </div>
  );
}

type MsgTela = MensagemConversa & { pendente?: boolean; ferramenta?: string | null };
type MotivoSaida = "expirou" | "saiu";

function Chat({ aoSair }: { aoSair: (motivo: MotivoSaida) => void }) {
  const [conversas, setConversas] = useState<ResumoConversa[]>([]);
  const [atual, setAtual] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<MsgTela[]>([]);
  const [texto, setTexto] = useState("");
  const [modo, setModo] = useState<Modo>("rapido");
  const [status, setStatus] = useState<Status | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const fim = useRef<HTMLDivElement>(null);

  const tratarErro = useCallback((err: unknown) => {
    if (err instanceof ErroApi && err.status === 401) return aoSair("expirou");
    setAviso(err instanceof Error ? err.message : "Algo deu errado.");
  }, [aoSair]);

  const recarregarLista = useCallback(() => api.conversas().then(setConversas).catch(tratarErro), [tratarErro]);
  const recarregarStatus = useCallback(() => api.status().then(setStatus).catch(() => {}), []);

  useEffect(() => {
    void recarregarLista();
    void recarregarStatus();
    const t = setInterval(recarregarStatus, 60_000);
    return () => clearInterval(t);
  }, [recarregarLista, recarregarStatus]);

  useEffect(() => { fim.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  async function abrir(id: string) {
    if (enviando) return;
    setAviso(null);
    try {
      const r = await api.abrir(id);
      setAtual(id);
      setMsgs(r.mensagens);
    } catch (err) {
      tratarErro(err);
    }
  }

  function nova() {
    if (enviando) return;
    setAtual(null);
    setMsgs([]);
    setAviso(null);
  }

  async function renomear(c: ResumoConversa) {
    const t = window.prompt("Novo nome da conversa", c.titulo)?.trim();
    if (!t) return;
    await api.renomear(c.id, t).catch(tratarErro);
    void recarregarLista();
  }

  async function apagar(c: ResumoConversa) {
    if (!window.confirm(`Apagar a conversa "${c.titulo}"?`)) return;
    await api.apagar(c.id).catch(tratarErro);
    if (c.id === atual) nova();
    void recarregarLista();
  }

  async function sair() {
    abort.current?.abort();
    await api.sair().catch(() => {});
    aoSair("saiu");
  }

  async function enviar() {
    const pergunta = texto.trim();
    if (!pergunta || enviando) return;
    setAviso(null);
    setEnviando(true);
    let id = atual;
    try {
      if (!id) {
        id = (await api.criar()).id;
        setAtual(id);
      }
    } catch (err) {
      setEnviando(false);
      return tratarErro(err);
    }
    setTexto("");
    const agora = new Date().toISOString();
    setMsgs((m) => [...m, { role: "user", texto: pergunta, em: agora, modo },
      { role: "assistant", texto: "", em: agora, modo, pendente: true, ferramenta: null, arquivos: [] }]);
    const mudarUltima = (f: (m: MsgTela) => MsgTela) =>
      setMsgs((ms) => ms.map((m, i) => (i === ms.length - 1 ? f(m) : m)));

    const ac = new AbortController();
    abort.current = ac;
    try {
      await perguntar(id, pergunta, modo, (ev) => {
        if (ev.tipo === "delta") mudarUltima((m) => ({ ...m, texto: m.texto + ev.dados.texto, ferramenta: null }));
        else if (ev.tipo === "tool") mudarUltima((m) => ({ ...m, ferramenta: ev.dados.fase === "inicio" ? ev.dados.nome : null }));
        else if (ev.tipo === "arquivo") mudarUltima((m) => ({ ...m, arquivos: [...(m.arquivos ?? []), ev.dados] }));
        else if (ev.tipo === "error") mudarUltima((m) => ({ ...m, erro: ev.dados }));
      }, ac.signal);
    } catch (err) {
      if (err instanceof ErroApi && err.status === 401) return aoSair("expirou");
      const mensagem = ac.signal.aborted ? "Pergunta cancelada." : err instanceof Error ? err.message : "Falha ao enviar.";
      mudarUltima((m) => ({ ...m, erro: { codigo: err instanceof ErroApi ? err.codigo : "falha", mensagem } }));
    } finally {
      mudarUltima((m) => ({ ...m, pendente: false, ferramenta: null }));
      abort.current = null;
      setEnviando(false);
      void recarregarLista();
      void recarregarStatus();
    }
  }

  function teclas(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void enviar();
    }
  }

  const cotaAte = status?.claude?.cotaAte ? new Date(status.claude.cotaAte) : null;
  const banners: string[] = [];
  if (status?.claude?.semLogin || status?.claude?.logado === false) banners.push("O Claude do cérebro está sem login válido. Peça para renovar o token (trocar-token.ps1).");
  if (cotaAte) banners.push(`Limite da assinatura atingido. Volta por volta das ${cotaAte.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.`);
  if (status?.banco && !status.banco.configurado) banners.push("Banco de dados não configurado: as perguntas vão falhar.");
  const uso = status?.uso;

  return (
    <div className="app">
      <aside className="lateral">
        <button className="primario nova" onClick={nova} disabled={enviando}>+ Nova conversa</button>
        <nav className="lista">
          {conversas.length === 0 && <p className="mudo vazio">Nenhuma conversa ainda.</p>}
          {conversas.map((c) => (
            <div key={c.id} className={`item${c.id === atual ? " ativo" : ""}`}>
              <button className="item-titulo" onClick={() => void abrir(c.id)} title={c.titulo}>{c.titulo}</button>
              <span className="item-acoes">
                <button aria-label="Renomear" title="Renomear" onClick={() => void renomear(c)}>✎</button>
                <button aria-label="Apagar" title="Apagar" onClick={() => void apagar(c)}>×</button>
              </span>
            </div>
          ))}
        </nav>
        <footer className="rodape">
          {uso && (
            <p className="mudo" title={`Rápido ${uso.rapido} · Avançado ${uso.avancado} · Erros ${uso.erros}`}>
              Hoje: {uso.perguntas}{status?.limitePerguntasDia ? ` / ${status.limitePerguntasDia}` : ""} pergunta{uso.perguntas === 1 ? "" : "s"}
            </p>
          )}
          <button className="link" onClick={() => void sair()}>Sair</button>
        </footer>
      </aside>

      <main className="principal">
        {banners.map((b) => <div key={b} className="banner">{b}</div>)}
        {aviso && <div className="banner">{aviso}</div>}

        <section className="mensagens">
          {msgs.length === 0 && (
            <div className="boas-vindas">
              <h2>O que você quer saber hoje?</h2>
              <p className="mudo">Exemplos: “quais carros estão no prejuízo no estoque?”, “vendas da Aeroporto em novembro”, “carros parados há mais de 90 dias, exporta em planilha”.</p>
            </div>
          )}
          {msgs.map((m, i) => (
            <article key={i} className={`msg ${m.role}`}>
              {m.role === "user" ? <p className="texto-usuario">{m.texto}</p> : <Markdown texto={m.texto} />}
              {m.role === "assistant" && m.pendente && (
                <p className="mudo trabalhando">{m.ferramenta ? `${rotuloTool(m.ferramenta)}…` : m.texto ? "" : "Pensando…"}</p>
              )}
              <Arquivos arquivos={m.arquivos} />
              {m.erro && <p className="erro">{m.erro.mensagem}</p>}
            </article>
          ))}
          <div ref={fim} />
        </section>

        <form className="compositor" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
          <textarea rows={2} placeholder="Pergunte sobre estoque, vendas, margem, prejuízo…" value={texto}
            onChange={(e) => setTexto(e.target.value)} onKeyDown={teclas} disabled={enviando} maxLength={16000} />
          <div className="compositor-barra">
            <div className="modo" role="radiogroup" aria-label="Modo">
              <button type="button" role="radio" aria-checked={modo === "rapido"} className={modo === "rapido" ? "on" : ""}
                onClick={() => setModo("rapido")} title="Haiku: respostas rápidas (até 2 min)">Rápido</button>
              <button type="button" role="radio" aria-checked={modo === "avancado"} className={modo === "avancado" ? "on" : ""}
                onClick={() => setModo("avancado")} title="Sonnet: análises mais profundas (até 5 min, gasta mais cota)">Avançado</button>
            </div>
            {enviando
              ? <button type="button" className="secundario" onClick={() => abort.current?.abort()}>Parar</button>
              : <button className="primario" disabled={!texto.trim()}>Enviar</button>}
          </div>
        </form>
      </main>
    </div>
  );
}

/**
 * Entrada pelo site (/entrar#t=<token>): lê o token UMA vez no carregamento e já limpa o fragmento
 * da barra/histórico, antes de qualquer outra coisa. O token vale 60 s e é de uso único.
 */
function lerTokenSso(): string | null {
  if (location.pathname !== "/entrar") return null;
  const t = new URLSearchParams(location.hash.slice(1)).get("t");
  history.replaceState(null, "", EMBED ? "/?embed=1" : "/");
  return t || null;
}
let tokenSso = lerTokenSso();
// O site espera este aviso por 8 s; sem ele mostra o painel de fallback (doc §12.5).
avisarSite("cerebro:carregou");

const SAIU_EMBED = "Sessão encerrada.";
const EXPIROU_EMBED = "Sua sessão do Chat IA expirou. Reconectando…";

export function App() {
  // Embed sem token (iframe recarregado sozinho): não há sessão em memória; já nasce "fora".
  const semTokenEmbed = EMBED && !tokenSso;
  const [estado, setEstado] = useState<"carregando" | "fora" | "dentro">(semTokenEmbed ? "fora" : "carregando");
  const [aviso, setAviso] = useState<string | null>(semTokenEmbed ? EXPIROU_EMBED : null);
  useEffect(() => {
    const verSessao = () => api.eu().then((r) => setEstado(r.logado ? "dentro" : "fora")).catch(() => setEstado("fora"));
    const token = tokenSso;
    tokenSso = null; // uso único também do lado do navegador: um remount não reenvia o token
    if (EMBED) {
      // Embed: só SSO, sessão em memória. Sem token não há sessão: pede outra ao site.
      if (!token) {
        avisarSite("cerebro:sessao_expirada");
        return;
      }
      api.entrarSso(token, true)
        .then((r) => {
          if (!r.sessao) throw new Error("O cérebro não devolveu a sessão.");
          definirSessaoEmbed(r.sessao);
          setEstado("dentro");
          avisarSite("cerebro:pronto");
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : "Não foi possível entrar pelo site.";
          setAviso(msg);
          setEstado("fora");
          avisarSite("cerebro:erro_sso", msg);
        });
      return;
    }
    if (!token) {
      verSessao();
      return;
    }
    api.entrarSso(token, false)
      .then(() => setEstado("dentro"))
      .catch((err: unknown) => {
        setAviso(err instanceof ErroApi ? err.message : "Não foi possível entrar pelo site. Use a senha.");
        verSessao();
      });
  }, []);
  const sair = useCallback((motivo: MotivoSaida) => {
    if (EMBED) {
      definirSessaoEmbed(null);
      setAviso(motivo === "saiu" ? SAIU_EMBED : EXPIROU_EMBED);
      if (motivo === "expirou") avisarSite("cerebro:sessao_expirada");
    }
    setEstado("fora");
  }, []);
  if (estado === "carregando") return null;
  if (estado === "fora") {
    return EMBED
      ? <ForaEmbed mensagem={aviso ?? SAIU_EMBED} />
      : <Login aoEntrar={() => setEstado("dentro")} avisoInicial={aviso} />;
  }
  return <Chat aoSair={sair} />;
}
