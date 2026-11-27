import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const downloadOriginal = await read('app/download.html');
const downloadStyle = downloadOriginal.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
const constants = {
  PAGE_HTML: await read('app/index.html'), PAGE_CSS: await read('app/app.css'), PAGE_JS: await read('app/app.js'),
  COMPETITION_LOGOS: { europa: await read('app/assets/europa-league.svg'), champions: await read('app/assets/champions-league.svg') },
  DOWNLOAD_HTML: downloadOriginal.replace(/<style>[\s\S]*?<\/style>/, '<link rel="stylesheet" href="/download.css">'),
  DOWNLOAD_CSS: downloadStyle, QUICK_START: await read('app/BASLANGIC.txt'),
  PACKAGE_ZIP: (await readFile(new URL('../app/europa-daily.zip', import.meta.url))).toString('base64'),
};
const core = (await read('worker/core.js')).replace(/^export /gm, '');
const worker = (await read('worker/index.js')).replace(/^import .+;\r?\n/m, '');
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../dist/server/', import.meta.url), { recursive: true });
await mkdir(new URL('../dist/.openai/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/server/index.js', import.meta.url),
  Object.entries(constants).map(([key, value]) => `const ${key}=${JSON.stringify(value)};`).join('\n') + '\n' + core + '\n' + worker);
await writeFile(new URL('../dist/.openai/hosting.json', import.meta.url), await read('.openai/hosting.json'));
console.log('Worker artifact built.');
