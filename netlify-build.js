/* ============================================================
   Netlify 构建脚本
   只把「前台静态文件」复制到 dist/，排除 cms/ 后台（含账号密码、
   服务器代码、node_modules），避免这些内容被公开访问。

   用法：node netlify-build.js
   Netlify 配置见根目录 netlify.toml
   ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');

/* 需要复制到前台的目录 */
const COPY_DIRS = ['assets', 'zh', 'share', 'kcms-uploads'];
/* 需要复制到前台的根目录文件类型 */
const COPY_ROOT_EXT = ['.html'];
/* 永远不复制 */
const SKIP = new Set(['cms', 'dist', 'node_modules', '.git', '.continue', 'backup']);

function rmrf(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p)) rmrf(path.join(p, f));
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

function copyDir(src, dst) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) n += copyDir(s, d);
    else {
      /* 跳过系统垃圾文件 */
      if (/^(Thumbs\.db|\.DS_Store)$/i.test(e.name)) continue;
      fs.copyFileSync(s, d);
      n++;
    }
  }
  return n;
}

console.log('== Netlify 构建开始 ==');
rmrf(DIST);
fs.mkdirSync(DIST, { recursive: true });

let total = 0;

/* 1. 前台目录 */
for (const d of COPY_DIRS) {
  const src = path.join(ROOT, d);
  if (!fs.existsSync(src)) { console.log('  跳过（不存在）: ' + d); continue; }
  const n = copyDir(src, path.join(DIST, d));
  console.log('  ' + d + '/  -> ' + n + ' 个文件');
  total += n;
}

/* 2. 根目录 HTML */
let htmlCount = 0;
for (const f of fs.readdirSync(ROOT)) {
  const full = path.join(ROOT, f);
  if (!fs.statSync(full).isFile()) continue;
  if (!COPY_ROOT_EXT.includes(path.extname(f).toLowerCase())) continue;
  fs.copyFileSync(full, path.join(DIST, f));
  htmlCount++;
}
console.log('  根目录 HTML -> ' + htmlCount + ' 个文件');
total += htmlCount;

/* 3. 站点图标等根目录零散文件 */
const EXTRA_ROOT = ['favicon.ico', 'robots.txt', 'site.webmanifest'];
for (const f of EXTRA_ROOT) {
  const full = path.join(ROOT, f);
  if (fs.existsSync(full)) { fs.copyFileSync(full, path.join(DIST, f)); console.log('  + ' + f); total++; }
}

/* 4. 生成 _redirects：/kcms-uploads 已在 dist 内，无需重写；
      这里只兜底 404 与目录索引 */
const redirects = [
  '# 自动生成：/kcms-uploads/* 已在 dist 内，无需重定向',
  ''
].join('\n');
fs.writeFileSync(path.join(DIST, '_redirects'), redirects, 'utf8');

/* 5. 安全兜底：明确禁止访问后台路径 */
const headers = [
  '/*',
  '  X-Content-Type-Options: nosniff',
  '',
  '/cms/*',
  '  status: 404'
].join('\n');
fs.writeFileSync(path.join(DIST, '_headers'), headers, 'utf8');

/* 体积统计 */
function dirSize(p) {
  let s = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const full = path.join(p, e.name);
    s += e.isDirectory() ? dirSize(full) : fs.statSync(full).size;
  }
  return s;
}
const mb = (dirSize(DIST) / 1048576).toFixed(1);
console.log('== 完成：' + total + ' 个文件，dist/ 共 ' + mb + ' MB ==');
