<div align="center">

<a href="https://three.ws/club"><img src="docs/media/banner.png" alt="x402 Strip Club: USDC로 $0.001 팁을 보내면 댄서가 무대에 오릅니다. x402, Solana, MCP." width="100%"></a>

# x402 Strip Club

**브라우저에서 실행되는 셀프 호스팅 가능한 3D 나이트클럽. 누군가 HTTP로 돈을 낼 때만 댄서가 공연합니다.**
[x402](https://x402.org) 결제 프로토콜로 **Solana**에서 **$0.001 USDC**를 팁으로 보내면, 댄서가 무대에 올라 방에 있는 모두에게 라이브로 공연합니다.
사람은 지갑으로 팁을 보냅니다. AI 에이전트는 `HTTP 402 Payment Required`에 응답하거나 내장 **MCP 서버**를 통해 팁을 보냅니다.

[![Live club](https://img.shields.io/badge/live%20club-three.ws%2Fclub-ff2bd6?style=for-the-badge)](https://three.ws/club)
[![Docs](https://img.shields.io/badge/docs-read-22e3ff?style=for-the-badge)](https://github.com/nirholas/x402-strip-club/tree/main/docs)

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md)

<sub>이 문서는 요약 번역본입니다. 영어 README가 기준 문서이며 항상 먼저 업데이트됩니다.</sub>

</div>

<p align="center"><img src="docs/media/screenshot.png" alt="3D 클럽의 네온 조명 무대 위에 선 세 명의 댄서와 팁 메뉴, 라이브 피드, 리더보드" width="90%"></p>

## 소개

- **three.js로 만든 3D 나이트클럽 게임**: 골목에서 걸어 들어와 입구에서 입장료를 내고, 세 명의 댄서(Nyx, Ari, Sable) 중 한 명과 루틴을 골라 **Tip**을 누릅니다. 댄서가 백스테이지에서 나와 공연합니다. 접속한 모두가 같은 순간에 이를 보며, 라이브 팁 피드, 리더보드, 시청자 수도 함께 표시됩니다.
- **실제 x402 가맹점.** 모든 팁은 x402 v2 결제(`exact` 스킴, Solana의 USDC)이며, **직접 운영하는 서버**가 검증하고 정산합니다. facilitator, 제3자, 계정, API 키가 전혀 필요 없습니다. 기본 가격은 댄스 1회 $0.001, 입장료 $0.01입니다.
- **AI 에이전트를 위해 설계.** x402를 지원하는 에이전트는 HTTP 요청 두 번으로 팁을 보낼 수 있습니다. MCP를 지원하는 에이전트는 8개의 도구(`tip_dancer`, `leaderboard`, `get_payment_requirements` ...)를 사용할 수 있습니다. 클럽은 `/.well-known/x402`, `/openapi.json`, `/llms.txt`, MCP server card, A2A agent card를 게시하므로 에이전트와 디렉터리가 클럽을 찾을 수 있습니다.
- **세 가지 실행 방식:** 팁을 시뮬레이션하는 정적 데모(GitHub Pages를 포함한 모든 정적 호스팅), 데모 모드의 Node 서버(무료 팁, 지갑 불필요), x402 모드의 Node 서버(devnet 또는 mainnet에서 실제 USDC).

> **콘텐츠 안내.** 이 게임은 양식화된 비선정적 나이트클럽 및 폴댄스 게임입니다. 옷을 입은 아바타가 룸바, 힙합, 카포에이라, 폴 스핀 같은 루틴을 춥니다. 노출이나 성적인 콘텐츠는 전혀 없습니다.

## 빠른 시작

**지금 플레이:** <https://three.ws/club> (three.ws의 라이브 클럽: 지갑으로 Solana에서 실제 USDC 팁을 보낼 수 있습니다).

**로컬에서 실행** (Node 22+):

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev            # http://localhost:5173  (클라이언트 + API, 데모 모드)
```

<http://localhost:5173/?express>를 열면 골목을 건너뛰고 바로 클럽 안으로 들어갑니다.

**프로덕션 서버** (빌드된 클럽과 API를 포트 8787에서 제공):

```sh
npm run build && npm start                     # 데모 모드
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start   # devnet에서 실제 USDC
```

**Docker:**

```sh
docker build -t x402-strip-club .
docker run -p 8787:8787 x402-strip-club                     # 데모 모드
docker run -p 8787:8787 --env-file .env x402-strip-club     # 사용자 설정
docker compose up -d --build                                # Postgres 포함
```

**헤드리스 (API + MCP만, 3D 페이지 없음), npm에서 바로 실행:**

```sh
npx -y -p x402-strip-club x402-strip-club
```

튜토리얼(영어): [클럽을 로컬에서 실행하기](docs/tutorials/01-run-the-club-locally.md), 그다음 [devnet에서 실제 팁 받기](docs/tutorials/02-accept-real-tips-on-devnet.md).

## AI 에이전트로 팁 보내기

가격은 `402`가 알려 줍니다. 요청하고, 정확히 그 금액을 지불한 뒤, 증명을 담아 다시 요청합니다. 402는 x402 모드의 클럽에서만 나타나며, 데모 클럽은 402를 건너뛰고 댄스를 무료로 예약합니다.

```sh
curl -i "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"      # 402 + PAYMENT-REQUIRED (가격)
# payTo로 `amount`만큼 보내는 USDC TransferChecked 하나에 서명하고, PaymentPayload를 base64로 인코딩한 뒤:
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"   # 200 티켓
```

또는 번들된 스크립트가 에이전트 지갑으로 서명하게 할 수 있습니다:

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run          # 견적만 (x402 모드)
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

아니면 에이전트에 MCP 서버를 연결하고 *"Nyx에게 룸바 팁 보내 줘"*라고 말하면 됩니다. 데모 모드에서는 팁이 무료입니다. 같은 호출은 <https://three.ws>의 원조 클럽(Solana mainnet의 실제 USDC)에서도 동작합니다.

## MCP

MCP 서버는 두 가지 형태로 제공됩니다:

| | 전송 방식 | 결제 가능? | 용도 |
|---|---|---|---|
| `x402-strip-club-mcp` (이 패키지) | stdio | 가능. 설정한 에이전트 지갑에서 지출 한도 내로 결제 | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI |
| `https://<your-club>/mcp` (모든 클럽 서버) | Streamable HTTP | 불가. 키를 절대 보관하지 않으며 x402 결제 요구 사항을 반환 (데모 클럽은 무료 팁) | claude.ai, ChatGPT, OpenAI / xAI API, 모든 원격 MCP 클라이언트 |

도구: `club_info`, `list_dancers`, `list_dances`, `recent_tips`, `leaderboard`, `get_payment_requirements`, `tip_dancer`, `pay_cover`.

**Claude Code:**

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
# 특정 클럽을 에이전트 지갑과 함께:
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
# 원격 (키 없음):
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

플러그인으로 설치 (MCP 서버 + 스킬):

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

Claude Desktop, claude.ai, ChatGPT, Cursor, VS Code, Windsurf, Gemini CLI, Grok 등 다른 클라이언트 설정은 [영어 README의 해당 섹션](README.md#use-it-from-claude-chatgpt-cursor-vs-code-gemini-grok)을 참고하세요.

## FAQ

- **실제 돈이 오가나요?** `CLUB_PAYMENTS=x402`일 때만 그렇습니다. 기본값인 데모 모드에서는 팁이 무료 시뮬레이션이며, `SOLANA_NETWORK=devnet`과 <https://faucet.circle.com>의 devnet USDC로 실제 돈 없이 실제 결제를 테스트할 수 있습니다.
- **facilitator, API 키, 계정이 필요한가요?** 아니요, 서버가 Solana RPC를 통해 직접 결제를 검증하고 정산합니다(공개 엔드포인트는 속도 제한이 있으니 프로덕션에서는 자체 RPC 엔드포인트를 사용하세요).
- **네트워크 수수료는 누가 내나요?** 구매자가 약 0.000005 SOL을 내지만, `CLUB_FEE_PAYER_KEY`를 설정하면 클럽이 수수료를 대신 내고 구매자는 USDC만 있으면 됩니다.
- **AI 에이전트가 과다 지출할 수 있나요?** stdio MCP 서버는 Circle USDC만 지불하며 호출당 `X402_STRIP_CLUB_MAX_USDC`(기본 0.01), 세션당 `X402_STRIP_CLUB_SESSION_MAX_USDC`(기본 0.05)에서 멈추고, 원격 `/mcp` 엔드포인트는 키를 보관하지 않아 결제하지 않습니다.
- **댄서, 가격, 음악, 공간을 바꿀 수 있나요?** 네, 이름과 가격은 환경 변수이고 음악, 루틴, 공간은 [튜토리얼 5](docs/tutorials/05-customize-dancers-music-and-venue.md)에서 다룹니다.
- **선정적인 콘텐츠인가요?** 아니요, 옷을 입은 양식화된 아바타가 룸바, 힙합, 폴 스핀 같은 루틴을 출 뿐이며 기여도 이 원칙을 지켜야 합니다.
- **작동하지 않아요. 어디를 봐야 하나요?** 먼저 [docs/troubleshooting.md](docs/troubleshooting.md), 그다음 [SUPPORT.md](SUPPORT.md)를 확인하세요.

## 문서

아래 문서는 영어로 작성되어 있습니다:

- 시작하기: [Getting started](docs/getting-started.md) (몇 분 만에 로컬에서 실행), [Tutorials](docs/tutorials/README.md) (로컬 실행, devnet 팁, 에이전트 팁, Docker + Postgres, 커스터마이징), [Troubleshooting](docs/troubleshooting.md) (자주 발생하는 문제)
- 결제와 에이전트: [Payments with x402](docs/payments-x402.md) (가격 책정, 서명, 검증, 정산, 오류 코드), [API reference](docs/api.md) (모든 라우트), [MCP server](docs/mcp.md) (도구, 전송 방식, 지출 한도, 각 클라이언트), [AI agents](docs/agents.md) (디스커버리, 402 결제, 스킬, 안전)
- 운영과 내부 구조: [Configuration](docs/configuration.md) (모든 환경 변수), [Deploy](docs/deploy.md) (Docker, Postgres, 프록시, 정적 호스팅), [Architecture](docs/architecture.md) (클라이언트, 서버, 스토어, 라이브 룸), [Assets](docs/assets.md) (공간, 오디오, 아바타와 라이선스)

## 라이선스

코드는 [Apache-2.0](LICENSE) 라이선스를 따릅니다. 기여 환영: [CONTRIBUTING.md](CONTRIBUTING.md). 보안 신고: [SECURITY.md](SECURITY.md).
