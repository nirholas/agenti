import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { search } from "../src/service.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ARXIV = `<feed><entry>
<id>http://arxiv.org/abs/1706.03762v7</id>
<published>2017-06-12T17:57:34Z</published>
<title>Attention Is All You Need</title>
<summary>The dominant sequence transduction models.</summary>
<author><name>Ashish Vaswani</name></author>
</entry></feed>`;

const S2 = {
  data: [
    {
      title: "Attention is All you Need",
      year: 2017,
      venue: "NeurIPS",
      authors: [{ name: "Ashish Vaswani" }],
      externalIds: { DOI: "10.48550/arXiv.1706.03762", ArXiv: "1706.03762" },
      citationCount: 100000,
      abstract: null,
      url: "https://www.semanticscholar.org/paper/abc",
    },
  ],
};

function stubUpstreams(): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("export.arxiv.org")) return new Response(ARXIV, { status: 200 });
    if (url.includes("api.crossref.org")) {
      return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
    }
    if (url.includes("api.semanticscholar.org")) return new Response(JSON.stringify(S2), { status: 200 });
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
}

test("an arXiv hit without a DOI merges with the Semantic Scholar hit for the same title", async () => {
  stubUpstreams();
  const out = await search("attention is all you need", 10);
  assert.equal(out.count, 1, `expected one merged paper, got ${out.papers.map((p) => p.source).join(",")}`);
  const [paper] = out.papers;
  assert.equal(paper.doi, "10.48550/arXiv.1706.03762");
  assert.equal(paper.citationCount, 100000);
  assert.equal(paper.abstract, "The dominant sequence transduction models.");
});

test("a source that fails is reported in sources and the rest still return", async () => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("api.semanticscholar.org")) return new Response("slow down", { status: 429 });
    if (url.includes("export.arxiv.org")) return new Response(ARXIV, { status: 200 });
    return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
  }) as typeof fetch;
  const out = await search("attention", 5);
  assert.equal(out.sources.semanticScholar, "rate-limited");
  assert.equal(out.sources.arxiv, "ok");
  assert.equal(out.count, 1);
});

test("search throws when every source fails", async () => {
  globalThis.fetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;
  await assert.rejects(() => search("anything", 5), /All upstream sources failed/);
});
