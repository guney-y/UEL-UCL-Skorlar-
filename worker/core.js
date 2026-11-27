export const COMPETITIONS = {
  europa: { name: 'Avrupa Ligi', leagues: ['uefa.europa', 'uefa.europa_qual'] },
  champions: { name: 'Şampiyonlar Ligi', leagues: ['uefa.champions', 'uefa.champions_qual'] },
};
export const LEAGUES = Object.values(COMPETITIONS).flatMap(c => c.leagues);
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';

export function dateInIstanbul(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function shiftDate(date, delta) {
  return new Date(Date.parse(date) + delta * 86400000).toISOString().slice(0, 10);
}
export function validateDate(date, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date || date < '2000-01-01' || date > dateInIstanbul(now)) {
    throw new Error('Geçerli bir geçmiş tarih seç.');
  }
  return date;
}

export async function getSource(league, path, fetcher = fetch) {
  if (!LEAGUES.includes(league)) throw new Error('Desteklenmeyen turnuva.');
  let response;
  try {
    response = await fetcher(`${ESPN}/${league}/${path}`, {
      signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json' },
    });
  } catch { throw new Error('Veri kaynağına şu anda ulaşılamıyor. Biraz sonra yeniden dene.'); }
  if (!response.ok) throw new Error(`Veri kaynağı şu anda yanıt vermiyor (HTTP ${response.status}).`);
  let data;
  try { data = await response.json(); } catch { throw new Error('Veri kaynağından geçerli bir yanıt alınamadı.'); }
  if (!data || data.error || data.errors) throw new Error('Veri kaynağı bir hata bildirdi.');
  return data;
}

function scoreOf(competitor) {
  const s = competitor?.score;
  const v = typeof s === 'object' && s !== null ? s.value ?? s.displayValue : s;
  return v === undefined || v === null || v === '' ? null : String(v);
}
function crest(team) {
  const value = team?.logo || team?.logos?.[0]?.href || '';
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === 'a.espncdn.com' ? u.href : ''; }
  catch { return ''; }
}

export function normalize(event, summary, league) {
  const competition = summary.header?.competitions?.[0];
  const home = competition?.competitors?.find(t => t.homeAway === 'home');
  const away = competition?.competitors?.find(t => t.homeAway === 'away');
  const state = competition?.status?.type;
  if (!home?.team?.displayName || !away?.team?.displayName || typeof state?.completed !== 'boolean') {
    throw new Error('Maç bilgileri doğrulanamadı.');
  }
  const nameKey = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const sideForTeam = team => {
    if (!team) return null;
    for (const [side, entry] of [['home', home], ['away', away]]) {
      if (team.id && entry.team.id && String(team.id) === String(entry.team.id)) return side;
      if (team.displayName && nameKey(team.displayName) === nameKey(entry.team.displayName)) return side;
    }
    return null;
  };
  const memberships = new Map();
  for (const roster of summary.rosters || []) {
    const side = sideForTeam(roster.team);
    if (!side) continue;
    for (const member of roster.roster || []) {
      if (member.athlete?.id) memberships.set(String(member.athlete.id), side);
    }
  }
  const personSide = participant => memberships.get(String(participant?.athlete?.id)) ||
    sideForTeam(participant?.athlete?.team) || sideForTeam(participant?.team);
  const goals = [], redCards = [], seen = new Set(), warnings = [];
  const eventsAvailable = Array.isArray(summary.keyEvents);
  for (const [order, play] of (summary.keyEvents || []).entries()) {
    if (play.id && seen.has(String(play.id))) continue;
    if (play.id) seen.add(String(play.id));
    const participants = play.participants || [];
    const eventSide = sideForTeam(play.team);
    const typeKey = String(play.type?.type || play.type?.text || '').toLowerCase().replace(/[^a-z]/g, '');
    const secondYellow = ['yellowredcard', 'secondyellowcard', 'secondyellow', 'secondyellowredcard'].includes(typeKey);
    if (typeKey === 'redcard' || secondYellow) {
      const player = participants[0]?.athlete;
      redCards.push({ id: String(play.id || ''), minute: play.clock?.displayValue || 'Dakika verisi yok', order,
        side: personSide(participants[0]) || eventSide,
        player: { id: player?.id || null, name: player?.displayName || 'Oyuncu verisi yok' },
        kind: secondYellow ? 'second-yellow' : 'direct' });
    }
    if (play.shootout || !play.scoringPlay || play.type?.type === 'goal-cancelled') continue;
    const ownGoal = /own.?goal/i.test(`${play.type?.type || ''} ${play.type?.text || ''} ${play.text || ''}`);
    const scorer = participants[0]?.athlete, assist = ownGoal ? null : participants[1]?.athlete;
    // Kendi kalesine golde olayın takımı golün yazıldığı taraf olabilir.
    // Oyuncunun kadrosu doğrulanmadan rakibe ya da ev sahibine atanmaz.
    const scorerSide = personSide(participants[0]) || (ownGoal ? null : eventSide);
    const assistSide = assist ? personSide(participants[1]) || eventSide : null;
    goals.push({ id: String(play.id || ''), minute: play.clock?.displayValue || 'Dakika verisi yok',
      team: play.team?.displayName || '', side: scorerSide, order,
      scorer: { id: scorer?.id || null, name: scorer?.displayName || 'Golcü verisi yok', side: scorerSide },
      assist: assist ? { id: assist.id || null, name: assist.displayName || 'Asistçi verisi yok', side: assistSide } : null,
      ownGoal, penalty: !ownGoal && /penalty/i.test(`${play.type?.type || ''} ${play.type?.text || ''}`),
    });
  }
  const homeScore = scoreOf(home), awayScore = scoreOf(away);
  if (state.completed && (homeScore === null || awayScore === null)) warnings.push('Kesin skor verisi eksik.');
  const total = homeScore !== null && awayScore !== null ? Number(homeScore) + Number(awayScore) : NaN;
  if (Array.isArray(summary.keyEvents) && state.completed && Number.isFinite(total) && goals.length !== total) {
    warnings.push('Gol listesi skorla uyuşmuyor; kaynakta bazı olaylar eksik olabilir.');
  }
  if (summary.detailsRequested && !eventsAvailable) {
    warnings.push('Maç olayları kaynakta bulunamadı; gol, asist ve kart listesi doğrulanamadı.');
  }
  if (goals.some(g => !g.scorer.side || (g.assist && !g.assist.side)) || redCards.some(c => !c.side)) {
    warnings.push('Bazı oyuncuların takımı doğrulanamadı; bu olaylar ayrı listelendi.');
  }
  return {
    id: String(event.id), league, kickoff: event.date || competition.date,
    home: home.team.displayName, away: away.team.displayName,
    homeId: home.team.id ? String(home.team.id) : null, awayId: away.team.id ? String(away.team.id) : null,
    homeCrest: crest(home.team), awayCrest: crest(away.team),
    homeScore, awayScore, completed: state.completed, status: state.name || 'UNKNOWN',
    statusText: state.detail || state.description || '',
    homeShootout: home.shootoutScore === undefined ? null : String(home.shootoutScore),
    awayShootout: away.shootoutScore === undefined ? null : String(away.shootoutScore),
    goals, redCards, eventsAvailable, warnings, sourceUrl: `https://www.espn.com/soccer/match/_/gameId/${encodeURIComponent(event.id)}`,
  };
}

export async function loadReport(date, qualifiers = true, fetcher = fetch, competition = 'europa') {
  validateDate(date);
  if (!Object.hasOwn(COMPETITIONS, competition)) throw new Error('Geçersiz turnuva seçimi.');
  const family = COMPETITIONS[competition];
  const leagues = qualifiers ? family.leagues : [family.leagues[0]];
  const unique = new Map();
  // Ayrıntılar ayrı isteklerle alınır; kalabalık maç günleri tek istek sınırına takılmaz.
  for (const league of leagues) {
    const boards = await Promise.all([-1, 0, 1].map(delta =>
      getSource(league, `scoreboard?dates=${shiftDate(date, delta).replaceAll('-', '')}&limit=1000`, fetcher)));
    for (const board of boards) {
      if (!Array.isArray(board.events) || !Array.isArray(board.leagues) ||
        !board.leagues.some(l => l.slug === league)) throw new Error('Fikstür listesi doğrulanamadı; maç yok sonucu verilmedi.');
      if (board.events.length >= 1000) throw new Error('Fikstür listesi eksik olabilir; yeniden dene.');
      for (const event of board.events) {
        if (!event.id || !event.date || !Number.isFinite(Date.parse(event.date))) throw new Error('Maç tarihi doğrulanamadı.');
        if (dateInIstanbul(new Date(event.date)) !== date) continue;
        unique.set(`${league}:${event.id}`, normalize(event, { header: { competitions: event.competitions } }, league));
      }
    }
  }
  return { date, competition, competitionName: family.name, timezone: 'Europe/Istanbul', source: 'ESPN', fetchedAt: new Date().toISOString(),
    matches: [...unique.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff)) };
}

export async function loadMatch(id, league, fetcher = fetch) {
  if (!/^\d{1,15}$/.test(id) || !LEAGUES.includes(league)) throw new Error('Geçersiz maç seçimi.');
  const summary = await getSource(league, `summary?event=${encodeURIComponent(id)}`, fetcher);
  if (String(summary.header?.id) !== id || summary.header?.league?.slug !== league) {
    throw new Error('Maç kaydı doğrulanamadı.');
  }
  return normalize({ id, date: summary.header.competitions?.[0]?.date }, { ...summary, detailsRequested: true }, league);
}

// Telegram tek mesajda en fazla 4096 karakter kabul eder; satırlar mümkün olduğunca bölünmeden korunur.
export const TELEGRAM_LIMIT = 4096;
export const TELEGRAM_MAX_TEXT = 40000;
export function telegramChunks(text, limit = TELEGRAM_LIMIT) {
  const parts = []; let current = '';
  for (const line of String(text).split('\n')) {
    let rest = [...line];
    while (rest.length > limit) {
      if (current) { parts.push(current); current = ''; }
      parts.push(rest.slice(0, limit).join('')); rest = rest.slice(limit);
    }
    const joined = current ? `${current}\n${rest.join('')}` : rest.join('');
    if (current && [...joined].length > limit) { parts.push(current); current = rest.join(''); }
    else current = joined;
  }
  if (current.trim()) parts.push(current);
  return parts;
}
export function telegramConfig(env) {
  const token = env?.TELEGRAM_BOT_TOKEN, chatId = env?.TELEGRAM_CHAT_ID;
  return token && chatId ? { token: String(token), chatId: String(chatId) } : null;
}
// Bot anahtarı ve alıcı yalnızca sunucu ortam değişkenlerinden okunur; istemci alıcı seçemez.
export async function sendTelegram(text, config, fetcher = fetch) {
  const parts = telegramChunks(text);
  for (const [i, part] of parts.entries()) {
    let response, body;
    try {
      response = await fetcher(`https://api.telegram.org/bot${config.token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: config.chatId, text: part, disable_web_page_preview: true }),
      });
      body = await response.json();
    } catch {
      throw new Error(`Telegram'a ulaşılamadı (${i}/${parts.length} parça gönderildi).`);
    }
    if (!response.ok || !body?.ok) {
      const reason = typeof body?.description === 'string' ? body.description.slice(0, 200) : `HTTP ${response.status}`;
      throw new Error(`Telegram mesajı reddetti: ${reason} (${i}/${parts.length} parça gönderildi).`);
    }
  }
  return parts.length;
}
