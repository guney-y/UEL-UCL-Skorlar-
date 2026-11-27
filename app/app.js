'use strict';
const $ = id => document.getElementById(id);
const state = { date: '', today: '', yesterday: '', status: 'loading', report: null, details: new Map(),
  expanded: new Set(), query: '', generation: 0, controller: null, parts: [], part: 0, fullSummary: '' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const keyOf = match => `${match.league}:${match.id}`;
function localDate(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const shift = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const dateLabel = date => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date));
const timeLabel = date => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }).format(new Date(date));
function setTitle() {
  $('date').value = state.date;
  $('date').max = state.yesterday;
  $('next-day').disabled = state.date >= state.yesterday;
  $('prev-day').disabled = state.date <= '2000-01-01';
  $('yesterday').disabled = state.date === state.yesterday;
  $('page-title').textContent = state.date === state.yesterday ? 'Dünün Avrupa Ligi.' : 'Bir gün, Avrupa Ligi.';
  $('stamp-day').textContent = String(Number(state.date.slice(8)));
  $('stamp-month').textContent = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(state.date)).toLocaleUpperCase('tr-TR');
}
function announce(message) { $('announcement').textContent = message; }
let toastTimer;
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500); }
async function api(path, signal) {
  const r = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  let d;
  try { d = await r.json(); } catch { throw new Error('Sunucuya ulaşılamadı. Sayfayı yenileyip tekrar dene.'); }
  if (!r.ok || d.error) throw new Error(d.error || 'Veri alınamadı.');
  return d;
}
async function loadDay(date, fresh = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2000-01-01' || date > state.yesterday) {
    toast('Dün veya daha önceki bir tarihi seç.'); setTitle(); return;
  }
  state.controller?.abort();
  const controller = new AbortController(); state.controller = controller;
  const generation = ++state.generation;
  state.date = date; state.status = 'loading'; state.report = null; state.details.clear(); state.expanded.clear();
  setTitle(); render();
  const q = new URLSearchParams({ date, qualifiers: $('qualifiers').checked ? '1' : '0' });
  if (fresh) q.set('refresh', '1');
  try {
    const report = await api(`/api/report?${q}`, controller.signal);
    if (generation !== state.generation) return;
    if (!Array.isArray(report.matches)) throw new Error('Maç listesi okunamadı.');
    state.report = report; state.status = 'ready';
    const finalized = report.matches.filter(m => m.completed);
    for (const match of report.matches) {
      // Skorsuz biten maçın gol/asist listesi boş; ayrı ayrıntı isteği gerekmez.
      const noGoals = match.completed && match.homeScore === '0' && match.awayScore === '0';
      state.details.set(keyOf(match), { status: noGoals || !match.completed ? 'ready' : 'loading', match });
    }
    if (report.matches.length) state.expanded.add(keyOf(report.matches[0]));
    render(); announce(`${dateLabel(date)}: ${report.matches.length} maç bulundu.`);
    let index = 0;
    const jobs = finalized.filter(m => !(m.homeScore === '0' && m.awayScore === '0'));
    async function runner() {
      while (index < jobs.length && generation === state.generation) {
        const match = jobs[index++];
        await loadDetail(match, generation, controller.signal, fresh);
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, runner));
    if (generation === state.generation) { render(); announce('Günün maç ayrıntıları işlendi.'); }
  } catch (e) {
    if (generation !== state.generation || e.name === 'AbortError') return;
    state.status = 'error'; state.error = e.message; render(); announce('Maç verileri alınamadı.');
  }
}
async function loadDetail(match, generation, signal, fresh = false) {
  try {
    const query = new URLSearchParams({ id: match.id, league: match.league });
    if (fresh) query.set('refresh', '1');
    const detail = await api(`/api/match?${query}`, signal);
    if (generation !== state.generation) return;
    if (!Array.isArray(detail.goals) || detail.id !== match.id) throw new Error('Maç ayrıntıları doğrulanamadı.');
    state.details.set(keyOf(match), { status: 'ready', match: { ...match, ...detail,
      homeCrest: detail.homeCrest || match.homeCrest, awayCrest: detail.awayCrest || match.awayCrest } });
  } catch (e) {
    if (generation !== state.generation || e.name === 'AbortError') return;
    state.details.set(keyOf(match), { status: 'error', match, error: e.message });
  }
  if (generation === state.generation) render();
}
function fullMatches() {
  return (state.report?.matches || []).map(m => state.details.get(keyOf(m))?.match || m);
}
function crest(match, side) {
  const name = match[side], url = match[`${side}Crest`];
  return url ? `<img class="crest" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="crest-fallback" aria-hidden="true">${esc(name.slice(0, 2).toLocaleUpperCase('tr-TR'))}</span>`;
}
function statusText(match) {
  if (match.completed) return 'MAÇ SONU';
  return ({ STATUS_POSTPONED: 'ERTELENDİ', STATUS_CANCELED: 'İPTAL', STATUS_SCHEDULED: 'BAŞLAMADI',
    STATUS_IN_PROGRESS: 'DEVAM EDİYOR', STATUS_ABANDONED: 'YARIDA KALDI', STATUS_SUSPENDED: 'DURDURULDU',
  })[match.status] || 'SONUÇ KESİNLEŞMEDİ';
}
function renderDetail(detail) {
  const match = detail.match;
  if (detail.status === 'loading') return '<p class="detail-note"><span class="spinner small-spinner" aria-hidden="true"></span> Gol ve asist ayrıntıları yükleniyor…</p>';
  if (detail.status === 'error') return `<p class="detail-note data-warning">${esc(detail.error)}</p><button class="quiet-button" data-retry="${esc(keyOf(match))}">Ayrıntıları yeniden dene</button>`;
  let html = '';
  if (!match.completed) html += '<p class="detail-note">Bu maçın sonucu henüz kesinleşmedi. Kaynak güncellendiğinde yeniden kontrol edebilirsin.</p>';
  if (match.completed && !match.goals.length && match.homeScore === '0' && match.awayScore === '0') html += '<p class="detail-note">Maçta gol olmadı.</p>';
  if (match.homeShootout !== null && match.awayShootout !== null) html += `<p class="detail-note">Seri penaltılar: ${esc(match.homeShootout)}–${esc(match.awayShootout)}. Atışlar gol/asist listesine dahil değildir.</p>`;
  for (const goal of match.goals) {
    const tag = goal.ownGoal ? 'Kendi kalesine' : goal.penalty ? 'Penaltı' : '';
    html += `<div class="goal-row"><div class="goal-minute">${esc(goal.minute)}</div><div><p class="goal-name">${esc(goal.scorer.name)}${tag ? `<span class="event-tag">${esc(tag)}</span>` : ''}</p><p class="assist">${goal.assist ? `Asist: ${esc(goal.assist.name)} · ${esc(goal.minute)}` : goal.ownGoal ? 'Asist uygulanmaz' : 'Asist yok / kaynakta belirtilmedi'}</p><p class="rating">Golcü reytingi: veri yok${goal.assist ? ' · Asistçi reytingi: veri yok' : ''}</p></div></div>`;
  }
  for (const warning of match.warnings) html += `<p class="detail-note data-warning">${esc(warning)}</p>`;
  if (match.goals.length) html += '<p class="detail-note">Asist dakikası, ilgili golün dakikasıdır.</p>';
  html += `<a class="source-link" href="${esc(match.sourceUrl)}" target="_blank" rel="noopener noreferrer">ESPN’de maç ayrıntıları</a>`;
  return html;
}
function card(match) {
  const key = keyOf(match), detail = state.details.get(key) || { status: 'loading', match }, open = state.expanded.has(key);
  const id = `detail-${match.league.replaceAll('.', '-')}-${match.id}`;
  const score = match.completed ? `${match.homeScore ?? '?'} : ${match.awayScore ?? '?'}` : '–';
  const goalSummary = detail.status === 'loading' ? 'Ayrıntılar yükleniyor' : detail.status === 'error' ? 'Ayrıntılar alınamadı'
    : match.goals.length ? `${match.goals.length} gol · ${match.goals.filter(g => g.assist).length} asist` : match.completed ? 'Gol yok' : 'Sonuç bekleniyor';
  return `<article class="match-card"><button class="match-main" id="button-${id}" data-toggle="${esc(key)}" aria-expanded="${open}" aria-controls="${id}"><div class="match-top"><span class="match-state${match.completed ? '' : ' pending'}">${statusText(match)}</span><span class="match-time">${match.league.endsWith('_qual') ? 'Ön eleme · ' : ''}${timeLabel(match.kickoff)}</span></div><div class="scoreboard"><div class="team">${crest(match, 'home')}<span class="team-name">${esc(match.home)}</span></div><div class="score" aria-label="${esc(match.completed ? `${match.homeScore ?? '?'} ${match.awayScore ?? '?'}` : 'Sonuç kesinleşmedi')}">${esc(score)}</div><div class="team away">${crest(match, 'away')}<span class="team-name">${esc(match.away)}</span></div></div><div class="match-bottom"><span>${goalSummary}</span><span class="detail-toggle">Gol ve asistler <span class="detail-chevron" aria-hidden="true">⌄</span></span></div></button><div class="match-details" id="${id}"${open ? '' : ' hidden'}>${renderDetail(detail)}</div></article>`;
}
function render() {
  const busy = state.status === 'loading';
  $('refresh').disabled = busy;
  $('matches').setAttribute('aria-busy', String(busy));
  $('stat-matches').textContent = '—'; $('stat-goals').textContent = '—'; $('stat-assists').textContent = '—';
  $('assist-note').textContent = 'kaynak verisi';
  $('copy').disabled = true; $('share').disabled = true;
  if (busy) {
    $('matches').innerHTML = '<div class="loading-state"><span class="spinner" aria-hidden="true"></span>Maçlar getiriliyor…</div>';
    $('match-count').textContent = 'Yükleniyor'; $('updated').textContent = 'Kaynak kontrol ediliyor…';
    $('summary-preview').textContent = 'Günün maç özeti hazırlanıyor…'; return;
  }
  if (state.status === 'error') {
    $('matches').innerHTML = `<div class="error-state" role="alert"><h3>Veriler alınamadı</h3><p>${esc(state.error)}</p><button class="outline-button" data-refresh>Yeniden dene</button></div>`;
    $('match-count').textContent = 'Kaynak hatası'; $('updated').textContent = 'Son kontrol başarısız';
    $('summary-preview').textContent = 'Veri alınamadığı için maç özeti oluşturulmadı. Kaynak hatası “maç yok” olarak değerlendirilmez.'; return;
  }
  const matches = fullMatches();
  const loading = [...state.details.values()].filter(d => d.status === 'loading').length;
  const errors = [...state.details.values()].filter(d => d.status === 'error').length;
  const totalGoals = matches.filter(m => m.completed && m.homeScore !== null && m.awayScore !== null)
    .reduce((n, m) => n + Number(m.homeScore) + Number(m.awayScore), 0);
  $('stat-matches').textContent = String(matches.length); $('stat-goals').textContent = String(totalGoals);
  $('stat-assists').textContent = loading || errors ? '—' : String(matches.reduce((n, m) => n + m.goals.filter(g => g.assist).length, 0));
  $('assist-note').textContent = loading ? `${loading} maç yükleniyor` : errors ? 'bazı veriler eksik' : 'kaynak verisi';
  $('updated').textContent = `Son kontrol ${timeLabel(state.report.fetchedAt)} · Türkiye saati`;
  const query = state.query.toLocaleLowerCase('tr-TR');
  const shown = matches.filter(m => `${m.home} ${m.away}`.toLocaleLowerCase('tr-TR').includes(query));
  $('match-count').textContent = `${shown.length}${shown.length !== matches.length ? ` / ${matches.length}` : ''} maç`;
  const focused = document.activeElement?.id;
  if (!matches.length) $('matches').innerHTML = `<div class="empty-state"><h3>Bu tarihte maç bulunamadı.</h3><p>${esc(dateLabel(state.date))} için kaynakta Avrupa Ligi maçı yer almıyor.</p><p>Başka bir gün seçerek önceki maçları inceleyebilirsin.</p></div>`;
  else if (!shown.length) $('matches').innerHTML = '<div class="empty-state"><h3>Takım bulunamadı.</h3><p>Farklı bir takım adıyla yeniden ara.</p></div>';
  else $('matches').innerHTML = shown.map(card).join('');
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  if (loading) {
    $('summary-preview').textContent = `${matches.length} maç · ${totalGoals} gol\n\nGol ve asist ayrıntıları tamamlanıyor…\n${matches.length - loading - errors}/${matches.length} maç işlendi.`;
  } else if (errors) {
    $('summary-preview').textContent = `${errors} maçın ayrıntıları alınamadı. Tam özeti paylaşmak için maç kartındaki “Ayrıntıları yeniden dene” düğmesini veya Yenile’yi kullan.`;
  } else {
    state.fullSummary = makeSummary(matches);
    $('summary-preview').textContent = summaryPreview(matches);
    $('copy').disabled = false; $('share').disabled = false;
  }
}
function summaryPreview(matches) {
  const date = state.date.split('-').reverse().join('.');
  if (!matches.length) return `AVRUPA LİGİ · ${date}\n\n${state.date === state.yesterday ? 'Dün maç oynanmadı.' : 'Bu tarihte maç bulunamadı.'}\nKaynakta seçilen günde başlayan maç bulunmuyor.`;
  return `AVRUPA LİGİ · ${date}\n\n` + matches.map(m => `${m.home} ${m.completed ? `${m.homeScore ?? '?'}–${m.awayScore ?? '?'}` : '(kesinleşmedi)'} ${m.away}`).join('\n')
    + '\n\nGol ve asist ayrıntıları paylaşıma dahil.\nOyuncu reytingleri: veri yok.';
}
function makeSummary(matches) {
  const lines = [`UEFA Avrupa Ligi | ${state.date.split('-').reverse().join('.')}`, 'Maç başlangıçları Türkiye saatine göredir.', ''];
  if (!matches.length) lines.push('Bu tarihte kaynakta başlayan Avrupa Ligi maçı bulunmadı.');
  for (const m of matches) {
    lines.push(`${m.home} ${m.completed ? `${m.homeScore ?? '?'}–${m.awayScore ?? '?'}` : '(sonuç kesinleşmedi)'} ${m.away}${m.league.endsWith('_qual') ? ' [Ön eleme]' : ''}`);
    if (!m.completed) lines.push(`Durum: ${statusText(m)}`);
    if (m.homeShootout !== null && m.awayShootout !== null) lines.push(`Seri penaltılar: ${m.homeShootout}–${m.awayShootout} (gol/asist listesine dahil değil).`);
    if (m.completed && m.homeScore === '0' && m.awayScore === '0') lines.push('Gol olmadı.');
    for (const g of m.goals) {
      lines.push(`${g.minute} Gol: ${g.scorer.name}${g.ownGoal ? ' [Kendi kalesine]' : g.penalty ? ' [Penaltı]' : ''} | maç reytingi: veri yok`);
      lines.push(g.assist ? `${g.minute} Asist: ${g.assist.name} | maç reytingi: veri yok` : `Asist: ${g.ownGoal ? 'uygulanmaz' : 'yok / kaynakta belirtilmedi'}`);
    }
    for (const w of m.warnings) lines.push(`Veri notu: ${w}`);
    lines.push('');
  }
  lines.push('Kaynak: ESPN. Asist dakikası ilgili golün dakikasıdır.', 'Oyuncu maç reytingleri: bu ücretsiz kaynakta veri yok.');
  return lines.join('\n');
}
// URL uzunluğunu sınırlarken tüm satırlar ve Türkçe karakterler korunur.
function splitShare(text) {
  const parts = []; let current = '';
  for (const line of text.split('\n')) {
    let rest = line;
    while (encodeURIComponent(rest).length > 5200) {
      if (current) { parts.push(current); current = ''; }
      const chars = [...rest]; let piece = '';
      while (chars.length && encodeURIComponent(piece + chars[0]).length < 5200) piece += chars.shift();
      parts.push(piece); rest = chars.join('');
    }
    if (current && encodeURIComponent(`${current}\n${rest}`).length > 5200) { parts.push(current); current = ''; }
    current = current ? `${current}\n${rest}` : rest;
  }
  if (current) parts.push(current);
  return parts.map((part, i) => parts.length > 1 ? `Avrupa Ligi (${i + 1}/${parts.length})\n${part}` : part);
}
function renderPart() {
  $('part-count').textContent = `Parça ${state.part + 1} / ${state.parts.length}`;
  $('prev-part').disabled = state.part === 0; $('next-part').disabled = state.part === state.parts.length - 1;
  $('share-text').value = state.parts[state.part];
  $('whatsapp-link').href = `https://wa.me/?text=${encodeURIComponent(state.parts[state.part])}`;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Özet panoya kopyalandı.'); }
  catch {
    if (!$('share-dialog').open) { state.parts = splitShare(text); state.part = 0; renderPart(); $('share-dialog').showModal(); }
    $('share-text').focus(); $('share-text').select(); toast('Metni seçtim. Kopyalama menüsünü kullanabilirsin.');
  }
}
$('date').addEventListener('change', () => loadDay($('date').value));
$('prev-day').addEventListener('click', () => loadDay(shift(state.date, -1)));
$('next-day').addEventListener('click', () => loadDay(shift(state.date, 1)));
$('yesterday').addEventListener('click', () => loadDay(state.yesterday));
$('refresh').addEventListener('click', () => loadDay(state.date, true));
$('qualifiers').addEventListener('change', () => loadDay(state.date));
$('search').addEventListener('input', e => { state.query = e.target.value; render(); });
$('matches').addEventListener('click', async e => {
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) { const key = toggle.dataset.toggle; state.expanded.has(key) ? state.expanded.delete(key) : state.expanded.add(key); render(); return; }
  const retry = e.target.closest('[data-retry]');
  if (retry) {
    const detail = state.details.get(retry.dataset.retry);
    if (!detail) return;
    detail.status = 'loading'; render();
    await loadDetail(detail.match, state.generation, state.controller.signal, true); return;
  }
  if (e.target.closest('[data-refresh]')) loadDay(state.date, true);
});
$('copy').addEventListener('click', () => copyText(state.fullSummary));
$('share').addEventListener('click', () => {
  state.parts = splitShare(state.fullSummary); state.part = 0; renderPart();
  $('native-share').hidden = typeof navigator.share !== 'function'; $('share-dialog').showModal();
});
$('close-share').addEventListener('click', () => $('share-dialog').close());
$('prev-part').addEventListener('click', () => { if (state.part > 0) { state.part--; renderPart(); } });
$('next-part').addEventListener('click', () => { if (state.part < state.parts.length - 1) { state.part++; renderPart(); } });
$('copy-part').addEventListener('click', () => copyText(state.parts[state.part]));
$('native-share').addEventListener('click', async () => {
  try { await navigator.share({ title: 'Avrupa Ligi günlük özeti', text: state.fullSummary }); }
  catch (e) { if (e.name !== 'AbortError') toast('Paylaşım açılamadı; metni kopyalayabilirsin.'); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const today = localDate();
  if (today !== state.today) {
    const wasYesterday = state.date === state.yesterday;
    state.today = today; state.yesterday = shift(today, -1);
    if (wasYesterday) loadDay(state.yesterday); else setTitle();
  }
});
state.today = localDate(); state.yesterday = shift(state.today, -1);
loadDay(state.yesterday);
