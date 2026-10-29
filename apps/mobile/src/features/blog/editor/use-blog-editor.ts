import type { Editor } from '@tiptap/core';
import { useEditor } from '@tiptap/react';
import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';

import { editorExtensions } from './extensions';
import type { DocSaveResult } from './types';
import { useLatest } from './use-latest';

// The TipTap editor of a DOM component, set up the same way for the blog editor and the S3 test
// tool: the blog's schema with its node views, a debounced "the document changed" report, and the
// caret kept in sight while the soft keyboard is up.

const SAVE_DELAY_MS = 800;
const MARGIN_PX = 24;

export type BlogEditorOptions = {
  /** The document as JSON text. Read once. */
  initialDoc: string;
  /**
   * Called with the JSON text of the document, `SAVE_DELAY_MS` after the last change. When it
   * answers `ok: false` the document is kept as unsaved and offered again at the next change or
   * flush; a plain `void` counts as saved (the S3 tool).
   */
  onChange: (doc: string) => void | DocSaveResult | Promise<void | DocSaveResult>;
  /** Told what the last save said: a message when it failed, null once a save worked. */
  onProblem?: (message: string | null) => void;
  /** The scrolling element that holds the document (for keeping the caret in sight). */
  scroller: RefObject<HTMLElement | null>;
  /** Told when the caret moves or the viewport changes size (S3 shows it). */
  onCaret?: (state: CaretState) => void;
};

export type CaretState = {
  /** Caret box in CSS px relative to the visual viewport; null without a caret in the page. */
  top: number | null;
  bottom: number | null;
  /** Height of the visual viewport (shrinks when the keyboard resizes the page). */
  viewportHeight: number;
  /** Bottom edge of the scrolling element. */
  scrollerBottom: number;
  scrollTop: number;
  /** The caret is inside the scrolling element, above its bottom edge. */
  visible: boolean;
};

export type BlogEditorApi = {
  editor: Editor | null;
  /**
   * Reports the document now (when it changed since the last report). Resolves when handed over,
   * with false when the document is still unsaved (the native side refused it or did not answer).
   */
  flush: () => Promise<boolean>;
  /** Scrolls so the caret is in sight. */
  keepCaretVisible: () => CaretState | null;
};

export function caretState(editor: Editor, scroller: HTMLElement | null): CaretState | null {
  if (!scroller) return null;
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
  const box = scroller.getBoundingClientRect();
  let top: number | null = null;
  let bottom: number | null = null;
  if (editor.view.hasFocus()) {
    try {
      const rect = editor.view.coordsAtPos(editor.state.selection.head);
      top = rect.top;
      bottom = rect.bottom;
    } catch {
      // the position is not in the DOM (a folded day)
    }
  }
  return {
    top,
    bottom,
    viewportHeight,
    scrollerBottom: box.bottom,
    scrollTop: scroller.scrollTop,
    visible:
      top !== null &&
      bottom !== null &&
      bottom <= Math.min(box.bottom, viewportHeight) &&
      top >= box.top,
  };
}

export function useBlogEditor(options: BlogEditorOptions): BlogEditorApi {
  const { initialDoc, scroller } = options;
  const onChange = useLatest(options.onChange);
  const onProblem = useLatest(options.onProblem);
  const onCaret = useLatest(options.onCaret);

  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const extensions = useMemo(() => editorExtensions(), []);
  const content = useMemo(() => JSON.parse(initialDoc) as object, [initialDoc]);

  // The editor is made below, from callbacks that need it; they reach it through this holder.
  const holder = useRef<{ editor: Editor | null }>({ editor: null });

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const { editor } = holder.current;
    if (!editor || !dirty.current) return true;
    dirty.current = false;
    try {
      const result = await onChange.current(JSON.stringify(editor.getJSON()));
      if (result && !result.ok) {
        // Not saved: the text stays here and goes out again at the next change or flush.
        dirty.current = true;
        onProblem.current?.(result.message);
        return false;
      }
      onProblem.current?.(null);
      return true;
    } catch {
      dirty.current = true;
      return false;
    }
  }, [onChange, onProblem]);

  const markDirty = useCallback(() => {
    dirty.current = true;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void flush();
    }, SAVE_DELAY_MS);
  }, [flush]);

  const keepCaretVisible = useCallback((): CaretState | null => {
    const { editor } = holder.current;
    const el = scroller.current;
    if (!editor || !el) return null;
    const state = caretState(editor, el);
    if (state && state.bottom !== null && state.top !== null) {
      const limit = Math.min(state.scrollerBottom, state.viewportHeight) - MARGIN_PX;
      const top = el.getBoundingClientRect().top + MARGIN_PX;
      if (state.bottom > limit) el.scrollBy(0, state.bottom - limit);
      else if (state.top < top) el.scrollBy(0, state.top - top);
    }
    const after = caretState(editor, el);
    if (after) onCaret.current?.(after);
    return after;
  }, [scroller, onCaret]);

  const editor = useEditor(
    {
      extensions,
      content,
      editorProps: {
        attributes: { class: 'blog-doc', autocapitalize: 'sentences', spellcheck: 'false' },
        scrollMargin: { top: 80, bottom: 96, left: 0, right: 0 },
        scrollThreshold: { top: 80, bottom: 96, left: 0, right: 0 },
      },
      onUpdate: () => markDirty(),
      onSelectionUpdate: () => requestAnimationFrame(() => keepCaretVisible()),
      onFocus: () => requestAnimationFrame(() => keepCaretVisible()),
    },
    [],
  );
  useEffect(() => {
    holder.current.editor = editor;
  }, [editor]);

  // Report what is unreported when the page goes away, and keep the caret in sight when the page
  // changes size (the soft keyboard opens or closes).
  useEffect(() => {
    const leave = () => {
      void flush();
    };
    const resize = () => requestAnimationFrame(() => keepCaretVisible());
    const hidden = () => {
      if (document.visibilityState === 'hidden') leave();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('blur', leave);
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('blur', leave);
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [flush, keepCaretVisible]);

  return { editor, flush, keepCaretVisible };
}
