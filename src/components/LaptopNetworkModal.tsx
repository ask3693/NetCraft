import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Loader2,
  Terminal,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CapturedScreen } from '../shared/types.ts';

export interface AgentStatus {
  connected: boolean;
  agentVersion?: number;
  hostname?: string;
  platform?: string;
  browserLabel?: string;
  connectedAt?: string;
}

interface LaptopNetworkModalProps {
  isOpen: boolean;
  initialTab?: 'agent' | 'bookmarklet' | 'import';
  targetUrl: string;
  workspaceToken: string;
  agentStatus: AgentStatus;
  onClose: () => void;
  onCheckConnection: () => Promise<boolean>;
  onScreenImported: (screen: CapturedScreen) => void;
  onLaunchWithAgent: (url: string) => void;
}

export function LaptopNetworkModal({
  isOpen,
  initialTab = 'agent',
  targetUrl,
  workspaceToken,
  agentStatus,
  onClose,
  onCheckConnection,
  onScreenImported,
  onLaunchWithAgent,
}: LaptopNetworkModalProps) {
  const [tab, setTab] = useState<'agent' | 'bookmarklet' | 'import'>(initialTab);
  const [snippetData, setSnippetData] = useState<{
    consoleSnippet: string;
    bookmarklet: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isDownloadingScript, setIsDownloadingScript] = useState(false);
  const [isCopyingScript, setIsCopyingScript] = useState(false);
  const [isCheckingAgent, setIsCheckingAgent] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [importUrl, setImportUrl] = useState(targetUrl || '');
  const [importPayload, setImportPayload] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (targetUrl) setImportUrl(targetUrl);
  }, [targetUrl]);

  useEffect(() => {
    if (!isOpen) return;
    fetch(`/api/capture/snippet?token=${encodeURIComponent(workspaceToken)}`)
      .then((r) => r.json())
      .then((data: { consoleSnippet: string; bookmarklet: string }) => {
        setSnippetData(data);
      })
      .catch(() => {});
  }, [isOpen, workspaceToken]);

  if (!isOpen) return null;

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const fetchAgentScriptText = async (): Promise<string> => {
    const res = await fetch(
      `/api/agent/script?format=json&token=${encodeURIComponent(workspaceToken)}`
    );
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error(
        'Could not fetch agent script cleanly (received non-JSON response). Refresh the page and try again.'
      );
    }
    const data = (await res.json()) as { script?: string };
    if (
      typeof data.script !== 'string' ||
      data.script.trimStart().startsWith('<') ||
      !data.script.includes('PageCraft')
    ) {
      throw new Error('Downloaded script payload was invalid. Refresh the page and try again.');
    }
    return data.script;
  };

  const handleDownloadAgentScript = async () => {
    setAgentError(null);
    setIsDownloadingScript(true);
    try {
      const script = await fetchAgentScriptText();
      const blob = new Blob([script], { type: 'text/javascript;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pagecraft-agent.mjs';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Failed to download agent script.');
    } finally {
      setIsDownloadingScript(false);
    }
  };

  const handleCopyAgentScript = async () => {
    setAgentError(null);
    setIsCopyingScript(true);
    try {
      const script = await fetchAgentScriptText();
      await copyText('agent-script', script);
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Failed to copy agent script.');
    } finally {
      setIsCopyingScript(false);
    }
  };

  const handleManualCheckConnection = async () => {
    setAgentError(null);
    setIsCheckingAgent(true);
    try {
      const ok = await onCheckConnection();
      if (!ok) {
        if (isInIframe) {
          setAgentError(
            'Blocked by preview iframe: Chrome prevents embedded AI Studio iframes from reaching http://127.0.0.1:43123. Click "Open PageCraft in Full Tab" above to connect directly to your running agent.'
          );
        } else {
          setAgentError(
            'Could not reach http://127.0.0.1:43123. Confirm `node pagecraft-agent.mjs` is running, and if Chrome asked to allow "Local network access" for this site, click Allow.'
          );
        }
      }
    } finally {
      setIsCheckingAgent(false);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    setIsImporting(true);
    try {
      const res = await fetch('/api/capture/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: importPayload,
          sourceUrl: importUrl.trim() || targetUrl.trim(),
        }),
      });
      const data = (await res.json()) as { screen?: CapturedScreen; error?: string };
      if (!res.ok || !data.screen) {
        throw new Error(data.error || 'Unable to extract locators from input.');
      }
      onScreenImported(data.screen);
      setImportPayload('');
      onClose();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setIsImporting(false);
    }
  };

  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const fullTabUrl = (() => {
    if (typeof window === 'undefined') return '#';
    const u = new URL(window.location.href);
    if (targetUrl.trim()) {
      u.searchParams.set('url', targetUrl.trim());
    }
    return u.toString();
  })();

  const normalizedOpenUrl =
    targetUrl && /^https?:\/\//i.test(targetUrl.trim())
      ? targetUrl.trim()
      : targetUrl
      ? `https://${targetUrl.trim()}`
      : '';

  const installCmd = 'npm install playwright-core ws';
  const runCmd = 'node pagecraft-agent.mjs';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Laptop Network Connection"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden shadow-lg">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Laptop className="w-4 h-4 text-[#2563EB]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Use Laptop Network &amp; VPN
              </h2>
              <p className="text-xs text-slate-500">
                Access internal hosts, corporate VPNs, and local DNS directly from your laptop
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-1 bg-slate-50/70">
          {(
            [
              { id: 'agent', label: 'Laptop Network Agent' },
              { id: 'bookmarklet', label: 'Browser Snippet (No Install)' },
              { id: 'import', label: 'Paste HTML / JSON' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'border-[#2563EB] text-slate-900 bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-6 max-h-[75vh] overflow-y-auto space-y-5 text-xs text-slate-600">
          {tab === 'agent' && (
            <>
              <div
                className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 ${
                  agentStatus.connected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {agentStatus.connected ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                  ) : (
                    <Terminal className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-xs">
                      {agentStatus.connected
                        ? `Laptop Agent Connected (${agentStatus.hostname || 'Local'})`
                        : 'Waiting for Laptop Network Agent (127.0.0.1:43123)'}
                    </div>
                    <div className="text-[11px] opacity-80 mt-0.5">
                      {agentStatus.connected
                        ? 'Launch Session will now run Chrome/Edge on your laptop using your VPN and DNS.'
                        : 'Run pagecraft-agent.mjs on your laptop to launch local Chrome/Edge with full VPN/DNS access.'}
                    </div>
                  </div>
                </div>
                {agentStatus.connected ? (
                  targetUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        onLaunchWithAgent(targetUrl);
                        onClose();
                      }}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                    >
                      Launch on Laptop
                    </button>
                  ) : null
                ) : (
                  <button
                    type="button"
                    disabled={isCheckingAgent}
                    onClick={() => void handleManualCheckConnection()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isCheckingAgent && <Loader2 className="w-3 h-3 animate-spin" />}
                    Check Connection
                  </button>
                )}
              </div>

              {agentStatus.connected && (agentStatus.agentVersion ?? 1) < 2 && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-xs space-y-1">
                  <div className="font-semibold">
                    Updated pagecraft-agent.mjs available (v2)
                  </div>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    Re-download or copy the script below and restart{' '}
                    <code className="font-mono bg-amber-100 px-1 rounded">
                      node pagecraft-agent.mjs
                    </code>{' '}
                    to enable automatic capture on page clicks and SPA sidebar/hash route
                    auto-crawling.
                  </p>
                </div>
              )}

              {isInIframe && !agentStatus.connected && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 space-y-2.5">
                  <div className="font-semibold text-xs">
                    Embedded preview blocks direct 127.0.0.1 access — open PageCraft in a full tab
                  </div>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    Chrome blocks embedded iframes from connecting to local loopback ports (
                    <code className="font-mono bg-amber-100 px-1 rounded">127.0.0.1:43123</code>
                    ). Open PageCraft in its own browser tab—your running agent will connect
                    automatically (click <strong>Allow</strong> if Chrome asks for local network
                    access).
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={fullTabUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open PageCraft in Full Tab
                    </a>
                    <button
                      type="button"
                      onClick={() => setTab('bookmarklet')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100/60 transition-colors"
                    >
                      Or use Browser Snippet inside this tab
                    </button>
                  </div>
                </div>
              )}

              {agentError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
                  {agentError}
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <div className="font-semibold text-slate-900 mb-1.5">
                    1. Save the Laptop Network Agent script
                  </div>
                  <p className="text-slate-600 mb-2.5">
                    Starts a local loopback bridge at{' '}
                    <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-900">
                      http://127.0.0.1:43123
                    </code>{' '}
                    and launches your laptop&apos;s Chrome or Edge with full VPN, corporate DNS, and
                    internal certificates.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isDownloadingScript}
                      onClick={() => void handleDownloadAgentScript()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      {isDownloadingScript ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Download pagecraft-agent.mjs
                    </button>
                    <button
                      type="button"
                      disabled={isCopyingScript}
                      onClick={() => void handleCopyAgentScript()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 disabled:opacity-50 transition-colors"
                    >
                      {copiedKey === 'agent-script' ? (
                        <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'agent-script' ? 'Script Copied' : 'Copy Script Contents'}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-slate-900 mb-1.5">
                    2. Install &amp; run in that folder (Node.js 18+)
                  </div>
                  <div className="bg-[#0F172A] text-slate-100 rounded-lg p-3 font-mono text-[11px] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span>{installCmd}</span>
                      <button
                        type="button"
                        onClick={() => void copyText('install', installCmd)}
                        className="text-slate-400 hover:text-white p-1"
                        title="Copy install command"
                      >
                        {copiedKey === 'install' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2">
                      <span>{runCmd}</span>
                      <button
                        type="button"
                        onClick={() => void copyText('run', runCmd)}
                        className="text-slate-400 hover:text-white p-1"
                        title="Copy run command"
                      >
                        {copiedKey === 'run' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'bookmarklet' && (
            <div className="space-y-4">
              <p className="leading-relaxed">
                Capture any internal or VPN-protected page directly from your laptop&apos;s own
                Chrome or Edge tab—no Node.js or downloads required.
              </p>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900">
                  Step 1: Open the target site in your laptop browser
                </div>
                {normalizedOpenUrl ? (
                  <a
                    href={normalizedOpenUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#2563EB] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open {normalizedOpenUrl} in new tab
                  </a>
                ) : (
                  <p className="text-slate-500">
                    Open your internal URL in another browser tab and sign in normally.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900">
                  Step 2: Run the PageCraft Capture snippet (Bookmarklet or DevTools Console)
                </div>
                {snippetData && (
                  <>
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={snippetData.bookmarklet}
                        onClick={(e) => e.preventDefault()}
                        draggable
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg cursor-grab active:cursor-grabbing"
                      >
                        PageCraft Capture
                      </a>
                      <span className="text-[11px] text-slate-500">
                        Drag this button to your bookmarks bar, then click it on any page.
                      </span>
                    </div>

                    <div className="pt-2">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-medium text-slate-700">
                          Or paste into DevTools Console (F12 → Console):
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyText('snippet', snippetData.consoleSnippet)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                        >
                          {copiedKey === 'snippet' ? (
                            <Check className="w-3 h-3 text-[#16A34A]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedKey === 'snippet' ? 'Copied' : 'Copy Console Snippet'}
                        </button>
                      </div>
                      <pre className="bg-[#0F172A] text-slate-300 rounded-lg p-3 font-mono text-[11px] overflow-x-auto max-h-28">
                        {snippetData.consoleSnippet}
                      </pre>
                    </div>
                  </>
                )}
                <p className="text-[11px] text-slate-500">
                  Captured screens automatically stream into your PageCraft Module Tree. If your
                  site&apos;s Content-Security-Policy blocks outbound requests, the snippet copies
                  the capture JSON to your clipboard for the Paste HTML / JSON tab.
                </p>
              </div>
            </div>
          )}

          {tab === 'import' && (
            <form onSubmit={handleImportSubmit} className="space-y-4">
              <p className="leading-relaxed">
                If corporate Content-Security-Policy blocks scripts, run{' '}
                <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-900">
                  copy(document.documentElement.outerHTML)
                </code>{' '}
                in DevTools Console on your laptop (or paste JSON from the Browser Snippet) below.
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Page URL (used for module &amp; route naming)
                </label>
                <input
                  type="text"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://mtn-97-rhel85.10pearls.com/dashboard"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Page HTML or Capture JSON
                </label>
                <textarea
                  rows={7}
                  value={importPayload}
                  onChange={(e) => setImportPayload(e.target.value)}
                  placeholder="Paste document.documentElement.outerHTML or PageCraft capture JSON..."
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              {importError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
                  {importError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isImporting || !importPayload.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {isImporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  )}
                  Extract Page Object
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
