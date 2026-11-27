import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import worker from '../dist/server/index.js';

const html = await readFile(new URL('../app/index.html', import.meta.url), 'utf8');
const js = await readFile(new URL('../app/app.js', import.meta.url), 'utf8');
const baseMatch = {
  id: '123', league: 'uefa.europa', kickoff: '2026-11-26T20:00Z',
  home: 'Örnek Ev', away: 'Örnek Konuk', homeScore: '1', awayScore: '0',
  homeCrest: '', awayCrest: '', redCards: [], eventsAvailable: true, completed: true, status: 'STATUS_FULL_TIME',
  homeShootout: null, awayShootout: null, goals: [], warnings: [],
  sourceUrl: 'https://www.espn.com/soccer/match/_/gameId/123',
};
const detailed = { ...baseMatch, goals: [{ minute: "45'+2'", scorer: { name: 'Oyuncu A', side: 'home' },
  assist: { name: 'Oyuncu B', side: 'home' }, ownGoal: false, penalty: false }] };
const zero = { ...baseMatch, id: '456', home: 'Başka Ev', away: 'Başka Konuk', homeScore: '0' };
const makeResponse = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
async function settle(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('İstemci beklenen duruma geçmedi.');
}
async function boot(fetcher, { savedDates, storageBlocked = false } = {}) {
  const dom = new JSDOM(html, { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  let copied = '';
  w.fetch = fetcher || (async path => path.startsWith('/api/report')
    ? makeResponse({ date: new URL(path, w.location).searchParams.get('date'), fetchedAt: new Date().toISOString(), matches: [baseMatch, zero] })
    : makeResponse(new URL(path, w.location).searchParams.get('id') === '456' ? zero : detailed));
  w.document.getElementById('share-dialog').showModal = function () { this.setAttribute('open', ''); };
  w.document.getElementById('share-dialog').close = function () { this.removeAttribute('open'); };
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async text => { copied = text; } } });
  if (savedDates !== undefined) w.localStorage.setItem('europa-daily.selected-dates.v1',
    typeof savedDates === 'string' ? savedDates : JSON.stringify(savedDates));
  if (storageBlocked) Object.defineProperty(w, 'localStorage', { get() { throw new w.DOMException('Blocked', 'SecurityError'); } });
  w.eval(js);
  return { dom, w, el: id => w.document.getElementById(id), copied: () => copied };
}

const emptyReport = async () => makeResponse({ fetchedAt: new Date().toISOString(), matches: [] });
async function chooseDate(app, date) {
  app.el('date').value = date;
  app.el('date').dispatchEvent(new app.w.Event('change'));
  await settle(() => !app.el('share').disabled);
}
async function chooseCompetition(app, competition) {
  app.el(`competition-${competition}`).click();
  await settle(() => !app.el('share').disabled);
}

test('Her turnuvanın son tarihi bağımsız kalır ve istekler doğru tarihle yapılır', async () => {
  const requested = [];
  const app = await boot(async path => {
    const q = new URL(path, 'https://example.test').searchParams;
    requested.push([q.get('competition'), q.get('date')]);
    return emptyReport();
  });
  try {
    await settle(() => !app.el('share').disabled);
    await chooseDate(app, '2026-11-26');
    await chooseCompetition(app, 'champions');
    await chooseDate(app, '2026-11-25');
    await chooseCompetition(app, 'europa');
    assert.equal(app.el('date').value, '2026-11-26');
    assert.deepEqual(requested.at(-1), ['europa', '2026-11-26']);
    app.el('prev-day').click();
    await settle(() => !app.el('share').disabled);
    await chooseCompetition(app, 'champions');
    assert.equal(app.el('date').value, '2026-11-25');
    assert.deepEqual(requested.at(-1), ['champions', '2026-11-25']);
    await chooseDate(app, '2026-11-24');
    await chooseCompetition(app, 'europa');
    assert.equal(app.el('date').value, '2026-11-25');
  } finally { app.dom.window.close(); }
});

test('Sayfa yeniden açıldığında her iki turnuvanın seçimi geri yüklenir', async () => {
  const first = await boot(emptyReport);
  let savedDates;
  try {
    await settle(() => !first.el('share').disabled);
    await chooseDate(first, '2026-11-26');
    await chooseCompetition(first, 'champions');
    await chooseDate(first, '2026-11-25');
    savedDates = first.w.localStorage.getItem('europa-daily.selected-dates.v1');
  } finally { first.dom.window.close(); }
  const app = await boot(emptyReport, { savedDates });
  try {
    await settle(() => !app.el('share').disabled);
    assert.equal(app.el('date').value, '2026-11-26');
    await chooseCompetition(app, 'champions');
    assert.equal(app.el('date').value, '2026-11-25');
  } finally { app.dom.window.close(); }
});

test('Tarayıcı depolamayı engellese bile sekmeler bağımsız tarihlerini korur', async () => {
  const app = await boot(emptyReport, { storageBlocked: true });
  try {
    await settle(() => !app.el('share').disabled);
    await chooseDate(app, '2026-11-24');
    await chooseCompetition(app, 'champions');
    await chooseDate(app, '2026-11-25');
    await chooseCompetition(app, 'europa');
    assert.equal(app.el('date').value, '2026-11-24');
    await chooseCompetition(app, 'champions');
    assert.equal(app.el('date').value, '2026-11-25');
  } finally { app.dom.window.close(); }
});

test('Bozuk veya geçersiz kayıtlı tarihler yüklemeyi engellemez ve dünü sabitlemez', async () => {
  for (const savedDates of ['{broken', { europa: '2026-02-30', champions: '2099-01-01' }]) {
    const app = await boot(emptyReport, { savedDates });
    try {
      await settle(() => !app.el('share').disabled);
      assert.equal(app.el('date').value, app.el('date').max);
      await chooseCompetition(app, 'champions');
      assert.equal(app.el('date').value, app.el('date').max);
      app.el('refresh').click();
      await settle(() => !app.el('share').disabled);
      assert.equal(app.w.localStorage.getItem('europa-daily.selected-dates.v1'),
        typeof savedDates === 'string' ? savedDates : JSON.stringify(savedDates));
    } finally { app.dom.window.close(); }
  }
});

test('İstemci maç skorlarını, gol/asist ayrıntılarını ve sayıları gösterir', async () => {
  const app = await boot();
  try {
    await settle(() => !app.el('share').disabled);
    assert.equal(app.w.document.querySelectorAll('.match-card').length, 2);
    assert.equal(app.el('stat-goals').textContent, '1');
    assert.equal(app.el('stat-assists').textContent, '1');
    assert.match(app.el('matches').textContent, /Oyuncu A/);
    assert.match(app.el('matches').textContent, /Oyuncu B/);
    assert.doesNotMatch(app.el('matches').textContent, /reyting/i);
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
    assert.doesNotMatch(url.searchParams.get('text'), /reyting/i);
    app.el('close-share').click(); assert.equal(app.el('share-dialog').hasAttribute('open'), false);
  } finally { app.dom.window.close(); }
});
test('Kaynak hatası maç yok şeklinde gösterilmez, paylaşım kapalı kalır', async () => {
  const app = await boot(async () => new Response(JSON.stringify({ error: 'Kaynak erişilemiyor' }), { status: 502 }));
  try {
    await settle(() => app.el('matches').textContent.includes('Veriler alınamadı'));
    assert.equal(app.el('share').disabled, true);
    assert.equal(app.el('share-telegram').disabled, true);
    assert.doesNotMatch(app.el('matches').textContent, /maç bulunamadı/);
  } finally { app.dom.window.close(); }
});
test('Telegram paylaşımı Türkçe özeti ve uzun metnin her parçasını doğru bağlantıyla açar', async () => {
  const longMatch = { ...detailed, warnings: Array.from({ length: 40 }, (_, i) => `Not ${i}: ${'Maç ayrıntısı '.repeat(20)}`) };
  const app = await boot(async path => makeResponse(path.startsWith('/api/report')
    ? { fetchedAt: new Date().toISOString(), matches: [baseMatch] } : longMatch));
  try {
    assert.equal(app.el('share-telegram').disabled, true);
    await settle(() => !app.el('share-telegram').disabled);
    app.el('share-telegram').click();
    assert.equal(app.el('share-dialog').hasAttribute('open'), true);
    assert.equal(app.el('share-title').textContent, 'Telegram’da paylaş');
    assert.equal(app.el('telegram-link').hidden, false);
    assert.equal(app.el('whatsapp-link').hidden, true);
    let count = 0;
    const texts = [];
    do {
      const url = new URL(app.el('telegram-link').href);
      assert.equal(url.origin + url.pathname, 'https://t.me/share/url');
      assert.equal(url.searchParams.get('url'), 'https://example.test');
      assert.equal(url.searchParams.get('text'), app.el('share-text').value);
      assert.ok(app.el('share-text').value.length < 4096);
      texts.push(app.el('share-text').value); count++;
      if (app.el('next-part').disabled) break;
      app.el('next-part').click();
    } while (count < 100);
    assert.ok(count > 1 && count < 100);
    assert.match(texts.join('\n'), /Oyuncu A/); assert.match(texts.join('\n'), /Oyuncu B/);
    for (let i = 0; i < 40; i++) assert.ok(texts.join('\n').includes(`Not ${i}:`));
    app.el('close-share').click(); app.el('share').click();
    assert.equal(app.el('telegram-link').hidden, true);
    assert.equal(app.el('whatsapp-link').hidden, false);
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

test('Gol, asist ve kırmızı kartlar doğru takım sütununun altında gösterilir', async () => {
  const match = { ...detailed, redCards: [{ side: 'away', minute: "90'+1'", kind: 'direct', player: { name: 'Konuk kartlı' }, order: 8 }],
    goals: [...detailed.goals, { minute: "60'", scorer: { name: 'Konuk golcü', side: 'away' },
      assist: { name: 'Konuk asistçi', side: 'away' }, order: 6 }] };
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] }) : makeResponse(match));
  try {
    await settle(() => !app.el('share').disabled);
    const homeText = [...app.w.document.querySelectorAll('[data-side="home"]')].map(e => e.textContent).join(' ');
    const awayText = [...app.w.document.querySelectorAll('[data-side="away"]')].map(e => e.textContent).join(' ');
    assert.match(homeText, /Oyuncu A/); assert.match(homeText, /Oyuncu B/);
    assert.doesNotMatch(homeText, /Konuk golcü|Konuk kartlı/);
    assert.match(awayText, /Konuk golcü/); assert.match(awayText, /Konuk asistçi/);
    assert.match(awayText, /Konuk kartlı/); assert.match(awayText, /90'\+1'/);
    assert.equal(app.el('stat-reds').textContent, '1');
    assert.doesNotMatch(app.w.document.body.textContent, /reyting/i);
    app.el('copy').click(); await settle(() => Boolean(app.copied()) && !app.el('toast').hidden);
    assert.match(app.copied(), /\[Örnek Ev\]/); assert.match(app.copied(), /\[Örnek Konuk\]/);
    assert.match(app.copied(), /Kırmızı kart: Konuk kartlı/);
    assert.doesNotMatch(app.copied(), /reyting/i);
  } finally { app.dom.window.close(); }
});
test('0–0 maçın ayrıntıları da alınır; kırmızı kart atlanmaz', async () => {
  let details = 0;
  const zeroWithRed = { ...zero, redCards: [{ side: 'home', minute: "33'", kind: 'second-yellow', player: { name: 'İkinci sarı gören' } }] };
  const app = await boot(async path => {
    if (path.startsWith('/api/report')) return makeResponse({ fetchedAt: new Date().toISOString(), matches: [zero] });
    details++; return makeResponse(zeroWithRed);
  });
  try {
    await settle(() => !app.el('share').disabled);
    assert.equal(details, 1); assert.equal(app.el('stat-reds').textContent, '1');
    assert.match(app.el('matches').textContent, /İkinci sarı gören/);
    assert.match(app.el('matches').textContent, /İkinci sarıdan/);
    assert.equal(app.el('stat-goals').textContent, '0');
  } finally { app.dom.window.close(); }
});
test('Turnuva değiştirilince Şampiyonlar Ligi verisi, başlığı ve özet içeriği güncellenir', async () => {
  const requested = [];
  const app = await boot(async path => {
    const url = new URL(path, 'https://example.test');
    if (path.startsWith('/api/report')) {
      const competition = url.searchParams.get('competition'); requested.push(competition);
      return makeResponse({ fetchedAt: new Date().toISOString(), matches: [{ ...baseMatch,
        league: competition === 'champions' ? 'uefa.champions' : 'uefa.europa' }] });
    }
    return makeResponse({ ...detailed, league: url.searchParams.get('league') });
  });
  try {
    await settle(() => !app.el('share').disabled);
    app.el('competition-champions').click();
    await settle(() => requested.length === 2 && !app.el('share').disabled);
    assert.deepEqual(requested, ['europa', 'champions']);
    assert.match(app.el('page-title').textContent, /Şampiyonlar Ligi/);
    assert.equal(app.el('competition-champions').getAttribute('aria-pressed'), 'true');
    assert.equal(app.el('competition-europa').getAttribute('aria-pressed'), 'false');
    app.el('copy').click(); await settle(() => Boolean(app.copied()) && !app.el('toast').hidden);
    assert.match(app.copied(), /UEFA Şampiyonlar Ligi/);
  } finally { app.dom.window.close(); }
});

test('Her asist kendi golcüsünün altında gösterilir; aynı golcünün farklı golleri karışmaz', async () => {
  const match = { ...baseMatch, homeScore: '2', goals: [
    { minute: "90'", order: 4, scorer: { name: 'Orkun Kökçü', side: 'home' }, assist: { name: 'Dusan Vlahovic', side: 'home' } },
    { minute: "90'+3'", order: 6, scorer: { name: 'Orkun Kökçü', side: 'home' }, assist: { name: 'Başka asistçi', side: 'home' } },
  ] };
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] }) : makeResponse(match));
  try {
    await settle(() => !app.el('share').disabled);
    const rows = app.w.document.querySelectorAll('[data-side="home"] .event-goal');
    assert.equal(rows.length, 2);
    assert.equal(app.w.document.querySelectorAll('[data-side="home"] .event-assist').length, 0);
    assert.equal(rows[0].querySelector('.event-player').textContent, 'Orkun Kökçü');
    assert.equal(rows[0].querySelector('.event-assist-line').textContent, "Asist: Dusan Vlahovic · 90'");
    assert.doesNotMatch(rows[0].textContent, /Başka asistçi/);
    assert.match(rows[1].querySelector('.event-assist-line').textContent, /Başka asistçi/);
    assert.doesNotMatch(rows[1].textContent, /Vlahovic/);
    assert.equal(app.el('stat-assists').textContent, '2');
    app.el('copy').click(); await settle(() => Boolean(app.copied()) && !app.el('toast').hidden);
    assert.match(app.copied(), /90' Asist: Dusan Vlahovic/);
  } finally { app.dom.window.close(); }
});
test('Takımı farklı olan asistçi yanlış takımın gol satırına taşınmaz', async () => {
  const match = { ...detailed, goals: [{ ...detailed.goals[0], assist: { name: 'Konuk asistçi', side: 'away' } }] };
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] }) : makeResponse(match));
  try {
    await settle(() => !app.el('share').disabled);
    const home = app.w.document.querySelector('[data-side="home"]');
    const away = app.w.document.querySelector('[data-side="away"]');
    assert.doesNotMatch(home.textContent, /Konuk asistçi/);
    assert.match(away.textContent, /Konuk asistçi/);
    assert.equal(home.querySelectorAll('.event-assist-line').length, 0);
  } finally { app.dom.window.close(); }
});

test('Önbellek izni olmayan sunucudan ilk açılışta liste ve asistler düğmeye basmadan gelir', async () => {
  const originalFetch = globalThis.fetch;
  const originalCache = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: Object.defineProperty({}, 'default', {
    get() { throw new Error('This Worker is not permitted to access the default cache.'); },
  }) });
  const kickoff = new Date(Date.now() - 86400000).toISOString();
  const competition = { date: kickoff, status: { type: { completed: true, name: 'STATUS_FULL_TIME' } }, competitors: [
    { homeAway: 'home', score: '1', team: { id: '1', displayName: 'Örnek Ev' } },
    { homeAway: 'away', score: '0', team: { id: '2', displayName: 'Örnek Konuk' } },
  ] };
  globalThis.fetch = async url => {
    if (url.includes('/summary?')) return makeResponse({
      header: { id: '123', league: { slug: 'uefa.europa' }, competitions: [competition] },
      keyEvents: [{ id: 'g', type: { type: 'goal' }, scoringPlay: true, team: { id: '1' }, clock: { displayValue: "90'" },
        participants: [{ athlete: { id: '9', displayName: 'Test Golcü' } }, { athlete: { id: '10', displayName: 'Test Asistçi' } }] }],
    });
    const league = new URL(url).pathname.split('/').at(-2);
    return makeResponse({ leagues: [{ slug: league }], events: league === 'uefa.europa'
      ? [{ id: '123', date: kickoff, competitions: [competition] }] : [] });
  };
  const requests = [];
  let app;
  try {
    app = await boot(async path => {
      requests.push(path);
      return worker.fetch(new Request('https://example.test' + path));
    });
    await settle(() => !app.el('share').disabled);
    assert.equal(app.w.document.querySelectorAll('.match-card').length, 1);
    assert.match(app.el('matches').textContent, /Test Golcü/);
    assert.match(app.w.document.querySelector('.event-assist-line').textContent, /Test Asistçi/);
    assert.equal(app.w.document.querySelectorAll('.error-state, [data-retry]').length, 0);
    assert.equal(requests.filter(path => path.startsWith('/api/report')).length, 1);
    assert.ok(requests.every(path => !path.includes('refresh=1')));
  } finally {
    app?.dom.window.close(); globalThis.fetch = originalFetch;
    if (originalCache) Object.defineProperty(globalThis, 'caches', originalCache); else delete globalThis.caches;
  }
});

test('İki takımın gol ve kartları kaynak liste sırasından bağımsız ortak kronolojik satırlarda gösterilir', async () => {
  const match = { ...baseMatch, homeScore: '2', awayScore: '1', goals: [
    { minute: "90'+3'", order: 0, scorer: { name: 'Javon East', side: 'away' }, assist: { name: 'João Victor', side: 'away' } },
    { minute: "90'", order: 1, scorer: { name: 'Orkun Kökçü', side: 'home' }, assist: { name: 'Dusan Vlahovic', side: 'home' } },
    { minute: "75'", order: 99, scorer: { name: 'Junior Olaitan', side: 'home' }, assist: null },
  ], redCards: [{ minute: "80'", order: 20, side: 'away', player: { name: 'Kartlı oyuncu' }, kind: 'direct' }] };
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] }) : makeResponse(match));
  try {
    await settle(() => !app.el('share').disabled);
    const rows = [...app.w.document.querySelectorAll('.chronology-row')];
    assert.deepEqual(rows.map(r => r.dataset.minute), ["75'", "80'", "90'", "90'+3'"]);
    assert.deepEqual(rows.map(r => r.dataset.eventSide), ['home', 'away', 'home', 'away']);
    assert.match(rows[0].textContent, /Junior Olaitan/);
    assert.match(rows[1].textContent, /Kartlı oyuncu/);
    assert.match(rows[2].querySelector('.event-assist-line').textContent, /Dusan Vlahovic/);
    assert.match(rows[3].querySelector('.event-assist-line').textContent, /João Victor/);
    assert.ok(rows.every(r => r.querySelectorAll('[data-side]').length === 1));
    app.el('copy').click(); await settle(() => Boolean(app.copied()) && !app.el('toast').hidden);
    const text = app.copied();
    assert.ok(text.indexOf('Junior Olaitan') < text.indexOf('Kartlı oyuncu'));
    assert.ok(text.indexOf('Kartlı oyuncu') < text.indexOf('Orkun Kökçü'));
    assert.ok(text.indexOf('Orkun Kökçü') < text.indexOf('Javon East'));
  } finally { app.dom.window.close(); }
});
test('Uzatma dakikaları devre geçişlerinde gerçek futbol sırasıyla gösterilir', async () => {
  const minutes = ["91'", "45'+10'", "90'+5'", "46'", "45'+2'"];
  const match = { ...baseMatch, homeScore: '5', goals: minutes.map((minute, order) => ({ minute, order,
    scorer: { name: 'Golcü ' + order, side: 'home' }, assist: null })) };
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] }) : makeResponse(match));
  try {
    await settle(() => !app.el('share').disabled);
    assert.deepEqual([...app.w.document.querySelectorAll('.chronology-row')].map(r => r.dataset.minute),
      ["45'+2'", "45'+10'", "46'", "90'+5'", "91'"]);
  } finally { app.dom.window.close(); }
});
test('Aynı dakikadaki olaylar kaynak sırasını korur; dakikası eksik olay kaybolmadan sonda yer alır', async () => {
  const match = { ...baseMatch, goals: [{ minute: "90'", order: 8,
    scorer: { name: 'Son golcü', side: 'home' }, assist: { name: 'Son asistçi', side: 'home' } }], redCards: [
    { minute: 'Dakika verisi yok', order: 0, side: null, player: { name: 'Bilinmeyen kart' }, kind: 'direct' },
    { minute: "90'", order: 2, side: 'away', player: { name: 'Önceki kart' }, kind: 'direct' },
  ] };
  const app = await boot(async path => path.startsWith('/api/report')
    ? makeResponse({ fetchedAt: new Date().toISOString(), matches: [baseMatch] }) : makeResponse(match));
  try {
    await settle(() => !app.el('share').disabled);
    const rows = [...app.w.document.querySelectorAll('.chronology-row')];
    assert.equal(rows.length, 3);
    assert.match(rows[0].textContent, /Önceki kart/);
    assert.match(rows[1].textContent, /Son golcü/); assert.match(rows[1].textContent, /Son asistçi/);
    assert.match(rows[2].textContent, /Bilinmeyen kart/); assert.equal(rows[2].dataset.eventSide, 'unknown');
  } finally { app.dom.window.close(); }
});
