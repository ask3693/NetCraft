import { WebSocket } from 'ws';
import type { BrowserSessionInfo, CapturedScreen } from '../src/shared/types.ts';
import {
  BROWSER_EXTRACT_SCRIPT,
  inferModuleAndClass,
  normalizeRawExtraction,
  type RawPageExtraction,
} from './locatorExtractor.ts';

interface PendingRpc {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ConnectedAgent {
  token: string;
  ws: WebSocket;
  hostname: string;
  platform: string;
  browserLabel: string;
  connectedAt: string;
  pending: Map<string, PendingRpc>;
  sessionIds: Set<string>;
}

interface AgentSessionLink {
  sessionId: string;
  agentToken: string;
  wsClients: Set<WebSocket>;
  latestFrame: string | null;
  lastMeta: BrowserSessionInfo;
}

export interface AgentStatusInfo {
  connected: boolean;
  hostname?: string;
  platform?: string;
  browserLabel?: string;
  connectedAt?: string;
}

class AgentRelayManager {
  private agents = new Map<string, ConnectedAgent>();
  private agentSessions = new Map<string, AgentSessionLink>();

  getAgentStatus(token: string): AgentStatusInfo {
    const agent = this.agents.get(token);
    if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
      return { connected: false };
    }
    return {
      connected: true,
      hostname: agent.hostname,
      platform: agent.platform,
      browserLabel: agent.browserLabel,
      connectedAt: agent.connectedAt,
    };
  }

  hasSession(sessionId: string): boolean {
    return this.agentSessions.has(sessionId);
  }

  attachAgentWebSocket(token: string, ws: WebSocket, queryHost?: string): void {
    const existing = this.agents.get(token);
    if (existing && existing.ws !== ws) {
      try {
        existing.ws.close();
      } catch {
        // ignore
      }
    }

    const agent: ConnectedAgent = {
      token,
      ws,
      hostname: queryHost || 'Laptop',
      platform: 'local',
      browserLabel: 'Local Browser',
      connectedAt: new Date().toISOString(),
      pending: new Map(),
      sessionIds: new Set(),
    };
    this.agents.set(token, agent);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          kind: string;
          hostname?: string;
          platform?: string;
          browserLabel?: string;
          reqId?: string;
          ok?: boolean;
          data?: unknown;
          error?: string;
          sessionId?: string;
          event?: {
            type: string;
            data?: string;
            meta?: BrowserSessionInfo;
            payload?: unknown;
          };
        };

        if (msg.kind === 'hello') {
          if (msg.hostname) agent.hostname = msg.hostname;
          if (msg.platform) agent.platform = msg.platform;
          if (msg.browserLabel) agent.browserLabel = msg.browserLabel;
          return;
        }

        if (msg.kind === 'rpc:res' && msg.reqId) {
          const pending = agent.pending.get(msg.reqId);
          if (!pending) return;
          clearTimeout(pending.timer);
          agent.pending.delete(msg.reqId);
          if (msg.ok) {
            pending.resolve(msg.data);
          } else {
            pending.reject(new Error(msg.error || 'Laptop agent command failed.'));
          }
          return;
        }

        if (msg.kind === 'event' && msg.sessionId && msg.event) {
          const link = this.agentSessions.get(msg.sessionId);
          if (!link) return;
          if (msg.event.type === 'frame' && msg.event.data) {
            link.latestFrame = msg.event.data;
          }
          if (msg.event.meta) {
            link.lastMeta = msg.event.meta;
          }
          const serialized = JSON.stringify(msg.event);
          for (const client of link.wsClients) {
            if (client.readyState === WebSocket.OPEN) {
              client.send(serialized);
            }
          }
        }
      } catch {
        // ignore malformed agent messages
      }
    });

    ws.on('close', () => {
      if (this.agents.get(token)?.ws === ws) {
        this.agents.delete(token);
      }
      for (const [, p] of agent.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('Laptop network agent disconnected.'));
      }
      agent.pending.clear();
      for (const sid of agent.sessionIds) {
        const link = this.agentSessions.get(sid);
        if (link) {
          for (const client of link.wsClients) {
            if (client.readyState === WebSocket.OPEN) {
              client.send(
                JSON.stringify({
                  type: 'error',
                  message: 'Laptop network agent disconnected.',
                })
              );
              client.close();
            }
          }
          this.agentSessions.delete(sid);
        }
      }
    });
  }

  private callAgent<T>(
    token: string,
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 45_000
  ): Promise<T> {
    const agent = this.agents.get(token);
    if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
      throw new Error(
        'Laptop Network Agent is not connected. Start pagecraft-agent.mjs on your laptop first.'
      );
    }

    const reqId = `rpc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        agent.pending.delete(reqId);
        reject(new Error(`Laptop agent timed out during ${method}.`));
      }, timeoutMs);

      agent.pending.set(reqId, {
        resolve: (d) => resolve(d as T),
        reject,
        timer,
      });

      agent.ws.send(JSON.stringify({ kind: 'rpc:req', reqId, method, params }));
    });
  }

  async createSession(token: string, url: string): Promise<BrowserSessionInfo> {
    const info = await this.callAgent<BrowserSessionInfo>(token, 'session:create', { url });
    const agent = this.agents.get(token);
    if (agent) {
      agent.sessionIds.add(info.sessionId);
    }
    this.agentSessions.set(info.sessionId, {
      sessionId: info.sessionId,
      agentToken: token,
      wsClients: new Set(),
      latestFrame: null,
      lastMeta: info,
    });
    return info;
  }

  attachBrowserWebSocket(sessionId: string, ws: WebSocket): boolean {
    const link = this.agentSessions.get(sessionId);
    if (!link) return false;

    link.wsClients.add(ws);
    ws.send(JSON.stringify({ type: 'nav', meta: link.lastMeta }));
    if (link.latestFrame) {
      ws.send(
        JSON.stringify({
          type: 'frame',
          data: link.latestFrame,
          meta: link.lastMeta,
        })
      );
    }

    ws.on('message', (raw) => {
      const agent = this.agents.get(link.agentToken);
      if (!agent || agent.ws.readyState !== WebSocket.OPEN) return;
      try {
        const payload = JSON.parse(raw.toString()) as Record<string, unknown>;
        agent.ws.send(JSON.stringify({ kind: 'input', sessionId, payload }));
      } catch {
        // ignore
      }
    });

    ws.on('close', () => {
      link.wsClients.delete(ws);
    });

    return true;
  }

  async navigate(
    sessionId: string,
    action: 'goto' | 'back' | 'forward' | 'reload',
    url?: string
  ): Promise<BrowserSessionInfo> {
    const link = this.agentSessions.get(sessionId);
    if (!link) throw new Error('Agent session not found.');
    const info = await this.callAgent<BrowserSessionInfo>(link.agentToken, 'session:navigate', {
      sessionId,
      action,
      url,
    });
    link.lastMeta = info;
    return info;
  }

  private buildCapturedScreen(raw: {
    extraction: RawPageExtraction;
    thumbnailDataUrl?: string;
  }): CapturedScreen {
    const normalized = normalizeRawExtraction(raw.extraction);
    const { moduleName, className, routePath } = inferModuleAndClass(
      normalized.url,
      normalized.title
    );
    return {
      id: `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      url: normalized.url,
      routePath,
      title: normalized.title,
      moduleName,
      className,
      capturedAt: new Date().toISOString(),
      thumbnailDataUrl: raw.thumbnailDataUrl,
      elements: normalized.elements,
    };
  }

  async captureCurrentPage(sessionId: string): Promise<CapturedScreen> {
    const link = this.agentSessions.get(sessionId);
    if (!link) throw new Error('Agent session not found.');
    const res = await this.callAgent<{
      extraction: RawPageExtraction;
      thumbnailDataUrl?: string;
    }>(link.agentToken, 'session:capture', { sessionId });
    return this.buildCapturedScreen(res);
  }

  async crawlAuthenticatedRoutes(sessionId: string, maxPages: number): Promise<CapturedScreen[]> {
    const link = this.agentSessions.get(sessionId);
    if (!link) throw new Error('Agent session not found.');
    const res = await this.callAgent<{
      captures: Array<{ extraction: RawPageExtraction; thumbnailDataUrl?: string }>;
    }>(
      link.agentToken,
      'session:crawl',
      { sessionId, maxPages },
      180_000
    );
    return (res.captures || []).map((c) => this.buildCapturedScreen(c));
  }

  stopCrawl(sessionId: string): void {
    const link = this.agentSessions.get(sessionId);
    if (!link) return;
    const agent = this.agents.get(link.agentToken);
    if (agent && agent.ws.readyState === WebSocket.OPEN) {
      agent.ws.send(
        JSON.stringify({
          kind: 'rpc:req',
          reqId: `stop_${Date.now()}`,
          method: 'session:crawl:stop',
          params: { sessionId },
        })
      );
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    const link = this.agentSessions.get(sessionId);
    if (!link) return;
    this.agentSessions.delete(sessionId);

    for (const client of link.wsClients) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    link.wsClients.clear();

    const agent = this.agents.get(link.agentToken);
    if (agent) {
      agent.sessionIds.delete(sessionId);
      if (agent.ws.readyState === WebSocket.OPEN) {
        await this.callAgent(link.agentToken, 'session:close', { sessionId }, 5000).catch(
          () => {}
        );
      }
    }
  }
}

export const agentRelay = new AgentRelayManager();

export function generateAgentScript(_wsOrigin: string, _token: string): string {
  const serializedExtract = JSON.stringify(BROWSER_EXTRACT_SCRIPT);

  return `#!/usr/bin/env node
// PageCraft Laptop Network Agent (Local Loopback Server on 127.0.0.1:43123)
// Runs Chrome/Edge locally on your laptop so PageCraft inherits your VPN, DNS, /etc/hosts, and corporate certs.
// Setup: npm install playwright-core ws  (or npm install playwright ws)
// Run:   node pagecraft-agent.mjs

import http from 'node:http';
import os from 'node:os';
import { WebSocketServer } from 'ws';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  ({ chromium } = await import('playwright-core'));
}

const PORT = Number(process.env.PAGECRAFT_AGENT_PORT || 43123);
const EXTRACT_SCRIPT = ${serializedExtract};
const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;

const sessions = new Map();

async function launchLocalBrowser() {
  const opts = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  };
  const customExe =
    process.env.PAGECRAFT_CHROME_PATH || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (customExe) {
    try {
      const browser = await chromium.launch({ ...opts, executablePath: customExe });
      return { browser, label: 'Custom Chromium' };
    } catch {
      // fall through to standard channels
    }
  }
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      const browser = await chromium.launch(channel ? { ...opts, channel } : opts);
      return { browser, label: channel ? 'Local ' + channel : 'Local Chromium' };
    } catch {
      // try next browser channel
    }
  }
  throw new Error(
    'No local browser found. Install Google Chrome/Edge or run: npx playwright install chromium'
  );
}

function buildInfo(s) {
  return {
    sessionId: s.id,
    currentUrl: s.currentUrl,
    pageTitle: s.pageTitle,
    canGoBack: s.historyIndex > 0,
    canGoForward: s.historyIndex < s.historyStack.length - 1,
    viewportWidth: VIEWPORT_WIDTH,
    viewportHeight: VIEWPORT_HEIGHT,
  };
}

function broadcast(s, event) {
  const msg = JSON.stringify(event);
  for (const ws of s.wsClients) {
    if (ws.readyState === 1) ws.send(msg);
  }
}

let loggedFirstBrowserHit = false;

function setCors(res, req) {
  const origin = req && req.headers && req.headers.origin ? req.headers.origin : '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  const reqHeaders =
    req && req.headers && req.headers['access-control-request-headers']
      ? req.headers['access-control-request-headers']
      : 'Content-Type';
  res.setHeader('Access-Control-Allow-Headers', reqHeaders);
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res, status, data, req) {
  if (req) setCors(res, req);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function validateUrl(raw) {
  const trimmed = String(raw || '').trim();
  const withProto = /^https?:\\/\\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
  const parsed = new URL(withProto);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  return parsed.toString();
}

const server = http.createServer(async (req, res) => {
  setCors(res, req);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1:' + PORT);
  const path = reqUrl.pathname;

  try {
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><body style="font-family:system-ui;padding:32px;color:#0f172a"><h2>PageCraft Laptop Agent is running</h2><p>Listening on <code>http://127.0.0.1:' +
          PORT +
          '</code>. Return to your PageCraft full browser tab to launch sessions using your laptop VPN &amp; DNS.</p></body></html>'
      );
      return;
    }

    if (req.method === 'GET' && path === '/health') {
      if (!loggedFirstBrowserHit) {
        loggedFirstBrowserHit = true;
        console.log('[PageCraft Agent] Connected to PageCraft browser UI!');
      }
      sendJson(
        res,
        200,
        {
          connected: true,
          agentVersion: 2,
          hostname: os.hostname(),
          platform: process.platform,
          browserLabel: 'Laptop Chrome/Edge',
        },
        req
      );
      return;
    }

    if (req.method === 'POST' && path === '/sessions') {
      const body = await readBody(req);
      const targetUrl = validateUrl(body.url);
      const { browser } = await launchLocalBrowser();
      const context = await browser.newContext({
        viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
        ignoreHTTPSErrors: true,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      const cdp = await context.newCDPSession(page);
      const id = 'local_sess_' + Date.now().toString(36);
      const s = {
        id,
        browser,
        context,
        page,
        cdp,
        wsClients: new Set(),
        latestFrame: null,
        currentUrl: targetUrl,
        pageTitle: 'Loading...',
        historyStack: [targetUrl],
        historyIndex: 0,
        isCrawling: false,
        abortCrawl: false,
        autoCapture: false,
        isAutoCapturing: false,
        lastCapturedFingerprint: '',
        autoCaptureTimer: null,
      };
      sessions.set(id, s);

      context.on('page', async (newPage) => {
        if (newPage === s.page) return;
        try {
          await newPage.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
          const popupUrl = newPage.url();
          await newPage.close().catch(() => {});
          if (popupUrl && popupUrl !== 'about:blank') {
            await s.page.goto(popupUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
          }
        } catch {}
      });

      cdp.on('Page.screencastFrame', async ({ data, sessionId: frameSeq }) => {
        s.latestFrame = data;
        try { await cdp.send('Page.screencastFrameAck', { sessionId: frameSeq }); } catch {}
        broadcast(s, { type: 'frame', data, meta: buildInfo(s) });
      });

      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 75,
        maxWidth: VIEWPORT_WIDTH,
        maxHeight: VIEWPORT_HEIGHT,
        everyNthFrame: 1,
      });

      page.on('framenavigated', async (frame) => {
        if (frame !== page.mainFrame()) return;
        const u = frame.url();
        s.currentUrl = u;
        if (s.historyStack[s.historyIndex] !== u) {
          s.historyStack = s.historyStack.slice(0, s.historyIndex + 1);
          s.historyStack.push(u);
          s.historyIndex = s.historyStack.length - 1;
        }
        try { s.pageTitle = await page.title(); } catch {}
        broadcast(s, { type: 'nav', meta: buildInfo(s) });
        scheduleAutoCapture(s, 950);
      });

      page.on('load', async () => {
        try {
          s.currentUrl = page.url();
          s.pageTitle = await page.title();
          broadcast(s, { type: 'nav', meta: buildInfo(s) });
          scheduleAutoCapture(s, 850);
        } catch {}
      });

      try {
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        s.currentUrl = page.url();
        s.pageTitle = (await page.title()) || s.currentUrl;
      } catch (err) {
        sessions.delete(id);
        await context.close().catch(() => {});
        await browser.close().catch(() => {});
        throw err;
      }

      sendJson(res, 200, buildInfo(s));
      return;
    }

    const navMatch = path.match(/^\\/sessions\\/([^/]+)\\/navigate$/);
    if (req.method === 'POST' && navMatch) {
      const s = sessions.get(navMatch[1]);
      if (!s) return sendJson(res, 404, { error: 'Session not found.' });
      const body = await readBody(req);
      if (body.action === 'goto' && body.url) {
        await s.page.goto(validateUrl(body.url), { waitUntil: 'domcontentloaded', timeout: 25000 });
      } else if (body.action === 'back' && s.historyIndex > 0) {
        s.historyIndex -= 1;
        await s.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
      } else if (body.action === 'forward' && s.historyIndex < s.historyStack.length - 1) {
        s.historyIndex += 1;
        await s.page.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {});
      } else if (body.action === 'reload') {
        await s.page.reload({ waitUntil: 'domcontentloaded' });
      }
      s.currentUrl = s.page.url();
      s.pageTitle = (await s.page.title()) || s.currentUrl;
      const info = buildInfo(s);
      broadcast(s, { type: 'nav', meta: info });
      return sendJson(res, 200, info);
    }

    const capMatch = path.match(/^\\/sessions\\/([^/]+)\\/capture$/);
    if (req.method === 'POST' && capMatch) {
      const s = sessions.get(capMatch[1]);
      if (!s) return sendJson(res, 404, { error: 'Session not found.' });
      const cap = await captureCurrent(s);
      return sendJson(res, 200, cap);
    }

    const crawlMatch = path.match(/^\\/sessions\\/([^/]+)\\/crawl$/);
    if (req.method === 'POST' && crawlMatch) {
      const s = sessions.get(crawlMatch[1]);
      if (!s) return sendJson(res, 404, { error: 'Session not found.' });
      if (s.isCrawling) return sendJson(res, 409, { error: 'Crawl already in progress.' });
      const body = await readBody(req);
      s.isCrawling = true;
      s.abortCrawl = false;
      const limit = Math.max(1, Math.min(12, Number(body.maxPages || 6)));
      const startUrl = s.page.url();
      const origin = new URL(startUrl).origin;
      const visitedUrls = new Set();
      const seenFingerprints = new Set();
      const queue = [startUrl];
      const captures = [];
      try {
        // Phase 1: Crawl reachable URL routes (including #hash and ?query routes)
        while (queue.length > 0 && captures.length < limit && !s.abortCrawl) {
          const nextUrl = queue.shift();
          const norm = normalizeCrawlUrl(nextUrl);
          if (visitedUrls.has(norm)) continue;
          visitedUrls.add(norm);
          broadcast(s, {
            type: 'crawl:progress',
            payload: {
              status: 'running',
              visitedCount: captures.length,
              maxPages: limit,
              currentUrl: nextUrl,
              discoveredQueue: queue.length,
            },
          });
          try {
            if (normalizeCrawlUrl(s.page.url()) !== norm) {
              await s.page.goto(nextUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
              await s.page.waitForLoadState('networkidle', { timeout: 2200 }).catch(() => {});
              await s.page.waitForTimeout(450);
            }
            const fp = await getPageFingerprint(s.page);
            if (!fp || !seenFingerprints.has(fp)) {
              if (fp) seenFingerprints.add(fp);
              const cap = await captureCurrent(s);
              captures.push(cap);
              broadcast(s, { type: 'crawl:screen', extraction: cap.extraction, thumbnailDataUrl: cap.thumbnailDataUrl });
              broadcast(s, {
                type: 'crawl:progress',
                payload: {
                  status: 'running',
                  visitedCount: captures.length,
                  maxPages: limit,
                  currentUrl: s.page.url(),
                  discoveredQueue: queue.length,
                },
              });
            }
            const links = await collectSameOriginLinks(s.page, origin);
            for (const link of links) {
              const nl = normalizeCrawlUrl(link);
              if (!visitedUrls.has(nl) && !queue.some((q) => normalizeCrawlUrl(q) === nl)) {
                queue.push(link);
              }
            }
          } catch {}
        }

        // Phase 2: SPA interactive nav-item click crawl if URL links did not fill the limit
        if (captures.length < limit && !s.abortCrawl) {
          if (normalizeCrawlUrl(s.page.url()) !== normalizeCrawlUrl(startUrl)) {
            await s.page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
            await s.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
            await s.page.waitForTimeout(450);
          }

          const navCandidates = await s.page.evaluate(() => {
            const items = [];
            const seenLabels = new Set();
            const sel = [
              'nav a', 'nav button', 'aside a', 'aside button',
              '[role="navigation"] a', '[role="navigation"] button',
              '[role="menubar"] [role="menuitem"]', '[role="tablist"] [role="tab"]',
              '[class*="sidebar" i] a', '[class*="sidebar" i] button',
              '[class*="nav" i] a', '[class*="menu" i] a', '[class*="menu" i] button'
            ].join(', ');
            for (const el of document.querySelectorAll(sel)) {
              const rect = el.getBoundingClientRect();
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden' || rect.width < 8 || rect.height < 8) continue;
              if (rect.top < 0 || rect.left < 0 || rect.right > window.innerWidth || rect.bottom > window.innerHeight) continue;
              const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim();
              if (!label || label.length > 50) continue;
              if (/logout|sign[-_ ]?out|log[-_ ]?out|delete|destroy|revoke|close|cancel/i.test(label)) continue;
              const href = (el.getAttribute('href') || '').trim();
              if (href && /^https?:/i.test(href)) {
                try { if (new URL(href, window.location.href).origin !== window.location.origin) continue; } catch {}
              }
              if (seenLabels.has(label)) continue;
              seenLabels.add(label);
              items.push({
                label,
                x: Math.round(rect.left + rect.width / 2),
                y: Math.round(rect.top + rect.height / 2),
              });
            }
            return items.slice(0, 18);
          });

          for (const item of navCandidates) {
            if (captures.length >= limit || s.abortCrawl) break;
            broadcast(s, {
              type: 'crawl:progress',
              payload: {
                status: 'running',
                visitedCount: captures.length,
                maxPages: limit,
                currentUrl: startUrl + ' (' + item.label + ')',
                discoveredQueue: navCandidates.length,
              },
            });
            try {
              await s.page.mouse.click(item.x, item.y);
              await s.page.waitForTimeout(750);
              await s.page.waitForLoadState('networkidle', { timeout: 1800 }).catch(() => {});
              const fp = await getPageFingerprint(s.page);
              if (fp && !seenFingerprints.has(fp)) {
                seenFingerprints.add(fp);
                const cap = await captureCurrent(s);
                captures.push(cap);
                broadcast(s, { type: 'crawl:screen', extraction: cap.extraction, thumbnailDataUrl: cap.thumbnailDataUrl });
                broadcast(s, {
                  type: 'crawl:progress',
                  payload: {
                    status: 'running',
                    visitedCount: captures.length,
                    maxPages: limit,
                    currentUrl: s.page.url(),
                    discoveredQueue: navCandidates.length,
                  },
                });
              }
              if (normalizeCrawlUrl(s.page.url()) !== normalizeCrawlUrl(startUrl)) {
                await s.page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 12000 }).catch(() => {});
                await s.page.waitForTimeout(450);
              }
            } catch {}
          }
        }

        if (s.page.url() !== startUrl) {
          await s.page.goto(startUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
        }
        broadcast(s, {
          type: 'crawl:progress',
          payload: { status: 'completed', visitedCount: captures.length, maxPages: limit, currentUrl: startUrl, discoveredQueue: 0 },
        });
        return sendJson(res, 200, { captures });
      } finally {
        s.isCrawling = false;
        s.abortCrawl = false;
      }
    }

    const stopMatch = path.match(/^\\/sessions\\/([^/]+)\\/crawl\\/stop$/);
    if (req.method === 'POST' && stopMatch) {
      const s = sessions.get(stopMatch[1]);
      if (s) s.abortCrawl = true;
      return sendJson(res, 200, { ok: true });
    }

    const delMatch = path.match(/^\\/sessions\\/([^/]+)$/);
    if (req.method === 'DELETE' && delMatch) {
      const s = sessions.get(delMatch[1]);
      if (s) {
        s.abortCrawl = true;
        s.autoCapture = false;
        if (s.autoCaptureTimer) clearTimeout(s.autoCaptureTimer);
        sessions.delete(delMatch[1]);
        for (const ws of s.wsClients) { try { ws.close(); } catch {} }
        await s.context.close().catch(() => {});
        await s.browser.close().catch(() => {});
      }
      return sendJson(res, 200, { ok: true });
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

async function getPageFingerprint(page) {
  try {
    return await page.evaluate(() => {
      const u = window.location.href;
      const t = (document.title || '').trim();
      const h = (document.querySelector('h1, h2, [role="heading"]')?.textContent || '')
        .replace(/\\s+/g, ' ')
        .trim()
        .slice(0, 80);
      const m = document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]') ? 'modal' : 'page';
      return u + '::' + t + '::' + h + '::' + m;
    });
  } catch {
    return '';
  }
}

async function captureCurrent(s) {
  const fp = await getPageFingerprint(s.page);
  if (fp) s.lastCapturedFingerprint = fp;
  const extraction = await s.page.evaluate(EXTRACT_SCRIPT);
  let thumbnailDataUrl;
  try {
    const buf = await s.page.screenshot({ type: 'jpeg', quality: 50 });
    thumbnailDataUrl = 'data:image/jpeg;base64,' + buf.toString('base64');
  } catch {}
  return { extraction, thumbnailDataUrl };
}

function scheduleAutoCapture(s, delayMs = 950) {
  if (!s.autoCapture || s.isCrawling) return;
  if (s.autoCaptureTimer) clearTimeout(s.autoCaptureTimer);
  s.autoCaptureTimer = setTimeout(async () => {
    if (!sessions.has(s.id) || !s.autoCapture || s.isCrawling || s.isAutoCapturing) return;
    const url = s.page.url();
    if (!url || url === 'about:blank') return;
    const fp = await getPageFingerprint(s.page);
    if (!fp || fp === s.lastCapturedFingerprint) return;
    s.isAutoCapturing = true;
    try {
      const cap = await captureCurrent(s);
      if (cap.extraction && Array.isArray(cap.extraction.elements) && cap.extraction.elements.length > 0) {
        broadcast(s, { type: 'auto:captured', extraction: cap.extraction, thumbnailDataUrl: cap.thumbnailDataUrl });
      }
    } catch {}
    finally {
      s.isAutoCapturing = false;
    }
  }, delayMs);
}

function normalizeCrawlUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const hash = u.hash && u.hash.length > 1 && u.hash !== '#top' ? u.hash : '';
    const pathname = u.pathname.length > 1 ? u.pathname.replace(/\\/+$/, '') : u.pathname;
    return u.origin + pathname + u.search + hash;
  } catch {
    return rawUrl;
  }
}

async function collectSameOriginLinks(page, origin) {
  const rawLinks = await page.evaluate(() => {
    const links = [];
    for (const el of document.querySelectorAll('a[href], [data-href], [routerlink]')) {
      const href = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('routerlink') || '';
      const text = (el.textContent || '').trim();
      const trimmed = href.trim();
      if (!trimmed || trimmed === '#' || trimmed === '#top') continue;
      if (/^(mailto:|tel:|javascript:)/i.test(trimmed)) continue;
      if (/logout|sign[-_ ]?out|log[-_ ]?out|delete|destroy|revoke|remove-account/i.test(trimmed + ' ' + text)) continue;
      try {
        links.push(new URL(trimmed, window.location.href).toString());
      } catch {}
    }
    return Array.from(new Set(links));
  });
  return rawLinks.filter((link) => {
    try { return new URL(link).origin === origin; } catch { return false; }
  });
}

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const reqUrl = new URL(request.url || '/', 'http://127.0.0.1:' + PORT);
  if (reqUrl.pathname !== '/ws/browser') {
    socket.destroy();
    return;
  }
  const sessionId = reqUrl.searchParams.get('sessionId');
  const s = sessionId ? sessions.get(sessionId) : null;
  if (!s) {
    socket.destroy();
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    s.wsClients.add(ws);
    ws.send(JSON.stringify({ type: 'nav', meta: buildInfo(s) }));
    if (s.latestFrame) {
      ws.send(JSON.stringify({ type: 'frame', data: s.latestFrame, meta: buildInfo(s) }));
    }

    ws.on('message', async (raw) => {
      try {
        const p = JSON.parse(raw.toString());
        if (p.type === 'config:autoCapture') {
          s.autoCapture = Boolean(p.enabled);
          if (s.autoCapture && !s.lastCapturedFingerprint) {
            s.lastCapturedFingerprint = await getPageFingerprint(s.page);
          }
          return;
        }
        if (s.isCrawling) return;
        const x = Math.max(0, Math.min(VIEWPORT_WIDTH, Number(p.x ?? 0)));
        const y = Math.max(0, Math.min(VIEWPORT_HEIGHT, Number(p.y ?? 0)));
        if (p.type === 'mouse:click') {
          await s.page.mouse.click(x, y, { button: p.button || 'left' });
          scheduleAutoCapture(s, 1000);
        } else if (p.type === 'mouse:dblclick') {
          await s.page.mouse.dblclick(x, y);
          scheduleAutoCapture(s, 1000);
        } else if (p.type === 'mouse:move') {
          await s.page.mouse.move(x, y);
        } else if (p.type === 'wheel') {
          await s.page.mouse.wheel(Number(p.deltaX ?? 0), Number(p.deltaY ?? 0));
        } else if (p.type === 'key:press' && p.key) {
          await s.page.keyboard.press(p.key);
          if (p.key === 'Enter') scheduleAutoCapture(s, 1000);
        } else if (p.type === 'text:type' && p.text) {
          await s.page.keyboard.insertText(p.text);
        }
      } catch {}
    });

    ws.on('close', () => {
      s.wsClients.delete(ws);
    });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[PageCraft Agent] Listening locally at http://127.0.0.1:' + PORT);
  console.log('[PageCraft Agent] Ready! Return to PageCraft and click Launch Session in Laptop VPN mode.');
});
`;
}
