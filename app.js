(function () {
  'use strict';

  // ---------- 熱量模型（示意用）----------
  // Q: 0~180 的「熱量」。分段：冰升溫 / 熔化停留 / 水升溫 / 沸騰停留 / 汽升溫
  var Q_MELT0 = 20, Q_MELT1 = 50, Q_BOIL0 = 110, Q_BOIL1 = 170, Q_MAX = 180;

  function qToT(q) {
    if (q <= Q_MELT0) return q - 20;
    if (q <= Q_MELT1) return 0;
    if (q <= Q_BOIL0) return (q - Q_MELT1) / 0.6;
    if (q <= Q_BOIL1) return 100;
    return 100 + (q - Q_BOIL1) / 0.5;
  }
  function tToQ(t) {
    if (t < 0) return t + 20;
    if (t === 0) return Q_MELT0;
    if (t < 100) return Q_MELT1 + 0.6 * t;
    if (t === 100) return Q_BOIL0;
    return Q_BOIL1 + 0.5 * (t - 100);
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------- DOM ----------
  var $ = function (id) { return document.getElementById(id); };
  var cv = $('sim-canvas'), ctx = cv.getContext('2d');
  var ch = $('chart'), cctx = ch.getContext('2d');
  var slider = $('tempSlider'), sliderOut = $('sliderOut');
  var btnHeat = $('btnHeat'), btnCool = $('btnCool'), btnPause = $('btnPause');
  var btnSpeed = $('btnSpeed'), btnReset = $('btnReset');
  var elName = $('stateName'), elTemp = $('tempVal'), elDesc = $('stateDesc'), elHint = $('stateHint');
  var elSum = $('chartSummary');

  // 高解析度
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = 600, H = 460, CW = 480, CH = 400;
  cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ch.width = CW * dpr; ch.height = CH * dpr; cctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // ---------- 粒子 ----------
  var R = 10, COLS = 12, ROWS = 5, N = COLS * ROWS;
  var parts = [];
  var order = [];
  for (var i = 0; i < N; i++) order.push(i);
  for (i = N - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
  for (i = 0; i < N; i++) {
    var col = i % COLS, row = Math.floor(i / COLS);
    var hx = (W - (COLS - 1) * 30) / 2 + col * 30 + (row % 2 ? 0 : 0);
    var hy = H - 18 - row * 26;
    parts.push({
      hx: hx, hy: hy, x: hx, y: hy, vx: 0, vy: 0,
      rank: (order[i] + 0.5) / N, state: 0,
      ph: [Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28],
      fr: [0.8 + Math.random() * 0.6, 0.9 + Math.random() * 0.6, 0.7 + Math.random() * 0.6, 1 + Math.random() * 0.5]
    });
  }

  // ---------- 狀態 ----------
  var Q = 0, mode = 'idle', paused = false, fast = false;
  var simT = 0, chartT = 0, sampleAcc = 0, osc = 0;
  var data = [];

  function fractions() {
    var m = clamp((Q - Q_MELT0) / (Q_MELT1 - Q_MELT0), 0, 1);
    var b = clamp((Q - Q_BOIL0) / (Q_BOIL1 - Q_BOIL0), 0, 1);
    return { m: m, b: b };
  }

  function randVel(p, sp) {
    var a = Math.random() * 6.283;
    p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
  }

  var G = 500, COH = 500, COH_R = 52;

  function step(dt) {
    var T = qToT(Q), k = clamp((T + 20) / 140, 0, 1);
    var fr = fractions();
    var vl = 30 + 60 * k, vg = 40 + 200 * k;
    var amp = 0.8 + 18 * k, fw = 8 + 40 * k;
    osc += dt * fw;
    var n, p, q, dx, dy, d2, d, nx, ny, rel, s;

    for (n = 0; n < N; n++) {
      p = parts[n];
      var ns = p.rank < fr.b ? 2 : (p.rank < fr.m ? 1 : 0);
      if (ns !== p.state) {
        if (ns === 1 && p.state === 0) randVel(p, vl);
        else if (ns === 2) randVel(p, vg);
        else if (ns === 1 && p.state === 2) { /* 氣→液：保留速度，由控溫慢慢降低 */ }
        p.state = ns;
      }
    }

    for (n = 0; n < N; n++) {
      p = parts[n];
      if (p.state === 0) {
        var ox = amp * (0.6 * Math.sin(osc * p.fr[0] + p.ph[0]) + 0.4 * Math.sin(osc * p.fr[1] * 1.7 + p.ph[1]));
        var oy = amp * (0.6 * Math.sin(osc * p.fr[2] + p.ph[2]) + 0.4 * Math.sin(osc * p.fr[3] * 1.7 + p.ph[3]));
        var e = Math.min(1, 10 * dt);
        p.x += (p.hx + ox - p.x) * e;
        p.y += (p.hy + oy - p.y) * e;
        p.vx = p.vy = 0;
      } else {
        if (p.state === 1) p.vy += G * dt;
        // 控溫：速度趨近目標
        var tgt = p.state === 1 ? vl : vg;
        var sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
        if (sp < 1) { randVel(p, tgt); sp = tgt; }
        var f = 1 + Math.min(1, 3 * dt) * (tgt / sp - 1);
        p.vx *= f; p.vy *= f;
      }
    }

    // 粒子間作用
    for (n = 0; n < N; n++) {
      p = parts[n];
      for (var m2 = n + 1; m2 < N; m2++) {
        q = parts[m2];
        if (p.state === 0 && q.state === 0) continue;
        dx = q.x - p.x; dy = q.y - p.y; d2 = dx * dx + dy * dy;
        if (d2 > COH_R * COH_R || d2 < 0.0001) continue;
        d = Math.sqrt(d2); nx = dx / d; ny = dy / d;
        // 液態附近的吸引力
        if ((p.state === 1 && q.state !== 2) || (q.state === 1 && p.state !== 2)) {
          var a = COH * (1 - d / COH_R) * dt;
          if (p.state === 1) { p.vx += nx * a; p.vy += ny * a; }
          if (q.state === 1) { q.vx -= nx * a; q.vy -= ny * a; }
        }
        if (d < 2 * R) {
          var ov = 2 * R - d;
          if (p.state !== 0 && q.state !== 0) {
            p.x -= nx * ov / 2; p.y -= ny * ov / 2; q.x += nx * ov / 2; q.y += ny * ov / 2;
            rel = (p.vx - q.vx) * nx + (p.vy - q.vy) * ny;
            if (rel > 0) { p.vx -= rel * nx; p.vy -= rel * ny; q.vx += rel * nx; q.vy += rel * ny; }
          } else if (p.state === 0) {
            q.x += nx * ov; q.y += ny * ov;
            s = q.vx * nx + q.vy * ny; if (s < 0) { q.vx -= 2 * s * nx; q.vy -= 2 * s * ny; }
          } else {
            p.x -= nx * ov; p.y -= ny * ov;
            s = p.vx * nx + p.vy * ny; if (s > 0) { p.vx -= 2 * s * nx; p.vy -= 2 * s * ny; }
          }
        }
      }
    }

    // 移動與碰壁
    for (n = 0; n < N; n++) {
      p = parts[n];
      if (p.state === 0) continue;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < R) { p.x = R; p.vx = Math.abs(p.vx); }
      if (p.x > W - R) { p.x = W - R; p.vx = -Math.abs(p.vx); }
      if (p.y < R) { p.y = R; p.vy = Math.abs(p.vy); }
      if (p.y > H - R) { p.y = H - R; p.vy = -Math.abs(p.vy); }
    }
  }

  // ---------- 狀態文字 ----------
  var lastKey = '';
  function updateStatus() {
    var T = qToT(Q), fr = fractions();
    var name, desc, cls, plateau = 0;
    if (fr.b >= 1) { name = '氣態'; cls = 's2'; desc = '分子四處飛行、距離很遠，不停撞擊容器壁。'; }
    else if (fr.b > 0) { name = '沸騰中（液態＋氣態）'; cls = 's1'; desc = '一部分分子掙脫了，變成水蒸氣飛走。'; plateau = 2; }
    else if (fr.m >= 1) { name = '液態'; cls = 's1'; desc = '分子互相滑動、仍聚在一起。'; }
    else if (fr.m > 0) { name = '熔化中（固態＋液態）'; cls = 's0'; desc = '冰裡的分子一個一個鬆開，開始變成水。'; plateau = 1; }
    else { name = '固態'; cls = 's0'; desc = '分子排列整齊，只在原地小幅震動。'; }

    var hint = '';
    if (plateau) {
      if (mode === 'heat') hint = '🔥 持續吸熱中：熱量用來拆開分子之間的連結，所以溫度暫時不上升！';
      else if (mode === 'cool') hint = '❄️ 持續放熱中：分子重新連結，所以溫度暫時不下降！';
      else hint = '溫度停在 ' + (plateau === 1 ? '0' : '100') + '°C：按「加熱」或「冷卻」看看會發生什麼事。';
    }
    var shown = Math.round(T);
    elTemp.textContent = shown;
    var key = name + '|' + hint;
    if (key !== lastKey) {
      lastKey = key;
      elName.textContent = name; elName.className = 'state-name ' + cls;
      elDesc.textContent = desc;
      if (hint) { elHint.textContent = hint; elHint.hidden = false; } else { elHint.hidden = true; }
    }
    sliderOut.textContent = shown + '°C';
    if (document.activeElement !== slider || mode !== 'idle') slider.value = shown;
    slider.setAttribute('aria-valuetext', '攝氏 ' + shown + ' 度，' + name);
  }

  // ---------- 繪圖 ----------
  function hsl(k, light) {
    var hue = 215 - 205 * k;
    return 'hsl(' + hue.toFixed(0) + ',80%,' + (light || 48) + '%)';
  }

  function draw() {
    var T = qToT(Q), k = clamp((T + 20) / 140, 0, 1);
    ctx.clearRect(0, 0, W, H);
    // 熱源／冷源
    if (mode === 'heat' && !paused) {
      var g = ctx.createLinearGradient(0, H - 70, 0, H);
      g.addColorStop(0, 'rgba(255,120,0,0)'); g.addColorStop(1, 'rgba(255,90,0,0.55)');
      ctx.fillStyle = g; ctx.fillRect(0, H - 70, W, 70);
    } else if (mode === 'cool' && !paused) {
      var g2 = ctx.createLinearGradient(0, H - 70, 0, H);
      g2.addColorStop(0, 'rgba(0,140,255,0)'); g2.addColorStop(1, 'rgba(0,140,255,0.45)');
      ctx.fillStyle = g2; ctx.fillRect(0, H - 70, W, 70);
    }
    var col = hsl(k, 48);
    for (var n = 0; n < N; n++) {
      var p = parts[n];
      ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, 6.2832);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(p.x - 3, p.y - 3, 2.5, 0, 6.2832);
      ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill();
    }
    if (paused) {
      ctx.fillStyle = 'rgba(20,33,61,0.75)'; ctx.fillRect(W - 110, 10, 100, 34);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 18px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('⏸ 已暫停', W - 60, 33);
    }
  }

  var YMIN = -20, YMAX = 120;
  function drawChart() {
    var L = 52, Rr = 14, Tp = 16, B = 40;
    var pw = CW - L - Rr, ph = CH - Tp - B;
    var xmax = Math.max(30, Math.ceil((chartT + 2) / 10) * 10);
    function X(t) { return L + t / xmax * pw; }
    function Y(v) { return Tp + (YMAX - v) / (YMAX - YMIN) * ph; }
    cctx.clearRect(0, 0, CW, CH);
    cctx.font = '14px sans-serif'; cctx.textAlign = 'right'; cctx.textBaseline = 'middle';
    var ticks = [-20, 0, 25, 50, 75, 100, 120];
    for (var i = 0; i < ticks.length; i++) {
      var v = ticks[i], y = Y(v);
      cctx.beginPath(); cctx.moveTo(L, y); cctx.lineTo(CW - Rr, y);
      if (v === 0 || v === 100) { cctx.setLineDash([6, 5]); cctx.strokeStyle = '#8a3b12'; cctx.lineWidth = 1.5; }
      else { cctx.setLineDash([]); cctx.strokeStyle = '#d5dce8'; cctx.lineWidth = 1; }
      cctx.stroke(); cctx.setLineDash([]);
      cctx.fillStyle = '#14213d'; cctx.fillText(v + '', L - 6, y);
    }
    cctx.textAlign = 'center'; cctx.textBaseline = 'top';
    for (var t = 0; t <= xmax; t += xmax / 5) {
      cctx.fillText(Math.round(t) + '', X(t), CH - B + 6);
    }
    cctx.fillText('時間（秒）', L + pw / 2, CH - 20);
    cctx.save(); cctx.translate(14, Tp + ph / 2); cctx.rotate(-Math.PI / 2);
    cctx.textBaseline = 'middle'; cctx.fillText('溫度（°C）', 0, 0); cctx.restore();
    cctx.strokeStyle = '#14213d'; cctx.lineWidth = 2;
    cctx.beginPath(); cctx.moveTo(L, Tp); cctx.lineTo(L, Tp + ph); cctx.lineTo(CW - Rr, Tp + ph); cctx.stroke();

    if (data.length) {
      cctx.beginPath(); cctx.strokeStyle = '#0a4f9e'; cctx.lineWidth = 3; cctx.lineJoin = 'round';
      for (i = 0; i < data.length; i++) {
        var px = X(data[i][0]), py = Y(data[i][1]);
        if (i === 0) cctx.moveTo(px, py); else cctx.lineTo(px, py);
      }
      cctx.stroke();
      var last = data[data.length - 1];
      cctx.beginPath(); cctx.arc(X(last[0]), Y(last[1]), 6, 0, 6.2832);
      cctx.fillStyle = '#b3260e'; cctx.fill(); cctx.strokeStyle = '#fff'; cctx.lineWidth = 2; cctx.stroke();
    }
  }

  function pushPoint() {
    data.push([chartT, qToT(Q)]);
    if (data.length > 1500) data.splice(0, 2);
    drawChart();
    var T = Math.round(qToT(Q));
    elSum.textContent = '目前溫度 ' + T + '°C，已記錄 ' + Math.round(chartT) + ' 秒。' +
      (data.length > 20 ? '水平線段表示吸熱但溫度不變。' : '');
  }

  // ---------- 控制 ----------
  function setMode(m) {
    mode = (mode === m) ? 'idle' : m;
    btnHeat.setAttribute('aria-pressed', mode === 'heat');
    btnCool.setAttribute('aria-pressed', mode === 'cool');
    if (paused && mode !== 'idle') setPaused(false);
    lastKey = '';
    updateStatus();
  }
  function setPaused(v) {
    paused = v;
    btnPause.setAttribute('aria-pressed', paused);
    btnPause.textContent = paused ? '▶ 繼續' : '⏸ 暫停';
  }
  function stopMode() {
    mode = 'idle';
    btnHeat.setAttribute('aria-pressed', 'false');
    btnCool.setAttribute('aria-pressed', 'false');
  }
  function reset() {
    stopMode(); setPaused(false);
    Q = 0; data = []; chartT = 0; sampleAcc = 0;
    for (var n = 0; n < N; n++) { var p = parts[n]; p.x = p.hx; p.y = p.hy; p.vx = p.vy = 0; p.state = 0; }
    elSum.textContent = '按「加熱」開始畫出加熱曲線。';
    lastKey = ''; updateStatus(); drawChart();
  }

  btnHeat.addEventListener('click', function () { setMode('heat'); });
  btnCool.addEventListener('click', function () { setMode('cool'); });
  btnPause.addEventListener('click', function () { setPaused(!paused); });
  btnReset.addEventListener('click', reset);
  btnSpeed.addEventListener('click', function () {
    fast = !fast; btnSpeed.textContent = '速度：' + (fast ? '快' : '慢');
  });
  slider.addEventListener('input', function () {
    stopMode();
    Q = tToQ(parseInt(slider.value, 10));
    lastKey = ''; updateStatus(); pushPoint();
  });
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var key = e.key.toLowerCase();
    var onBtn = e.target && e.target.tagName === 'BUTTON';
    if (key === 'h') setMode('heat');
    else if (key === 'c') setMode('cool');
    else if (key === 'p' || (key === ' ' && !onBtn)) { e.preventDefault(); setPaused(!paused); }
    else if (key === 'r') reset();
  });

  // ---------- 主迴圈 ----------
  var lastTs = 0;
  function frame(ts) {
    var dt = lastTs ? Math.min((ts - lastTs) / 1000, 1 / 20) : 1 / 60;
    lastTs = ts;
    if (!paused) {
      if (mode !== 'idle') {
        var rate = fast ? 20 : 8;
        Q += (mode === 'heat' ? 1 : -1) * rate * dt;
        if (Q >= Q_MAX) { Q = Q_MAX; stopMode(); lastKey = ''; }
        if (Q <= 0) { Q = 0; stopMode(); lastKey = ''; }
        chartT += dt; sampleAcc += dt;
        if (sampleAcc >= 0.2) { sampleAcc = 0; pushPoint(); }
      }
      step(dt / 2); step(dt / 2);
      updateStatus();
    }
    draw();
    requestAnimationFrame(frame);
  }

  updateStatus(); drawChart();
  requestAnimationFrame(frame);
})();
