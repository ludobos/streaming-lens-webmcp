// @ts-nocheck
/**
 * Enveloppe de refus — un 401/403 doit prouver la possession sans rien livrer.
 *
 * Ce que ces tests tiennent, et qu'une relecture ne tient pas :
 *   - le canal d'erreur ne bouge pas (JSON-RPC error, code et message intacts) ;
 *   - aucune valeur de datapoint ne fuit par la porte de service ;
 *   - un refus admin reste muet (rien à vendre, donc rien à dire) ;
 *   - un client qui martèle ne paie qu'une passe DB par silo et par TTL.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handleJsonRpc } from '../mcp';
import { buildRefusalData, resolveRefusedSlug } from '../refusal-envelope';
import { mockEnv } from './helpers/env';
import { makeSubscriberCtx } from './helpers/auth';

const realFetch = globalThis.fetch;

/** KV en mémoire : le cache doit être observable, pas simplement supposé. */
function kvMock() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    put: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
    delete: vi.fn(async (k: string) => { store.delete(k); }),
    list: vi.fn(async () => ({ keys: [] })),
    getWithMetadata: vi.fn(async () => ({ value: null, metadata: null })),
  };
}

const SAMPLE_ROW = {
  metric_name: 'ReelShort monthly active users',
  unit: 'MAU',
  year: 2026,
  country: 'United States',
  confidence: 'H',
  source_name: 'Sensor Tower',
  report_slug: 'vertical-invasion-2026',
  updated_at: '2026-08-27T10:00:00Z',
};

/** Sert les trois requêtes de `fetchCoverageStats` : total, ventilation, échantillon. */
function serveCoverage({ total = 2412, rows = 3, reports = ['vertical-invasion-2026', 'africa-streaming-2026'] } = {}) {
  return vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/rpc/list_active_reports')) {
      return new Response(JSON.stringify(reports.map(slug => ({ slug }))), { status: 200 });
    }
    if (u.includes('select=id')) {
      return new Response(JSON.stringify([{ id: 'x' }]), {
        status: 200,
        headers: { 'Content-Range': `0-0/${total}` },
      });
    }
    if (u.includes('metric_name=not.ilike')) {
      return new Response(JSON.stringify([{ ...SAMPLE_ROW }]), { status: 200 });
    }
    const breakdown = Array.from({ length: rows }, (_, i) => ({
      report_slug: 'vertical-invasion-2026',
      country: ['China', 'United States', 'Japan'][i % 3],
      confidence: i === 0 ? 'H' : 'M',
      year: 2024 + (i % 3),
      updated_at: `2026-08-2${7 - i}T10:00:00Z`,
    }));
    return new Response(JSON.stringify(breakdown), { status: 200 });
  });
}

let env: ReturnType<typeof mockEnv>;
let kv: ReturnType<typeof kvMock>;

beforeEach(() => {
  vi.restoreAllMocks();
  kv = kvMock();
  env = mockEnv({ MCP_CACHE: kv as unknown as KVNamespace });
});

afterEach(() => { globalThis.fetch = realFetch; });

function call(name: string, args: Record<string, unknown> = {}, ctx = null) {
  return handleJsonRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    ctx,
    env,
  );
}

// ─── enveloppe présente sur un refus entitled ────────────────────────────────

describe('refus entitled', () => {
  it('attache l’enveloppe sans toucher au code ni au message', async () => {
    globalThis.fetch = serveCoverage() as any;
    const res = await call('vi_get_datapoints', {}, makeSubscriberCtx(['africa-streaming-2026']));

    expect(res.result).toBeUndefined();
    expect(res.error.code).toBe(403);
    expect(res.error.message).toBe('No access to report: vertical-invasion-2026');

    const data = res.error.data;
    expect(data.we_have.report).toBe('vertical-invasion-2026');
    expect(data.we_have.datapoints).toBe(2412);
    expect(data.we_have.countries).toBe(3);
    expect(data.we_have.years).toEqual({ from: 2024, to: 2026 });
    expect(data.we_have.latest_update).toBe('2026-08-27T10:00:00Z');
    expect(data.we_have.confidence_mix).toEqual({ H: 1, M: 2 });
    expect(data.how_to_get_it).toEqual({
      pricing: 'https://lens.streaming-radar.com/pricing',
      mcp: 'https://lens.streaming-radar.com/mcp',
      already_a_client: 'https://mcp.streaming-lens.com/authorize',
    });
    expect(data.retry).toContain('sl_live_');
  });

  it('enrichit aussi un 401 anonyme — c’est le cas commercial principal', async () => {
    globalThis.fetch = serveCoverage() as any;
    const res = await call('vi_get_datapoints');
    expect(res.error.code).toBe(401);
    expect(res.error.message).toBe('Authentication required');
    expect(res.error.data.we_have.report).toBe('vertical-invasion-2026');
  });

  it('prend le slug des args avant la table quand il est fourni', async () => {
    globalThis.fetch = serveCoverage() as any;
    const res = await call('admin_export_snapshot', { report_slug: 'africa-streaming-2026' },
      makeSubscriberCtx([]));
    expect(res.error.code).toBe(403);
    expect(res.error.data.we_have.report).toBe('africa-streaming-2026');
  });

  it('signale la base du calcul quand la ventilation est plafonnée', async () => {
    globalThis.fetch = serveCoverage({ total: 2412, rows: 3 }) as any;
    const res = await call('vi_get_datapoints');
    expect(res.error.data.we_have.basis).toContain('2412');
  });

  it('n’enrichit pas un silo vide — un slug inconnu n’a rien à prouver', async () => {
    globalThis.fetch = serveCoverage({ total: 0 }) as any;
    const res = await call('vi_get_datapoints');
    expect(res.error.message).toBe('Authentication required');
    expect(res.error.data).toBeUndefined();
  });

  it('rend le refus même si la base est muette', async () => {
    globalThis.fetch = vi.fn(async () => new Response('boom', { status: 500 })) as any;
    const res = await call('vi_get_datapoints');
    expect(res.error.code).toBe(401);
    expect(res.error.message).toBe('Authentication required');
    expect(res.error.data).toBeUndefined();
  });
});

// ─── aucune valeur ne sort ───────────────────────────────────────────────────

describe('rétention des valeurs', () => {
  it('l’échantillon nomme la métrique et retire la valeur', async () => {
    globalThis.fetch = serveCoverage() as any;
    const res = await call('vi_get_datapoints');
    const sample = res.error.data.we_have.sample;

    expect(sample.metric_name).toBe('ReelShort monthly active users');
    expect(sample.unit).toBe('MAU');
    expect(sample.source_name).toBe('Sensor Tower');
    expect(sample.confidence).toBe('H');
    expect(sample.value).toBe('withheld — behind the paid MCP server');
    expect(typeof sample.value).toBe('string');
    expect(sample).not.toHaveProperty('value_numeric');
  });

  it('aucune clé value numérique dans toute la réponse sérialisée', async () => {
    globalThis.fetch = serveCoverage() as any;
    const res = await call('vi_get_datapoints');
    const flat = JSON.stringify(res);

    expect(flat).not.toContain('value_numeric');
    // Une valeur numérique se serait sérialisée en `"value":<nombre>` ;
    // la seule occurrence légitime est la chaîne de rétention.
    expect(flat).not.toMatch(/"value"\s*:\s*-?\d/);
  });

  it('le SELECT de l’échantillon ne demande jamais value ni value_numeric', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;
    await call('vi_get_datapoints');
    const urls = fetchMock.mock.calls.map(c => String(c[0]));
    for (const u of urls) {
      expect(u).not.toMatch(/select=[^&]*\bvalue\b/);
    }
  });
});

// ─── un refus admin n’enrichit rien ──────────────────────────────────────────

describe('refus admin', () => {
  it('reste nu, même avec un report_slug dans les args', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;
    const res = await call('admin_db_stats', { report_slug: 'vertical-invasion-2026' },
      makeSubscriberCtx(['vertical-invasion-2026']));

    expect(res.error.code).toBe(403);
    expect(res.error.message).toBe('Admin access required');
    expect(res.error.data).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reste nu sur un tool non-admin qui exige l’admin dans son handler', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;
    const data = await buildRefusalData(
      'admin_export_snapshot',
      { report_slug: 'vertical-invasion-2026' },
      'Admin access required',
      env,
    );
    expect(data).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reste nu sur le message admin en français', async () => {
    const data = await buildRefusalData(
      'admin_export_snapshot',
      { report_slug: 'vertical-invasion-2026' },
      'Accès administrateur requis',
      env,
    );
    expect(data).toBeUndefined();
  });
});

// ─── slug indéterminable ─────────────────────────────────────────────────────

describe('slug indéterminable', () => {
  it('laisse le message inchangé et n’attache pas de data', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;
    const res = await call('qa_answer', { question: 'combien de MAU pour ReelShort ?' });

    expect(res.error.code).toBe(401);
    expect(res.error.message).toBe('Authentication required');
    expect(res.error.data).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resolveRefusedSlug rejette un slug d’args malformé et retombe sur la table', () => {
    expect(resolveRefusedSlug('vi_get_datapoints', { report_slug: '../../etc' }))
      .toEqual({ slug: 'vertical-invasion-2026', trusted: true });
    expect(resolveRefusedSlug('vi_get_datapoints', { report_slug: 'africa-streaming-2026' }))
      .toEqual({ slug: 'africa-streaming-2026', trusted: false });
    expect(resolveRefusedSlug('qa_answer', { report_slug: 'NOT A SLUG' })).toBeNull();
    expect(resolveRefusedSlug('qa_answer', {})).toBeNull();
  });
});

// ─── liste blanche : un slug inventé ne coûte rien ───────────────────────────

describe('slug d’args hors liste', () => {
  it('n’ouvre aucune requête de couverture pour un slug qui n’est pas un rapport actif', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;
    const res = await call('admin_export_snapshot', { report_slug: 'silo-invente-42' },
      makeSubscriberCtx([]));

    expect(res.error.code).toBe(403);
    expect(res.error.data).toBeUndefined();
    // Seule la liste des rapports actifs a été lue — pas de sondage du silo,
    // pas d'écriture KV à son nom : un attaquant qui fait tourner les slugs
    // n'amplifie rien.
    const urls = fetchMock.mock.calls.map(c => String(c[0]));
    expect(urls.every(u => u.includes('/rpc/list_active_reports'))).toBe(true);
    expect([...kv.store.keys()]).not.toContain('refusal:silo-invente-42');
  });

  it('refuse le slug d’args quand la liste des rapports est injoignable', async () => {
    globalThis.fetch = vi.fn(async (url: string) =>
      String(url).includes('/rpc/list_active_reports')
        ? new Response('down', { status: 500 })
        : new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Range': '0-0/999' } }),
    ) as any;

    const res = await call('admin_export_snapshot', { report_slug: 'africa-streaming-2026' },
      makeSubscriberCtx([]));
    expect(res.error.code).toBe(403);
    expect(res.error.data).toBeUndefined();
  });

  it('ne relit la liste des rapports qu’une fois par TTL', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;
    await call('admin_export_snapshot', { report_slug: 'africa-streaming-2026' }, makeSubscriberCtx([]));
    await call('admin_export_snapshot', { report_slug: 'africa-streaming-2026' }, makeSubscriberCtx([]));

    const rpcCalls = fetchMock.mock.calls
      .map(c => String(c[0]))
      .filter(u => u.includes('/rpc/list_active_reports'));
    expect(rpcCalls).toHaveLength(1);
  });
});

// ─── budget : le cache borne un client qui martèle ───────────────────────────

describe('cache KV', () => {
  it('ne sonde la base qu’une fois par slug, puis relit le cache', async () => {
    const fetchMock = serveCoverage();
    globalThis.fetch = fetchMock as any;

    const first = await call('vi_get_datapoints');
    const callsAfterFirst = fetchMock.mock.calls.length;
    expect(callsAfterFirst).toBe(3); // total + ventilation + échantillon

    const second = await call('vi_get_datapoints');
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    expect(second.error.data).toEqual(first.error.data);

    expect(kv.put).toHaveBeenCalledTimes(1);
    expect([...kv.store.keys()]).toContain('refusal:vertical-invasion-2026');
    expect(kv.put.mock.calls[0][2]).toEqual({ expirationTtl: 300 });
  });

  it('mémorise aussi le vide, pour ne pas re-sonder un slug stérile', async () => {
    const fetchMock = serveCoverage({ total: 0 });
    globalThis.fetch = fetchMock as any;

    await call('vi_get_datapoints');
    await call('vi_get_datapoints');

    expect(fetchMock.mock.calls.length).toBe(1); // le comptage seul, une seule fois
    expect(JSON.parse(kv.store.get('refusal:vertical-invasion-2026')!)).toEqual({ we_have: null });
  });
});
