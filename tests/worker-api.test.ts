import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatJstDay,
  handleApiRequest,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type ExecutionContextLike,
  type RateLimitCacheLike,
  type WorkerEnv,
} from '../worker/handler.ts';

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createHarness() {
  const queries: RecordedQuery[] = [];
  const batches: RecordedQuery[][] = [];
  const pending: Promise<unknown>[] = [];
  const cacheStore = new Map<string, Response>();
  const assetsRequests: string[] = [];

  const db: D1DatabaseLike = {
    prepare(sql: string): D1PreparedStatementLike {
      let bound: unknown[] = [];
      const stmt: D1PreparedStatementLike & { _record: () => RecordedQuery } = {
        bind(...values: unknown[]) {
          bound = values;
          return stmt;
        },
        async run() {
          queries.push({ sql, params: bound });
          return { success: true };
        },
        _record() {
          return { sql, params: bound };
        },
      };
      return stmt;
    },
    async batch(statements: D1PreparedStatementLike[]) {
      const recorded = statements.map((s) =>
        (s as D1PreparedStatementLike & { _record: () => RecordedQuery })._record(),
      );
      batches.push(recorded);
      return recorded.map(() => ({ success: true }));
    },
  };

  const env: WorkerEnv = {
    ASSETS: {
      async fetch(req: Request) {
        assetsRequests.push(new URL(req.url).pathname);
        return new Response('static asset', { status: 200 });
      },
    },
    STATS_DB: db,
  };

  const ctx: ExecutionContextLike = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
  };

  const cache: RateLimitCacheLike = {
    async match(key: Request | string) {
      const k = typeof key === 'string' ? key : key.url;
      return cacheStore.get(k);
    },
    async put(key: Request | string, response: Response) {
      const k = typeof key === 'string' ? key : key.url;
      cacheStore.set(k, response);
    },
  };

  const flush = async () => {
    await Promise.all(pending.splice(0, pending.length));
  };

  return { queries, batches, assetsRequests, env, ctx, cache, flush };
}

const VALID_SLUGS = new Set(['pre01/01', 'pre01/02', 'vol22/01']);
const FIXED_NOW = () => new Date('2026-12-06T16:30:00.000Z'); // 2026-12-07 01:30 JST

describe('Cloudflare Worker Stats API', () => {
  it('formats JST day boundaries accurately', () => {
    assert.equal(formatJstDay(new Date('2026-12-06T14:59:59.000Z')), '2026-12-06');
    assert.equal(formatJstDay(new Date('2026-12-06T15:00:00.000Z')), '2026-12-07');
  });

  it('records valid play events to total and daily tables with JST date and enforces cooldown', async () => {
    const h = createHarness();
    const makeReq = () =>
      new Request('https://wisekai.cc/api/play', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wisekai.cc',
          'Sec-Fetch-Site': 'same-origin',
          'CF-Connecting-IP': '203.0.113.42',
          'User-Agent': 'Mozilla/5.0',
        },
        body: JSON.stringify({ slug: 'pre01/01' }),
      });

    const res1 = await handleApiRequest(makeReq(), h.env, h.ctx, {
      validSlugs: VALID_SLUGS,
      cache: h.cache,
      now: FIXED_NOW,
    });
    await h.flush();
    assert.equal(res1.status, 204);
    assert.equal(h.batches.length, 1);
    assert.equal(h.batches[0].length, 2);
    assert.deepEqual(h.batches[0][0].params, ['pre01/01']);
    assert.deepEqual(h.batches[0][1].params, ['2026-12-07', 'pre01/01']);

    // Second rapid play from same IP + slug should be rate-limited (no extra D1 write)
    const res2 = await handleApiRequest(makeReq(), h.env, h.ctx, {
      validSlugs: VALID_SLUGS,
      cache: h.cache,
      now: FIXED_NOW,
    });
    await h.flush();
    assert.equal(res2.status, 204);
    assert.equal(h.batches.length, 1);
  });

  it('rejects unknown slugs, cross-origin requests, and drops preview/bot writes', async () => {
    const h = createHarness();

    const invalidSlug = await handleApiRequest(
      new Request('https://wisekai.cc/api/play', {
        method: 'POST',
        headers: { Origin: 'https://wisekai.cc' },
        body: JSON.stringify({ slug: 'fake/99' }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(invalidSlug.status, 400);

    const crossOrigin = await handleApiRequest(
      new Request('https://wisekai.cc/api/play', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
        body: JSON.stringify({ slug: 'pre01/01' }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(crossOrigin.status, 403);

    const previewReq = await handleApiRequest(
      new Request('https://feat-test-wisekai-cc.aboutjobjust3333.workers.dev/api/play', {
        method: 'POST',
        headers: { Origin: 'https://feat-test-wisekai-cc.aboutjobjust3333.workers.dev' },
        body: JSON.stringify({ slug: 'pre01/01' }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(previewReq.status, 204);

    const botReq = await handleApiRequest(
      new Request('https://wisekai.cc/api/play', {
        method: 'POST',
        headers: {
          Origin: 'https://wisekai.cc',
          'User-Agent': 'Googlebot/2.1',
        },
        body: JSON.stringify({ slug: 'pre01/01' }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(botReq.status, 204);

    await h.flush();
    assert.equal(h.batches.length, 0);
  });

  it('handles idempotent favorite add/remove with hashed clientId and bulk sync', async () => {
    const h = createHarness();
    const rawClientId = '550e8400-e29b-41d4-a716-446655440000';

    const addRes = await handleApiRequest(
      new Request('https://wisekai.cc/api/favorite', {
        method: 'POST',
        headers: { Origin: 'https://wisekai.cc' },
        body: JSON.stringify({ clientId: rawClientId, slug: 'pre01/02', action: 'add' }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(addRes.status, 204);

    const removeRes = await handleApiRequest(
      new Request('https://wisekai.cc/api/favorite', {
        method: 'POST',
        headers: { Origin: 'https://wisekai.cc' },
        body: JSON.stringify({ clientId: rawClientId, slug: 'pre01/02', action: 'remove' }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(removeRes.status, 204);
    await h.flush();

    assert.equal(h.queries.length, 2);
    assert.match(h.queries[0].sql, /INSERT OR IGNORE INTO voice_favorites/);
    assert.match(h.queries[1].sql, /DELETE FROM voice_favorites/);
    // Raw clientId must never be written directly to D1
    assert.notEqual(h.queries[0].params[0], rawClientId);
    assert.equal(h.queries[0].params[0], h.queries[1].params[0]);
    assert.equal(h.queries[0].params[1], 'pre01/02');

    // Bulk sync filters invalid & duplicate slugs and enforces cooldown
    const bulkRes = await handleApiRequest(
      new Request('https://wisekai.cc/api/favorites', {
        method: 'PUT',
        headers: { Origin: 'https://wisekai.cc' },
        body: JSON.stringify({
          clientId: rawClientId,
          slugs: ['pre01/01', 'vol22/01', 'pre01/01', 'invalid/99'],
        }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(bulkRes.status, 204);
    await h.flush();
    assert.equal(h.batches.length, 1);
    assert.equal(h.batches[0][0].params.length, 3); // [clientHash, 'pre01/01', 'vol22/01']
    assert.deepEqual(h.batches[0][0].params.slice(1), ['pre01/01', 'vol22/01']);

    // Second immediate bulk sync is rate-limited
    const bulkRes2 = await handleApiRequest(
      new Request('https://wisekai.cc/api/favorites', {
        method: 'PUT',
        headers: { Origin: 'https://wisekai.cc' },
        body: JSON.stringify({ clientId: rawClientId, slugs: ['pre01/02'] }),
      }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(bulkRes2.status, 204);
    await h.flush();
    assert.equal(h.batches.length, 1);
  });

  it('delegates non-API requests to ASSETS and returns 404/405 appropriately', async () => {
    const h = createHarness();

    const staticRes = await handleApiRequest(
      new Request('https://wisekai.cc/ranking/'),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(staticRes.status, 200);
    assert.deepEqual(h.assetsRequests, ['/ranking/']);

    const badMethod = await handleApiRequest(
      new Request('https://wisekai.cc/api/play', { method: 'GET' }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(badMethod.status, 405);

    const unknownApi = await handleApiRequest(
      new Request('https://wisekai.cc/api/unknown', { method: 'GET' }),
      h.env,
      h.ctx,
      { validSlugs: VALID_SLUGS, cache: h.cache },
    );
    assert.equal(unknownApi.status, 404);
  });
});
