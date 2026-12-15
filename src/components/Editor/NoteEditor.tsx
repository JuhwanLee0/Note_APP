import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import { Markdown } from 'tiptap-markdown';
import {
  CheckSquare,
  Code,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  List,
  Minus,
  Quote,
  Sparkles,
} from 'lucide-react';
import {
  WikiLinkExtension,
  preprocessWikiLinksForEditor,
} from './WikiLinkExtension';
import { renderTemplate, type NoteTemplate } from '../../features/templates/templateEngine';
import type { NoteDocument } from '../../types';

interface NoteEditorProps {
  note: NoteDocument;
  allNotes: NoteDocument[];
  templates: NoteTemplate[];
  onSaveMarkdown: (markdown: string) => void;
  onClickWikiLink: (targetText: string) => void;
}

interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  keywords: string;
  icon: 'h1' | 'h2' | 'h3' | 'list' | 'todo' | 'quote' | 'code' | 'hr' | 'template';
  template?: NoteTemplate;
  run: () => void;
}

export function NoteEditor({
  note,
  allNotes,
  templates,
  onSaveMarkdown,
  onClickWikiLink,
}: NoteEditorProps) {
  const isComposingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const lastLoadedNoteIdRef = useRef<string | null>(null);

  const [slashMenu, setSlashMenu] = useState<{
    open: boolean;
    query: string;
    from: number;
    to: number;
    selectedIndex: number;
  }>({ open: false, query: '', from: 0, to: 0, selectedIndex: 0 });

  const [wikiMenu, setWikiMenu] = useState<{
    open: boolean;
    query: string;
    from: number;
    to: number;
    selectedIndex: number;
  }>({ open: false, query: '', from: 0, to: 0, selectedIndex: 0 });

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false }),
      Placeholder.configure({
        placeholder: "'/' 로 블록이나 템플릿을 추가하고, '[[' 로 노트를 연결하세요...",
      }),
      Markdown.configure({
        html: true,
        transformPastedText: true,
        transformCopiedText: true,
      }),
      WikiLinkExtension.configure({
        onClickLink: onClickWikiLink,
      }),
    ],
    content: preprocessWikiLinksForEditor(note.content),
    editorProps: {
      attributes: {
        class:
          'prose prose-invert prose-zinc max-w-none focus:outline-none min-h-[60vh] px-1 py-2 text-zinc-100 leading-relaxed',
      },
      handleDOMEvents: {
        compositionstart: () => {
          isComposingRef.current = true;
          return false;
        },
        compositionend: () => {
          isComposingRef.current = false;
          return false;
        },
        click: (_view, event) => {
          const target = event.target as HTMLElement | null;
          const wikiEl = target?.closest?.('[data-wiki-link="true"]') as HTMLElement | null;
          if (wikiEl) {
            const linkTarget = wikiEl.getAttribute('data-target');
            if (linkTarget) {
              event.preventDefault();
              onClickWikiLink(linkTarget);
              return true;
            }
          }
          return false;
        },
      },
      handleKeyDown: (_view, event) => {
        // Prevent Korean IME composition Enter from prematurely confirming menus
        if (event.isComposing || isComposingRef.current) {
          return false;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      // Detect '/' slash trigger and '[[' wikilink trigger around cursor
      const { selection } = ed.state;
      const { $from } = selection;
      const textBefore = $from.parent.textBetween(
        0,
        $from.parentOffset,
        undefined,
        '\ufffc'
      );

      const wikiMatch = textBefore.match(/\[\[([^[\]\n]*)$/);
      if (wikiMatch) {
        const query = wikiMatch[1];
        const from = selection.from - wikiMatch[0].length;
        setWikiMenu((prev) => ({
          open: true,
          query,
          from,
          to: selection.from,
          selectedIndex: prev.open ? prev.selectedIndex : 0,
        }));
        setSlashMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
      } else {
        setWikiMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
      }

      const slashMatch = !wikiMatch ? textBefore.match(/(?:^|\s)\/([^\s/]*)$/) : null;
      if (slashMatch) {
        const query = slashMatch[1];
        const slashTokenLen = query.length + 1;
        const from = selection.from - slashTokenLen;
        setSlashMenu((prev) => ({
          open: true,
          query,
          from,
          to: selection.from,
          selectedIndex: prev.open ? prev.selectedIndex : 0,
        }));
      } else {
        setSlashMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
      }

      // Debounced markdown save
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        const storage = ed.storage as unknown as {
          markdown?: { getMarkdown: () => string };
        };
        const md = storage.markdown?.getMarkdown() ?? ed.getText();
        onSaveMarkdown(md);
      }, 220);
    },
  });

  // Sync editor content when switching to another note
  useEffect(() => {
    if (!editor) return;
    if (lastLoadedNoteIdRef.current !== note.id) {
      lastLoadedNoteIdRef.current = note.id;
      editor.commands.setContent(preprocessWikiLinksForEditor(note.content));
      setSlashMenu((prev) => ({ ...prev, open: false }));
      setWikiMenu((prev) => ({ ...prev, open: false }));
    }
  }, [editor, note.id, note.content]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const slashItems = useMemo<SlashCommandItem[]>(() => {
    if (!editor) return [];
    const base: SlashCommandItem[] = [
      {
        id: 'h1',
        label: '제목 1',
        description: '큰 섹션 제목',
        keywords: 'h1 heading 제목1',
        icon: 'h1',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).setHeading({ level: 1 }).run(),
      },
      {
        id: 'h2',
        label: '제목 2',
        description: '중간 섹션 제목',
        keywords: 'h2 heading 제목2',
        icon: 'h2',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).setHeading({ level: 2 }).run(),
      },
      {
        id: 'h3',
        label: '제목 3',
        description: '작은 소제목',
        keywords: 'h3 heading 제목3',
        icon: 'h3',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).setHeading({ level: 3 }).run(),
      },
      {
        id: 'todo',
        label: '체크리스트',
        description: '할 일 목록 추가',
        keywords: 'todo checklist 체크리스트 할일',
        icon: 'todo',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).toggleTaskList().run(),
      },
      {
        id: 'bullet',
        label: '글머리 목록',
        description: '간단한 목록 만들기',
        keywords: 'bullet list 목록',
        icon: 'list',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).toggleBulletList().run(),
      },
      {
        id: 'quote',
        label: '인용구',
        description: '말씀 구절이나 핵심 문장 강조',
        keywords: 'quote blockquote 인용',
        icon: 'quote',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).toggleBlockquote().run(),
      },
      {
        id: 'code',
        label: '코드 블록',
        description: '고정폭 코드/텍스트 블록',
        keywords: 'code block 코드',
        icon: 'code',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).toggleCodeBlock().run(),
      },
      {
        id: 'hr',
        label: '구분선',
        description: '문단 나누기',
        keywords: 'divider hr 구분선',
        icon: 'hr',
        run: () => editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).setHorizontalRule().run(),
      },
    ];

    const templateItems: SlashCommandItem[] = templates.map((tpl) => ({
      id: `tpl-${tpl.id}`,
      label: `템플릿: ${tpl.name}`,
      description: tpl.description,
      keywords: `템플릿 template ${tpl.name}`,
      icon: 'template',
      template: tpl,
      run: () => {
        const rendered = renderTemplate(tpl.content, {
          title: note.title,
          author: '선교회 멤버',
        });
        editor
          .chain()
          .focus()
          .deleteRange({ from: slashMenu.from, to: slashMenu.to })
          .insertContent(preprocessWikiLinksForEditor(rendered))
          .run();
      },
    }));

    const q = slashMenu.query.trim().toLowerCase();
    const all = [...base, ...templateItems];
    if (!q) return all;
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [editor, note.title, slashMenu.from, slashMenu.query, slashMenu.to, templates]);

  const wikiSuggestions = useMemo(() => {
    const q = wikiMenu.query.normalize('NFC').trim().toLowerCase();
    const filtered = allNotes.filter((n) => {
      if (n.id === note.id) return false;
      if (!q) return true;
      return n.title.normalize('NFC').toLowerCase().includes(q);
    });
    return filtered.slice(0, 7);
  }, [allNotes, note.id, wikiMenu.query]);

  const insertSelectedWikiLink = (targetTitle: string) => {
    if (!editor || !targetTitle.trim()) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: wikiMenu.from, to: wikiMenu.to })
      .insertWikiLink(targetTitle.trim())
      .insertContent(' ')
      .run();
    setWikiMenu((prev) => ({ ...prev, open: false }));
  };

  const renderSlashIcon = (icon: SlashCommandItem['icon']) => {
    switch (icon) {
      case 'h1':
        return <Heading1 className="h-4 w-4 text-zinc-400" />;
      case 'h2':
        return <Heading2 className="h-4 w-4 text-zinc-400" />;
      case 'h3':
        return <Heading3 className="h-4 w-4 text-zinc-400" />;
      case 'todo':
        return <CheckSquare className="h-4 w-4 text-emerald-400" />;
      case 'list':
        return <List className="h-4 w-4 text-zinc-400" />;
      case 'quote':
        return <Quote className="h-4 w-4 text-amber-400" />;
      case 'code':
        return <Code className="h-4 w-4 text-sky-400" />;
      case 'hr':
        return <Minus className="h-4 w-4 text-zinc-400" />;
      case 'template':
        return <Sparkles className="h-4 w-4 text-indigo-400" />;
    }
  };

  return (
    <div className="relative flex-1">
      <EditorContent editor={editor} />

      {slashMenu.open && slashItems.length > 0 && (
        <div className="fixed bottom-8 left-1/2 z-40 w-80 -translate-x-1/2 rounded-xl border border-zinc-700/80 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur">
          <div className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            블록 & 템플릿 삽입
          </div>
          <div className="max-h-64 overflow-y-auto">
            {slashItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  item.run();
                  setSlashMenu((prev) => ({ ...prev, open: false }));
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-zinc-800"
              >
                {renderSlashIcon(item.icon)}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-zinc-100">
                    {item.label}
                  </div>
                  <div className="truncate text-[11px] text-zinc-400">
                    {item.description}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {wikiMenu.open && (
        <div className="fixed bottom-8 left-1/2 z-40 w-80 -translate-x-1/2 rounded-xl border border-indigo-500/40 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur">
          <div className="px-2.5 py-1 text-[11px] font-medium text-indigo-300">
            [[ 위키링크 연결
          </div>
          <div className="max-h-56 overflow-y-auto">
            {wikiSuggestions.map((item) => (
              <button
                key={item.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertSelectedWikiLink(item.title);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-zinc-800"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-zinc-100">
                    {item.title}
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">
                    {item.filePath}
                  </div>
                </div>
              </button>
            ))}
            {wikiMenu.query.trim() &&
              !wikiSuggestions.some(
                (n) =>
                  n.title.normalize('NFC').toLowerCase() ===
                  wikiMenu.query.normalize('NFC').trim().toLowerCase()
              ) && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertSelectedWikiLink(wikiMenu.query.trim());
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-lg border border-dashed border-indigo-500/40 px-2.5 py-2 text-left text-xs text-indigo-300 hover:bg-indigo-500/10"
                >
                  <span>+ 새 링크 만들기: [[{wikiMenu.query.trim()}]]</span>
                </button>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
