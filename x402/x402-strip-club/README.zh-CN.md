<div align="center">

<a href="https://three.ws/club"><img src="docs/media/banner.png" alt="x402 Strip Club：用 USDC 打赏 $0.001，舞者就会登台。x402、Solana、MCP。" width="100%"></a>

# x402 Strip Club

**一个可自托管、在浏览器中运行的 3D 夜店：只有当有人通过 HTTP 付款时，舞者才会表演。**
使用 [x402](https://x402.org) 支付协议在 **Solana** 上打赏 **$0.001 USDC**，舞者就会登台，房间里的所有人都能实时看到。
人类用钱包打赏。AI 智能体通过响应 `HTTP 402 Payment Required` 打赏，或使用内置的 **MCP 服务器**。

[![Live club](https://img.shields.io/badge/live%20club-three.ws%2Fclub-ff2bd6?style=for-the-badge)](https://three.ws/club)
[![Docs](https://img.shields.io/badge/docs-read-22e3ff?style=for-the-badge)](https://github.com/nirholas/x402-strip-club/tree/main/docs)

[English](README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md)

<sub>本文是精简版翻译。以英文 README 为准，英文版会最先更新。</sub>

</div>

<p align="center"><img src="docs/media/screenshot.png" alt="3D 夜店中三位舞者站在霓虹灯舞台上，旁边是打赏菜单、实时动态和排行榜" width="90%"></p>

## 这是什么

- **一款 3D 夜店游戏**，基于 three.js 构建：从小巷走进来，在门口支付入场费，从三位舞者（Nyx、Ari、Sable）中选一位并选一套舞蹈，然后按下 **Tip**。舞者从后台走出来开始表演。所有在线用户会在同一时刻看到，还有实时打赏动态、排行榜和观众人数。
- **真正的 x402 商户。** 每笔打赏都是一次 x402 v2 支付（`exact` 方案，Solana 上的 USDC），由**你自己的服务器**验证并结算。无需 facilitator、第三方、账户或 API 密钥。默认价格为每支舞 $0.001，入场费 $0.01。
- **为 AI 智能体而生。** 任何支持 x402 的智能体只需两次 HTTP 请求即可打赏。支持 MCP 的智能体可以使用八个工具（`tip_dancer`、`leaderboard`、`get_payment_requirements` ...）。夜店会发布 `/.well-known/x402`、`/openapi.json`、`/llms.txt`、MCP server card 和 A2A agent card，方便智能体和目录发现它。
- **三种运行方式：** 使用模拟打赏的静态演示（任何静态托管均可，包括 GitHub Pages）；演示模式下的 Node 服务器（免费打赏，无需钱包）；x402 模式下的 Node 服务器（在 devnet 或 mainnet 上使用真实 USDC）。

> **内容说明。** 这是一款风格化、非露骨的夜店与钢管舞游戏：穿着衣服的虚拟形象表演伦巴、嘻哈、卡波耶拉和钢管旋转等舞蹈。没有裸露，也没有任何性内容。

## 快速开始

**立即体验：** <https://three.ws/club>（three.ws 上的在线夜店：用钱包在 Solana 上打赏真实 USDC）。

**本地运行**（Node 22+）：

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev            # http://localhost:5173（客户端 + API，演示模式）
```

打开 <http://localhost:5173/?express> 可跳过小巷，直接进入店内。

**生产服务器**（在 8787 端口提供构建好的夜店和 API）：

```sh
npm run build && npm start                     # 演示模式
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start   # devnet 上的真实 USDC
```

**Docker：**

```sh
docker build -t x402-strip-club .
docker run -p 8787:8787 x402-strip-club                     # 演示模式
docker run -p 8787:8787 --env-file .env x402-strip-club     # 你的配置
docker compose up -d --build                                # 搭配 Postgres
```

**无界面模式（仅 API + MCP，无 3D 页面），直接从 npm 运行：**

```sh
npx -y -p x402-strip-club x402-strip-club
```

教程（英文）：[在本地运行夜店](docs/tutorials/01-run-the-club-locally.md)，然后[在 devnet 上接收真实打赏](docs/tutorials/02-accept-real-tips-on-devnet.md)。

## 让 AI 智能体打赏

价格就是那个 `402`。先请求，按该金额精确付款，再带上支付凭证重新请求。402 只会出现在 x402 模式的夜店中；演示模式的夜店会跳过 402，免费预订舞蹈。

```sh
curl -i "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"      # 402 + PAYMENT-REQUIRED（价格）
# 签署一笔向 payTo 转账 `amount` 的 USDC TransferChecked，将 PaymentPayload 做 base64 编码，然后：
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"   # 200 票据
```

或者让自带的脚本用智能体钱包完成签名：

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run          # 仅报价（x402 模式）
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

也可以把 MCP 服务器交给你的智能体，然后说 *"给 Nyx 打赏一支伦巴"*。演示模式下打赏免费。同样的调用也适用于 <https://three.ws> 上的原版夜店（Solana mainnet 上的真实 USDC）。

## MCP

MCP 服务器有两种形式：

| | 传输方式 | 能否付款？ | 适用于 |
|---|---|---|---|
| `x402-strip-club-mcp`（本包） | stdio | 可以，使用你配置的智能体钱包，受支出上限约束 | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI |
| `https://<your-club>/mcp`（每个夜店服务器都有） | Streamable HTTP | 不能，从不持有密钥；返回 x402 支付要求（演示夜店可免费打赏） | claude.ai, ChatGPT, OpenAI / xAI API, 任何远程 MCP 客户端 |

工具：`club_info`、`list_dancers`、`list_dances`、`recent_tips`、`leaderboard`、`get_payment_requirements`、`tip_dancer`、`pay_cover`。

**Claude Code：**

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
# 指定夜店，并使用智能体钱包：
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
# 远程（不持有密钥）：
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

作为插件安装（MCP 服务器 + skill）：

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

Claude Desktop、claude.ai、ChatGPT、Cursor、VS Code、Windsurf、Gemini CLI、Grok 等其他客户端的配置方法，请参阅[英文 README 的对应章节](README.md#use-it-from-claude-chatgpt-cursor-vs-code-gemini-grok)。

## 常见问题

- **会动用真实资金吗？** 只有设置 `CLUB_PAYMENTS=x402` 时才会；默认的演示模式下打赏是免费的模拟操作，可用 `SOLANA_NETWORK=devnet` 加上 <https://faucet.circle.com> 的 devnet USDC 测试真实支付流程。
- **需要 facilitator、API 密钥或账户吗？** 不需要：服务器通过 Solana RPC 自行验证并结算支付（生产环境请使用自己的 RPC 端点，公共端点有速率限制）。
- **谁支付网络手续费？** 由买家支付，约 0.000005 SOL；如果设置了 `CLUB_FEE_PAYER_KEY`，则由夜店代付，买家只需持有 USDC。
- **AI 智能体会超额支出吗？** stdio MCP 服务器只支付 Circle USDC，单次调用以 `X402_STRIP_CLUB_MAX_USDC`（默认 0.01）、单个会话以 `X402_STRIP_CLUB_SESSION_MAX_USDC`（默认 0.05）为上限，而远程 `/mcp` 端点不持有密钥、从不付款。
- **可以更换舞者、价格、音乐或场景吗？** 可以：名称和价格是环境变量，音乐、舞蹈和场景的修改见[教程 5](docs/tutorials/05-customize-dancers-music-and-venue.md)。
- **内容露骨吗？** 不露骨：穿着衣服的风格化虚拟形象表演伦巴、嘻哈和钢管旋转等舞蹈，所有贡献也必须保持这一点。
- **运行不起来，该看哪里？** 先看 [docs/troubleshooting.md](docs/troubleshooting.md)，再看 [SUPPORT.md](SUPPORT.md)。

## 文档

以下文档均为英文：

- 入门：[Getting started](docs/getting-started.md)（几分钟内在本地运行）、[Tutorials](docs/tutorials/README.md)（本地运行、devnet 打赏、智能体打赏、Docker + Postgres、自定义）、[Troubleshooting](docs/troubleshooting.md)（常见问题排查）
- 支付与智能体：[Payments with x402](docs/payments-x402.md)（定价、签名、验证、结算、错误码）、[API reference](docs/api.md)（所有路由）、[MCP server](docs/mcp.md)（工具、传输方式、支出上限、各客户端）、[AI agents](docs/agents.md)（发现、支付 402、skill、安全）
- 运维与内部结构：[Configuration](docs/configuration.md)（所有环境变量）、[Deploy](docs/deploy.md)（Docker、Postgres、反向代理、静态托管）、[Architecture](docs/architecture.md)（客户端、服务器、存储、实时房间）、[Assets](docs/assets.md)（场景、音频、虚拟形象及其许可证）

## 许可证

代码采用 [Apache-2.0](LICENSE) 许可证。欢迎贡献：[CONTRIBUTING.md](CONTRIBUTING.md)。安全问题报告：[SECURITY.md](SECURITY.md)。
