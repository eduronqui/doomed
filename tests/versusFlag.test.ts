import { describe, expect, it, vi } from 'vitest';
import { FLAGS_PATH, parseFlags, versusEnabled } from '../src/net/signal';
import { loadFlags } from '../src/net/flags';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

describe('versusEnabled', () => {
  it('is on only for true, from a JSON var, or "true", from a Text var', () => {
    expect(versusEnabled(true)).toBe(true);
    expect(versusEnabled('true')).toBe(true);
    for (const value of [false, 'false', 'TRUE', ' true', 'on', '1', 1, null, undefined, {}]) expect(versusEnabled(value)).toBe(false);
  });
});

describe('parseFlags', () => {
  it('turns versus on only for { versus: true }', () => {
    expect(parseFlags({ versus: true })).toEqual({ versus: true });
    for (const raw of [{ versus: 'true' }, { versus: 1 }, {}, null, 'versus', [true]]) expect(parseFlags(raw)).toEqual({ versus: false });
  });
});

describe('loadFlags', () => {
  const answer = (body: unknown, status = 200): typeof fetch => vi.fn(async () => Response.json(body, { status }));

  it('asks the Worker without a cache', async () => {
    const fetchFn = answer({ versus: true });
    expect(await loadFlags(fetchFn)).toEqual({ versus: true });
    expect(fetchFn).toHaveBeenCalledWith(FLAGS_PATH, expect.objectContaining({ cache: 'no-store' }));
  });

  it('keeps versus off when the request fails, times out or returns junk', async () => {
    expect(await loadFlags(answer({ versus: false }))).toEqual({ versus: false });
    expect(await loadFlags(answer({ versus: true }, 500))).toEqual({ versus: false });
    expect(await loadFlags(vi.fn(async () => new Response('<html>', { status: 200 })))).toEqual({ versus: false });
    expect(await loadFlags(vi.fn(async () => Promise.reject(new TypeError('offline'))))).toEqual({ versus: false });
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    expect(await loadFlags(hang, 10)).toEqual({ versus: false });
  });
});

describe('the Worker with the flag', () => {
  type Worker = { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };
  // A path in a variable keeps the root tsc out of the Worker code, which `npm run linter` checks with the Worker types.
  const WORKER = '../worker/index';
  const loadWorker = async (): Promise<Worker> => ((await import(/* @vite-ignore */ WORKER)) as { default: Worker }).default;
  const signal = (path: string): Request =>
    new Request(`https://doomed-game.xyz${path}`, { headers: { Upgrade: 'websocket', Origin: 'https://doomed-game.xyz' } });
  const OFF = [{ VERSUS: false }, { VERSUS: 'false' }, {}, { VERSUS: 'yes' }];

  it('answers 404 on the signaling routes when versus is off', async () => {
    const worker = await loadWorker();
    for (const env of OFF) {
      for (const path of ['/signal/host', '/signal/join?code=ABCDEF']) {
        expect((await worker.fetch(signal(path), env, {})).status).toBe(404);
      }
    }
  });

  it('passes the signaling routes on to the next checks when versus is on', async () => {
    const worker = await loadWorker();
    for (const env of [{ VERSUS: true }, { VERSUS: 'true' }]) {
      expect((await worker.fetch(new Request('https://doomed-game.xyz/signal/host'), env, {})).status).toBe(426);
    }
  });

  it('reports the flag on /api/flags without a cache', async () => {
    const worker = await loadWorker();
    const flags = (env: unknown): Promise<Response> => worker.fetch(new Request(`https://doomed-game.xyz${FLAGS_PATH}`), env, {});
    const on = await flags({ VERSUS: 'true' });
    expect(await on.json()).toEqual({ versus: true });
    expect(on.headers.get('Cache-Control')).toBe('no-store');
    for (const env of OFF) expect(await (await flags(env)).json()).toEqual({ versus: false });
  });

  it('accepts only GET on /api/flags', async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request(`https://doomed-game.xyz${FLAGS_PATH}`, { method: 'POST' }), { VERSUS: true }, {});
    expect(response.status).toBe(405);
  });
});
