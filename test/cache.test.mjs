import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';

const denied = () => { throw new Error('This Worker is not permitted to access the default cache.'); };
const reportUrl = 'https://example.test/api/report?date=2026-11-26&qualifiers=0';
const matchUrl = 'https://example.test/api/match?id=123&league=uefa.europa';
const summary = {
  header: { id: '123', league: { slug: 'uefa.europa' }, competitions: [{ date: '2026-11-26T20:00Z',
    status: { type: { completed: true, name: 'STATUS_FULL_TIME' } }, competitors: [
      { homeAway: 'home', score: '1', team: { id: '1', displayName: 'Ev' } },
      { homeAway: 'away', score: '0', team: { id: '2', displayName: 'Konuk' } },
    ] }] },
  keyEvents: [{ id: 'g', type: { type: 'goal' }, scoringPlay: true, team: { id: '1' },
    clock: { displayValue: "90'" }, participants: [{ athlete: { id: '9', displayName: 'Golcü' } }] }],
};
const source = async url => ({ ok: true, json: async () => url.includes('/summary?') ? summary : {
  leagues: [{ slug: 'uefa.europa' }], events: [],
} });
async function environment(descriptor, run, fetcher = source) {
  const originalCache = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const originalFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'caches', { configurable: true, ...descriptor });
  globalThis.fetch = fetcher;
  try { await run(); }
  finally {
    globalThis.fetch = originalFetch;
    if (originalCache) Object.defineProperty(globalThis, 'caches', originalCache); else delete globalThis.caches;
  }
}
async function firstRequestWorks(url = reportUrl, ctx) {
  const response = await worker.fetch(new Request(url), {}, ctx);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.error, undefined);
  assert.equal(data.cached, false);
  return data;
}

test('Önbellek nesnesine erişim reddedilse de ilk istek kaynaktan tamamlanır', () =>
  environment({ get: denied }, () => firstRequestWorks()));
test('Varsayılan önbellek getter izni yoksa rapor ve maç ilk istekte yüklenir', () =>
  environment({ value: Object.defineProperty({}, 'default', { get: denied }) }, async () => {
    assert.deepEqual((await firstRequestWorks()).matches, []);
    assert.equal((await firstRequestWorks(matchUrl)).goals[0].scorer.name, 'Golcü');
  }));
test('Cache match erişim hatası yeniden dene gerektirmeden kaynak verisine düşer', () =>
  environment({ value: { default: { match: async () => denied() } } }, () => firstRequestWorks()));
test('Bozuk önbellek kaydı ilk yüklemeyi durdurmaz', () =>
  environment({ value: { default: { match: async () => new Response('not json') } } }, () => firstRequestWorks()));
test('Senkron önbellek yazma hatası alınmış veriyi hata ekranına dönüştürmez', () =>
  environment({ value: { default: { match: async () => undefined, put: denied } } }, () => firstRequestWorks()));
test('Asenkron önbellek yazma reddi arka planda tutulur, veri hemen döner', () =>
  environment({ value: { default: { match: async () => undefined, put: async () => denied() } } }, async () => {
    const pending = [];
    await firstRequestWorks(reportUrl, { waitUntil: task => pending.push(task) });
    await Promise.all(pending);
  }));
test('Yenileme isteği önbelleğe hiç dokunmadan veriyi kaynaktan alır', async () => {
  let accesses = 0;
  await environment({ get() { accesses++; return denied(); } }, () => firstRequestWorks(reportUrl + '&refresh=1'));
  assert.equal(accesses, 0);
});
test('Çalışan önbellek kaydı varsa kaynak yeniden çağrılmaz', async () => {
  let requests = 0;
  await environment({ value: { default: { match: async () => new Response(JSON.stringify({ matches: [], date: '2026-11-26' })) } } }, async () => {
    const response = await worker.fetch(new Request(reportUrl));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).cached, true);
  }, async () => { requests++; throw new Error('Kaynak çağrılmamalı.'); });
  assert.equal(requests, 0);
});
test('Gerçek veri kaynağı hatası önbellek hatasıyla örtülmez veya boş gün sayılmaz', () =>
  environment({ value: { default: { match: denied } } }, async () => {
    const response = await worker.fetch(new Request(reportUrl));
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.match(data.error, /HTTP 503/);
    assert.equal(data.matches, undefined);
  }, async () => ({ ok: false, status: 503 })));
