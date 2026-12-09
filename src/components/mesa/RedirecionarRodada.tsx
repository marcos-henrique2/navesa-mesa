"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { carregarRodada } from "@/lib/mesa/queries";
import { Carregando, FaixaErro, passoDaRodada } from "@/components/mesa/comum";

/** `/mesa/14` abre o passo em que a rodada está (upload, publicar ou conferência). */
export function RedirecionarRodada({ numero }: { numero: number | null }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(numero == null ? "Rodada não encontrada." : null);

  useEffect(() => {
    if (numero == null) return;
    carregarRodada(numero)
      .then((r) => {
        if (!r) setErro("Rodada não encontrada.");
        else router.replace(passoDaRodada(r.resumo));
      })
      .catch((e: unknown) => setErro(`Não consegui carregar a rodada. (${e instanceof Error ? e.message : "erro"})`));
  }, [numero, router]);

  if (erro) return <FaixaErro mensagem={erro} />;
  return <Carregando texto="Abrindo a rodada…" />;
}
