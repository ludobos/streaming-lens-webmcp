// site/js/webmcp/tools/archive.js — le corpus publié, et ce que la base détient.
//
// Deux outils de teasing, distincts de ask_site : celui-ci lit les ÉDITIONS
// publiées de la newsletter et la base de datapoints, pas les pages du site.
// Le mur payant est côté serveur — ces deux tools tapent des endpoints ouverts
// (mesuré : /message répond sans clé sur sr_search_articles et
// check_data_coverage, 401 sur tout ce qui rend une valeur de rapport).

import { defineTool } from '../vendor/nekuda-webmcp-sdk.js';
import { MORE, WORKER, measured } from '../config.js';

/** Appel JSON-RPC au MCP public. Le format {tool,args} échoue en 200 : c'est bien tools/call. */
async function mcp(name, args) {
  const res = await fetch(`${WORKER}/message`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${name}: ${body.error.message || body.error.code}`);
  const text = body.result?.content?.[0]?.text;
  if (!text) throw new Error(`${name}: empty response`);
  if (body.result.isError) throw new Error(`${name}: ${text.slice(0, 160)}`);
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

export const searchIntelligenceArchive = defineTool({
  stableKey: 'archive.search',
  name: 'search_intelligence_archive',
  title: 'Search the published archive',
  description:
    'Search the Streaming Radar published archive — the newsletter editions and long-form analyses Ludovic '
    + 'Bostral has already written about streaming markets. Use this when the visitor asks whether a company, '
    + 'market or trend has been covered, or wants the existing analysis rather than a page of the website '
    + '(for that, use ask_site). Returns, for each match: edition number, title, publication date, editorial '
    + 'angle and a link to read it. Read-only, free.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Company, market, platform or topic (e.g. "ReelShort", "Canal+", "mobile money").', minLength: 2 },
      limit: { type: 'integer', minimum: 1, maximum: 10, default: 5, description: 'How many published pieces to return.' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  intent: 'answer',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('search_intelligence_archive', async ({ query, limit }) => {
    const max = Math.min(Math.max(limit || 5, 1), 10);
    const data = await mcp('sr_search_articles', { query, mode: 'search', limit: max });
    const articles = Array.isArray(data.articles) ? data.articles : [];

    if (!articles.length) {
      return {
        query,
        published: [],
        note: `Nothing published on "${query}" yet in the Streaming Radar archive. The archive covers vertical `
          + 'drama, African OTT, piracy, creator economy and sports rights.',
        more: MORE,
      };
    }
    return {
      query,
      published: articles.map(a => ({
        edition: a.number ?? null,
        title: a.title,
        published: a.published_at ?? null,
        type: a.type ?? null,
        angle: a.editorial_angle ?? null,
        url: a.substack_url ?? null,
      })),
      count: articles.length,
      more: MORE,
    };
  }),
});

export const checkDataCoverage = defineTool({
  stableKey: 'data.coverage',
  name: 'check_data_coverage',
  title: 'Check data coverage',
  description:
    'Check what sourced data Streaming Lens holds on a company, market, country or topic — how many datapoints '
    + 'match, which reports and countries they cover, which years, the confidence mix, when the most recent one '
    + 'was updated, and one sample datapoint with its metric name, unit, source and confidence. Use this to tell '
    + 'the visitor whether the answer to their question exists in the database and what it would take to read it. '
    + 'The values themselves are withheld — they sit behind the paid MCP server, and the response says where. '
    + 'Read-only, free. Matching is word-bounded, so a short acronym does not match inside a longer word.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Company, market, country, platform or topic.', minLength: 3, maxLength: 60 },
      report_slug: {
        type: 'string',
        enum: [
          'vertical-invasion-2026', 'africa-streaming-2026', 'piracy-streaming-2026',
          'creator-economy-2026', 'sports-streaming-2026', 'streaming-radar',
        ],
        description: 'Restrict to one report silo.',
      },
      country: { type: 'string', description: 'Restrict to one country as spelled in the data (e.g. "Nigeria").' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  intent: 'answer',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('check_data_coverage', async ({ query, report_slug, country }) => {
    const args = { query };
    if (report_slug) args.report_slug = report_slug;
    if (country) args.country = country;
    const data = await mcp('check_data_coverage', args);
    return { ...data, more: { ...MORE, ...(data.more || {}) } };
  }),
});
