"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { ROTA_CHAT_LAN } from "@/lib/navigation/menu";
import {
  ESPERA_CARREGAR_MS,
  REEMISSAO_MIN_MS,
  urlIframeValida,
  validarMensagemCerebro,
} from "@/lib/cerebro/embed";

/**
 * Iframe da UI do cérebro (doc cerebro-servidor §12). Fluxo:
 *   1. POST /api/cerebro/sso-embed → `{ url }` = `<cérebro>/entrar?embed=1#t=<token 60 s>`;
 *   2. o cérebro troca o token por sessão em memória (sem cookie de terceiro) e avisa por postMessage;
 *   3. sem `cerebro:carregou` em 8 s (fora da rede, certificado, permissão de rede local, serviço
 *      parado) ou com `cerebro:erro_sso`, mostra o painel de fallback.
 * Mensagens: só da origem do cérebro E da janela deste iframe, tipos em allowlist.
 */

/** `allow-modals`: renomear/apagar conversa usam prompt/confirm na UI do cérebro (ajuste do §12.6). */
const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox";
/** Delegação do Local Network Access do Chromium; nome antigo e novo (desconhecido é ignorado). */
const PERMISSOES = "local-network-access; local-network";
const ALTURA_MIN_PX = 320;

type Falha = { mensagem: string | null };

export function ChatIaEmbutido({ origem }: { origem: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [chave, setChave] = useState(0);
  const [falha, setFalha] = useState<Falha | null>(null);
  const [altura, setAltura] = useState<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const caixaRef = useRef<HTMLDivElement>(null);
  const carregouRef = useRef(false);
  const ultimaReemissaoRef = useRef(0);

  /** Pede o token e põe a URL no iframe. Todo setState acontece depois do fetch. */
  const pedirUrl = useCallback(async () => {
    carregouRef.current = false;
    try {
      const r = await fetch("/api/cerebro/sso-embed", { method: "POST", cache: "no-store" });
      const corpo = (await r.json().catch(() => ({}))) as { url?: unknown; mensagem?: unknown };
      if (!r.ok) {
        setFalha({ mensagem: typeof corpo.mensagem === "string" ? corpo.mensagem : "Não foi possível abrir o Chat IA." });
        return;
      }
      if (!urlIframeValida(corpo.url, origem)) {
        setFalha({ mensagem: "Endereço do Chat IA inválido na configuração." });
        return;
      }
      setUrl(corpo.url);
      setChave((k) => k + 1);
    } catch {
      setFalha({ mensagem: "Sem conexão com o Navesa Mesa. Confira a internet e tente de novo." });
    }
  }, [origem]);

  /** Novo token + iframe novo ("Tentar de novo", sessão expirada, "Entrar de novo"). */
  const emitir = useCallback(() => {
    setFalha(null);
    setUrl(null);
    void pedirUrl();
  }, [pedirUrl]);

  // Primeiro token ao abrir a página (estado inicial já é "abrindo").
  useEffect(() => {
    // Sincroniza com sistema externo (fetch ao servidor); todo setState de pedirUrl vem depois do await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void pedirUrl();
  }, [pedirUrl]);

  // 8 s esperando o `cerebro:carregou` de cada iframe novo.
  useEffect(() => {
    if (!url) return;
    const t = setTimeout(() => {
      if (!carregouRef.current) setFalha({ mensagem: null });
    }, ESPERA_CARREGAR_MS);
    return () => clearTimeout(t);
  }, [url, chave]);

  useEffect(() => {
    const aoReceber = (ev: MessageEvent) => {
      const m = validarMensagemCerebro(ev, { origem, janela: iframeRef.current?.contentWindow ?? null });
      if (!m) return;
      if (m.tipo === "cerebro:carregou") carregouRef.current = true;
      else if (m.tipo === "cerebro:erro_sso") setFalha({ mensagem: m.mensagem ?? "O Chat IA recusou a entrada pelo site." });
      else if (m.tipo === "cerebro:reentrar") emitir(); // clique do usuário no iframe
      else if (m.tipo === "cerebro:sessao_expirada") {
        // Reemissão automática no máximo 1x por minuto, para não entrar em laço.
        const agora = Date.now();
        if (agora - ultimaReemissaoRef.current < REEMISSAO_MIN_MS) {
          setFalha({ mensagem: "Sua sessão do Chat IA expirou." });
          return;
        }
        ultimaReemissaoRef.current = agora;
        emitir();
      }
    };
    window.addEventListener("message", aoReceber);
    return () => window.removeEventListener("message", aoReceber);
  }, [origem, emitir]);

  // Altura = viewport menos o que está acima (header do AppShell, alerta de sync): sem rolagem dupla.
  useEffect(() => {
    const medir = () => {
      const el = caixaRef.current;
      if (!el) return;
      const topo = el.getBoundingClientRect().top + window.scrollY;
      setAltura(Math.max(ALTURA_MIN_PX, Math.floor(window.innerHeight - topo)));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(document.body);
    window.addEventListener("resize", medir);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", medir);
    };
  }, []);

  return (
    <div
      ref={caixaRef}
      className="relative w-full overflow-hidden"
      style={altura ? { height: altura } : undefined}
    >
      {falha ? (
        <PainelFallback mensagem={falha.mensagem} aoTentar={emitir} />
      ) : url ? (
        <iframe
          key={chave}
          ref={iframeRef}
          src={url}
          title="Chat IA"
          sandbox={SANDBOX}
          allow={PERMISSOES}
          referrerPolicy="no-referrer"
          className="block h-full w-full border-0"
        />
      ) : (
        <p className="inline-flex items-center gap-2 px-6 py-8 text-sm text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Abrindo o Chat IA…
        </p>
      )}
    </div>
  );
}

function PainelFallback({ mensagem, aoTentar }: { mensagem: string | null; aoTentar: () => void }) {
  return (
    <div className="px-6 py-8">
      <div className="max-w-xl rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-5 text-sm text-[var(--text-body)]">
        <p className="flex items-center gap-2 font-semibold text-[var(--text-strong)]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          Não consegui abrir o Chat IA aqui dentro.
        </p>
        {mensagem ? (
          <p className="mt-2 break-words text-[var(--text-muted)]">{mensagem}</p>
        ) : (
          <>
            <p className="mt-2 text-[var(--text-muted)]">Possíveis causas:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[var(--text-muted)]">
              <li>você está fora da rede da Navesa;</li>
              <li>o certificado do Chat IA não está instalado neste computador;</li>
              <li>o navegador bloqueou o acesso à rede local;</li>
              <li>o serviço do Chat IA está parado no servidor.</li>
            </ul>
          </>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={aoTentar}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--brand-600)] px-3 py-1.5 text-white transition hover:bg-[var(--brand-700)]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Tentar de novo
          </button>
          <a
            href={ROTA_CHAT_LAN}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-soft)] px-3 py-1.5 text-[var(--text-body)] transition hover:bg-[var(--bg-muted)]"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Abrir em nova aba
          </a>
        </div>
      </div>
    </div>
  );
}
