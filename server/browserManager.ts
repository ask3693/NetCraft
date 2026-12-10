import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import fs from 'fs';
import path from 'path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright-core';
import { WebSocket } from 'ws';
import type { BrowserSessionInfo, CapturedScreen, CrawlProgressEvent } from '../src/shared/types.ts';
import { extractLocatorsFromPage, inferModuleAndClass } from './locatorExtractor.ts';

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;
const SESSION_IDLE_MS = 15 * 60 * 1000;

interface ManagedSession {
  id: string;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession;
  wsClients: Set<WebSocket>;
  latestFrame: string | null;
  currentUrl: string;
  pageTitle: string;
  historyStack: string[];
  historyIndex: number;
  isCrawling: boolean;
  abortCrawl: boolean;
  autoCapture: boolean;
  isAutoCapturing: boolean;
  lastCapturedFingerprint: string;
  autoCaptureTimer?: NodeJS.Timeout;
  lastActivityAt: number;
}

export interface WsInboundMessage {
  type:
    | 'mouse:click'
    | 'mouse:dblclick'
    | 'mouse:move'
    | 'wheel'
    | 'key:press'
    | 'text:type'
    | 'config:autoCapture';
  x?: number;
  y?: number;
  button?: 'left' | 'right' | 'middle';
  deltaX?: number;
  deltaY?: number;
  key?: string;
  text?: string;
  enabled?: boolean;
}

function findLocalChromiumExecutable(): string | undefined {
  const candidates: string[] = [];

  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    candidates.push(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH);
  }

  const browserRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    '/ms-playwright',
    path.join(os.homedir(), '.cache', 'ms-playwright'),
  ].filter((p): p is string => Boolean(p));

  for (const root of browserRoots) {
    try {
      if (fs.existsSync(root)) {
        const entries = fs.readdirSync(root);
        for (const entry of entries) {
          if (entry.startsWith('chromium_headless_shell')) {
            candidates.push(
              path.join(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
            );
          } else if (entry.startsWith('chromium-')) {
            candidates.push(path.join(root, entry, 'chrome-linux', 'chrome'));
          }
        }
      }
    } catch {
      // ignore scan errors
    }
  }

  candidates.push(
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome'
  );

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) {
      return bin;
    }
  }
  return undefined;
}

interface ChromiumLaunchConfig {
  executablePath?: string;
  args: string[];
  env?: Record<string, string>;
}

let sparticuzConfigPromise: Promise<ChromiumLaunchConfig> | null = null;

function buildCleanProcessEnv(overrides: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      clean[key] = value;
    }
  }
  return { ...clean, ...overrides };
}

function hasSystemSharedLib(candidates: string[]): boolean {
  return candidates.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function ensureBundledSharedLib(
  al2023LibDir: string,
  libName: string,
  systemCandidates: string[]
): void {
  const targetPath = path.join(al2023LibDir, libName);
  if (fs.existsSync(targetPath) || hasSystemSharedLib(systemCandidates)) {
    return;
  }
  const serverDir = path.dirname(fileURLToPath(import.meta.url));
  const archivePath = path.join(serverDir, 'bin', `${libName}.br`);
  if (!fs.existsSync(archivePath)) {
    return;
  }
  fs.mkdirSync(al2023LibDir, { recursive: true });
  const compressed = fs.readFileSync(archivePath);
  const raw = zlib.brotliDecompressSync(compressed);
  fs.writeFileSync(targetPath, raw, { mode: 0o755 });
}

async function resolveChromiumLaunchConfig(): Promise<ChromiumLaunchConfig> {
  const localBin = findLocalChromiumExecutable();
  if (localBin) {
    return {
      executablePath: localBin,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    };
  }

  if (!sparticuzConfigPromise) {
    sparticuzConfigPromise = (async () => {
      const sparticuzModule = await import('@sparticuz/chromium');
      const sparticuz = sparticuzModule.default;
      const { inflate, setupLambdaEnvironment } = sparticuzModule;

      // Disable SwiftShader/WebGL GPU stack so Cloud Run / gVisor containers avoid GPU crashes and high RSS
      sparticuz.setGraphicsMode = false;

      const tmpDir = os.tmpdir();
      const al2023Dir = path.join(tmpDir, 'al2023');
      const al2023LibDir = path.join(al2023Dir, 'lib');
      const nsprLibPath = path.join(al2023LibDir, 'libnspr4.so');

      // @sparticuz/chromium only auto-inflates al2023.tar.br on AWS/Vercel runtimes.
      // Minimal containers like Cloud Run also lack libnspr4.so/libnss3.so, so always inflate it when present.
      if (!fs.existsSync(nsprLibPath)) {
        const entryPath = fileURLToPath(import.meta.resolve('@sparticuz/chromium'));
        const binDir = path.resolve(path.dirname(entryPath), '..', 'bin');
        const al2023Archive = path.join(binDir, 'al2023.tar.br');
        if (fs.existsSync(al2023Archive)) {
          if (fs.existsSync(al2023Dir)) {
            fs.rmSync(al2023Dir, { recursive: true, force: true });
          }
          await inflate(al2023Archive);
        }
      }

      // libsoftokn3.so inside al2023.tar.br depends on libsqlite3.so.0, and NSS loads libnssckbi.so for root CAs.
      // Minimal Node Cloud Run containers omit libsqlite3-0 / libnss3, which causes NSS_Init to abort with SIGTRAP on HTTPS.
      ensureBundledSharedLib(al2023LibDir, 'libsqlite3.so.0', [
        '/usr/lib/x86_64-linux-gnu/libsqlite3.so.0',
        '/lib/x86_64-linux-gnu/libsqlite3.so.0',
        '/usr/lib64/libsqlite3.so.0',
      ]);
      ensureBundledSharedLib(al2023LibDir, 'libnssckbi.so', [
        '/usr/lib/x86_64-linux-gnu/libnssckbi.so',
        '/lib/x86_64-linux-gnu/libnssckbi.so',
        '/usr/lib/x86_64-linux-gnu/nss/libnssckbi.so',
        '/usr/lib64/libnssckbi.so',
      ]);

      if (fs.existsSync(al2023LibDir)) {
        setupLambdaEnvironment(al2023LibDir);
      }

      const executablePath = await sparticuz.executablePath();
      const existingLd = process.env.LD_LIBRARY_PATH
        ? process.env.LD_LIBRARY_PATH.split(':').filter(Boolean)
        : [];
      const ldLibraryPath = Array.from(
        new Set([al2023LibDir, tmpDir, ...existingLd].filter((dir) => fs.existsSync(dir)))
      ).join(':');
      const fontConfigPath = process.env.FONTCONFIG_PATH || path.join(tmpDir, 'fonts');
      const xdgDataHome = path.join(tmpDir, '.local', 'share');
      const xdgConfigHome = path.join(tmpDir, '.config');
      const xdgCacheHome = path.join(tmpDir, '.cache');
      fs.mkdirSync(path.join(xdgDataHome, 'pki', 'nssdb'), { recursive: true });
      fs.mkdirSync(xdgConfigHome, { recursive: true });
      fs.mkdirSync(xdgCacheHome, { recursive: true });

      const filteredArgs = (sparticuz.args || []).filter((a) => !a.startsWith('--headless'));
      return {
        executablePath,
        args: Array.from(
          new Set([
            ...filteredArgs,
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--renderer-process-limit=2',
            '--js-flags=--max-old-space-size=256',
          ])
        ),
        env: buildCleanProcessEnv({
          LD_LIBRARY_PATH: ldLibraryPath,
          FONTCONFIG_PATH: fontConfigPath,
          HOME: tmpDir,
          XDG_DATA_HOME: xdgDataHome,
          XDG_CONFIG_HOME: xdgConfigHome,
          XDG_CACHE_HOME: xdgCacheHome,
        }),
      };
    })();
  }

  try {
    return await sparticuzConfigPromise;
  } catch (err) {
    sparticuzConfigPromise = null;
    console.warn('[PageCraft] @sparticuz/chromium fallback failed:', err);
    return {
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    };
  }
}

export function validateTargetUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProtocol);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  return parsed.toString();
}

class BrowserSessionManager {
  private sessions = new Map<string, ManagedSession>();
  private cleanupTimer: NodeJS.Timeout;

  constructor() {
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, session] of this.sessions.entries()) {
        if (now - session.lastActivityAt > SESSION_IDLE_MS && session.wsClients.size === 0) {
          void this.closeSession(id);
        }
      }
    }, 60_000);
    this.cleanupTimer.unref();
  }

  private buildSessionInfo(session: ManagedSession): BrowserSessionInfo {
    return {
      sessionId: session.id,
      currentUrl: session.currentUrl,
      pageTitle: session.pageTitle,
      canGoBack: session.historyIndex > 0,
      canGoForward: session.historyIndex < session.historyStack.length - 1,
      viewportWidth: VIEWPORT_WIDTH,
      viewportHeight: VIEWPORT_HEIGHT,
    };
  }

  private broadcast(session: ManagedSession, payload: unknown): void {
    const serialized = JSON.stringify(payload);
    for (const client of session.wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  async createSession(targetUrl: string, proxyUrl?: string): Promise<BrowserSessionInfo> {
    const validatedUrl = validateTargetUrl(targetUrl);
    if (!proxyUrl || !proxyUrl.trim()) {
      const parsedUrl = new URL(validatedUrl);
      const host = parsedUrl.hostname;
      const port = parsedUrl.port ? Number(parsedUrl.port) : parsedUrl.protocol === 'https:' ? 443 : 80;
      if (host !== 'localhost' && host !== '127.0.0.1') {
        try {
          const resolved = await Promise.race([
            dns.lookup(host),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 3000)),
          ]);
          const ip = resolved.address;
          if (/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(ip)) {
            throw new Error('PRIVATE_IP');
          }
          await new Promise<void>((resolve, reject) => {
            const socket = net.createConnection({ host: ip, port });
            socket.setTimeout(4000);
            socket.once('connect', () => {
              socket.destroy();
              resolve();
            });
            socket.once('timeout', () => {
              socket.destroy();
              reject(new Error('TCP_TIMEOUT'));
            });
            socket.once('error', (err) => {
              socket.destroy();
              reject(err);
            });
          });
        } catch {
          const friendly = new Error(
            `Cloud browser cannot reach "${host}" (blocked by firewall or VPN/corporate network). Switch to Laptop VPN mode or use Laptop Capture to connect using your laptop's network.`
          ) as Error & { code?: string };
          friendly.code = 'NETWORK_UNREACHABLE';
          throw friendly;
        }
      }
    }

    const launchConfig = await resolveChromiumLaunchConfig();

    const launchOpts: Parameters<typeof chromium.launch>[0] = {
      executablePath: launchConfig.executablePath,
      headless: true,
      args: launchConfig.args,
      ...(launchConfig.env ? { env: launchConfig.env } : {}),
    };

    if (proxyUrl && proxyUrl.trim()) {
      launchOpts.proxy = { server: proxyUrl.trim() };
    }

    const browser = await chromium.launch(launchOpts);

    const context = await browser.newContext({
      viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
      deviceScaleFactor: 1,
      ignoreHTTPSErrors: true,
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });

    const page = await context.newPage();
    page.setDefaultTimeout(15_000);

    const cdp = await context.newCDPSession(page);
    const sessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

    const managed: ManagedSession = {
      id: sessionId,
      browser,
      context,
      page,
      cdp,
      wsClients: new Set(),
      latestFrame: null,
      currentUrl: validatedUrl,
      pageTitle: 'Loading...',
      historyStack: [validatedUrl],
      historyIndex: 0,
      isCrawling: false,
      abortCrawl: false,
      autoCapture: false,
      isAutoCapturing: false,
      lastCapturedFingerprint: '',
      lastActivityAt: Date.now(),
    };

    this.sessions.set(sessionId, managed);

    // Redirect target="_blank" popups into the main streamed tab
    context.on('page', async (newPage) => {
      if (newPage === managed.page) return;
      try {
        await newPage.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
        const popupUrl = newPage.url();
        await newPage.close().catch(() => {});
        if (popupUrl && popupUrl !== 'about:blank') {
          await managed.page
            .goto(popupUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 })
            .catch(() => {});
        }
      } catch {
        // ignore popup handling errors
      }
    });

    cdp.on('Page.screencastFrame', async ({ data, sessionId: frameSeq }) => {
      managed.latestFrame = data;
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId: frameSeq });
      } catch {
        // ignore if page closed
      }
      this.broadcast(managed, {
        type: 'frame',
        data,
        meta: this.buildSessionInfo(managed),
      });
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
      const newUrl = frame.url();
      managed.currentUrl = newUrl;
      if (managed.historyStack[managed.historyIndex] !== newUrl) {
        managed.historyStack = managed.historyStack.slice(0, managed.historyIndex + 1);
        managed.historyStack.push(newUrl);
        managed.historyIndex = managed.historyStack.length - 1;
      }
      try {
        managed.pageTitle = await page.title();
      } catch {
        // ignore
      }
      this.broadcast(managed, { type: 'nav', meta: this.buildSessionInfo(managed) });
      this.scheduleAutoCapture(managed, 950);
    });

    page.on('load', async () => {
      try {
        managed.currentUrl = page.url();
        managed.pageTitle = await page.title();
        this.broadcast(managed, { type: 'nav', meta: this.buildSessionInfo(managed) });
        this.scheduleAutoCapture(managed, 850);
      } catch {
        // ignore
      }
    });

    let closeDiagnostic = '';
    browser.on('disconnected', () => {
      if (!closeDiagnostic) closeDiagnostic = 'Chromium browser process exited unexpectedly.';
    });
    page.on('crash', () => {
      closeDiagnostic = 'Chromium renderer tab crashed while loading the page.';
    });

    try {
      await page.goto(validatedUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      managed.currentUrl = page.url();
      managed.pageTitle = (await page.title()) || managed.currentUrl;
    } catch (err) {
      await this.closeSession(sessionId);
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (
        /ERR_NAME_NOT_RESOLVED|ENOTFOUND|ERR_CONNECTION_TIMED_OUT|ERR_CONNECTION_REFUSED|ERR_TUNNEL_CONNECTION_FAILED|Timeout 25000ms exceeded/i.test(
          rawMsg
        )
      ) {
        const host = new URL(validatedUrl).hostname;
        const friendly = new Error(
          `Cloud browser cannot reach "${host}" because it runs outside your laptop's VPN/corporate network. Connect the Laptop Network Agent or capture directly from your laptop browser.`
        ) as Error & { code?: string };
        friendly.code = 'NETWORK_UNREACHABLE';
        throw friendly;
      }
      if (/Target page, context or browser has been closed/i.test(rawMsg) && closeDiagnostic) {
        throw new Error(`${closeDiagnostic} (${rawMsg})`);
      }
      throw err;
    }

    return this.buildSessionInfo(managed);
  }

  attachWebSocket(sessionId: string, ws: WebSocket): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    session.lastActivityAt = Date.now();
    session.wsClients.add(ws);

    ws.send(JSON.stringify({ type: 'nav', meta: this.buildSessionInfo(session) }));
    if (session.latestFrame) {
      ws.send(
        JSON.stringify({
          type: 'frame',
          data: session.latestFrame,
          meta: this.buildSessionInfo(session),
        })
      );
    }

    ws.on('message', async (raw) => {
      session.lastActivityAt = Date.now();
      try {
        const msg = JSON.parse(raw.toString()) as WsInboundMessage;
        await this.handleInput(session, msg);
      } catch {
        // ignore malformed WS frames
      }
    });

    ws.on('close', () => {
      session.wsClients.delete(ws);
    });

    return true;
  }

  private async getPageFingerprint(page: Page): Promise<string> {
    try {
      return (await page.evaluate(`(() => {
        const u = window.location.href;
        const t = (document.title || '').trim();
        const h = (document.querySelector('h1, h2, [role="heading"]')?.textContent || '')
          .replace(/\\s+/g, ' ')
          .trim()
          .slice(0, 80);
        const m = document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]') ? 'modal' : 'page';
        return u + '::' + t + '::' + h + '::' + m;
      })()`)) as string;
    } catch {
      return '';
    }
  }

  private scheduleAutoCapture(session: ManagedSession, delayMs = 950): void {
    if (!session.autoCapture || session.isCrawling) return;
    if (session.autoCaptureTimer) clearTimeout(session.autoCaptureTimer);
    session.autoCaptureTimer = setTimeout(async () => {
      if (!this.sessions.has(session.id) || !session.autoCapture || session.isCrawling || session.isAutoCapturing) {
        return;
      }
      const url = session.page.url();
      if (!url || url === 'about:blank') return;
      const fp = await this.getPageFingerprint(session.page);
      if (!fp || fp === session.lastCapturedFingerprint) return;

      session.isAutoCapturing = true;
      try {
        const screen = await this.captureCurrentPage(session.id);
        if (screen.elements.length > 0) {
          this.broadcast(session, { type: 'auto:captured', screen });
        }
      } catch {
        // ignore transient navigation race during auto-capture
      } finally {
        session.isAutoCapturing = false;
      }
    }, delayMs);
  }

  private async handleInput(session: ManagedSession, msg: WsInboundMessage): Promise<void> {
    if (msg.type === 'config:autoCapture') {
      session.autoCapture = Boolean(msg.enabled);
      if (session.autoCapture && !session.lastCapturedFingerprint) {
        session.lastCapturedFingerprint = await this.getPageFingerprint(session.page);
      }
      return;
    }
    if (session.isCrawling) return;
    const { page } = session;
    const x = Math.max(0, Math.min(VIEWPORT_WIDTH, Number(msg.x ?? 0)));
    const y = Math.max(0, Math.min(VIEWPORT_HEIGHT, Number(msg.y ?? 0)));

    switch (msg.type) {
      case 'mouse:click':
        await page.mouse.click(x, y, { button: msg.button || 'left' });
        this.scheduleAutoCapture(session, 1000);
        break;
      case 'mouse:dblclick':
        await page.mouse.dblclick(x, y);
        this.scheduleAutoCapture(session, 1000);
        break;
      case 'mouse:move':
        await page.mouse.move(x, y);
        break;
      case 'wheel':
        await page.mouse.wheel(Number(msg.deltaX ?? 0), Number(msg.deltaY ?? 0));
        break;
      case 'key:press':
        if (msg.key) {
          await page.keyboard.press(msg.key);
          if (msg.key === 'Enter') this.scheduleAutoCapture(session, 1000);
        }
        break;
      case 'text:type':
        if (msg.text) await page.keyboard.insertText(msg.text);
        break;
    }
  }

  async navigate(
    sessionId: string,
    action: 'goto' | 'back' | 'forward' | 'reload',
    url?: string
  ): Promise<BrowserSessionInfo> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Browser session not found or expired.');
    session.lastActivityAt = Date.now();

    if (action === 'goto' && url) {
      const target = validateTargetUrl(url);
      await session.page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    } else if (action === 'back') {
      if (session.historyIndex > 0) {
        session.historyIndex -= 1;
        await session.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
      }
    } else if (action === 'forward') {
      if (session.historyIndex < session.historyStack.length - 1) {
        session.historyIndex += 1;
        await session.page.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {});
      }
    } else if (action === 'reload') {
      await session.page.reload({ waitUntil: 'domcontentloaded' });
    }

    session.currentUrl = session.page.url();
    session.pageTitle = (await session.page.title()) || session.currentUrl;
    const info = this.buildSessionInfo(session);
    this.broadcast(session, { type: 'nav', meta: info });
    return info;
  }

  async captureCurrentPage(sessionId: string): Promise<CapturedScreen> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Browser session not found or expired.');
    session.lastActivityAt = Date.now();

    const fp = await this.getPageFingerprint(session.page);
    if (fp) session.lastCapturedFingerprint = fp;

    const extraction = await extractLocatorsFromPage(session.page);
    let thumbnailDataUrl: string | undefined;
    try {
      const buf = await session.page.screenshot({ type: 'jpeg', quality: 50 });
      thumbnailDataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch {
      // thumbnail is optional
    }

    const { moduleName, className, routePath } = inferModuleAndClass(
      extraction.url,
      extraction.title,
      extraction.headings
    );

    return {
      id: `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      url: extraction.url,
      routePath,
      title: extraction.title,
      moduleName,
      className,
      capturedAt: new Date().toISOString(),
      thumbnailDataUrl,
      elements: extraction.elements,
    };
  }

  private normalizeCrawlUrl(rawUrl: string): string {
    try {
      const u = new URL(rawUrl);
      const hash = u.hash && u.hash.length > 1 && u.hash !== '#top' ? u.hash : '';
      const pathname = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
      return `${u.origin}${pathname}${u.search}${hash}`;
    } catch {
      return rawUrl;
    }
  }

  private async collectSameOriginLinks(page: Page, origin: string): Promise<string[]> {
    const rawLinks = (await page.evaluate(`(() => {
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
    })()`)) as string[];

    return rawLinks.filter((link) => {
      try {
        return new URL(link).origin === origin;
      } catch {
        return false;
      }
    });
  }

  async crawlAuthenticatedRoutes(
    sessionId: string,
    maxPages = 6
  ): Promise<CapturedScreen[]> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Browser session not found or expired.');
    if (session.isCrawling) throw new Error('A crawl is already running for this session.');

    session.isCrawling = true;
    session.abortCrawl = false;
    session.lastActivityAt = Date.now();
    const limit = Math.max(1, Math.min(12, maxPages));
    const startUrl = session.page.url();
    const origin = new URL(startUrl).origin;

    const visitedUrls = new Set<string>();
    const seenFingerprints = new Set<string>();
    const queue: string[] = [startUrl];
    const capturedScreens: CapturedScreen[] = [];

    const emitProgress = (evt: CrawlProgressEvent) => {
      this.broadcast(session, { type: 'crawl:progress', payload: evt });
    };

    try {
      // Phase 1: Crawl reachable URL routes (including #hash and ?query routes)
      while (queue.length > 0 && capturedScreens.length < limit) {
        if (session.abortCrawl || !this.sessions.has(sessionId)) break;
        const nextUrl = queue.shift()!;
        const normalized = this.normalizeCrawlUrl(nextUrl);
        if (visitedUrls.has(normalized)) continue;
        visitedUrls.add(normalized);

        emitProgress({
          status: 'running',
          visitedCount: capturedScreens.length,
          maxPages: limit,
          currentUrl: nextUrl,
          discoveredQueue: queue.length,
        });

        try {
          if (this.normalizeCrawlUrl(session.page.url()) !== normalized) {
            await session.page.goto(nextUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
            await session.page.waitForLoadState('networkidle', { timeout: 2200 }).catch(() => {});
            await session.page.waitForTimeout(450);
          }

          const fp = await this.getPageFingerprint(session.page);
          if (!fp || !seenFingerprints.has(fp)) {
            if (fp) seenFingerprints.add(fp);
            const screen = await this.captureCurrentPage(sessionId);
            capturedScreens.push(screen);
            this.broadcast(session, { type: 'crawl:screen', screen });
            emitProgress({
              status: 'running',
              visitedCount: capturedScreens.length,
              maxPages: limit,
              currentUrl: screen.url,
              discoveredQueue: queue.length,
              capturedScreen: screen,
            });
          }

          const discoveredLinks = await this.collectSameOriginLinks(session.page, origin);
          for (const link of discoveredLinks) {
            const normLink = this.normalizeCrawlUrl(link);
            if (!visitedUrls.has(normLink) && !queue.some((q) => this.normalizeCrawlUrl(q) === normLink)) {
              queue.push(link);
            }
          }
        } catch {
          // continue crawling remaining routes
        }
      }

      // Phase 2: SPA interactive nav-item click crawl if URL links didn't fill the page limit
      if (capturedScreens.length < limit && !session.abortCrawl && this.sessions.has(sessionId)) {
        if (this.normalizeCrawlUrl(session.page.url()) !== this.normalizeCrawlUrl(startUrl)) {
          await session.page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
          await session.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
          await session.page.waitForTimeout(450);
        }

        const navCandidates = (await session.page.evaluate(`(() => {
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
            if (href && /^https?:/i.test(href) && new URL(href, window.location.href).origin !== window.location.origin) continue;
            if (seenLabels.has(label)) continue;
            seenLabels.add(label);
            items.push({
              label,
              x: Math.round(rect.left + rect.width / 2),
              y: Math.round(rect.top + rect.height / 2),
            });
          }
          return items.slice(0, 18);
        })()`)) as Array<{ label: string; x: number; y: number }>;

        for (const item of navCandidates) {
          if (capturedScreens.length >= limit || session.abortCrawl || !this.sessions.has(sessionId)) break;
          emitProgress({
            status: 'running',
            visitedCount: capturedScreens.length,
            maxPages: limit,
            currentUrl: `${startUrl} (${item.label})`,
            discoveredQueue: navCandidates.length,
          });
          try {
            await session.page.mouse.click(item.x, item.y);
            await session.page.waitForTimeout(750);
            await session.page.waitForLoadState('networkidle', { timeout: 1800 }).catch(() => {});

            const fp = await this.getPageFingerprint(session.page);
            if (fp && !seenFingerprints.has(fp)) {
              seenFingerprints.add(fp);
              const screen = await this.captureCurrentPage(sessionId);
              capturedScreens.push(screen);
              this.broadcast(session, { type: 'crawl:screen', screen });
              emitProgress({
                status: 'running',
                visitedCount: capturedScreens.length,
                maxPages: limit,
                currentUrl: screen.url,
                discoveredQueue: navCandidates.length,
                capturedScreen: screen,
              });
            }

            if (this.normalizeCrawlUrl(session.page.url()) !== this.normalizeCrawlUrl(startUrl)) {
              await session.page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {});
              await session.page.waitForTimeout(450);
            }
          } catch {
            // continue with next nav candidate
          }
        }
      }

      // Restore original starting page
      if (session.page.url() !== startUrl) {
        await session.page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      }

      emitProgress({
        status: 'completed',
        visitedCount: capturedScreens.length,
        maxPages: limit,
        currentUrl: startUrl,
        discoveredQueue: 0,
      });

      return capturedScreens;
    } finally {
      session.isCrawling = false;
      session.abortCrawl = false;
    }
  }

  stopCrawl(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.abortCrawl = true;
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.abortCrawl = true;
    session.autoCapture = false;
    if (session.autoCaptureTimer) clearTimeout(session.autoCaptureTimer);
    this.sessions.delete(sessionId);

    for (const ws of session.wsClients) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    session.wsClients.clear();

    try {
      await session.cdp.detach();
    } catch {
      // ignore
    }
    try {
      await session.context.close();
    } catch {
      // ignore
    }
    try {
      await session.browser.close();
    } catch {
      // ignore
    }
  }

  async extractFromHtmlSnapshot(html: string, sourceUrl = 'https://app.local/'): Promise<CapturedScreen> {
    const launchConfig = await resolveChromiumLaunchConfig();
    const browser = await chromium.launch({
      executablePath: launchConfig.executablePath,
      headless: true,
      args: launchConfig.args,
      ...(launchConfig.env ? { env: launchConfig.env } : {}),
    });
    try {
      const context = await browser.newContext({
        viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
        javaScriptEnabled: false,
      });
      const page = await context.newPage();
      const baseTag = `<base href="${sourceUrl.replace(/"/g, '&quot;')}">`;
      const enrichedHtml = /<head[^>]*>/i.test(html)
        ? html.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`)
        : `${baseTag}${html}`;
      await page.setContent(enrichedHtml, { waitUntil: 'domcontentloaded' });
      const extraction = await extractLocatorsFromPage(page);
      const effectiveUrl = sourceUrl.trim() || extraction.url;
      const { moduleName, className, routePath } = inferModuleAndClass(
        effectiveUrl,
        extraction.title,
        extraction.headings
      );

      let thumbnailDataUrl: string | undefined;
      try {
        const buf = await page.screenshot({ type: 'jpeg', quality: 50 });
        thumbnailDataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
      } catch {
        // ignore screenshot errors
      }

      return {
        id: `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        url: effectiveUrl,
        routePath,
        title: extraction.title,
        moduleName,
        className,
        capturedAt: new Date().toISOString(),
        thumbnailDataUrl,
        elements: extraction.elements,
      };
    } finally {
      await browser.close().catch(() => {});
    }
  }
}

export const browserManager = new BrowserSessionManager();
