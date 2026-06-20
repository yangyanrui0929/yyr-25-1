(function () {
  'use strict';

  // ========== 全局状态 ==========
  const STORAGE_KEY = 'stratum_echo_survey_v1';
  const W = 900, H = 500;
  const MAX_DEPTH = 200;
  const WAVE_SPEED_BASE = 2500;

  const state = {
    profileId: 1,
    profile: null,
    sources: [],
    receivers: [],
    annotations: [],
    notes: [],
    history: [],
    tool: 'select',
    annType: 'void',
    selectedProbe: null,
    annStart: null,
    isFiring: false,
    fireTimer: null,
    currentFire: null,
    echoes: {},
    selectedReceiverId: null,
    report: null,
    lastScore: null,
  };

  // ========== 工具函数 ==========
  const $ = (id) => document.getElementById(id);
  const rand = (a, b) => a + Math.random() * (b - a);
  const randi = (a, b) => Math.floor(rand(a, b));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function showToast(msg, type = '') {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast show ' + type;
    setTimeout(() => { t.className = 'toast ' + type; }, 2000);
  }

  function yToDepth(y) { return (y / H) * MAX_DEPTH; }
  function depthToY(d) { return (d / MAX_DEPTH) * H; }
  function xToWidth(x) { return (x / W) * 900; }

  function uid() { return Math.random().toString(36).slice(2, 10); }

  // ========== 地层生成 ==========
  function generateProfile() {
    const layers = [];
    let curDepth = 0;
    const layerCount = randi(4, 7);
    const rockTypes = [
      { name: '表土层', color: '#8B6914', vel: 1800 },
      { name: '沉积岩', color: '#6B4423', vel: 2500 },
      { name: '变质岩', color: '#4A3728', vel: 3500 },
      { name: '火成岩', color: '#3A3030', vel: 4500 },
      { name: '基岩层', color: '#2A2525', vel: 5500 },
    ];
    for (let i = 0; i < layerCount; i++) {
      const thickness = rand(25, 55);
      const rt = rockTypes[Math.min(i, rockTypes.length - 1)];
      const nodes = [];
      const baseY = depthToY(curDepth + thickness);
      const startY = depthToY(curDepth);
      for (let x = 0; x <= W; x += 30) {
        const wobble = Math.sin(x * 0.012 + i * 1.5) * 8 + rand(-4, 4);
        nodes.push({ x, y: baseY + wobble });
      }
      layers.push({
        id: uid(),
        name: rt.name,
        topDepth: curDepth,
        bottomDepth: curDepth + thickness,
        topY: startY,
        nodes,
        color: rt.color,
        velocity: rt.vel + rand(-200, 200),
      });
      curDepth += thickness;
    }

    const voids = [];
    const voidCount = randi(1, 3);
    for (let i = 0; i < voidCount; i++) {
      voids.push({
        id: uid(),
        x: rand(100, W - 100),
        y: rand(120, H - 60),
        rx: rand(25, 55),
        ry: rand(18, 38),
      });
    }

    const faults = [];
    const faultCount = randi(0, 2);
    for (let i = 0; i < faultCount; i++) {
      const x1 = rand(80, W - 300);
      const y1 = rand(80, H - 120);
      const angle = rand(0.4, 1.0) * (Math.random() > 0.5 ? 1 : -1);
      const len = rand(150, 300);
      faults.push({
        id: uid(),
        x1, y1,
        x2: x1 + Math.cos(angle) * len,
        y2: y1 + Math.sin(angle) * len,
      });
    }

    const minerals = [];
    const minCount = randi(1, 3);
    for (let i = 0; i < minCount; i++) {
      minerals.push({
        id: uid(),
        cx: rand(100, W - 100),
        cy: rand(150, H - 50),
        rx: rand(30, 60),
        ry: rand(15, 30),
        angle: rand(-0.5, 0.5),
      });
    }

    return { layers, voids, faults, minerals, generatedAt: Date.now() };
  }

  function pointInVoid(px, py, v) {
    const dx = (px - v.x) / v.rx;
    const dy = (py - v.y) / v.ry;
    return dx * dx + dy * dy <= 1;
  }

  function pointNearFault(px, py, f, tol = 14) {
    const { x1, y1, x2, y2 } = f;
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(px - x1, py - y1) < tol;
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = clamp(t, 0, 1);
    const cx = x1 + t * dx, cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy) < tol;
  }

  function pointInMineral(px, py, m) {
    const cos = Math.cos(-m.angle), sin = Math.sin(-m.angle);
    const dx = px - m.cx, dy = py - m.cy;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return (rx * rx) / (m.rx * m.rx) + (ry * ry) / (m.ry * m.ry) <= 1;
  }

  function getLayerAt(y) {
    for (const L of state.profile.layers) {
      if (y >= L.topY && y < L.topY + (L.nodes[L.nodes.length - 1].y - L.topY + 60)) return L;
    }
    return state.profile.layers[state.profile.layers.length - 1];
  }

  // ========== Canvas: 地下剖面 ==========
  function renderProfile() {
    const cvs = $('profileCanvas');
    const ctx = cvs.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    // 背景网格
    ctx.strokeStyle = 'rgba(60,90,130,0.18)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 50) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 50) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // 地层（只绘制模糊轮廓，不直接显示真实结构）
    const p = state.profile;
    if (p) {
      for (let i = 0; i < p.layers.length; i++) {
        const L = p.layers[i];
        // 底层填充
        ctx.fillStyle = L.color + '22';
        ctx.beginPath();
        ctx.moveTo(0, L.topY);
        for (const n of L.nodes) ctx.lineTo(n.x, n.y);
        ctx.lineTo(W, H);
        ctx.lineTo(0, H);
        ctx.closePath();
        ctx.fill();

        // 地层界面线（浅）
        if (i < p.layers.length - 1) {
          ctx.strokeStyle = 'rgba(120,150,180,0.25)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          for (let j = 0; j < L.nodes.length; j++) {
            const n = L.nodes[j];
            if (j === 0) ctx.moveTo(n.x, n.y);
            else ctx.lineTo(n.x, n.y);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // 真实地质特征在震波后会显现，但默认不绘制，让玩家通过回声推断
    }

    // 用户标注
    for (const a of state.annotations) {
      drawAnnotation(ctx, a);
    }

    // 正在绘制的标注
    if (state.annStart && state.tool === 'annotate') {
      ctx.strokeStyle = getAnnColor(state.annType);
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      if (state.annType === 'layer' || state.annType === 'fault') {
        ctx.beginPath();
        ctx.moveTo(state.annStart.x, state.annStart.y);
        ctx.lineTo(state.annStart.curX, state.annStart.curY);
        ctx.stroke();
      } else {
        const dx = state.annStart.curX - state.annStart.x;
        const dy = state.annStart.curY - state.annStart.y;
        ctx.beginPath();
        ctx.ellipse(state.annStart.x + dx / 2, state.annStart.y + dy / 2,
          Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 震波源
    for (const s of state.sources) {
      drawProbe(ctx, s, 'source');
    }
    // 接收器
    for (const r of state.receivers) {
      drawProbe(ctx, r, 'receiver');
    }

    // 震波传播动画
    if (state.currentFire && state.currentFire.waves) {
      for (const w of state.currentFire.waves) {
        ctx.strokeStyle = `rgba(255,215,80,${0.7 - w.age * 0.015})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  function getAnnColor(type) {
    return { void: '#5c6bc0', fault: '#ff7043', mineral: '#ffd54f', layer: '#66bb6a' }[type] || '#fff';
  }

  function drawAnnotation(ctx, a) {
    ctx.strokeStyle = getAnnColor(a.type);
    ctx.fillStyle = getAnnColor(a.type) + '33';
    ctx.lineWidth = 2;
    if (a.type === 'layer' || a.type === 'fault') {
      ctx.beginPath();
      ctx.moveTo(a.x1, a.y1); ctx.lineTo(a.x2, a.y2);
      ctx.stroke();
      ctx.fillStyle = getAnnColor(a.type);
      ctx.fillText(getAnnLabel(a.type), (a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2 - 6);
    } else {
      const cx = (a.x1 + a.x2) / 2, cy = (a.y1 + a.y2) / 2;
      const rx = Math.abs(a.x2 - a.x1) / 2, ry = Math.abs(a.y2 - a.y1) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = getAnnColor(a.type);
      ctx.font = '11px sans-serif';
      ctx.fillText(getAnnLabel(a.type), cx - 12, cy + 4);
    }
  }

  function getAnnLabel(type) {
    return { void: '空洞', fault: '断层', mineral: '矿化带', layer: '地层' }[type] || '?';
  }

  function drawProbe(ctx, p, type) {
    const color = type === 'source' ? '#ff5252' : '#00a8ff';
    const selected = state.selectedProbe && state.selectedProbe.id === p.id;
    if (selected) {
      ctx.strokeStyle = '#ffd54f';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(type === 'source' ? 'S' : 'R', p.x, p.y);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = color;
    ctx.font = '10px sans-serif';
    ctx.fillText(p.name || (type === 'source' ? '震源' : '接收'), p.x + 14, p.y + 4);
  }

  // ========== 震波模拟 ==========
  function fireSeismic() {
    if (state.sources.length === 0) { showToast('请先放置至少一个震波源', 'warn'); return; }
    if (state.isFiring) return;
    state.isFiring = true;
    $('btnFire').disabled = true;
    $('btnStop').disabled = false;

    const freq = parseInt($('waveFreq').value);
    const amp = parseInt($('waveAmp').value);

    // 为每个震源发射
    const waves = state.sources.map(s => ({
      x: s.x, y: s.y, r: 0, age: 0, maxR: Math.hypot(W, H),
      srcId: s.id, freq, amp,
    }));
    state.currentFire = { waves, startTime: Date.now(), freq, amp };

    // 为每个接收器生成回声样本
    for (const r of state.receivers) {
      state.echoes[r.id] = state.echoes[r.id] || [];
      state.echoes[r.id].push({
        freq, amp, samples: [], sampleRate: 200,
        duration: 2.0, firedAt: Date.now(), srcIds: state.sources.map(s => s.id),
      });
      const last = state.echoes[r.id][state.echoes[r.id].length - 1];
      generateEchoSamples(last, r);
    }

    state.fireTimer = setInterval(tickWaves, 30);
  }

  function tickWaves() {
    if (!state.currentFire) return;
    let active = false;
    for (const w of state.currentFire.waves) {
      w.age += 1;
      const layer = getLayerAt(w.y);
      const speedScale = layer.velocity / WAVE_SPEED_BASE;
      w.r += 4 * speedScale;
      if (w.r < w.maxR && w.age < 100) active = true;
    }
    renderProfile();
    if (state.selectedReceiverId) renderEcho();
    if (!active) stopFiring();
  }

  function stopFiring() {
    state.isFiring = false;
    if (state.fireTimer) { clearInterval(state.fireTimer); state.fireTimer = null; }
    if (state.currentFire) state.currentFire.waves = [];
    $('btnFire').disabled = false;
    $('btnStop').disabled = true;
    renderProfile();
    updateReceiverSelect();
    if (state.selectedReceiverId && state.echoes[state.selectedReceiverId]) {
      renderEcho();
    }
  }

  // 生成回声样本（基于真实地层特征）
  function generateEchoSamples(echo, receiver) {
    const sr = echo.sampleRate;
    const dur = echo.duration;
    const N = Math.floor(sr * dur);
    const samples = new Float32Array(N);

    // 震源直达波 + 地层/特征反射波
    for (const s of state.sources) {
      // 直达波
      addWavePacket(samples, sr, s, receiver, echo, 1.0, 1.0);

      // 地层界面反射
      for (const L of state.profile.layers) {
        for (const n of L.nodes) {
          const mid = { x: n.x, y: n.y };
          const d1 = dist(s, mid), d2 = dist(mid, receiver);
          const layerVel = L.velocity;
          const t = (d1 + d2) / layerVel * 0.02;
          const idx = Math.floor(t * sr);
          if (idx > 5 && idx < N - 10) {
            const amp = echo.amp * 0.35 / (1 + (d1 + d2) * 0.003);
            addSinusoid(samples, idx, sr, echo.freq, amp, 40);
          }
        }
      }

      // 空洞反射（强反射）
      for (const v of state.profile.voids) {
        for (const pt of sampleEllipse(v, 6)) {
          const d1 = dist(s, pt), d2 = dist(pt, receiver);
          const t = (d1 + d2) / WAVE_SPEED_BASE * 0.025;
          const idx = Math.floor(t * sr);
          if (idx > 10 && idx < N - 10) {
            const amp = echo.amp * 0.7 / (1 + (d1 + d2) * 0.002);
            addSinusoid(samples, idx, sr, echo.freq * 1.3, amp, 55);
          }
        }
      }

      // 断层反射（散射）
      for (const f of state.profile.faults) {
        for (const pt of sampleLine(f, 8)) {
          const d1 = dist(s, pt), d2 = dist(pt, receiver);
          const t = (d1 + d2) / WAVE_SPEED_BASE * 0.022;
          const idx = Math.floor(t * sr);
          if (idx > 10 && idx < N - 10) {
            const amp = echo.amp * 0.55 / (1 + (d1 + d2) * 0.0025);
            addSinusoid(samples, idx, sr, echo.freq * 0.8, amp, 35);
          }
        }
      }

      // 矿化带反射（特征频谱）
      for (const m of state.profile.minerals) {
        for (const pt of sampleEllipseMineral(m, 5)) {
          const d1 = dist(s, pt), d2 = dist(pt, receiver);
          const t = (d1 + d2) / WAVE_SPEED_BASE * 0.023;
          const idx = Math.floor(t * sr);
          if (idx > 10 && idx < N - 10) {
            const amp = echo.amp * 0.5 / (1 + (d1 + d2) * 0.0025);
            addSinusoid(samples, idx, sr, echo.freq * 1.6, amp, 45);
            addSinusoid(samples, idx + 20, sr, echo.freq * 2.1, amp * 0.5, 30);
          }
        }
      }
    }

    // 噪声
    for (let i = 0; i < N; i++) {
      samples[i] += (Math.random() - 0.5) * echo.amp * 0.08;
    }

    echo.samples = samples;
  }

  function addWavePacket(samples, sr, s, r, echo, ampScale, freqScale) {
    const d = dist(s, r);
    const vel = WAVE_SPEED_BASE;
    const t = d / vel * 0.02;
    const idx = clamp(Math.floor(t * sr), 5, samples.length - 20);
    const amp = echo.amp * ampScale / (1 + d * 0.004);
    addSinusoid(samples, idx, sr, echo.freq * freqScale, amp, 50);
  }

  function addSinusoid(samples, startIdx, sr, freq, amp, cycles) {
    const total = Math.min(cycles * 10, samples.length - startIdx);
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const env = Math.exp(-i / (cycles * 3)) * Math.sin((i / total) * Math.PI);
      const v = amp * env * Math.sin(2 * Math.PI * freq * t);
      const idx = startIdx + i;
      if (idx >= 0 && idx < samples.length) samples[idx] += v;
    }
  }

  function sampleEllipse(v, n) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push({ x: v.x + Math.cos(a) * v.rx, y: v.y + Math.sin(a) * v.ry });
    }
    return pts;
  }

  function sampleEllipseMineral(m, n) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const lx = Math.cos(a) * m.rx, ly = Math.sin(a) * m.ry;
      const cos = Math.cos(m.angle), sin = Math.sin(m.angle);
      pts.push({ x: m.cx + lx * cos - ly * sin, y: m.cy + lx * sin + ly * cos });
    }
    return pts;
  }

  function sampleLine(f, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push({ x: f.x1 + (f.x2 - f.x1) * t, y: f.y1 + (f.y2 - f.y1) * t });
    }
    return pts;
  }

  // ========== Echo 渲染 ==========
  function renderEcho() {
    const cvs = $('echoCanvas');
    const ctx = cvs.getContext('2d');
    const ew = cvs.width, eh = cvs.height;
    ctx.clearRect(0, 0, ew, eh);

    ctx.fillStyle = '#06101e';
    ctx.fillRect(0, 0, ew, eh);

    // 网格
    ctx.strokeStyle = 'rgba(60,90,130,0.2)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= ew; x += ew / 10) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, eh); ctx.stroke();
    }
    for (let y = 0; y <= eh; y += eh / 4) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(ew, y); ctx.stroke();
    }

    // 中线
    ctx.strokeStyle = 'rgba(120,150,180,0.4)';
    ctx.beginPath(); ctx.moveTo(0, eh / 2); ctx.lineTo(ew, eh / 2); ctx.stroke();

    if (!state.selectedReceiverId) {
      ctx.fillStyle = '#6c7f97';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('请选择接收器并发射震波以查看回声曲线', ew / 2, eh / 2);
      ctx.textAlign = 'start';
      return;
    }

    const echos = state.echoes[state.selectedReceiverId];
    if (!echos || echos.length === 0) {
      ctx.fillStyle = '#6c7f97';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('该接收器暂无回声数据，发射震波后显示', ew / 2, eh / 2);
      ctx.textAlign = 'start';
      return;
    }

    // 显示最近一次（或叠加）
    const colors = ['#00d4a8', '#00a8ff', '#ffd54f', '#ff7043', '#ff5252'];
    echos.forEach((echo, ei) => {
      if (!echo.samples) return;
      const samples = echo.samples;
      const N = samples.length;
      const color = colors[ei % colors.length];
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const x = (i / N) * ew;
        const y = eh / 2 - (samples[i] / 12) * (eh / 2 - 10);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });

    // 时间轴
    ctx.fillStyle = '#a9bbce';
    ctx.font = '10px sans-serif';
    for (let t = 0; t <= 2000; t += 200) {
      const x = (t / 2000) * ew;
      ctx.fillText(t + 'ms', x + 2, eh - 4);
    }
  }

  // ========== 交互处理 ==========
  function bindEvents() {
    // 工具
    document.querySelectorAll('.tool-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.tool = btn.dataset.tool;
        state.selectedProbe = null;
        renderProbeParams();
        renderProfile();
      });
    });

    // 标注类型
    document.querySelectorAll('.tag-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tag-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.annType = btn.dataset.ann;
      });
    });

    // Canvas 交互
    const cvs = $('profileCanvas');
    cvs.addEventListener('mousedown', onCanvasMouseDown);
    cvs.addEventListener('mousemove', onCanvasMouseMove);
    cvs.addEventListener('mouseup', onCanvasMouseUp);
    cvs.addEventListener('mouseleave', () => { state.annStart = null; });

    // 发射控制
    $('waveFreq').addEventListener('input', e => {
      $('waveFreqVal').textContent = e.target.value + ' Hz';
    });
    $('waveAmp').addEventListener('input', e => {
      $('waveAmpVal').textContent = e.target.value;
    });
    $('btnFire').addEventListener('click', fireSeismic);
    $('btnStop').addEventListener('click', stopFiring);
    $('btnClearEcho').addEventListener('click', () => {
      if (state.selectedReceiverId) {
        state.echoes[state.selectedReceiverId] = [];
        renderEcho();
      }
    });

    // 接收器选择
    $('echoReceiverSel').addEventListener('change', e => {
      state.selectedReceiverId = e.target.value || null;
      renderEcho();
    });

    // 笔记
    $('btnAddNote').addEventListener('click', addNote);

    // 顶部操作
    $('btnNewProfile').addEventListener('click', newProfile);
    $('btnSave').addEventListener('click', saveAll);
    $('btnLoad').addEventListener('click', loadAll);
    $('btnClear').addEventListener('click', clearAll);

    // 报告
    $('btnSubmitReport').addEventListener('click', submitReport);
  }

  function getCanvasPos(ev) {
    const rect = $('profileCanvas').getBoundingClientRect();
    const sx = W / rect.width, sy = H / rect.height;
    return { x: (ev.clientX - rect.left) * sx, y: (ev.clientY - rect.top) * sy };
  }

  function onCanvasMouseDown(ev) {
    const p = getCanvasPos(ev);
    if (state.tool === 'select') {
      // 选择探针
      state.selectedProbe = findProbeAt(p);
      renderProbeParams();
      renderProfile();
    } else if (state.tool === 'source') {
      state.sources.push({
        id: uid(), x: p.x, y: p.y, name: '震源-' + (state.sources.length + 1),
        freq: parseInt($('waveFreq').value), amp: parseInt($('waveAmp').value),
      });
      updateStats();
      renderProfile();
    } else if (state.tool === 'receiver') {
      const r = {
        id: uid(), x: p.x, y: p.y, name: '接收-' + (state.receivers.length + 1),
        sensitivity: 1.0,
      };
      state.receivers.push(r);
      state.echoes[r.id] = [];
      updateStats();
      updateReceiverSelect();
      renderProfile();
    } else if (state.tool === 'annotate') {
      state.annStart = { x: p.x, y: p.y, curX: p.x, curY: p.y };
    }
  }

  function onCanvasMouseMove(ev) {
    const p = getCanvasPos(ev);
    if (state.annStart) {
      state.annStart.curX = p.x;
      state.annStart.curY = p.y;
      renderProfile();
    }
  }

  function onCanvasMouseUp(ev) {
    const p = getCanvasPos(ev);
    if (state.annStart && state.tool === 'annotate') {
      const s = state.annStart;
      if (Math.hypot(p.x - s.x, p.y - s.y) < 8) { state.annStart = null; renderProfile(); return; }
      state.annotations.push({
        id: uid(), type: state.annType,
        x1: s.x, y1: s.y, x2: p.x, y2: p.y,
        createdAt: Date.now(),
      });
      state.annStart = null;
      updateStats();
      renderProfile();
    }
  }

  function findProbeAt(p) {
    for (const s of state.sources) if (dist(p, s) < 16) return { ...s, kind: 'source' };
    for (const r of state.receivers) if (dist(p, r) < 16) return { ...r, kind: 'receiver' };
    return null;
  }

  function renderProbeParams() {
    const el = $('probeParams');
    if (!state.selectedProbe) {
      el.innerHTML = '<div class="empty-tip">选中探针以编辑参数</div>';
      return;
    }
    const p = state.selectedProbe;
    const depth = yToDepth(p.y).toFixed(1);
    if (p.kind === 'source') {
      el.innerHTML = `
        <div class="probe-form">
          <div class="pf-row"><span>名称</span><input type="text" id="pfName" value="${p.name}"></div>
          <div class="pf-row"><span>X 坐标</span><b>${p.x.toFixed(0)}</b></div>
          <div class="pf-row"><span>深度</span><b>${depth} m</b></div>
          <div class="pf-row"><span>频率 (Hz)</span><input type="number" id="pfFreq" value="${p.freq}" min="5" max="80"></div>
          <div class="pf-row"><span>强度</span><input type="number" id="pfAmp" value="${p.amp}" min="1" max="10"></div>
          <button class="btn btn-block btn-del" id="pfDel">删除震源</button>
        </div>`;
      $('pfDel').addEventListener('click', () => deleteProbe(p.id, 'source'));
      $('pfName').addEventListener('change', e => updateProbe(p.id, 'source', { name: e.target.value }));
      $('pfFreq').addEventListener('change', e => updateProbe(p.id, 'source', { freq: parseInt(e.target.value) || 30 }));
      $('pfAmp').addEventListener('change', e => updateProbe(p.id, 'source', { amp: parseInt(e.target.value) || 5 }));
    } else {
      el.innerHTML = `
        <div class="probe-form">
          <div class="pf-row"><span>名称</span><input type="text" id="pfName" value="${p.name}"></div>
          <div class="pf-row"><span>X 坐标</span><b>${p.x.toFixed(0)}</b></div>
          <div class="pf-row"><span>深度</span><b>${depth} m</b></div>
          <div class="pf-row"><span>灵敏度</span><input type="number" id="pfSens" value="${p.sensitivity}" step="0.1" min="0.1" max="3"></div>
          <button class="btn btn-block btn-del" id="pfDel">删除接收器</button>
        </div>`;
      $('pfDel').addEventListener('click', () => deleteProbe(p.id, 'receiver'));
      $('pfName').addEventListener('change', e => updateProbe(p.id, 'receiver', { name: e.target.value }));
      $('pfSens').addEventListener('change', e => updateProbe(p.id, 'receiver', { sensitivity: parseFloat(e.target.value) || 1 }));
    }
  }

  function updateProbe(id, kind, patch) {
    const arr = kind === 'source' ? state.sources : state.receivers;
    const idx = arr.findIndex(x => x.id === id);
    if (idx >= 0) {
      arr[idx] = { ...arr[idx], ...patch };
      if (state.selectedProbe && state.selectedProbe.id === id) {
        state.selectedProbe = { ...arr[idx], kind };
      }
      updateReceiverSelect();
      renderProfile();
    }
  }

  function deleteProbe(id, kind) {
    if (kind === 'source') {
      state.sources = state.sources.filter(s => s.id !== id);
    } else {
      state.receivers = state.receivers.filter(r => r.id !== id);
      delete state.echoes[id];
      if (state.selectedReceiverId === id) {
        state.selectedReceiverId = null;
        renderEcho();
      }
      updateReceiverSelect();
    }
    state.selectedProbe = null;
    renderProbeParams();
    updateStats();
    renderProfile();
  }

  function updateReceiverSelect() {
    const sel = $('echoReceiverSel');
    const prev = state.selectedReceiverId;
    sel.innerHTML = '<option value="">-- 请选择 --</option>' +
      state.receivers.map(r => `<option value="${r.id}">${r.name} (${r.x.toFixed(0)}, ${yToDepth(r.y).toFixed(0)}m)</option>`).join('');
    if (prev && state.receivers.find(r => r.id === prev)) {
      sel.value = prev;
    } else {
      state.selectedReceiverId = sel.value || null;
    }
  }

  function addNote() {
    const txt = $('noteInput').value.trim();
    if (!txt) { showToast('请输入判读备注', 'warn'); return; }
    state.notes.push({ id: uid(), text: txt, time: Date.now() });
    $('noteInput').value = '';
    renderNotes();
  }

  function renderNotes() {
    const el = $('notesList');
    if (state.notes.length === 0) { el.innerHTML = ''; return; }
    el.innerHTML = state.notes.slice().reverse().map(n => `
      <div class="note-item">
        <span class="note-del" data-id="${n.id}">✕</span>
        ${escapeHtml(n.text)}
        <div class="note-time">${new Date(n.time).toLocaleString()}</div>
      </div>`).join('');
    el.querySelectorAll('.note-del').forEach(b => {
      b.addEventListener('click', () => {
        state.notes = state.notes.filter(x => x.id !== b.dataset.id);
        renderNotes();
      });
    });
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function updateStats() {
    $('srcCount').textContent = state.sources.length;
    $('rcvCount').textContent = state.receivers.length;
    $('annCount').textContent = state.annotations.length;
  }

  // ========== 新剖面 ==========
  function newProfile() {
    if (state.annotations.length > 0 || state.sources.length > 0) {
      if (!confirm('新建剖面将清空当前勘测数据，确定继续？')) return;
    }
    state.profileId += 1;
    state.profile = generateProfile();
    state.sources = [];
    state.receivers = [];
    state.annotations = [];
    state.notes = [];
    state.echoes = {};
    state.selectedProbe = null;
    state.selectedReceiverId = null;
    $('profileId').textContent = '#' + state.profileId;
    $('reportId').value = 'SRV-' + Date.now().toString(36).toUpperCase();
    updateStats();
    updateReceiverSelect();
    renderProfile();
    renderEcho();
    renderProbeParams();
    renderNotes();
    showToast('已生成新的地下剖面');
  }

  // ========== 评分 ==========
  function scoreReport() {
    const p = state.profile;
    let voidScore = 0, faultScore = 0, mineralScore = 0, layerScore = 0;
    let voidMax = p.voids.length * 25, faultMax = p.faults.length * 25;
    let mineralMax = p.minerals.length * 25, layerMax = 25;

    const userVoids = state.annotations.filter(a => a.type === 'void');
    const userFaults = state.annotations.filter(a => a.type === 'fault');
    const userMinerals = state.annotations.filter(a => a.type === 'mineral');
    const userLayers = state.annotations.filter(a => a.type === 'layer');

    // 空洞评分：标注中心是否落在真实空洞
    const matchedVoid = new Set();
    for (const a of userVoids) {
      const cx = (a.x1 + a.x2) / 2, cy = (a.y1 + a.y2) / 2;
      for (const v of p.voids) {
        if (!matchedVoid.has(v.id) && pointInVoid(cx, cy, v)) {
          voidScore += 25; matchedVoid.add(v.id); break;
        }
      }
    }
    // 误报扣分
    voidScore = Math.max(0, voidScore - Math.max(0, userVoids.length - p.voids.length) * 10);

    // 断层评分：标注线段是否接近真实断层
    const matchedFault = new Set();
    for (const a of userFaults) {
      for (const f of p.faults) {
        if (matchedFault.has(f.id)) continue;
        const m1 = { x: (a.x1 + a.x2) / 2, y: (a.y1 + a.y2) / 2 };
        if (pointNearFault(m1.x, m1.y, f, 30)) {
          faultScore += 25; matchedFault.add(f.id); break;
        }
      }
    }
    faultScore = Math.max(0, faultScore - Math.max(0, userFaults.length - p.faults.length) * 10);

    // 矿化带评分
    const matchedMin = new Set();
    for (const a of userMinerals) {
      const cx = (a.x1 + a.x2) / 2, cy = (a.y1 + a.y2) / 2;
      for (const m of p.minerals) {
        if (!matchedMin.has(m.id) && pointInMineral(cx, cy, m)) {
          mineralScore += 25; matchedMin.add(m.id); break;
        }
      }
    }
    mineralScore = Math.max(0, mineralScore - Math.max(0, userMinerals.length - p.minerals.length) * 10);

    // 地层界面评分：至少标注 2 条地层线
    if (userLayers.length >= 2) layerScore = 25;
    else if (userLayers.length === 1) layerScore = 12;

    // 数据完整性加分
    const completeness = (state.sources.length >= 2 ? 5 : 0) +
      (state.receivers.length >= 3 ? 5 : 0) +
      (state.notes.length >= 2 ? 5 : 0) +
      ($('conclusion').value.trim().length > 20 ? 5 : 0);

    const totalMax = Math.max(100, voidMax + faultMax + mineralMax + layerMax);
    const totalRaw = voidScore + faultScore + mineralScore + layerScore + completeness;
    const total = Math.min(100, Math.round((totalRaw / totalMax) * 100));

    return {
      total, voidScore, faultScore, mineralScore, layerScore,
      completeness, voidMax, faultMax, mineralMax, layerMax,
      matched: { voids: matchedVoid.size, faults: matchedFault.size, minerals: matchedMin.size },
      actual: { voids: p.voids.length, faults: p.faults.length, minerals: p.minerals.length },
    };
  }

  function submitReport() {
    if (!state.reporter && !$('reporter').value.trim()) {
      showToast('请填写勘测员姓名', 'warn'); return;
    }
    if (state.annotations.length === 0) {
      showToast('请至少进行一项地层标注', 'warn'); return;
    }
    const score = scoreReport();
    state.lastScore = score;

    const report = {
      id: $('reportId').value || ('SRV-' + Date.now().toString(36).toUpperCase()),
      reporter: $('reporter').value.trim(),
      profileId: state.profileId,
      riskLevel: $('riskLevel').value,
      riskDesc: $('riskDesc').value.trim(),
      conclusion: $('conclusion').value.trim(),
      sources: state.sources.length,
      receivers: state.receivers.length,
      annotations: state.annotations.length,
      notes: state.notes.length,
      score,
      submittedAt: Date.now(),
    };
    state.history.unshift(report);
    if (state.history.length > 20) state.history = state.history.slice(0, 20);

    renderScore(score);
    renderHistory();
    saveToStorage();
    showToast(`报告提交成功！得分：${score.total} 分`);
  }

  function renderScore(score) {
    $('scoreVal').textContent = score.total;
    const circle = $('scoreCircle');
    const circumference = 2 * Math.PI * 50;
    const offset = circumference - (score.total / 100) * circumference;
    circle.style.strokeDashoffset = offset;
    let color = 'var(--accent)';
    if (score.total < 40) color = 'var(--danger)';
    else if (score.total < 70) color = 'var(--warn)';
    circle.style.stroke = color;

    $('scoreBreakdown').innerHTML = `
      <div class="score-item"><span>🕳️ 空洞识别</span><b>${score.voidScore}/${score.voidMax} (${score.matched.voids}/${score.actual.voids})</b></div>
      <div class="score-item"><span>⚡ 断层识别</span><b>${score.faultScore}/${score.faultMax} (${score.matched.faults}/${score.actual.faults})</b></div>
      <div class="score-item"><span>💎 矿化带识别</span><b>${score.mineralScore}/${score.mineralMax} (${score.matched.minerals}/${score.actual.minerals})</b></div>
      <div class="score-item"><span>🪨 地层标注</span><b>${score.layerScore}/${score.layerMax}</b></div>
      <div class="score-item"><span>📋 数据完整性</span><b>+${score.completeness}</b></div>
    `;
  }

  function renderHistory() {
    const el = $('historyList');
    if (state.history.length === 0) {
      el.innerHTML = '<div class="empty-tip">暂无历史报告</div>';
      return;
    }
    el.innerHTML = state.history.map(h => `
      <div class="history-item" data-id="${h.id}">
        <span class="h-score">${h.score.total}分</span>
        <div class="h-title">${h.id} · ${escapeHtml(h.reporter || '匿名')}</div>
        <div class="h-meta">${new Date(h.submittedAt).toLocaleString()} · ${h.annotations}标注</div>
      </div>`).join('');
  }

  // ========== 本地存储 ==========
  function saveToStorage() {
    try {
      const data = {
        profileId: state.profileId,
        profile: state.profile,
        sources: state.sources,
        receivers: state.receivers,
        annotations: state.annotations,
        notes: state.notes,
        echoes: Object.fromEntries(
          Object.entries(state.echoes).map(([k, v]) => [k, v.map(e => ({
            ...e, samples: Array.from(e.samples || [])
          }))])
        ),
        history: state.history,
        savedAt: Date.now(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (e) { console.error(e); return false; }
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      // 恢复 Float32Array
      for (const k in data.echoes) {
        data.echoes[k] = (data.echoes[k] || []).map(e => ({
          ...e, samples: new Float32Array(e.samples || [])
        }));
      }
      return data;
    } catch (e) { console.error(e); return null; }
  }

  function saveAll() {
    if (saveToStorage()) showToast('已保存到本地');
    else showToast('保存失败', 'error');
  }

  function loadAll() {
    const data = loadFromStorage();
    if (!data) { showToast('没有找到已保存的数据', 'warn'); return; }
    if (state.annotations.length > 0 && !confirm('加载将覆盖当前数据，确定继续？')) return;
    state.profileId = data.profileId || 1;
    state.profile = data.profile || generateProfile();
    state.sources = data.sources || [];
    state.receivers = data.receivers || [];
    state.annotations = data.annotations || [];
    state.notes = data.notes || [];
    state.echoes = data.echoes || {};
    state.history = data.history || [];
    $('profileId').textContent = '#' + state.profileId;
    updateStats();
    updateReceiverSelect();
    renderProfile();
    renderEcho();
    renderNotes();
    renderHistory();
    showToast('已加载本地存档');
  }

  function clearAll() {
    if (!confirm('确定清空所有本地数据？此操作不可撤销')) return;
    localStorage.removeItem(STORAGE_KEY);
    state.history = [];
    renderHistory();
    showToast('本地数据已清空');
  }

  // ========== 初始化 ==========
  function init() {
    // 尝试加载，否则新建
    const saved = loadFromStorage();
    if (saved && saved.profile) {
      state.profileId = saved.profileId || 1;
      state.profile = saved.profile;
      state.sources = saved.sources || [];
      state.receivers = saved.receivers || [];
      state.annotations = saved.annotations || [];
      state.notes = saved.notes || [];
      state.echoes = saved.echoes || {};
      state.history = saved.history || [];
    } else {
      state.profile = generateProfile();
    }

    $('profileId').textContent = '#' + state.profileId;
    $('reportId').value = 'SRV-' + Date.now().toString(36).toUpperCase();

    bindEvents();
    updateStats();
    updateReceiverSelect();
    renderProfile();
    renderEcho();
    renderProbeParams();
    renderNotes();
    renderHistory();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
