import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dateInIstanbul, shiftDate, validateDate, normalize, getSource, loadReport, loadMatch } from '../worker/core.js';
import worker from '../dist/server/index.js';

const event = { id: '123', date: '2026-11-26T20:00Z' };
const competitors = () => [
  { homeAway: 'home', score: '1', team: { displayName: 'Ev', logo: 'https://a.espncdn.com/ev.png' } },
  { homeAway: 'away', score: '0', team: { displayName: 'Konuk' } },
];
const status = () => ({ type: { name: 'STATUS_FULL_TIME', completed: true } });
const goal = () => ({ id: 'g1', scoringPlay: true, type: { type: 'goal' },
  clock: { displayValue: "45'+2'" }, participants: [
    { athlete: { id: '9', displayName: 'Golcü' } }, { athlete: { id: '10', displayName: 'Asistçi' } },
  ] });
function summary(goals = [goal()]) {
  return { header: { id: '123', league: { slug: 'uefa.europa' },
    competitions: [{ competitors: competitors(), date: event.date, status: status() }] }, keyEvents: goals };
}
const ok = data => ({ ok: true, json: async () => data });

test('Türkiye gece yarısı ve yıl başında tarih doğru seçilir', () => {
  assert.equal(dateInIstanbul(new Date('2026-12-31T21:01Z')), '2027-01-01');
  assert.equal(shiftDate('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftDate('2024-03-01', -1), '2024-02-29');
});
test('Geçersiz, gelecek veya desteklenmeyen tarih reddedilir', () => {
  assert.throws(() => validateDate('2026-02-30'));
  assert.throws(() => validateDate('2099-01-01'));
  assert.throws(() => validateDate('1999-01-01'));
  assert.equal(validateDate('2025-11-27'), '2025-11-27');
});
test('Gol ve asist oyuncu kimliğiyle, aynı dakika ve boş reytingle eşleşir', () => {
  const m = normalize(event, summary(), 'uefa.europa');
  assert.equal(m.goals[0].scorer.name, 'Golcü');
  assert.equal(m.goals[0].assist.name, 'Asistçi');
  assert.equal(m.goals[0].minute, "45'+2'");
  assert.equal(m.goals[0].scorer.rating, null);
});
test('Seri penaltı, kaçan penaltı, iptal gol ve aynı olay tekrar sayılmaz', () => {
  const g = goal();
  const m = normalize(event, summary([g, g, { ...g, id: 'shoot', shootout: true },
    { ...g, id: 'miss', scoringPlay: false }, { ...g, id: 'cancel', type: { type: 'goal-cancelled' } }]), 'uefa.europa');
  assert.equal(m.goals.length, 1);
});
test('Kendi kalesine gole asist atanmaz', () => {
  const m = normalize(event, summary([{ ...goal(), type: { type: 'own-goal' } }]), 'uefa.europa');
  assert.equal(m.goals[0].ownGoal, true); assert.equal(m.goals[0].assist, null);
});
test('Gol listesi eksikse kullanıcıya uyarı verilir', () => {
  const m = normalize(event, summary([]), 'uefa.europa');
  assert.match(m.warnings.join(), /uyuşmuyor/);
});
test('Eksik skor 0 olarak varsayılmaz, güvenilmeyen arma URL’si kullanılmaz', () => {
  const s = summary(); delete s.header.competitions[0].competitors[0].score;
  s.header.competitions[0].competitors[0].team.logo = 'https://evil.invalid/logo';
  const m = normalize(event, s, 'uefa.europa');
  assert.equal(m.homeScore, null); assert.equal(m.homeCrest, '');
});
test('403 veri hatası maç yok olarak yorumlanmaz ve aşılmaz', async () => {
  let calls = 0;
  await assert.rejects(getSource('uefa.europa', 'scoreboard', async () => { calls++; return { ok: false, status: 403 }; }), /HTTP 403/);
  assert.equal(calls, 1);
});
test('Desteklenmeyen turnuvaya kaynak isteği gönderilmez', async () => {
  await assert.rejects(getSource('uefa.champions', 'scoreboard', () => { throw Error('çağrılmamalı'); }), /turnuva/);
});
test('İstanbul tarihine göre filtrelenir ve komşu UTC listeleri tekilleştirilir', async () => {
  const m = { ...event, competitions: summary().header.competitions };
  const late = { ...m, id: '124', date: '2026-11-26T21:05Z' };
  const fetcher = async () => ok({ leagues: [{ slug: 'uefa.europa' }], events: [m, late] });
  const report = await loadReport('2026-11-26', false, fetcher);
  assert.equal(report.matches.length, 1); assert.equal(report.matches[0].id, '123');
});
test('Bozuk fikstür ve yanlış maç kimliği hata verir', async () => {
  await assert.rejects(loadReport('2026-11-26', false, async () => ok({ events: [] })), /doğrulanamadı/);
  await assert.rejects(loadMatch('999', 'uefa.europa', async () => ok(summary())), /doğrulanamadı/);
});
test('Maçın turnuvası doğrulanır', async () => {
  const s = summary(); s.header.league.slug = 'uefa.champions';
  await assert.rejects(loadMatch('123', 'uefa.europa', async () => ok(s)), /doğrulanamadı/);
});
test('Worker ana sayfası, uygulama varlıkları ve kaynak paketi korunur', async () => {
  for (const path of ['/', '/app.js', '/app.css', '/paket', '/download.css', '/BASLANGIC.txt']) {
    const r = await worker.fetch(new Request('https://example.test' + path));
    assert.equal(r.status, 200, path);
    assert.ok((await r.text()).length > 20);
  }
  const r = await worker.fetch(new Request('https://example.test/europa-daily.zip'));
  assert.match(r.headers.get('Content-Disposition'), /attachment/);
  assert.equal(createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex'),
    '3a0018b517d0a07ee7f7297b39287b90922438bcddf3da397a5f6da94a1bfdfd');
});
test('Worker geçersiz API girdisini 400 ve bilinmeyen sayfayı 404 döndürür', async () => {
  for (const path of ['/api/report?date=2099-01-01', '/api/match?id=bad&league=uefa.europa', '/api/match?id=123&league=uefa.champions']) {
    assert.equal((await worker.fetch(new Request('https://example.test' + path))).status, 400);
  }
  assert.equal((await worker.fetch(new Request('https://example.test/missing'))).status, 404);
  assert.equal((await worker.fetch(new Request('https://example.test/', { method: 'POST' }))).status, 405);
});
test('Worker kaynağın boş gününü ve kaynak hatasını ayırır', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => ok({ leagues: [{ slug: url.includes('europa_qual') ? 'uefa.europa_qual' : 'uefa.europa' }], events: [] });
    const r = await worker.fetch(new Request('https://example.test/api/report?date=2025-11-28'));
    assert.equal(r.status, 200); assert.deepEqual((await r.json()).matches, []);
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    const error = await worker.fetch(new Request('https://example.test/api/report?date=2025-11-28'));
    assert.equal(error.status, 502); assert.match((await error.json()).error, /HTTP 503/);
  } finally { globalThis.fetch = original; }
});
test('Kaynak hatası sırasında sahte veya statik maç verisi sunulmaz', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('offline'); };
    const r = await worker.fetch(new Request('https://example.test/api/match?id=123&league=uefa.europa'));
    assert.equal(r.status, 502); assert.equal('goals' in (await r.json()), false);
  } finally { globalThis.fetch = original; }
});
test('İstemcinin tüm id başvuruları HTML’de bulunur', async () => {
  const html = await readFile(new URL('../app/index.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../app/app.js', import.meta.url), 'utf8');
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  for (const m of js.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.has(m[1]), `Eksik DOM id: ${m[1]}`);
});
