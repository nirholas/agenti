<div align="center">

<a href="https://three.ws/club"><img src="docs/media/banner.png" alt="x402 Strip Club：USDC で $0.001 のチップを送るとダンサーがステージに立つ。x402、Solana、MCP。" width="100%"></a>

# x402 Strip Club

**ブラウザで動くセルフホスト可能な 3D ナイトクラブ。ダンサーは、誰かが HTTP で支払ったときだけパフォーマンスします。**
[x402](https://x402.org) 決済プロトコルで **Solana** 上の **$0.001 USDC** をチップとして送ると、ダンサーがステージに立ち、ルームにいる全員の前でライブで踊ります。
人間はウォレットでチップを送ります。AI エージェントは `HTTP 402 Payment Required` に応答するか、組み込みの **MCP サーバー**を通じてチップを送ります。

[![Live club](https://img.shields.io/badge/live%20club-three.ws%2Fclub-ff2bd6?style=for-the-badge)](https://three.ws/club)
[![Docs](https://img.shields.io/badge/docs-read-22e3ff?style=for-the-badge)](https://github.com/nirholas/x402-strip-club/tree/main/docs)

[English](README.md) · [简体中文](README.zh-CN.md) · **日本語** · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md)

<sub>これは要約版の翻訳です。英語版 README が正式な参照先であり、常に先に更新されます。</sub>

</div>

<p align="center"><img src="docs/media/screenshot.png" alt="3D クラブのネオンに照らされたステージに立つ 3 人のダンサーと、チップメニュー、ライブフィード、リーダーボード" width="90%"></p>

## 概要

- **three.js で作られた 3D ナイトクラブゲーム**：路地から入り、入口で入場料を払い、3 人のダンサー（Nyx、Ari、Sable）から 1 人とルーティンを選んで **Tip** を押します。ダンサーがバックステージから出てきて踊ります。接続中の全員が同じ瞬間にそれを目にし、ライブのチップフィード、リーダーボード、視聴者数も表示されます。
- **本物の x402 マーチャント。** すべてのチップは x402 v2 決済（`exact` スキーム、Solana 上の USDC）で、**あなた自身のサーバー**が検証・決済します。ファシリテーター、第三者、アカウント、API キーは一切不要です。デフォルト価格はダンス 1 回 $0.001、入場料 $0.01 です。
- **AI エージェントのために設計。** x402 に対応したエージェントなら、2 回の HTTP リクエストでチップを送れます。MCP に対応したエージェントは 8 つのツール（`tip_dancer`、`leaderboard`、`get_payment_requirements` ...）を使えます。クラブは `/.well-known/x402`、`/openapi.json`、`/llms.txt`、MCP server card、A2A agent card を公開しており、エージェントやディレクトリから発見できます。
- **3 通りの実行方法：** チップをシミュレートする静的デモ（GitHub Pages を含む任意の静的ホスティング）、デモモードの Node サーバー（チップ無料、ウォレット不要）、x402 モードの Node サーバー（devnet または mainnet で本物の USDC）。

> **コンテンツについて。** これはスタイライズされた非露骨なナイトクラブとポールダンスのゲームです。服を着たアバターが、ルンバ、ヒップホップ、カポエイラ、ポールスピンなどのルーティンを踊ります。ヌードや性的なコンテンツは一切ありません。

## クイックスタート

**今すぐプレイ：** <https://three.ws/club>（three.ws のライブクラブ。ウォレットで Solana 上の本物の USDC をチップとして送れます）。

**ローカルで実行**（Node 22+）：

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev            # http://localhost:5173（クライアント + API、デモモード）
```

<http://localhost:5173/?express> を開くと、路地をスキップしてすぐ店内に入れます。

**本番サーバー**（ビルド済みのクラブと API をポート 8787 で配信）：

```sh
npm run build && npm start                     # デモモード
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start   # devnet で本物の USDC
```

**Docker：**

```sh
docker build -t x402-strip-club .
docker run -p 8787:8787 x402-strip-club                     # デモモード
docker run -p 8787:8787 --env-file .env x402-strip-club     # 独自の設定
docker compose up -d --build                                # Postgres 付き
```

**ヘッドレス（API + MCP のみ、3D ページなし）、npm から直接：**

```sh
npx -y -p x402-strip-club x402-strip-club
```

チュートリアル（英語）：[クラブをローカルで動かす](docs/tutorials/01-run-the-club-locally.md)、次に [devnet で本物のチップを受け取る](docs/tutorials/02-accept-real-tips-on-devnet.md)。

## AI エージェントからチップを送る

価格は `402` が教えてくれます。リクエストし、その金額をぴったり支払い、証明を付けてもう一度リクエストします。402 が返るのは x402 モードのクラブだけで、デモモードのクラブは 402 を省略してダンスを無料で予約します。

```sh
curl -i "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"      # 402 + PAYMENT-REQUIRED（価格）
# payTo 宛てに `amount` の USDC TransferChecked を 1 つ署名し、PaymentPayload を base64 にしてから：
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"   # 200 チケット
```

または、同梱のスクリプトにエージェントウォレットで署名させます：

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run          # 見積もりのみ（x402 モード）
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

あるいはエージェントに MCP サーバーを渡して *「Nyx にルンバのチップを送って」* と頼むだけです。デモモードではチップは無料です。同じ呼び出しは <https://three.ws> のオリジナルのクラブ（Solana mainnet で本物の USDC）にも使えます。

## MCP

MCP サーバーは 2 つの形で提供されます：

| | トランスポート | 支払い可能？ | 用途 |
|---|---|---|---|
| `x402-strip-club-mcp`（このパッケージ） | stdio | 可能。設定したエージェントウォレットから、支出上限の範囲内で支払う | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI |
| `https://<your-club>/mcp`（すべてのクラブサーバー） | Streamable HTTP | 不可。鍵を一切保持せず、x402 の支払い要件を返す（デモクラブではチップ無料） | claude.ai, ChatGPT, OpenAI / xAI API, 任意のリモート MCP クライアント |

ツール：`club_info`、`list_dancers`、`list_dances`、`recent_tips`、`leaderboard`、`get_payment_requirements`、`tip_dancer`、`pay_cover`。

**Claude Code：**

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
# 特定のクラブを、エージェントウォレット付きで：
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
# リモート（鍵なし）：
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

プラグインとして（MCP サーバー + スキル）：

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

Claude Desktop、claude.ai、ChatGPT、Cursor、VS Code、Windsurf、Gemini CLI、Grok などその他のクライアントの設定は、[英語版 README の該当セクション](README.md#use-it-from-claude-chatgpt-cursor-vs-code-gemini-grok)を参照してください。

## FAQ

- **本物のお金が動きますか？** `CLUB_PAYMENTS=x402` のときだけです。デフォルトのデモモードではチップは無料のシミュレーションで、`SOLANA_NETWORK=devnet` と <https://faucet.circle.com> の devnet USDC を使えば本物のお金を使わずに実際の決済を試せます。
- **ファシリテーター、API キー、アカウントは必要ですか？** いいえ、サーバーが Solana RPC 経由で自ら支払いを検証・決済します（本番では公開エンドポイントにレート制限があるため、独自の RPC エンドポイントを使ってください）。
- **ネットワーク手数料は誰が払いますか？** 購入者が約 0.000005 SOL を払いますが、`CLUB_FEE_PAYER_KEY` を設定するとクラブが手数料を負担し、購入者は USDC だけで済みます。
- **AI エージェントが使いすぎることはありますか？** stdio MCP サーバーは Circle USDC のみを支払い、1 回の呼び出しで `X402_STRIP_CLUB_MAX_USDC`（デフォルト 0.01）、1 セッションで `X402_STRIP_CLUB_SESSION_MAX_USDC`（デフォルト 0.05）に達すると停止し、リモートの `/mcp` エンドポイントは鍵を持たず支払いを一切行いません。
- **ダンサー、価格、音楽、会場は変更できますか？** はい、名前と価格は環境変数で、音楽、ルーティン、会場については[チュートリアル 5](docs/tutorials/05-customize-dancers-music-and-venue.md) で説明しています。
- **露骨な内容ですか？** いいえ、服を着たスタイライズされたアバターがルンバ、ヒップホップ、ポールスピンなどを踊るだけで、コントリビューションもその方針を守る必要があります。
- **動きません。どこを見ればいいですか？** まず [docs/troubleshooting.md](docs/troubleshooting.md)、次に [SUPPORT.md](SUPPORT.md) を見てください。

## ドキュメント

以下のドキュメントは英語です：

- はじめに：[Getting started](docs/getting-started.md)（数分でローカル実行）、[Tutorials](docs/tutorials/README.md)（ローカル実行、devnet でのチップ、エージェントからのチップ、Docker + Postgres、カスタマイズ）、[Troubleshooting](docs/troubleshooting.md)（よくある問題）
- 決済とエージェント：[Payments with x402](docs/payments-x402.md)（価格設定、署名、検証、決済、エラーコード）、[API reference](docs/api.md)（すべてのルート）、[MCP server](docs/mcp.md)（ツール、トランスポート、支出上限、各クライアント）、[AI agents](docs/agents.md)（ディスカバリー、402 の支払い、スキル、安全性）
- 運用と内部構造：[Configuration](docs/configuration.md)（すべての環境変数）、[Deploy](docs/deploy.md)（Docker、Postgres、プロキシ、静的ホスティング）、[Architecture](docs/architecture.md)（クライアント、サーバー、ストア、ライブルーム）、[Assets](docs/assets.md)（会場、オーディオ、アバターとライセンス）

## ライセンス

コードは [Apache-2.0](LICENSE) でライセンスされています。コントリビューション歓迎：[CONTRIBUTING.md](CONTRIBUTING.md)。セキュリティ報告：[SECURITY.md](SECURITY.md)。
