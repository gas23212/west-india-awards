import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import nominations from '../public/nominations.json' with { type: 'json' };

const root = new URL('../', import.meta.url);
const read = (file, encoding = 'utf8') => readFile(new URL(file, root), encoding);
const output = new URL('dist/', root);
const html = await read('public/index.html');
await mkdir(output, { recursive: true });

if (process.argv[2] === '--demo') {
  const [css, app, offline, catalog, mark, mascot, bug] = await Promise.all([
    read('public/style.css'), read('public/app.js'), read('public/demo.js'), read('worker/catalog.js'),
    read('public/assets/mark.png', 'base64'), read('public/assets/mascot.webp', 'base64'), read('public/assets/bug.webp', 'base64'),
  ]);
  const catalogFunctions = catalog.replace(/^(import |export \{)[^\n]*\n/gm, '').replace(/^export /gm, '');
  const script = '(function () {\nconst nominations = ' + JSON.stringify(nominations) + ';\n'
    + catalogFunctions + '\n' + offline + '\n})();\n' + app;
  new Script(script);
  const page = html
    .replaceAll('assets/mark.png', 'data:image/png;base64,' + mark)
    .replaceAll('assets/mascot.webp', 'data:image/webp;base64,' + mascot)
    .replaceAll('assets/bug.webp', 'data:image/webp;base64,' + bug)
    .replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + css + '\n</style>')
    .replace('  <script defer src="config.js"></script>\n', '')
    .replace('  <script defer src="app.js"></script>\n', '')
    .replace('</body>', () => '<script>\n' + script + '\n</script>\n</body>');
  await writeFile(new URL('west-india-awards-demo.html', output), page);
} else {
  const configured = process.env.AWARDS_API_ORIGIN?.trim() ?? '';
  const endpoint = configured ? new URL(configured) : null;
  if (endpoint && (endpoint.protocol !== 'https:' || endpoint.pathname !== '/' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)) {
    throw new Error('AWARDS_API_ORIGIN должен быть HTTPS-адресом Worker без пути.');
  }
  const api = endpoint?.origin ?? '';
  const csp = "default-src 'self'; connect-src 'self'" + (api ? ' ' + api : '')
    + "; form-action 'self'; base-uri 'none'; object-src 'none'; img-src 'self'";
  const page = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="' + csp + '">');
  const pages = new URL('pages/', output);
  await mkdir(pages, { recursive: true });
  await Promise.all([
    writeFile(new URL('index.html', pages), page),
    writeFile(new URL('config.js', pages), 'window.WEST_INDIA_API_ORIGIN = ' + JSON.stringify(api) + ';\n'),
    writeFile(new URL('.nojekyll', pages), ''),
    cp(new URL('public/assets/', root), new URL('assets/', pages), { recursive: true }),
    cp(new URL('public/app.js', root), new URL('app.js', pages)),
    cp(new URL('public/nominations.json', root), new URL('nominations.json', pages)),
    cp(new URL('public/style.css', root), new URL('style.css', pages)),
  ]);
}
