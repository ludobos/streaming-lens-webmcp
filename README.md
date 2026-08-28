# Streaming Lens — an agent-native paywall

The WebMCP surface of [lens.streaming-radar.com](https://lens.streaming-radar.com), a live
B2B streaming-market research product, plus the server-side pieces that make its paywall
legible to an agent.

Submitted to the **OpenAI WebMCP Challenge** (August 2026).

> The tools are free; the data mostly isn't. The free surface tells an agent what the paid
> MCP server holds — volume, coverage, freshness — and hands off instead of guessing.

---

## The problem this solves

We sell streaming-market research: 17,470 sourced datapoints on micro-drama, African OTT,
piracy, the creator economy and sports rights, behind a paid MCP server. When the visitor
is an agent, a product like ours has three bad options:

1. **Let it scrape.** It reads the marketing pages, misses the data, invents the numbers.
2. **Block it.** It leaves with nothing and never comes back.
3. **Give the data away.** There is no business left.

WebMCP allows a fourth: **describe the asset precisely, withhold its substance, and say
where the substance lives.** That is what this repository implements, on both sides of the
boundary.

## What's live

Seven tools on `document.modelContext`, on all 49 pages of the site, free, no key, no account.
A first-party Chrome origin-trial token is served in `<head>`, so a stock browser exposes the
surface with no flag to enable.

| Tool | What it returns |
|---|---|
| `ask_site` | The page sections that answer a question, with canonical URLs |
| `search_intelligence_archive` | Published newsletter editions and analyses matching a topic |
| **`check_data_coverage`** | **How many** sourced datapoints exist on a subject, which report silos, which countries and years, the confidence mix, the most recent update — and one sample datapoint **with its value withheld** |
| `get_market_signals` | The live monitoring feed; also re-renders the visible feed on the page |
| `estimate_streaming_pnl` | Runs the on-page P&L model and returns it; registered on `/calculator` only |
| `request_report_teaser` | Registers an email and returns the signed teaser URL; requires an explicit `consent` argument |
| `browse_reports` | The published report catalogue |

Then the boundary. A paid tool called without entitlement no longer returns a bare
`Authentication required`. The JSON-RPC error carries `error.data`:

```jsonc
{
  "we_have": {
    "report": "vertical-invasion-2026",
    "datapoints": 412, "countries": 23,
    "years": { "from": 2022, "to": 2028 },
    "latest_update": "2026-08-27T11:25:04Z",
    "confidence_mix": { "H": 157, "M": 204, "L": 11 },
    "sample": { "metric_name": "…", "unit": "…", "source_name": "…",
                "value": "withheld — behind the paid MCP server" }
  },
  "how_to_get_it": { "pricing": "…", "mcp": "…", "already_a_client": "…" },
  "retry": "Repeat this exact call with Authorization: Bearer sl_live_…"
}
```

The same computation answers both the free tool and the refusal — they answer the same
question, so they must answer identically (`worker/lib/coverage-stats.ts`).

## Code map

```
webmcp/                     served at /webmcp/ on the live site
  entry.js                  the only registration point: one registerTools() per document
  config.js                 shared constants, the `more` pointer, the measurement beacon
  tools/site.js             ask_site, browse_reports
  tools/archive.js          search_intelligence_archive, check_data_coverage
  tools/intel.js            get_market_signals
  tools/lead.js             request_report_teaser
  tools/calculator.js       estimate_streaming_pnl
  vendor/                   @nekuda/webmcp-sdk 0.5.0, vendored (see below)

worker/                     excerpts from the Cloudflare Worker behind the paywall
  coverage.ts               the free check_data_coverage tool
  lib/coverage-stats.ts     the shared aggregate: word-bounded matching, value withheld
  refusal-envelope.ts       builds error.data on a 401/403
  __tests__/                24 tests, including three that prove no value can leak
```

`worker/` files are **excerpts from a private monorepo**: they import `../types`,
`../supabase`, `../errors`, `../cache` from the wider Worker and will not compile in
isolation. They are here to be read, not run. Everything under `webmcp/` is exactly what
the site serves.

## Design decisions worth reading

**No bundler.** The site is static HTML with no `package.json`. A bare import specifier does
not resolve in a browser, so the SDK is vendored as a pinned ESM asset and every import is a
relative URL. The `<script type="module">` tag is injected by the site's page **producer**,
never edited page by page.

**Tools never reimplement the page.** `request_report_teaser` calls the site's own email-gate
API through a small public seam (`window.SLTeaserGate`); `estimate_streaming_pnl` moves the
calculator's real controls and lets the page compute; `get_market_signals` reads the same
endpoint the visible feed reads. One behaviour, one implementation, whether a human or an
agent triggers it.

**Contextual registration.** A tool with no valid target is a broken contract, so the
calculator tool registers only on the calculator page and the lead tool only where a teaser
link exists.

**Word-bounded matching, everywhere.** Our coverage counter first used `ILIKE '%ott%'` and
returned 109 rows; with word boundaries, 78 — twenty-eight percent phantom matches in a
number used as a commercial argument. The same class of bug, in the signal matcher, had been
filing Ridley Scott stories into the sports silo (`ott` inside `Scott`, `mma` inside
`summary`). Both paths are bounded now, with regression tests.

**The sample never carries a value.** Three independent tests enforce it: the sample's value
is the withholding string, no `select=` clause ever requests `value`, and the serialized
response never matches `"value"\s*:\s*-?\d`.

**Third-party telemetry off.** The SDK reports anonymous usage by default. We pass
`telemetry: false` and measure through our own cookieless server-side beacon instead —
a page that declares a privacy policy should not ship an undeclared third-party flow.

## Two bugs that cost us a day, in case they save you one

**Cloudflare Pages concatenates `_headers` rules, it does not override them.** A
`/js/webmcp/*` rule placed after `/js/*` produced
`Cache-Control: public, max-age=31536000, immutable, public, max-age=300, must-revalidate`.
Browsers keep the first directive, so the modules stayed immutable for a year and two new
tools reached nobody, with a perfectly correct file on the origin. The fix is to move the
subtree out of the broader prefix — there is no negation and no override.

**A stale origin-trial token switches the whole surface off in silence.** No error, no
warning: `document.modelContext` simply stops existing and the SDK no-ops. Our pipeline
health check now reads the token off the deployed page, decodes its expiry, and goes red
fourteen days before.

## Try it

- Live surface: <https://lens.streaming-radar.com/mcp#webmcp> — the page detects and lists the
  tools your own browser exposes.
- Any page of <https://lens.streaming-radar.com> registers the seven tools.
- Machine-readable declaration: <https://lens.streaming-radar.com/llms.txt>

## License

MIT for the code in this repository. The vendored SDK keeps its own license. The underlying
research data is proprietary and is not part of this repository — which is rather the point.
