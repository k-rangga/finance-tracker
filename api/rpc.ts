/**
 * The app's one endpoint: POST { action, payload } with the user's Supabase session, answered by the same
 * actions as Apps Script's `api(action, payload)`. Replies { ok: true, result } or { ok: false, error }.
 */
import { userFromRequest } from '../server/auth.js';
import { deactivateUser } from '../server/account.js';
import { json, originOf } from '../server/env.js';
import { authUrl, disconnect } from '../server/google.js';
import { quotes } from '../server/quotes.js';
import { runForUser } from '../server/run.js';

export async function POST(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return json({ ok: false, error: 'signed_out' }, 401);
    let body: { action?: unknown; payload?: Record<string, unknown> };
    try {
      body = (await req.json()) as { action?: unknown; payload?: Record<string, unknown> };
    } catch {
      return json({ ok: false, error: 'Invalid JSON body.' }, 400);
    }
    const { action, payload } = body ?? {};
    if (!action || typeof action !== 'string') return json({ ok: false, error: 'No action.' }, 400);

    // Answered here instead of by the Apps Script code.
    if (action === 'quotes') {
      const items = Array.isArray(payload?.items) ? (payload.items as { tk: string; mk: string }[]) : [];
      return json({ ok: true, result: await quotes(items) });
    }
    if (action === 'googleConnectUrl')
      return json({ ok: true, result: { url: authUrl(user.id, originOf(req), { includeDrive: Boolean(payload?.includeDrive) }) } });
    if (action === 'googleDisconnect') {
      await disconnect(user.id);
      return json({ ok: true, result: true });
    }
    if (action === 'deactivateAccount') {
      const reason = typeof payload?.reason === 'string' ? payload.reason : undefined;
      return json({ ok: true, result: await deactivateUser(user.id, reason) });
    }

    return json({ ok: true, result: await runForUser(user, action, payload) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('rpc failed:', msg);
    return json({ ok: false, error: msg }, 500);
  }
}
