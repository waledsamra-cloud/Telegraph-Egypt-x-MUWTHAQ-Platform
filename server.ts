import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createPlatformApp } from './src/server/app.ts';

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST || '0.0.0.0';

  const { app, server } = createPlatformApp({
    dataDir: process.env.DATA_DIR || path.resolve('data'),
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve('dist');

  if (!isProd || !fs.existsSync(path.join(distDir, 'index.html'))) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`[Telegraph x MUWTHAQ] Server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Telegraph x MUWTHAQ] Fatal startup error:', err);
  process.exit(1);
});
