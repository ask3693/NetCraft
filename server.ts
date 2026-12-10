import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { agentRelay, generateAgentScript } from './server/agentRelay.ts';
import { browserManager } from './server/browserManager.ts';
import { classifyScreensWithGemini } from './server/geminiClassifier.ts';
import {
  BROWSER_EXTRACT_SCRIPT,
  inferModuleAndClass,
  normalizeRawExtraction,
  type RawPageExtraction,
} from './server/locatorExtractor.ts';
import { mountSandboxPortal } from './server/sandboxApp.ts';
import type { CapturedScreen } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  // Live capture listeners subscribed per workspace channel token
  const ingestSubscribers = new Map<string, Set<WebSocket>>();

  app.use(express.json({ limit: '15mb' }));

  // Mount optional built-in authenticated + MFA test portal
  mountSandboxPortal(app);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Laptop Network Agent status & downloadable runner script
  app.get('/api/agent/status', (req, res) => {
    const token = String(req.query.token || '');
    if (!token) {
      res.json({ connected: false });
      return;
    }
    res.json(agentRelay.getAgentStatus(token));
  });

  app.get('/api/agent/script', (req, res) => {
    const token = String(req.query.token || 'default');
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const wsProto = proto === 'https' ? 'wss' : 'ws';
    const wsOrigin = `${wsProto}://${host}`;
    const script = generateAgentScript(wsOrigin, token);
    if (req.query.format === 'json') {
      res.json({ script, filename: 'pagecraft-agent.mjs' });
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pagecraft-agent.mjs"');
    res.send(script);
  });

  // Generate DevTools console snippet / bookmarklet for zero-install laptop browser capture
  app.get('/api/capture/snippet', (req, res) => {
    const token = String(req.query.token || 'default');
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const ingestUrl = `${proto}://${host}/api/capture/ingest/${encodeURIComponent(token)}`;

    const consoleSnippet = `(async()=>{const d=${BROWSER_EXTRACT_SCRIPT};try{const r=await fetch(${JSON.stringify(
      ingestUrl
    )},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});if(!r.ok)throw new Error(r.status);console.log('%c[PageCraft] Captured '+d.elements.length+' locators! Return to PageCraft.', 'color:#16a34a;font-weight:bold');}catch(e){const j=JSON.stringify(d);try{await navigator.clipboard.writeText(j);console.log('%c[PageCraft] Site CSP blocked direct send. Capture JSON copied to clipboard — paste it in PageCraft Import!', 'color:#d97706;font-weight:bold');}catch{window.__pagecraftCapture=j;console.warn('[PageCraft] Run copy(window.__pagecraftCapture) and paste into PageCraft Import.');}}})();`;

    const bookmarklet = `javascript:${encodeURIComponent(consoleSnippet)}`;
    res.json({ consoleSnippet, bookmarklet, ingestUrl });
  });

  // Permissive CORS endpoint so bookmarklet / DevTools snippet running on internal sites can push captures
  app.options('/api/capture/ingest/:channelId', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.status(204).end();
  });

  app.post('/api/capture/ingest/:channelId', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    try {
      const channelId = req.params.channelId;
      const raw = req.body as RawPageExtraction;
      if (!raw || !Array.isArray(raw.elements)) {
        res.status(400).json({ error: 'Invalid capture payload.' });
        return;
      }
      const normalized = normalizeRawExtraction(raw);
      const { moduleName, className, routePath } = inferModuleAndClass(
        normalized.url,
        normalized.title
      );
      const screen: CapturedScreen = {
        id: `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        url: normalized.url,
        routePath,
        title: normalized.title,
        moduleName,
        className,
        capturedAt: new Date().toISOString(),
        elements: normalized.elements,
      };

      const subs = ingestSubscribers.get(channelId);
      if (subs) {
        const msg = JSON.stringify({ type: 'capture:ingested', screen });
        for (const client of subs) {
          if (client.readyState === WebSocket.OPEN) {
            client.send(msg);
          }
        }
      }

      res.json({ ok: true, screen });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to ingest browser capture.',
      });
    }
  });

  // Import pasted Capture JSON or raw outerHTML from the user's laptop browser
  app.post('/api/capture/import', async (req, res) => {
    try {
      const { payload, sourceUrl } = req.body as { payload?: string; sourceUrl?: string };
      if (!payload || typeof payload !== 'string' || !payload.trim()) {
        res.status(400).json({ error: 'Paste captured JSON or page HTML first.' });
        return;
      }

      const trimmed = payload.trim();
      if (trimmed.startsWith('{')) {
        const parsed = JSON.parse(trimmed) as RawPageExtraction;
        if (!Array.isArray(parsed.elements)) {
          res.status(400).json({ error: 'JSON does not match PageCraft capture format.' });
          return;
        }
        const normalized = normalizeRawExtraction(parsed, sourceUrl);
        const { moduleName, className, routePath } = inferModuleAndClass(
          normalized.url,
          normalized.title
        );
        const screen: CapturedScreen = {
          id: `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          url: normalized.url,
          routePath,
          title: normalized.title,
          moduleName,
          className,
          capturedAt: new Date().toISOString(),
          elements: normalized.elements,
        };
        res.json({ screen });
        return;
      }

      const screen = await browserManager.extractFromHtmlSnapshot(
        trimmed,
        sourceUrl?.trim() || 'https://app.local/'
      );
      res.json({ screen });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to extract locators from snapshot.',
      });
    }
  });

  // Session lifecycle routes (supports Cloud Browser and Laptop Network Agent seamlessly)
  app.post('/api/sessions', async (req, res) => {
    try {
      const { url, mode, agentToken, proxyUrl } = req.body as {
        url?: string;
        mode?: 'cloud' | 'agent';
        agentToken?: string;
        proxyUrl?: string;
      };
      if (!url || typeof url !== 'string') {
        res.status(400).json({ error: 'A target website URL is required.' });
        return;
      }

      if (mode === 'agent') {
        if (!agentToken) {
          res.status(400).json({ error: 'Missing laptop network agent token.' });
          return;
        }
        const session = await agentRelay.createSession(agentToken, url);
        res.json(session);
        return;
      }

      const session = await browserManager.createSession(url, proxyUrl);
      res.json(session);
    } catch (err) {
      const typed = err as Error & { code?: string };
      const message = typed.message || 'Failed to launch remote browser session.';
      res.status(500).json({ error: message, code: typed.code });
    }
  });

  app.post('/api/sessions/:id/navigate', async (req, res) => {
    try {
      const { action, url } = req.body as {
        action: 'goto' | 'back' | 'forward' | 'reload';
        url?: string;
      };
      const session = agentRelay.hasSession(req.params.id)
        ? await agentRelay.navigate(req.params.id, action, url)
        : await browserManager.navigate(req.params.id, action, url);
      res.json(session);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Navigation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/sessions/:id/capture', async (req, res) => {
    try {
      const screen = agentRelay.hasSession(req.params.id)
        ? await agentRelay.captureCurrentPage(req.params.id)
        : await browserManager.captureCurrentPage(req.params.id);
      res.json({ screen });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to capture current page.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/sessions/:id/crawl', async (req, res) => {
    try {
      const { maxPages } = req.body as { maxPages?: number };
      const limit = typeof maxPages === 'number' ? maxPages : 6;
      const screens = agentRelay.hasSession(req.params.id)
        ? await agentRelay.crawlAuthenticatedRoutes(req.params.id, limit)
        : await browserManager.crawlAuthenticatedRoutes(req.params.id, limit);
      res.json({ screens });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authenticated route crawl failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/sessions/:id/crawl/stop', (req, res) => {
    if (agentRelay.hasSession(req.params.id)) {
      agentRelay.stopCrawl(req.params.id);
    } else {
      browserManager.stopCrawl(req.params.id);
    }
    res.json({ ok: true });
  });

  app.delete('/api/sessions/:id', async (req, res) => {
    if (agentRelay.hasSession(req.params.id)) {
      await agentRelay.closeSession(req.params.id);
    } else {
      await browserManager.closeSession(req.params.id);
    }
    res.json({ ok: true });
  });

  app.post('/api/modules/classify', async (req, res) => {
    try {
      const { screens } = req.body as { screens?: CapturedScreen[] };
      if (!Array.isArray(screens)) {
        res.status(400).json({ error: 'screens array is required.' });
        return;
      }
      const result = await classifyScreensWithGemini(screens);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Module classification failed.';
      res.status(500).json({ error: message });
    }
  });

  // WebSocket upgrades for /ws/browser, /ws/agent, and /ws/ingest
  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', 'http://localhost');

    if (reqUrl.pathname === '/ws/browser') {
      const sessionId = reqUrl.searchParams.get('sessionId');
      if (!sessionId) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        const attached = agentRelay.hasSession(sessionId)
          ? agentRelay.attachBrowserWebSocket(sessionId, ws)
          : browserManager.attachWebSocket(sessionId, ws);
        if (!attached) {
          ws.send(JSON.stringify({ type: 'error', message: 'Session not found or expired.' }));
          ws.close();
        }
      });
      return;
    }

    if (reqUrl.pathname === '/ws/agent') {
      const token = reqUrl.searchParams.get('token');
      if (!token) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        agentRelay.attachAgentWebSocket(token, ws);
      });
      return;
    }

    if (reqUrl.pathname === '/ws/ingest') {
      const channelId = reqUrl.searchParams.get('channelId');
      if (!channelId) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        let set = ingestSubscribers.get(channelId);
        if (!set) {
          set = new Set();
          ingestSubscribers.set(channelId, set);
        }
        set.add(ws);
        ws.on('close', () => {
          set?.delete(ws);
          if (set && set.size === 0) ingestSubscribers.delete(channelId);
        });
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PageCraft server listening on http://localhost:${PORT}`);
  });
}

startServer();
