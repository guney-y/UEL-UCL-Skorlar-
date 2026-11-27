import { createServer } from 'node:http';
import { setGlobalProxyFromEnv } from 'node:http';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
setGlobalProxyFromEnv();
// Yerelde TELEGRAM_BOT_TOKEN ve TELEGRAM_CHAT_ID .env dosyasından okunabilir (git'e eklenmez).
if (existsSync('.env')) process.loadEnvFile('.env');
execFileSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
const { default: worker } = await import(pathToFileURL(process.cwd() + '/dist/server/index.js'));
const arg = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const port = Number(arg('--port') || process.env.PORT || 3000);
const host = arg('--host') || '0.0.0.0';
const env = { TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID };
const readBody = req => new Promise((resolve, reject) => {
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > 256 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
});
createServer(async (req, res) => {
  try {
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    const headers = Object.entries(req.headers).filter(([, v]) => typeof v === 'string');
    const response = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`,
      { method: req.method, headers, body: hasBody ? await readBody(req) : undefined }), env, {});
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Preview request failed');
  }
}).listen(port, host, () => console.log(`Europa Daily dev listening on ${host}:${port}${env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? ' · Telegram botu hazır' : ' · Telegram botu yapılandırılmadı'}`));
