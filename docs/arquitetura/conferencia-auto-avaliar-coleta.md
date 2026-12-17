# Arquitetura — Conferência Auto Avaliar: coleta automática e persistência (Story 2.3, Q17)

> Aria (Architect) · 16/12/2026 · Revisão 1.
> Base: `docs/stories/story-2.3-conferencia-auto-avaliar-evolucao.md` v3 (GO do Pax para a 2.3a; decisões do Marcos:
> robô só 08:00–18:00, todo seminovo da Loja Aeroporto anunciado, "Compra" verificada contra custo antes de virar regra).
> Status: **PROPOSTA**. Nada aplicado no banco. A decisão da mecânica de coleta (seção 2) é **condicionada ao spike**
> (2.3) e vira o ADR `docs/adr/0002-coleta-auto-avaliar.md` quando o Marcos entregar o resultado.
> Próximos: Marcos (seção 9) → Dara (DDL da seção 3) → Uma (mockup) → Dex.

## 0. Resumo

- **Coleta:** o alvo é **HTTP direto** (login + chamada do mesmo pedido que a tela do portal faz ao exportar/filtrar),
  sem navegador. **Playwright headless** fica como reserva, só se o spike mostrar que o login ou a exportação dependem
  de JavaScript que não dá para reproduzir. As duas implementações ficam atrás da mesma interface (`ColetorAutoAvaliar`),
  então trocar uma pela outra não mexe em gravação, tela nem testes. O spike é do Marcos, com o passo a passo da 2.3,
  **sem** me passar senha nem arquivo para fora da máquina dele.
- **Encaixe:** bloco **AUTO AVALIAR** no `sync-nbs`, logo depois de VENDAS, só em ciclos que começam entre 08:00 e 18:00
  (America/Sao_Paulo). Orçamento de 5 min, 1 retentativa só para erro de rede, nenhuma retentativa para senha recusada
  nem para mudança de layout. Falha nunca derruba o sync; vai para `sync_log` com `fonte='auto_avaliar'`.
- **Credencial:** `AUTO_AVALIAR_USUARIO` / `AUTO_AVALIAR_SENHA` no **`.env.nbs-sync.local`** do servidor (já fora do
  repo e com ACL restrita, achado A1 do `cerebro-servidor.md`). Sem cookie guardado em disco na v1.
- **Persistência: opção B do River, com dois ajustes.** `aa_coleta` (uma linha por coleta) + `aa_anuncio` (um registro
  por número de anúncio, upsert, só atualiza quando algo mudou) + `aa_anuncio_evento` (append-only, só **situação,
  Mínimo, Compre por e Compra**). Arquivo bruto **não** é guardado (só o sha256). Contatos de lojistas e razão social do
  comprador ficam fora até a 2.3c, numa tabela separada admin-only.
- **Um caminho de gravação:** RPC única `aa_registrar_coleta(...)`, usada pelo robô (service_role) e pelo upload manual
  "Conferir e salvar" (admin). A exportação de 30 dias, regravada a cada ciclo, **se autocorrige**: bug de parser
  corrigido hoje conserta os últimos 30 dias na próxima coleta.
- **Tela:** a fonte automática entra como um **adaptador** que produz o mesmo tipo (`AnuncioLido[]`) que o parser da
  2.3a produz. Tudo a jusante (agrupamento por placa, alertas, equivalência e `classificarConferencia`) é o mesmo
  código. O upload do `.xls` antigo continua exatamente como hoje.
- **Fatias:** 2.3a (sem banco, já com GO) → **2.3b-1** (tabelas + "Conferir e salvar" + tela abre com a última coleta,
  **sem robô**) → **2.3b-2** (robô, depois do spike) → 2.3c (contatos, depois da 059). Separar o robô dá a persistência
  ao Marcos antes do spike terminar.

## 1. Decisões de base

| # | Decisão | Alternativa descartada | Por quê |
|---|---|---|---|
| C1 | **Identidade = número do anúncio** (`Anúncio` = `ID da Avaliação`) | Placa | A placa tem 1 a 18 anúncios em 30 dias. Estado atual da placa = anúncio mais recente (E1: desempate pelo maior número) |
| C2 | **Tipo comum `AnuncioLido`** (saída do parser da 2.3a) é o contrato entre fonte e tela | Tela lendo linhas do banco direto | Upload e banco alimentam o mesmo pipeline puro; zero lógica duplicada; CA1 protegido |
| C3 | **Parser da 2.3a roda em Node e no navegador** (sem DOM; `xlsx` SheetJS, que já está no projeto) | Parser só de browser | O robô (2.3b-2) reusa o mesmo parser no servidor. **Requisito para o Dex já na 2.3a** |
| C4 | **Ausência na coleta não conclui nada** (ADR 0001) | Marcar "saiu" quem não veio | Mesma regra do Sumido. Anúncio que sai da janela de 30 dias guarda a última situação com "visto pela última vez em" (CA16) |
| C5 | **Mapeamento Anunciante → Loja no código** (`src/lib/auto-avaliar/anunciantes.ts`), aplicado **na leitura** | Gravar `cod_empresa` no anúncio | CA30 pede configuração revisável. Mudar o mapa não exige migrar dado |
| C6 | **Sem arquivo bruto no Storage** | Opção A da story com arquivo bruto | O arquivo traz participantes (LGPD). Guardamos só o sha256 dos dois arquivos para idempotência |
| C7 | **Bloco AUTO AVALIAR não usa a conexão Oracle** | Juntar com VENDAS | Só depende do portal e do Supabase. `--somente-auto-avaliar` roda **antes** de `abrirConexaoOracle()` |

## 2. Coleta

### 2.1 Opções

| # | Opção | Prós | Contras |
|---|---|---|---|
| 1 | **HTTP direto** (`fetch` do Node 22): login pelo mesmo pedido da tela de login, depois o pedido de exportação (ou a lista JSON que a tela usa) com os filtros | Sem navegador; ~segundos; nada para instalar no servidor; igual no Windows e no Ubuntu; fácil de testar com resposta gravada | Quebra quando o portal muda a API interna (que não é documentada); exige o spike para descobrir os pedidos |
| 2 | **Playwright headless completo**: abre o portal, faz login, clica Filtrar e Exportar, captura o download | Imita o Marcos; funciona mesmo com tela que monta tudo no navegador | Chromium (~150 MB) no servidor compartilhado; 1–3 min por coleta; quebra com qualquer mudança de tela (seletor); mais memória; `--with-deps` no Ubuntu precisa de `sudo apt` |
| 3 | **Híbrido**: Playwright só para logar e pegar o cookie/token; o resto em HTTP | Resolve login com desafio JavaScript mantendo a coleta leve | Carrega o custo de instalar o navegador para um passo só |

### 2.2 Decisão

**Opção 1 como alvo; 3 se o login exigir JavaScript; 2 só se a exportação não existir fora da tela.** A escolha final
sai da tabela 2.4. Para não depender dela no desenho:

- `src/lib/auto-avaliar/coleta/tipos.ts` — interface `ColetorAutoAvaliar { coletar(janela, sinal): Promise<ColetaBruta> }`,
  onde `ColetaBruta` traz os dois arquivos em `Uint8Array` (ou as listas JSON, se for o caso 1b da tabela 2.4) e o
  horário da coleta.
- `coletor-http.ts` (padrão) e, só se precisar, `coletor-navegador.ts` com **`playwright-core`** (não baixa navegador no
  `npm install`; não pesa no build da Vercel) e `import()` dinâmico dentro do bloco.
- O resto (parse, validação, gravação) não sabe qual coletor rodou.

### 2.3 Spike: o que o Marcos captura (passo a passo)

> Ninguém precisa da sua senha. Você vai anotar algumas respostas (Parte A) e salvar um arquivo `.har` (Parte B), que
> fica **só no seu computador**. Esse arquivo tem dados de lojistas (LGPD): não mande por e-mail ou WhatsApp, não
> coloque no git, e apague depois da análise.

**Antes:** crie a pasta `Desktop\spike-auto-avaliar` (fora do projeto). Use o Google Chrome atualizado.

**Parte A — Login e sessão (só anotar, sem salvar arquivo)**

1. Abra uma **janela anônima** do Chrome (`Ctrl+Shift+N`).
2. Aperte **F12**. Clique na aba **Network** (ou **Rede**). Marque **Preserve log** e **Disable cache**.
3. Abra o endereço do portal do Auto Avaliar e faça login normalmente.
4. Na lista da aba Network, procure o pedido que apareceu **logo depois de clicar em Entrar** (normalmente método
   **POST**). Clique nele e anote, **sem copiar a senha nem valores longos**:
   - **A1.** O endereço, só até antes do `?` (aba *Headers*, campo *Request URL*).
   - **A2.** O *Request Method* e o *Status Code*.
   - **A3.** Em *Request Headers*, o valor de **Content-Type** (ex.: `application/json` ou
     `application/x-www-form-urlencoded`).
   - **A4.** Em *Response Headers*, existe **set-cookie**? Anote só o **nome** do cookie (a parte antes do `=`).
   - **A5.** Na aba *Response* ou *Preview*, aparece uma palavra como `token`, `access_token` ou `jwt`? (sim/não)
   - **A6.** A tela de login tem "Não sou um robô", imagem para clicar, código por SMS ou por e-mail? (sim/não)
   - **A7.** Antes do login, apareceu uma tela "Verificando seu navegador" / Cloudflare? (sim/não)
5. **Teste de sessão única.** Sem fechar a janela anônima, abra o **Edge** e faça login com o **mesmo usuário**. Volte
   ao Chrome anônimo e clique em qualquer menu.
   - **A8.** O Chrome continuou logado ou voltou para a tela de login?
6. **Duração da sessão.** Deixe a janela anônima aberta, sem mexer. Depois de **2 horas** clique num menu.
   - **A9.** Ainda estava logado? (Se der, teste de novo depois de 4 h.)

**Parte B — Exportações (salva o arquivo `.har`)**

7. Na janela anônima já logada, na aba Network, clique no ícone de **limpar** (círculo cortado) para zerar a lista.
8. Vá em **Anúncios > Listagem**. Coloque **Status = Todos** e **Data de inclusão = últimos 30 dias**. Clique
   **Filtrar** e espere a tabela carregar.
9. Clique **Exportar Resultado** e espere o download terminar.
   - **B1.** O arquivo baixou na hora, ou apareceu "processando", um link para clicar depois, ou chegou por e-mail?
10. Repita os passos 8 e 9 na tela **Resultados Gerenciais** (mesmos filtros).
    - **B2.** Mesma pergunta do B1.
    - **B3.** Anote o endereço que aparece na barra do navegador em cada uma das duas telas.
11. Na aba Network, clique na **seta para baixo** (Export HAR). Se aparecer a opção **"Export HAR (sanitized)"**, use
    ela. Salve como `Desktop\spike-auto-avaliar\exportacoes.har`.
12. **Clique em Sair no portal.** Isso invalida a sessão que ficou registrada no arquivo.
13. Abra o Claude Code no projeto e peça: *"Aria/Dex, analise `Desktop\spike-auto-avaliar\exportacoes.har` para o
    spike da 2.3b, sem copiar nada dele para o repo, e apague no fim"*. Cole junto as respostas A1–A9 e B1–B3.

**O que a análise procura no `.har`** (para quem for ler, não para o Marcos):
- O pedido disparado por **Filtrar**: devolve JSON? Tem paginação? Quais parâmetros carregam Status e datas?
- O pedido disparado por **Exportar Resultado**: existe? Devolve o `.xlsx` (Content-Type
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, corpo começando com `PK`)? É síncrono ou fila?
  O nome do arquivo (`Listagem de Anúncios 1797445835626.xlsx`) parece carimbo de tempo em ms, o que sugere arquivo
  **montado no navegador** a partir do JSON da lista. Se não houver pedido que devolva o arquivo (só `blob:`), é o
  caso 1b.
- Como a autenticação viaja: cookie, cabeçalho `Authorization: Bearer`, token anti-CSRF, algum cabeçalho gerado por
  script.
- Sinais de proteção contra robô: `cf_clearance`, scripts de reCAPTCHA/hCaptcha, desafio JavaScript.

### 2.4 Como decidir a partir do spike

| Achado | Decisão |
|---|---|
| Login é POST simples (A3 JSON ou form), devolve cookie ou token (A4/A5), sem A6/A7; exportação é um pedido que devolve o `.xlsx` (B1/B2 "na hora") | **Opção 1** (HTTP, baixando os dois `.xlsx`). Parser da 2.3a usado sem mudança |
| Igual acima, mas o arquivo é montado no navegador (sem pedido que devolva o arquivo) e a tela busca **JSON** ao filtrar | **Opção 1b**: HTTP chamando o JSON da lista. Um mapeador `json → AnuncioLido[]` validado por **zod** (no lugar da validação de cabeçalho da CA6). Ajustar a redação da CA36 ("download das duas exportações") com o Pax |
| Exportação vai para fila, link posterior ou e-mail (B1/B2) | Opção 1 com espera curta (consulta a cada 10 s, dentro do orçamento de 5 min); se for por e-mail, **parar** e voltar ao upload manual |
| Login depende de desafio JavaScript (A7) ou de token gerado por script, mas os dados vêm por pedido normal | **Opção 3** (Playwright só no login) |
| Tudo montado pelo servidor com postback de formulário (ex.: `__VIEWSTATE`), sem JSON nem pedido de arquivo reutilizável | **Opção 2** (Playwright completo) |
| A6 = sim (captcha visível, SMS, e-mail) **ou** A8 = o login do Edge derrubou o Chrome | **Não automatizar com o usuário do Marcos.** O robô derrubaria a sessão dele até 6 vezes por dia em horário comercial. Seguir com o upload manual "Conferir e salvar" (2.3b-1) e pedir ao Auto Avaliar um usuário só de consulta (Q15) |

A9 (duração da sessão) só importa se A8 mostrar sessão única: aí guardar o cookie entre ciclos reduziria os logins.
Fora esse caso, **login a cada coleta e nenhum cookie em disco** (menos segredo para proteger).

### 2.5 Encaixe no `sync-nbs`

```
main()
  ├─ --somente-auto-avaliar?  → executarBlocoAutoAvaliar() e sai (sem abrir o Oracle)
  ├─ abrirConexaoOracle()
  ├─ VEÍCULOS → VENDAS
  ├─ AUTO AVALIAR   ← novo, não recebe `conn`; try/catch próprio; nunca lança
  ├─ CUSTOS → MARKUP → DIFF → FIPE → RETENÇÃO → LIXEIRA (como hoje)
  └─ (2.3c) poda diária de contatos vencidos, junto com a lixeira
```

- **Por que logo depois de VENDAS:** a conferência cruza com `veiculos_atual` e `vendas`; colher logo depois deixa as
  duas idades da CA31 a poucos minutos uma da outra. MARKUP e FIPE demoram e não são usados pela conferência.
- **Arquivo novo:** `scripts/sync-nbs/auto-avaliar.ts` (`executarBlocoAutoAvaliar(opcoes)`), no padrão de
  `executar-custos-vendidos.ts`/`podar-snapshots.ts`. `gravarSyncLog` ganha `"auto_avaliar"` no tipo (a coluna `fonte` não
  tem CHECK, sem migration).
- **Janela (CA40):** função pura `dentroDaJanela(agora, "08:00-18:00", "America/Sao_Paulo")`, com o início do ciclo
  como "agora", nas duas pontas inclusive. Fora dela: `sync_log` com `status='sucesso'`,
  `erro_mensagem='pulado (fora da janela)'` e 0 linhas. Config `AUTO_AVALIAR_JANELA` (default `08:00-18:00`).
  Com o ciclo de 2 h, são **5 ou 6 coletas por dia**, conforme o horário em que a tarefa foi agendada.
- **Flags:** `--sem-auto-avaliar`, `--somente-auto-avaliar`, `--dry-run` (coleta, lê, valida e imprime o resumo, não
  grava). `--somente-auto-avaliar` ignora a janela, para teste manual.
- **Tempos:**

| Item | Valor |
|---|---|
| Orçamento total do bloco | **5 min** (`AbortController`); estourou → erro "tempo esgotado", bloco encerrado, sync segue |
| Cada pedido HTTP | 60 s |
| Cada navegação (se Playwright) | 60 s; navegador fechado em `finally`, sempre |
| Retentativa | **1**, depois de 30 s, só para falha de rede, tempo esgotado e status 5xx/429 |
| Sem retentativa | senha recusada (evita bloquear o usuário do Marcos), mudança de layout, cabeçalho inválido |

- **CA41 (> 5.000 anúncios):** se a resposta indicar o limite (ou vier com exatamente 5.000 linhas), refaz em duas
  janelas de 15 dias e junta por número de anúncio; se ainda falhar, erro visível.
- **Alerta de 2 falhas seguidas (CA37):** calculado na leitura, a partir das duas últimas linhas de `sync_log` com
  `fonte='auto_avaliar'` **dentro da janela** (pulos não contam). Canal (Q11): selo vermelho na Conferência por
  padrão; e-mail ou cérebro depois, se o Marcos pedir.

### 2.6 Credencial e sessão

| Item | Onde | Nota |
|---|---|---|
| `AUTO_AVALIAR_USUARIO`, `AUTO_AVALIAR_SENHA` | `.env.nbs-sync.local` na raiz do clone do sync, carregado por `conexao-oracle.ts` como hoje | Mesmo arquivo que já guarda service_role e senha do Oracle. Conferir que o `icacls` do achado A1 foi aplicado (só SYSTEM + Administradores). No Ubuntu: dono = usuário do serviço, `chmod 600` |
| `AUTO_AVALIAR_URL_BASE`, `AUTO_AVALIAR_JANELA` | Mesmo arquivo (não são segredo), com default no código | |
| Cookie/token da sessão | **Só em memória** na v1 | Só passa a ir para disco (`.cache/auto-avaliar-sessao.json`, mesma ACL do `.env`) se o spike mostrar sessão única + sessão longa |
| Ausência das variáveis | Bloco pula com `(pendência) credencial do Auto Avaliar não configurada` em `sync_log` | Igual ao comportamento sem Supabase hoje |

**Regras de segredo (CA38):** a mensagem de erro passa por um sanitizador que remove senha, cookies, tokens e query
strings antes de ir para console ou `sync_log`; nenhum `console.log` de objeto de resposta/pedido; **sem screenshot nem
trace do Playwright** (a tela mostraria dado de lojista). Em erro de layout grava-se só: etapa, status HTTP, caminho do
endereço sem query, e os nomes de cabeçalho encontrados × esperados.

**Troca de senha (runbook, em `docs/SETUP.md` ou doc de operação da 2.3b-2):** o Marcos troca a senha no portal →
edita as duas linhas no `.env.nbs-sync.local` do servidor → roda `npm run sync-nbs -- --somente-auto-avaliar --dry-run`
para conferir. Enquanto não atualizar, o bloco falha com "senha recusada" **sem retentativa**, uma vez por ciclo.

### 2.7 Quando o portal muda

Camadas de detecção, cada uma com mensagem própria no selo:

| Camada | Detecta | Mensagem |
|---|---|---|
| Login | 401/403 ou mensagem de credencial inválida | "Auto Avaliar recusou a senha" (sem retentativa) |
| Login | Resposta inesperada (HTML no lugar de JSON, status estranho) | "Portal mudou o login" |
| Exportação | Content-Type errado, corpo não começa com `PK` (xlsx) ou JSON fora do schema zod | "Portal mudou a exportação" |
| Cabeçalho | CA6: `COLUNA_OBRIGATORIA_AUSENTE` com o nome | "Coluna X sumiu da Listagem" |
| Plausibilidade | Menos de **50%** das linhas da coleta anterior, ou 0 linhas | Não grava; "exportação veio com N linhas, a anterior tinha M" (mesma ideia da guarda de 80% do diff de estoque) |

Em todos os casos: nada é gravado, a tela continua mostrando a última coleta boa (com o selo vermelho dizendo o
motivo), e o **upload manual "Conferir e salvar" segue funcionando**. O conserto é do Dex no coletor; o resto do
sistema não muda.

### 2.8 Windows hoje, Ubuntu amanhã

- Nada de `C:\`: caminhos por `process.cwd()` / `path.resolve`, como o `.env` e o cache da FIPE já fazem.
- Janela e datas sempre com `America/Sao_Paulo` explícito (o servidor Ubuntu pode vir em UTC).
- Se Playwright: `PLAYWRIGHT_BROWSERS_PATH=0` no `.env` (o Chromium fica dentro de `node_modules`, e não no perfil do
  usuário SYSTEM). Instalação: Windows `npx playwright install chromium`; Ubuntu `npx playwright install --with-deps
  chromium` (precisa de sudo uma vez). Registrar isso no runbook do Gage.
- Agendamento: tarefa Windows hoje; `systemd timer` (ou cron) no Ubuntu, mesmo comando `npm run sync-nbs`. A janela
  fica no código, não no agendador, então a migração não muda a regra.

## 3. Persistência

### 3.1 Opções (da story) e decisão

| Opção | Veredito | Motivo |
|---|---|---|
| 0 — Nada | Descartada | Robô sem onde deixar o resultado |
| A — Só a última coleta | Descartada | Custo quase igual ao de B (as duas exigem tabela de anúncios, RPC, RLS e selo), mas histórico nunca passa de 30 dias; e o arquivo bruto no Storage carregaria participantes |
| **B — Acumular por anúncio + eventos** | **Escolhida**, com evento só para **situação, Mínimo, Compre por e Compra** | Entrega o histórico de preço de verdade; visualizações e ofertas ficam só com o último valor (mudam toda coleta, não são histórico útil) |

Ajustes sobre a recomendação do River:
1. **"Compra" também gera evento.** Ela está sob verificação (CA49); se virar custo, mudança dela importa.
2. **Mudança de preço entre republicações não precisa de evento:** sai da comparação entre anúncios consecutivos da
   mesma placa (é assim que a story mediu 133/1.410). O evento cobre o que acontece **dentro** de um anúncio, e dá a
   hora aproximada da troca de situação (ex.: "Suspenso desde 14:00"), o que a exportação não traz.

### 3.2 Forma (DDL detalhado é da Dara; migration sugerida `063_auto_avaliar_coleta.sql`)

**`aa_coleta`** — uma linha por coleta gravada (robô ou manual).
- `id`, `origem` (`automatica` | `manual`), `coletado_em` (hora da exportação), `gravado_em`, `criado_por`
  (null no robô), `janela_de` / `janela_ate` (filtro de inclusão), `sha256_listagem`, `sha256_resultados`,
  `parcial` (só um dos arquivos, CA10), `situacoes_presentes` (para detectar exportação filtrada por um status, CA12),
  contadores (`anuncios_lidos`, `novos`, `com_mudanca`, `eventos`).
- Tentativas que falharam **não** entram aqui; ficam no `sync_log`. O selo lê as duas.

**`aa_anuncio`** — estado atual de cada anúncio já visto. PK `numero_anuncio` (bigint).
- Identificação: `placa`, `placa_norm` (mesma expressão do projeto), `anunciante` (texto bruto, sem o sufixo
  " (Goiania/GO)").
- Veículo: marca, modelo, versão, ano fab., km, cor.
- Situação: `situacao` (texto bruto) + `situacao_norm` (minúsculas). **Sem CHECK** — situação desconhecida entra e
  gera aviso (E7).
- Datas: `inclusao`, `inicio`, `validade` (timestamptz), `dias_no_auto_avaliar`.
- Valores (`numeric(12,2)`, null = ausente, CA7): `compra`, `minimo`, `compre_por`, `fipe`, `web`, `aav`,
  `maior_oferta`.
- Desempenho (só último valor): `qtd_ofertas`, `visualizacoes`, `lojas_que_visualizaram` (contagem, sem nomes).
- Controle: `primeira_coleta_id`, `ultima_coleta_id`, `visto_primeiro_em`, `visto_ultimo_em`, `hash_conteudo`.
- Índices: (`placa_norm`, `inclusao desc`, `numero_anuncio desc`) para "anúncio mais recente da placa";
  (`ultima_coleta_id`).
- **Fica fora:** participantes que visualizaram e razão social do comprador (2.3c).

**`aa_anuncio_evento`** — append-only (guardas de UPDATE/DELETE/TRUNCATE como na 057/060).
- `id`, `numero_anuncio`, `placa_norm`, `coleta_id`, `campo` (`situacao` | `minimo` | `compre_por` | `compra`),
  `antes` / `depois` (numeric) ou `antes_texto` / `depois_texto` (situação), `criado_em`.
- Primeira vez que o anúncio aparece: **não** gera evento (o próprio registro é o "novo").

**View `aa_placa_atual`** (`security_invoker = on`): anúncio mais recente por `placa_norm`
(`DISTINCT ON`), com `republicacoes` (contagem) e `visto_ultimo_em`. Facilita a tela e o cérebro.

**2.3c — `aa_anuncio_participante`** (só com a 059 em produção): `numero_anuncio`, `coleta_id`, nome do lojista,
cidade, e-mail, telefones, `razao_social_comprador` quando houver; deduplicado por (`numero_anuncio`, hash do lojista)
com `visto_primeiro_em` / `visto_ultimo_em`, para não multiplicar por 6 coletas/dia.

### 3.3 Caminho único de gravação

`aa_registrar_coleta(p_meta jsonb, p_anuncios jsonb)` — uma transação:
1. Se o par de sha256 é igual ao da última coleta → no-op, devolve "sem mudança" (CA15).
2. Insere `aa_coleta`.
3. Upsert em `aa_anuncio` **só quando `hash_conteudo` mudou** (evita reescrever ~1.600 linhas a cada 2 h).
4. **Mais recente vence (E11):** não aplica se o anúncio já tem `ultima_coleta` com `coletado_em` maior que o desta
   (upload manual de arquivo antigo não volta o estado para trás).
5. Gera `aa_anuncio_evento` set-based com `IS DISTINCT FROM` nos 4 campos.
6. Devolve o resumo (lidos, novos, com mudança, eventos). Com `p_simular = true` calcula e não grava: é o que a tela
   mostra **antes** de confirmar "Conferir e salvar" (CA17) e o que o `--dry-run` do robô usa.

Execução: `SECURITY DEFINER`, `search_path = ''`, `revoke execute ... from public` (regra da 051), `grant` para
`service_role` e `authenticated`, com checagem interna de admin (depois da 059: `auth_is_admin()`; antes: usuário
autenticado). Payload de ~1.600 anúncios é ~1 MB de JSON; a Dara confirma o limite do PostgREST ou fatia em lotes
dentro de uma coleta.

`coletado_em` do upload manual: carimbo de tempo do nome do arquivo quando der para ler; senão, a maior `Inclusão` do
arquivo. Mostrado no resumo antes de gravar.

### 3.4 RLS, grants e cérebro

| Tabela | Antes da 059 | Depois da 059 |
|---|---|---|
| `aa_coleta`, `aa_anuncio`, `aa_anuncio_evento`, view `aa_placa_atual` | `authenticated_all_access` de leitura (forma da 054); **escrita só pela RPC** | Leitura só admin (`auth_is_admin()`); vendedor lê 0 (CA18) |
| `aa_anuncio_participante` (2.3c) | **Não existe.** A migration aborta se `public.auth_is_admin()` não existir | Admin-only em tudo |

- **`anon`:** `revoke all` explícito nas tabelas novas (os default privileges do projeto concedem a `anon`).
- **Perfil "gestor" não existe** (058 só tem `admin` e `vendedor`). Contatos ficam admin-only; se surgir um gestor, é
  decisão nova na 058/059.
- **Cérebro (`cerebro_leitor`):** `SELECT` em `aa_coleta`, `aa_anuncio`, `aa_anuncio_evento` e na view (sem dado
  pessoal; igual à regra A7 da Mesa). **Nunca** em `aa_anuncio_participante` (CA42). Tabela nova já nasce sem grant
  para ele (051), então basta não conceder; a verificação A4 da 051 cobre a RPC.
- A Dara inclui as tabelas na lista admin-only da 059 (branch `feat/acesso-por-perfil`) e torna a 063 condicional nas
  duas ordens, como na 060 (seção 6 de `relatorios-salvos.md`).
- **Observação para a 2.3c:** o precedente `repasse_interessados` (016) usa `authenticated_all_access`, ou seja, hoje
  qualquer usuário autenticado lê contatos de interessados. Não copiar esse padrão; vale revisar aquela tabela na 059.

### 3.5 Volume e retenção

Base medida: 1.592 anúncios em 30 dias (~53 novos por dia), ~122 em oferta ao mesmo tempo, 5–6 coletas por dia.

| Tabela | Volume | Retenção |
|---|---|---|
| `aa_coleta` | ~2.200 linhas/ano | Indefinida (desprezível) |
| `aa_anuncio` | ~19.500 linhas/ano; ~150 linhas reescritas por coleta (novos + os em oferta, cujas visualizações mudam) | **Indefinida** (é o histórico pedido). Revisar se passar de 50 MB |
| `aa_anuncio_evento` | ~100 eventos/dia (situação) + poucos de preço → ~40.000/ano | Indefinida |
| Total 2.3b | **< 20 MB/ano** com índices, num banco de 101 MB (teto do plano free: 500 MB) | |
| `aa_anuncio_participante` (2.3c) | ~1.144 anúncios com participantes/30 dias, alguns lojistas cada; deduplicado | **90 dias** desde `visto_ultimo_em` (default da Q9), poda diária no `sync-nbs` junto da lixeira |

Reescrever só o que mudou (3.3, passo 3) é o que mantém o inchaço por UPDATE (dead tuples) baixo; autovacuum dá conta.

## 4. Como a tela lê os dados

```
                    ┌──────────────── upload .xls antigo ─────────────────┐
                    │  (caminho de hoje, intocado: parser 2.2 →            │
                    │   entradasDoParse → classificarConferencia)          │
                    └──────────────────────────────────────────────────────┘
  upload .xlsx novos ─► parser 2.3a ─┐
                                     ├─► AnuncioLido[] + MetaFonte ─► agruparPorPlaca ─► alertas (puros, "agora" como parâmetro)
  última coleta (banco) ─► adaptador ┘                               └─► entradasDosAnuncios (placas cujo anúncio
                           2.3b-1                                         mais recente está Em oferta)
                                                                          ─► classificarConferencia (sem mudança)
                                                                          ─► conferirContraOSistema (sem mudança)
```

- **Fonte ativa.** Ao abrir: se existe coleta gravada, a tela carrega a **última coleta** (CA13) com o selo
  "Última atualização: DD/MM HH:MM (automática | manual)". Soltar arquivo troca a fonte para "arquivo enviado agora"
  (só leitura, CA17 default "Só conferir"), com botão para voltar à última coleta. Sem coleta gravada: tela igual à de
  hoje.
- **Leitura (novo `src/lib/conferencia-auto-avaliar/coleta-queries.ts`, client, sessão do usuário, RLS):**
  1. Última `aa_coleta` + últimas linhas de `sync_log` com `fonte='auto_avaliar'` (selo e alerta de 2 falhas).
  2. `aa_anuncio` com `ultima_coleta_id` = a última coleta, **com `selectAll`** (são ~1.600 linhas; o PostgREST corta
     em 1.000).
  3. Adaptador puro `anunciosDoBanco(rows) → AnuncioLido[]`.
  4. Sob demanda, ao abrir o detalhe de uma placa: todos os anúncios da `placa_norm` + eventos (histórico além de 30
     dias, CA35).
  5. Placas cuja última aparição é anterior à última coleta: "fora da janela — última situação conhecida X em DD/MM"
     (CA16), nunca contadas como em oferta.
- **Classificação existente:** nenhuma função atual muda. A entrada nova é uma função nova (`entradasDosAnuncios`), do
  mesmo jeito que a 2.3a já precisa para os `.xlsx`. A CA8 (122 placas = *Veículos em Oferta*) é o teste que prova a
  equivalência, nas duas fontes.
- **Cruzamentos que não precisam de banco novo:** CA27/CA32 ("Fora de oferta e no estoque", "No estoque e não
  anunciado" da Loja Aeroporto, `cod_empresa = 2`, sem Preparação) e CA49 (Compra × `valor_aquisicao`, `custo_total`,
  `valor_compra_repasse`) leem `veiculos_atual`, `vendas` e `repasses` como hoje, na hora.
- **Selo:** verde = coleta dentro de 1 ciclo (2 h + margem de 20 min), contando só dentro da janela (a das 18:00 não
  amarela à noite); amarelo = atrasada; vermelho = última tentativa com erro, com o motivo do `sync_log`.
- **Mesmo horário nas duas pontas (CA31):** com o robô colhendo logo depois de VENDAS, as idades "estoque NBS" e
  "Auto Avaliar" ficam a minutos uma da outra; no upload manual o aviso continua.

## 5. Riscos

| # | Risco | Nível | Mitigação |
|---|---|---|---|
| A1 | Login do robô derruba a sessão do Marcos no navegador | ALTO | Teste A8 do spike decide antes de qualquer código; se derrubar, não automatizar com o usuário dele |
| A2 | Portal muda a API interna sem aviso | ALTO | Detecção em camadas (2.7); nada gravado; tela fica na última coleta boa; upload manual continua |
| A3 | Credencial pessoal no servidor compartilhado | ALTO | `.env.nbs-sync.local` com ACL do achado A1; nada em log/screenshot; usuário só de consulta (Q15); runbook de troca |
| A4 | Termos de uso do portal sobre acesso automatizado | MÉDIO | Marcos confere ou pergunta ao Auto Avaliar junto com o pedido do usuário de consulta. Robô só lê, no máximo 6 vezes por dia, 2 pedidos cada |
| A5 | Payload grande na RPC (~1 MB) | BAIXO | Dara valida o limite; plano B é lote dentro da mesma coleta |
| A6 | Oracle fora do ar impede a coleta (o `main` abre o Oracle antes) | BAIXO | Aceito na v1 (estoque também fica velho; selo mostra). `--somente-auto-avaliar` roda sem Oracle |
| A7 | Exportação "parcial" (portal devolve menos linhas) muda o universo da conferência | MÉDIO | Guarda de 50% (2.7); ausência nunca conclui (C4) |
| A8 | Dado pessoal vaza por caminho lateral (cérebro, export, log) | ALTO | Descarte na leitura até a 2.3c (CA9); tabela separada sem grant ao `cerebro_leitor`; teste de grep no parser |
| A9 | Parser da 2.3a feito só para o navegador | MÉDIO | Requisito C3 entregue ao Dex já na 2.3a; teste do parser roda em Node (já roda: `node --test`) |

## 6. Fatias

| Fatia | Entrega | Depende de | Pronto quando |
|---|---|---|---|
| **2.3a** (GO) | Parser Node+browser, `AnuncioLido`, pipeline puro, colunas, alertas, CA32, CA49, histórico 30 dias. **Sem banco** | — | Igual à story; mais: parser testado em Node (C3) |
| **2.3b-1** | Migration 063 (Dara), RPC, "Conferir e salvar" no upload, tela abre com a última coleta, selo | 2.3a; Dara | Upload manual salvo 2× = no-op; arquivo velho não regride; vendedor/`anon` = 0 linhas; histórico passa de 30 dias |
| **2.3b-2** | Bloco AUTO AVALIAR no `sync-nbs` (coletor escolhido pelo spike), flags, janela, runbook, deploy no servidor (Gage) | 2.3b-1; **spike + ADR 0002**; credencial no servidor | 2 ciclos seguidos na janela gravam coleta; falha simulada não derruba o sync e aparece no selo; fora da janela registra "pulado"; nenhum segredo em log |
| **2.3c** | `aa_anuncio_participante`, admin-only, poda de 90 dias | 059 em produção; Q9/Q14 | RLS testada com vendedor e `anon` = 0; sem grant ao cérebro |

A 2.3b-1 e o spike podem andar em paralelo: o upload manual já alimenta o banco enquanto o robô não existe.

## 7. Arquivos afetados

| Caminho | Mudança | Dono |
|---|---|---|
| `src/lib/auto-avaliar/anuncios/tipos.ts` (novo, 2.3a) | `AnuncioLido`, `MetaFonte` | Dex |
| `src/lib/parsers/auto-avaliar-anuncios-xlsx.ts` (novo, 2.3a) | Parser das duas exportações, sem DOM | Dex |
| `src/lib/auto-avaliar/anunciantes.ts` (novo) | Mapa Anunciante → Loja (C5) | Dex + Marcos |
| `src/lib/conferencia-auto-avaliar/*` | Funções novas (`entradasDosAnuncios`, alertas, agrupamento); `classificar.ts` e `queries.ts` **sem mudança de regra** | Dex |
| `src/lib/conferencia-auto-avaliar/coleta-queries.ts` (novo, 2.3b-1) | Leitura da última coleta, selo, detalhe | Dex |
| `src/components/conferencia-auto-avaliar/*` | Fonte ativa, selo, "Conferir e salvar" (com mockup aprovado) | Uma → Dex |
| `supabase/migrations/063_auto_avaliar_coleta.sql` (novo) | Seção 3 | Dara |
| `supabase/migrations/059_rls_por_perfil.sql` (branch acesso) | + tabelas `aa_*` na lista admin-only | Dara |
| `src/lib/auto-avaliar/coleta/{tipos,coletor-http,coletor-navegador}.ts` (novo, 2.3b-2) | Seção 2.2 | Dex |
| `scripts/sync-nbs/auto-avaliar.ts` (novo) + `index.ts` | Bloco, flags, `"auto_avaliar"` no tipo do `gravarSyncLog` | Dex |
| `docs/adr/0002-coleta-auto-avaliar.md` (novo) | Decisão final da coleta, com os achados do spike | Aria |
| `docs/SETUP.md` ou doc de operação | Variáveis novas, troca de senha, Playwright (se houver) | Dex/Gage |
| `package.json` | `playwright-core` **só** se o spike exigir | Dex |

## 8. Fora deste documento

Mockup da evolução da tela (Uma), regra antiga Vendido/Em estoque/Não encontrado (Q10, não muda), uso de "Compra" em
regra (depois da CA49), ações no portal (nunca: o robô só lê).

## 9. O que o Marcos precisa fazer / decidir

1. **Fazer o spike da seção 2.3** (uns 20 minutos, mais o teste de 2 h da sessão) e trazer as respostas A1–A9, B1–B3
   e o `.har` salvo no Desktop. Sem isso a 2.3b-2 (robô) não começa; a 2.3b-1 pode começar.
2. **Pedir ao Auto Avaliar um usuário só de consulta** (Q15) e, na mesma conversa, perguntar se acesso automatizado de
   leitura é permitido pelos termos. Se o teste A8 mostrar que um segundo login derruba o seu, isso deixa de ser
   opcional.
3. **Confirmar o mapa Anunciante → Loja:** `NAVESA - GO/MATRIZ` e `NAVESA - GO/GWM` correspondem a quais lojas do NBS
   (`cod_empresa`)? (Necessário para os cruzamentos por Loja, CA30.)
4. **No servidor, quando a 2.3b-2 for para o ar:** colocar `AUTO_AVALIAR_USUARIO` e `AUTO_AVALIAR_SENHA` no
   `.env.nbs-sync.local` e conferir que o `icacls` do achado A1 foi aplicado nesse arquivo. Ninguém mais digita a senha.
5. **Decidir o canal do alerta de falha** (Q11): só o selo vermelho na tela (padrão) ou também e-mail/cérebro.
6. **Confirmar o default do upload manual** (Q13): "Só conferir" (padrão, mantém o "nada é gravado" de hoje) ou
   "Conferir e salvar".
7. **Para a 2.3c:** retenção dos contatos (padrão: 90 dias) e finalidade (Q9/Q14). Até lá, contatos não são gravados.
