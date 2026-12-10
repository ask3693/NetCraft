import { Check, Copy, Edit3, FileCode2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { CapturedScreen, FrameworkTarget, GeneratedPomFile } from '../shared/types.ts';
import { FRAMEWORK_OPTIONS } from '../shared/types.ts';

interface ModuleExplorerProps {
  file: GeneratedPomFile | null;
  screen: CapturedScreen | null;
  framework: FrameworkTarget;
  onUpdateScreenMeta: (screenId: string, moduleName: string, className: string) => void;
  onOpenLocatorMatrix: () => void;
  onSwitchToStudio: () => void;
}

export function ModuleExplorer({
  file,
  screen,
  framework,
  onUpdateScreenMeta,
  onOpenLocatorMatrix,
  onSwitchToStudio,
}: ModuleExplorerProps) {
  const [copied, setCopied] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [draftModule, setDraftModule] = useState('');
  const [draftClass, setDraftClass] = useState('');

  if (!file) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 bg-[#F8FAFC]">
        <div className="max-w-md text-center bg-white border border-slate-200 rounded-xl p-8">
          <FileCode2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900">
            No Page Object files generated yet
          </h2>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            Launch a remote browser session in Browser Studio and capture at least one screen to
            preview modular Page Object code.
          </p>
          <button
            type="button"
            onClick={onSwitchToStudio}
            className="mt-5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] transition-colors"
          >
            Go to Browser Studio
          </button>
        </div>
      </div>
    );
  }

  const fwLabel = FRAMEWORK_OPTIONS.find((f) => f.id === framework)?.label || framework;
  const lines = file.code.split('\n');

  const handleCopy = async () => {
    await navigator.clipboard.writeText(file.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const startEditing = () => {
    if (!screen) return;
    setDraftModule(screen.moduleName);
    setDraftClass(screen.className);
    setEditingMeta(true);
  };

  const saveMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!screen) return;
    onUpdateScreenMeta(
      screen.id,
      draftModule.trim() || screen.moduleName,
      draftClass.trim() || screen.className
    );
    setEditingMeta(false);
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#F8FAFC] overflow-hidden">
      {/* File Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-semibold text-slate-900 truncate">
              {file.filePath}
            </span>
            {screen && !editingMeta && (
              <button
                type="button"
                onClick={startEditing}
                title="Rename module or class"
                className="p-1 text-slate-400 hover:text-slate-700 rounded transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {fwLabel} · {file.locatorCount} locators
            {screen ? ` · ${screen.routePath}` : ' · Shared base class'}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {screen && (
            <button
              type="button"
              onClick={onOpenLocatorMatrix}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              Edit Locators
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Code'}
          </button>
        </div>
      </div>

      {/* Inline Module / Class Editor */}
      {editingMeta && screen && (
        <form
          onSubmit={saveMeta}
          className="bg-blue-50/70 border-b border-blue-200 px-6 py-3 flex flex-wrap items-center gap-3"
        >
          <label className="text-xs font-medium text-slate-700">
            Module
            <input
              type="text"
              value={draftModule}
              onChange={(e) => setDraftModule(e.target.value)}
              className="ml-2 px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#2563EB]"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Class Name
            <input
              type="text"
              value={draftClass}
              onChange={(e) => setDraftClass(e.target.value)}
              className="ml-2 px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#2563EB]"
            />
          </label>
          <button
            type="submit"
            className="px-3 py-1 text-xs font-medium text-white bg-[#2563EB] rounded-md hover:bg-[#1D4ED8]"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setEditingMeta(false)}
            className="px-3 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Code Viewport + Suggested Methods */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        <div className="bg-[#0F172A] border border-[#1E293B] rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1E293B] flex items-center justify-between text-xs text-slate-400">
            <span className="font-mono">{file.filePath}</span>
            <span className="font-mono tabular-nums">{lines.length} lines</span>
          </div>
          <div className="overflow-x-auto py-4">
            <table className="w-full border-collapse text-xs font-mono leading-relaxed">
              <tbody>
                {lines.map((line, i) => (
                  <tr key={i} className="hover:bg-slate-800/40">
                    <td className="select-none text-right pr-4 pl-4 text-slate-500 w-12 tabular-nums">
                      {i + 1}
                    </td>
                    <td className="pr-6 text-slate-100 whitespace-pre">{line || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {screen && screen.suggestedActions && screen.suggestedActions.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 mb-3">
              <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
              Synthesized E2E Action Methods
            </div>
            <div className="divide-y divide-slate-100">
              {screen.suggestedActions.map((act, idx) => (
                <div key={idx} className="py-2.5 flex items-baseline justify-between gap-4">
                  <div>
                    <span className="font-mono text-xs font-semibold text-[#1D4ED8]">
                      {act.methodName}()
                    </span>
                    <p className="text-xs text-slate-600 mt-0.5">{act.description}</p>
                  </div>
                  <span className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
                    {act.steps.length} {act.steps.length === 1 ? 'step' : 'steps'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
