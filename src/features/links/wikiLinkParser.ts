import type { NoteDocument } from '../../types';

export interface ParsedWikiLink {
  raw: string;
  targetText: string;
  displayText: string;
  position: number;
}

export interface BacklinkWithContext {
  sourceNoteId: string;
  sourceTitle: string;
  sourceFilePath: string;
  targetText: string;
  position: number;
  snippet: string;
}

const WIKILINK_REGEX = /\[\[([^[\]\n]+?)\]\]/g;

/**
 * Extracts [[Target]] and [[path/Target|Display]] references with exact position.
 * Preserves duplicate references at distinct positions so removing one keeps others intact.
 */
export function extractWikiLinks(markdown: string): ParsedWikiLink[] {
  const results: ParsedWikiLink[] = [];
  WIKILINK_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = WIKILINK_REGEX.exec(markdown)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;

    const pipeIdx = inner.indexOf('|');
    const targetText = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const displayText = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner).trim();

    if (!targetText) continue;

    results.push({
      raw: match[0],
      targetText,
      displayText: displayText || targetText,
      position: match.index,
    });
  }

  return results;
}

export function normalizeTitleKey(value: string): string {
  return value.normalize('NFC').trim().toLowerCase();
}

export function resolveNoteByTarget(
  notes: Pick<NoteDocument, 'id' | 'title' | 'filePath'>[],
  targetText: string
): Pick<NoteDocument, 'id' | 'title' | 'filePath'> | undefined {
  const normalizedTarget = normalizeTitleKey(targetText);
  // Match exact title first, then filePath suffix (e.g. folder/Title)
  return (
    notes.find((n) => normalizeTitleKey(n.title) === normalizedTarget) ??
    notes.find((n) => {
      const noExt = n.filePath.replace(/\.md$/i, '');
      return normalizeTitleKey(noExt) === normalizedTarget;
    })
  );
}

function buildSnippet(content: string, position: number, length: number): string {
  const start = Math.max(0, position - 36);
  const end = Math.min(content.length, position + length + 44);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < content.length ? '…' : '';
  return `${prefix}${content.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

export function computeBacklinks(
  targetNote: Pick<NoteDocument, 'id' | 'title' | 'filePath'>,
  allNotes: NoteDocument[]
): BacklinkWithContext[] {
  const targetTitleKey = normalizeTitleKey(targetNote.title);
  const targetPathKey = normalizeTitleKey(targetNote.filePath.replace(/\.md$/i, ''));
  const backlinks: BacklinkWithContext[] = [];

  for (const note of allNotes) {
    if (note.id === targetNote.id) continue;
    const links = extractWikiLinks(note.content);
    for (const link of links) {
      const linkKey = normalizeTitleKey(link.targetText);
      if (linkKey === targetTitleKey || linkKey === targetPathKey) {
        backlinks.push({
          sourceNoteId: note.id,
          sourceTitle: note.title,
          sourceFilePath: note.filePath,
          targetText: link.targetText,
          position: link.position,
          snippet: buildSnippet(note.content, link.position, link.raw.length),
        });
      }
    }
  }

  return backlinks;
}
