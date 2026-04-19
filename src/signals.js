const TYPING_WINDOW_MS = 30_000;
const IDLE_MS = 90_000;
const WPM_FAST = 60;
const WPM_SLOW = 20;

export const signalState = {
  /** @type {number[]} */
  keyTimes: [],
  lastActivity: typeof performance !== 'undefined' ? performance.now() : Date.now(),
  idleApplied: false,
  /** recovery 0–1 after idle */
  idleRecovery: 1,
  /** one-shot delta consumed next compute */
  visibilityDeltaPending: 0,
  contextSwitchCount: 0,
  lastVisibilityHidden: false,
  /** mouse */
  lastMouseX: 0,
  lastMouseY: 0,
  lastMouseT: 0,
  mouseVelSamples: [],
  mouseRaf: 0,
  jerkScore: 0,
};

function nowPerf() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function pruneKeys() {
  const t = Date.now();
  signalState.keyTimes = signalState.keyTimes.filter((x) => t - x <= TYPING_WINDOW_MS);
}

export function onKeyDown() {
  signalState.keyTimes.push(Date.now());
  pruneKeys();
  markActivity();
}

export function markActivity() {
  signalState.lastActivity = nowPerf();
  signalState.idleApplied = false;
  signalState.idleRecovery = Math.min(1, signalState.idleRecovery + 0.08);
}

function getTypingWpmEquivalent() {
  pruneKeys();
  const n = signalState.keyTimes.length;
  if (n < 2) return 0;
  const span = Math.max(
    1,
    (signalState.keyTimes[n - 1] - signalState.keyTimes[0]) / 60000
  );
  const kpm = n / span;
  return kpm / 5;
}

function getTypingAdjustment() {
  const wpm = getTypingWpmEquivalent();
  if (wpm > WPM_FAST) return 5;
  if (wpm > 0 && wpm < WPM_SLOW) return -3;
  return 0;
}

function getIdleAdjustment() {
  const elapsed = nowPerf() - signalState.lastActivity;
  if (elapsed > IDLE_MS) {
    if (!signalState.idleApplied) signalState.idleRecovery = 0;
    signalState.idleApplied = true;
    return -8;
  }
  signalState.idleApplied = false;
  signalState.idleRecovery = Math.min(1, signalState.idleRecovery + 0.04);
  return 0;
}

function getVisibilityAdjustment() {
  const v = signalState.visibilityDeltaPending;
  signalState.visibilityDeltaPending = 0;
  return v;
}

export function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    signalState.lastVisibilityHidden = true;
    signalState.contextSwitchCount++;
    try {
      console.debug('[FocusForge] context switch (tab hidden)', signalState.contextSwitchCount);
    } catch {
      /* ignore */
    }
  } else if (document.visibilityState === 'visible' && signalState.lastVisibilityHidden) {
    signalState.visibilityDeltaPending -= 4;
    signalState.lastVisibilityHidden = false;
  }
}

function mouseLoop() {
  signalState.mouseRaf = requestAnimationFrame(mouseLoop);
}

export function initMouseTracking() {
  let acc = 0;
  let lastX = 0;
  let lastY = 0;
  let lastT = nowPerf();
  window.addEventListener(
    'mousemove',
    (e) => {
      markActivity();
      const t = nowPerf();
      const dt = Math.max(1, t - lastT);
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      const dist = Math.hypot(dx, dy);
      const vel = dist / dt;
      lastX = e.clientX;
      lastY = e.clientY;
      lastT = t;
      signalState.mouseVelSamples.push(vel);
      if (signalState.mouseVelSamples.length > 24) signalState.mouseVelSamples.shift();
      const avg =
        signalState.mouseVelSamples.reduce((a, b) => a + b, 0) /
        signalState.mouseVelSamples.length;
      if (avg > 0 && avg < 0.02 && dist > 0.5) acc += 0.15;
      else acc *= 0.92;
      signalState.jerkScore = Math.min(3, acc);
    },
    { passive: true }
  );
  if (!signalState.mouseRaf) mouseLoop();
}

export function initSignalListeners() {
  window.addEventListener('keydown', onKeyDown, { passive: true });
  ['mousedown', 'scroll', 'touchstart', 'wheel'].forEach((ev) => {
    window.addEventListener(ev, markActivity, { passive: true });
  });
  document.addEventListener('visibilitychange', onVisibilityChange, { passive: true });
  initMouseTracking();
}

function getMouseAdjustment() {
  const j = signalState.jerkScore;
  return -Math.min(3, j);
}

/**
 * Weighted combination of stable prior score and behavioral deltas.
 * @param {number} prevBandwidth 20–98
 */
export function computeBandwidth(prevBandwidth) {
  const prev = Math.max(20, Math.min(98, prevBandwidth));
  const typing = getTypingAdjustment();
  const idle = getIdleAdjustment();
  const vis = getVisibilityAdjustment();
  const mouse = getMouseAdjustment();

  const delta =
    0.28 * typing +
    0.32 * idle +
    0.22 * vis +
    0.18 * mouse;

  let next = prev * 0.93 + delta * 0.22 + (Math.random() - 0.5) * 1.1;

  if (idle === 0 && signalState.idleRecovery < 1) {
    next += (1 - signalState.idleRecovery) * 2.5;
  }

  return Math.max(20, Math.min(98, Math.round(next)));
}
