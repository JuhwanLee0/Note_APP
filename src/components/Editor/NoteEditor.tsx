import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import { Markdown } from 'tiptap-markdown';
import {
  Bold,
  CheckSquare,
  Code,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  Minus,
  Paperclip,
  Plus,
  Quote,
  Sparkles,
  Strikethrough,
} from 'lucide-react';
import {
  WikiLinkExtension,
  preprocessWikiLinksForEditor,
} from './WikiLinkExtension';
import { MarkdownImageExtension } from './MarkdownImageExtension';
import { renderTemplate, type NoteTemplate } from '../../features/templates/templateEngine';
import { vaultAdapter } from '../../lib/vaultAdapter';
import { useNoteStore } from '../../stores/noteStore';
import type { NoteDocument } from '../../types';

interface NoteEditorProps {
  note: NoteDocument;
  allNotes: NoteDocument[];
  templates: NoteTemplate[];
  onSaveMarkdown: (markdown: string, noteId: string) => Promise<void> | void;
  onClickWikiLink: (targetText: string) => void;
  onRegisterFlush?: (flusher: (() => Promise<void>) | null) => void;
}

interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  keywords: string;
  icon: 'h1' | 'h2' | 'h3' | 'list' | 'todo' | 'quote' | 'code' | 'hr' | 'template';
  run: () => void;
}

export function NoteEditor({
  note,
  allNotes,
  templates,
  onSaveMarkdown,
  onClickWikiLink,
  onRegisterFlush,
}: NoteEditorProps) {
  const isComposingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const lastLoadedNoteIdRef = useRef<string | null>(null);
  const activeNoteIdRef = useRef<string>(note.id);
  const isHydratingRef = useRef<boolean>(false);
  const pendingSaveRef = useRef<{ noteId: string; markdown: string } | null>(null);
  const inFlightSaveRef = useRef<Promise<void>>(Promise.resolve());
  const onSaveMarkdownRef = useRef(onSaveMarkdown);
  onSaveMarkdownRef.current = onSaveMarkdown;

  const flushPendingSave = useCallback((): Promise<void> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) {
      return inFlightSaveRef.current;
    }
    pendingSaveRef.current = null;
    const nextPromise = inFlightSaveRef.current
      .catch(() => undefined)
      .then(() => Promise.resolve(onSaveMarkdownRef.current(pending.markdown, pending.noteId)));
    inFlightSaveRef.current = nextPromise;
    return nextPromise;
  }, []);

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

  const [selectionBar, setSelectionBar] = useState<{
    visible: boolean;
    top: number;
    left: number;
    selectedText: string;
  }>({ visible: false, top: 0, left: 0, selectedText: '' });

  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Refs for latest menu state inside ProseMirror handleKeyDown
  const menuKeyHandlerRef = useRef<(event: KeyboardEvent) => boolean>(() => false);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false }),
      Placeholder.configure({
        placeholder: "'/' 로 블록·템플릿 추가, '[[' 로 노트 연결, 텍스트 드래그로 빠른 서식...",
      }),
      Markdown.configure({
        html: true,
        transformPastedText: true,
        transformCopiedText: true,
      }),
      MarkdownImageExtension,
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
        if (event.isComposing || isComposingRef.current) {
          return false;
        }
        return menuKeyHandlerRef.current(event);
      },
    },
    onSelectionUpdate: ({ editor: ed }) => {
      const { from, to, empty } = ed.state.selection;
      if (empty || to - from < 1) {
        setSelectionBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const selectedText = ed.state.doc.textBetween(from, to, ' ').trim();
      if (!selectedText) {
        setSelectionBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const startCoords = ed.view.coordsAtPos(from);
      const endCoords = ed.view.coordsAtPos(to);
      const centerX = (startCoords.left + endCoords.right) / 2;
      const topY = Math.max(12, Math.min(startCoords.top, endCoords.top) - 46);
      setSelectionBar({
        visible: true,
        top: topY,
        left: centerX,
        selectedText,
      });
    },
    onUpdate: ({ editor: ed }) => {
      // Issue 09 Fix: Programmatic document hydration must never trigger auto-save.
      if (isHydratingRef.current) return;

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
          selectedIndex: prev.open && prev.query === query ? prev.selectedIndex : 0,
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
          selectedIndex: prev.open && prev.query === query ? prev.selectedIndex : 0,
        }));
      } else {
        setSlashMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
      }

      // Issue 08 Fix: Capture (noteId, markdown) snapshot at edit time so note/view
      // switches never save into the wrong note or lose the final edit.
      const storage = ed.storage as unknown as {
        markdown?: { getMarkdown: () => string };
      };
      const md = storage.markdown?.getMarkdown() ?? ed.getText();
      pendingSaveRef.current = {
        noteId: activeNoteIdRef.current,
        markdown: md,
      };

      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushPendingSave();
      }, 220);
    },
  });

  // Register flush callback with parent (App) and window beforeunload
  useEffect(() => {
    onRegisterFlush?.(flushPendingSave);
    const handleBeforeUnload = () => {
      void flushPendingSave();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      onRegisterFlush?.(null);
    };
  }, [flushPendingSave, onRegisterFlush]);

  // Sync editor when switching notes or when external action (e.g. unlinked mention click) updates content
  useEffect(() => {
    if (!editor) return;
    const storage = editor.storage as unknown as {
      markdown?: { getMarkdown: () => string };
    };
    const currentMd = storage.markdown?.getMarkdown() ?? '';
    if (lastLoadedNoteIdRef.current !== note.id) {
      // Flush any unsaved snapshot belonging to the previous note before switching
      if (pendingSaveRef.current && pendingSaveRef.current.noteId !== note.id) {
        void flushPendingSave();
      }
      lastLoadedNoteIdRef.current = note.id;
      activeNoteIdRef.current = note.id;
      isHydratingRef.current = true;
      try {
        editor.commands.setContent(preprocessWikiLinksForEditor(note.content), {
          emitUpdate: false,
        });
      } finally {
        isHydratingRef.current = false;
      }
      setSlashMenu((prev) => ({ ...prev, open: false }));
      setWikiMenu((prev) => ({ ...prev, open: false }));
      setSelectionBar((prev) => ({ ...prev, visible: false }));
    } else if (!editor.isFocused && currentMd.trim() !== note.content.trim()) {
      isHydratingRef.current = true;
      try {
        editor.commands.setContent(preprocessWikiLinksForEditor(note.content), {
          emitUpdate: false,
        });
      } finally {
        isHydratingRef.current = false;
      }
    }
  }, [editor, flushPendingSave, note.id, note.content]);

  // Issue 08 Fix: Flush pending save on unmount (e.g., switching to Graph/Table/Kanban/Calendar)
  useEffect(() => {
    return () => {
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const slashItems = useMemo<SlashCommandItem[]>(() => {
    if (!editor) return [];
    const range = { from: slashMenu.from, to: slashMenu.to };
    const deleteIfTriggered = () =>
      slashMenu.open
        ? editor.chain().focus().deleteRange(range)
        : editor.chain().focus();

    const base: SlashCommandItem[] = [
      {
        id: 'h1',
        label: '제목 1',
        description: '큰 섹션 제목',
        keywords: 'h1 heading 제목1',
        icon: 'h1',
        run: () => deleteIfTriggered().setHeading({ level: 1 }).run(),
      },
      {
        id: 'h2',
        label: '제목 2',
        description: '중간 섹션 제목',
        keywords: 'h2 heading 제목2',
        icon: 'h2',
        run: () => deleteIfTriggered().setHeading({ level: 2 }).run(),
      },
      {
        id: 'h3',
        label: '제목 3',
        description: '작은 소제목',
        keywords: 'h3 heading 제목3',
        icon: 'h3',
        run: () => deleteIfTriggered().setHeading({ level: 3 }).run(),
      },
      {
        id: 'todo',
        label: '체크리스트',
        description: '할 일 목록 추가',
        keywords: 'todo checklist 체크리스트 할일',
        icon: 'todo',
        run: () => deleteIfTriggered().toggleTaskList().run(),
      },
      {
        id: 'bullet',
        label: '글머리 목록',
        description: '간단한 목록 만들기',
        keywords: 'bullet list 목록',
        icon: 'list',
        run: () => deleteIfTriggered().toggleBulletList().run(),
      },
      {
        id: 'quote',
        label: '인용구',
        description: '말씀 구절이나 핵심 문장 강조',
        keywords: 'quote blockquote 인용',
        icon: 'quote',
        run: () => deleteIfTriggered().toggleBlockquote().run(),
      },
      {
        id: 'code',
        label: '코드 블록',
        description: '고정폭 코드/텍스트 블록',
        keywords: 'code block 코드',
        icon: 'code',
        run: () => deleteIfTriggered().toggleCodeBlock().run(),
      },
      {
        id: 'hr',
        label: '구분선',
        description: '문단 나누기',
        keywords: 'divider hr 구분선',
        icon: 'hr',
        run: () => deleteIfTriggered().setHorizontalRule().run(),
      },
    ];

    const templateItems: SlashCommandItem[] = templates.map((tpl) => ({
      id: `tpl-${tpl.id}`,
      label: `템플릿: ${tpl.name}`,
      description: tpl.description,
      keywords: `템플릿 template ${tpl.name}`,
      icon: 'template',
      run: () => {
        const rendered = renderTemplate(tpl.content, {
          title: note.title,
          author: '선교회 멤버',
        });
        deleteIfTriggered()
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
  }, [editor, note.title, slashMenu.from, slashMenu.open, slashMenu.query, slashMenu.to, templates]);

  const wikiSuggestions = useMemo(() => {
    const q = wikiMenu.query.normalize('NFC').trim().toLowerCase();
    const filtered = allNotes.filter((n) => {
      if (n.id === note.id) return false;
      if (!q) return true;
      return n.title.normalize('NFC').toLowerCase().includes(q);
    });
    return filtered.slice(0, 7);
  }, [allNotes, note.id, wikiMenu.query]);

  const wikiOptions = useMemo(() => {
    const list = wikiSuggestions.map((n) => ({
      key: n.id,
      title: n.title,
      subtitle: n.filePath,
      isNew: false,
    }));
    const q = wikiMenu.query.trim();
    const hasExact = wikiSuggestions.some(
      (n) => n.title.normalize('NFC').toLowerCase() === q.normalize('NFC').toLowerCase()
    );
    if (q && !hasExact) {
      list.push({
        key: '__new__',
        title: q,
        subtitle: '새 노트로 연결 만들기',
        isNew: true,
      });
    }
    return list;
  }, [wikiMenu.query, wikiSuggestions]);

  const insertSelectedWikiLink = useCallback(
    (targetTitle: string) => {
      if (!editor || !targetTitle.trim()) return;
      const chain = wikiMenu.open
        ? editor.chain().focus().deleteRange({ from: wikiMenu.from, to: wikiMenu.to })
        : editor.chain().focus();
      chain.insertWikiLink(targetTitle.trim()).insertContent(' ').run();
      setWikiMenu((prev) => ({ ...prev, open: false }));
    },
    [editor, wikiMenu.from, wikiMenu.open, wikiMenu.to]
  );

  // Wire keyboard navigation (ArrowUp / ArrowDown / Enter / Escape) for active popup menu
  useEffect(() => {
    menuKeyHandlerRef.current = (event: KeyboardEvent) => {
      if (wikiMenu.open && wikiOptions.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setWikiMenu((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % wikiOptions.length,
          }));
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setWikiMenu((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex - 1 + wikiOptions.length) % wikiOptions.length,
          }));
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const picked = wikiOptions[wikiMenu.selectedIndex] ?? wikiOptions[0];
          if (picked) insertSelectedWikiLink(picked.title);
          return true;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setWikiMenu((prev) => ({ ...prev, open: false }));
          return true;
        }
      }

      if (slashMenu.open && slashItems.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSlashMenu((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % slashItems.length,
          }));
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSlashMenu((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex - 1 + slashItems.length) % slashItems.length,
          }));
          return true;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          const picked = slashItems[slashMenu.selectedIndex] ?? slashItems[0];
          if (picked) {
            picked.run();
            setSlashMenu((prev) => ({ ...prev, open: false }));
          }
          return true;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setSlashMenu((prev) => ({ ...prev, open: false }));
          return true;
        }
      }

      return false;
    };
  }, [
    insertSelectedWikiLink,
    slashItems,
    slashMenu.open,
    slashMenu.selectedIndex,
    wikiMenu.open,
    wikiMenu.selectedIndex,
    wikiOptions,
  ]);

  const convertSelectionToWikiLink = () => {
    if (!editor || !selectionBar.selectedText) return;
    const { from, to } = editor.state.selection;
    editor
      .chain()
      .focus()
      .deleteRange({ from, to })
      .insertWikiLink(selectionBar.selectedText)
      .run();
    setSelectionBar((prev) => ({ ...prev, visible: false }));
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

  const handleAttachFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!editor) return;
      for (const file of Array.from(files)) {
        const buffer = await file.arrayBuffer();
        const saved = await vaultAdapter.saveAttachment(
          note.filePath,
          file.name,
          new Uint8Array(buffer),
          useNoteStore.getState().vaultId
        );
        const isImg = saved.mimeType.startsWith('image/');
        const snippet = isImg
          ? `![${file.name}](${saved.markdownLink})`
          : `[📎 ${file.name}](${saved.markdownLink})`;
        editor.chain().focus().insertContent(`${snippet}\n`).run();
        setAttachNotice(
          saved.ocrStatus === 'pending'
            ? `${file.name} 첨부됨 · 백그라운드 OCR 색인 중`
            : `${file.name} 첨부됨 (${saved.relPath})`
        );
      }
    },
    [editor, note.filePath]
  );

  return (
    <div
      className="relative flex flex-1 flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          void handleAttachFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.pdf"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleAttachFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      {/* Notion-style quick action bar */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5 border-b border-zinc-800/70 pb-2.5 text-xs text-zinc-400">
        <button
          type="button"
          onClick={() => {
            if (!editor) return;
            const pos = editor.state.selection.from;
            setSlashMenu({ open: true, query: '', from: pos, to: pos, selectedIndex: 0 });
          }}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 hover:border-zinc-700 hover:text-zinc-200"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>블록 / 템플릿</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (!editor) return;
            const pos = editor.state.selection.from;
            setWikiMenu({ open: true, query: '', from: pos, to: pos, selectedIndex: 0 });
          }}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-indigo-300 hover:border-indigo-500/40 hover:bg-indigo-500/10"
        >
          <Link2 className="h-3.5 w-3.5" />
          <span>노트 연결 ([[)</span>
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleTaskList().run()}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-zinc-900 hover:text-zinc-200"
        >
          <CheckSquare className="h-3.5 w-3.5 text-emerald-400" />
          <span>체크리스트</span>
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-zinc-900 hover:text-zinc-200"
        >
          <Quote className="h-3.5 w-3.5 text-amber-400" />
          <span>인용</span>
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-zinc-900 hover:text-zinc-200"
          title="이미지 또는 PDF 첨부 (드래그 앤 드롭 가능)"
        >
          <Paperclip className="h-3.5 w-3.5 text-sky-400" />
          <span>이미지/PDF</span>
        </button>
        {attachNotice && (
          <span className="ml-auto text-[11px] text-sky-300">{attachNotice}</span>
        )}
      </div>

      <EditorContent editor={editor} />

      {/* Notion-style Selection Floating Toolbar */}
      {selectionBar.visible && editor && (
        <div
          style={{ top: selectionBar.top, left: selectionBar.left }}
          className="fixed z-50 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-zinc-700 bg-zinc-900/95 p-1 shadow-xl backdrop-blur"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBold().run()}
            className={`rounded p-1.5 hover:bg-zinc-800 ${
              editor.isActive('bold') ? 'bg-zinc-800 text-indigo-300' : 'text-zinc-300'
            }`}
            title="굵게"
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleItalic().run()}
            className={`rounded p-1.5 hover:bg-zinc-800 ${
              editor.isActive('italic') ? 'bg-zinc-800 text-indigo-300' : 'text-zinc-300'
            }`}
            title="기울임"
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleStrike().run()}
            className={`rounded p-1.5 hover:bg-zinc-800 ${
              editor.isActive('strike') ? 'bg-zinc-800 text-indigo-300' : 'text-zinc-300'
            }`}
            title="취소선"
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleCode().run()}
            className={`rounded p-1.5 hover:bg-zinc-800 ${
              editor.isActive('code') ? 'bg-zinc-800 text-indigo-300' : 'text-zinc-300'
            }`}
            title="인라인 코드"
          >
            <Code className="h-3.5 w-3.5" />
          </button>
          <div className="mx-1 h-4 w-px bg-zinc-700" />
          <button
            type="button"
            onClick={convertSelectionToWikiLink}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20"
            title="선택한 텍스트를 [[위키링크]]로 연결"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>노트 연결</span>
          </button>
        </div>
      )}

      {slashMenu.open && slashItems.length > 0 && (
        <div className="fixed bottom-8 left-1/2 z-40 w-80 -translate-x-1/2 rounded-xl border border-zinc-700/80 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-zinc-500">
            <span>블록 & 템플릿 삽입</span>
            <span>↑↓ 이동 · Enter 선택</span>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {slashItems.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() =>
                  setSlashMenu((prev) => ({ ...prev, selectedIndex: idx }))
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  item.run();
                  setSlashMenu((prev) => ({ ...prev, open: false }));
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left ${
                  idx === slashMenu.selectedIndex ? 'bg-indigo-500/20' : 'hover:bg-zinc-800'
                }`}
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
          <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-indigo-300">
            <span>[[ 위키링크 연결</span>
            <span className="text-zinc-500">↑↓ · Enter</span>
          </div>
          <div className="max-h-56 overflow-y-auto">
            {wikiOptions.map((opt, idx) => (
              <button
                key={opt.key}
                type="button"
                onMouseEnter={() =>
                  setWikiMenu((prev) => ({ ...prev, selectedIndex: idx }))
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertSelectedWikiLink(opt.title);
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left ${
                  idx === wikiMenu.selectedIndex ? 'bg-indigo-500/25' : 'hover:bg-zinc-800'
                }`}
              >
                <FileText
                  className={`h-3.5 w-3.5 shrink-0 ${
                    opt.isNew ? 'text-emerald-400' : 'text-indigo-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-zinc-100">
                    {opt.isNew ? `+ 새 링크: [[${opt.title}]]` : opt.title}
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">{opt.subtitle}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
