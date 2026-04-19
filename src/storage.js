import { createStore, get, set } from 'idb-keyval';

export const KEYS = {
  TASKS: 'ff_tasks',
  SESSIONS: 'ff_sessions',
  CHECKINS: 'ff_checkins',
  DAILY_STATS: 'ff_daily_stats',
  BW_SNAPSHOTS: 'ff_bw_snapshots',
};

const IDB_META = '__ff_idb_meta__';
const idbStore = createStore('focusforge-db', 'kv');

/** Dual-write: IndexedDB primary for larger quota; localStorage mirror for sync read fallback */
async function getJSON(key, fallback) {
  try {
    const idbVal = await get(key, idbStore);
    if (idbVal !== undefined) return idbVal;
  } catch {
    /* ignore */
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw != null && raw !== '') {
      const parsed = JSON.parse(raw);
      await set(key, parsed, idbStore).catch(() => {});
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

async function setJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
  try {
    await set(key, value, idbStore);
    return true;
  } catch {
    return false;
  }
}

export async function migrateFromLocalStorageIfNeeded() {
  try {
    const meta = await get(IDB_META, idbStore);
    if (meta?.migratedFromLs) return;
    for (const k of Object.values(KEYS)) {
      const raw = localStorage.getItem(k);
      if (raw == null || raw === '') continue;
      try {
        const existing = await get(k, idbStore);
        if (existing !== undefined) continue;
        const parsed = JSON.parse(raw);
        await set(k, parsed, idbStore);
      } catch {
        /* skip corrupt */
      }
    }
    await set(IDB_META, { migratedFromLs: true, at: Date.now() }, idbStore);
  } catch {
    /* ignore */
  }
}

export async function loadTasks() {
  const list = await getJSON(KEYS.TASKS, null);
  if (!Array.isArray(list)) return [];
  return list.map((t) => ({
    id: t.id,
    name: t.name,
    type: t.type,
    weight: t.weight,
    done: !!t.done,
    createdAt: t.createdAt ?? Date.now(),
    completedAt: t.completedAt ?? null,
  }));
}

export async function saveTasks(tasks) {
  return setJSON(KEYS.TASKS, tasks);
}

export async function loadSessions() {
  const list = await getJSON(KEYS.SESSIONS, null);
  return Array.isArray(list) ? list : [];
}

export async function saveSessions(sessions) {
  return setJSON(KEYS.SESSIONS, sessions);
}

export async function appendSession(session) {
  const sessions = await loadSessions();
  sessions.push(session);
  return saveSessions(sessions);
}

export async function loadCheckins() {
  const list = await getJSON(KEYS.CHECKINS, null);
  return Array.isArray(list) ? list : [];
}

export async function saveCheckins(checkins) {
  return setJSON(KEYS.CHECKINS, checkins);
}

export async function appendCheckin(checkin) {
  const list = await loadCheckins();
  list.push(checkin);
  return saveCheckins(list);
}

export async function loadDailyStatsMap() {
  const raw = await getJSON(KEYS.DAILY_STATS, null);
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  return {};
}

export async function saveDailyStatsMap(map) {
  return setJSON(KEYS.DAILY_STATS, map);
}

export async function mergeDailyStatFromSession(dateStr, durationMin, sessionAvgBw) {
  const map = await loadDailyStatsMap();
  const cur = map[dateStr] || {
    date: dateStr,
    sessions: 0,
    focusMin: 0,
    tasksDone: 0,
    avgBandwidth: 0,
  };
  const sessions = (cur.sessions || 0) + 1;
  const focusMin = (cur.focusMin || 0) + durationMin;
  const prevN = cur.sessions || 0;
  const prevAvg = cur.avgBandwidth || 0;
  const avgBandwidth =
    prevN === 0
      ? Math.round(sessionAvgBw)
      : Math.round((prevAvg * prevN + sessionAvgBw) / (prevN + 1));
  map[dateStr] = {
    date: dateStr,
    sessions,
    focusMin,
    tasksDone: cur.tasksDone || 0,
    avgBandwidth,
  };
  return saveDailyStatsMap(map);
}

export async function incrementTasksDoneForDay(dateStr) {
  const map = await loadDailyStatsMap();
  const cur = map[dateStr] || {
    date: dateStr,
    sessions: 0,
    focusMin: 0,
    tasksDone: 0,
    avgBandwidth: 0,
  };
  map[dateStr] = {
    ...cur,
    date: dateStr,
    tasksDone: (cur.tasksDone || 0) + 1,
  };
  return saveDailyStatsMap(map);
}

export async function loadBwSnapshots() {
  const list = await getJSON(KEYS.BW_SNAPSHOTS, null);
  return Array.isArray(list) ? list : [];
}

export async function saveBwSnapshots(list) {
  return setJSON(KEYS.BW_SNAPSHOTS, list);
}

export async function appendBwSnapshot(entry) {
  const list = await loadBwSnapshots();
  list.push(entry);
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const pruned = list.filter((e) => e && e.timestamp >= cutoff);
  return saveBwSnapshots(pruned);
}

export function todayStr(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

const BACKUP_VERSION = 1;

export async function exportFullBackup() {
  const payload = {
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    app: 'FocusForge',
    data: {},
  };
  for (const k of Object.values(KEYS)) {
    payload.data[k] = await getJSON(k, null);
  }
  return payload;
}

export async function importFullBackup(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid backup');
  const data = payload.data || payload;
  for (const k of Object.values(KEYS)) {
    if (data[k] === undefined) continue;
    await setJSON(k, data[k]);
  }
  return true;
}
