// site/js/webmcp/tools/calculator.js — le modèle P&L de la page /calculator.
//
// Rung 3 : l'outil pilote les contrôles de la page et laisse `updateAll()`
// calculer et rendre. Le modèle vient du rapport Africa Streaming 2026
// (data/pnl-calculator.json) ; on ne le réimplémente pas.
//
// Outil contextuel : il n'est enregistré que sur la page qui porte le
// calculateur (cf. entry.js).

import { defineTool } from '../vendor/nekuda-webmcp-sdk.js';
import { MORE, measured } from '../config.js';

export const estimateStreamingPnl = defineTool({
  stableKey: 'calculator.estimate',
  name: 'estimate_streaming_pnl',
  title: 'Estimate a streaming P&L',
  description:
    'Run the Streaming Lens P&L model for an African streaming service: pick a business model (avod, ' +
    'micropayment, telco_revshare, freemium, sport_first) and a country (Nigeria, South Africa, Kenya, Egypt), ' +
    'optionally override subscriber growth, ad fill rate, content capex and ARPU. Use this when the visitor asks ' +
    'what a service would earn, cost, or when it breaks even in a market. Returns the year-by-year revenue, opex, ' +
    'EBITDA and cumulative cash plus the break-even month, and updates the visible calculator on the page so the ' +
    'visitor sees the same numbers. Assumptions come from the Africa Streaming 2026 report, not from the agent.',
  inputSchema: {
    type: 'object',
    properties: {
      model: {
        type: 'string',
        enum: ['avod', 'micropayment', 'telco_revshare', 'freemium', 'sport_first'],
        description: 'Business model.',
      },
      country: {
        type: 'string',
        enum: ['Nigeria', 'South Africa', 'Kenya', 'Egypt'],
        description: 'Market. Drives user, ARPU and opex multipliers.',
      },
      growth_pct: { type: 'integer', minimum: 5, maximum: 30, description: 'Annual subscriber growth, in percent (baseline 15).' },
      fill_pct: { type: 'integer', minimum: 15, maximum: 60, description: 'Ad fill rate, in percent (baseline 35). Only bites on avod.' },
      capex_k: { type: 'integer', minimum: 200, maximum: 2000, description: 'Content capex, in thousands of dollars (baseline 500).' },
      arpu_cents: { type: 'integer', minimum: 50, maximum: 1000, description: 'Monthly ARPU, in cents (baseline 350).' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  intent: 'answer',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('estimate_streaming_pnl', async (input) => {
    const api = window.SLCalculator;
    if (!api || typeof api.estimate !== 'function') {
      throw new Error('calculator unavailable on this page — this tool only works on /calculator');
    }
    const out = api.estimate(input || {});
    return { ...out, more: MORE };
  }),
});
