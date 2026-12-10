import {
  CheckCircle2,
  Download,
  Laptop,
  Loader2,
  Play,
  Power,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type AgentStatus, LaptopNetworkModal } from './components/LaptopNetworkModal.tsx';
import { LocatorMatrix } from './components/LocatorMatrix.tsx';
import { ModuleExplorer } from './components/ModuleExplorer.tsx';
import { ModuleSidebar } from './components/ModuleSidebar.tsx';
import { RemoteBrowserViewport } from './components/RemoteBrowserViewport.tsx';
import {
  inferModuleAndClass,
  normalizeRawExtraction,
  type RawPageExtraction,
} from './shared/extractorNormalize.ts';
import { generatePomProject } from './shared/pomGenerator.ts';
import type {
  BrowserSessionInfo,
  CapturedScreen,
  CrawlProgressEvent,
  ExtractedLocator,
  FrameworkTarget,
} from './shared/types.ts';
import { FRAMEWORK_OPTIONS } from './shared/types.ts';
import { downloadPomZip } from './utils/zipExport.ts';

type ActiveView = 'studio' | 'explorer' | 'matrix';

const TOKEN_STORAGE_KEY = 'pagecraft_workspace_token';
const LEGACY_WORKSPACE_STORAGE_KEY = 'pagecraft_workspace_v1';
const LOCAL_AGENT_HTTP = 'http://127.0.0.1:43123';
const LOCAL_AGENT_WS = 'ws://127.0.0.1:43123';

function buildCapturedScreenFromRaw(raw: {
  extraction: RawPageExtraction;
  thumbnailDataUrl?: string;
}): CapturedScreen {
  const normalized = normalizeRawExtraction(raw.extraction);
  const { moduleName, className, routePath } = inferModuleAndClass(
    normalized.url,
    normalized.title,
    normalized.headings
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

function getOrCreateWorkspaceToken(): string {
  try {
    const existing = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (existing) return existing;
    const created = `pc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    localStorage.setItem(TOKEN_STORAGE_KEY, created);
    return created;
  } catch {
    return `pc_${Date.now().toString(36)}`;
  }
}

interface ToastMessage {
  kind: 'info' | 'success' | 'error';
  text: string;
}

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('studio');
  const [framework, setFramework] = useState<FrameworkTarget>('playwright-js');
  const [screens, setScreens] = useState<CapturedScreen[]>([]);

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [selectedScreenId, setSelectedScreenId] = useState<string | null>(null);

  const [targetUrlInput, setTargetUrlInput] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('url');
      return q ? q : '';
    } catch {
      return '';
    }
  });
  const [session, setSession] = useState<BrowserSessionInfo | null>(null);
  const [frameDataUrl, setFrameDataUrl] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<
    'disconnected' | 'connecting' | 'live' | 'error'
  >('disconnected');

  const [isLaunching, setIsLaunching] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isCrawling, setIsCrawling] = useState(false);
  const [isClassifying, setIsClassifying] = useState(false);
  const [crawlProgress, setCrawlProgress] = useState<CrawlProgressEvent | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [workspaceToken] = useState<string>(() => getOrCreateWorkspaceToken());
  const [agentStatus, setAgentStatus] = useState<AgentStatus>({ connected: false });
  const [sessionMode, setSessionMode] = useState<'cloud' | 'agent'>('cloud');
  const [activeSessionOrigin, setActiveSessionOrigin] = useState<'cloud' | 'agent'>('cloud');
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [laptopModalOpen, setLaptopModalOpen] = useState(false);
  const [laptopModalTab, setLaptopModalTab] = useState<'agent' | 'bookmarklet' | 'import'>('agent');
  const [autoCapture, setAutoCapture] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const autoCaptureRef = useRef(autoCapture);
  useEffect(() => {
    autoCaptureRef.current = autoCapture;
  }, [autoCapture]);

  const showToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Ensure each visit starts fresh without restoring previously cached locator files
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_WORKSPACE_STORAGE_KEY);
    } catch {
      // ignore storage access errors
    }
  }, []);

  const generatedFiles = useMemo(
    () => generatePomProject(screens, framework),
    [screens, framework]
  );

  // Keep file/screen selection synchronized when screens or framework change
  useEffect(() => {
    if (generatedFiles.length === 0) {
      setSelectedFilePath(null);
      setSelectedScreenId(null);
      return;
    }

    if (selectedScreenId) {
      const matchByScreen = generatedFiles.find((f) => f.screenId === selectedScreenId);
      if (matchByScreen) {
        setSelectedFilePath(matchByScreen.filePath);
        return;
      }
    }

    if (selectedFilePath && generatedFiles.some((f) => f.filePath === selectedFilePath)) {
      return;
    }

    const firstPage = generatedFiles.find((f) => f.screenId) || generatedFiles[0];
    setSelectedFilePath(firstPage.filePath);
    setSelectedScreenId(firstPage.screenId || null);
  }, [generatedFiles, selectedFilePath, selectedScreenId]);

  const selectedFile = useMemo(
    () => generatedFiles.find((f) => f.filePath === selectedFilePath) || null,
    [generatedFiles, selectedFilePath]
  );

  const selectedScreen = useMemo(() => {
    if (selectedScreenId) {
      return screens.find((s) => s.id === selectedScreenId) || null;
    }
    return screens[0] || null;
  }, [screens, selectedScreenId]);

  const mergeCapturedScreens = useCallback(
    (incoming: CapturedScreen[]) => {
      setScreens((prev) => {
        const next = [...prev];
        for (const item of incoming) {
          const existingIdx = next.findIndex(
            (s) =>
              s.routePath === item.routePath &&
              s.title === item.title &&
              s.className === item.className
          );
          if (existingIdx >= 0) {
            next[existingIdx] = { ...item, id: next[existingIdx].id };
          } else {
            next.push(item);
          }
        }
        return next;
      });
    },
    []
  );

  // Connect WebSocket when session starts
  useEffect(() => {
    if (!session) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setStreamStatus('disconnected');
      setFrameDataUrl(null);
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl =
      activeSessionOrigin === 'agent'
        ? `${LOCAL_AGENT_WS}/ws/browser?sessionId=${encodeURIComponent(session.sessionId)}`
        : `${protocol}//${window.location.host}/ws/browser?sessionId=${encodeURIComponent(
            session.sessionId
          )}`;

    setStreamStatus('connecting');
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setStreamStatus('live');
      if (autoCaptureRef.current) {
        ws.send(JSON.stringify({ type: 'config:autoCapture', enabled: true }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          data?: string;
          meta?: BrowserSessionInfo;
          payload?: CrawlProgressEvent;
          screen?: CapturedScreen;
          extraction?: RawPageExtraction;
          thumbnailDataUrl?: string;
          message?: string;
        };

        if (msg.type === 'frame' && msg.data) {
          setFrameDataUrl(`data:image/jpeg;base64,${msg.data}`);
          if (msg.meta) setSession(msg.meta);
        } else if (msg.type === 'nav' && msg.meta) {
          setSession(msg.meta);
        } else if (msg.type === 'crawl:progress' && msg.payload) {
          setCrawlProgress(msg.payload);
        } else if (msg.type === 'crawl:screen' || msg.type === 'auto:captured') {
          const captured =
            msg.screen ||
            (msg.extraction
              ? buildCapturedScreenFromRaw({
                  extraction: msg.extraction,
                  thumbnailDataUrl: msg.thumbnailDataUrl,
                })
              : null);
          if (captured) {
            mergeCapturedScreens([captured]);
            setSelectedScreenId(captured.id);
            if (msg.type === 'auto:captured') {
              showToast(
                'success',
                `Auto-captured ${captured.className} (${captured.elements.length} locators)`
              );
            }
          }
        } else if (msg.type === 'error' && msg.message) {
          showToast('error', msg.message);
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onerror = () => {
      setStreamStatus('error');
    };

    ws.onclose = () => {
      setStreamStatus('disconnected');
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [session?.sessionId, activeSessionOrigin, mergeCapturedScreens, showToast]);

  const checkAgentHealth = useCallback(async (): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`${LOCAL_AGENT_HTTP}/health`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error('unhealthy');
      const data = (await res.json()) as AgentStatus;
      const isConnected = Boolean(data.connected);
      setAgentStatus((prev) => {
        if (!prev.connected && isConnected) {
          setSessionMode('agent');
          setNetworkError(null);
          if ((data.agentVersion ?? 1) < 2) {
            showToast(
              'info',
              `Connected to Laptop Agent v1 (${data.hostname || 'Local'}). Update pagecraft-agent.mjs via Laptop Capture for SPA Auto-Crawl & Auto-Capture.`
            );
          } else {
            showToast(
              'success',
              `Laptop Network Agent connected (${data.hostname || 'Local'}). Launch Session now uses your laptop VPN & DNS.`
            );
          }
        }
        return data;
      });
      return isConnected;
    } catch {
      setAgentStatus((prev) => (prev.connected ? { connected: false } : prev));
      return false;
    } finally {
      clearTimeout(timer);
    }
  }, [showToast]);

  // Check local Laptop Network Agent on mount and while modal or Laptop VPN mode is active
  useEffect(() => {
    void checkAgentHealth();
  }, [checkAgentHealth]);

  useEffect(() => {
    if (!laptopModalOpen && sessionMode !== 'agent') return;
    const interval = setInterval(() => {
      void checkAgentHealth();
    }, 2500);
    return () => clearInterval(interval);
  }, [laptopModalOpen, sessionMode, checkAgentHealth]);

  // Subscribe to zero-install Laptop Browser ingest channel
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(
      `${protocol}//${window.location.host}/ws/ingest?channelId=${encodeURIComponent(
        workspaceToken
      )}`
    );
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data as string) as {
          type?: string;
          screen?: CapturedScreen;
        };
        if (msg.type === 'capture:ingested' && msg.screen) {
          mergeCapturedScreens([msg.screen]);
          setSelectedScreenId(msg.screen.id);
          showToast(
            'success',
            `Received ${msg.screen.className} (${msg.screen.elements.length} locators) from laptop browser.`
          );
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [workspaceToken, mergeCapturedScreens, showToast]);

  const sendInput = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const handleLaunchSession = async (
    urlOverride?: string,
    modeOverride?: 'cloud' | 'agent'
  ) => {
    const urlToOpen = (urlOverride ?? targetUrlInput).trim();
    if (!urlToOpen) {
      showToast('error', 'Enter a website URL to launch the remote browser.');
      return;
    }

    const effectiveMode =
      modeOverride || (agentStatus.connected && sessionMode === 'agent' ? 'agent' : sessionMode);

    if (effectiveMode === 'agent') {
      const alive = agentStatus.connected || (await checkAgentHealth());
      if (!alive) {
        setLaptopModalTab('agent');
        setLaptopModalOpen(true);
        showToast('info', 'Start the Laptop Network Agent first to use your laptop VPN/DNS.');
        return;
      }
    }

    if (session) {
      const closeBase = activeSessionOrigin === 'agent' ? LOCAL_AGENT_HTTP : '/api';
      await fetch(`${closeBase}/sessions/${session.sessionId}`, { method: 'DELETE' }).catch(
        () => {}
      );
      setSession(null);
    }

    setTargetUrlInput(urlToOpen);
    setNetworkError(null);
    setIsLaunching(true);
    try {
      const endpoint =
        effectiveMode === 'agent' ? `${LOCAL_AGENT_HTTP}/sessions` : '/api/sessions';
      const payload =
        effectiveMode === 'agent'
          ? { url: urlToOpen }
          : { url: urlToOpen, mode: 'cloud' };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as BrowserSessionInfo & {
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        if (data.code === 'NETWORK_UNREACHABLE') {
          setNetworkError(data.error || 'Target host unreachable from cloud browser.');
        }
        throw new Error(data.error || 'Unable to launch remote browser.');
      }
      setActiveSessionOrigin(effectiveMode);
      setAutoCapture(false);
      setSession(data);
      setActiveView('studio');
      showToast(
        'success',
        effectiveMode === 'agent'
          ? 'Laptop browser session launched using your local network & VPN.'
          : 'Remote browser session launched. Sign in and capture screens.'
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Launch failed.');
    } finally {
      setIsLaunching(false);
    }
  };

  const handleCloseSession = async () => {
    if (!session) return;
    const id = session.sessionId;
    const base = activeSessionOrigin === 'agent' ? LOCAL_AGENT_HTTP : '/api';
    setSession(null);
    setAutoCapture(false);
    setIsCrawling(false);
    setIsCapturing(false);
    setCrawlProgress(null);
    await fetch(`${base}/sessions/${id}`, { method: 'DELETE' }).catch(() => {});
    showToast('info', 'Remote browser session stopped.');
  };

  const handleStopCrawl = async () => {
    if (!session) return;
    const base = activeSessionOrigin === 'agent' ? LOCAL_AGENT_HTTP : '/api';
    await fetch(`${base}/sessions/${session.sessionId}/crawl/stop`, { method: 'POST' }).catch(
      () => {}
    );
    showToast('info', 'Stopping route crawl...');
  };

  const handleNavigate = async (
    action: 'goto' | 'back' | 'forward' | 'reload',
    url?: string
  ) => {
    if (!session) return;
    const base = activeSessionOrigin === 'agent' ? LOCAL_AGENT_HTTP : '/api';
    try {
      const res = await fetch(`${base}/sessions/${session.sessionId}/navigate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, url }),
      });
      const data = (await res.json()) as BrowserSessionInfo & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Navigation failed');
      setSession(data);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Navigation failed');
    }
  };

  const handleToggleAutoCapture = useCallback(() => {
    setAutoCapture((prev) => {
      const next = !prev;
      sendInput({ type: 'config:autoCapture', enabled: next });
      showToast(
        'info',
        next
          ? 'Auto-Capture enabled: clicking into new pages will automatically add files to Module Tree.'
          : 'Auto-Capture paused.'
      );
      return next;
    });
  }, [sendInput, showToast]);

  const handleCapturePage = async () => {
    if (!session) return;
    const base = activeSessionOrigin === 'agent' ? LOCAL_AGENT_HTTP : '/api';
    setIsCapturing(true);
    try {
      const res = await fetch(`${base}/sessions/${session.sessionId}/capture`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        screen?: CapturedScreen;
        extraction?: RawPageExtraction;
        thumbnailDataUrl?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to capture screen.');
      }
      const capturedScreen =
        data.screen ||
        (data.extraction
          ? buildCapturedScreenFromRaw({
              extraction: data.extraction,
              thumbnailDataUrl: data.thumbnailDataUrl,
            })
          : null);
      if (!capturedScreen) {
        throw new Error('Failed to capture screen.');
      }
      mergeCapturedScreens([capturedScreen]);
      setSelectedScreenId(capturedScreen.id);
      if (!autoCapture) {
        setAutoCapture(true);
        sendInput({ type: 'config:autoCapture', enabled: true });
        showToast(
          'success',
          `Captured ${capturedScreen.className} (${capturedScreen.elements.length} locators) · Auto-Capture enabled for subsequent pages.`
        );
      } else {
        showToast(
          'success',
          `Captured ${capturedScreen.className} (${capturedScreen.elements.length} semantic locators)`
        );
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Capture failed.');
    } finally {
      setIsCapturing(false);
    }
  };

  const handleStartCrawl = async (maxPages: number) => {
    if (!session) return;
    const base = activeSessionOrigin === 'agent' ? LOCAL_AGENT_HTTP : '/api';
    setIsCrawling(true);
    setCrawlProgress({
      status: 'running',
      visitedCount: 0,
      maxPages,
      currentUrl: session.currentUrl,
      discoveredQueue: 0,
    });
    try {
      const res = await fetch(`${base}/sessions/${session.sessionId}/crawl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxPages }),
      });
      const data = (await res.json()) as {
        screens?: CapturedScreen[];
        captures?: Array<{ extraction: RawPageExtraction; thumbnailDataUrl?: string }>;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Auto-crawl failed.');
      }
      const screensToMerge =
        data.screens ||
        (data.captures ? data.captures.map((c) => buildCapturedScreenFromRaw(c)) : null);
      if (!screensToMerge) {
        throw new Error('Auto-crawl failed.');
      }
      mergeCapturedScreens(screensToMerge);
      if (screensToMerge.length > 0) {
        setSelectedScreenId(screensToMerge[0].id);
      }
      if (screensToMerge.length <= 1) {
        showToast(
          'info',
          `Captured ${screensToMerge.length} page (no additional navigable routes found from this screen).`
        );
      } else {
        showToast('success', `Crawled and extracted ${screensToMerge.length} authenticated pages.`);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Auto-crawl failed.');
    } finally {
      setIsCrawling(false);
      setCrawlProgress(null);
    }
  };

  const handleOrganizeModulesAI = async () => {
    if (screens.length === 0) return;
    setIsClassifying(true);
    try {
      const res = await fetch('/api/modules/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ screens }),
      });
      const data = (await res.json()) as {
        screens?: CapturedScreen[];
        aiPowered?: boolean;
        notice?: string;
        error?: string;
      };
      if (!res.ok || !data.screens) {
        throw new Error(data.error || 'Classification failed.');
      }
      setScreens(data.screens);
      if (data.aiPowered) {
        showToast('success', 'Organized modules and E2E action methods using AI.');
      } else {
        showToast('info', data.notice || 'Applied deterministic module clustering.');
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Module organization failed.');
    } finally {
      setIsClassifying(false);
    }
  };

  const handleUpdateScreenMeta = (
    screenId: string,
    moduleName: string,
    className: string
  ) => {
    setScreens((prev) =>
      prev.map((s) => (s.id === screenId ? { ...s, moduleName, className } : s))
    );
    showToast('success', `Updated module to ${moduleName}/${className}.`);
  };

  const handleUpdateElement = (
    screenId: string,
    elementId: string,
    patch: Partial<ExtractedLocator>
  ) => {
    setScreens((prev) =>
      prev.map((s) =>
        s.id === screenId
          ? {
              ...s,
              elements: s.elements.map((el) =>
                el.id === elementId ? { ...el, ...patch } : el
              ),
            }
          : s
      )
    );
  };

  const handleDeleteScreen = (screenId: string) => {
    setScreens((prev) => prev.filter((s) => s.id !== screenId));
    if (selectedScreenId === screenId) {
      setSelectedScreenId(null);
      setSelectedFilePath(null);
    }
  };

  const handleExportZip = async () => {
    if (generatedFiles.length === 0) {
      showToast('info', 'Capture at least one page before exporting.');
      return;
    }
    await downloadPomZip(generatedFiles, framework);
    showToast('success', `Downloaded pagecraft-${framework}-pom.zip`);
  };

  return (
    <div className="h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A] overflow-hidden">
      {/* Three-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 px-6 h-14 flex items-center justify-between gap-8 shrink-0">
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setActiveView('studio');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          PageCraft
        </a>

        <nav className="flex items-center gap-6 h-full">
          {(
            [
              { id: 'studio', label: 'Browser Studio' },
              { id: 'explorer', label: 'Module Explorer' },
              { id: 'matrix', label: 'Locator Matrix' },
            ] as const
          ).map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#2563EB] text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={generatedFiles.length === 0}
            onClick={handleExportZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export ZIP
          </button>
        </div>
      </header>

      {/* Workspace Control Toolbar */}
      <div className="bg-white border-b border-slate-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleLaunchSession();
          }}
          className="flex items-center gap-2 flex-1 min-w-[280px] max-w-xl"
        >
          <input
            type="text"
            value={targetUrlInput}
            onChange={(e) => setTargetUrlInput(e.target.value)}
            placeholder="https://your-app.example.com/login"
            aria-label="Target website URL"
            className="flex-1 px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
          />
          <div className="flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200 shrink-0">
            <button
              type="button"
              onClick={() => setSessionMode('cloud')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                sessionMode === 'cloud'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cloud
            </button>
            <button
              type="button"
              onClick={() => {
                setSessionMode('agent');
                if (!agentStatus.connected) {
                  setLaptopModalTab('agent');
                  setLaptopModalOpen(true);
                }
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                sessionMode === 'agent'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {agentStatus.connected && (
                <CheckCircle2 className="w-3 h-3 text-[#16A34A]" />
              )}
              Laptop VPN
            </button>
          </div>

          <button
            type="submit"
            disabled={isLaunching}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            {isLaunching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {session ? 'Relaunch' : 'Launch Session'}
          </button>
          {session && (
            <button
              type="button"
              onClick={() => void handleCloseSession()}
              title="Stop remote browser session"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
            >
              <Power className="w-3.5 h-3.5" />
              Stop Session
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setLaptopModalTab(agentStatus.connected ? 'agent' : 'bookmarklet');
              setLaptopModalOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              agentStatus.connected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Laptop className="w-3.5 h-3.5 text-[#2563EB]" />
            {agentStatus.connected
              ? `Laptop: ${agentStatus.hostname || 'Connected'}`
              : 'Laptop Capture'}
          </button>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <span className="whitespace-nowrap">Target Framework</span>
            <select
              value={framework}
              onChange={(e) => setFramework(e.target.value as FrameworkTarget)}
              aria-label="Target automation framework"
              className="text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#2563EB]"
            >
              {FRAMEWORK_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {screens.length > 0 && (
            <>
              <button
                type="button"
                disabled={isClassifying}
                onClick={handleOrganizeModulesAI}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {isClassifying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
                )}
                Organize Modules (AI)
              </button>
              <button
                type="button"
                onClick={() => {
                  setScreens([]);
                  setSelectedFilePath(null);
                  setSelectedScreenId(null);
                  showToast('info', 'Cleared captured workspace.');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-red-600 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <ModuleSidebar
          screens={screens}
          files={generatedFiles}
          selectedFilePath={selectedFilePath}
          onSelectFile={(filePath, screenId) => {
            setSelectedFilePath(filePath);
            if (screenId) setSelectedScreenId(screenId);
            if (activeView === 'studio') {
              setActiveView('explorer');
            }
          }}
          onDeleteScreen={handleDeleteScreen}
        />

        {activeView === 'studio' && (
          <RemoteBrowserViewport
            session={session}
            frameDataUrl={frameDataUrl}
            streamStatus={streamStatus}
            isLaunching={isLaunching}
            isCapturing={isCapturing}
            isCrawling={isCrawling}
            crawlProgress={crawlProgress}
            recentScreens={screens}
            networkError={networkError}
            agentConnected={agentStatus.connected}
            agentHostname={agentStatus.hostname}
            autoCapture={autoCapture}
            onToggleAutoCapture={handleToggleAutoCapture}
            onSendInput={sendInput}
            onNavigate={handleNavigate}
            onLaunchUrl={(u) => void handleLaunchSession(u)}
            onCapturePage={() => void handleCapturePage()}
            onStartCrawl={(max) => void handleStartCrawl(max)}
            onStopCrawl={() => void handleStopCrawl()}
            onStopSession={() => void handleCloseSession()}
            onInspectScreen={(screenId) => {
              setSelectedScreenId(screenId);
              const file = generatedFiles.find((f) => f.screenId === screenId);
              if (file) setSelectedFilePath(file.filePath);
              setActiveView('explorer');
            }}
            onOpenLaptopBridge={(tab = 'agent') => {
              setLaptopModalTab(tab);
              setLaptopModalOpen(true);
            }}
          />
        )}

        {activeView === 'explorer' && (
          <ModuleExplorer
            file={selectedFile}
            screen={selectedScreen}
            framework={framework}
            onUpdateScreenMeta={handleUpdateScreenMeta}
            onOpenLocatorMatrix={() => setActiveView('matrix')}
            onSwitchToStudio={() => setActiveView('studio')}
          />
        )}

        {activeView === 'matrix' && (
          <LocatorMatrix
            screen={selectedScreen}
            framework={framework}
            onUpdateElement={handleUpdateElement}
            onSwitchToStudio={() => setActiveView('studio')}
          />
        )}
      </div>

      <LaptopNetworkModal
        isOpen={laptopModalOpen}
        initialTab={laptopModalTab}
        targetUrl={targetUrlInput}
        workspaceToken={workspaceToken}
        agentStatus={agentStatus}
        onClose={() => setLaptopModalOpen(false)}
        onCheckConnection={checkAgentHealth}
        onScreenImported={(screen) => {
          mergeCapturedScreens([screen]);
          setSelectedScreenId(screen.id);
          showToast(
            'success',
            `Imported ${screen.className} (${screen.elements.length} semantic locators)`
          );
        }}
        onLaunchWithAgent={(url) => void handleLaunchSession(url, 'agent')}
      />

      {/* Non-blocking Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg border text-xs font-medium shadow-sm ${
            toast.kind === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : toast.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-white border-slate-200 text-slate-800'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
