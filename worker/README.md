# Worker excerpts

These four files are lifted from the Cloudflare Worker that serves the paid MCP server
(194 tools). They import `../types`, `../supabase`, `../errors` and `../cache` from the wider
Worker, so they do **not** compile standalone — the rest of that codebase stays private
because it carries the research data, the CRM and the billing.

They are here because they are the interesting half of the submission.

- **`coverage.ts`** — the free `check_data_coverage` tool. Aggregates only, one sample, no values.
- **`lib/coverage-stats.ts`** — the shared computation. Word-bounded matching (`imatch` with
  `\y`, never `ILIKE '%q%'`), internal editorial annotations excluded from the sample, value
  withheld. Both the free tool and the refusal envelope call it, because they answer the same
  question and must answer identically.
- **`refusal-envelope.ts`** — turns a 401/403 into a proof of possession with a path, in
  `error.data`. Keeps `code` and `message` untouched: existing MCP clients compare the shape
  of the error, and the auth channel is not the place to innovate.
- **`__tests__/`** — 24 tests. Three exist solely to prove no datapoint value can escape
  through this surface; the coverage tests were run against the pre-refactor version of the
  tool to prove the extraction changed nothing.

## Where it plugs in

`requireEntitlement` is synchronous and has no access to `env`, and it does not know which
tool called it — while the report slug is deduced from the tool as much as from the arguments.
So the seam is the JSON-RPC dispatcher, the one place holding `env`, the tool name and the
args at once. Both refusal paths — the static auth table and the inline guards inside handlers
— throw inside the same `try`, so one seam covers them both.
