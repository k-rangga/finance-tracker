import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactMaxieConversation, streamMaxieChat, validateChatPayload } from './server/maxieAi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);

const HOME_LAT = -6.375178;
const HOME_LON = 106.959952;

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  // Live weather endpoint used by Maxie's 3D valley & living window vignette
  app.get('/api/weather', async (_req, res) => {
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${HOME_LAT}&longitude=${HOME_LON}` +
        '&current=temperature_2m,weather_code,is_day&timezone=Asia%2FJakarta';
      const r = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (!r.ok) {
        res.status(200).json({ ok: false });
        return;
      }
      const body = (await r.json()) as {
        current?: { temperature_2m?: number; weather_code?: number; is_day?: number };
      };
      const c = body.current;
      if (!c) {
        res.status(200).json({ ok: false });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=1200');
      res.status(200).json({
        ok: true,
        weatherCode: typeof c.weather_code === 'number' ? c.weather_code : null,
        tempC: typeof c.temperature_2m === 'number' ? c.temperature_2m : null,
        isDay: c.is_day === 1 ? true : c.is_day === 0 ? false : null,
      });
    } catch {
      res.status(200).json({ ok: false });
    }
  });

  // Streaming SSE endpoint for Maxie Chat (Free-Tier Gemini + Function Calling + Receipt Scanning)
  app.post('/api/maxie/chat', async (req, res) => {
    const validated = validateChatPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: 'api', detail: validated.error });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const ac = new AbortController();
    req.on('close', () => {
      ac.abort();
    });

    const writeEvent = (payload: object) => {
      if (res.writableEnded || ac.signal.aborted) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await streamMaxieChat(
        validated.data,
        {
          onDelta: text => writeEvent({ type: 'delta', text }),
          onMeta: meta => writeEvent({ type: 'meta', ...meta }),
          onError: err => writeEvent({ type: 'error', ...err }),
          onDone: () => {
            writeEvent({ type: 'done' });
            if (!res.writableEnded) res.end();
          },
        },
        ac.signal,
      );
    } catch (err) {
      writeEvent({
        type: 'error',
        error: 'api',
        detail: err instanceof Error ? err.message.slice(0, 200) : 'Unexpected server error.',
      });
      writeEvent({ type: 'done' });
      if (!res.writableEnded) res.end();
    }
  });

  // Background conversation compaction endpoint (Free-Tier gemini-3.1-flash-lite)
  app.post('/api/maxie/compact', async (req, res) => {
    const body = (req.body ?? {}) as {
      messages?: Array<{ role: 'user' | 'model'; text: string }>;
      previousSummary?: string;
      language?: string;
    };
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      res.status(400).json({ error: 'api', detail: 'Messages are required.' });
      return;
    }
    const result = await compactMaxieConversation({
      messages: body.messages.slice(0, 24),
      previousSummary: typeof body.previousSummary === 'string' ? body.previousSummary.slice(0, 2000) : '',
      language: typeof body.language === 'string' ? body.language.slice(0, 40) : 'English',
    });
    res.status(200).json(result);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Maxie server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
