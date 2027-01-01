/* 无头自检：数据正确性 + 回测数学 + DOM 绑定一致性 */
const fs = require('fs');
const path = 'E:/3D/';

global.window = {};
eval(fs.readFileSync(path + 'data/data.js', 'utf8'));
const RAW = global.window.LOTTERY_DATA;
const D = RAW.rows.map(r => {
  const a = r[2], b = r[3], c = r[4];
  return { code: r[0], date: r[1], a, b, c, sum: a + b + c,
    span: Math.max(a, b, c) - Math.min(a, b, c),
    shape: (a === b && b === c) ? '豹子' : ((a === b || b === c || a === c) ? '组三' : '组六') };
});
const N = D.length;

function line(t) { console.log('\n== ' + t + ' =='); }

line('数据完整性');
console.log('期数:', N, '| 区间:', D[0].code, D[0].date, '->', D[N - 1].code, D[N - 1].date);
let dup = 0, bad = 0;
const seen = new Set();
for (const d of D) {
  if (seen.has(d.code)) dup++;
  seen.add(d.code);
  if (d.a < 0 || d.a > 9 || d.b < 0 || d.b > 9 || d.c < 0 || d.c > 9) bad++;
}
console.log('重复期号:', dup, '| 非法号码:', bad);
const gaps = [];
for (let i = 1; i < N; i++) gaps.push(D[i].sum === 0 ? 0 : 0);
// 期号连续性（按数值差）
let bigJump = 0;
for (let i = 1; i < N; i++) {
  const diff = +D[i].code - +D[i - 1].code;
  if (diff > 2) bigJump++;
}
console.log('期号跳号(>2) 处:', bigJump);

line('统计口径校验（与理论值对比）');
const c3 = D.filter(d => d.shape === '组三').length;
const c6 = D.filter(d => d.shape === '组六').length;
const cb = D.filter(d => d.shape === '豹子').length;
const avgSum = D.reduce((a, d) => a + d.sum, 0) / N;
const avgSpan = D.reduce((a, d) => a + d.span, 0) / N;
const p = x => (x * 100).toFixed(2) + '%';
console.log('组六', c6, p(c6 / N), '(理论 72.00%)');
console.log('组三', c3, p(c3 / N), '(理论 27.00%)');
console.log('豹子', cb, p(cb / N), '(理论 1.00%)');
console.log('平均和值', avgSum.toFixed(2), '(理论 13.50)');
console.log('平均跨度', avgSpan.toFixed(2), '(理论 4.95)');

line('位置分布');
for (const [pi, name] of [[0, '百位'], [1, '十位'], [2, '个位']]) {
  const cnt = new Array(10).fill(0);
  D.forEach(d => cnt[pi === 0 ? d.a : pi === 1 ? d.b : d.c]++);
  console.log(name, cnt.join(' '), '| max/min 偏差', (Math.max(...cnt) - Math.min(...cnt)));
}

line('回测引擎校验');
const ALLD = () => [1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
const only = d => { const a = new Array(10).fill(0); a[d] = 1; return a; };
const SHAPE = d => d.shape;
function covered(sel) {
  let n = 0;
  for (let a = 0; a < 10; a++) if (sel[0][a])
    for (let b = 0; b < 10; b++) if (sel[1][b])
      for (let c = 0; c < 10; c++) if (sel[2][c]) n++;
  return n;
}
function backtest(sel, periods) {
  const cov = covered(sel), cost = cov * 2, prize = 1000;
  const start = Math.max(0, N - periods);
  let cap = Math.max(10000, Math.ceil(cost * (N - start) / 2));
  let hits = 0, maxMiss = 0, cur = 0;
  for (let i = start; i < N; i++) {
    const hit = sel[0][D[i].a] && sel[1][D[i].b] && sel[2][D[i].c];
    cap += hit ? prize - cost : -cost;
    if (hit) { hits++; cur = 0; } else { cur++; maxMiss = Math.max(maxMiss, cur); }
  }
  return { cov, hits, n: N - start, rate: hits / (N - start), theory: cov / 1000, net: prize * hits - cost * (N - start), maxMiss };
}
const cases = [
  ['2D 百十 = 0,0', [only(0), only(0), ALLD()]],
  ['2D 百十 = 3,7', [only(3), only(7), ALLD()]],
  ['1D 百位 = 8', [only(8), ALLD(), ALLD()]],
  ['直选 815', [only(8), only(1), only(5)]]
];
for (const [name, sel] of cases) {
  const r = backtest(sel, 200);
  console.log(name.padEnd(16), '覆盖', r.cov, '命中', r.hits + '/' + r.n,
    '实际', p(r.rate), '理论', p(r.theory), '净', r.net, '最大连挂', r.maxMiss);
}

line('DOM 绑定一致性');
const html = fs.readFileSync(path + 'index.html', 'utf8');
const js = fs.readFileSync(path + 'assets/app.js', 'utf8');
const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
const used = new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]));
const missing = [...used].filter(u => !ids.has(u));
console.log('页面 id 数量:', ids.size, '| JS 引用:', used.size, '| 缺失:', missing.length ? missing : '无');

line('脚本资源');
['assets/echarts.min.js', 'assets/style.css', 'assets/app.js', 'data/data.js'].forEach(f => {
  const s = fs.statSync(path + f);
  console.log(f, (s.size / 1024).toFixed(1) + ' KB');
});
