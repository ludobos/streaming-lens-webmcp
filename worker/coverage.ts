/**
 * check_data_coverage — la moitié gratuite du mur payant.
 *
 * Publie la FORME de l'actif sans l'actif : combien de datapoints on détient sur
 * un sujet, jusqu'à quand ils vont, quels pays, quelle confiance, et un
 * échantillon dont la VALEUR est retirée. « 408 points sur ReelShort, 23 pays,
 * le plus récent d'avant-hier » vend mieux qu'un argumentaire et ne donne rien.
 *
 * Le calcul lui-même vit dans `lib/coverage-stats.ts` : l'enveloppe attachée aux
 * refus 401/403 répond à la même question et doit répondre pareil. Les deux
 * décisions structurantes (frontières de mot, valeur retirée) y sont documentées.
 */
import type { McpTool, AuthContext, Env } from '../types';
import { ValidationError } from '../errors';
import { WATERMARK } from '../utils';
import { coverageFilter, fetchCoverageStats, topCounts } from '../lib/coverage-stats';

const SITE = 'https://lens.streaming-radar.com';

export const coverageTools: McpTool[] = [
  {
    name: 'check_data_coverage',
    description:
      'Check what sourced data Streaming Lens holds on a company, market, country or topic — WITHOUT returning the '
      + 'values. Returns how many datapoints match, which reports they sit in, which countries and years they cover, '
      + 'the confidence mix, when the most recent one was updated, and one sample datapoint with its metric name, '
      + 'unit, country, source and confidence but its value withheld. Use this to tell a user whether the answer to '
      + 'their question exists in the database and what it would take to read it. Matching is word-bounded, so short '
      + 'acronyms do not match inside longer words. Free access — no API key required. The values themselves are '
      + 'behind the paid MCP server; the response says where.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
          description: 'Company, market, country, platform or topic (e.g. "ReelShort", "mobile money", "Nigeria", "micro-drama").',
          minLength: 3,
          maxLength: 60,
        },
        report_slug: {
          type: 'string',
          description: 'Restrict to one report silo (e.g. "vertical-invasion-2026", "africa-streaming-2026").',
        },
        country: { type: 'string', description: 'Restrict to one country as spelled in the data (e.g. "Nigeria").' },
      },
      additionalProperties: false,
    },
    handler: async (args, _ctx: AuthContext | null, env: Env) => {
      const raw = String(args.query ?? '').trim();
      if (raw.length < 3) {
        throw new ValidationError('query must be at least 3 characters — a shorter one matches everything.');
      }

      const filter = coverageFilter({
        query: raw,
        report_slug: args.report_slug ? String(args.report_slug) : undefined,
        country: args.country ? String(args.country) : undefined,
      });
      const stats = await fetchCoverageStats(filter, env);

      if (!stats.total) {
        return {
          query: raw,
          datapoints: 0,
          note: `No sourced datapoint matches "${raw}" as a whole word. The database covers vertical drama / `
            + `micro-drama, African streaming and OTT economics, piracy, creator economy and sports rights.`,
          more: { pricing: `${SITE}/pricing`, mcp: `${SITE}/mcp` },
        };
      }

      return {
        query: raw,
        datapoints: stats.total,
        by_report: topCounts(stats.rows.map(r => r.report_slug), 7),
        countries: topCounts(stats.rows.map(r => r.country), 8),
        years: stats.years,
        confidence_mix: stats.confidence_mix,
        latest_update: stats.latest_update,
        sample: stats.sample,
        breakdown_basis: stats.breakdown_basis,
        more: {
          read_the_values: `${SITE}/mcp`,
          pricing: `${SITE}/pricing`,
          note: 'The MCP server returns the values, their sources and their provenance chain, per report silo.',
        },
        markdown: `**${stats.total}** sourced datapoints match “${raw}”. Values are behind the MCP server — ${SITE}/mcp\n\n${WATERMARK}`,
      };
    },
  },
];
