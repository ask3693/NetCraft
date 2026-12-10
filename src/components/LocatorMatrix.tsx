import { AlertTriangle, CheckCircle2, Copy, Search, Table2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatLocatorExpression } from '../shared/pomGenerator.ts';
import type {
  CapturedScreen,
  ExtractedLocator,
  FrameworkTarget,
  LocatorStrategy,
} from '../shared/types.ts';

interface LocatorMatrixProps {
  screen: CapturedScreen | null;
  framework: FrameworkTarget;
  onUpdateElement: (
    screenId: string,
    elementId: string,
    patch: Partial<ExtractedLocator>
  ) => void;
  onSwitchToStudio: () => void;
}

type FilterTab = 'all' | 'inputs' | 'buttons' | 'links';

export function LocatorMatrix({
  screen,
  framework,
  onUpdateElement,
  onSwitchToStudio,
}: LocatorMatrixProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredElements = useMemo(() => {
    if (!screen) return [];
    return screen.elements.filter((el) => {
      if (filter === 'inputs' && !['input', 'select', 'checkbox', 'radio'].includes(el.elementType)) {
        return false;
      }
      if (filter === 'buttons' && el.elementType !== 'button') return false;
      if (filter === 'links' && el.elementType !== 'link') return false;

      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        el.friendlyName.toLowerCase().includes(q) ||
        (el.label || '').toLowerCase().includes(q) ||
        (el.ariaName || '').toLowerCase().includes(q) ||
        (el.testId || '').toLowerCase().includes(q) ||
        el.cssSelector.toLowerCase().includes(q)
      );
    });
  }, [screen, filter, search]);

  if (!screen) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 bg-[#F8FAFC]">
        <div className="max-w-md text-center bg-white border border-slate-200 rounded-xl p-8">
          <Table2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900">No screen selected</h2>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            Capture a page in Browser Studio or pick a Page Object module from the sidebar to
            inspect and customize its extracted semantic locators.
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

  const getAvailableStrategies = (el: ExtractedLocator): LocatorStrategy[] => {
    const opts: LocatorStrategy[] = [];
    if (el.testId) opts.push('testId');
    if (el.ariaRole && el.ariaName) opts.push('role');
    if (el.label) opts.push('label');
    if (el.placeholder) opts.push('placeholder');
    if (el.text) opts.push('text');
    opts.push('css', 'xpath');
    return opts;
  };

  const handleCopyExpr = async (id: string, expr: string) => {
    await navigator.clipboard.writeText(expr);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#F8FAFC] overflow-hidden">
      {/* Toolbar */}
      <div className="bg-white border-b border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 font-mono">
            {screen.className}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {screen.moduleName} · {screen.routePath} · {screen.elements.filter((e) => e.included).length} of {screen.elements.length} included
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'inputs', 'buttons', 'links'] as FilterTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 focus-within:border-[#2563EB] focus-within:bg-white">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter locators..."
              className="text-xs bg-transparent text-slate-800 focus:outline-none w-44"
            />
          </div>
        </div>
      </div>

      {/* High-density Locator Table */}
      <div className="flex-1 overflow-auto p-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3 w-10 text-center">Use</th>
                <th className="py-2.5 px-3 w-48">Property Name</th>
                <th className="py-2.5 px-3 w-36">Kind &amp; Region</th>
                <th className="py-2.5 px-3 w-36">Strategy</th>
                <th className="py-2.5 px-3">Generated Locator</th>
                <th className="py-2.5 px-3 w-28 text-right">Uniqueness</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredElements.map((el) => {
                const expr = formatLocatorExpression(el, framework);
                const strategies = getAvailableStrategies(el);
                const isUnique = el.matchCount === 1;

                return (
                  <tr
                    key={el.id}
                    className={`hover:bg-slate-50/80 transition-colors ${
                      !el.included ? 'opacity-50' : ''
                    }`}
                  >
                    <td className="py-2 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={el.included}
                        onChange={(e) =>
                          onUpdateElement(screen.id, el.id, { included: e.target.checked })
                        }
                        aria-label={`Include ${el.friendlyName}`}
                        className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={el.friendlyName}
                        onChange={(e) =>
                          onUpdateElement(screen.id, el.id, { friendlyName: e.target.value })
                        }
                        aria-label="Property identifier"
                        className="w-full font-mono text-xs font-medium text-slate-900 bg-transparent border border-transparent hover:border-slate-200 focus:border-[#2563EB] focus:bg-white rounded px-1.5 py-1 focus:outline-none"
                      />
                    </td>
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                      {el.elementType} · {el.region}
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={el.activeStrategy}
                        onChange={(e) =>
                          onUpdateElement(screen.id, el.id, {
                            activeStrategy: e.target.value as LocatorStrategy,
                          })
                        }
                        aria-label={`Strategy for ${el.friendlyName}`}
                        className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-[#2563EB]"
                      >
                        {strategies.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-2 max-w-xl">
                        <code className="text-[11px] font-mono text-slate-800 truncate block flex-1">
                          {expr}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyExpr(el.id, expr)}
                          title="Copy locator"
                          className="p-1 text-slate-400 hover:text-slate-700 shrink-0"
                        >
                          {copiedId === el.id ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                      {isUnique ? (
                        <span className="inline-flex items-center gap-1 text-[#16A34A] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />1 match
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#D97706] font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {el.matchCount} matches
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {filteredElements.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                    No locators match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
