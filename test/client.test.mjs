import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const html = await readFile(new URL('../app/index.html', import.meta.url), 'utf8');
const js = await readFile(new URL('../app/app.js', import.meta.url), 'utf8');
const baseMatch = {
  id: '123', league: 'uefa.europa', kickoff: '2026-11-26T20:00Z',
  home: 'Örnek Ev', away: 'Örnek Konuk', homeScore: '1', awayScore: '0',
  homeCrest: '', awayCrest: '', completed: true, status: 'STATUS_FULL_TIME',
  homeShootout: null, awayShootout: null, goals: [], warnings: [],
  sourceUrl: 'https://www.espn.com/soccer/match/_/gameId/123',
};
const detailed = { ...baseMatch, goals: [{ minute: "45'+2'", scorer: { name: 'Oyuncu A', rating: null },
  assist: { name: 'Oyuncu B', rating: null }, ownGoal: false, penalty: false }] };
const zero = { ...baseMatch, id: '456', home: 'Başka Ev', away: 'Başka Konuk', homeScore: '0' };
const makeResponse = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
async function settle(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('İstemci beklenen duruma geçmedi.');
}
async function boot(fetcher) {
  const dom = new JSDOM(html, { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  let copied = '';
  w.fetch = fetcher || (async path => path.startsWith('/api/report')
    ? makeResponse({ date: new URL(path, w.location).searchParams.get('date'), fetchedAt: new Date().toISOString(), matches: [baseMatch, zero] })
    : makeResponse(detailed));
  w.document.getElementById('share-dialog').showModal = function () { this.setAttribute('open', ''); };
  w.document.getElementById('share-dialog').close = function () { this.removeAttribute('open'); };
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async text => { copied = text; } } });
  w.eval(js);
  return { dom, w, el: id => w.document.getElementById(id), copied: () => copied };
}

test('İstemci maç skorlarını, gol/asist ayrıntılarını ve sayıları gösterir', async () => {
  const app = await boot();
  try {
    await settle(() => !app.el('share').disabled);
    assert.equal(app.w.document.querySelectorAll('.match-card').length, 2);
    assert.equal(app.el('stat-goals').textContent, '1');
    assert.equal(app.el('stat-assists').textContent, '1');
    assert.match(app.el('matches').textContent, /Oyuncu A/);
    assert.match(app.el('matches').textContent, /Asist: Oyuncu B/);
    assert.match(app.el('matches').textContent, /reytingi: veri yok/);
  } finally { app.dom.window.close(); }
});
test('Takım araması kartları filtreler, ayrıntı düğmesi açılıp kapanır', async () => {
  const app = await boot();
  try {
    await settle(() => !app.el('share').disabled);
    app.el('search').value = 'Örnek'; app.el('search').dispatchEvent(new app.w.Event('input'));
    assert.equal(app.w.document.querySelectorAll('.match-card').length, 1);
    const button = app.w.document.querySelector('[data-toggle]');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    button.click();
    assert.equal(app.w.document.querySelector('[data-toggle]').getAttribute('aria-expanded'), 'false');
    app.el('search').value = 'olmayan takım'; app.el('search').dispatchEvent(new app.w.Event('input'));
    assert.match(app.el('matches').textContent, /Takım bulunamadı/);
  } finally { app.dom.window.close(); }
});
test('Paylaşım özeti oyuncuları içerir ve WhatsApp bağlantısı doğru metni taşır', async () => {
  const app = await boot();
  try {
    await settle(() => !app.el('share').disabled);
    app.el('copy').click(); await settle(() => Boolean(app.copied()) && !app.el('toast').hidden);
    assert.match(app.copied(), /Oyuncu A/); assert.match(app.copied(), /Oyuncu B/);
    app.el('share').click();
    assert.equal(app.el('share-dialog').hasAttribute('open'), true);
    const url = new URL(app.el('whatsapp-link').href);
    assert.equal(url.origin, 'https://wa.me');
    assert.match(url.searchParams.get('text'), /Oyuncu A/);
    assert.match(url.searchParams.get('text'), /reytingi: veri yok/);
    app.el('close-share').click(); assert.equal(app.el('share-dialog').hasAttribute('open'), false);
  } finally { app.dom.window.close(); }
});
test('Kaynak hatası maç yok şeklinde gösterilmez, paylaşım kapalı kalır', async () => {
  const app = await boot(async () => new Response(JSON.stringify({ error: 'Kaynak erişilemiyor' }), { status: 502 }));
  try {
    await settle(() => app.el('matches').textContent.includes('Veriler alınamadı'));
    assert.equal(app.el('share').disabled, true);
    assert.doesNotMatch(app.el('matches').textContent, /maç bulunamadı/);
  } finally { app.dom.window.close(); }
});
test('Boş maç günü paylaşılabilir bir bilgilendirme özeti üretir', async () => {
  const app = await boot(async () => makeResponse({ fetchedAt: new Date().toISOString(), matches: [] }));
  try {
    await settle(() => !app.el('share').disabled);
    assert.match(app.el('matches').textContent, /Bu tarihte maç bulunamadı/);
    assert.equal(app.el('stat-matches').textContent, '0');
    app.el('copy').click(); await settle(() => Boolean(app.copied()) && !app.el('toast').hidden);
    assert.match(app.copied(), /maçı bulunmadı/);
  } finally { app.dom.window.close(); }
});
test('Ayrıntı hatasında eksik özet paylaşılmaz; yeniden deneme ile tamamlanır', async () => {
  let failed = true;
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] })
    : failed ? new Response(JSON.stringify({ error: 'Ayrıntı hatası' }), { status: 502 }) : makeResponse(detailed));
  try {
    await settle(() => Boolean(app.w.document.querySelector('[data-retry]')));
    assert.equal(app.el('share').disabled, true);
    failed = false; app.w.document.querySelector('[data-retry]').click();
    await settle(() => !app.el('share').disabled);
    assert.match(app.el('matches').textContent, /Oyuncu A/);
  } finally { app.dom.window.close(); }
});
test('Tarih düğmesi farklı gün için gerçek bir rapor isteği başlatır', async () => {
  const dates = [];
  const app = await boot(async path => {
    dates.push(new URL(path, 'https://example.test').searchParams.get('date'));
    return makeResponse({ fetchedAt: new Date().toISOString(), matches: [] });
  });
  try {
    await settle(() => !app.el('share').disabled);
    const before = app.el('date').value;
    app.el('prev-day').click();
    await settle(() => dates.length === 2 && !app.el('share').disabled);
    assert.notEqual(app.el('date').value, before);
    assert.equal(dates[1], app.el('date').value);
  } finally { app.dom.window.close(); }
});
