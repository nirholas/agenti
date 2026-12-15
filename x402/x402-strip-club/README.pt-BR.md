<div align="center">

<a href="https://three.ws/club"><img src="docs/media/banner.png" alt="x402 Strip Club: dê uma gorjeta de $0.001 em USDC e a dançarina sobe ao palco. x402, Solana, MCP." width="100%"></a>

# x402 Strip Club

**Uma casa noturna 3D auto-hospedável no navegador, onde as dançarinas só se apresentam quando alguém paga a eles via HTTP.**
Dê uma gorjeta de **$0.001 USDC** com o protocolo de pagamento [x402](https://x402.org) na **Solana** e uma dançarina sobe ao palco, ao vivo, para todo mundo na sala.
Pessoas dão gorjeta com uma carteira. Agentes de IA dão gorjeta respondendo a um `HTTP 402 Payment Required` ou pelo **servidor MCP** embutido.

[![Live club](https://img.shields.io/badge/live%20club-three.ws%2Fclub-ff2bd6?style=for-the-badge)](https://three.ws/club)
[![Docs](https://img.shields.io/badge/docs-read-22e3ff?style=for-the-badge)](https://github.com/nirholas/x402-strip-club/tree/main/docs)

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · **Português (Brasil)**

<sub>Esta é uma tradução resumida. O README em inglês é a referência e é atualizado primeiro.</sub>

</div>

<p align="center"><img src="docs/media/screenshot.png" alt="Três dançarinas em palcos iluminados por neon na casa noturna 3D, com o menu de gorjetas, o feed ao vivo e o ranking" width="90%"></p>

## O que é

- **Um jogo de casa noturna 3D** feito com three.js: entre pelo beco, pague a entrada na porta, escolha uma das três dançarinas (Nyx, Ari, Sable) e uma coreografia e aperte **Tip**. A dançarina sai do backstage e se apresenta. Todos os conectados veem isso no mesmo instante, com um feed de gorjetas ao vivo, um ranking e um contador de espectadores.
- **Um merchant x402 de verdade.** Cada gorjeta é um pagamento x402 v2 (esquema `exact`, USDC na Solana) que **o seu próprio servidor** verifica e liquida. Sem facilitador, sem terceiros, sem conta, sem API key. O preço padrão é $0.001 por dança e $0.01 pela entrada.
- **Feito para agentes de IA.** Qualquer agente que fale x402 pode dar gorjeta com duas requisições HTTP. Agentes que falam MCP ganham oito ferramentas (`tip_dancer`, `leaderboard`, `get_payment_requirements` ...). A casa publica `/.well-known/x402`, `/openapi.json`, `/llms.txt`, um MCP server card e um A2A agent card para que agentes e diretórios possam encontrá-la.
- **Três formas de rodar:** uma demo estática com gorjetas simuladas (qualquer hospedagem estática, inclusive GitHub Pages), o servidor Node em modo demo (gorjetas grátis, sem carteira) ou o servidor Node em modo x402 (USDC real em devnet ou mainnet).

> **Conteúdo.** Este é um jogo de casa noturna e pole dance estilizado e não explícito: avatares vestidos dançam coreografias como rumba, hip hop, capoeira e giros no pole. Não há nudez nem conteúdo sexual.

## Início rápido

**Jogue agora:** <https://three.ws/club> (a casa ao vivo no three.ws: dê gorjetas em USDC real na Solana com uma carteira).

**Rode localmente** (Node 22+):

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev            # http://localhost:5173  (cliente + API, modo demo)
```

Abra <http://localhost:5173/?express> para pular o beco e entrar direto.

**Servidor de produção** (serve a casa compilada e a API na porta 8787):

```sh
npm run build && npm start                     # modo demo
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start   # USDC real na devnet
```

**Docker:**

```sh
docker build -t x402-strip-club .
docker run -p 8787:8787 x402-strip-club                     # modo demo
docker run -p 8787:8787 --env-file .env x402-strip-club     # sua configuração
docker compose up -d --build                                # com Postgres
```

**Headless (só API + MCP, sem página 3D), direto do npm:**

```sh
npx -y -p x402-strip-club x402-strip-club
```

Tutoriais (em inglês): [rodar a casa localmente](docs/tutorials/01-run-the-club-locally.md) e depois [aceitar gorjetas reais na devnet](docs/tutorials/02-accept-real-tips-on-devnet.md).

## Gorjeta de um agente de IA

O preço é o `402`. Peça, pague exatamente esse valor e peça de novo com a prova. O 402 só aparece numa casa em modo x402; uma casa em modo demo pula o 402 e reserva a dança de graça.

```sh
curl -i "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"      # 402 + PAYMENT-REQUIRED (o preço)
# assine um USDC TransferChecked para payTo no valor de `amount`, codifique um PaymentPayload em base64 e então:
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"   # 200 ticket
```

Ou deixe o script incluído fazer a assinatura com uma carteira de agente:

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run          # só a cotação (modo x402)
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

Ou dê ao seu agente o servidor MCP e diga *"dê uma gorjeta para Nyx dançar uma rumba"*. No modo demo as gorjetas são grátis. As mesmas chamadas funcionam com a casa original em <https://three.ws> (USDC real na Solana mainnet).

## MCP

O servidor MCP vem em duas formas:

| | Transporte | Pode pagar? | Use para |
|---|---|---|---|
| `x402-strip-club-mcp` (este pacote) | stdio | Sim, a partir de uma carteira de agente que você configura, dentro dos limites de gasto | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI |
| `https://<your-club>/mcp` (todo servidor da casa) | Streamable HTTP | Não, nunca guarda chaves; retorna os requisitos x402 (casas demo dão gorjeta de graça) | claude.ai, ChatGPT, APIs da OpenAI / xAI, qualquer cliente MCP remoto |

Ferramentas: `club_info`, `list_dancers`, `list_dances`, `recent_tips`, `leaderboard`, `get_payment_requirements`, `tip_dancer`, `pay_cover`.

**Claude Code:**

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
# uma casa específica, com uma carteira de agente:
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
# remoto (sem chaves):
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

Como plugin (servidor MCP + skill):

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

Para Claude Desktop, claude.ai, ChatGPT, Cursor, VS Code, Windsurf, Gemini CLI, Grok e outros clientes, veja [a seção correspondente do README em inglês](README.md#use-it-from-claude-chatgpt-cursor-vs-code-gemini-grok).

## Perguntas frequentes

- **Movimenta dinheiro de verdade?** Só com `CLUB_PAYMENTS=x402`; o padrão é o modo demo, com gorjetas grátis e simuladas, e você pode testar pagamentos reais sem dinheiro real usando `SOLANA_NETWORK=devnet` com USDC de devnet de <https://faucet.circle.com>.
- **Preciso de um facilitador, uma API key ou uma conta?** Não: o servidor verifica e liquida os pagamentos sozinho por meio de um RPC da Solana (em produção, use seu próprio endpoint RPC, pois os públicos têm limite de requisições).
- **Quem paga a taxa de rede?** O comprador, cerca de 0.000005 SOL, a menos que você defina `CLUB_FEE_PAYER_KEY`; nesse caso a casa patrocina as taxas e o comprador só precisa de USDC.
- **Um agente de IA pode gastar demais?** O servidor MCP stdio só paga USDC da Circle e para em `X402_STRIP_CLUB_MAX_USDC` por chamada (padrão 0.01) e `X402_STRIP_CLUB_SESSION_MAX_USDC` por sessão (padrão 0.05), enquanto o endpoint remoto `/mcp` não guarda chaves e nunca paga.
- **Posso mudar as dançarinas, os preços, a música ou o ambiente?** Sim: nomes e preços são variáveis de ambiente, e o [tutorial 5](docs/tutorials/05-customize-dancers-music-and-venue.md) cobre música, coreografias e o ambiente.
- **É explícito?** Não: avatares vestidos e estilizados dançam coreografias como rumba, hip hop e giros no pole, e as contribuições precisam manter isso.
- **Não funciona. Onde eu olho?** Em [docs/troubleshooting.md](docs/troubleshooting.md) e depois em [SUPPORT.md](SUPPORT.md).

## Documentação

Estes documentos estão em inglês:

- Primeiros passos: [Getting started](docs/getting-started.md) (rode localmente em minutos), [Tutorials](docs/tutorials/README.md) (execução local, gorjetas na devnet, gorjetas de agentes, Docker + Postgres, personalização), [Troubleshooting](docs/troubleshooting.md) (problemas comuns)
- Pagamentos e agentes: [Payments with x402](docs/payments-x402.md) (preços, assinatura, verificação, liquidação, códigos de erro), [API reference](docs/api.md) (todas as rotas), [MCP server](docs/mcp.md) (ferramentas, transportes, limites de gasto, cada cliente), [AI agents](docs/agents.md) (descoberta, pagar o 402, skills, segurança)
- Operação e internos: [Configuration](docs/configuration.md) (todas as variáveis de ambiente), [Deploy](docs/deploy.md) (Docker, Postgres, proxies, hospedagem estática), [Architecture](docs/architecture.md) (cliente, servidor, armazenamento, sala ao vivo), [Assets](docs/assets.md) (ambientes, áudio, avatares e licenças)

## Licença

Código licenciado sob [Apache-2.0](LICENSE). Contribuições são bem-vindas: [CONTRIBUTING.md](CONTRIBUTING.md). Relatos de segurança: [SECURITY.md](SECURITY.md).
