import { ChevronDown, ChevronRight, FileCode2, Folder, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { CapturedScreen, GeneratedPomFile } from '../shared/types.ts';

interface ModuleSidebarProps {
  screens: CapturedScreen[];
  files: GeneratedPomFile[];
  selectedFilePath: string | null;
  onSelectFile: (filePath: string, screenId?: string) => void;
  onDeleteScreen: (screenId: string) => void;
}

export function ModuleSidebar({
  screens,
  files,
  selectedFilePath,
  onSelectFile,
  onDeleteScreen,
}: ModuleSidebarProps) {
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});

  const toggleModule = (mod: string) => {
    setCollapsedModules((prev) => ({ ...prev, [mod]: !prev[mod] }));
  };

  // Group files by moduleName
  const grouped = new Map<string, GeneratedPomFile[]>();
  for (const file of files) {
    const list = grouped.get(file.moduleName) || [];
    list.push(file);
    grouped.set(file.moduleName, list);
  }

  const totalLocators = screens.reduce(
    (sum, s) => sum + s.elements.filter((e) => e.included).length,
    0
  );

  return (
    <aside className="w-[268px] shrink-0 border-r border-slate-200 bg-white flex flex-col h-full">
      <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-700 tracking-tight">
          Module Tree
        </span>
        <span className="text-xs text-slate-500 font-mono tabular-nums">
          {screens.length} {screens.length === 1 ? 'page' : 'pages'} · {totalLocators} locators
        </span>
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        {files.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-sm font-medium text-slate-700">No modules captured</p>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              Launch a remote browser, sign in if needed, and capture pages to build your Page Object tree.
            </p>
          </div>
        ) : (
          Array.from(grouped.entries()).map(([moduleName, modFiles]) => {
            const isCollapsed = Boolean(collapsedModules[moduleName]);
            return (
              <div key={moduleName} className="mb-1">
                <button
                  type="button"
                  onClick={() => toggleModule(moduleName)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{moduleName}</span>
                  <span className="ml-auto text-[11px] font-mono tabular-nums text-slate-400">
                    {modFiles.length}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="mt-0.5 space-y-0.5">
                    {modFiles.map((file) => {
                      const isSelected = selectedFilePath === file.filePath;
                      const screen = file.screenId
                        ? screens.find((s) => s.id === file.screenId)
                        : undefined;
                      const fileName = file.filePath.split('/').pop() || file.filePath;

                      return (
                        <div
                          key={file.filePath}
                          className={`group flex items-center gap-2 pl-7 pr-2.5 py-1.5 text-xs transition-colors ${
                            isSelected
                              ? 'bg-blue-50/90 text-[#1D4ED8] font-medium'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectFile(file.filePath, file.screenId)}
                            className="flex items-center gap-2 flex-1 min-w-0 text-left"
                          >
                            <FileCode2
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isSelected ? 'text-[#2563EB]' : 'text-slate-400'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono text-[12px]">{fileName}</div>
                              {screen && (
                                <div className="truncate text-[11px] text-slate-400 font-normal tabular-nums">
                                  {file.locatorCount} locators · {screen.routePath}
                                </div>
                              )}
                            </div>
                          </button>

                          {screen && (
                            <button
                              type="button"
                              aria-label={`Remove ${fileName}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteScreen(screen.id);
                              }}
                              className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
