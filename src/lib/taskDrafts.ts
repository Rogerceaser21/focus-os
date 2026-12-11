/**
 * Server drafts for unsaved new tasks (task A2, 2026-12-10).
 *
 * Igor's CAT4 + PAT note was lost on 7 Dec: typed in Add Task, lid closed, never saved. Now the
 * Add Task panel's text is kept on the server in `focusos_task_drafts`, a table of its own so no
 * task read ever sees a draft. Held here, outside React, so it outlives the panel (A3's pattern,
 * src/lib/taskTextAutosave.ts):
 *
 *  - Draft id = the task id the panel made when it opened. Restore + Create can never make a
 *    second task (A1 counts a duplicate-key reply for its own id as saved).
 *  - Nothing is written until there is real text (title or description not blank). Then one upsert
 *    about 1 s after typing stops (POST on_conflict=id, merge-duplicates). One request per draft in
 *    flight at a time; a newer text waits for its answer. Each attempt has a 10 s time limit and a
 *    failed one retries after 2, 5, 10, 30 s, then every 60 s. An expired sign-in gets one session
 *    refresh and one retry.
 *  - Text typed, saved, then emptied: the draft is deleted (the id stays open; new text writes it
 *    again). Deleted text never comes back as an "Unsaved draft".
 *  - Create Task succeeded, or the panel was explicitly discarded: the id is CLOSED. Its pause is
 *    cancelled, it never gets a keepalive, it is never offered, and if anything was ever sent the
 *    row is deleted now and again after an upsert still in flight settles.
 *  - A closed id is also written to this browser's localStorage (`focusos.closedDrafts.v1`: ids and
 *    a time, never text; kept 31 days, the row's own life). WHY: an upsert still in flight when the page leaves can be
 *    applied by the server AFTER every delete the page sent, and the page that could delete it again
 *    is gone. The next page reads these ids before its first list read: such a row is never offered
 *    and is deleted when a list read finds it. Residual: another device may offer it until this
 *    browser loads /app again.
 *  - Leaving the page: on `visibilitychange` to hidden and on `pagehide` the newest text goes out at
 *    once with `fetch(..., { keepalive: true })` (survives the unload; the token comes from a cache,
 *    no await on the leave path). Every request is sent with keepalive when its body is small.
 *  - Feature flag: the table is probed once per session (`select id limit 1`). A 404, 42P01,
 *    PGRST205 or "does not exist" reply switches the whole feature OFF silently: no writes, no
 *    button, no toast. That is how this ships before the table exists.
 *  - The list ("Unsaved draft (n)") never offers: a draft open in a panel here, a closed id, an id
 *    whose Create is still being retried, a blank draft, a draft whose id is already a task
 *    (checked with `focusos_tasks?select=id&id=in.(...)` before it is offered, then deleted), or a
 *    draft updated in the last 60 s (another tab or the phone may still be typing it; it appears
 *    when it gets older).
 *
 * Test hook (read once): window.__fosDraftTiming = { debounceMs, freshMs, timeoutMs, delaysMs }.
 * Shipped defaults: 1000, 60000, 10000, [2000, 5000, 10000, 30000, 60000].
 */
import { supabase } from '@/integrations/supabase/client';
import { ensureSession } from '@/lib/appDataFetchers';

export interface DraftFields {
  title: string;
  description: string;
  priority: string;
  projectId: string | null;
  meetingId: string | null;
  dueDate: Date | undefined;
  startDate: Date | undefined;
  endDate: Date | undefined;
}

export interface DraftItem {
  id: string;
  title: string;
  description: string;
  priority: string | null;
  projectId: string | null;
  meetingId: string | null;
  dueDate: Date | undefined;
  startDate: Date | undefined;
  endDate: Date | undefined;
  updatedAt: number;
}

interface Timing { debounceMs: number; freshMs: number; timeoutMs: number; delaysMs: number[] }
let timingCache: Timing | null = null;
const timing = (): Timing => {
  if (timingCache) return timingCache;
  const t = (typeof window !== 'undefined' && (window as any).__fosDraftTiming) || {};
  timingCache = {
    debounceMs: typeof t.debounceMs === 'number' ? t.debounceMs : 1000,
    freshMs: typeof t.freshMs === 'number' ? t.freshMs : 60_000,
    timeoutMs: typeof t.timeoutMs === 'number' ? t.timeoutMs : 10_000,
    delaysMs: Array.isArray(t.delaysMs) && t.delaysMs.length ? t.delaysMs : [2000, 5000, 10_000, 30_000, 60_000],
  };
  return timingCache;
};

const isBlank = (f: DraftFields) => f.title.trim() === '' && f.description.trim() === '';
const iso = (d: Date | undefined) => (d ? d.toISOString() : null);
const keyOf = (f: DraftFields) => JSON.stringify([f.title, f.description, f.priority, f.projectId, f.meetingId, iso(f.dueDate), iso(f.startDate), iso(f.endDate)]);

// ---- Session (token cached for the leave path) ----

let cachedToken: string | null = null;
let cachedUserId: string | null = null;
let installed = false;

// ---- Closed ids that outlive the page (see the header) ----

const TOMB_KEY = 'focusos.closedDrafts.v1';
const TOMB_TTL_MS = 31 * 24 * 3600_000; // the row's own life is 30 days (cron cleanup)
const TOMB_MAX = 500;

const readTombs = (): { id: string; at: number }[] => {
  try {
    const raw = window.localStorage.getItem(TOMB_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    const now = Date.now();
    return list.filter((t) => t && typeof t.id === 'string' && typeof t.at === 'number' && now - t.at < TOMB_TTL_MS);
  } catch {
    return [];
  }
};
const addTomb = (id: string) => {
  try {
    const list = readTombs().filter((t) => t.id !== id);
    list.push({ id, at: Date.now() });
    window.localStorage.setItem(TOMB_KEY, JSON.stringify(list.slice(-TOMB_MAX)));
  } catch { /* no storage: this page still deletes it again itself */ }
};

const install = () => {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  readTombs().forEach((t) => closedIds.add(t.id));
  supabase.auth.getSession().then(({ data }) => {
    cachedToken = data.session?.access_token ?? cachedToken;
    cachedUserId = data.session?.user?.id ?? cachedUserId;
  }).catch(() => {});
  supabase.auth.onAuthStateChange((event, session) => {
    cachedToken = session?.access_token ?? null;
    cachedUserId = session?.user?.id ?? null;
    if (event === 'SIGNED_OUT') resetForSignOut();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendAllOnLeave(false);
    else { retryAllNow(); void refreshDraftList(); }
  });
  window.addEventListener('pagehide', () => sendAllOnLeave(true));
  window.addEventListener('online', retryAllNow);
  window.addEventListener('focus', () => { void refreshDraftList(); });
};

const restBase = () => `${String((supabase as any).supabaseUrl ?? '').replace(/\/+$/, '')}/rest/v1`;
const apiKey = () => String((supabase as any).supabaseKey ?? '');

const currentToken = async (): Promise<string | null> => {
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session) {
      cachedToken = data.session.access_token;
      cachedUserId = data.session.user?.id ?? cachedUserId;
    }
  } catch { /* the cache below says what we have */ }
  return cachedToken;
};

interface Reply { ok: boolean; status: number; body: any }

/** One REST call with a time limit. `token` given = the leave path (no await before the send). */
const call = async (method: string, path: string, opts: { body?: unknown; prefer?: string; token?: string } = {}): Promise<Reply> => {
  const token = opts.token ?? await currentToken();
  if (!token) return { ok: false, status: 0, body: null };
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timing().timeoutMs);
  try {
    const res = await fetch(`${restBase()}${path}`, {
      method,
      headers: {
        apikey: apiKey(),
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(opts.prefer ? { Prefer: opts.prefer } : {}),
      },
      body,
      // A small request outlives the page; keepalive bodies are capped at about 64 KB in flight.
      keepalive: (body?.length ?? 0) < 60_000,
      signal: ctrl.signal,
    });
    let parsed: any = null;
    try { const text = await res.text(); parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { ok: res.ok, status: res.status, body: parsed };
  } catch {
    return { ok: false, status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
};

/** Same call; on an expired sign-in, one session refresh and one retry (the A1/A3 rule). */
const callWithRefresh = async (method: string, path: string, opts: { body?: unknown; prefer?: string } = {}): Promise<Reply> => {
  await ensureSession();
  let r = await call(method, path, opts);
  const authFail = r.status === 401 || r.body?.code === 'PGRST301' || (typeof r.body?.message === 'string' && r.body.message.includes('JWT'));
  if (!r.ok && authFail) {
    try { await supabase.auth.refreshSession(); } catch { /* the retry says how it went */ }
    r = await call(method, path, opts);
  }
  return r;
};

// ---- Feature flag ----

type Flag = 'unknown' | 'on' | 'off';
let flag: Flag = 'unknown';
let probing: Promise<boolean> | null = null;

const tableMissing = (r: Reply) => {
  const code = r.body?.code;
  const msg = `${r.body?.message ?? ''} ${r.body?.details ?? ''}`;
  return r.status === 404 || code === '42P01' || code === 'PGRST205' || /does not exist/i.test(msg);
};

/** true once the table answered; false (for good) when it is not there; false (try again later) on any other failure. */
export const draftsEnabled = (): Promise<boolean> => {
  install();
  if (flag === 'on') return Promise.resolve(true);
  if (flag === 'off') return Promise.resolve(false);
  if (!probing) {
    probing = callWithRefresh('GET', '/focusos_task_drafts?select=id&limit=1').then((r) => {
      if (r.ok) flag = 'on';
      else if (tableMissing(r)) { flag = 'off'; entries.clear(); }
      probing = null;
      emit();
      return flag === 'on';
    });
  }
  return probing;
};
export const draftsFlag = () => flag;

// ---- Draft entries (one per Add Task opening) ----

interface Entry {
  id: string;
  fields: DraftFields;
  key: string;
  version: number;
  /** Newest number the server holds (as a row, or as "absent" for blank text). */
  ackVersion: number;
  /** An upsert was ever sent (it may have landed). */
  rowMayExist: boolean;
  closed: boolean;
  inFlight: 'upsert' | 'delete' | null;
  debounce: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  attempt: number;
  /** Newest number already sent by the leave path beside a request in flight. */
  leaveSent: number;
}

const entries = new Map<string, Entry>();
const closedIds = new Set<string>();
const openIds = new Set<string>();
const creatingIds = new Set<string>();

const newEntry = (id: string, fields: DraftFields): Entry => ({
  id, fields, key: keyOf(fields), version: 0, ackVersion: 0, rowMayExist: false, closed: false,
  inFlight: null, debounce: null, retryTimer: null, attempt: 0, leaveSent: 0,
});

const upsertBody = (e: Entry) => ({
  id: e.id,
  ...(cachedUserId ? { user_id: cachedUserId } : {}),
  title: e.fields.title,
  description: e.fields.description,
  priority: e.fields.priority,
  project_id: e.fields.projectId,
  meeting_id: e.fields.meetingId,
  due_date: iso(e.fields.dueDate),
  start_date: iso(e.fields.startDate),
  end_date: iso(e.fields.endDate),
  updated_at: new Date().toISOString(),
});
const UPSERT_PATH = '/focusos_task_drafts?on_conflict=id';
const UPSERT_PREFER = 'resolution=merge-duplicates,return=minimal';
const deletePath = (id: string) => `/focusos_task_drafts?id=eq.${encodeURIComponent(id)}`;

const clearTimers = (e: Entry) => {
  if (e.debounce) { clearTimeout(e.debounce); e.debounce = null; }
  if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = null; }
};

const scheduleRetry = (e: Entry) => {
  const d = timing().delaysMs;
  const wait = d[Math.min(e.attempt, d.length - 1)];
  e.attempt += 1;
  if (e.retryTimer) clearTimeout(e.retryTimer);
  e.retryTimer = setTimeout(() => { e.retryTimer = null; void send(e); }, wait);
};

/** The one worker per draft: sends whatever the entry needs next, one request at a time. */
const send = async (e: Entry, leave = false): Promise<void> => {
  if (e.debounce) { clearTimeout(e.debounce); e.debounce = null; }
  if (e.inFlight) return; // its answer sends what is still needed
  if (leave) {
    // The page is going: no await before the request leaves (token from the cache).
    if (flag !== 'on' || !cachedToken) return;
  } else {
    if (!(await draftsEnabled())) {
      if (flag === 'off') { clearTimers(e); entries.delete(e.id); }
      else scheduleRetry(e);
      return;
    }
    if (e.inFlight) return;
  }
  if (e.retryTimer) { clearTimeout(e.retryTimer); e.retryTimer = null; }
  const token = cachedToken;
  const req = (method: string, path: string, o: { body?: unknown; prefer?: string }) =>
    (leave && token ? call(method, path, { ...o, token }) : callWithRefresh(method, path, o));

  const wantsDelete = e.closed || isBlank(e.fields);
  if (wantsDelete) {
    if (!e.rowMayExist) {
      e.ackVersion = e.version;
      if (e.closed) entries.delete(e.id);
      return;
    }
    const version = e.version;
    e.inFlight = 'delete';
    const r = await req('DELETE', deletePath(e.id), { prefer: 'return=minimal' });
    e.inFlight = null;
    if (r.ok) {
      e.attempt = 0;
      // Absent now, unless an upsert went out after this delete (it cannot: one in flight at a time).
      e.rowMayExist = false;
      if (e.closed) { entries.delete(e.id); return; }
      if (version >= e.ackVersion) e.ackVersion = version;
      if (e.version > e.ackVersion && !e.debounce) void send(e);
      return;
    }
    scheduleRetry(e);
    return;
  }

  if (e.version <= e.ackVersion) return;
  const version = e.version;
  e.inFlight = 'upsert';
  e.rowMayExist = true;
  const r = await req('POST', UPSERT_PATH, { body: upsertBody(e), prefer: UPSERT_PREFER });
  e.inFlight = null;
  if (e.closed) {
    // Closed while this upsert was in flight: it may have landed after the first delete. Delete again.
    void send(e);
    return;
  }
  if (r.ok) {
    e.attempt = 0;
    if (version > e.ackVersion) e.ackVersion = version;
    if (e.version > e.ackVersion && !e.debounce) void send(e);
    return;
  }
  scheduleRetry(e);
};

const retryAllNow = () => {
  entries.forEach((e) => {
    if (e.retryTimer && !e.inFlight) { clearTimeout(e.retryTimer); e.retryTimer = null; void send(e); }
  });
};

/** The panel's newest fields. Nothing is written for blank text; otherwise about 1 s after the last change. */
export const noteDraft = (id: string, fields: DraftFields) => {
  install();
  if (flag === 'off' || closedIds.has(id)) return;
  let e = entries.get(id);
  if (!e) {
    if (isBlank(fields)) return;
    e = newEntry(id, { ...fields, title: '', description: '' });
    entries.set(id, e);
    void draftsEnabled();
  }
  const k = keyOf(fields);
  if (k === e.key) return;
  e.fields = fields;
  e.key = k;
  e.version += 1;
  if (e.debounce) clearTimeout(e.debounce);
  const entry = e;
  e.debounce = setTimeout(() => { entry.debounce = null; void send(entry); }, timing().debounceMs);
};

/**
 * The newest fields this page holds for a draft id (what the panel last showed), or null when there
 * is no live entry (never noted, or closed). A panel that remounts on a size change takes its fields
 * from here, never from the Restore snapshot (skeptic round 3, 10 Dec).
 */
export const liveDraftFields = (id: string): DraftFields | null => {
  const e = entries.get(id);
  return e && !e.closed && !closedIds.has(id) ? e.fields : null;
};

/** Send the pause's text now (the panel left the screen without closing). */
export const flushDraft = (id: string) => {
  const e = entries.get(id);
  if (e && !e.closed && e.debounce) void send(e);
};

/** A restored draft: the server already holds these fields under this id. */
export const adoptDraft = (id: string, fields: DraftFields) => {
  install();
  closedIds.delete(id);
  const e = newEntry(id, fields);
  e.version = 1;
  e.ackVersion = 1;
  e.rowMayExist = true;
  const old = entries.get(id);
  if (old) clearTimers(old);
  entries.set(id, e);
};

/**
 * Create Task succeeded, or the panel was explicitly discarded: the draft is closed for good.
 * Pause cancelled, no keepalive, never offered; the row (if one may exist) is deleted now and again
 * after an upsert still in flight settles.
 */
export const closeDraft = (id: string) => {
  closedIds.add(id);
  creatingIds.delete(id);
  openIds.delete(id);
  const e = entries.get(id);
  emit();
  if (!e) return;
  clearTimers(e);
  if (e.closed) return;
  e.closed = true;
  if (!e.rowMayExist && !e.inFlight) { entries.delete(id); return; }
  // A row may exist: remember the id beyond this page before any request leaves.
  addTomb(id);
  if (e.inFlight === 'upsert' && flag === 'on') {
    // Delete now (the upsert may already have landed); send() deletes again once it answers.
    const token = cachedToken;
    void (token ? call('DELETE', deletePath(id), { prefer: 'return=minimal', token }) : callWithRefresh('DELETE', deletePath(id), { prefer: 'return=minimal' }));
    return;
  }
  void send(e);
};

/** Discard from the list (or a stale draft found by the list): delete the row. */
const discardRow = (id: string) => {
  if (!entries.has(id)) {
    const e = newEntry(id, { title: '', description: '', priority: 'medium', projectId: null, meetingId: null, dueDate: undefined, startDate: undefined, endDate: undefined });
    e.rowMayExist = true;
    entries.set(id, e);
  }
  closeDraft(id);
};
export const discardDraft = (id: string) => {
  fetched = fetched.filter((d) => d.id !== id);
  discardRow(id);
};

/** The panel shows this draft now (it is never offered while open). */
export const markDraftOpen = (id: string) => { openIds.add(id); emit(); };
/** The panel let go of it (closed, or left the screen): send any waiting text now. */
export const releaseDraftOpen = (id: string) => {
  if (!openIds.delete(id)) return;
  flushDraft(id);
  emit();
  // It may now belong in the list: look again once it is old enough to be offered.
  setTimeout(() => { void refreshDraftList(); }, timing().freshMs + 1000);
};
/** A Create for this id is being retried (the draft stays as the safety copy, never offered). */
export const markDraftCreating = (id: string) => { creatingIds.add(id); emit(); };
export const clearDraftCreating = (id: string) => { if (creatingIds.delete(id)) emit(); };
/** A Create for this id is still being retried (by a panel that may have left the screen). */
export const isDraftCreating = (id: string) => creatingIds.has(id);
/**
 * The draft is closed (Create confirmed, or discarded; here or in an earlier page of this browser).
 * No panel may fill from it again, whichever panel or background retry closed it (skeptic round 4,
 * 11 Dec: a panel remounted after its Create was confirmed filled the saved draft a second time).
 * A Restore from the list re-opens the id first (adoptDraft), so it is never refused by this.
 */
export const isDraftClosed = (id: string) => closedIds.has(id);

// ---- Leaving the page ----

function sendAllOnLeave(pagehide: boolean) {
  entries.forEach((e) => {
    const token = cachedToken;
    if (!token || flag !== 'on') return;
    if (e.closed) {
      if (!e.rowMayExist) return;
      if (!e.inFlight) { void send(e, true); return; }
      // A delete (or the upsert before it) may still be waiting for the session before it leaves:
      // send one more delete now, with no await. Deleting twice is harmless.
      void call('DELETE', deletePath(e.id), { prefer: 'return=minimal', token });
      return;
    }
    if (e.version <= e.ackVersion || isBlank(e.fields)) return;
    if (!e.inFlight) { void send(e, true); return; }
    // A request is in flight and the page may not wait for its answer: on pagehide send the newest
    // text now, after it, so it lands last.
    if (!pagehide || e.leaveSent >= e.version) return;
    e.leaveSent = e.version;
    void call('POST', UPSERT_PATH, { body: upsertBody(e), prefer: UPSERT_PREFER, token });
  });
}

// ---- The list ("Unsaved draft (n)") ----

let fetched: DraftItem[] = [];
let refreshing: Promise<void> | null = null;
let refreshAgain = false;
let followUpDone = false;
let freshTimer: ReturnType<typeof setTimeout> | null = null;

export interface DraftListSnapshot { items: DraftItem[]; count: number }
let snapshot: DraftListSnapshot = { items: [], count: 0 };
const listeners = new Set<() => void>();

const derive = (): DraftItem[] => {
  const now = Date.now();
  const fresh = timing().freshMs;
  let nextCross = Infinity;
  const out = fetched.filter((d) => {
    if (closedIds.has(d.id) || openIds.has(d.id) || creatingIds.has(d.id)) return false;
    if (d.title.trim() === '' && d.description.trim() === '') return false;
    const age = now - d.updatedAt;
    if (age < fresh) { nextCross = Math.min(nextCross, d.updatedAt + fresh); return false; }
    return true;
  });
  if (freshTimer) { clearTimeout(freshTimer); freshTimer = null; }
  if (nextCross !== Infinity) freshTimer = setTimeout(() => { freshTimer = null; emit(); }, Math.max(50, nextCross - now + 50));
  return out;
};

function emit() {
  const items = flag === 'on' ? derive() : [];
  const same = items.length === snapshot.items.length && items.every((d, i) => d === snapshot.items[i]);
  if (!same) snapshot = { items, count: items.length };
  listeners.forEach((l) => l());
}

export const getDraftListSnapshot = () => snapshot;
export const subscribeDraftList = (cb: () => void) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};

const toDate = (v: unknown) => (typeof v === 'string' && v ? new Date(v) : undefined);
const toItem = (r: any): DraftItem => ({
  id: String(r.id),
  title: typeof r.title === 'string' ? r.title : '',
  description: typeof r.description === 'string' ? r.description : '',
  priority: typeof r.priority === 'string' ? r.priority : null,
  projectId: r.project_id ?? null,
  meetingId: r.meeting_id ?? null,
  dueDate: toDate(r.due_date),
  startDate: toDate(r.start_date),
  endDate: toDate(r.end_date),
  updatedAt: Date.parse(r.updated_at ?? '') || 0,
});

const LIST_COLUMNS = 'id,title,description,priority,project_id,meeting_id,due_date,start_date,end_date,updated_at';

const fetchOnce = async () => {
  if (!(await draftsEnabled())) { fetched = []; emit(); return; }
  const r = await callWithRefresh('GET', `/focusos_task_drafts?select=${LIST_COLUMNS}&order=updated_at.desc&limit=50`);
  if (!r.ok || !Array.isArray(r.body)) return; // keep what was already checked
  const all: DraftItem[] = r.body.map(toItem);
  // A closed id the server still holds (an upsert landed after the deletes, maybe sent by an earlier
  // page): never offered, deleted now unless this page is still working on it.
  all.forEach((d) => { if (closedIds.has(d.id) && !entries.has(d.id)) discardRow(d.id); });
  const rows = all.filter((d) => !closedIds.has(d.id));
  if (rows.length === 0) { fetched = []; emit(); return; }
  // A draft whose id is already a task is stale (its Create landed): never offer it, delete it.
  // Nothing is offered until this check has answered.
  const ids = rows.map((d: DraftItem) => d.id);
  const check = await callWithRefresh('GET', `/focusos_tasks?select=id&id=in.(${ids.map(encodeURIComponent).join(',')})`);
  if (!check.ok || !Array.isArray(check.body)) return;
  const saved = new Set(check.body.map((t: any) => String(t.id)));
  saved.forEach((id) => { if (!openIds.has(id)) discardRow(id); });
  fetched = rows.filter((d: DraftItem) => !saved.has(d.id));
  emit();
};

/** Read the drafts again (page load, focus, a panel closing). Never two reads at once. */
export const refreshDraftList = (): Promise<void> => {
  install();
  if (flag === 'off') return Promise.resolve();
  if (refreshing) { refreshAgain = true; return refreshing; }
  refreshing = (async () => {
    try {
      do { refreshAgain = false; await fetchOnce(); } while (refreshAgain);
    } finally {
      refreshing = null;
    }
  })();
  if (!followUpDone) {
    // After a reload the last text may land a moment after the first read (its request left while
    // the old page unloaded): read once more when such a draft would be old enough to offer.
    followUpDone = true;
    setTimeout(() => { void refreshDraftList(); }, timing().freshMs + 1000);
  }
  return refreshing;
};

function resetForSignOut() {
  // Nothing of one person's typing may go out under the next person's sign-in.
  entries.forEach((e) => clearTimers(e));
  entries.clear();
  fetched = [];
  openIds.clear();
  creatingIds.clear();
  emit();
}
