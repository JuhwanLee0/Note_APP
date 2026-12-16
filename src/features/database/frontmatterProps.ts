export type NoteStatus = '대기' | '진행중' | '완료';

export const NOTE_STATUSES: NoteStatus[] = ['대기', '진행중', '완료'];

export interface FrontmatterProps {
  status: NoteStatus;
  dueDate: string | null;
  assignee: string | null;
  tags: string[];
}

export interface NoteMetadataRecord extends FrontmatterProps {
  noteId: string;
  filePath: string;
  folderPath: string;
  title: string;
  updatedAt: number;
}

export function deriveFolderPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(0, idx) : '';
}

function unquote(val: string): string {
  const t = val.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

function normalizeStatus(raw?: string): NoteStatus {
  const s = raw?.normalize('NFC').trim();
  if (s === '진행중' || s === '완료' || s === '대기') return s;
  return '대기';
}

export function parseFrontmatterProps(markdown: string): FrontmatterProps {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { status: '대기', dueDate: null, assignee: null, tags: [] };
  }

  const lines = match[1].split(/\r?\n/);
  const map = new Map<string, string>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon < 0) continue;
    const key = trimmed.slice(0, colon).trim();
    const val = trimmed.slice(colon + 1).trim();
    map.set(key, val);
  }

  const status = normalizeStatus(map.has('status') ? unquote(map.get('status')!) : undefined);
  const rawDate = map.get('due_date') ?? map.get('date');
  const dueDate = rawDate ? unquote(rawDate).trim() || null : null;
  const rawAssignee = map.get('assignee');
  const assignee = rawAssignee ? unquote(rawAssignee).normalize('NFC').trim() || null : null;

  let tags: string[] = [];
  const rawTags = map.get('tags');
  if (rawTags) {
    const inner = rawTags.trim().replace(/^\[/, '').replace(/\]$/, '');
    tags = inner
      .split(',')
      .map((s) => unquote(s).normalize('NFC').trim())
      .filter(Boolean);
  }

  return { status, dueDate, assignee, tags };
}

export function applyFrontmatterProps(
  markdown: string,
  patch: Partial<FrontmatterProps> & { title?: string }
): string {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const lines = match ? match[1].split(/\r?\n/).filter((l) => l.trim().length > 0) : [];
  const body = match ? match[2] : markdown;

  const setKey = (key: string, value: string | null) => {
    const idx = lines.findIndex((l) => new RegExp(`^\\s*${key}\\s*:`).test(l));
    if (value === null || value.trim() === '') {
      if (idx >= 0) lines.splice(idx, 1);
      return;
    }
    const escaped = value.trim().replace(/"/g, '\\"');
    const rendered = `${key}: "${escaped}"`;
    if (idx >= 0) lines[idx] = rendered;
    else lines.push(rendered);
  };

  if (patch.title !== undefined) setKey('title', patch.title);
  if (patch.status !== undefined) setKey('status', patch.status);
  if (patch.dueDate !== undefined) setKey('due_date', patch.dueDate);
  if (patch.assignee !== undefined) setKey('assignee', patch.assignee);
  if (patch.tags !== undefined) {
    const idx = lines.findIndex((l) => /^\s*tags\s*:/.test(l));
    if (patch.tags.length === 0) {
      if (idx >= 0) lines.splice(idx, 1);
    } else {
      const rendered = `tags: [${patch.tags
        .map((t) => `"${t.trim().replace(/"/g, '\\"')}"`)
        .join(', ')}]`;
      if (idx >= 0) lines[idx] = rendered;
      else lines.push(rendered);
    }
  }

  if (lines.length === 0) return body;
  return `---\n${lines.join('\n')}\n---\n${body}`;
}
