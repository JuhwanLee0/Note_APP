/**
 * Browser File System Access API bridge (Chrome / Edge / Arc / Brave).
 * Allows selecting a real macOS/Windows folder (Desktop, Documents, iCloud Drive,
 * Google Drive, OneDrive, etc.) right from the web preview and reading/writing .md files.
 */

interface FsWritableStream {
  write: (data: string | Blob | ArrayBuffer) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<FsWritableStream>;
}

interface FsDirectoryHandle {
  kind: 'directory';
  name: string;
  entries: () => AsyncIterableIterator<[string, FsFileHandle | FsDirectoryHandle]>;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FsDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
  removeEntry: (name: string, options?: { recursive?: boolean }) => Promise<void>;
}

type ShowDirectoryPickerFn = (options?: {
  mode?: 'read' | 'readwrite';
}) => Promise<FsDirectoryHandle>;

const handlesByPath = new Map<string, FsDirectoryHandle>();
let activePathKey: string | null = null;

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: ShowDirectoryPickerFn })
      .showDirectoryPicker === 'function'
  );
}

export async function pickBrowserDirectory(): Promise<string | null> {
  if (!isFileSystemAccessSupported()) return null;
  try {
    const picker = (window as unknown as { showDirectoryPicker: ShowDirectoryPickerFn })
      .showDirectoryPicker;
    const handle = await picker({ mode: 'readwrite' });
    const virtualPath = `로컬 폴더/${handle.name}`;
    handlesByPath.set(virtualPath, handle);
    activePathKey = virtualPath;
    return virtualPath;
  } catch (err) {
    // User canceled the Finder picker (AbortError)
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export function setActiveBrowserDirPath(rootPath: string): boolean {
  if (handlesByPath.has(rootPath)) {
    activePathKey = rootPath;
    return true;
  }
  activePathKey = null;
  return false;
}

export function hasActiveBrowserDir(): boolean {
  return activePathKey !== null && handlesByPath.has(activePathKey);
}

export interface BrowserMdFile {
  filePath: string;
  title: string;
  rawContent: string;
  updatedAt: number;
}

const SKIP_DIRS = new Set(['.git', '.trash', 'node_modules', '.obsidian', 'assets']);

async function walkDirectory(
  dir: FsDirectoryHandle,
  prefix: string,
  out: BrowserMdFile[]
): Promise<void> {
  for await (const [name, entry] of dir.entries()) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (entry.kind === 'directory') {
      await walkDirectory(entry, rel, out);
    } else if (entry.kind === 'file' && name.toLowerCase().endsWith('.md')) {
      try {
        const file = await entry.getFile();
        const rawContent = await file.text();
        const title = name.replace(/\.md$/i, '');
        out.push({
          filePath: rel,
          title,
          rawContent,
          updatedAt: file.lastModified || Date.now(),
        });
      } catch {
        // Skip unreadable files
      }
    }
  }
}

export async function readAllMarkdownFromActiveBrowserDir(): Promise<BrowserMdFile[] | null> {
  if (!activePathKey) return null;
  const root = handlesByPath.get(activePathKey);
  if (!root) return null;
  const files: BrowserMdFile[] = [];
  await walkDirectory(root, '', files);
  return files;
}

async function resolveParentDir(
  root: FsDirectoryHandle,
  relPath: string,
  create: boolean
): Promise<{ dir: FsDirectoryHandle; fileName: string } | null> {
  const parts = relPath.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  const fileName = parts[parts.length - 1];
  let current = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    try {
      current = await current.getDirectoryHandle(parts[i], { create });
    } catch {
      return null;
    }
  }
  return { dir: current, fileName };
}

export async function writeMarkdownToActiveBrowserDir(
  relPath: string,
  content: string
): Promise<boolean> {
  if (!activePathKey) return false;
  const root = handlesByPath.get(activePathKey);
  if (!root) return false;
  try {
    const resolved = await resolveParentDir(root, relPath, true);
    if (!resolved) return false;
    const fileHandle = await resolved.dir.getFileHandle(resolved.fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function deleteMarkdownFromActiveBrowserDir(relPath: string): Promise<boolean> {
  if (!activePathKey) return false;
  const root = handlesByPath.get(activePathKey);
  if (!root) return false;
  try {
    const resolved = await resolveParentDir(root, relPath, false);
    if (!resolved) return false;
    await resolved.dir.removeEntry(resolved.fileName);
    return true;
  } catch {
    return false;
  }
}
