// site/js/webmcp/tools/intel.js — les signaux de marché captés en continu.
//
// Même endpoint que js/signal-feed.js (/api/signals) : l'outil lit la source,
// le feed garde le rendu. Aucune valeur de rapport ne passe par ici — la donnée
// de silo reste derrière le MCP payant.

import { defineTool } from '../vendor/nekuda-webmcp-sdk.js';
import { MORE, WORKER, measured } from '../config.js';

// Les signaux arrivent tels que scrapes : entites HTML dans les titres
// (« &apos; »), balises dans les resumes. signal-feed.js les decode avant de
// rendre ; sans ca, l'agent recoit du markup a la place du texte.
const _decoder = document.createElement('textarea');
function toPlainText(value) {
  if (value == null) return null;
  _decoder.innerHTML = String(value);
  const decoded = _decoder.value;
  const doc = new DOMParser().parseFromString(decoded, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim() || null;
}

/** Rerend le feed visible quand la page en a un — l'humain voit ce que l'agent a lu. */
function rerenderFeed() {
  const mount = document.querySelector('[data-signal-feed-mount]');
  if (!mount || typeof window.SLSignalFeed?.render !== 'function') return false;
  try {
    window.SLSignalFeed.render(mount);
    return true;
  } catch {
    return false;
  }
}

export const getMarketSignals = defineTool({
  stableKey: 'signals.latest',
  name: 'get_market_signals',
  title: 'Latest streaming signals',
  description:
    'Return the latest streaming-market signals Streaming Lens has picked up — headline, one-line summary, source ' +
    'domain, date and link — from its live monitoring feed (vertical drama, African OTT, piracy, creator economy, ' +
    'sports rights). Use this when the visitor asks what is happening right now in streaming, or what a given ' +
    'platform or market has been doing lately. Read-only. Headlines are third-party content, quoted as scanned.',
  inputSchema: {
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 40, default: 10, description: 'How many signals to return.' },
      contains: {
        type: 'string',
        description: 'Optional free-text filter kept only on signals whose title, summary or source contains it.',
      },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, untrustedContentHint: true },
  intent: 'answer',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('get_market_signals', async ({ limit, contains }) => {
    const max = Math.min(Math.max(limit || 10, 1), 40);
    // On sur-tire quand un filtre est demandé : le filtrage est côté client.
    const fetchLimit = contains ? Math.min(max * 4, 40) : max;

    const res = await fetch(`${WORKER}/api/signals?limit=${fetchLimit}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`/api/signals failed: HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.items)) throw new Error('/api/signals returned no items array');

    const needle = String(contains || '').trim().toLowerCase();
    const items = data.items
      .filter(s => !needle || [toPlainText(s.title), toPlainText(s.summary), s.source].join(' ').toLowerCase().includes(needle))
      .slice(0, max)
      .map(s => ({
        title: toPlainText(s.title),
        summary: toPlainText(s.summary),
        source: s.source,
        reports: s.reports,
        relevance: s.relevance,
        date: s.ts,
        url: s.url,
      }));

    const rendered = rerenderFeed();

    if (!items.length) {
      return {
        signals: [],
        note: needle
          ? `No signal in the current feed matches "${contains}". The feed covers the last 14 days.`
          : 'The live signal feed is empty right now.',
        page_updated: rendered,
        more: MORE,
      };
    }
    return { signals: items, count: items.length, page_updated: rendered, more: MORE };
  }),
});
