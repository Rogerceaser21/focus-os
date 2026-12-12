/**
 * Quick-record helpers (tests/meeting-quick-record.spec.ts). Not a *.spec.ts.
 * Register AFTER bootRig: a later context.route wins for the calendar function.
 */
import type { BrowserContext, Page } from '@playwright/test';

export const SHOTS_DIR = '/Users/igor/wt/overnight-cfg/scratch-rec/shots';

/** "Meeting 12 Dec 16:20". */
export const DATE_TITLE_RE = /^Meeting \d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2}:\d{2}$/;

export interface CalStubEvent {
  summary: string;
  /** Minutes from now (negative = in the past). */
  start: number;
  end: number;
  attendees: { email: string; name?: string }[];
}

export async function stubCalendar(
  context: BrowserContext,
  opts: { events: CalStubEvent[]; status?: number; delayMs?: number },
): Promise<{ calls: number; answered: boolean }> {
  const state = { calls: 0, answered: false };
  await context.route('**/functions/v1/focusos-calendar-now', async (route) => {
    state.calls += 1;
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    state.answered = true;
    if (opts.status && opts.status >= 400) {
      return route.fulfill({ status: opts.status, contentType: 'application/json', body: '{"error":"rig"}' });
    }
    const now = Date.now();
    const events = opts.events.map((e) => ({
      summary: e.summary,
      start: new Date(now + e.start * 60_000).toISOString(),
      end: new Date(now + e.end * 60_000).toISOString(),
      attendees: e.attendees,
    }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ connected: true, events }) });
  });
  return state;
}

/** getUserMedia refuses like a user saying "Don't allow". */
export async function denyMicrophone(page: Page) {
  await page.addInitScript(() => {
    const md = navigator.mediaDevices as any;
    if (md) md.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
}
