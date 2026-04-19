import Chart from 'chart.js/auto';
import * as storage from './storage.js';
import { calibratedSlotType } from './rhythm.js';
import { computeBandwidth, initSignalListeners, signalState } from './signals.js';

const CHART_DEFAULTS = {
  color: 'rgba(148,163,184,1)',
  gridColor: 'rgba(30,45,61,1)',
  font: { family: 'DM Mono, monospace', size: 10 },
};

const state = {
  bandwidth: 73,
  bwHistory: [],
  checkinEnergy: null,
  tasks: [],
  activeTask: null,
  timerRunning: false,
  timerSeconds: 25 * 60,
  timerMax: 25 * 60,
  sessionPhase: 'focus',
  totalSessions: 0,
  totalFocusMin: 0,
  tasksDone: 0,
  audioCtx: null,
  audioNodes: [],
  audioType: 'brown',
  audioPlaying: false,
  sparkChart: null,
  trendChart: null,
  radarChart: null,
  sessionsChart: null,
  typeChart: null,
  peakHoursChart: null,
  reportDayChart: null,
  sessionBwSum: 0,
  sessionBwCount: 0,
  focusElapsedSeconds: 0,
};

const SEED_TASKS = [
  { name: 'Design system architecture doc', type: 'analytical', weight: 'high' },
  { name: 'Write unit tests for auth module', type: 'analytical', weight: 'high' },
  { name: 'Brainstorm feature ideas Q3', type: 'creative', weight: 'high' },
  { name: 'Reply to team Slack messages', type: 'communication', weight: 'low' },
  { name: 'Update project README', type: 'admin', weight: 'low' },
  { name: 'Code review PR #42', type: 'analytical', weight: 'mid' },
];

function chartDefaults() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#1c2530',
        borderColor: '#1e2d3d',
        borderWidth: 1,
        titleColor: '#e2e8f0',
        bodyColor: '#94a3b8',
        titleFont: { family: 'DM Mono, monospace', size: 10 },
        bodyFont: { family: 'DM Mono, monospace', size: 10 },
      },
    },
    scales: {
      x: {
        ticks: { color: '#4a5a6b', font: CHART_DEFAULTS.font },
        grid: { color: '#1e2d3d' },
        border: { color: '#1e2d3d' },
      },
      y: {
        ticks: { color: '#4a5a6b', font: CHART_DEFAULTS.font },
        grid: { color: '#1e2d3d' },
        border: { color: '#1e2d3d' },
      },
    },
  };
}

async function loadOrSeedTasks() {
  let tasks = await storage.loadTasks();
  if (!tasks.length) {
    const now = Date.now();
    tasks = SEED_TASKS.map((t, i) => ({
      id: now + i,
      name: t.name,
      type: t.type,
      weight: t.weight,
      done: false,
      createdAt: now,
      completedAt: null,
    }));
    await storage.saveTasks(tasks);
  }
  return tasks;
}

async function refreshTodayStatsFromStorage() {
  const t = storage.todayStr();
  const map = await storage.loadDailyStatsMap();
  const ds = map[t];
  if (ds) {
    state.totalSessions = ds.sessions ?? 0;
    state.totalFocusMin = ds.focusMin ?? 0;
    state.tasksDone = ds.tasksDone ?? 0;
  }
}

function updateStatDisplays() {
  const el = (id) => document.getElementById(id);
  el('statSessions').textContent = String(state.totalSessions);
  el('statFocusTime').textContent = `${state.totalFocusMin}m`;
  el('statTasksDone').textContent = String(state.tasksDone);
}

async function persistTasks() {
  await storage.saveTasks(state.tasks);
}

function showSection(id) {
  document.querySelectorAll('section').forEach((s) => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  const links = ['cmd', 'session', 'tasks', 'analytics', 'report'];
  const idx = links.indexOf(id);
  document.querySelectorAll('.nav-link[data-section]').forEach((l, i) => {
    const on = i === idx;
    l.classList.toggle('active', on);
    l.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (id === 'analytics') setTimeout(() => void initAnalyticsCharts().catch(console.error), 50);
  if (id === 'report') setTimeout(() => void initReportChart().catch(console.error), 50);
}

function updateNavTime() {
  const n = new Date();
  document.getElementById('navTime').textContent =
    `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
}

function tickBandwidth() {
  state.bandwidth = computeBandwidth(state.bandwidth);
  const bw = Math.round(state.bandwidth);

  document.getElementById('bandwidthValue').textContent = bw;
  const pct = bw / 100;
  const totalLen = 251;
  document.getElementById('gaugeFill').setAttribute('stroke-dashoffset', String(totalLen * (1 - pct)));

  const angle = -180 + pct * 180;
  const rad = ((angle - 90) * Math.PI) / 180;
  const cx = 100;
  const cy = 110;
  const r = 80;
  document.getElementById('gaugeNeedle').setAttribute('cx', String(cx + r * Math.cos(rad)));
  document.getElementById('gaugeNeedle').setAttribute('cy', String(cy + r * Math.sin(rad)));

  const stateEl = document.getElementById('gaugeStateLabel');
  if (bw >= 70) {
    stateEl.className = 'gauge-state peak';
    stateEl.textContent = 'Peak Focus';
  } else if (bw >= 45) {
    stateEl.className = 'gauge-state mid';
    stateEl.textContent = 'Mid Energy';
  } else {
    stateEl.className = 'gauge-state low';
    stateEl.textContent = 'Recovery Mode';
  }

  state.bwHistory.push(bw);
  if (state.bwHistory.length > 30) state.bwHistory.shift();
  renderBwBars();

  const sFill = document.getElementById('sessionBwFill');
  const sVal = document.getElementById('sessionBwVal');
  if (sFill && sVal) {
    sFill.style.width = `${bw}%`;
    sFill.style.background = bw >= 70 ? 'var(--accent)' : bw >= 45 ? 'var(--accent3)' : 'var(--low)';
    sVal.textContent = String(bw);
  }

  const slen = bw >= 70 ? '52 min' : bw >= 45 ? '35 min' : '20 min';
  const slEl = document.getElementById('suggestedLen');
  const suf = document.getElementById('suggestedSuffix');
  if (slEl) slEl.textContent = slen;
  if (suf) {
    suf.textContent = ` (${bw >= 70 ? 'Peak Focus' : bw >= 45 ? 'Mid Energy' : 'Recovery'} detected)`;
  }

  const avg = Math.round(state.bwHistory.reduce((a, b) => a + b, 0) / state.bwHistory.length);
  document.getElementById('statAvgBW').textContent = String(avg);

  updateSparkline();
}

function renderBwBars() {
  const container = document.getElementById('bwBars');
  if (!container) return;
  if (container.children.length === 0) {
    for (let i = 0; i < 30; i++) {
      const b = document.createElement('div');
      b.className = 'b-bar';
      container.appendChild(b);
    }
  }
  const bars = container.querySelectorAll('.b-bar');
  state.bwHistory.forEach((v, i) => {
    const pct = v / 100;
    bars[i].style.height = `${pct * 50 + 4}px`;
    bars[i].style.background =
      v >= 70 ? 'rgba(0,229,255,0.4)' : v >= 45 ? 'rgba(245,158,11,0.4)' : 'rgba(124,58,237,0.35)';
  });
}

function initSparkline() {
  const ctx = document.getElementById('sparklineChart').getContext('2d');
  state.sparkChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: Array.from({ length: 30 }, (_, i) => i),
      datasets: [
        {
          data: [...state.bwHistory],
          borderColor: 'rgba(0,229,255,0.6)',
          borderWidth: 1.5,
          fill: true,
          backgroundColor: 'rgba(0,229,255,0.05)',
          tension: 0.4,
          pointRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: {
        x: { display: false },
        y: { display: false, min: 0, max: 100 },
      },
    },
  });
}

function updateSparkline() {
  if (!state.sparkChart) return;
  state.sparkChart.data.datasets[0].data = [...state.bwHistory];
  state.sparkChart.update('none');
}

function slotMinutesFromSix(h, m) {
  if (h >= 6) return (h - 6) * 60 + m;
  return (18 + h) * 60 + m;
}

async function buildTimeline() {
  const checkins = await storage.loadCheckins();
  const now = new Date();
  const curHour = now.getHours();
  const curMin = now.getMinutes();
  const curSlot = curHour * 2 + Math.floor(curMin / 30);

  const slots = [];
  for (let h = 6; h < 24; h++) {
    for (let half = 0; half < 2; half++) {
      const hf = h + half * 0.5;
      const type = calibratedSlotType(hf, checkins);
      slots.push({ type, h, half, idx: h * 2 + half });
    }
  }

  const tl = document.getElementById('timeline');
  tl.innerHTML = '';
  slots.forEach((s) => {
    const div = document.createElement('div');
    div.className = `t-slot ${s.type}-slot${s.idx === curSlot && curHour >= 6 ? ' now' : ''}`;
    div.title = `${s.h}:${s.half ? '30' : '00'} — ${s.type}`;
    div.addEventListener('mouseenter', (e) =>
      showTooltip(
        e,
        `${s.h}:${s.half ? '30' : '00'} — ${s.type.charAt(0).toUpperCase() + s.type.slice(1)} Energy`
      )
    );
    div.addEventListener('mouseleave', hideTooltip);
    tl.appendChild(div);
  });

  const ll = document.getElementById('timelineLabels');
  ll.innerHTML = '';
  ['6am', '9am', '12pm', '3pm', '6pm', '9pm', '12am'].forEach((t) => {
    const sp = document.createElement('span');
    sp.textContent = t;
    ll.appendChild(sp);
  });
}

function showTooltip(e, text) {
  const tt = document.getElementById('tooltip');
  tt.textContent = text;
  tt.style.display = 'block';
  tt.style.left = `${e.clientX + 12}px`;
  tt.style.top = `${e.clientY - 8}px`;
}

function hideTooltip() {
  document.getElementById('tooltip').style.display = 'none';
}

function renderTasks() {
  const lanes = { high: 'peakLane', mid: 'midLane', low: 'lowLane' };
  const counts = { high: 0, mid: 0, low: 0 };
  Object.values(lanes).forEach((id) => {
    document.getElementById(id).innerHTML = '';
  });

  state.tasks.forEach((t) => {
    if (t.done) return;
    counts[t.weight]++;
    const div = document.createElement('div');
    div.className =
      'task-item' + (state.activeTask && state.activeTask.id === t.id ? ' selected' : '');
    div.addEventListener('click', (e) => {
      if (e.target.closest('.task-done-btn') || e.target.closest('.task-del-btn')) return;
      selectTask(t);
    });

    const wPct = t.weight === 'high' ? 85 : t.weight === 'mid' ? 50 : 25;
    const wClass = `w-${t.weight === 'high' ? 'high' : t.weight === 'mid' ? 'mid' : 'low'}`;
    const typeColors = { creative: 'creative', analytical: 'analytical', communication: '', admin: 'admin' };

    div.innerHTML = `
      <div class="task-item-name">${escapeHtml(t.name)}</div>
      <div class="task-item-meta">
        <div class="task-weight-bar"><div class="task-weight-fill ${wClass}" style="width:${wPct}%"></div></div>
        <span class="task-tag ${typeColors[t.type] || ''}" style="font-size:.6rem">${t.type}</span>
      </div>
      <div style="display:flex;gap:.5rem;margin-top:.5rem;justify-content:flex-end">
        <button type="button" class="task-done-btn" aria-label="Mark task done">Done</button>
        <button type="button" class="task-done-btn task-del-btn" style="border-color:rgba(239,68,68,.25);color:#f87171" aria-label="Delete task">Delete</button>
      </div>
    `;
    div.querySelector('.task-done-btn:not(.task-del-btn)').addEventListener('click', (e) => {
      e.stopPropagation();
      void completeTask(t).catch(console.error);
    });
    div.querySelector('.task-del-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      void deleteTask(t).catch(console.error);
    });
    document.getElementById(lanes[t.weight]).appendChild(div);
  });

  document.getElementById('peakCount').textContent = String(counts.high);
  document.getElementById('midCount').textContent = String(counts.mid);
  document.getElementById('lowCount').textContent = String(counts.low);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function selectTask(t) {
  state.activeTask = t;
  document.getElementById('activeTaskName').textContent = t.name;
  document.getElementById('activeTaskMeta').innerHTML = `
    <span class="task-tag ${t.type === 'analytical' ? 'analytical' : t.type === 'creative' ? 'creative' : t.type === 'admin' ? 'admin' : ''}">${t.type}</span>
    <span class="task-tag ${t.weight === 'high' ? 'heavy' : ''}">${t.weight === 'high' ? 'Heavy Load' : t.weight === 'mid' ? 'Medium Load' : 'Light Load'}</span>
  `;
  document.getElementById('activeTaskProgress').style.width = '0%';
  document.getElementById('activeTaskProgressLabel').textContent = 'Ready to begin';
  document.getElementById('sessionTaskName').textContent = `"${t.name}"`;
  renderTasks();
}

function toggleAddForm(show) {
  const f = document.getElementById('taskAddForm');
  const visible = show != null ? show : f.style.display === 'none';
  f.style.display = visible ? 'flex' : 'none';
}

async function addTask() {
  const name = document.getElementById('taskNameInput').value.trim();
  if (!name) return;
  const type = document.getElementById('taskTypeInput').value;
  const weight = document.getElementById('taskWeightInput').value;
  const id = Date.now();
  const now = Date.now();
  state.tasks.unshift({
    id,
    name,
    type,
    weight,
    done: false,
    createdAt: now,
    completedAt: null,
  });
  document.getElementById('taskNameInput').value = '';
  toggleAddForm(false);
  await persistTasks();
  renderTasks();
}

async function completeTask(t) {
  const tsk = state.tasks.find((x) => x.id === t.id);
  if (!tsk || tsk.done) return;
  tsk.done = true;
  tsk.completedAt = Date.now();
  if (state.activeTask && state.activeTask.id === tsk.id) state.activeTask = null;
  await storage.incrementTasksDoneForDay(storage.todayStr());
  await refreshTodayStatsFromStorage();
  updateStatDisplays();
  await persistTasks();
  renderTasks();
  const first = state.tasks.find((x) => !x.done);
  if (first) selectTask(first);
  else {
    document.getElementById('activeTaskName').textContent = 'No task selected';
    document.getElementById('activeTaskMeta').innerHTML = '<span class="task-tag">—</span>';
    document.getElementById('sessionTaskName').textContent = '"Select a task to begin"';
  }
}

async function deleteTask(t) {
  state.tasks = state.tasks.filter((x) => x.id !== t.id);
  if (state.activeTask && state.activeTask.id === t.id) {
    state.activeTask = null;
    document.getElementById('activeTaskName').textContent = 'No task selected';
    document.getElementById('activeTaskMeta').innerHTML = '<span class="task-tag">—</span>';
    document.getElementById('sessionTaskName').textContent = '"Select a task to begin"';
  }
  await persistTasks();
  renderTasks();
}

let timerInterval = null;

function sessionAvgBw() {
  if (state.sessionBwCount > 0) return state.sessionBwSum / state.sessionBwCount;
  return state.bandwidth;
}

async function recordFocusSession(durationMin, bandwidthAvg) {
  const task = state.activeTask;
  const rec = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    taskId: task?.id ?? null,
    taskName: task?.name ?? 'No task',
    durationMin,
    bandwidthAvg: Math.round(bandwidthAvg),
    phase: 'focus',
    timestamp: Date.now(),
  };
  await storage.appendSession(rec);
  await storage.mergeDailyStatFromSession(storage.todayStr(), durationMin, bandwidthAvg);
  await refreshTodayStatsFromStorage();
  updateStatDisplays();
}

function resetSessionSampling() {
  state.sessionBwSum = 0;
  state.sessionBwCount = 0;
  state.focusElapsedSeconds = 0;
}

function toggleTimer() {
  if (state.timerRunning) {
    clearInterval(timerInterval);
    state.timerRunning = false;
    document.getElementById('startStopBtn').textContent = '▶ Start';
  } else {
    state.timerRunning = true;
    document.getElementById('startStopBtn').textContent = '⏸ Pause';
    if (state.audioType !== 'off') startAudio();
    resetSessionSampling();
    timerInterval = setInterval(tickTimer, 1000);
  }
}

function tickTimer() {
  state.timerSeconds--;
  if (state.sessionPhase === 'focus' && state.timerRunning) {
    state.focusElapsedSeconds++;
    state.sessionBwSum += state.bandwidth;
    state.sessionBwCount++;
  }

  if (state.timerSeconds <= 0) {
    clearInterval(timerInterval);
    state.timerRunning = false;
    document.getElementById('startStopBtn').textContent = '▶ Start';

    if (state.sessionPhase === 'focus') {
      const durationMin = Math.max(1, Math.round(state.timerMax / 60));
      void recordFocusSession(durationMin, sessionAvgBw()).catch(console.error);
      resetSessionSampling();
    }

    if (state.sessionPhase === 'focus') {
      state.sessionPhase = 'break';
      state.timerMax = 5 * 60;
      state.timerSeconds = 5 * 60;
      document.getElementById('timerPhase').textContent = 'Break';
      document.getElementById('sessionPhaseLabel').textContent = 'Rest & Recovery';
    } else {
      state.sessionPhase = 'focus';
      const bw = state.bandwidth;
      state.timerMax = bw >= 70 ? 52 * 60 : bw >= 45 ? 35 * 60 : 20 * 60;
      state.timerSeconds = state.timerMax;
      document.getElementById('timerPhase').textContent = 'Ready';
      document.getElementById('sessionPhaseLabel').textContent = 'Deep Work Session';
    }
    updateTimerDisplay();
    return;
  }
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const m = Math.floor(state.timerSeconds / 60);
  const s = state.timerSeconds % 60;
  document.getElementById('timerDisplay').textContent =
    `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

  const pct = 1 - state.timerSeconds / state.timerMax;
  const ring = document.getElementById('timerRing');
  const circumference = 502.65;
  ring.style.strokeDashoffset = String(circumference * (1 - pct));

  if (state.activeTask && state.sessionPhase === 'focus') {
    document.getElementById('activeTaskProgress').style.width = `${pct * 100}%`;
    document.getElementById('activeTaskProgressLabel').textContent = `${Math.round(pct * 100)}% complete`;
  }
}

function resetTimer() {
  clearInterval(timerInterval);
  state.timerRunning = false;
  state.timerSeconds = state.timerMax;
  updateTimerDisplay();
  document.getElementById('startStopBtn').textContent = '▶ Start';
  resetSessionSampling();
}

function endSession() {
  clearInterval(timerInterval);
  const wasFocus = state.sessionPhase === 'focus';
  const running = state.timerRunning;
  const elapsed = state.focusElapsedSeconds;
  state.timerRunning = false;
  state.sessionPhase = 'focus';
  state.timerMax = 25 * 60;
  state.timerSeconds = 25 * 60;
  updateTimerDisplay();
  document.getElementById('startStopBtn').textContent = '▶ Start';
  stopAudio();
  if (wasFocus && running && elapsed >= 60) {
    const durationMin = Math.max(1, Math.round(elapsed / 60));
    void recordFocusSession(durationMin, sessionAvgBw()).catch(console.error);
  }
  resetSessionSampling();
  showSection('cmd');
}

function initAudio() {
  if (state.audioCtx) return;
  state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
}

function stopAudio() {
  state.audioNodes.forEach((n) => {
    try {
      if (n.stop) n.stop();
      if (n.disconnect) n.disconnect();
    } catch {
      /* ignore */
    }
  });
  state.audioNodes = [];
  if (state.audioCtx && state.audioCtx.state !== 'closed') {
    state.audioCtx.suspend();
  }
  state.audioPlaying = false;
  const at = document.getElementById('audioToggle');
  if (at) at.textContent = '▶ Play';
}

function startAudio() {
  initAudio();
  stopAudio();
  if (state.audioCtx.state === 'suspended') state.audioCtx.resume();
  state.audioPlaying = true;
  const at = document.getElementById('audioToggle');
  if (at) at.textContent = '⏸ Pause';

  if (state.audioType === 'off') return;

  const ctx = state.audioCtx;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.15, ctx.currentTime);
  master.connect(ctx.destination);
  state.audioNodes.push(master);

  if (state.audioType === 'brown') {
    const bufSize = 4096;
    const node = ctx.createScriptProcessor(bufSize, 1, 1);
    let lastOut = 0;
    node.onaudioprocess = (e) => {
      const out = e.outputBuffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        out[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = out[i];
        out[i] *= 3.5;
      }
    };
    node.connect(master);
    state.audioNodes.push(node);
  } else if (state.audioType === 'binaural') {
    const base = 200;
    const beat = 6;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const panL = ctx.createStereoPanner();
    const panR = ctx.createStereoPanner();
    osc1.frequency.value = base;
    osc2.frequency.value = base + beat;
    panL.pan.value = -1;
    panR.pan.value = 1;
    osc1.connect(panL);
    osc2.connect(panR);
    panL.connect(master);
    panR.connect(master);
    osc1.start();
    osc2.start();
    state.audioNodes.push(osc1, osc2, panL, panR);
  } else if (state.audioType === 'rain') {
    const bufSize = 2048;
    const node = ctx.createScriptProcessor(bufSize, 1, 1);
    node.onaudioprocess = (e) => {
      const out = e.outputBuffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) out[i] = Math.random() * 2 - 1;
    };
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1200;
    filter.Q.value = 0.5;
    node.connect(filter);
    filter.connect(master);
    state.audioNodes.push(node, filter);
  }
}

function setAudio(type, btn) {
  state.audioType = type;
  document.querySelectorAll('#audioTypeBtns .audio-btn').forEach((b) => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  if (state.audioPlaying) startAudio();
}

function toggleAudio() {
  if (state.audioPlaying) stopAudio();
  else if (state.audioType !== 'off') startAudio();
}

function destroyCharts(keys) {
  keys.forEach((k) => {
    if (state[k]) {
      state[k].destroy();
      state[k] = null;
    }
  });
}

function last7DayLabels() {
  const out = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    out.push(d.toLocaleDateString('en-US', { weekday: 'short' }));
  }
  return out;
}

async function sessionsByDayLast7() {
  const sessions = await storage.loadSessions();
  const now = new Date();
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  sessions.forEach((s) => {
    if (!s.timestamp) return;
    const d = new Date(s.timestamp);
    const dayIdx = Math.floor((d - start) / (24 * 60 * 60 * 1000));
    if (dayIdx >= 0 && dayIdx <= 6) counts[dayIdx]++;
  });
  return counts;
}

async function avgBandwidthByDayLast7() {
  const map = await storage.loadDailyStatsMap();
  const now = new Date();
  const vals = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    vals[6 - i] = map[key]?.avgBandwidth || 0;
  }
  if (vals.every((v) => v === 0)) {
    return [62, 78, 71, 84, 69, 55, 73].map((v, i) => v - i * 2);
  }
  return vals;
}

async function taskTypeCounts() {
  const tasks = await storage.loadTasks();
  const c = { analytical: 0, creative: 0, communication: 0, admin: 0 };
  tasks.forEach((t) => {
    if (c[t.type] != null) c[t.type]++;
  });
  return [c.analytical, c.creative, c.communication, c.admin];
}

async function peakHourBucketsFromSessions() {
  const sessions = await storage.loadSessions();
  const buckets = new Array(15).fill(0);
  sessions.forEach((s) => {
    if (!s.timestamp) return;
    const h = new Date(s.timestamp).getHours();
    if (h >= 6 && h <= 20) buckets[h - 6]++;
  });
  const max = Math.max(1, ...buckets);
  return buckets.map((n) => Math.round((n / max) * 100));
}

async function initAnalyticsCharts() {
  destroyCharts(['trendChart', 'radarChart', 'sessionsChart', 'typeChart', 'peakHoursChart']);

  const days = last7DayLabels();
  const trendData = await avgBandwidthByDayLast7();
  const ctx1 = document.getElementById('trendChart').getContext('2d');
  const tGrad = ctx1.createLinearGradient(0, 0, 0, 200);
  tGrad.addColorStop(0, 'rgba(0,229,255,0.15)');
  tGrad.addColorStop(1, 'rgba(0,229,255,0)');
  state.trendChart = new Chart(ctx1, {
    type: 'line',
    data: {
      labels: days,
      datasets: [
        {
          data: trendData,
          borderColor: 'rgba(0,229,255,0.7)',
          borderWidth: 2,
          fill: true,
          backgroundColor: tGrad,
          tension: 0.4,
          pointRadius: 4,
          pointBackgroundColor: '#00e5ff',
          pointBorderColor: '#080b10',
          pointBorderWidth: 2,
        },
      ],
    },
    options: {
      ...chartDefaults(),
      scales: {
        x: {
          ticks: { color: '#4a5a6b', font: CHART_DEFAULTS.font },
          grid: { color: '#1e2d3d' },
          border: { color: '#1e2d3d' },
        },
        y: {
          ticks: { color: '#4a5a6b', font: CHART_DEFAULTS.font },
          grid: { color: '#1e2d3d' },
          border: { color: '#1e2d3d' },
          min: 0,
          max: 100,
        },
      },
    },
  });

  const tc = await taskTypeCounts();
  const [ac, cc] = tc;
  const sessDay = await sessionsByDayLast7();
  const radarVals = [
    Math.min(100, ac * 8 + 20),
    Math.min(100, state.totalFocusMin + 20),
    Math.min(100, 80 - signalState.jerkScore * 10),
    Math.min(100, sessDay.reduce((a, b) => a + b, 0) * 5),
    Math.min(100, trendData[trendData.length - 1] || 70),
    Math.min(100, cc * 6 + 30),
  ];

  const ctx2 = document.getElementById('radarChart').getContext('2d');
  state.radarChart = new Chart(ctx2, {
    type: 'radar',
    data: {
      labels: ['Speed', 'Endurance', 'Recovery', 'Consistency', 'Peak Height', 'Flow State'],
      datasets: [
        {
          data: radarVals,
          borderColor: 'rgba(0,229,255,0.6)',
          borderWidth: 1.5,
          backgroundColor: 'rgba(0,229,255,0.08)',
          pointBackgroundColor: '#00e5ff',
          pointRadius: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { ...chartDefaults().plugins.tooltip } },
      scales: {
        r: {
          ticks: { color: '#4a5a6b', font: CHART_DEFAULTS.font, backdropColor: 'transparent' },
          grid: { color: '#1e2d3d' },
          pointLabels: { color: '#94a3b8', font: { ...CHART_DEFAULTS.font, size: 9 } },
          angleLines: { color: '#1e2d3d' },
          min: 0,
          max: 100,
        },
      },
    },
  });

  const ctx3 = document.getElementById('sessionsChart').getContext('2d');
  state.sessionsChart = new Chart(ctx3, {
    type: 'bar',
    data: {
      labels: days,
      datasets: [
        {
          data: sessDay,
          backgroundColor: 'rgba(124,58,237,0.35)',
          borderColor: 'rgba(124,58,237,0.6)',
          borderWidth: 1,
          borderRadius: 4,
        },
      ],
    },
    options: { ...chartDefaults() },
  });

  const ctx4 = document.getElementById('typeChart').getContext('2d');
  state.typeChart = new Chart(ctx4, {
    type: 'doughnut',
    data: {
      labels: ['Analytical', 'Creative', 'Communication', 'Admin'],
      datasets: [
        {
          data: tc,
          backgroundColor: [
            'rgba(245,158,11,0.7)',
            'rgba(124,58,237,0.7)',
            'rgba(0,229,255,0.7)',
            'rgba(16,185,129,0.7)',
          ],
          borderColor: 'var(--bg)',
          borderWidth: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'right',
          labels: { color: '#94a3b8', font: CHART_DEFAULTS.font, boxWidth: 10, padding: 8 },
        },
        tooltip: { ...chartDefaults().plugins.tooltip },
      },
      cutout: '65%',
    },
  });

  const hours = ['6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20'];
  const peakData = await peakHourBucketsFromSessions();
  const ctx5 = document.getElementById('peakHoursChart').getContext('2d');
  const pH = ctx5.createLinearGradient(0, 0, 0, 160);
  pH.addColorStop(0, 'rgba(0,229,255,0.6)');
  pH.addColorStop(1, 'rgba(0,229,255,0.1)');
  state.peakHoursChart = new Chart(ctx5, {
    type: 'bar',
    data: {
      labels: hours,
      datasets: [{ data: peakData, backgroundColor: pH, borderRadius: 3 }],
    },
    options: { ...chartDefaults() },
  });

  await buildHeatmap();
}

async function buildHeatmap() {
  const grid = document.getElementById('heatmapGrid');
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(48,1fr);gap:2px;margin-top:1rem';
  grid.innerHTML = '';
  const snaps = await storage.loadBwSnapshots();
  const buckets = {};
  snaps.forEach((s) => {
    const d = new Date(s.timestamp);
    const dayKey = d.toISOString().slice(0, 10);
    const mins = slotMinutesFromSix(d.getHours(), d.getMinutes());
    const slot = Math.min(47, Math.floor(mins / 30));
    const k = `${dayKey}|${slot}`;
    if (!buckets[k]) buckets[k] = { sum: 0, n: 0 };
    buckets[k].sum += s.value;
    buckets[k].n++;
  });

  const dayKeys = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    dayKeys.push(d.toISOString().slice(0, 10));
  }

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  for (let di = 0; di < 7; di++) {
    const dk = dayKeys[di];
    for (let s = 0; s < 48; s++) {
      const cell = document.createElement('div');
      cell.style.cssText = 'aspect-ratio:1;border-radius:2px;cursor:pointer;transition:transform .15s';
      const agg = buckets[`${dk}|${s}`];
      let score = agg ? agg.sum / agg.n : 12;
      const alpha = score / 100;
      let r;
      let g;
      let b;
      if (score > 60) {
        r = 0;
        g = 229;
        b = 255;
      } else if (score > 35) {
        r = 245;
        g = 158;
        b = 11;
      } else {
        r = 124;
        g = 58;
        b = 237;
      }
      cell.style.background = `rgba(${r},${g},${b},${alpha * 0.8 + 0.05})`;
      const hh = Math.floor(6 + s * 0.5);
      const mm = s % 2 ? '30' : '00';
      const wd = new Date(dk + 'T12:00:00');
      cell.addEventListener('mouseenter', (e) =>
        showTooltip(e, `${dayNames[wd.getDay()]} ${dk} ${hh}:${mm} — ${Math.round(score)}`)
      );
      cell.addEventListener('mouseleave', hideTooltip);
      grid.appendChild(cell);
    }
  }
}

async function weekReportStats() {
  const sessions = await storage.loadSessions();
  const map = await storage.loadDailyStatsMap();
  const now = new Date();
  let totalMin = 0;
  let tasksDone = 0;
  let bwSum = 0;
  let bwN = 0;
  const hourly = new Array(24).fill(0);
  const hourlyN = new Array(24).fill(0);
  for (let i = 0; i < 7; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const ds = map[key];
    if (ds) {
      totalMin += ds.focusMin || 0;
      tasksDone += ds.tasksDone || 0;
      if (ds.avgBandwidth) {
        bwSum += ds.avgBandwidth;
        bwN++;
      }
    }
  }
  sessions.forEach((s) => {
    if (!s.timestamp) return;
    const d = new Date(s.timestamp);
    if (now - d > 7 * 24 * 60 * 60 * 1000) return;
    const h = d.getHours();
    hourly[h] += s.bandwidthAvg || 0;
    hourlyN[h]++;
  });
  let bestH = 9;
  let bestAvg = 0;
  hourly.forEach((v, h) => {
    if (hourlyN[h] > 0) {
      const a = v / hourlyN[h];
      if (a > bestAvg) {
        bestAvg = a;
        bestH = h;
      }
    }
  });
  const weekSessions = sessions.filter(
    (s) => s.timestamp && now - new Date(s.timestamp) < 7 * 24 * 60 * 60 * 1000
  ).length;
  const overall = bwN ? Math.round(bwSum / bwN) : Math.round(state.bandwidth);
  return {
    totalMin,
    tasksDone,
    weekSessions,
    bestH,
    overall,
    dailyAvg: await avgBandwidthByDayLast7(),
  };
}

async function initReportChart() {
  destroyCharts(['reportDayChart']);
  const days = last7DayLabels();
  const d = await avgBandwidthByDayLast7();
  const ctx = document.getElementById('reportDayChart').getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 100);
  g.addColorStop(0, 'rgba(0,229,255,0.5)');
  g.addColorStop(1, 'rgba(0,229,255,0.05)');
  const maxV = Math.max(...d, 1);
  state.reportDayChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: days,
      datasets: [
        {
          data: d,
          backgroundColor: d.map((v) =>
            v === maxV ? 'rgba(0,229,255,0.7)' : 'rgba(0,229,255,0.25)'
          ),
          borderRadius: 4,
        },
      ],
    },
    options: { ...chartDefaults() },
  });
  await updateReportPanel();
}

async function updateReportPanel() {
  const st = await weekReportStats();
  const now = new Date();
  const start = new Date(now);
  start.setDate(now.getDate() - 6);
  document.getElementById('reportRange').textContent =
    `${start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  document.getElementById('reportScore').textContent = String(st.overall);
  document.getElementById('rm1').textContent = String(st.weekSessions);
  document.getElementById('rm2').textContent = `${(st.totalMin / 60).toFixed(1)}h`;
  document.getElementById('rm3').textContent = String(st.tasksDone);
  document.getElementById('rm4').textContent = `${String(st.bestH).padStart(2, '0')}:00`;

  const insights = document.getElementById('insightsList');
  insights.innerHTML = '';
  const items = [
    {
      icon: '📈',
      html: `<strong>Your peak focus window clusters around ${String(st.bestH).padStart(2, '0')}:00.</strong> Align deep work near your historical highs.`,
    },
    {
      icon: '⚠️',
      html: `<strong>Post-lunch dip is common 13:00–15:00.</strong> Use that window for admin and communication when possible.`,
    },
    {
      icon: '🏆',
      html: `<strong>Average bandwidth this week: ${st.overall}/100.</strong> Consistency beats spikes—protect recovery blocks.`,
    },
    {
      icon: '🔁',
      html: `<strong>Ultradian rhythm: ~90–120 minutes.</strong> Schedule breaks before bandwidth drops sharply.`,
    },
  ];
  items.forEach((it) => {
    const row = document.createElement('div');
    row.className = 'insight-item';
    row.innerHTML = `<div class="insight-icon">${it.icon}</div><div class="insight-text">${it.html}</div>`;
    insights.appendChild(row);
  });
}

function openCheckin() {
  const m = document.getElementById('checkinModal');
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  document.getElementById('checkinToast').classList.remove('visible');
}

function closeCheckin() {
  const m = document.getElementById('checkinModal');
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  state.checkinEnergy = null;
  document.querySelectorAll('.energy-opt').forEach((e) => e.classList.remove('selected'));
}

async function submitCheckin() {
  if (!state.checkinEnergy) return;
  const level = state.checkinEnergy;
  await storage.appendCheckin({ level, timestamp: Date.now() });
  if (level === 'high') state.bandwidth = Math.min(95, state.bandwidth + 15);
  else if (level === 'mid') state.bandwidth = 50 + Math.random() * 20;
  else state.bandwidth = Math.max(20, state.bandwidth - 20);
  closeCheckin();
  void buildTimeline().catch(console.error);
}

function buildReportText(st) {
  return `FOCUSFORGE WEEKLY REPORT
${document.getElementById('reportRange').textContent}

OVERALL SCORE: ${st.overall}/100

METRICS
Sessions: ${st.weekSessions}
Focus Time: ${(st.totalMin / 60).toFixed(1)}h
Tasks Done: ${st.tasksDone}
Best Peak Hour: ${String(st.bestH).padStart(2, '0')}:00

Generated by FocusForge`;
}

async function exportReportPdf() {
  const { jsPDF } = await import('jspdf');
  const st = await weekReportStats();
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const margin = 48;
  let y = margin;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('FocusForge — Weekly Report', margin, y);
  y += 28;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(document.getElementById('reportRange').textContent, margin, y);
  y += 36;
  doc.setTextColor(226, 232, 240);
  doc.setFontSize(14);
  doc.text(`Overall score: ${st.overall}/100`, margin, y);
  y += 28;
  doc.setFontSize(11);
  const lines = [
    `Sessions: ${st.weekSessions}`,
    `Focus time: ${(st.totalMin / 60).toFixed(1)} h`,
    `Tasks done: ${st.tasksDone}`,
    `Best peak hour: ${String(st.bestH).padStart(2, '0')}:00`,
  ];
  lines.forEach((line) => {
    doc.text(line, margin, y);
    y += 18;
  });
  y += 16;
  doc.setFont('helvetica', 'bold');
  doc.text('Insights', margin, y);
  y += 20;
  doc.setFont('helvetica', 'normal');
  const insightParas = [
    `Peak focus window clusters around ${String(st.bestH).padStart(2, '0')}:00.`,
    'Post-lunch dip is common 13:00–15:00 — use that window for lighter work when possible.',
    `Average bandwidth this week: ${st.overall}/100.`,
    'Ultradian rhythm: ~90–120 minutes — schedule breaks before bandwidth drops sharply.',
  ];
  insightParas.forEach((p) => {
    const wrapped = doc.splitTextToSize(p, 520);
    wrapped.forEach((ln) => {
      doc.text(ln, margin, y);
      y += 14;
    });
    y += 8;
  });
  doc.save('focusforge-weekly-report.pdf');
}

async function exportReportText() {
  const st = await weekReportStats();
  const content = buildReportText(st);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'focusforge-weekly-report.txt';
  a.click();
  URL.revokeObjectURL(a.href);
}

function copyInsights() {
  const insights = `FocusForge Insights — ${document.getElementById('reportRange').textContent}
• Peak focus window: around ${document.getElementById('rm4').textContent}
• Weekly score: ${document.getElementById('reportScore').textContent}/100
• Sessions: ${document.getElementById('rm1').textContent}
• Focus time: ${document.getElementById('rm2').textContent}`;
  const btn = document.getElementById('copyInsightsBtn');
  navigator.clipboard.writeText(insights).then(() => {
    const t = btn.textContent;
    btn.textContent = '✓ Copied!';
    setTimeout(() => {
      btn.textContent = t;
    }, 2000);
  });
}

async function initBwHistoryFromSnapshots() {
  const snaps = await storage.loadBwSnapshots();
  const recent = snaps
    .filter((s) => Date.now() - s.timestamp < 30 * 60 * 1000)
    .slice(-30);
  if (recent.length >= 5) {
    state.bwHistory = recent.map((s) => Math.round(s.value));
  } else {
    state.bwHistory = Array.from({ length: 30 }, () => 55 + Math.random() * 30);
  }
}

function scheduleSnapshot() {
  setInterval(() => {
    void storage.appendBwSnapshot({ timestamp: Date.now(), value: state.bandwidth });
  }, 5 * 60 * 1000);
}

function wireUi() {
  document.querySelectorAll('.nav-link[data-section]').forEach((btn) => {
    btn.addEventListener('click', () => showSection(btn.getAttribute('data-section')));
  });
  document.getElementById('dashStartFocusBtn').addEventListener('click', () => showSection('session'));
  document.getElementById('dashTasksBtn').addEventListener('click', () => showSection('tasks'));
  document.getElementById('toggleAddFormBtn').addEventListener('click', () => toggleAddForm());
  document.getElementById('taskFormCancelBtn').addEventListener('click', () => toggleAddForm(false));
  document.getElementById('taskFormAddBtn').addEventListener('click', () => void addTask().catch(console.error));
  document.getElementById('resetBtn').addEventListener('click', () => resetTimer());
  document.getElementById('startStopBtn').addEventListener('click', () => toggleTimer());
  document.getElementById('endSessionBtn').addEventListener('click', () => endSession());
  document.getElementById('audioToggle').addEventListener('click', () => toggleAudio());
  document.querySelectorAll('#audioTypeBtns .audio-btn').forEach((btn) => {
    btn.addEventListener('click', () => setAudio(btn.getAttribute('data-audio'), btn));
  });
  document.querySelectorAll('.energy-opt').forEach((el) => {
    el.addEventListener('click', () => {
      state.checkinEnergy = el.getAttribute('data-energy');
      document.querySelectorAll('.energy-opt').forEach((e) => e.classList.remove('selected'));
      el.classList.add('selected');
    });
  });
  document.getElementById('checkinSkipBtn').addEventListener('click', () => closeCheckin());
  document.getElementById('checkinSubmitBtn').addEventListener('click', () => void submitCheckin().catch(console.error));
  document.getElementById('checkinToast').addEventListener('click', () => openCheckin());
  document.getElementById('exportReportPdfBtn').addEventListener('click', () => void exportReportPdf().catch(console.error));
  document.getElementById('exportReportTextBtn').addEventListener('click', () => void exportReportText().catch(console.error));
  document.getElementById('copyInsightsBtn').addEventListener('click', () => copyInsights());
  document.getElementById('exportBackupBtn').addEventListener('click', () => void exportDataBackup().catch(console.error));
  document.getElementById('importBackupBtn').addEventListener('click', () => document.getElementById('importBackupInput').click());
  document.getElementById('importBackupInput').addEventListener('change', (e) => void importDataBackup(e).catch(console.error));

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && document.getElementById('session').classList.contains('active')) {
      e.preventDefault();
      toggleTimer();
    }
  });
}

async function exportDataBackup() {
  const payload = await storage.exportFullBackup();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `focusforge-backup-${storage.todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importDataBackup(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  let data;
  try {
    const text = await file.text();
    data = JSON.parse(text);
    await storage.importFullBackup(data);
  } catch (e) {
    console.error(e);
    alert('Could not import backup. Use a JSON file exported from FocusForge.');
    return;
  }
  state.tasks = await loadOrSeedTasks();
  await refreshTodayStatsFromStorage();
  updateStatDisplays();
  await initBwHistoryFromSnapshots();
  await buildTimeline();
  renderTasks();
  const first = state.tasks.find((t) => !t.done);
  if (first) selectTask(first);
  void initAnalyticsCharts().catch(() => {});
  void initReportChart().catch(() => {});
  tickBandwidth();
}

export async function initApp() {
  initSignalListeners();
  wireUi();
  await storage.migrateFromLocalStorageIfNeeded();
  state.tasks = await loadOrSeedTasks();
  await refreshTodayStatsFromStorage();
  updateStatDisplays();
  await initBwHistoryFromSnapshots();

  setTimeout(() => {
    document.getElementById('pageLoading').classList.add('hidden');
  }, 1400);

  await buildTimeline();
  renderTasks();
  const first = state.tasks.find((t) => !t.done);
  if (first) selectTask(first);

  initSparkline();
  updateNavTime();
  setInterval(updateNavTime, 1000);

  const tg = document.getElementById('tickMarks');
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * 360 - 90;
    const r = 92;
    const rad = (angle * Math.PI) / 180;
    const x = 100 + r * Math.cos(rad);
    const y = 100 + r * Math.sin(rad);
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', String(x));
    circle.setAttribute('cy', String(y));
    circle.setAttribute('r', String(i % 3 === 0 ? 2 : 1));
    circle.setAttribute('fill', i % 3 === 0 ? '#4a5a6b' : '#1e2d3d');
    tg.appendChild(circle);
  }

  setInterval(tickBandwidth, 2000);
  tickBandwidth();
  scheduleSnapshot();

  setTimeout(() => {
    document.getElementById('checkinToast').classList.add('visible');
  }, 8000);
  setInterval(() => {
    document.getElementById('checkinToast').classList.add('visible');
  }, 25 * 60 * 1000);
}
