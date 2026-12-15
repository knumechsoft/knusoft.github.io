// 로컬 미리보기 도구 (Ruby 없이 Node만으로 사이트를 만들어 봅니다)
//
//   cd tools
//   npm install            (처음 한 번)
//   node preview.mjs           _site/ 폴더에 사이트를 만듭니다
//   node preview.mjs --serve   만든 뒤 http://localhost:4173 에서 보여 줍니다
//
// 실제 홈페이지는 GitHub Pages가 Jekyll로 만듭니다. 이 도구는 같은 템플릿을
// liquidjs + markdown-it 으로 흉내 내는 것이라 세부 출력이 조금 다를 수 있습니다.
// 올리기 전에 화면을 확인하는 용도로만 쓰세요.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { Liquid } from 'liquidjs';
import MarkdownIt from 'markdown-it';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '_site');
const PORT = 4173;

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const md = new MarkdownIt({ html: true });

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function splitFrontMatter(text) {
  const m = FRONT_MATTER.exec(text);
  if (!m) return null;
  return { data: yaml.load(m[1]) || {}, body: m[2] };
}

// YAML 날짜(2025-07-01)를 이 컴퓨터의 시간대 기준 자정으로 맞춥니다.
function toLocalDate(value) {
  if (value instanceof Date) {
    return new Date(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(value || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function walk(dir, visit, rel = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), visit, relPath);
    else visit(path.join(dir, entry.name), relPath);
  }
}

function loadSite() {
  const config = yaml.load(read(path.join(root, '_config.yml'))) || {};
  // GitHub Pages가 채워 주는 주소를 흉내 냅니다. 저장소 이름이 붙는 주소(예: /lab-site)를
  // 시험하려면 PREVIEW_BASEURL 환경 변수에 그 경로를 넣고 만들면 됩니다.
  const site = { ...config, url: '', baseurl: process.env.PREVIEW_BASEURL || '', time: new Date(), data: {} };

  const dataDir = path.join(root, '_data');
  if (fs.existsSync(dataDir)) {
    for (const name of fs.readdirSync(dataDir)) {
      const ext = path.extname(name).toLowerCase();
      const full = path.join(dataDir, name);
      if (ext === '.yml' || ext === '.yaml') site.data[path.basename(name, ext)] = yaml.load(read(full));
      if (ext === '.json') site.data[path.basename(name, ext)] = JSON.parse(read(full));
    }
  }

  for (const name of Object.keys(config.collections || {})) {
    const dir = path.join(root, `_${name}`);
    const docs = [];
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir).sort()) {
        if (!/\.(md|markdown|html)$/i.test(file)) continue;
        const parsed = splitFrontMatter(read(path.join(dir, file)));
        if (!parsed) continue;
        const fromName = /^(\d{4}-\d{1,2}-\d{1,2})-/.exec(file);
        const date = toLocalDate(parsed.data.date) || toLocalDate(fromName && fromName[1]) || site.time;
        docs.push({ ...parsed.data, date, content: parsed.body, path: `_${name}/${file}`, relative_path: `_${name}/${file}` });
      }
    }
    // Jekyll과 같은 순서: 날짜, 그다음 파일 경로
    docs.sort((a, b) => a.date - b.date || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    site[name] = docs;
  }
  return site;
}

function makeEngine(site) {
  const engine = new Liquid({
    root: [path.join(root, '_includes')],
    jekyllInclude: true,
    dynamicPartials: false,
    strictFilters: true,
  });
  const withBase = (value) => {
    const p = String(value == null ? '' : value);
    if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return p;
    return site.baseurl + (p.startsWith('/') ? p : `/${p}`);
  };
  engine.registerFilter('relative_url', withBase);
  engine.registerFilter('absolute_url', (value) => {
    const p = String(value == null ? '' : value);
    return /^[a-z][a-z0-9+.-]*:/i.test(p) ? p : site.url + withBase(p);
  });
  engine.registerFilter('markdownify', (value) => md.render(String(value == null ? '' : value)));
  engine.registerFilter('jsonify', (value) => JSON.stringify(value));
  return engine;
}

async function build() {
  const site = loadSite();
  const engine = makeEngine(site);
  const exclude = new Set(['tools', 'node_modules', 'Gemfile', 'Gemfile.lock', ...(site.exclude || [])]);
  const layouts = new Map();

  function layout(name) {
    if (!layouts.has(name)) {
      const parsed = splitFrontMatter(read(path.join(root, '_layouts', `${name}.html`)));
      layouts.set(name, parsed || { data: {}, body: read(path.join(root, '_layouts', `${name}.html`)) });
    }
    return layouts.get(name);
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  const jobs = [];
  walk(root, (full, rel) => {
    const top = rel.split('/')[0];
    if (top.startsWith('_') || top.startsWith('.') || exclude.has(top)) return;
    jobs.push({ full, rel });
  });

  let pages = 0;
  let files = 0;
  for (const { full, rel } of jobs) {
    const isText = /\.(html|md|markdown|txt|xml|json|css|js)$/i.test(rel);
    const parsed = isText ? splitFrontMatter(read(full)) : null;
    if (!parsed) {
      const dest = path.join(outDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(full, dest);
      files += 1;
      continue;
    }
    const isMarkdown = /\.(md|markdown)$/i.test(rel);
    const outRel = (parsed.data.permalink || `/${isMarkdown ? rel.replace(/\.(md|markdown)$/i, '.html') : rel}`).replace(/^\//, '');
    const url = `/${outRel}`.replace(/(^|\/)index\.html$/, '$1');
    const page = { ...parsed.data, url, path: rel };
    let content = await engine.parseAndRender(parsed.body, { site, page });
    if (isMarkdown) content = md.render(content);
    let layoutName = parsed.data.layout;
    while (layoutName && layoutName !== 'null' && layoutName !== 'none') {
      const tpl = layout(layoutName);
      content = await engine.parseAndRender(tpl.body, { site, page, content, layout: tpl.data });
      layoutName = tpl.data.layout;
    }
    const dest = path.join(outDir, outRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
    pages += 1;
  }
  return { pages, files };
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.ico': 'image/x-icon',
};

function serve() {
  http.createServer(async (req, res) => {
    try {
      let rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      if (rel.endsWith('.html')) await build(); // 페이지를 열 때마다 다시 만들어 최신 내용을 보여 줍니다
      let file = path.join(outDir, rel);
      if (!file.startsWith(outDir)) throw new Error('bad path');
      let status = 200;
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(outDir, '404.html');
        status = 404;
      }
      res.writeHead(status, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`미리보기를 만들지 못했습니다.\n\n${err.stack || err}`);
    }
  }).listen(PORT, () => console.log(`미리보기: http://localhost:${PORT}`));
}

try {
  const result = await build();
  console.log(`_site 에 페이지 ${result.pages}개, 파일 ${result.files}개를 만들었습니다.`);
  if (process.argv.includes('--serve')) serve();
} catch (err) {
  console.error(err.stack || err);
  process.exitCode = 1;
}
