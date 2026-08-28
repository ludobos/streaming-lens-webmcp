// @ts-nocheck
/**
 * check_data_coverage — garde de non-régression du déplacement du calcul dans
 * `lib/coverage-stats.ts`.
 *
 * Le tool est la moitié gratuite du mur payant : sa sortie est lue par des agents
 * tiers. Le refactor devait être invisible, ces tests l'exigent — les trois URL
 * PostgREST à la clause près (frontières de mot, exclusion des annotations,
 * plafond de ventilation) et la forme exacte de la réponse.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getAllTools } from '../mcp';
import { mockEnv } from './helpers/env';

const realFetch = globalThis.fetch;
const tool = getAllTools().find(t => t.name === 'check_data_coverage')!;
const env = mockEnv();

beforeEach(() => vi.restoreAllMocks());
afterEach(() => { globalThis.fetch = realFetch; });

function serve({ total = 78 } = {}) {
  return vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('select=id')) {
      return new Response(JSON.stringify([{ id: 'x' }]), {
        status: 200,
        headers: { 'Content-Range': `0-0/${total}` },
      });
    }
    if (u.includes('metric_name=not.ilike')) {
      return new Response(JSON.stringify([{
        metric_name: 'OTT ARPU', unit: 'EUR', year: 2026, country: 'Nigeria',
        confidence: 'H', source_name: 'Omdia', report_slug: 'africa-streaming-2026',
        updated_at: '2026-08-26T09:00:00Z',
      }]), { status: 200 });
    }
    return new Response(JSON.stringify([
      { report_slug: 'africa-streaming-2026', country: 'Nigeria', confidence: 'H', year: 2026, updated_at: '2026-08-26T09:00:00Z' },
      { report_slug: 'africa-streaming-2026', country: 'Kenya', confidence: 'M', year: 2024, updated_at: '2026-08-25T09:00:00Z' },
    ]), { status: 200 });
  });
}

describe('check_data_coverage', () => {
  it('interroge la base avec des frontières de mot, pas un ilike ouvert', async () => {
    const fetchMock = serve();
    globalThis.fetch = fetchMock as any;
    await tool.handler({ query: 'ott' }, null, env);

    const urls = fetchMock.mock.calls.map(c => String(c[0]));
    expect(urls[0]).toBe(
      'https://test.supabase.co/rest/v1/data_points'
      + '?or=(metric_name.imatch.%5Cyott%5Cy,notes.imatch.%5Cyott%5Cy)&select=id&limit=1',
    );
    expect(urls[1]).toBe(
      'https://test.supabase.co/rest/v1/data_points'
      + '?or=(metric_name.imatch.%5Cyott%5Cy,notes.imatch.%5Cyott%5Cy)'
      + '&select=report_slug,country,confidence,year,updated_at&order=updated_at.desc&limit=1000',
    );
    expect(urls[2]).toBe(
      'https://test.supabase.co/rest/v1/data_points'
      + '?or=(metric_name.imatch.%5Cyott%5Cy,notes.imatch.%5Cyott%5Cy)'
      + '&metric_name=not.ilike.%5B%25'
      + '&select=metric_name,unit,year,country,confidence,source_name,report_slug,updated_at'
      + '&order=updated_at.desc&limit=1',
    );
  });

  it('ajoute les filtres slug et pays dans l’ordre d’origine', async () => {
    const fetchMock = serve();
    globalThis.fetch = fetchMock as any;
    await tool.handler({ query: 'arpu', report_slug: 'africa-streaming-2026', country: 'Nigeria' }, null, env);

    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '?or=(metric_name.imatch.%5Cyarpu%5Cy,notes.imatch.%5Cyarpu%5Cy)'
      + '&report_slug=eq.africa-streaming-2026&country=ilike.%25Nigeria%25&select=id&limit=1',
    );
  });

  it('rend la forme attendue, valeur de l’échantillon retirée', async () => {
    globalThis.fetch = serve() as any;
    const out = await tool.handler({ query: 'ott' }, null, env);

    expect(Object.keys(out)).toEqual([
      'query', 'datapoints', 'by_report', 'countries', 'years', 'confidence_mix',
      'latest_update', 'sample', 'breakdown_basis', 'more', 'markdown',
    ]);
    expect(out.datapoints).toBe(78);
    expect(out.by_report).toEqual([{ name: 'africa-streaming-2026', count: 2 }]);
    expect(out.countries).toEqual([{ name: 'Nigeria', count: 1 }, { name: 'Kenya', count: 1 }]);
    expect(out.years).toEqual({ from: 2024, to: 2026 });
    expect(out.confidence_mix).toEqual({ H: 1, M: 1 });
    expect(out.latest_update).toBe('2026-08-26T09:00:00Z');
    expect(out.sample.value).toBe('withheld — behind the paid MCP server');
    expect(out.sample).not.toHaveProperty('value_numeric');
    expect(out.breakdown_basis).toBe('breakdown computed on the 2 most recently updated of 78 matches');
    expect(out.markdown).toContain('**78** sourced datapoints');
  });

  it('sur zéro match, s’arrête au comptage et rend la note d’orientation', async () => {
    const fetchMock = serve({ total: 0 });
    globalThis.fetch = fetchMock as any;
    const out = await tool.handler({ query: 'zzz' }, null, env);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Object.keys(out)).toEqual(['query', 'datapoints', 'note', 'more']);
    expect(out.datapoints).toBe(0);
    expect(out.more).toEqual({
      pricing: 'https://lens.streaming-radar.com/pricing',
      mcp: 'https://lens.streaming-radar.com/mcp',
    });
  });

  it('refuse une requête trop courte pour discriminer', async () => {
    await expect(tool.handler({ query: 'ai' }, null, env)).rejects.toThrow(/at least 3 characters/);
  });
});
