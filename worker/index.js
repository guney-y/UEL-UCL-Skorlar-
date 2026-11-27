import { dateInIstanbul, shiftDate, validateDate, loadReport, loadMatch, LEAGUES, COMPETITIONS } from './core.js';

// HTML, CSS, uygulama kodu ve indirme dosyaları build sırasında tek modüle eklenir.
function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}
async function cached(url, make, ctx) {
  const key = new Request(`${url.origin}${url.pathname}?${url.searchParams.toString()}&v=3`);
  let cache;
  if (!url.searchParams.has('refresh')) {
    try {
      // Önbellek bu barındırma ortamında kapalı olabilir. Getter, okuma ve
      // kayıt çözümleme hataları kaynak isteğini engellememeli.
      cache = globalThis.caches?.default;
      const hit = cache ? await cache.match(key) : null;
      if (hit) return json({ ...await hit.json(), cached: true });
    } catch {
      cache = undefined;
    }
  }
  // Kaynak hataları yalnızca kendi hata akışına gider; boş gün sayılmaz.
  const value = await make();
  if (cache) {
    try {
      const response = new Response(JSON.stringify(value), { headers: {
        'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300',
      } });
      const save = Promise.resolve(cache.put(key, response)).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(save); else await save;
    } catch {
      // Senkron yazma veya zamanlama hatası, alınmış veriyi kaybettirmez.
    }
  }
  return json({ ...value, cached: false });
}
function asset(body, type, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=0, must-revalidate',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://a.espncdn.com; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com",
  } });
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!['GET', 'HEAD'].includes(request.method)) return json({ error: 'Desteklenmeyen istek.' }, 405);
    if (url.pathname === '/api/report') {
      const date = url.searchParams.get('date') || shiftDate(dateInIstanbul(), -1);
      const competition = url.searchParams.get('competition') || 'europa';
      if (!Object.hasOwn(COMPETITIONS, competition)) return json({ error: 'Geçersiz turnuva seçimi.' }, 400);
      try { validateDate(date); } catch (e) { return json({ error: e.message }, 400); }
      try { return await cached(url, () => loadReport(date, url.searchParams.get('qualifiers') !== '0', fetch, competition), ctx); }
      catch (e) { return json({ error: e.message }, 502); }
    }
    if (url.pathname === '/api/match') {
      const id = url.searchParams.get('id') || '', league = url.searchParams.get('league') || '';
      if (!/^\d{1,15}$/.test(id) || !LEAGUES.includes(league)) return json({ error: 'Geçersiz maç seçimi.' }, 400);
      try { return await cached(url, () => loadMatch(id, league), ctx); }
      catch (e) { return json({ error: e.message }, 502); }
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'Kayıt bulunamadı.' }, 404);
    if (url.pathname === '/' || url.pathname === '/index.html') return asset(PAGE_HTML, 'text/html; charset=utf-8');
    if (url.pathname === '/app.css') return asset(PAGE_CSS, 'text/css; charset=utf-8');
    if (url.pathname === '/app.js') return asset(PAGE_JS, 'application/javascript; charset=utf-8');
    if (url.pathname === '/assets/europa-league.svg') return asset(COMPETITION_LOGOS.europa, 'image/svg+xml; charset=utf-8');
    if (url.pathname === '/assets/champions-league.svg') return asset(COMPETITION_LOGOS.champions, 'image/svg+xml; charset=utf-8');
    if (url.pathname === '/paket') return asset(DOWNLOAD_HTML, 'text/html; charset=utf-8');
    if (url.pathname === '/download.css') return asset(DOWNLOAD_CSS, 'text/css; charset=utf-8');
    if (url.pathname === '/BASLANGIC.txt') return asset(QUICK_START, 'text/plain; charset=utf-8');
    if (url.pathname === '/europa-daily.zip') {
      const bytes = Uint8Array.from(atob(PACKAGE_ZIP), c => c.charCodeAt(0));
      return new Response(request.method === 'HEAD' ? null : bytes, { headers: {
        'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="europa-daily.zip"',
        'Content-Length': String(bytes.length), 'Cache-Control': 'private, no-store',
      } });
    }
    if (url.pathname === '/favicon.ico') return new Response(null, { status: 204 });
    return asset('Sayfa bulunamadı.', 'text/plain; charset=utf-8', 404);
  },
};
