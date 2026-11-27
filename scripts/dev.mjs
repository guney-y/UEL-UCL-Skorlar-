import { createServer } from 'node:http';
import { setGlobalProxyFromEnv } from 'node:http';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
setGlobalProxyFromEnv();
execFileSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
const { default: worker } = await import(pathToFileURL(process.cwd() + '/dist/server/index.js'));
const arg = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const port = Number(arg('--port') || process.env.PORT || 3000);
const host = arg('--host') || '0.0.0.0';
createServer(async (req, res) => {
  try {
    const response = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Preview request failed');
  }
}).listen(port, host, () => console.log(`Europa Daily dev listening on ${host}:${port}`));
