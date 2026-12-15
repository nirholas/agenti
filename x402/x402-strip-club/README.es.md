<div align="center">

<a href="https://three.ws/club"><img src="docs/media/banner.png" alt="x402 Strip Club: da una propina de $0.001 en USDC y la bailarina sale al escenario. x402, Solana, MCP." width="100%"></a>

# x402 Strip Club

**Un club nocturno 3D autoalojable en el navegador, donde las bailarinas solo actúan cuando alguien les paga por HTTP.**
Da una propina de **$0.001 USDC** con el protocolo de pagos [x402](https://x402.org) en **Solana** y una bailarina sale al escenario, en vivo, para todos los que están en la sala.
Las personas dan propina con una wallet. Los agentes de IA dan propina respondiendo a un `HTTP 402 Payment Required` o a través del **servidor MCP** integrado.

[![Live club](https://img.shields.io/badge/live%20club-three.ws%2Fclub-ff2bd6?style=for-the-badge)](https://three.ws/club)
[![Docs](https://img.shields.io/badge/docs-read-22e3ff?style=for-the-badge)](https://github.com/nirholas/x402-strip-club/tree/main/docs)

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español** · [Português (Brasil)](README.pt-BR.md)

<sub>Esta es una traducción resumida. El README en inglés es la referencia y se actualiza primero.</sub>

</div>

<p align="center"><img src="docs/media/screenshot.png" alt="Tres bailarinas en escenarios iluminados con neón en el club 3D, con el menú de propinas, el feed en vivo y la clasificación" width="90%"></p>

## Qué es

- **Un juego de club nocturno 3D** hecho con three.js: entra desde el callejón, paga la entrada en la puerta, elige a una de las tres bailarinas (Nyx, Ari, Sable) y una rutina, y pulsa **Tip**. La bailarina sale del backstage y actúa. Todos los conectados lo ven en el mismo momento, con un feed de propinas en vivo, una clasificación y un contador de espectadores.
- **Un comercio x402 real.** Cada propina es un pago x402 v2 (esquema `exact`, USDC en Solana) que **tu propio servidor** verifica y liquida. Sin facilitador, sin terceros, sin cuenta, sin API key. El precio por defecto es $0.001 por baile y $0.01 por la entrada.
- **Pensado para agentes de IA.** Cualquier agente que hable x402 puede dar propina con dos peticiones HTTP. Los agentes que hablan MCP tienen ocho herramientas (`tip_dancer`, `leaderboard`, `get_payment_requirements` ...). El club publica `/.well-known/x402`, `/openapi.json`, `/llms.txt`, una MCP server card y una A2A agent card para que agentes y directorios puedan encontrarlo.
- **Tres formas de ejecutarlo:** una demo estática con propinas simuladas (cualquier hosting estático, GitHub Pages incluido), el servidor Node en modo demo (propinas gratis, sin wallet) o el servidor Node en modo x402 (USDC real en devnet o mainnet).

> **Contenido.** Es un juego de club nocturno y pole dance estilizado y no explícito: avatares vestidos bailan rutinas como rumba, hip hop, capoeira y giros en barra. No hay desnudos ni contenido sexual.

## Inicio rápido

**Juega ya:** <https://three.ws/club> (el club en vivo en three.ws: da propinas en USDC real en Solana con una wallet).

**Ejecútalo en local** (Node 22+):

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev            # http://localhost:5173  (cliente + API, modo demo)
```

Abre <http://localhost:5173/?express> para saltarte el callejón y entrar directamente.

**Servidor de producción** (sirve el club compilado y la API en el puerto 8787):

```sh
npm run build && npm start                     # modo demo
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start   # USDC real en devnet
```

**Docker:**

```sh
docker build -t x402-strip-club .
docker run -p 8787:8787 x402-strip-club                     # modo demo
docker run -p 8787:8787 --env-file .env x402-strip-club     # tu configuración
docker compose up -d --build                                # con Postgres
```

**Headless (solo API + MCP, sin página 3D), directamente desde npm:**

```sh
npx -y -p x402-strip-club x402-strip-club
```

Tutoriales (en inglés): [ejecutar el club en local](docs/tutorials/01-run-the-club-locally.md) y después [aceptar propinas reales en devnet](docs/tutorials/02-accept-real-tips-on-devnet.md).

## Propina desde un agente de IA

El precio es el `402`. Pide, paga exactamente esa cantidad y vuelve a pedir con la prueba. El 402 solo aparece en un club en modo x402; un club en modo demo se salta el 402 y reserva el baile gratis.

```sh
curl -i "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"      # 402 + PAYMENT-REQUIRED (el precio)
# firma un USDC TransferChecked a payTo por `amount`, codifica en base64 un PaymentPayload y luego:
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"   # 200 ticket
```

O deja que el script incluido firme con una wallet de agente:

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run          # solo cotización (modo x402)
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

O dale a tu agente el servidor MCP y dile *"dale una propina a Nyx por una rumba"*. En modo demo las propinas son gratis. Las mismas llamadas funcionan contra el club original en <https://three.ws> (USDC real en Solana mainnet).

## MCP

El servidor MCP viene en dos formas:

| | Transporte | ¿Puede pagar? | Úsalo para |
|---|---|---|---|
| `x402-strip-club-mcp` (este paquete) | stdio | Sí, desde una wallet de agente que tú configuras, dentro de los límites de gasto | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI |
| `https://<your-club>/mcp` (todo servidor del club) | Streamable HTTP | No, nunca guarda claves; devuelve los requisitos x402 (los clubs demo dan propinas gratis) | claude.ai, ChatGPT, APIs de OpenAI / xAI, cualquier cliente MCP remoto |

Herramientas: `club_info`, `list_dancers`, `list_dances`, `recent_tips`, `leaderboard`, `get_payment_requirements`, `tip_dancer`, `pay_cover`.

**Claude Code:**

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
# un club concreto, con una wallet de agente:
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
# remoto (sin claves):
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

Como plugin (servidor MCP + skill):

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

Para Claude Desktop, claude.ai, ChatGPT, Cursor, VS Code, Windsurf, Gemini CLI, Grok y otros clientes, consulta [la sección correspondiente del README en inglés](README.md#use-it-from-claude-chatgpt-cursor-vs-code-gemini-grok).

## Preguntas frecuentes

- **¿Mueve dinero real?** Solo con `CLUB_PAYMENTS=x402`; por defecto está en modo demo, con propinas gratis y simuladas, y puedes probar pagos reales sin dinero real usando `SOLANA_NETWORK=devnet` con USDC de devnet de <https://faucet.circle.com>.
- **¿Necesito un facilitador, una API key o una cuenta?** No: el servidor verifica y liquida los pagos por sí mismo a través de un RPC de Solana (en producción usa tu propio endpoint RPC, porque los públicos tienen límite de peticiones).
- **¿Quién paga la comisión de red?** El comprador, unos 0.000005 SOL, salvo que configures `CLUB_FEE_PAYER_KEY`; entonces el club patrocina las comisiones y el comprador solo necesita USDC.
- **¿Puede un agente de IA gastar de más?** El servidor MCP stdio solo paga USDC de Circle y se detiene en `X402_STRIP_CLUB_MAX_USDC` por llamada (0.01 por defecto) y `X402_STRIP_CLUB_SESSION_MAX_USDC` por sesión (0.05 por defecto), mientras que el endpoint remoto `/mcp` no guarda claves y nunca paga.
- **¿Puedo cambiar las bailarinas, los precios, la música o el local?** Sí: los nombres y los precios son variables de entorno, y el [tutorial 5](docs/tutorials/05-customize-dancers-music-and-venue.md) cubre la música, las rutinas y el local.
- **¿Es explícito?** No: avatares vestidos y estilizados bailan rutinas como rumba, hip hop y giros en barra, y las contribuciones deben mantenerlo así.
- **No funciona. ¿Dónde miro?** En [docs/troubleshooting.md](docs/troubleshooting.md) y después en [SUPPORT.md](SUPPORT.md).

## Documentación

Estos documentos están en inglés:

- Primeros pasos: [Getting started](docs/getting-started.md) (ejecútalo en local en minutos), [Tutorials](docs/tutorials/README.md) (ejecución local, propinas en devnet, propinas de agentes, Docker + Postgres, personalización), [Troubleshooting](docs/troubleshooting.md) (problemas comunes)
- Pagos y agentes: [Payments with x402](docs/payments-x402.md) (precios, firma, verificación, liquidación, códigos de error), [API reference](docs/api.md) (todas las rutas), [MCP server](docs/mcp.md) (herramientas, transportes, límites de gasto, cada cliente), [AI agents](docs/agents.md) (descubrimiento, pagar el 402, skills, seguridad)
- Operación e internos: [Configuration](docs/configuration.md) (todas las variables de entorno), [Deploy](docs/deploy.md) (Docker, Postgres, proxies, hosting estático), [Architecture](docs/architecture.md) (cliente, servidor, almacenamiento, sala en vivo), [Assets](docs/assets.md) (locales, audio, avatares y licencias)

## Licencia

Código bajo licencia [Apache-2.0](LICENSE). Las contribuciones son bienvenidas: [CONTRIBUTING.md](CONTRIBUTING.md). Reportes de seguridad: [SECURITY.md](SECURITY.md).
