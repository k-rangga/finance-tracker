/** Summarise older chat turns so long conversations stay short (same as server.ts's /api/maxie/compact). */
import { userFromRequest } from '../../server/auth.js';
import { json } from '../../server/env.js';
import { compactMaxieConversation } from '../../server/maxieAi.js';

export async function POST(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return json({ error: 'api', detail: 'Signed out.' }, 401);
  const body = ((await req.json().catch(() => null)) ?? {}) as {
    messages?: Array<{ role: 'user' | 'model'; text: string }>;
    previousSummary?: string;
    language?: string;
  };
  if (!Array.isArray(body.messages) || body.messages.length === 0) return json({ error: 'api', detail: 'Messages are required.' }, 400);
  return json(
    await compactMaxieConversation({
      messages: body.messages.slice(0, 24),
      previousSummary: typeof body.previousSummary === 'string' ? body.previousSummary.slice(0, 2000) : '',
      language: typeof body.language === 'string' ? body.language.slice(0, 40) : 'English',
    }),
  );
}
