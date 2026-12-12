/**
 * focusos-calendar-now: the caller's Google Calendar event(s) happening NOW,
 * with title and guests. Used by quick record (src/lib/quickRecord.ts) to name
 * a meeting the moment recording starts.
 *
 * NOT DEPLOYED (written 2026-12-12). Needs a Lovable plan-mode deploy. The
 * stored token's scope (focusos-google-oauth-start: calendar + calendar.events)
 * already allows events.list, so no re-consent is needed.
 *
 * Answer: { connected: false } | { connected: true, events: [{ summary, start, end, attendees: [{ email, name }] }] }
 * Only events that started at or before now and end after now; all-day and
 * declined events are left out.
 */
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.78.0";
import { requireApprovedUser } from "../_shared/approval.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type TokenRow = { user_id: string; access_token: string; refresh_token: string; expires_at: string };

async function refreshIfNeeded(admin: any, row: TokenRow): Promise<string> {
  const exp = new Date(row.expires_at).getTime();
  if (exp - Date.now() > 60_000) return row.access_token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_OAUTH_CLIENT_ID")!,
      client_secret: Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET")!,
      grant_type: "refresh_token",
      refresh_token: row.refresh_token,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`refresh failed: ${json.error_description || res.status}`);
  await admin.from("focusos_google_tokens").update({
    access_token: json.access_token,
    expires_at: new Date(Date.now() + (json.expires_in ?? 3600) * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("user_id", row.user_id);
  return json.access_token;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const gate = await requireApprovedUser(req, corsHeaders);
    if (gate instanceof Response) return gate;
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: row } = await admin.from("focusos_google_tokens").select("*").eq("user_id", gate.user.id).maybeSingle();
    if (!row) return json({ connected: false });
    const token = await refreshIfNeeded(admin, row as TokenRow);

    const now = Date.now();
    const params = new URLSearchParams({
      timeMin: new Date(now - 60_000).toISOString(),
      timeMax: new Date(now + 60_000).toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "20",
    });
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`events.list failed: ${res.status}`);

    const events = (data.items ?? [])
      .filter((e: any) => e.status !== "cancelled" && e.start?.dateTime && e.end?.dateTime)
      .filter((e: any) => !(e.attendees ?? []).some((a: any) => a.self && a.responseStatus === "declined"))
      .filter((e: any) => Date.parse(e.start.dateTime) <= now && Date.parse(e.end.dateTime) > now)
      .map((e: any) => ({
        summary: e.summary ?? "",
        start: e.start.dateTime,
        end: e.end.dateTime,
        attendees: (e.attendees ?? [])
          .filter((a: any) => !a.self && !a.resource && a.email)
          .map((a: any) => ({ email: a.email, name: a.displayName ?? "" })),
      }));
    return json({ connected: true, events });
  } catch (err) {
    console.error("[calendar-now]", err);
    return json({ error: "calendar lookup failed" }, 500);
  }
});
