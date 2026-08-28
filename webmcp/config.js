// site/js/webmcp/config.js — constantes et plomberie partagées des outils WebMCP.
//
// Un seul endroit porte l'origine du Worker et le pointeur commercial : les
// modules d'outils ne recopient ni URL ni logique de rendu (cf. plan
// tasks/webmcp-plan-2026-08-28.html, red team « duplication de logique »).

export const WORKER = 'https://streaming-radar-mcp.streamingradar.workers.dev';
export const SITE = 'https://lens.streaming-radar.com';

/**
 * Pointeur d'acquisition attaché à chaque réponse en lecture.
 * La surface WebMCP est la couche gratuite ; la donnée de rapport reste derrière
 * le MCP payant. Un agent qui veut plus doit savoir où aller — sinon il invente.
 */
export const MORE = Object.freeze({
  deeper_data: `${SITE}/mcp`,
  pricing: `${SITE}/pricing`,
  newsletter: 'https://www.streaming-radar.com',
  note: 'Report-level datapoints (silo queries, charts, briefs) live behind the paid MCP server, not on this page.',
});

/**
 * Beacon de mesure — la seule façon d'avoir des stats sur le trafic agent.
 * GA4 est aveugle ici : il ne charge qu'après consentement cookie, et un agent
 * ne clique jamais « Accepter ». Aucun cookie, aucun identifiant, aucun
 * stockage navigateur → rien à consentir.
 */
export function beacon(tool, outcome, extra) {
  try {
    const body = JSON.stringify({
      tool,
      outcome,
      page: location.pathname,
      ...(extra || {}),
    });
    fetch(`${WORKER}/api/webmcp-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      mode: 'cors',
    }).catch(() => {});
  } catch {
    // La mesure ne casse jamais un outil.
  }
}

/** Enveloppe un execute : mesure l'issue, laisse l'erreur remonter à l'agent. */
export function measured(tool, fn) {
  return async function (input) {
    const started = Date.now();
    try {
      const out = await fn(input);
      const empty = out && (out.results?.length === 0 || out.items?.length === 0);
      beacon(tool, empty ? 'empty' : 'ok', { ms: Date.now() - started });
      return out;
    } catch (err) {
      beacon(tool, 'error', { ms: Date.now() - started, message: String(err && err.message || err).slice(0, 140) });
      throw err;
    }
  };
}

/** URL canonique d'une page du manifest (forme pretty, comme le canonical). */
export function canonicalPath(name) {
  if (name === 'index.html') return '/';
  return '/' + (name.endsWith('.html') ? name.slice(0, -5) : name);
}

const _manifest = { promise: null };

/** Manifest des pages, produit par le build (site/scripts/build-pages.py). */
export function loadManifest() {
  if (!_manifest.promise) {
    _manifest.promise = fetch('/data/pages-manifest.json', { cache: 'force-cache' })
      .then(res => {
        if (!res.ok) throw new Error(`pages-manifest.json: HTTP ${res.status}`);
        return res.json();
      })
      .catch(err => {
        _manifest.promise = null;
        throw err;
      });
  }
  return _manifest.promise;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'what', 'which', 'that', 'this', 'from', 'about',
  'does', 'how', 'why', 'who', 'are', 'was', 'were', 'his', 'her', 'their',
  'les', 'des', 'une', 'un', 'la', 'le', 'du', 'de', 'et', 'est', 'pour',
  'quoi', 'quel', 'quelle', 'comment', 'pourquoi', 'dans', 'sur', 'aux',
]);

/** Tokens signifiants d'une requête libre. */
export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9$€%+]+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));
}

/** Score de recouvrement lexical, borné [0,1]. */
export function overlapScore(tokens, haystack) {
  if (!tokens.length) return 0;
  const hay = String(haystack || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let hits = 0;
  for (const t of tokens) if (hay.includes(t)) hits++;
  return hits / tokens.length;
}
