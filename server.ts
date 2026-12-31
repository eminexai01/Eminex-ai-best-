import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { authRouter } from './src/server/routes/auth.ts';
import { adminRouter, publicAndBillingRouter } from './src/server/routes/billingAndAdmin.ts';
import { phase2Router, publicDeGlobalRouter } from './src/server/routes/phase2.ts';
import { workspaceRouter } from './src/server/routes/workspace.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '35mb' }));

  // Baseline security headers compatible with AI Studio iframe embedding
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=*, geolocation=()');
    next();
  });

  // Prevent sensitive auth/billing/admin responses from being cached
  app.use(['/api/auth', '/api/billing', '/api/admin'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Mount API routes (public DE Global & OAuth callbacks before requireAuth routers)
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', publicDeGlobalRouter);
  app.use('/api', workspaceRouter);
  app.use('/api', phase2Router);
  app.use('/api/admin', adminRouter);

  // API 404 guard
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = process.env.DISABLE_HMR || 'true';
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled ? false : { server: httpServer },
        ws: isHmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });

    if (isHmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) return next();
          const safeCode = result.code
            .replace(/createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]+\)/g, 'createConnection: () => null')
            .replace(/wsTransport\.send\(data\);?/g, '/* HMR disabled */')
            .replace(/await wsTransport\.disconnect\(\);?/g, '/* HMR disabled */')
            .replace(/transport\.connect\(createHMRHandler\(handleMessage\)\);?/g, '/* HMR disabled */');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(safeCode);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Eminex AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
