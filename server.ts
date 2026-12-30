import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ensureStorageDirs } from './server/config.ts';
import { getDb } from './server/db.ts';
import { resumePendingDocuments } from './server/pipeline/processor.ts';
import { chatRouter } from './server/routes/chat.ts';
import { documentsRouter } from './server/routes/documents.ts';
import { settingsRouter } from './server/routes/settings.ts';
import { studyRouter } from './server/routes/study.ts';
import { optionalAccessTokenGuard } from './server/security.ts';

async function startServer(): Promise<void> {
  ensureStorageDirs();
  getDb();
  resumePendingDocuments();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  // Basic security headers (avoid X-Frame-Options so preview iframe functions smoothly)
  const allowedOrigins = new Set(
    (process.env.STUDYOS_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = req.header('origin');
    if (origin && allowedOrigins.has(origin.replace(/\/+$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-StudyOS-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(optionalAccessTokenGuard);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'studyos' });
  });

  app.get('/api/access/status', (_req, res) => {
    res.json({ tokenRequired: Boolean(process.env.STUDYOS_ACCESS_TOKEN?.trim()) });
  });

  app.use('/api/documents', documentsRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/study', studyRouter);
  app.use('/api/settings', settingsRouter);

  // Error handler for API routes
  app.use('/api', (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[StudyOS API error]', err.message);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || '3000');
  const host = process.env.HOST || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`StudyOS server running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start StudyOS server:', err);
  process.exit(1);
});
