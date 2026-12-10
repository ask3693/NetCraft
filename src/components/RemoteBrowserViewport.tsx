import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ExternalLink,
  Globe,
  Keyboard,
  Laptop,
  Loader2,
  MousePointerClick,
  Power,
  Radar,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  BrowserSessionInfo,
  CapturedScreen,
  CrawlProgressEvent,
} from '../shared/types.ts';

interface RemoteBrowserViewportProps {
  session: BrowserSessionInfo | null;
  frameDataUrl: string | null;
  streamStatus: 'disconnected' | 'connecting' | 'live' | 'error';
  isLaunching: boolean;
  isCapturing: boolean;
  isCrawling: boolean;
  crawlProgress: CrawlProgressEvent | null;
  recentScreens: CapturedScreen[];
  networkError: string | null;
  agentConnected: boolean;
  agentHostname?: string;
  autoCapture: boolean;
  onToggleAutoCapture: () => void;
  onSendInput: (payload: Record<string, unknown>) => void;
  onNavigate: (action: 'goto' | 'back' | 'forward' | 'reload', url?: string) => void;
  onLaunchUrl: (url: string) => void;
  onCapturePage: () => void;
  onStartCrawl: (maxPages: number) => void;
  onStopCrawl: () => void;
  onStopSession: () => void;
  onInspectScreen: (screenId: string) => void;
  onOpenLaptopBridge: (tab?: 'agent' | 'bookmarklet' | 'import') => void;
}

export function RemoteBrowserViewport({
  session,
  frameDataUrl,
  streamStatus,
  isLaunching,
  isCapturing,
  isCrawling,
  crawlProgress,
  recentScreens,
  networkError,
  agentConnected,
  agentHostname,
  autoCapture,
  onToggleAutoCapture,
  onSendInput,
  onNavigate,
  onLaunchUrl,
  onCapturePage,
  onStartCrawl,
  onStopCrawl,
  onStopSession,
  onInspectScreen,
  onOpenLaptopBridge,
}: RemoteBrowserViewportProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [addressInput, setAddressInput] = useState('');
  const [quickInputText, setQuickInputText] = useState('');
  const [crawlMaxPages, setCrawlMaxPages] = useState(6);
  const [stageFocused, setStageFocused] = useState(false);

  useEffect(() => {
    if (session?.currentUrl) {
      setAddressInput(session.currentUrl);
    }
  }, [session?.currentUrl]);

  const mapPointerCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el || !session) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const x = Math.round(((clientX - rect.left) / rect.width) * session.viewportWidth);
    const y = Math.round(((clientY - rect.top) / rect.height) * session.viewportHeight);
    return {
      x: Math.max(0, Math.min(session.viewportWidth, x)),
      y: Math.max(0, Math.min(session.viewportHeight, y)),
    };
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!session) return;
    stageRef.current?.focus();
    const { x, y } = mapPointerCoords(e.clientX, e.clientY);
    onSendInput({ type: 'mouse:click', x, y, button: 'left' });
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!session) return;
    const { x, y } = mapPointerCoords(e.clientX, e.clientY);
    onSendInput({ type: 'mouse:dblclick', x, y });
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!session) return;
    onSendInput({
      type: 'wheel',
      deltaX: Math.round(e.deltaX),
      deltaY: Math.round(e.deltaY),
    });
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!session) return;
    if (e.metaKey || e.ctrlKey) {
      if (e.key.toLowerCase() === 'v') return; // let onPaste handle clipboard
    }
    e.preventDefault();

    const specialKeys = new Set([
      'Enter',
      'Tab',
      'Backspace',
      'Delete',
      'Escape',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'PageUp',
      'PageDown',
    ]);

    if (specialKeys.has(e.key)) {
      onSendInput({ type: 'key:press', key: e.key });
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      onSendInput({ type: 'text:type', text: e.key });
    }
  };

  const handleStagePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (!session) return;
    const text = e.clipboardData.getData('text');
    if (text) {
      e.preventDefault();
      onSendInput({ type: 'text:type', text });
    }
  };

  const handleQuickTypeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !quickInputText) return;
    onSendInput({ type: 'text:type', text: quickInputText });
    setQuickInputText('');
  };

  if (!session) {
    const sandboxUrl =
      typeof window !== 'undefined' ? `${window.location.origin}/sandbox/login` : '';

    return (
      <div className="flex-1 overflow-y-auto p-8 bg-[#F8FAFC]">
        <div className="max-w-4xl mx-auto">
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-[#2563EB] tracking-tight mb-2">
                Interactive Remote Chromium Workspace
              </p>
              <h1 className="text-2xl font-semibold text-slate-900 tracking-tight [text-wrap:balance]">
                Sign in manually inside a remote browser, then generate modular Page Objects
              </h1>
              <p className="text-sm text-slate-600 mt-3 leading-relaxed">
                Connect any public or login-protected web application without touching its source
                code. Authenticate through SSO or MFA directly in the streamed browser, then capture
                individual screens or auto-crawl reachable routes to extract semantic locators.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-8 pt-6 border-t border-slate-200">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  01. Authenticate Live
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Handle credentials, SSO redirects, and 2FA codes yourself inside the streamed
                  remote Chromium session.
                </p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  02. Capture or Crawl
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Snapshot the current screen or safely crawl authenticated routes while preserving
                  live cookies and session storage.
                </p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  03. Export Modular POMs
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Organize locators by application module using resilient test ID, ARIA role, and
                  label selectors for Playwright or Selenium.
                </p>
              </div>
            </div>

            {networkError && (
              <div className="mt-6 p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2.5">
                <div className="font-semibold">
                  Host unreachable from Cloud Browser
                </div>
                <p className="text-amber-900 leading-relaxed">{networkError}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenLaptopBridge('agent')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors"
                  >
                    <Laptop className="w-3.5 h-3.5" />
                    Connect Laptop Network Agent
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLaptopBridge('bookmarklet')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-amber-300 rounded-md hover:bg-amber-100/60 transition-colors"
                  >
                    Capture from Laptop Browser (No Install)
                  </button>
                </div>
              </div>
            )}

            <div className="mt-8 pt-6 border-t border-slate-200 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenLaptopBridge('agent')}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  agentConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                    : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                <Laptop className="w-3.5 h-3.5" />
                {agentConnected
                  ? `Laptop Network Ready (${agentHostname || 'Local'})`
                  : 'Use Laptop Network / VPN'}
              </button>
              <button
                type="button"
                disabled={isLaunching}
                onClick={() => onLaunchUrl(sandboxUrl)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {isLaunching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                Launch Built-in Auth &amp; MFA Sandbox
              </button>
              <button
                type="button"
                disabled={isLaunching}
                onClick={() => onLaunchUrl('https://the-internet.herokuapp.com/login')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Test on Herokuapp Login Demo
              </button>
            </div>
          </div>

          {recentScreens.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-xs font-semibold text-slate-700">
                  Captured Pages ({recentScreens.length})
                </span>
                <span className="text-xs text-slate-500">
                  Click any captured screen to inspect generated code
                </span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {recentScreens.map((scr) => (
                  <button
                    key={scr.id}
                    type="button"
                    onClick={() => onInspectScreen(scr.id)}
                    className="text-left bg-white border border-slate-200 rounded-lg p-2.5 hover:border-[#2563EB] transition-colors"
                  >
                    {scr.thumbnailDataUrl && (
                      <div className="aspect-[16/10] bg-slate-100 rounded overflow-hidden mb-2 border border-slate-200">
                        <img
                          src={scr.thumbnailDataUrl}
                          alt={scr.className}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="text-xs font-semibold text-slate-900 truncate font-mono">
                      {scr.className}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                      {scr.moduleName} · {scr.elements.filter((e) => e.included).length} locators
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#F8FAFC] overflow-hidden">
      {/* Remote Browser Navigation & Action Strip */}
      <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!session.canGoBack || isCrawling}
            onClick={() => onNavigate('back')}
            title="Back"
            className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-35 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!session.canGoForward || isCrawling}
            onClick={() => onNavigate('forward')}
            title="Forward"
            className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-35 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={isCrawling}
            onClick={() => onNavigate('reload')}
            title="Reload"
            className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-35 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (addressInput.trim()) onNavigate('goto', addressInput.trim());
          }}
          className="flex-1 min-w-[220px] flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 focus-within:border-[#2563EB] focus-within:bg-white transition-colors"
        >
          <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            type="text"
            value={addressInput}
            onChange={(e) => setAddressInput(e.target.value)}
            aria-label="Remote browser URL"
            className="w-full bg-transparent text-xs font-mono text-slate-800 focus:outline-none"
          />
        </form>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isCapturing || isCrawling}
            onClick={onCapturePage}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            {isCapturing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Camera className="w-3.5 h-3.5" />
            )}
            Capture Page
          </button>

          <button
            type="button"
            disabled={isCrawling}
            onClick={onToggleAutoCapture}
            title="Automatically capture new screens when you click or navigate inside the remote browser"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
              autoCapture
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            {autoCapture ? 'Auto-Capture: On' : 'Auto-Capture: Off'}
          </button>

          <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
            <select
              aria-label="Max crawl pages"
              value={crawlMaxPages}
              onChange={(e) => setCrawlMaxPages(Number(e.target.value))}
              disabled={isCrawling}
              className="text-xs font-mono text-slate-700 bg-slate-50 px-2 py-1.5 border-r border-slate-200 focus:outline-none"
            >
              <option value={4}>4 pages</option>
              <option value={6}>6 pages</option>
              <option value={10}>10 pages</option>
            </select>
            {isCrawling ? (
              <button
                type="button"
                onClick={onStopCrawl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop Crawl
              </button>
            ) : (
              <button
                type="button"
                disabled={isCapturing}
                onClick={() => onStartCrawl(crawlMaxPages)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Radar className="w-3.5 h-3.5 text-[#2563EB]" />
                Auto-Crawl Routes
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onStopSession}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Power className="w-3.5 h-3.5" />
            Stop Session
          </button>
        </div>
      </div>

      {/* Crawl progress banner if active */}
      {isCrawling && crawlProgress && (
        <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 flex items-center justify-between text-xs text-blue-900">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
            <span className="font-medium shrink-0">Crawling authenticated routes</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono truncate text-blue-700">{crawlProgress.currentUrl}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0 ml-4">
            <span className="font-mono tabular-nums">
              {crawlProgress.visitedCount} / {crawlProgress.maxPages} captured
            </span>
            <button
              type="button"
              onClick={onStopCrawl}
              className="px-2.5 py-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 transition-colors"
            >
              Stop Crawl
            </button>
          </div>
        </div>
      )}

      {/* Main Stage + Quick Input Helper */}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center gap-3">
        <div className="w-full max-w-[1040px]">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-2 px-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-medium text-slate-700 truncate max-w-[360px]">
                {session.pageTitle || 'Remote Session'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">1280×800</span>
              <span aria-hidden="true">·</span>
              <span>
                {streamStatus === 'live'
                  ? 'Stream active'
                  : streamStatus === 'connecting'
                  ? 'Connecting stream'
                  : 'Stream disconnected'}
              </span>
            </div>
            <span className="text-slate-500">
              {stageFocused
                ? 'Keyboard focus active — type or paste directly'
                : 'Click inside viewport to interact'}
            </span>
          </div>

          {/* Interactive Browser Viewport Canvas */}
          <div
            ref={stageRef}
            tabIndex={0}
            onClick={handleStageClick}
            onDoubleClick={handleStageDoubleClick}
            onWheel={handleStageWheel}
            onKeyDown={handleStageKeyDown}
            onPaste={handleStagePaste}
            onFocus={() => setStageFocused(true)}
            onBlur={() => setStageFocused(false)}
            className={`relative w-full aspect-[16/10] bg-[#0F172A] rounded-lg overflow-hidden border transition-colors cursor-pointer select-none focus:outline-none ${
              stageFocused ? 'border-[#2563EB] ring-2 ring-[#2563EB]/25' : 'border-slate-300'
            }`}
          >
            {frameDataUrl ? (
              <img
                src={frameDataUrl}
                alt="Live remote browser viewport"
                draggable={false}
                className="w-full h-full object-fill pointer-events-none"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 gap-2">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span className="text-xs">Rendering remote browser frame...</span>
              </div>
            )}
          </div>

          {/* Optional direct text / MFA paste bar for mobile or convenience */}
          <form
            onSubmit={handleQuickTypeSubmit}
            className="mt-3 flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2"
          >
            <Keyboard className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={quickInputText}
              onChange={(e) => setQuickInputText(e.target.value)}
              placeholder="Optional: paste MFA code or sensitive text into the currently focused remote field..."
              className="flex-1 text-xs text-slate-800 bg-transparent focus:outline-none"
            />
            <button
              type="submit"
              disabled={!quickInputText}
              className="px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              Send Text
            </button>
          </form>
        </div>

        {/* Captured screens strip */}
        {recentScreens.length > 0 && (
          <div className="w-full max-w-[1040px] mt-1">
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-xs font-semibold text-slate-700">
                Captured Pages ({recentScreens.length})
              </span>
              <span className="text-xs text-slate-500">
                Click any captured screen to inspect generated code
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {recentScreens.map((scr) => (
                <button
                  key={scr.id}
                  type="button"
                  onClick={() => onInspectScreen(scr.id)}
                  className="text-left bg-white border border-slate-200 rounded-lg p-2.5 hover:border-[#2563EB] transition-colors"
                >
                  {scr.thumbnailDataUrl && (
                    <div className="aspect-[16/10] bg-slate-100 rounded overflow-hidden mb-2 border border-slate-200">
                      <img
                        src={scr.thumbnailDataUrl}
                        alt={scr.className}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="text-xs font-semibold text-slate-900 truncate font-mono">
                    {scr.className}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                    {scr.moduleName} · {scr.elements.filter((e) => e.included).length} locators
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
