/**
 * Autosave for the open task's inline title and description boxes (task A3, 2026-12-09).
 *
 * Before this, text typed into an open task's inline box was saved only on blur, so an in-app
 * page change or a reload lost it (proven 7 Dec, hub handoff/evidence/lost-note-2026-12-07).
 * Now every change is held here, outside React, so it outlives the card:
 *
 *  - About 1 s after typing stops, ONE narrow PATCH writes only the changed column
 *    (`.update({ title })` or `.update({ description })`), never the whole row.
 *  - Each attempt has a 10 s time limit. A failed attempt retries after 2, 5, 10, 30 s, then
 *    every 60 s, and at once on `online` and when the page becomes visible again. An expired
 *    sign-in gets one session refresh and one retry (the Index.tsx handleAddTask pattern).
 *  - One request per task + column is in flight at a time (a keepalive one included); a newer
 *    text waits for its answer, so the server never ends on an older text. Every change gets a number; only the reply for the
 *    NEWEST number can say "Saved", so a late older reply never shows Saved over unsaved text.
 *  - Leaving the page, every engine: `fetch(..., { keepalive: true })`, which survives the unload.
 *    On `visibilitychange` to hidden a text still waiting goes out at once as a keepalive request
 *    (it counts as the one in flight; with a request already in flight nothing extra goes, its
 *    answer sends the newest text as usual). On `pagehide` the page is going, so the newest text
 *    goes out as a keepalive even when an older request is still in flight (sent last, it lands
 *    last), unless the request in flight already is the keepalive with that very text. Deduped
 *    by task + column + number. No fetchLater (orchestrator ruling, fix round 1: it sent the same
 *    text a second time beside the keepalive).
 *  - The access token is read synchronously from a cache kept by onAuthStateChange (no await on
 *    the leave path; sendBeacon cannot carry the header).
 *  - Empty text never goes out: an emptied title is never sent and a description is never
 *    cleared (today's blur behaviour, kept on purpose; see parked task ada5f928).
 *
 * Test hook (read once): window.__fosAutosaveTiming = { debounceMs, timeoutMs, delaysMs,
 * savedHoldMs }. Shipped defaults: 1000, 10000, [2000, 5000, 10000, 30000, 60000], 4000.
 */
import { supabase } from '@/integrations/supabase/client';
import { ensureSession } from '@/lib/appDataFetchers';

export type TextColumn = 'title' | 'description';
export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'retrying';

interface Timing { debounceMs: number; timeoutMs: number; delaysMs: number[]; savedHoldMs: number }
let timingCache: Timing | null = null;
const timing = (): Timing => {
  if (timingCache) return timingCache;
  const t = (typeof window !== 'undefined' && (window as any).__fosAutosaveTiming) || {};
  timingCache = {
    debounceMs: typeof t.debounceMs === 'number' ? t.debounceMs : 1000,
    timeoutMs: typeof t.timeoutMs === 'number' ? t.timeoutMs : 10_000,
    delaysMs: Array.isArray(t.delaysMs) && t.delaysMs.length ? t.delaysMs : [2000, 5000, 10_000, 30_000, 60_000],
    savedHoldMs: typeof t.savedHoldMs === 'number' ? t.savedHoldMs : 4000,
  };
  return timingCache;
};
const testHookOn = () => typeof window !== 'undefined' && !!(window as any).__fosAutosaveTiming;

/** The one rule for what a box's text saves as (the same trim the blur save has always used). */
export const normaliseText = (raw: string): string => raw.trim();

interface Entry {
  taskId: string;
  column: TextColumn;
  /** Newest non-empty normalised text the user typed. */
  value: string;
  /** Bumps on every change of `value`. */
  version: number;
  /** The host's value when this round of edits began (see liveText). */
  basis: string;
  /** Newest number the server confirmed, and its text. */
  ackVersion: number;
  ackValue: string;
  inFlight: boolean;
  /** The text of the request in flight. */
  inFlightValue: string;
  debounce: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  attempt: number;
  failing: boolean;
  /** Newest number already sent by the leave path. */
  leaveSent: number;
  savedAt: number;
  holdTimer: ReturnType<typeof setTimeout> | null;
  /** The number of the request in flight, and whether it is a keepalive one. */
  inFlightVersion: number;
  inFlightKeepalive: boolean;
  /**
   * The newest text sent at `pagehide` beside an older request still in flight (the page may come
   * back from the back/forward cache). `answered` = its reply came back OK.
   */
  leaveNewest: { version: number; value: string; answered: boolean } | null;
}

export interface TaskTextSnapshot {
  title?: Readonly<Pick<Entry, 'value' | 'version' | 'basis' | 'ackVersion'>>;
  description?: Readonly<Pick<Entry, 'value' | 'version' | 'basis' | 'ackVersion'>>;
  status: AutosaveStatus;
}

const entries = new Map<string, Entry>();
const snapshots = new Map<string, TaskTextSnapshot>();
const listeners = new Map<string, Set<() => void>>();
const savedListeners = new Set<(taskId: string, column: TextColumn, value: string) => void>();
const keyOf = (taskId: string, column: TextColumn) => `${taskId}\u0000${column}`;

const entryStatus = (e: Entry | undefined): AutosaveStatus => {
  if (!e) return 'idle';
  if (e.ackVersion === e.version) return Date.now() - e.savedAt < timing().savedHoldMs && e.savedAt > 0 ? 'saved' : 'idle';
  return e.failing ? 'retrying' : 'saving';
};
const RANK: Record<AutosaveStatus, number> = { idle: 0, saved: 1, saving: 2, retrying: 3 };

const emit = (taskId: string) => {
  const t = entries.get(keyOf(taskId, 'title'));
  const d = entries.get(keyOf(taskId, 'description'));
  const pick = (e?: Entry) => (e ? { value: e.value, version: e.version, basis: e.basis, ackVersion: e.ackVersion } : undefined);
  const st = [entryStatus(t), entryStatus(d)].sort((a, b) => RANK[b] - RANK[a])[0];
  snapshots.set(taskId, { title: pick(t), description: pick(d), status: st });
  listeners.get(taskId)?.forEach((l) => l());
};

const EMPTY_SNAPSHOT: TaskTextSnapshot = { status: 'idle' };
export const getTaskTextSnapshot = (taskId: string): TaskTextSnapshot => snapshots.get(taskId) ?? EMPTY_SNAPSHOT;
export const subscribeTaskText = (taskId: string, cb: () => void) => {
  let set = listeners.get(taskId);
  if (!set) { set = new Set(); listeners.set(taskId, set); }
  set.add(cb);
  return () => { set!.delete(cb); };
};
/** The parent list (Index) keeps its copy in step: called once per confirmed save. */
export const onTaskTextSaved = (cb: (taskId: string, column: TextColumn, value: string) => void) => {
  savedListeners.add(cb);
  return () => { savedListeners.delete(cb); };
};

/**
 * The text a card should treat as the task's: the user's newest text while the server has not
 * confirmed it, or while the host's copy still shows what it showed when editing began (a host
 * that never heard of the save). Any other host value is a newer change from elsewhere and wins.
 */
export const liveText = (snap: TaskTextSnapshot | undefined, column: TextColumn, hostValue: string | undefined): string | undefined => {
  const e = snap?.[column];
  if (!e) return hostValue;
  if (e.ackVersion !== e.version || (hostValue ?? '') === e.basis) return e.value;
  return hostValue;
};
/**
 * A card tells the store what its host shows. Once the host shows the confirmed text, the round is
 * over: later host changes (the Edit pane putting the old text back, an edit from elsewhere) win.
 */
export const noteHostText = (taskId: string, column: TextColumn, hostValue: string | undefined) => {
  const e = entries.get(keyOf(taskId, column));
  if (!e || e.inFlight || e.ackVersion !== e.version) return;
  const host = hostValue ?? '';
  if (host === e.value && e.basis !== host) {
    e.basis = host;
    emit(taskId);
  }
};
/** Same, read straight from the store (for callbacks that run later than the render). */
export const liveTextNow = (taskId: string, column: TextColumn, hostValue: string | undefined) =>
  liveText(getTaskTextSnapshot(taskId), column, hostValue);

// ---- Session + page listeners (installed once) ----

let installed = false;
let cachedToken: string | null = null;
export const installTaskTextAutosave = () => {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  supabase.auth.getSession().then(({ data }) => { cachedToken = data.session?.access_token ?? cachedToken; }).catch(() => {});
  supabase.auth.onAuthStateChange((_event, session) => { cachedToken = session?.access_token ?? null; });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendAllOnLeave('hidden');
    else retryAllNow();
  });
  window.addEventListener('pagehide', () => sendAllOnLeave('pagehide'));
  window.addEventListener('online', retryAllNow);
};

const isAuthError = (err: any, httpStatus?: number): boolean =>
  httpStatus === 401
  || !!err && (err.code === 'PGRST301' || (typeof err.message === 'string' && err.message.includes('JWT')));

const patchColumn = async (taskId: string, column: TextColumn, value: string): Promise<boolean> => {
  await ensureSession();
  const run = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timing().timeoutMs);
    try {
      const res = await (supabase as any).from('focusos_tasks').update({ [column]: value }).eq('id', taskId).abortSignal(ctrl.signal);
      return { error: res.error, status: res.status as number | undefined };
    } catch (error) {
      return { error, status: 0 };
    } finally {
      clearTimeout(timer);
    }
  };
  let r = await run();
  if (r.error && isAuthError(r.error, r.status)) {
    try { await supabase.auth.refreshSession(); } catch { /* the retry below says how it went */ }
    r = await run();
  }
  return !r.error;
};

const confirm = (e: Entry, version: number, value: string) => {
  if (version <= e.ackVersion) return;
  e.ackVersion = version;
  e.ackValue = value;
  e.failing = false;
  e.attempt = 0;
  if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = null; }
  if (version === e.version) {
    e.savedAt = Date.now();
    if (e.holdTimer) clearTimeout(e.holdTimer);
    e.holdTimer = setTimeout(() => { e.holdTimer = null; emit(e.taskId); }, timing().savedHoldMs + 20);
  }
  savedListeners.forEach((cb) => { try { cb(e.taskId, e.column, value); } catch { /* a listener never stops a save */ } });
};

/** The same narrow PATCH as a keepalive request (survives the page going). null = no token yet. */
const keepalivePatch = (e: Entry, value: string): Promise<boolean> | null => {
  const token = cachedToken;
  if (!token) return null;
  const [url, init] = leaveRequest(e, value, token);
  // keepalive bodies are capped (about 64 KB in flight); a huge text still goes, just without it.
  const keepalive = (init.body as string).length < 60_000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timing().timeoutMs);
  return fetch(url, { ...init, keepalive, signal: ctrl.signal })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => clearTimeout(timer));
};

const send = async (e: Entry, via: 'normal' | 'keepalive' = 'normal') => {
  if (e.debounce) { clearTimeout(e.debounce); e.debounce = null; }
  if (e.inFlight || e.version === e.ackVersion) return;
  // The newest text is already on its way (sent at pagehide) and has not answered: its own
  // answer confirms it or, on failure, sends it again. Never a second copy meanwhile.
  if (e.leaveNewest && !e.leaveNewest.answered && e.leaveNewest.version === e.version) return;
  if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = null; }
  const version = e.version;
  const value = e.value;
  const kept = via === 'keepalive' ? keepalivePatch(e, value) : null;
  e.inFlight = true;
  e.inFlightValue = value;
  e.inFlightVersion = version;
  e.inFlightKeepalive = !!kept;
  emit(e.taskId);
  let ok = false;
  // A keepalive that fails (401 included) is not retried as one: the normal retry below refreshes
  // the session if it has to.
  try { ok = kept ? await kept : await patchColumn(e.taskId, e.column, value); } catch { ok = false; }
  e.inFlight = false;
  e.inFlightKeepalive = false;
  if (kept && !ok && e.leaveSent === version) e.leaveSent = 0; // not delivered: a later leave sends it again
  const overtaken = e.leaveNewest && e.leaveNewest.answered && e.leaveNewest.version > version ? e.leaveNewest : null;
  if (overtaken) {
    // This older request answered AFTER the newest text's pagehide keepalive: it may have landed
    // after it and put the older text back. Send the newest text once more so it lands last
    // (a second request, never an older text left on the server).
    e.leaveNewest = null;
    if (e.version === overtaken.version && e.value === overtaken.value) e.version += 1; // same text, new number
  }
  if (ok) {
    confirm(e, version, value);
    // A newer text arrived while this one was in flight: send it now unless its own pause is
    // still running (or it is already on its way, see the guard at the top).
    if (e.version > e.ackVersion && !e.debounce) void send(e);
  } else if (e.version > e.ackVersion) {
    e.failing = true;
    const delays = timing().delaysMs;
    const wait = delays[Math.min(e.attempt, delays.length - 1)];
    e.attempt += 1;
    if (!e.debounce) e.retryTimer = setTimeout(() => { e.retryTimer = null; void send(e); }, wait);
  }
  emit(e.taskId);
};

const retryAllNow = () => {
  entries.forEach((e) => {
    if (e.failing && e.version > e.ackVersion && !e.inFlight) void send(e);
  });
};

/** Record the user's newest text for a box; it goes out about 1 s after typing stops. */
export const scheduleTaskText = (taskId: string, column: TextColumn, raw: string, hostValue: string | undefined) => {
  installTaskTextAutosave();
  const k = keyOf(taskId, column);
  const host = hostValue ?? '';
  let e = entries.get(k);
  const v = normaliseText(raw);
  if (!e) {
    if (!v || v === host) return; // nothing new to keep
    e = {
      taskId, column, value: host, version: 0, basis: host, ackVersion: 0, ackValue: host,
      inFlight: false, inFlightValue: host, debounce: null, retryTimer: null, attempt: 0, failing: false, leaveSent: 0, savedAt: 0, holdTimer: null,
      inFlightVersion: 0, inFlightKeepalive: false, leaveNewest: null,
    };
    entries.set(k, e);
  } else if (e.ackVersion === e.version && !e.inFlight && host !== e.basis) {
    // Everything was confirmed and the host has moved on (it heard of the save, or someone else
    // changed the text): a new round of edits starts from the host's value.
    e.basis = host;
    e.ackValue = host;
    e.value = host;
  }
  if (!v) {
    // Empty text never goes out, and neither does what was typed on the way to empty (the last
    // letter left before the final Backspace). The box rolls back to the stored text: the newest
    // confirmed text, or the one already on its way (it lands anyway and cannot be recalled).
    if (e.debounce) { clearTimeout(e.debounce); e.debounce = null; }
    if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = null; }
    const stored = e.inFlight ? e.inFlightValue : e.ackValue;
    if (e.value !== stored) {
      e.value = stored;
      e.version += 1;
      if (!e.inFlight) { e.ackVersion = e.version; e.failing = false; e.attempt = 0; }
      emit(taskId);
    }
    return;
  }
  if (v === e.value) return; // e.g. a trailing space: nothing new to send
  e.value = v;
  e.version += 1;
  if (v === e.ackValue && !e.inFlight) {
    // Back to the stored text: nothing to send.
    if (e.debounce) { clearTimeout(e.debounce); e.debounce = null; }
    e.ackVersion = e.version;
    e.failing = false;
    emit(taskId);
    return;
  }
  if (e.debounce) clearTimeout(e.debounce);
  if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = null; }
  const entry = e;
  e.debounce = setTimeout(() => { entry.debounce = null; void send(entry); }, timing().debounceMs);
  emit(taskId);
};

/** Send a box's pending text now (blur, the editor closing, the card unmounting). */
export const flushTaskText = (taskId: string, column?: TextColumn) => {
  (column ? [column] : (['title', 'description'] as TextColumn[])).forEach((c) => {
    const e = entries.get(keyOf(taskId, c));
    if (e && e.version > e.ackVersion && !e.inFlight) void send(e);
  });
};

/** Drop a pause that was about to send (the box was emptied). */
export const cancelPendingTaskText = (taskId: string, column: TextColumn) => {
  const e = entries.get(keyOf(taskId, column));
  if (e?.debounce) { clearTimeout(e.debounce); e.debounce = null; }
};

// ---- Leaving the page ----

const restBase = () => {
  const url = String((supabase as any).supabaseUrl ?? '').replace(/\/+$/, '');
  return `${url}/rest/v1/focusos_tasks`;
};

const recordLeavePath = (what: string) => {
  if (!testHookOn()) return;
  try {
    const prev = sessionStorage.getItem('fos-autosave-leave-path');
    sessionStorage.setItem('fos-autosave-leave-path', prev ? `${prev},${what}` : what);
  } catch { /* storage full or blocked: only a test record */ }
};

const leaveRequest = (e: Entry, value: string, token: string): [string, RequestInit] => [
  `${restBase()}?id=eq.${encodeURIComponent(e.taskId)}`,
  {
    method: 'PATCH',
    headers: { apikey: String((supabase as any).supabaseKey ?? ''), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ [e.column]: value }),
  },
];

function sendAllOnLeave(reason: 'hidden' | 'pagehide') {
  entries.forEach((e) => {
    if (e.version <= e.ackVersion) return;
    if (!cachedToken) { recordLeavePath(`${reason}:no-token`); return; }
    if (reason === 'hidden') {
      // The page lives on (a tab switch): one request in flight at a time still holds. A request
      // already in flight sends the newest text when it answers.
      if (e.inFlight) return;
      recordLeavePath('hidden:keepalive');
      e.leaveSent = e.version;
      void send(e, 'keepalive');
      return;
    }
    // pagehide: the page is going (or entering the back/forward cache).
    if (e.inFlight && e.inFlightKeepalive && e.inFlightVersion === e.version) return; // already on its way
    if (e.leaveSent >= e.version) return;
    e.leaveSent = e.version;
    if (!e.inFlight) {
      recordLeavePath('pagehide:keepalive');
      void send(e, 'keepalive');
      return;
    }
    // An older request is still in flight and the page will not wait for its answer: send the
    // newest text now, after it, so it lands last.
    recordLeavePath('pagehide:keepalive-newest');
    const version = e.version;
    const value = e.value;
    const mark = { version, value, answered: false };
    e.leaveNewest = mark;
    const [url, init] = leaveRequest(e, value, cachedToken);
    // Only reached if the page lives on (it came back from the back/forward cache).
    const settle = (ok: boolean) => {
      if (e.leaveNewest !== mark) return;
      if (ok) {
        mark.answered = true;
        if (!e.inFlight) e.leaveNewest = null; // nothing older can land after it any more
        confirm(e, version, value);
      } else {
        e.leaveNewest = null;
        if (e.leaveSent === version) e.leaveSent = 0;
        // Not delivered: retry it (at once if nothing is in flight; else the older answer sends it).
        if (e.version > e.ackVersion && !e.inFlight && !e.debounce) void send(e);
      }
      emit(e.taskId);
    };
    fetch(url, { ...init, keepalive: (init.body as string).length < 60_000 })
      .then((res) => settle(res.ok))
      .catch(() => settle(false));
  });
}
