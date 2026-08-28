// site/js/webmcp/tools/site.js — outils de lecture du contenu du site.
//
// ask_site     : récupère les sections de page qui répondent à la question.
// browse_reports : liste l'offre éditoriale telle que le site la publie.
//
// Aucun effet de bord au chargement : defineTool valide et gèle, rien ne
// s'enregistre avant registerTools (entry.js).

import { defineTool } from '../vendor/nekuda-webmcp-sdk.js';
import { MORE, measured, loadManifest, canonicalPath, tokenize, overlapScore } from '../config.js';

/** Récupère le HTML d'une page du site, forme pretty puis repli .html. */
async function fetchPage(name) {
  const pretty = canonicalPath(name);
  let res = await fetch(pretty, { headers: { Accept: 'text/html' } });
  if (!res.ok) res = await fetch('/' + name, { headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error(`page fetch failed: ${pretty} → HTTP ${res.status}`);
  return res.text();
}

/** Langue active du document courant (cf. js/lang-toggle.js). */
function activeLang() {
  const root = document.documentElement;
  const lang = root.dataset.lang || root.lang || 'en';
  return lang.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/**
 * Découpe une page en sections (titre + texte), en ignorant nav, footer et
 * bandeaux : ce qui intéresse un agent, c'est le corps rédigé.
 *
 * Les pages sont bilingues INLINE : `.lang-fr` / `.lang-en` cohabitent dans le
 * DOM et c'est le CSS (tokens.css, html[data-lang]) qui masque l'inactive. Dans
 * un document détaché aucun style ne s'applique — sans ce filtre, l'agent reçoit
 * le français et l'anglais collés (« En brefTL;DR »).
 */
function extractSections(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('nav, header, footer, script, style, noscript, .kente-stripe, [data-sticky-cta], [aria-hidden="true"]')
    .forEach(el => el.remove());

  const other = activeLang() === 'fr' ? 'en' : 'fr';
  doc.querySelectorAll(`.lang-${other}, [data-lang-block="${other}"]`).forEach(el => el.remove());

  const sections = [];
  const headings = Array.from(doc.querySelectorAll('h1, h2, h3'));
  for (const h of headings) {
    const title = h.textContent.trim().replace(/\s+/g, ' ');
    if (!title) continue;
    const parts = [];
    let node = h.nextElementSibling;
    while (node && !/^H[123]$/.test(node.tagName)) {
      if (/^(P|UL|OL|BLOCKQUOTE|TABLE|FIGURE|DL)$/.test(node.tagName)) {
        const txt = node.textContent.trim().replace(/\s+/g, ' ');
        if (txt) parts.push(txt);
      }
      node = node.nextElementSibling;
    }
    const text = parts.join('\n').slice(0, 1400);
    if (text.length > 80) {
      sections.push({ title, anchor: h.id || null, text });
    }
  }
  return sections;
}

export const askSite = defineTool({
  stableKey: 'site.ask',
  name: 'ask_site',
  title: 'Ask Streaming Lens',
  description:
    "Answer a visitor's question about Streaming Lens using the site's own published pages — reports, market " +
    'analyses, methodology, pricing, and the author\'s background. Use this whenever the question is about streaming ' +
    'markets, vertical drama, African OTT, what a report covers, or how Streaming Lens works. Returns the matching ' +
    'page sections as text with their canonical URLs, ranked by relevance — it retrieves, it does not summarise. ' +
    'Returns an explicit note when no page matches.',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: "The visitor's question, in free text (English or French)." },
      limit: { type: 'integer', minimum: 1, maximum: 6, default: 3, description: 'Maximum number of sections to return.' },
    },
    required: ['question'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  intent: 'answer',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('ask_site', async ({ question, limit }) => {
    const max = Math.min(Math.max(limit || 3, 1), 6);
    const tokens = tokenize(question);
    const manifest = await loadManifest();

    const ranked = Object.entries(manifest)
      .map(([name, meta]) => {
        const hay = [meta.title, meta.description, name.replace(/[-_.]/g, ' ')].join(' ');
        let score = overlapScore(tokens, hay);
        if (meta.type === 'report') score += 0.15;
        if (meta.type === 'legal') score -= 0.1;
        return { name, meta, score };
      })
      .filter(p => p.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    if (!ranked.length) {
      return {
        question,
        results: [],
        note: 'No page on lens.streaming-radar.com matches this question. The site covers vertical drama / micro-drama, African streaming and OTT economics, piracy, creator economy and sports rights.',
        more: MORE,
      };
    }

    const results = [];
    for (const page of ranked) {
      if (results.length >= max) break;
      const html = await fetchPage(page.name);
      const url = canonicalPath(page.name);
      const scored = extractSections(html)
        .map(s => ({ ...s, score: overlapScore(tokens, s.title + ' ' + s.text) }))
        .sort((a, b) => b.score - a.score);

      // Une page retenue sans section qui matche reste utile par son résumé :
      // on renvoie la description du manifest plutôt que rien.
      const picked = scored.filter(s => s.score > 0).slice(0, max - results.length);
      if (!picked.length) {
        results.push({
          page: page.meta.title,
          url,
          section: null,
          text: page.meta.description || '',
        });
        continue;
      }
      for (const s of picked) {
        results.push({
          page: page.meta.title,
          url: s.anchor ? `${url}#${s.anchor}` : url,
          section: s.title,
          text: s.text,
        });
      }
    }

    return {
      question,
      results,
      note: results.length ? undefined : 'Pages matched the question but none of their sections did.',
      more: MORE,
    };
  }),
});

export const browseReports = defineTool({
  stableKey: 'catalog.browse',
  name: 'browse_reports',
  title: 'Browse reports',
  description:
    'List the Streaming Lens research reports published on this site with their status (live or upcoming), scope, ' +
    'version and page URL. Use this when the visitor asks what reports exist, what a report covers, or which one ' +
    'fits their market. Returns one entry per report — title, one-line scope, status, version, URL. Pricing and ' +
    'purchase live on the /pricing page.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  intent: 'answer',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('browse_reports', async () => {
    const manifest = await loadManifest();
    const reports = Object.entries(manifest)
      .filter(([, meta]) => meta.type === 'report')
      .map(([name, meta]) => ({
        title: meta.title,
        scope: meta.description,
        status: meta.status || null,
        version: meta.version || null,
        published: meta.date_published || null,
        url: canonicalPath(name),
      }));

    if (!reports.length) {
      return {
        reports: [],
        note: 'No report page is published on this site right now.',
        more: MORE,
      };
    }
    return { reports, count: reports.length, more: MORE };
  }),
});
