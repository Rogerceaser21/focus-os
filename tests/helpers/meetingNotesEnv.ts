/**
 * Meeting notes rig (tests/meeting-notes.spec.ts, Focus OS task 8e67e8e5). Not a *.spec.ts.
 *
 * Register AFTER bootRig (meetingRecorderEnv): a later context.route wins. Fakes, hermetically:
 *  - focusos_meetings: PATCH (notes write; answers 42703 while `missingColumn`), GET by id
 *    (the meeting page's row, with or without a `notes` key);
 *  - focusos_tasks: POST (task store, optional delay), PATCH (meeting_id links), GET by
 *    meeting_id (the meeting page's list).
 * Everything else falls through to the braindumpEnv intercepts.
 */
import type { BrowserContext, Route } from '@playwright/test';
import { baseTaskRow } from './braindumpEnv';
import { MEETING_ID } from './meetingRecorderEnv';

export const SHOTS = '/Users/igor/wt/overnight-cfg/scratch-notes/shots';

export interface NotesRig {
  meetingPatches: { id: string; body: any; status: number }[];
  taskLinks: { ids: string[]; meetingId: string; url: string }[];
  tasks: Map<string, Record<string, any>>;
  /** The notes column is not live: PATCH/insert with notes -> 400 42703, GET row has no notes key. */
  missingColumn: boolean;
  /** Notes the server row holds (column live). */
  rowNotes: string | null;
  /** Delay before a task insert answers (ms). */
  taskInsertDelayMs: number;
}

const decode = (u: string) => decodeURIComponent(u);

export async function installNotesRig(context: BrowserContext): Promise<NotesRig> {
  const rig: NotesRig = {
    meetingPatches: [],
    taskLinks: [],
    tasks: new Map(),
    missingColumn: false,
    rowNotes: null,
    taskInsertDelayMs: 0,
  };

  await context.route('**/rest/v1/focusos_meetings*', async (route: Route) => {
    const req = route.request();
    const url = decode(req.url());
    const method = req.method();
    const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const idMatch = url.match(/[?&]id=eq\.([^&]+)/);
    if (method === 'PATCH') {
      const body = req.postDataJSON();
      const id = idMatch ? idMatch[1] : '';
      if (rig.missingColumn && body && 'notes' in body) {
        rig.meetingPatches.push({ id, body, status: 400 });
        return json(400, {
          code: '42703',
          details: null,
          hint: null,
          message: 'column focusos_meetings.notes does not exist',
        });
      }
      rig.meetingPatches.push({ id, body, status: 204 });
      if (body && typeof body.notes === 'string') rig.rowNotes = body.notes;
      return route.fulfill({ status: 204, body: '' });
    }
    if (method === 'GET' && idMatch) {
      const row: Record<string, unknown> = {
        id: idMatch[1],
        user_id: '11111111-1111-4111-8111-111111111111',
        title: 'Grade 10 planning with Carol',
        duration_seconds: 1920,
        summary: JSON.stringify({
          overview: 'Agreed to launch Attendance Quest in week 3. Marking guide draft due Thursday.',
          outline: [],
        }),
        action_items: [],
        participants: [{ name: 'Carol Humphrey', email: 'carol@example.test' }],
        project_id: null,
        created_at: new Date(Date.now() - 3_600_000).toISOString(),
        transcript_gcs_path: null,
        recording_gcs_path: null,
        processing_status: 'done',
        ...(rig.missingColumn ? {} : { notes: rig.rowNotes }),
      };
      return json(200, wantsObject ? row : [row]);
    }
    return route.fallback();
  });

  await context.route('**/rest/v1/focusos_tasks*', async (route: Route) => {
    const req = route.request();
    const url = decode(req.url());
    const method = req.method();
    const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    if (method === 'POST') {
      const body = req.postDataJSON();
      const sent = (Array.isArray(body) ? body[0] : body) as Record<string, any>;
      if (rig.taskInsertDelayMs) await new Promise((r) => setTimeout(r, rig.taskInsertDelayMs));
      const id = String(sent.id ?? `task-made-${rig.tasks.size + 1}`);
      const row = { ...baseTaskRow(id, String(sent.title ?? ''), 0), ...sent, id, meeting_id: sent.meeting_id ?? null };
      rig.tasks.set(id, row);
      try {
        return await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(wantsObject ? row : [row]) });
      } catch {
        return;
      }
    }
    if (method === 'PATCH' && /[?&]id=in\./.test(url)) {
      const body = req.postDataJSON();
      const m = url.match(/[?&]id=in\.\(([^)]*)\)/);
      const ids = m ? m[1].split(',').map((s) => s.replace(/"/g, '')) : [];
      rig.taskLinks.push({ ids, meetingId: body?.meeting_id, url });
      for (const id of ids) {
        const t = rig.tasks.get(id);
        if (t && !t.meeting_id) t.meeting_id = body?.meeting_id;
      }
      return route.fulfill({ status: 204, body: '' });
    }
    if (method === 'GET' && /[?&]meeting_id=eq\./.test(url)) {
      const mid = url.match(/[?&]meeting_id=eq\.([^&]+)/)![1];
      const rows = [...rig.tasks.values()].filter((t) => t.meeting_id === mid);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
    }
    return route.fallback();
  });

  return rig;
}

export { MEETING_ID };
