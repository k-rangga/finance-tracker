/**
 * Maxie's chat on Vercel: POST the conversation with the user's Supabase session and get the answer back as
 * server-sent events ({ type: 'delta' | 'meta' | 'error' | 'done' }), the same stream as server.ts serves locally.
 */
import { userFromRequest } from '../../server/auth.js';
import { json } from '../../server/env.js';
import { streamMaxieChat, validateChatPayload } from '../../server/maxieAi.js';

export async function POST(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return json({ error: 'api', detail: 'Signed out.' }, 401);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: 'api', detail: 'Invalid JSON body.' }, 400);
  }
  const validated = validateChatPayload(raw);
  if (!validated.ok) return json({ error: 'api', detail: validated.error }, 400);

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const write = (payload: object) => {
        if (closed || req.signal.aborted) return;
        controller.enqueue(enc.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };
      try {
        await streamMaxieChat(
          validated.data,
          {
            onDelta: text => write({ type: 'delta', text }),
            onMeta: meta => write({ type: 'meta', ...meta }),
            onError: err => write({ type: 'error', ...err }),
            onDone: () => {
              write({ type: 'done' });
              close();
            },
          },
          req.signal,
        );
      } catch (err) {
        write({ type: 'error', error: 'api', detail: err instanceof Error ? err.message.slice(0, 200) : 'Unexpected server error.' });
        write({ type: 'done' });
      }
      close();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
