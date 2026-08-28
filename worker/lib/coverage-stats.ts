/**
 * Agrégats de couverture sur `data_points` — la forme de l'actif, sans l'actif.
 *
 * Extrait de `tools/coverage.ts` parce que deux surfaces répondent désormais à la
 * même question « qu'est-ce qu'on détient là-dessus ? » : le tool gratuit
 * `check_data_coverage`, et l'enveloppe attachée à un refus 401/403
 * (`refusal-envelope.ts`). Une seule implémentation, donc une seule définition de
 * ce qui compte comme un match et de ce qu'on accepte de publier.
 *
 * Deux décisions de conception à ne pas défaire :
 *
 * 1. **Frontières de mot obligatoires** (`imatch` + `\y`), jamais `ilike '%q%'`.
 *    Mesuré le 2026-08-28 sur la base : `ilike '*ott*'` = 109 lignes,
 *    `imatch '\yott\y'` = 78. 28 % de faux positifs — dans un compteur qui sert
 *    d'argument commercial, c'est une erreur de données, pas du bruit.
 *
 * 2. **La valeur est retirée de l'échantillon.** On renvoie le métrique, l'unité,
 *    l'année, le pays, la source et la confiance — pas le nombre. C'est un
 *    meilleur teasing (on nomme exactement le chiffre qui manque) et ça évite de
 *    trancher la question de `data_points.is_public`, colonne à `false` sur les
 *    17 470 lignes et lue par aucun code : intention inconnue, donc pas de pari.
 */
import type { Env } from '../types';
import { dbGet, dbGetWithCount } from '../supabase';

/** Le plafond de la ventilation. Le total, lui, reste exact (header count). */
export const BREAKDOWN_CAP = 1000;

/** La valeur ne sort jamais — on nomme le chiffre qui manque, on ne le donne pas. */
export const WITHHELD_VALUE = 'withheld — behind the paid MCP server';

/** Échappe les métacaractères regex : une requête utilisateur n'est pas un motif. */
export function toBoundedPattern(raw: string): string {
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `\\y${escaped}\\y`;
}

export interface CoverageRow {
  report_slug: string | null;
  country: string | null;
  confidence: string | null;
  year: number | null;
  updated_at: string | null;
}

export function topCounts(values: Array<string | null>, max: number): Array<{ name: string; count: number }> {
  const tally = new Map<string, number>();
  for (const v of values) {
    if (!v) continue;
    tally.set(v, (tally.get(v) ?? 0) + 1);
  }
  return [...tally.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, max);
}

/**
 * Construit le filtre PostgREST. L'ordre des clauses est celui d'origine :
 * une URL identique garde le même comportement de cache côté Supabase.
 */
export function coverageFilter(opts: { query?: string; report_slug?: string; country?: string }): string {
  const parts: string[] = [];
  if (opts.query) {
    const pattern = encodeURIComponent(toBoundedPattern(opts.query));
    parts.push(`or=(metric_name.imatch.${pattern},notes.imatch.${pattern})`);
  }
  if (opts.report_slug) parts.push(`report_slug=eq.${encodeURIComponent(opts.report_slug)}`);
  if (opts.country) parts.push(`country=ilike.${encodeURIComponent('%' + opts.country + '%')}`);
  return parts.join('&');
}

export interface CoverageStats {
  /** Exact — lu dans le header count, pas déduit de la longueur du tableau. */
  total: number;
  /** Les `BREAKDOWN_CAP` lignes les plus récemment mises à jour. */
  rows: CoverageRow[];
  years: { from: number; to: number } | null;
  confidence_mix: Record<string, number>;
  latest_update: string | null;
  sample: Record<string, unknown> | null;
  breakdown_basis: string;
}

/**
 * Un seul aller-retour d'agrégats pour un filtre donné. Sur un total nul on
 * s'arrête au comptage : inutile de payer deux requêtes pour découvrir un vide.
 */
export async function fetchCoverageStats(filter: string, env: Env): Promise<CoverageStats> {
  const base = `${env.SUPABASE_URL}/rest/v1/data_points`;

  // Total EXACT via le header count : pas de plafond silencieux à 1000.
  const { total } = await dbGetWithCount(`${base}?${filter}&select=id&limit=1`, env);

  if (!total) {
    return {
      total: 0,
      rows: [],
      years: null,
      confidence_mix: {},
      latest_update: null,
      sample: null,
      breakdown_basis: 'no match',
    };
  }

  const rows = await dbGet(
    `${base}?${filter}&select=report_slug,country,confidence,year,updated_at`
    + `&order=updated_at.desc&limit=${BREAKDOWN_CAP}`,
    env,
  ) as CoverageRow[];

  const years = rows.map(r => r.year).filter((y): y is number => typeof y === 'number');
  const confidence_mix: Record<string, number> = {};
  for (const r of rows) {
    const c = r.confidence ?? 'unrated';
    confidence_mix[c] = (confidence_mix[c] ?? 0) + 1;
  }

  // L'échantillon écarte les annotations internes ([CONTRE-MESURE], etc.) :
  // elles portent la méthodologie, pas un fait à teaser.
  const sampleRows = await dbGet(
    `${base}?${filter}&metric_name=not.ilike.${encodeURIComponent('[%')}`
    + `&select=metric_name,unit,year,country,confidence,source_name,report_slug,updated_at`
    + `&order=updated_at.desc&limit=1`,
    env,
  ) as Array<Record<string, unknown>>;

  return {
    total,
    rows,
    years: years.length ? { from: Math.min(...years), to: Math.max(...years) } : null,
    confidence_mix,
    latest_update: rows[0]?.updated_at ?? null,
    sample: sampleRows[0] ? { ...sampleRows[0], value: WITHHELD_VALUE } : null,
    breakdown_basis: total > rows.length
      ? `breakdown computed on the ${rows.length} most recently updated of ${total} matches`
      : 'breakdown covers all matches',
  };
}
