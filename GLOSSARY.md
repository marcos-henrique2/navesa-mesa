# Mesa de Precificação de Seminovos (Navesa)

Sistema que substitui o Excel da mesa de precificação: acompanha o estoque de seminovos do grupo, calcula custos e margens, e decide e publica preços no varejo e no repasse via Auto Avaliar.

## Language

### Estoque

**Loja**:
A loja que é dona do veículo hoje. É o filtro padrão de qualquer relatório.
_Avoid_: empresa, unidade, filial

**Loja de origem**:
A **Loja** em que o veículo entrou no grupo. Só muda de nome se o carro for transferido; a **Loja** acompanha o dono atual.
_Avoid_: loja de entrada, loja de compra

**Pátio**:
O lugar físico onde o veículo está. Pode ser diferente da **Loja** dona.
_Avoid_: loja (quando o assunto é localização)

**Preparação**:
Situação do veículo que ainda não está pronto para venda. Veículo em **Preparação** nunca entra em relatório.
_Avoid_: oficina, em preparo

**Data de entrada**:
O dia em que o veículo entrou no estoque do grupo, e não o dia em que chegou à **Loja** atual.
_Avoid_: data de compra, data de cadastro

**Consignado**:
Veículo de terceiro que a **Loja** vende sem ser dona dele. Entra no estoque e nas vendas, mas fica fora de todas as margens.
_Avoid_: carro de terceiro, consignação

**Posição do estoque**:
O estoque como estava em uma data, por exemplo "Posição do estoque em 10/12".
_Avoid_: snapshot (em texto de tela), foto do estoque

**Cautelar**:
O laudo cautelar do veículo. Tem quatro resultados: Aprovada, Com restrição, Reprovada e Sem laudo.
_Avoid_: vistoria, laudo (sozinho)

**Dias em estoque**:
Os dias contados desde a **Data de entrada** até hoje. Para veículo vendido, conta até a data da venda.
_Avoid_: dias de pátio, idade, aging, giro

### Custos

**Valor avaliado**:
O valor dado ao veículo na avaliação feita no **Auto Avaliar** quando ele foi comprado ou recebido na troca.
_Avoid_: avaliação, valor de troca

**Ganhos indiretos**:
A soma de todos os créditos que reduzem o custo do veículo. O total tem que bater com o relatório "Custos de Veículos em Estoque" do NBS.
_Avoid_: Valoriza (para o total), bônus

**Valoriza**:
Só o crédito do programa Ford Valoriza / Top Dealer. É a diferença entre o valor de aquisição no NBS e o **Valor avaliado**. É uma parte dos **Ganhos indiretos**, e não o total deles.
_Avoid_: ganhos indiretos (para esta parte)

**Custo de entrada**:
O valor da nota fiscal de entrada menos os **Ganhos indiretos**.
_Avoid_: custo real, custo líquido

**Custo do repasse**:
O valor de compra mais os gastos lançados no veículo, usado para avaliar um **Repasse**.
_Avoid_: custo real, custo total

**Floor Plan**:
O custo financeiro de manter o veículo financiado no estoque.
_Avoid_: forplan, juros de estoque

### Vendas

**Vendedor**:
A pessoa que fez a venda. É quem conta para o perfil vendedor e para os rankings.
_Avoid_: vendedor que recebeu

**Recebedor**:
A pessoa que aparece como "Vendedor que Recebeu" no relatório de vendas do NBS. Nunca é chamado de **Vendedor**.
_Avoid_: vendedor, vendedor que recebeu

### Margens

Na tela, nunca se escreve só "margem": sempre uma das três abaixo.

**Margem NBS**:
A margem exatamente como o NBS apresenta no relatório de custos dos vendidos.
_Avoid_: margem oficial, margem

**Margem gerencial**:
A margem da venda calculada sobre o **Custo de entrada**, ou seja, já considerando os **Ganhos indiretos**.
_Avoid_: margem real, margem

**Margem do repasse**:
O valor recebido no **Repasse** menos o **Custo do repasse**.
_Avoid_: margem, resultado do repasse

### Auto Avaliar e repasse

**Auto Avaliar**:
A plataforma onde os veículos são anunciados para **Lojistas**, por compra direta ou por leilão.
_Avoid_: AA (em texto de tela), plataforma

**Repasse**:
O processo de vender um veículo a **Lojistas** pelo **Auto Avaliar** em vez de vendê-lo no varejo.
_Avoid_: canal (para o processo), atacado

**Destino**:
O resultado da classificação de um veículo: **Show Room** ou **Repasse**.
_Avoid_: repasse (para o resultado da classificação), canal, classe

Um veículo com **Cautelar** Com restrição ou Reprovada recebe desconto no preço do **Repasse**.

**Show Room**:
O **Destino** de varejo, em que o veículo fica para venda ao consumidor final.
_Avoid_: varejo (como destino), loja

**Compre por**:
O preço de compra direta no **Auto Avaliar**. Quem paga esse valor leva o carro, e o anúncio se encerra.
_Avoid_: preço de venda, preço fixo

**Publicado no Auto Avaliar**:
O veículo que alguém anunciou manualmente no **Auto Avaliar**. "Já subi" é só o texto do botão que marca isso.
_Avoid_: já subi (como termo), no ar, anunciado

**Sumido**:
O veículo que estava **Publicado no Auto Avaliar** e saiu do arquivo sem registro de venda. Um **Sumido** nunca é apagado sozinho nem em lote: só fica sinalizado para conferência.
_Avoid_: removido, excluído, deletado

**Mínimo**:
O piso do leilão de 24h no **Auto Avaliar**. Só existe no **Auto Avaliar**.
_Avoid_: piso, preço mínimo (fora do Auto Avaliar)

**Anúncio**:
Uma publicação do veículo no **Auto Avaliar**, com número do portal. O mesmo veículo tem vários.
_Avoid_: avaliação (o portal chama a coluna de "ID da Avaliação"), oferta (para o anúncio)

**Republicação**:
Um **Anúncio** novo do mesmo veículo depois do anterior.
_Avoid_: renovação

**Situação no Auto Avaliar**:
A situação do **Anúncio** mais recente da placa: Em oferta, Esperando aprovação, Pendente, Inativo, Suspenso ou Vendido.
_Avoid_: status (sozinho)

**Fora de oferta**:
O veículo cujo **Anúncio** mais recente está Suspenso ou Inativo há mais que a carência (2 dias úteis). Não é **Sumido**.
_Avoid_: sumido, removido

**Dias no Auto Avaliar**:
A coluna "Dias em Estoque" do portal. Não é o **Dias em estoque** do NBS.
_Avoid_: dias em estoque (para este número)

**Coleta**:
Uma leitura das duas exportações do **Auto Avaliar** (Listagem de Anúncios e Resultados Gerenciais), automática ou por upload, com data e hora.
_Avoid_: importação, sincronização

**Não anunciado**:
O veículo no estoque da **Loja**, fora de **Preparação**, sem nenhum **Anúncio** na janela da exportação. Não é **Fora de oferta** (que teve anúncio e saiu) nem **Sumido**.
_Avoid_: sem anúncio, fora do ar

**Piso de varejo**:
O menor preço aceitável para vender o veículo no varejo.
_Avoid_: mínimo, preço mínimo

**Lojista**:
O comprador com mais de 2 compras nos últimos 12 meses. Não é o mesmo que pessoa jurídica: existe PJ que não é **Lojista**, e **Lojista** que compra como PF.
_Avoid_: PJ, revendedor, revenda
