import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

// `cp .env.example .env` leaves `SIGNING_SECRET=` empty, and dotenv exports that as "".
process.env.SIGNING_SECRET = "";
const { sign, signingSecret, verify } = await import("../src/sign.js");

test("an empty SIGNING_SECRET falls back to the dev secret instead of signing with an empty key", () => {
  assert.notEqual(signingSecret(), "");
});

test("a signature made under an empty SIGNING_SECRET is not forgeable with an empty HMAC key", () => {
  const payload = { tool: "book_table", usd: 0.01 };
  const forged = createHmac("sha256", "").update(JSON.stringify(payload)).digest("hex");
  assert.equal(verify(payload, forged), false);
  assert.equal(verify(payload, sign(payload)), true);
});
