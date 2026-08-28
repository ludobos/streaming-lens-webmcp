/**
 * Enveloppe de refus — prouver la possession sans livrer la marchandise.
 *
 * Un 401/403 nu (« No access to report: vertical-invasion-2026 ») est un
 * cul-de-sac : l'agent qui le reçoit n'apprend ni qu'on détient la donnée, ni ce
 * qu'elle couvre, ni où aller. On attache donc au refus une enveloppe
 * machine-lisible dans `error.data` — champ prévu par JSON-RPC, ignoré par les
 * clients qui ne le lisent pas. Le `code` et le `message` ne bougent pas : des
 * clients existants (Claude.ai, l'app ChatGPT) déclenchent leur ré-auth dessus.
 *
 * Trois bornes tiennent l'ensemble honnête :
 *
 * 1. **Aucune valeur ne sort.** L'échantillon nomme le chiffre qui manque
 *    (métrique, unité, année, pays, source, confiance) et remplace la valeur par
 *    une chaîne explicite. Le calcul est celui de `check_data_coverage`, partagé
 *    dans `lib/coverage-stats.ts` — une seule définition de ce qu'on publie.
 *
 * 2. **Un refus admin n'enrichit rien.** Les tools admin protègent l'outillage
 *    interne, pas une marchandise : rien à vendre, donc rien à dire.
 *
 * 3. **Un slug indéterminable n'enrichit rien.** Sans rapport identifié il n'y a
 *    pas de compte à donner, et surtout pas de requête à payer : chaque 401
 *    enrichi coûte de la base. D'où le cache KV par slug (5 min), qui borne un
 *    client qui martèle à une passe DB par silo et par fenêtre — et la liste
 *    blanche des rapports actifs, sans laquelle un appelant faisant tourner des
 *    slugs inventés s'achèterait une écriture KV et trois requêtes par essai.
 */
import type { Env } from './types';
import { TOOL_AUTH } from './tool-auth';
import { isAdminRefusal } from './auth';
import { rpc } from './supabase';
import { cacheKey, getCached, setCached, TTL } from './cache';
import { coverageFilter, fetchCoverageStats } from './lib/coverage-stats';

const SITE = 'https://lens.streaming-radar.com';

/** Endpoint d'autorisation OAuth réel : route `mcp.streaming-lens.com`
 *  (wrangler.toml) + `authorizeEndpoint: '/authorize'` (src/index.ts). */
const OAUTH_AUTHORIZE = 'https://mcp.streaming-lens.com/authorize';

/** Un slug de rapport venant des args devient une clé de cache et un filtre
 *  PostgREST : il ne passe que s'il ressemble à un slug. */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,59}$/;

export interface RefusalWeHave {
  report: string;
  datapoints: number;
  countries: number;
  years: { from: number; to: number } | null;
  latest_update: string | null;
  confidence_mix: Record<string, number>;
  sample: Record<string, unknown> | null;
  /** Présent seulement quand la ventilation est plafonnée — les compteurs
   *  dérivés (pays, années) sont alors des planchers, et on le dit. */
  basis?: string;
}

export interface RefusalData {
  we_have: RefusalWeHave;
  how_to_get_it: { pricing: string; mcp: string; already_a_client: string };
  retry: string;
}

/**
 * Slug concerné par le refus : ce que l'appelant a demandé, sinon ce que le tool
 * garde statiquement. Un slug d'args malformé retombe sur la table plutôt que
 * d'annuler l'enveloppe — le tool sait ce qu'il protège mieux que l'appelant.
 *
 * `trusted` distingue les deux provenances : la table est une constante du code,
 * les args sont de l'entrée hostile qui devra passer la liste blanche.
 */
export function resolveRefusedSlug(
  toolName: string,
  args: Record<string, unknown>,
): { slug: string; trusted: boolean } | null {
  const fromArgs = typeof args.report_slug === 'string' ? args.report_slug.trim() : '';
  if (fromArgs && SLUG_RE.test(fromArgs)) return { slug: fromArgs, trusted: false };
  const entry = TOOL_AUTH[toolName];
  if (entry?.level === 'entitled' && entry.slug) return { slug: entry.slug, trusted: true };
  return null;
}

/**
 * Slugs des rapports actifs, mémorisés 24 h. Sert de liste blanche aux slugs
 * venus des args : sans elle, un appelant qui fait tourner `a-1`, `a-2`… paie en
 * requêtes DB et en écritures KV de notre côté, et le cache par slug ne le borne
 * pas puisque chaque essai crée sa propre entrée. Rend `null` si la base ne
 * répond pas — on refuse alors les slugs d'args plutôt que d'ouvrir la vanne.
 */
async function activeReportSlugs(env: Env): Promise<Set<string> | null> {
  const key = cacheKey('refusal', 'active-slugs');
  const cached = await getCached<string[]>(env, key);
  if (cached) return new Set(cached);
  try {
    const rows = await rpc('list_active_reports', {}, env) as Array<{ slug?: string }> | null;
    const slugs = (rows ?? []).map(r => r.slug).filter((s): s is string => Boolean(s));
    if (!slugs.length) return null;
    await setCached(env, key, slugs, TTL.SCHEMA_INFO);
    return new Set(slugs);
  } catch {
    return null;
  }
}

/** `null` mémorisé = « ce slug ne donne rien », à ne pas re-sonder pendant le TTL. */
interface CachedWeHave { we_have: RefusalWeHave | null }

async function weHaveForSlug(slug: string, env: Env): Promise<RefusalWeHave | null> {
  const key = cacheKey('refusal', slug);
  const cached = await getCached<CachedWeHave>(env, key);
  if (cached) return cached.we_have;

  const stats = await fetchCoverageStats(coverageFilter({ report_slug: slug }), env);

  // Un slug inconnu ou un silo vide n'a rien à prouver : pas d'enveloppe.
  const weHave: RefusalWeHave | null = stats.total
    ? {
        report: slug,
        datapoints: stats.total,
        countries: new Set(stats.rows.map(r => r.country).filter(Boolean)).size,
        years: stats.years,
        latest_update: stats.latest_update,
        confidence_mix: stats.confidence_mix,
        sample: stats.sample,
        ...(stats.total > stats.rows.length ? { basis: stats.breakdown_basis } : {}),
      }
    : null;

  await setCached(env, key, { we_have: weHave } satisfies CachedWeHave, TTL.REFUSAL_ENVELOPE);
  return weHave;
}

/**
 * Construit l'enveloppe, ou rend `undefined` s'il n'y a rien d'honnête à dire.
 * Ne jette jamais : un refus doit partir même si la base est muette.
 */
export async function buildRefusalData(
  toolName: string,
  args: Record<string, unknown>,
  message: string,
  env: Env,
): Promise<RefusalData | undefined> {
  if (TOOL_AUTH[toolName]?.level === 'admin') return undefined;
  if (isAdminRefusal(message)) return undefined;

  const resolved = resolveRefusedSlug(toolName, args);
  if (!resolved) return undefined;

  try {
    // Un slug venu des args ne devient une clé de cache et un filtre SQL
    // qu'après être passé par la liste des rapports réellement actifs.
    if (!resolved.trusted) {
      const known = await activeReportSlugs(env);
      if (!known?.has(resolved.slug)) return undefined;
    }

    const we_have = await weHaveForSlug(resolved.slug, env);
    if (!we_have) return undefined;
    return {
      we_have,
      how_to_get_it: {
        pricing: `${SITE}/pricing`,
        mcp: `${SITE}/mcp`,
        already_a_client: OAUTH_AUTHORIZE,
      },
      retry: 'Repeat this exact call with Authorization: Bearer sl_live_…',
    };
  } catch {
    return undefined;
  }
}
