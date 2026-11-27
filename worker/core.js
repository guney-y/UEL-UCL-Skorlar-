export const LEAGUES = ['uefa.europa', 'uefa.europa_qual'];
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
  const goals = [], seen = new Set(), warnings = [];
  for (const play of summary.keyEvents || []) {
    if (play.shootout || !play.scoringPlay || play.type?.type === 'goal-cancelled') continue;
    if (play.id && seen.has(play.id)) continue;
    if (play.id) seen.add(play.id);
    const participants = play.participants || [];
    const ownGoal = /own.?goal/i.test(`${play.type?.type || ''} ${play.type?.text || ''} ${play.text || ''}`);
    const scorer = participants[0]?.athlete, assist = ownGoal ? null : participants[1]?.athlete;
    goals.push({ id: String(play.id || ''), minute: play.clock?.displayValue || 'Dakika verisi yok',
      team: play.team?.displayName || '',
      scorer: { id: scorer?.id || null, name: scorer?.displayName || 'Golcü verisi yok', rating: null },
      assist: assist ? { id: assist.id || null, name: assist.displayName || 'Asistçi verisi yok', rating: null } : null,
      ownGoal, penalty: !ownGoal && /penalty/i.test(`${play.type?.type || ''} ${play.type?.text || ''}`),
    });
  }
  const homeScore = scoreOf(home), awayScore = scoreOf(away);
  if (state.completed && (homeScore === null || awayScore === null)) warnings.push('Kesin skor verisi eksik.');
  const total = homeScore !== null && awayScore !== null ? Number(homeScore) + Number(awayScore) : NaN;
  if (Array.isArray(summary.keyEvents) && state.completed && Number.isFinite(total) && goals.length !== total) {
    warnings.push('Gol listesi skorla uyuşmuyor; kaynakta bazı olaylar eksik olabilir.');
  }
  if (summary.detailsRequested && !Array.isArray(summary.keyEvents) && state.completed && total > 0) {
    warnings.push('Gol ve asist ayrıntıları kaynakta bulunamadı.');
  }
  return {
    id: String(event.id), league, kickoff: event.date || competition.date,
    home: home.team.displayName, away: away.team.displayName,
    homeCrest: crest(home.team), awayCrest: crest(away.team),
    homeScore, awayScore, completed: state.completed, status: state.name || 'UNKNOWN',
    statusText: state.detail || state.description || '',
    homeShootout: home.shootoutScore === undefined ? null : String(home.shootoutScore),
    awayShootout: away.shootoutScore === undefined ? null : String(away.shootoutScore),
    goals, warnings, sourceUrl: `https://www.espn.com/soccer/match/_/gameId/${encodeURIComponent(event.id)}`,
  };
}

export async function loadReport(date, qualifiers = true, fetcher = fetch) {
  validateDate(date);
  const leagues = qualifiers ? LEAGUES : [LEAGUES[0]];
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
  return { date, timezone: 'Europe/Istanbul', source: 'ESPN', fetchedAt: new Date().toISOString(),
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
