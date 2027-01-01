/* ===================================================================
   福彩3D 行情分析终端  —  app.js
   模型：把「一套选号方案」当作一只股票。
        每期开奖 = 一个交易日；中奖 = 阳线（红），未中 = 阴线（绿）。
        投注成本 = 覆盖注数 × 单注金额；中奖返还 = 单注奖金。
   =================================================================== */
(function () {
  'use strict';

  const RAW = window.LOTTERY_DATA;
  const $ = id => document.getElementById(id);
  const ALLD = () => [1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  const only = d => { const a = new Array(10).fill(0); a[d] = 1; return a; };
  const STAKE = 2;      // 元 / 注
  const PRIZE = 1000;   // 元 / 中奖（含本金返还）

  if (!RAW || !RAW.rows || !RAW.rows.length) {
    document.body.innerHTML = '<div style="padding:40px;font-size:15px;color:#e6edf3">' +
      '数据文件缺失：请双击「打开分析工具.bat」，页面上点「⟳ 更新数据」即可在线抓取；' +
      '或执行 scripts\\update_data.ps1</div>';
    return;
  }

  /* ---------------- 数据整理 ---------------- */
  const SHAPE = (a, b, c) => (a === b && b === c) ? '豹子' : ((a === b || b === c || a === c) ? '组三' : '组六');
  function mapRows(rows) {
    return rows.map((r, i) => {
      const a = r[2], b = r[3], c = r[4];
      return {
        i, code: r[0], date: r[1], a, b, c, sales: r[5],
        sum: a + b + c,
        span: Math.max(a, b, c) - Math.min(a, b, c),
        shape: SHAPE(a, b, c),
        odd: (a % 2) + (b % 2) + (c % 2),
        big: (a >= 5) + (b >= 5) + (c >= 5)
      };
    });
  }
  let D = mapRows(RAW.rows);
  let N = D.length;

  /* ---------------- 状态 ---------------- */
  const ST = {
    sel: [only(D[N - 1].a), ALLD(), ALLD()],
    sumMin: 0, sumMax: 27, spanMin: 0, spanMax: 9,
    shape: 'any', parity: 'any', size: 'any',
    btPeriod: 200,
    show: 120,
    pos: 0, nums: [0], numsAny: [0, 1],
    metric: 'sum', metricMode: 'kline',
    missMode: 'line', missSrc: 'pos'
  };

  /* ---------------- 工具 ---------------- */
  function passFilter(a, b, c, f) {
    const s = a + b + c;
    if (s < f.sumMin || s > f.sumMax) return false;
    const sp = Math.max(a, b, c) - Math.min(a, b, c);
    if (sp < f.spanMin || sp > f.spanMax) return false;
    if (f.shape !== 'any') {
      const sh = SHAPE(a, b, c);
      if (f.shape === '非豹') { if (sh === '豹子') return false; }
      else if (sh !== f.shape) return false;
    }
    if (f.parity !== 'any') {
      const o = (a % 2) + (b % 2) + (c % 2);
      if (f.parity === '3o' ? o !== 3 : f.parity === '2o1e' ? o !== 2 : f.parity === '1o2e' ? o !== 1 : o !== 0) return false;
    }
    if (f.size !== 'any') {
      const g = (a >= 5) + (b >= 5) + (c >= 5);
      if (f.size === '3b' ? g !== 3 : f.size === '2b1s' ? g !== 2 : f.size === '1b2s' ? g !== 1 : g !== 0) return false;
    }
    return true;
  }

  function curFilter() {
    return {
      sumMin: ST.sumMin, sumMax: ST.sumMax, spanMin: ST.spanMin, spanMax: ST.spanMax,
      shape: ST.shape, parity: ST.parity, size: ST.size
    };
  }

  function coveredCount(sel, f) {
    let n = 0;
    const s0 = sel[0], s1 = sel[1], s2 = sel[2];
    for (let a = 0; a < 10; a++) {
      if (!s0[a]) continue;
      for (let b = 0; b < 10; b++) {
        if (!s1[b]) continue;
        for (let c = 0; c < 10; c++) {
          if (!s2[c]) continue;
          if (passFilter(a, b, c, f)) n++;
        }
      }
    }
    return n;
  }

  function selHit(sel, f, a, b, c) {
    return !!sel[0][a] && !!sel[1][b] && !!sel[2][c] && passFilter(a, b, c, f);
  }

  function ma(arr, p) {
    const out = new Array(arr.length).fill(null);
    let s = 0;
    for (let i = 0; i < arr.length; i++) {
      s += arr[i];
      if (i >= p) s -= arr[i - p];
      if (i >= p - 1) out[i] = s / p;
    }
    return out;
  }

  function boll(arr, p, k) {
    const mid = ma(arr, p), up = [], low = [];
    for (let i = 0; i < arr.length; i++) {
      if (mid[i] == null) { up.push(null); low.push(null); continue; }
      let s = 0;
      for (let j = i - p + 1; j <= i; j++) s += (arr[j] - mid[i]) ** 2;
      const sd = Math.sqrt(s / p);
      up.push(mid[i] + k * sd); low.push(mid[i] - k * sd);
    }
    return { mid, up, low };
  }

  const fmt = n => n == null ? '-' : n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  const pct = n => (n * 100).toFixed(1) + '%';

  /* ---------------- 图表管理 ---------------- */
  const CH = {};
  function chart(id) {
    if (!CH[id]) {
      CH[id] = echarts.init(document.getElementById(id), 'dark', { renderer: 'canvas' });
    }
    return CH[id];
  }
  function resizeAll() { Object.values(CH).forEach(c => c.resize()); }
  window.addEventListener('resize', resizeAll);

  function zoomStart(total) {
    if (ST.show === 'all') return 0;
    const n = Math.min(ST.show, total);
    return (1 - n / total) * 100;
  }

  /* ===================================================================
     一、策略K线
     =================================================================== */
  let SIM = null;

  function simulate(sel, f, periods) {
    const cov = coveredCount(sel, f);
    if (cov === 0) return null;
    const cost = cov * STAKE;
    const start = periods > 0 ? Math.max(0, N - periods) : 0;
    const initCap = Math.max(10000, Math.ceil(cost * (N - start) / 2));
    let cap = initCap;
    const bars = [];
    let hits = 0, maxMiss = 0, curMiss = 0, peak = initCap, maxDD = 0;
    for (let i = start; i < N; i++) {
      const d = D[i];
      const hit = selHit(sel, f, d.a, d.b, d.c);
      const open = cap;
      const pnl = hit ? (PRIZE - cost) : -cost;
      cap += pnl;
      if (hit) { hits++; curMiss = 0; } else { curMiss++; if (curMiss > maxMiss) maxMiss = curMiss; }
      if (cap > peak) peak = cap;
      const dd = peak > 0 ? (peak - cap) / peak : 0;
      if (dd > maxDD) maxDD = dd;
      bars.push({ code: d.code, date: d.date, a: d.a, b: d.b, c: d.c, hit, open, close: cap, pnl });
    }
    const n = bars.length;
    return {
      cov, cost, bars, initCap, hits, n,
      hitRate: hits / n,
      theory: cov / 1000,
      net: (PRIZE * hits) - (cost * n),
      totalCost: cost * n,
      totalPrize: PRIZE * hits,
      maxMiss, curMiss, maxDD,
      endCap: cap
    };
  }

  function drawStrategy() {
    const f = curFilter();
    const sim = simulate(ST.sel, f, ST.btPeriod);
    const boxes = $('statCards');
    if (!sim) {
      $('coverHint').textContent = '当前条件无任何组合，请放宽';
      boxes.innerHTML = '';
      return;
    }
    SIM = sim;
    $('coverHint').textContent =
      '覆盖 ' + sim.cov + ' 注 · 每期投入 ' + fmt(sim.cost) + ' 元 · 理论命中率 ' + pct(sim.theory);

    // 指标卡
    const netCls = sim.net > 0 ? 'up' : 'down';
    boxes.innerHTML = [
      { k: '命中 / 期数', v: sim.hits + ' / ' + sim.n, cls: 'mid', s: '实际命中率 ' + pct(sim.hitRate) },
      { k: '理论命中率', v: pct(sim.theory), cls: 'mid', s: '偏差 ' + ((sim.hitRate - sim.theory) * 100).toFixed(2) + ' pt' },
      { k: '累计投入', v: fmt(sim.totalCost), cls: 'mid', s: '每期 ' + fmt(sim.cost) + ' 元' },
      { k: '累计返还', v: fmt(sim.totalPrize), cls: 'mid', s: '单注奖金 ' + PRIZE + ' 元' },
      { k: '净收益', v: fmt(sim.net), cls: netCls, s: (sim.net / sim.totalCost * 100).toFixed(1) + '% 回报率' },
      { k: '最大连挂', v: sim.maxMiss + ' 期', cls: 'mid', s: '最大回撤 ' + pct(sim.maxDD) }
    ].map(c => '<div class="card"><div class="k">' + c.k + '</div><div class="v ' + c.cls + '">' +
      c.v + '</div><div class="s">' + c.s + '</div></div>').join('');

    const labels = sim.bars.map(b => b.code);
    const ohlc = sim.bars.map(b => [b.open, b.close, Math.min(b.open, b.close), Math.max(b.open, b.close)]);
    const closes = sim.bars.map(b => b.close);
    const ma5 = ma(closes, 5), ma20 = ma(closes, 20);
    const pnlData = sim.bars.map(b => ({ value: b.pnl, itemStyle: { color: b.pnl >= 0 ? '#e8424f' : '#1fb96b' } }));

    chart('chart1').setOption({
      backgroundColor: 'transparent',
      animation: false,
      legend: { top: 2, left: 10, textStyle: { color: '#8b98ad', fontSize: 11 }, itemWidth: 12, itemHeight: 8,
        data: ['资金(阳线=中奖)', 'MA5', 'MA20'] },
      grid: [
        { left: 62, right: 22, top: 30, height: '60%' },
        { left: 62, right: 22, top: '74%', height: '16%' }
      ],
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'cross', crossStyle: { color: '#44506a' } },
        backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245', textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: function (ps) {
          let idx = -1;
          for (const p of ps) if (p.seriesType === 'candlestick') { idx = p.dataIndex; break; }
          if (idx < 0) idx = ps[0].dataIndex;
          const b = sim.bars[idx]; if (!b) return '';
          const tag = b.hit ? '<span style="color:#ff6b75">● 中奖</span>' : '<span style="color:#8b98ad">○ 未中</span>';
          return '<div style="font-weight:600;margin-bottom:4px">' + b.code + '　' + b.date + '</div>' +
            '开奖号码　<b style="font-size:15px">' + b.a + ' ' + b.b + ' ' + b.c + '</b>　' + tag + '<br>' +
            '本期盈亏　<span style="color:' + (b.pnl >= 0 ? '#e8424f' : '#1fb96b') + '">' + (b.pnl > 0 ? '+' : '') + fmt(b.pnl) + '</span><br>' +
            '结算资金　<b>' + fmt(b.close) + '</b>';
        }
      },
      xAxis: [
        { type: 'category', gridIndex: 0, data: labels, boundaryGap: true,
          axisLine: { lineStyle: { color: '#2a3245' } }, axisLabel: { color: '#6d788c', fontSize: 10 }, splitLine: { show: false } },
        { type: 'category', gridIndex: 1, data: labels, boundaryGap: true,
          axisLine: { lineStyle: { color: '#2a3245' } }, axisLabel: { show: false }, splitLine: { show: false } }
      ],
      yAxis: [
        { gridIndex: 0, scale: true, splitLine: { lineStyle: { color: '#1e2531' } },
          axisLabel: { color: '#6d788c', fontSize: 10, formatter: v => (v >= 10000 ? (v / 10000).toFixed(1) + '万' : v) },
          axisLine: { show: false } },
        { gridIndex: 1, scale: true, splitNumber: 2, splitLine: { lineStyle: { color: '#1e2531' } },
          axisLabel: { color: '#6d788c', fontSize: 10, formatter: v => (v >= 10000 || v <= -10000 ? (v / 10000).toFixed(1) + '万' : v) },
          axisLine: { show: false } }
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: [0, 1], start: zoomStart(sim.bars.length), end: 100 },
        { type: 'slider', xAxisIndex: [0, 1], height: 16, bottom: 4, start: zoomStart(sim.bars.length), end: 100,
          borderColor: '#2a3245', fillerColor: 'rgba(59,130,246,.12)', handleStyle: { color: '#3b82f6' },
          textStyle: { color: '#6d788c', fontSize: 10 }, dataBackground: { lineStyle: { color: '#2a3245' }, areaStyle: { color: '#1b2230' } } }
      ],
      series: [
        {
          name: '资金(阳线=中奖)', type: 'candlestick', data: ohlc,
          itemStyle: { color: '#e8424f', color0: '#1fb96b', borderColor: '#e8424f', borderColor0: '#1fb96b', borderWidth: 1 },
          markLine: {
            symbol: 'none', silent: true, label: { show: true, formatter: '初始资金', color: '#6d788c', fontSize: 10, position: 'insideStartTop' },
            lineStyle: { color: '#44506a', type: 'dashed', width: 1 },
            data: [{ yAxis: sim.initCap }]
          }
        },
        { name: 'MA5', type: 'line', data: ma5, smooth: true, showSymbol: false, lineStyle: { width: 1, color: '#d9a441', opacity: .9 } },
        { name: 'MA20', type: 'line', data: ma20, smooth: true, showSymbol: false, lineStyle: { width: 1, color: '#3b82f6', opacity: .8 } },
        { name: '盈亏', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: pnlData, barWidth: '60%' }
      ]
    }, true);
  }

  /* ---------------- 选号 UI ---------------- */
  const POSNAME = ['百位', '十位', '个位'];
  function buildDigitRow(slotId, p, cls) {
    const el = $(slotId);
    el.innerHTML = '';
    const cnt0 = ST.sel[p].reduce((a, b) => a + b, 0);
    for (let d = 0; d < 10; d++) {
      const b = document.createElement('div');
      b.className = 'digit' + (ST.sel[p][d] ? ' ' + cls : '');
      b.textContent = d;
      b.dataset.d = d;
      b.onclick = () => {
        const s = ST.sel[p];
        const cnt = s.reduce((a, b) => a + b, 0);
        if (cnt === 10) { for (let i = 0; i < 10; i++) s[i] = 0; s[d] = 1; }
        else if (cnt === 1 && s[d]) { for (let i = 0; i < 10; i++) s[i] = 1; }
        else s[d] = 1 - s[d];
        if (s.reduce((a, b) => a + b, 0) === 0) for (let i = 0; i < 10; i++) s[i] = 1;
        buildDigitRow(slotId, p, cls);
        drawStrategy();
      };
      el.appendChild(b);
    }
    const tools = document.createElement('div');
    tools.className = 'rowtools';
    const badge = document.createElement('span');
    badge.className = 'cnt' + (cnt0 === 10 ? ' any' : '');
    badge.textContent = cnt0 === 10 ? '任意 10/10' : '已选 ' + cnt0 + '/10';
    const bAll = document.createElement('button');
    bAll.className = 'mini'; bAll.textContent = '全选';
    bAll.onclick = () => {
      for (let i = 0; i < 10; i++) ST.sel[p][i] = 1;
      buildDigitRow(slotId, p, cls); drawStrategy();
    };
    const bInv = document.createElement('button');
    bInv.className = 'mini'; bInv.textContent = '反选';
    bInv.onclick = () => {
      let n = 0;
      for (let i = 0; i < 10; i++) { ST.sel[p][i] = 1 - ST.sel[p][i]; if (ST.sel[p][i]) n++; }
      if (n === 0) for (let i = 0; i < 10; i++) ST.sel[p][i] = 1;
      buildDigitRow(slotId, p, cls); drawStrategy();
    };
    tools.appendChild(badge); tools.appendChild(bAll); tools.appendChild(bInv);
    el.appendChild(tools);
  }

  function buildPresets() {
    const box = $('presetBox');
    const all = () => [1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    const last = D[N - 1], prev = D[N - 2];
    const small = () => Array.from({ length: 10 }, (_, i) => i <= 4 ? 1 : 0);
    const big = () => Array.from({ length: 10 }, (_, i) => i >= 5 ? 1 : 0);
    const rnd = () => Math.floor(Math.random() * 10);
    const list = [
      { n: '全选（任意）', fn: () => { ST.sel = [all(), all(), all()]; } },
      { n: '1D 百位', fn: () => { ST.sel = [only(last.a), all(), all()]; } },
      { n: '2D 百十', fn: () => { ST.sel = [only(last.a), only(last.b), all()]; } },
      { n: '上期号（直选）', fn: () => { ST.sel = [only(last.a), only(last.b), only(last.c)]; } },
      { n: '随机 1 注', fn: () => { ST.sel = [only(rnd()), only(rnd()), only(rnd())]; } },
      { n: '全小 0-4', fn: () => { ST.sel = [small(), small(), small()]; } },
      { n: '全大 5-9', fn: () => { ST.sel = [big(), big(), big()]; } }
    ];
    box.innerHTML = '';
    list.forEach(p => {
      const b = document.createElement('div');
      b.className = 'preset'; b.textContent = p.n;
      b.onclick = () => { p.fn(); refreshSelUI(); drawStrategy(); };
      box.appendChild(b);
    });
  }
  function refreshSelUI() {
    buildDigitRow('dig0', 0, 'on');
    buildDigitRow('dig1', 1, 'on-b');
    buildDigitRow('dig2', 2, 'on-c');
  }

  /* 通用号码多选控件：key 指向 ST 中的号码数组，onChange 为变更回调 */
  function buildChips(elId, key, onChange, cls) {
    cls = cls || 'on-b';
    const el = $(elId);
    const arr = ST[key];
    el.innerHTML = '';
    for (let n = 0; n < 10; n++) {
      const b = document.createElement('div');
      b.className = 'digit' + (arr.indexOf(n) >= 0 ? ' ' + cls : '');
      b.textContent = n;
      b.onclick = () => {
        const i = ST[key].indexOf(n);
        if (i >= 0) ST[key].splice(i, 1);
        else ST[key].push(n);
        buildChips(elId, key, onChange, cls); onChange();
      };
      el.appendChild(b);
    }
    const t = document.createElement('div');
    t.className = 'rowtools';
    const badge = document.createElement('span');
    badge.className = 'cnt' + (arr.length === 0 ? ' any' : '');
    badge.textContent = arr.length ? ('已选 ' + arr.length + ' 码') : '未选';
    const randN = n => {
      const a = [];
      while (a.length < n) { const v = Math.floor(Math.random() * 10); if (a.indexOf(v) < 0) a.push(v); }
      return a.sort((x, y) => x - y);
    };
    const mk = (txt, fn) => {
      const b = document.createElement('button');
      b.className = 'mini'; b.textContent = txt;
      b.onclick = () => { fn(); buildChips(elId, key, onChange, cls); onChange(); };
      return b;
    };
    t.appendChild(badge);
    t.appendChild(mk('全选', () => { ST[key] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; }));
    t.appendChild(mk('无码', () => { ST[key] = []; }));
    t.appendChild(mk('随2', () => { ST[key] = randN(2); }));
    t.appendChild(mk('随3', () => { ST[key] = randN(3); }));
    t.appendChild(mk('随4', () => { ST[key] = randN(4); }));
    t.appendChild(mk('单码', () => { ST[key] = [ST[key].length ? ST[key][0] : Math.floor(Math.random() * 10)]; }));
    el.appendChild(t);
  }

  /* ===================================================================
     二、组合扫描
     =================================================================== */
  function genCandidates(play) {
    const out = [];
    const base = { sumMin: 0, sumMax: 27, spanMin: 0, spanMax: 9, shape: 'any', parity: 'any', size: 'any' };
    const mk = (a, b, c, f, label) => ({ label, sel: [a, b, c], f: f });
    if (play === '1D百' || play === '1D十' || play === '1D个') {
      const p = play === '1D百' ? 0 : play === '1D十' ? 1 : 2;
      for (let d = 0; d < 10; d++) {
        const s = [ALLD(), ALLD(), ALLD()];
        for (let j = 0; j < 10; j++) s[0][j] = s[1][j] = s[2][j] = 0;
        s[p][d] = 1;
        out.push({ label: POSNAME[p][0] + d, sel: s, f: { ...base } });
      }
    } else if (play.indexOf('2D') === 0) {
      let p1, p2;
      if (play === '2D百十') { p1 = 0; p2 = 1; }
      else if (play === '2D百个') { p1 = 0; p2 = 2; }
      else { p1 = 1; p2 = 2; }   // 2D十个
      const freePos = 3 - p1 - p2;
      for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
        const s = [new Array(10).fill(0), new Array(10).fill(0), new Array(10).fill(0)];
        s[p1][x] = 1; s[p2][y] = 1;
        s[freePos] = ALLD();
        out.push({ label: POSNAME[p1][0] + x + '·' + POSNAME[p2][0] + y, sel: s, f: { ...base } });
      }
    } else if (play === '直选') {
      for (let a = 0; a < 10; a++) for (let b = 0; b < 10; b++) for (let c = 0; c < 10; c++)
        out.push({ label: '' + a + b + c, sel: [only(a), only(b), only(c)], f: { ...base } });
    } else if (play === '和值') {
      for (let s = 0; s <= 27; s++) out.push({ label: '和 ' + s, sel: [ALLD(), ALLD(), ALLD()], f: { ...base, sumMin: s, sumMax: s } });
    } else if (play === '跨度') {
      for (let s = 0; s <= 9; s++) out.push({ label: '跨 ' + s, sel: [ALLD(), ALLD(), ALLD()], f: { ...base, spanMin: s, spanMax: s } });
    } else if (play === '形态') {
      ['组六', '组三', '豹子'].forEach(t => out.push({ label: t, sel: [ALLD(), ALLD(), ALLD()], f: { ...base, shape: t } }));
    }
    return out;
  }

  function evalCandidate(c, periods) {
    const cov = coveredCount(c.sel, c.f);
    if (!cov) return null;
    const cost = cov * STAKE;
    const start = periods > 0 ? Math.max(0, N - periods) : 0;
    let hits = 0, curMiss = 0, maxMiss = 0, recent30 = 0, net = 0;
    const from = start;
    for (let i = start; i < N; i++) {
      const d = D[i];
      if (selHit(c.sel, c.f, d.a, d.b, d.c)) { hits++; curMiss = 0; net += PRIZE - cost; }
      else { net -= cost; curMiss++; if (curMiss > maxMiss) maxMiss = curMiss; }
      if (i >= N - 30) { if (selHit(c.sel, c.f, d.a, d.b, d.c)) recent30++; }
    }
    const n = N - from;
    const p = cov / 1000;
    const hr = hits / n;
    const se = Math.sqrt(Math.max(p * (1 - p) / n, 1e-9));
    return { label: c.label, cov, n, hits, hitRate: hr, theory: p, net, curMiss, maxMiss, recent30, z: (hr - p) / se, sel: c.sel, f: c.f };
  }

  function runScan() {
    const play = $('scanPlay').value;
    const per = $('scanPeriod').value;
    const periods = per === 'all' ? -1 : parseInt(per, 10);
    const cands = genCandidates(play);
    const rows = [];
    for (const c of cands) {
      const r = evalCandidate(c, periods);
      if (r) rows.push(r);
    }
    renderScan(rows, $('scanSort').value);
    toast('扫描完成：' + rows.length + ' 个组合，基于最近 ' + (periods > 0 ? periods : N) + ' 期');
  }

  function renderScan(rows, sortKey) {
    const sorters = {
      gapScore: (a, b) => Math.abs(b.z) - Math.abs(a.z),
      hitRate: (a, b) => b.hitRate - a.hitRate,
      maxGap: (a, b) => b.maxMiss - a.maxMiss,
      recent: (a, b) => b.recent30 - a.recent30,
      roi: (a, b) => b.net - a.net
    };
    rows.sort(sorters[sortKey] || sorters.gapScore);
    const tb = $('scanTable').querySelector('tbody');
    const top = rows.slice(0, 400);
    tb.innerHTML = top.map((r, i) => {
      const dev = (r.hitRate - r.theory) * 100;
      const zc = Math.abs(r.z) >= 2 ? 'num-r' : Math.abs(r.z) >= 1 ? '' : 'dim';
      return '<tr data-i="' + i + '">' +
        '<td>' + r.label + '</td>' +
        '<td class="dim">' + r.cov + '</td>' +
        '<td>' + r.hits + '</td>' +
        '<td>' + pct(r.hitRate) + '</td>' +
        '<td class="dim">' + pct(r.theory) + '</td>' +
        '<td class="' + (dev > 0 ? 'num-r' : 'num-g') + '">' + (dev > 0 ? '+' : '') + dev.toFixed(2) + '</td>' +
        '<td>' + r.maxMiss + '</td>' +
        '<td>' + r.curMiss + '</td>' +
        '<td>' + r.recent30 + '</td>' +
        '<td class="' + (r.net >= 0 ? 'num-r' : 'num-g') + '">' + fmt(r.net) + '</td>' +
        '<td class="' + zc + '">' + r.z.toFixed(2) + '</td>' +
        '</tr>';
    }).join('');

    window.__scanRows = rows;
    Array.from(tb.querySelectorAll('tr')).forEach(tr => {
      tr.onclick = () => {
        const r = rows[parseInt(tr.dataset.i, 10)];
        ST.sel = [r.sel[0].slice(), r.sel[1].slice(), r.sel[2].slice()];
        applyFilterToUI(r.f);
        refreshSelUI();
        switchPane('p1');
        drawStrategy();
        toast('已载入：' + r.label);
      };
    });
  }

  function applyFilterToUI(f) {
    ST.sumMin = f.sumMin; ST.sumMax = f.sumMax; ST.spanMin = f.spanMin; ST.spanMax = f.spanMax;
    ST.shape = f.shape; ST.parity = f.parity; ST.size = f.size;
    $('sumMin').value = f.sumMin; $('sumMax').value = f.sumMax;
    $('spanMin').value = f.spanMin; $('spanMax').value = f.spanMax;
    $('fShape').value = f.shape; $('fParity').value = f.parity; $('fSize').value = f.size;
  }

  /* ===================================================================
     三、遗漏K线
     =================================================================== */
  let MISS = null;

  /* ---------- 通用遗漏引擎：kind = 'pos'（定位） / 'any'（不定位） ---------- */
  function missData(kind, digits) {
    const pos = ST.pos;
    const set = new Set(digits);
    const hitAt = kind === 'any'
      ? i => set.has(D[i].a) || set.has(D[i].b) || set.has(D[i].c)
      : (pos === 0 ? i => set.has(D[i].a) : pos === 1 ? i => set.has(D[i].b) : i => set.has(D[i].c));
    const digitAt = i => pos === 0 ? D[i].a : pos === 1 ? D[i].b : D[i].c;

    const labels = D.map(d => d.code);
    const gVals = new Array(N).fill(0);
    const gHits = [];
    let m = 0;
    for (let i = 0; i < N; i++) {
      if (hitAt(i)) { m = 0; gHits.push(i); } else m++;
      gVals[i] = m;
    }

    const gaps = [];
    let prev = -1;
    for (const h of gHits) { gaps.push(h - prev - 1); prev = h; }
    if (prev >= 0) gaps.push(N - 1 - prev);
    const maxGap = gaps.length ? Math.max(...gaps) : N;
    const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : N;

    const perDigit = digits.map(dg => {
      const vals = new Array(N).fill(0);
      let mm = 0;
      for (let i = 0; i < N; i++) {
        const one = kind === 'any'
          ? (D[i].a === dg || D[i].b === dg || D[i].c === dg)
          : (digitAt(i) === dg);
        if (one) mm = 0; else mm++;
        vals[i] = mm;
      }
      return { dg, vals };
    });

    const theory = kind === 'any'
      ? 1 - Math.pow(1 - digits.length / 10, 3)
      : digits.length / 10;

    return {
      kind, pos, digits, labels, gVals, gHits, gm: ma(gVals, 10),
      maxGap, avgGap, curMiss: gVals[N - 1], hits: gHits.length, theory, perDigit
    };
  }

  function missTitle(kind, digits) {
    const multi = digits.length > 1;
    if (kind === 'any') return multi ? ('不定位组 ' + digits.join('')) : (digits[0] + ' 不定位');
    return multi ? ('组遗漏 ' + digits.join('')) : (digits[0] + ' 号遗漏');
  }

  function renderMissCards(elId, md) {
    const dev = (md.hits / N - md.theory) * 100;
    $(elId).innerHTML = [
      { k: '开出次数', v: md.hits + ' 次', cls: 'mid', s: '出现率 ' + pct(md.hits / N) },
      { k: '理论出现率', v: pct(md.theory), cls: 'mid', s: '偏差 ' + (dev > 0 ? '+' : '') + dev.toFixed(2) + ' pt' },
      { k: '当前遗漏', v: md.curMiss + ' 期', cls: md.curMiss > md.avgGap * 1.5 ? 'up' : 'mid', s: '距上次开出' },
      { k: '平均遗漏', v: md.avgGap.toFixed(1) + ' 期', cls: 'mid', s: '历史间隔均值' },
      { k: '最大遗漏', v: md.maxGap + ' 期', cls: 'mid', s: '历史最长空窗' },
      { k: '超均值距离', v: (md.curMiss - md.avgGap).toFixed(1), cls: md.curMiss > md.avgGap ? 'up' : 'down', s: md.curMiss > md.avgGap ? '已偏冷，关注回补' : '仍在均值内' }
    ].map(c => '<div class="card"><div class="k">' + c.k + '</div><div class="v ' + c.cls + '">' + c.v +
      '</div><div class="s">' + c.s + '</div></div>').join('');
  }

  function renderMissChart(chartId, md, mode) {
    const digits = md.digits;
    const multi = digits.length > 1;
    const title = missTitle(md.kind, digits);
    const showPer = multi && digits.length <= 5 && mode === 'line';
    const ch = chart(chartId);

    const baseOpt = {
      backgroundColor: 'transparent', animation: false,
      grid: { left: 62, right: showPer ? 52 : 22, top: 32, bottom: 46 },
      xAxis: { type: 'category', data: md.labels, axisLine: { lineStyle: { color: '#2a3245' } },
        axisLabel: { color: '#6d788c', fontSize: 10 }, splitLine: { show: false } },
      yAxis: showPer
        ? [
          { type: 'value', scale: true, splitLine: { lineStyle: { color: '#1e2531' } }, axisLine: { show: false },
            axisLabel: { color: '#6d788c', fontSize: 10 }, name: '组', nameTextStyle: { color: '#5f6b80', fontSize: 10 } },
          { type: 'value', scale: true, position: 'right', splitLine: { show: false }, axisLine: { show: false },
            axisLabel: { color: '#55607a', fontSize: 9 }, name: '单号', nameTextStyle: { color: '#55607a', fontSize: 10 } }
        ]
        : { scale: true, splitLine: { lineStyle: { color: '#1e2531' } }, axisLine: { show: false },
            axisLabel: { color: '#6d788c', fontSize: 10 } },
      dataZoom: [{ type: 'inside', start: zoomStart(N), end: 100 },
        { type: 'slider', height: 16, bottom: 6, start: zoomStart(N), end: 100, borderColor: '#2a3245',
          fillerColor: 'rgba(59,130,246,.12)', handleStyle: { color: '#3b82f6' }, textStyle: { color: '#6d788c', fontSize: 10 } }]
    };

    if (mode === 'line') {
      const gSeries = {
        name: title, type: 'line', data: md.gVals, showSymbol: false,
        lineStyle: { width: multi ? 1.8 : 1, color: '#3b82f6' }, z: 20
      };
      if (!multi) gSeries.areaStyle = { color: 'rgba(59,130,246,.10)' };

      const series = [gSeries, {
        name: 'MA10', type: 'line', data: md.gm, showSymbol: false, smooth: true,
        lineStyle: { width: 1, color: '#d9a441', type: 'dashed' }, z: 15
      }, {
        name: '开出', type: 'scatter', data: md.gHits.map(i => [i, 0]), symbolSize: multi ? 4 : 5,
        itemStyle: { color: '#e8424f' }, z: 30
      }];

      if (showPer) {
        const PC = ['#7dd3fc', '#fca5a5', '#86efac', '#fcd34d', '#c4b5fd'];
        md.perDigit.forEach((pd, k) => {
          series.push({
            name: pd.dg + ' 号', type: 'line', data: pd.vals, showSymbol: false, yAxisIndex: 1,
            lineStyle: { width: 1, color: PC[k % 5], opacity: 0.55 }, z: 10
          });
        });
      }

      baseOpt.legend = {
        top: 2, left: 10, textStyle: { color: '#8b98ad', fontSize: 11 }, itemWidth: 12, itemHeight: 8,
        data: series.map(s => s.name), selectedMode: 'multiple'
      };
      baseOpt.tooltip = {
        trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245',
        textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: ps => {
          const i = ps[0].dataIndex, d = D[i];
          return d.code + '　' + d.date + '<br>开奖 ' + d.a + ' ' + d.b + ' ' + d.c +
            '<br>' + title + ' <b>' + md.gVals[i] + '</b> 期';
        }
      };
      ch.setOption(Object.assign({}, baseOpt, { series }), true);
    } else {
      const ohlc = md.gVals.map((v, i) => {
        const o = i ? md.gVals[i - 1] : v;
        return [o, v, Math.min(o, v), Math.max(o, v)];
      });
      baseOpt.legend = {
        top: 2, left: 10, textStyle: { color: '#8b98ad', fontSize: 11 }, itemWidth: 12, itemHeight: 8,
        data: [title + ' 遗漏K（红=本期开出）']
      };
      baseOpt.tooltip = {
        trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245',
        textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: ps => {
          const i = ps[0].dataIndex, d = D[i];
          return d.code + '　' + d.date + '<br>开奖 ' + d.a + ' ' + d.b + ' ' + d.c + '<br>遗漏 <b>' + md.gVals[i] + '</b> 期';
        }
      };
      ch.setOption(Object.assign({}, baseOpt, {
        series: [{
          type: 'candlestick', data: ohlc,
          itemStyle: { color: '#1fb96b', color0: '#e8424f', borderColor: '#1fb96b', borderColor0: '#e8424f', borderWidth: 1 }
        }]
      }), true);
    }
  }

  function drawMiss() {
    const posN = ST.nums.length, anyN = ST.numsAny.length;

    /* 空行自动让位：只有一行有号码时，图表切到那一行 */
    let src = ST.missSrc;
    if (src === 'pos' && !posN) src = 'any';
    if (src === 'any' && !anyN) src = 'pos';
    if (!posN && !anyN) src = 'pos';
    ST.missSrc = src;

    $('posLabel').innerHTML = (src === 'pos' && posN ? '<i class="dot">●</i>' : '') + '定位';
    $('anyLabel').innerHTML = (src === 'any' && anyN ? '<i class="dot">●</i>' : '') + '不定位';
    $('posLabel').classList.toggle('active', src === 'pos' && posN > 0);
    $('anyLabel').classList.toggle('active', src === 'any' && anyN > 0);
    $('missMode').value = ST.missMode;

    if (!posN && !anyN) {
      $('missSrcTag').textContent = '当前：未选择号码';
      $('missCards').innerHTML = '<div class="card" style="grid-column:span 6"><div class="k">提示</div>' +
        '<div class="v mid" style="font-size:14px">两行都没有选号码，请先在「定位」或「不定位」里至少选一个</div>' +
        '<div class="s">用「无码」清空某一行后，图表会自动切到另一行</div></div>';
      chart('chart3').setOption({
        backgroundColor: 'transparent', animation: false,
        title: { text: '暂无数据', left: 'center', top: 'middle', textStyle: { color: '#4d5870', fontSize: 15, fontWeight: 'normal' } },
        xAxis: { show: false }, yAxis: { show: false }, series: [], dataZoom: []
      }, true);
      return;
    }

    const digits = (src === 'any' ? ST.numsAny : ST.nums).slice().sort((a, b) => a - b);
    const md = missData(src, digits);
    MISS = md;
    renderMissCards('missCards', md);

    $('missSrcTag').textContent = src === 'any'
      ? ('当前：不定位 · ' + digits.join(' ') + '（' + digits.length + ' 码）')
      : ('当前：定位 · ' + POSNAME[ST.pos] + ' · ' + digits.join(' ') + '（' + digits.length + ' 码）');

    renderMissChart('chart3', md, ST.missMode);
  }

  /* ===================================================================
     四、和值 / 跨度
     =================================================================== */
  function metricSeries() {
    if (ST.metric === 'sum') return { name: '和值', arr: D.map(d => d.sum) };
    if (ST.metric === 'span') return { name: '跨度', arr: D.map(d => d.span) };
    return { name: '和值尾', arr: D.map(d => d.sum % 10) };
  }

  function drawMetric() {
    const m = metricSeries();
    const arr = m.arr;
    const labels = D.map(d => d.code);
    const avg = arr.reduce((a, b) => a + b, 0) / N;
    const mx = Math.max(...arr), mn = Math.min(...arr);
    // 众数
    const cnt = {}; arr.forEach(v => cnt[v] = (cnt[v] || 0) + 1);
    let mode = 0, modeN = -1;
    Object.keys(cnt).forEach(k => { if (cnt[k] > modeN) { modeN = cnt[k]; mode = +k; } });
    let curMiss = 0;
    for (let i = N - 1; i >= 0; i--) if (arr[i] === arr[N - 1]) break; else curMiss++;

    $('sumHint').textContent = m.name + ' 波动区间 ' + mn + ' ~ ' + mx + '，均值 ' + avg.toFixed(2);

    $('sumCards').innerHTML = [
      { k: '最新' + m.name, v: arr[N - 1], cls: 'mid', s: D[N - 1].code + '　' + D[N - 1].date },
      { k: '均值', v: avg.toFixed(2), cls: 'mid', s: '理论均值 ' + (ST.metric === 'sum' ? '13.50' : ST.metric === 'span' ? '4.95' : '4.50') },
      { k: '最大 / 最小', v: mx + ' / ' + mn, cls: 'mid', s: '历史极值' },
      { k: '最热（众数）', v: mode, cls: 'mid', s: '出现 ' + modeN + ' 次，' + pct(modeN / N) },
      { k: '当前遗漏', v: curMiss + ' 期', cls: 'mid', s: '距上次出现同值' },
      { k: '平均跨度', v: (D.reduce((a, d) => a + d.span, 0) / N).toFixed(2), cls: 'mid', s: '近全历史' }
    ].map(c => '<div class="card"><div class="k">' + c.k + '</div><div class="v ' + c.cls + '">' + c.v +
      '</div><div class="s">' + c.s + '</div></div>').join('');

    const ch = chart('chart4');
    if (ST.metricMode === 'kline') {
      const ohlc = arr.map((v, i) => { const o = i ? arr[i - 1] : v; return [o, v, Math.min(o, v), Math.max(o, v)]; });
      const mA5 = ma(arr, 5), mA20 = ma(arr, 20);
      ch.setOption({
        backgroundColor: 'transparent', animation: false,
        legend: { top: 2, left: 10, textStyle: { color: '#8b98ad', fontSize: 11 }, itemWidth: 12, itemHeight: 8,
          data: [m.name + 'K', 'MA5', 'MA20', '均值'] },
        grid: { left: 52, right: 22, top: 32, bottom: 46 },
        tooltip: { trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245',
          textStyle: { color: '#e6edf3', fontSize: 12 },
          formatter: ps => { const i = ps[0].dataIndex; const d = D[i];
            return d.code + '　' + d.date + '<br>开奖 ' + d.a + ' ' + d.b + ' ' + d.c +
              '<br>和值 <b>' + d.sum + '</b>　跨度 <b>' + d.span + '</b>'; } },
        xAxis: { type: 'category', data: labels, axisLine: { lineStyle: { color: '#2a3245' } },
          axisLabel: { color: '#6d788c', fontSize: 10 }, splitLine: { show: false } },
        yAxis: { scale: true, splitLine: { lineStyle: { color: '#1e2531' } }, axisLine: { show: false },
          axisLabel: { color: '#6d788c', fontSize: 10 } },
        dataZoom: [{ type: 'inside', start: zoomStart(N), end: 100 },
          { type: 'slider', height: 16, bottom: 6, start: zoomStart(N), end: 100, borderColor: '#2a3245',
            fillerColor: 'rgba(59,130,246,.12)', handleStyle: { color: '#3b82f6' }, textStyle: { color: '#6d788c', fontSize: 10 } }],
        series: [
          { name: m.name + 'K', type: 'candlestick', data: ohlc,
            itemStyle: { color: '#e8424f', color0: '#1fb96b', borderColor: '#e8424f', borderColor0: '#1fb96b', borderWidth: 1 } },
          { name: 'MA5', type: 'line', data: mA5, showSymbol: false, smooth: true, lineStyle: { width: 1, color: '#d9a441' } },
          { name: 'MA20', type: 'line', data: mA20, showSymbol: false, smooth: true, lineStyle: { width: 1, color: '#3b82f6' } },
          { name: '均值', type: 'line', data: new Array(N).fill(avg), showSymbol: false, silent: true, lineStyle: { width: 1, color: '#6d788c', type: 'dashed' } }
        ]
      }, true);
    } else {
      const b = boll(arr, 20, 2);
      ch.setOption({
        backgroundColor: 'transparent', animation: false,
        legend: { top: 2, left: 10, textStyle: { color: '#8b98ad', fontSize: 11 }, itemWidth: 12, itemHeight: 8,
          data: [m.name, 'MA20', '布林上轨', '布林下轨'] },
        grid: { left: 52, right: 22, top: 32, bottom: 46 },
        tooltip: { trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245',
          textStyle: { color: '#e6edf3', fontSize: 12 } },
        xAxis: { type: 'category', data: labels, axisLine: { lineStyle: { color: '#2a3245' } },
          axisLabel: { color: '#6d788c', fontSize: 10 }, splitLine: { show: false } },
        yAxis: { scale: true, splitLine: { lineStyle: { color: '#1e2531' } }, axisLine: { show: false },
          axisLabel: { color: '#6d788c', fontSize: 10 } },
        dataZoom: [{ type: 'inside', start: zoomStart(N), end: 100 },
          { type: 'slider', height: 16, bottom: 6, start: zoomStart(N), end: 100, borderColor: '#2a3245',
            fillerColor: 'rgba(59,130,246,.12)', handleStyle: { color: '#3b82f6' }, textStyle: { color: '#6d788c', fontSize: 10 } }],
        series: [
          { name: m.name, type: 'line', data: arr, showSymbol: false, lineStyle: { width: 1.4, color: '#e8424f' },
            areaStyle: { color: 'rgba(232,66,79,.08)' } },
          { name: 'MA20', type: 'line', data: b.mid, showSymbol: false, smooth: true, lineStyle: { width: 1, color: '#d9a441' } },
          { name: '布林上轨', type: 'line', data: b.up, showSymbol: false, smooth: true, lineStyle: { width: 1, color: '#3b82f6', type: 'dashed' } },
          { name: '布林下轨', type: 'line', data: b.low, showSymbol: false, smooth: true, lineStyle: { width: 1, color: '#3b82f6', type: 'dashed' } }
        ]
      }, true);
    }
  }

  /* ===================================================================
     五、形态分布
     =================================================================== */
  function drawShape() {
    // 卡
    const c3 = D.filter(d => d.shape === '组三').length;
    const c6 = D.filter(d => d.shape === '组六').length;
    const cb = D.filter(d => d.shape === '豹子').length;
    $('shapeCards').innerHTML = [
      { k: '组六占比', v: pct(c6 / N), cls: 'mid', s: '理论 72.0%　' + c6 + ' 期' },
      { k: '组三占比', v: pct(c3 / N), cls: 'mid', s: '理论 27.0%　' + c3 + ' 期' },
      { k: '豹子占比', v: pct(cb / N), cls: 'mid', s: '理论 1.0%　' + cb + ' 期' },
      { k: '平均和值', v: (D.reduce((a, d) => a + d.sum, 0) / N).toFixed(2), cls: 'mid', s: '理论 13.50' },
      { k: '平均跨度', v: (D.reduce((a, d) => a + d.span, 0) / N).toFixed(2), cls: 'mid', s: '理论 4.95' },
      { k: '2奇1偶占比', v: pct(D.filter(d => d.odd === 2).length / N), cls: 'mid', s: '理论 37.5%' }
    ].map(c => '<div class="card"><div class="k">' + c.k + '</div><div class="v ' + c.cls + '">' + c.v +
      '</div><div class="s">' + c.s + '</div></div>').join('');

    // 热力图 三位 × 0-9
    const heat = [[], [], []];
    const axis = ['百位', '十位', '个位'];
    const mat = [];
    let maxv = 0;
    for (let p = 0; p < 3; p++) for (let n = 0; n < 10; n++) {
      let c = 0;
      for (let i = 0; i < N; i++) { const v = p === 0 ? D[i].a : p === 1 ? D[i].b : D[i].c; if (v === n) c++; }
      mat.push([n, p, c]); if (c > maxv) maxv = c;
    }
    chart('chart5a').setOption({
      backgroundColor: 'transparent', animation: false,
      title: { text: '号码 × 位置 出现频次', left: 10, top: 6, textStyle: { color: '#e6edf3', fontSize: 13, fontWeight: 600 } },
      tooltip: { backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245', textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: p => axis[p.value[1]] + ' ' + p.value[0] + '：' + p.value[2] + ' 次（' + pct(p.value[2] / N) + '）' },
      grid: { left: 50, right: 20, top: 42, bottom: 40 },
      xAxis: { type: 'category', data: ['0','1','2','3','4','5','6','7','8','9'], splitArea: { show: true },
        axisLabel: { color: '#8b98ad' }, axisLine: { lineStyle: { color: '#2a3245' } } },
      yAxis: { type: 'category', data: axis, splitArea: { show: true },
        axisLabel: { color: '#8b98ad' }, axisLine: { lineStyle: { color: '#2a3245' } } },
      visualMap: { min: Math.min(...mat.map(m => m[2])), max: maxv, calculable: false, orient: 'horizontal',
        left: 'center', bottom: 2, itemWidth: 12, itemHeight: 80, textStyle: { color: '#8b98ad', fontSize: 10 },
        inRange: { color: ['#132033', '#1f5f8b', '#2f8fbf', '#d9a441', '#e8424f'] } },
      series: [{ type: 'heatmap', data: mat,
        label: { show: true, color: '#dfe6f0', fontSize: 10 },
        itemStyle: { borderColor: '#0e1117', borderWidth: 1 } }]
    }, true);

    // 和值分布
    const sumCnt = new Array(28).fill(0); D.forEach(d => sumCnt[d.sum]++);
    chart('chart5b').setOption({
      backgroundColor: 'transparent', animation: false,
      title: { text: '和值分布（理论为正态，13/14 最高）', left: 10, top: 6, textStyle: { color: '#e6edf3', fontSize: 13, fontWeight: 600 } },
      tooltip: { trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245', textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: ps => '和值 ' + ps[0].name + '：' + ps[0].value + ' 次' },
      grid: { left: 44, right: 18, top: 46, bottom: 28 },
      xAxis: { type: 'category', data: sumCnt.map((_, i) => i), axisLabel: { color: '#8b98ad', fontSize: 10, interval: 1 },
        axisLine: { lineStyle: { color: '#2a3245' } } },
      yAxis: { splitLine: { lineStyle: { color: '#1e2531' } }, axisLabel: { color: '#6d788c', fontSize: 10 }, axisLine: { show: false } },
      series: [{ type: 'bar', data: sumCnt.map((v, i) => ({ value: v, itemStyle: { color: (i - 13.5) > 0 ? '#3b82f6' : '#e8424f' } })),
        barWidth: '70%' }]
    }, true);

    // 形态饼
    chart('chart5c').setOption({
      backgroundColor: 'transparent', animation: false,
      title: { text: '形态结构', left: 10, top: 6, textStyle: { color: '#e6edf3', fontSize: 13, fontWeight: 600 } },
      tooltip: { backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245', textStyle: { color: '#e6edf3', fontSize: 12 } },
      series: [{
        type: 'pie', radius: ['45%', '70%'], center: ['50%', '56%'],
        label: { color: '#dfe6f0', fontSize: 11, formatter: '{b}\n{d}%' },
        data: [
          { name: '组六', value: c6, itemStyle: { color: '#3b82f6' } },
          { name: '组三', value: c3, itemStyle: { color: '#d9a441' } },
          { name: '豹子', value: cb, itemStyle: { color: '#e8424f' } }
        ]
      }]
    }, true);

    // 奇偶 / 大小
    const oddCnt = [0, 0, 0, 0], bigCnt = [0, 0, 0, 0];
    D.forEach(d => { oddCnt[d.odd]++; bigCnt[d.big]++; });
    chart('chart5d').setOption({
      backgroundColor: 'transparent', animation: false,
      title: { text: '奇偶 / 大小 结构', left: 10, top: 6, textStyle: { color: '#e6edf3', fontSize: 13, fontWeight: 600 } },
      tooltip: { trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245', textStyle: { color: '#e6edf3', fontSize: 12 } },
      legend: { top: 26, left: 10, textStyle: { color: '#8b98ad', fontSize: 11 }, itemWidth: 12, itemHeight: 8 },
      grid: { left: 44, right: 18, top: 56, bottom: 20 },
      xAxis: { type: 'category', data: ['0奇3偶', '1奇2偶', '2奇1偶', '3奇0偶'], axisLabel: { color: '#8b98ad', fontSize: 10 },
        axisLine: { lineStyle: { color: '#2a3245' } } },
      yAxis: { splitLine: { lineStyle: { color: '#1e2531' } }, axisLabel: { color: '#6d788c', fontSize: 10 }, axisLine: { show: false } },
      series: [
        { name: '奇偶', type: 'bar', data: oddCnt, barWidth: '34%', itemStyle: { color: '#3b82f6' } },
        { name: '大小', type: 'bar', data: bigCnt, barWidth: '34%', itemStyle: { color: '#d9a441' } }
      ]
    }, true);

    // 跨度分布
    const spanCnt = new Array(10).fill(0); D.forEach(d => spanCnt[d.span]++);
    chart('chart5e').setOption({
      backgroundColor: 'transparent', animation: false,
      title: { text: '跨度分布', left: 10, top: 6, textStyle: { color: '#e6edf3', fontSize: 13, fontWeight: 600 } },
      tooltip: { trigger: 'axis', backgroundColor: 'rgba(22,27,34,.95)', borderColor: '#2a3245', textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: ps => '跨度 ' + ps[0].name + '：' + ps[0].value + ' 次' },
      grid: { left: 44, right: 18, top: 46, bottom: 28 },
      xAxis: { type: 'category', data: spanCnt.map((_, i) => i), axisLabel: { color: '#8b98ad', fontSize: 10 },
        axisLine: { lineStyle: { color: '#2a3245' } } },
      yAxis: { splitLine: { lineStyle: { color: '#1e2531' } }, axisLabel: { color: '#6d788c', fontSize: 10 }, axisLine: { show: false } },
      series: [{ type: 'bar', data: spanCnt.map(v => ({ value: v, itemStyle: { color: '#1fb96b' } })), barWidth: '60%' }]
    }, true);
  }

  /* ===================================================================
     六、历史数据
     =================================================================== */
  function drawHistory() {
    const q = $('histSearch').value.trim();
    const sh = $('histShape').value;
    const rows = [];
    for (let i = N - 1; i >= 0 && rows.length < 400; i--) {
      const d = D[i];
      if (sh !== 'any' && d.shape !== sh) continue;
      if (q && !(d.code.indexOf(q) === 0 || d.date.indexOf(q) === 0)) continue;
      rows.push(d);
    }
    const tb = $('histTable').querySelector('tbody');
    tb.innerHTML = rows.map(d =>
      '<tr><td>' + d.code + '</td><td class="dim">' + d.date + '</td>' +
      '<td>' + d.a + '</td><td>' + d.b + '</td><td>' + d.c + '</td>' +
      '<td><b>' + d.a + d.b + d.c + '</b></td>' +
      '<td>' + d.sum + '</td><td>' + d.span + '</td>' +
      '<td><span class="pill ' + (d.shape === '组三' ? 'z3' : d.shape === '组六' ? 'z6' : 'bao') + '">' + d.shape + '</span></td>' +
      '<td class="dim">' + d.odd + '奇' + (3 - d.odd) + '偶</td>' +
      '<td class="dim">' + d.big + '大' + (3 - d.big) + '小</td>' +
      '<td class="dim">' + (d.sales / 10000).toFixed(1) + '</td></tr>').join('');
    $('histCount').textContent = '显示 ' + rows.length + ' 条（最多 400 条），共 ' + N + ' 期';
  }

  /* ---------------- 通用 ---------------- */
  let toastTimer = null;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  function drawScanPane() {
    if (!window.__scanRows || !window.__scanRows.length) runScan();
    else renderScan(window.__scanRows.slice(), $('scanSort').value);
  }

  const PANE_DRAW = { p1: drawStrategy, p2: drawScanPane, p3: drawMiss, p4: drawMetric, p5: drawShape, p6: drawHistory, p7: drawNotes };
  function switchPane(id) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.pane === id));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === id));
    setTimeout(() => {
      resizeAll();
      const fn = PANE_DRAW[id];
      if (fn) fn();
    }, 30);
  }

  function setData(raw) {
    D = mapRows(raw.rows);
    N = D.length;
    $('mCount').textContent = N;
    $('mRange').textContent = D[0].date + ' ~ ' + D[N - 1].date;
    $('mLast').textContent = D[N - 1].code + ' 开 ' + D[N - 1].a + ' ' + D[N - 1].b + ' ' + D[N - 1].c;
  }

  /* ---------------- 记事本 ---------------- */
  const NOTE_KEY = '3d_market_note_v1';
  let noteLoaded = false, noteTimer = null, noteSavedText = '';

  function noteMeta(len, how) {
    const t = new Date();
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    const ss = String(t.getSeconds()).padStart(2, '0');
    $('noteStatus').textContent = how + ' · ' + hh + ':' + mm + ':' + ss + ' · 共 ' + len + ' 字';
  }

  async function loadNotes() {
    if (noteLoaded) return;
    noteLoaded = true;
    const box = $('noteBox');
    let text = '';
    if (IS_LOCAL) {
      try {
        const r = await fetch('api/notes', { cache: 'no-store' });
        const j = await r.json();
        if (j && j.ok) text = j.text || '';
      } catch (e) { /* 服务没起来就走本地 */ }
      if (!text) {
        const local = localStorage.getItem(NOTE_KEY) || '';
        if (local) { text = local; saveNotesNow(text); }   // 把旧本地笔记迁到磁盘
      }
    } else {
      text = localStorage.getItem(NOTE_KEY) || '';
    }
    box.value = text;
    noteSavedText = text;
    $('noteStatus').textContent = text
      ? (IS_LOCAL ? '已从 data/notes.txt 读取' : '已从浏览器本地读取（未连接服务）') + ' · 共 ' + text.length + ' 字'
      : (IS_LOCAL ? '还没有笔记，输入即自动保存' : '未连接本地服务，笔记仅存在本机浏览器');
  }

  function saveNotesNow(text) {
    text = (text === undefined) ? $('noteBox').value : text;
    noteSavedText = text;
    try { localStorage.setItem(NOTE_KEY, text); } catch (e) { }
    if (!IS_LOCAL) { noteMeta(text.length, '已保存到本机浏览器'); return Promise.resolve(); }
    return fetch('api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: text
    }).then(r => r.json()).then(j => {
      noteMeta(text.length, j && j.ok ? '已保存到 data/notes.txt' : '保存失败');
    }).catch(() => { noteMeta(text.length, '保存失败，仅暂存浏览器'); });
  }

  function onNoteInput() {
    if (noteTimer) clearTimeout(noteTimer);
    noteMeta($('noteBox').value.length, '编辑中…');
    noteTimer = setTimeout(() => { noteTimer = null; if ($('noteBox').value !== noteSavedText) saveNotesNow(); }, 1200);
  }

  function drawNotes() {
    loadNotes();
    setTimeout(() => { $('noteBox').focus(); }, 60);
  }

  /* ---------------- 在线更新数据 ---------------- */
  const IS_LOCAL = /^https?:$/.test(location.protocol) && /^(127\.0\.0\.1|localhost)$/.test(location.hostname);

  function loadDataScript() {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'data/data.js?v=' + Date.now();
      s.onload = () => res();
      s.onerror = () => rej(new Error('数据脚本加载失败'));
      document.head.appendChild(s);
    });
  }

  async function updateData() {
    const btn = $('btnUpdate');
    if (!IS_LOCAL) {
      toast('在线更新需走本地服务：双击「打开分析工具.bat」启动后再点这里');
      return;
    }
    if (btn.disabled) return;
    const oldTxt = btn.textContent;
    btn.disabled = true; btn.textContent = '更新中…';
    try {
      const r = await fetch('api/update', { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || '抓取失败');
      await loadDataScript();
      setData(window.LOTTERY_DATA);
      const pane = document.querySelector('.pane.active');
      const id = pane ? pane.id : 'p1';
      if (ST.show !== 'all' && ST.show > N) ST.show = N;
      resizeAll();
      if (PANE_DRAW[id]) PANE_DRAW[id]();
      toast('更新完成：共 ' + N + ' 期，最新 ' + D[N - 1].code + ' 开 ' +
        D[N - 1].a + ' ' + D[N - 1].b + ' ' + D[N - 1].c + '（' + j.updated + '）');
    } catch (e) {
      toast('更新失败：' + e.message);
    } finally {
      btn.disabled = false; btn.textContent = oldTxt;
    }
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    // 顶栏
    setData(RAW);
    $('btnUpdate').onclick = updateData;

    // 选号
    refreshSelUI();
    buildPresets();

    // Tab
    document.querySelectorAll('.tab').forEach(t => t.onclick = () => switchPane(t.dataset.pane));

    // 条件输入
    ['sumMin', 'sumMax', 'spanMin', 'spanMax'].forEach(id => {
      $(id).onchange = () => {
        ST.sumMin = +$('sumMin').value; ST.sumMax = +$('sumMax').value;
        ST.spanMin = +$('spanMin').value; ST.spanMax = +$('spanMax').value;
        drawStrategy();
      };
    });
    $('fShape').onchange = () => { ST.shape = $('fShape').value; drawStrategy(); };
    $('fParity').onchange = () => { ST.parity = $('fParity').value; drawStrategy(); };
    $('fSize').onchange = () => { ST.size = $('fSize').value; drawStrategy(); };
    $('btPeriod').onchange = () => {
      const v = $('btPeriod').value; ST.btPeriod = v === 'all' ? -1 : parseInt(v, 10); drawStrategy();
    };
    $('btnReset').onclick = () => {
      ST.sel = [ALLD(), ALLD(), ALLD()];
      ST.sumMin = 0; ST.sumMax = 27; ST.spanMin = 0; ST.spanMax = 9;
      ST.shape = 'any'; ST.parity = 'any'; ST.size = 'any';
      applyFilterToUI({ sumMin: 0, sumMax: 27, spanMin: 0, spanMax: 9, shape: 'any', parity: 'any', size: 'any' });
      refreshSelUI(); drawStrategy();
    };
    $('showRange').onchange = () => {
      const v = $('showRange').value;
      ST.show = v === 'all' ? 'all' : parseInt(v, 10);
      drawStrategy(); drawMiss(); drawMetric();
    };

    // 扫描
    $('btnScan').onclick = runScan;
    $('scanSort').onchange = () => { if (window.__scanRows) renderScan(window.__scanRows.slice(), $('scanSort').value); };
    $('btnRandom').onclick = () => {
      const play = $('scanPlay').value;
      const per = $('scanPeriod').value === 'all' ? -1 : +$('scanPeriod').value;
      const rnd = n => Math.floor(Math.random() * n);
      const rows = [];
      for (let k = 0; k < 20; k++) {
        let sel, label;
        if (play.indexOf('1D') === 0) {
          const d = rnd(10); sel = [only(d), ALLD(), ALLD()]; label = '随机 ' + d;
        } else if (play.indexOf('2D') === 0) {
          const x = rnd(10), y = rnd(10);
          sel = [only(x), only(y), ALLD()]; label = '随机 ' + x + '·' + y;
        } else {
          const a = rnd(10), b = rnd(10), c = rnd(10);
          sel = [only(a), only(b), only(c)]; label = '随机 ' + a + b + c;
        }
        const r = evalCandidate({ label, sel, f: { sumMin: 0, sumMax: 27, spanMin: 0, spanMax: 9, shape: 'any', parity: 'any', size: 'any' } }, per);
        if (r) rows.push(r);
      }
      renderScan(rows, $('scanSort').value);
      toast('已随机生成 20 组组合并回测');
    };

    // 遗漏页
    const onPos = () => { ST.missSrc = 'pos'; drawMiss(); };
    const onAny = () => { ST.missSrc = 'any'; drawMiss(); };
    const posEl = $('posPick'); posEl.innerHTML = '';
    POSNAME.forEach((nm, i) => {
      const b = document.createElement('div');
      b.className = 'digit' + (i === ST.pos ? ' on' : ''); b.textContent = nm;
      b.style.width = '46px';
      b.onclick = () => {
        ST.pos = i;
        Array.from(posEl.children).forEach((x, j) => x.className = 'digit' + (j === i ? ' on' : ''));
        if (!ST.nums.length) { ST.nums = [D[N - 1].a]; buildChips('numPick', 'nums', onPos); }
        onPos();
      };
      posEl.appendChild(b);
    });
    buildChips('numPick', 'nums', onPos);
    buildChips('anyPick', 'numsAny', onAny, 'on-c');
    $('missMode').onchange = () => { ST.missMode = $('missMode').value; drawMiss(); };

    // 和值页
    document.querySelectorAll('#metricPick .preset').forEach(p => {
      p.onclick = () => {
        document.querySelectorAll('#metricPick .preset').forEach(x => x.classList.remove('active'));
        p.classList.add('active'); ST.metric = p.dataset.metric; drawMetric();
      };
    });
    $('metricMode').onchange = () => { ST.metricMode = $('metricMode').value; drawMetric(); };

    // 历史页
    $('histSearch').oninput = drawHistory;
    $('histShape').onchange = drawHistory;

    // 记事本
    $('noteBox').oninput = onNoteInput;
    $('btnNoteSave').onclick = () => { if (noteTimer) { clearTimeout(noteTimer); noteTimer = null; } saveNotesNow(); };
    $('btnNoteClear').onclick = () => {
      if (!$('noteBox').value) { toast('记事本已经是空的'); return; }
      if (!confirm('确定清空全部笔记？此操作不可撤销。')) return;
      $('noteBox').value = '';
      saveNotesNow('');
      toast('笔记已清空');
    };

    // 首屏
    drawStrategy();
    const h = location.hash.replace('#', '');
    if (h && PANE_DRAW[h]) switchPane(h);
  }

  // 等待 echarts 与 DOM
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
