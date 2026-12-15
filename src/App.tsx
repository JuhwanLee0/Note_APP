import { useState } from 'react';
import { FolderOpen, FilePlus2, Search } from 'lucide-react';

export default function App() {
  const [vaultPath, setVaultPath] = useState<string | null>(null);

  return (
    <div className="flex h-screen w-screen bg-zinc-950 text-zinc-100">
      <aside className="flex w-64 flex-col border-r border-zinc-800 bg-zinc-900/60 p-3">
        <div className="mb-4 flex items-center justify-between">
          <span className="text-sm font-semibold tracking-tight text-zinc-100">
            LinkNote
          </span>
          <button
            type="button"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="새 노트 (Cmd+N)"
          >
            <FilePlus2 className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setVaultPath((prev) => prev)}
          className="mb-3 flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>{vaultPath ?? 'Vault 폴더 선택'}</span>
        </button>

        <div className="flex items-center gap-2 rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-500">
          <Search className="h-3.5 w-3.5" />
          <span>검색 (Cmd+K)</span>
        </div>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <h1 className="text-xl font-semibold text-zinc-200">
          LinkNote · Local-First Workspace
        </h1>
        <p className="mt-2 max-w-md text-sm text-zinc-400">
          로컬 Markdown Vault와 선택적 실시간 동기화 기반이 준비되었습니다.
        </p>
      </main>
    </div>
  );
}
