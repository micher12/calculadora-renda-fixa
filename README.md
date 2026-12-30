# Aporte — comparador de renda fixa

Calculadora que compara **CDB pós-fixado (% do CDI)**, **prefixado** e **IPCA+**, cada um com taxa e vencimento próprios, com dados ao vivo do Banco Central.

## Como usar

Abra `index.html` no navegador (duplo clique). Não precisa de servidor nem instalação.

- Edite taxas e vencimentos dos três produtos clicando nos números de cada cartão (vencimento de 1 a 40 anos, aceita fração).
- Ajuste valor investido e a tributação (IR regressivo ligado/desligado e opção "isento" por produto).
- Escolha como projetar CDI e IPCA: **Focus** (medianas do boletim), **constante** (CDI/IPCA de hoje) ou **manual**.
- O botão **Atualizar BCB** refaz a consulta. Sem internet, a página usa o snapshot local de 30/12/2026 e avisa no painel de projeção.

## O que a página mostra

- **Veredito**: produto vencedor no cenário pelo **retorno real líquido ao ano** (normaliza prazos diferentes), valor líquido no vencimento do vencedor, taxa líquida a.a., retorno acima do IPCA e margem real sobre o 2º lugar.
- **Cartões dos produtos**: valor líquido no vencimento de cada um, taxa bruta, líquida, real e IR retido.
- **Projeção ano a ano**: Selic (Focus), CDI, IPCA, taxa bruta do CDB e taxa nominal do IPCA+ até o maior vencimento informado.
- **Réguas de equilíbrio**: a taxa média constante de IPCA ou CDI (cenário uniforme) que iguala o retorno real líquido anualizado dos dois produtos, cada um no seu vencimento e com a tributação do cenário —
  - IPCA+ × prefixado: IPCA de equilíbrio = (1 + prefixado) / (1 + IPCA+) − 1 quando prazos e IR são iguais; com prazos diferentes, resolve a equação líquida (o IR incide sobre o ganho nominal).
  - CDB pós × prefixado: CDI de equilíbrio = taxa fixa / (% do CDI) quando prazos e IR são iguais; no geral, o CDI médio que iguala os líquidos anuais.
  - IPCA+ × CDB pós: IPCA de equilíbrio dado o CDI do cenário e o vencimento de cada um.

## Dados (APIs públicas do BCB)

| Dado | Fonte |
| --- | --- |
| Selic meta | SGS 432 |
| CDI anualizado | SGS 4389 |
| IPCA 12 meses | SGS 13522 |
| Focus — Selic e IPCA (mediana anual, `baseCalculo = 0`) | Olinda / ExpectativasMercadoAnuais |

As APIs do BCB liberam CORS (`Access-Control-Allow-Origin: *`), por isso a página funciona direto de `file://`. Se a rede bloquear ou a API mudar, os valores do snapshot em `app.js` (`FALLBACK`) entram no lugar.

## Premissas do cálculo

- **CDI (Focus)**: a Selic parte da meta atual e segue as medianas Focus de fim de ano (interpolação linear); CDI = Selic − spread atual (Selic − CDI). Depois do último ano do Focus, repete-se a última mediana.
- **IPCA (Focus)**: mediana de cada ano; depois do último ano, repete-se a última. Ano 1 = ano seguinte ao boletim.
- **CDB pós**: `(CDI do ano × % do CDI)` composto ano a ano até o vencimento dele (anos fracionários proporcionais).
- **Prefixado**: taxa fixa composta pelo próprio vencimento.
- **IPCA+**: `(1 + taxa real) × (1 + IPCA) − 1` ao ano, até o próprio vencimento.
- **IR regressivo** sobre o rendimento nominal, com a alíquota do vencimento de cada produto: 22,5% até 180 dias; 20% até 360; 17,5% até 720; 15% acima de 720. IOF não se aplica (prazo mínimo de 1 ano).
- **Retorno acima do IPCA**: taxa líquida de cada produto descontada a inflação média do cenário no prazo dele (Fisher). O ranking usa esse retorno real líquido ao ano.
- As réguas de equilíbrio igualam o retorno real líquido anualizado dos dois produtos, cada um no seu vencimento, com a tributação do cenário.

Não entram no modelo: risco de crédito, liquidez, cobertura do FGC, marcação a mercado (prefixado/IPCA+ pressupõem carregar até o vencimento) e reinvestimento. Ferramenta educativa — não é recomendação de investimento.

## Arquivos

- `index.html` — estrutura da página
- `styles.css` — estilos
- `app.js` — coleta no BCB, cálculo e renderização
