'use dom';

import { EditorContent } from '@tiptap/react';
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from 'expo/dom';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';

import {
  insertBlocks,
  insertParagraph,
  noteBlock,
  photoBlocks,
  placeBlock,
  routeBlock,
} from './commands';
import { retryFailedImages, setImageLoader } from './images';
import { counted, NoteIcon, Picture, PinIcon, ViewContextProvider } from './node-views';
import { editorCss } from './styles';
import type { EditorProps } from './types';
import { useBlogEditor } from './use-blog-editor';

// 20 游记编辑 as a DOM component (docs/tech-stack.md 3.6): the whole page is inside the WebView, so
// the browser scrolls the caret into view and the insert bar sits above the soft keyboard (the
// native screen resizes the WebView). The native screen keeps the header, the pickers and the
// database. Props are plain values and async functions of the native side (`EditorProps`); the
// document goes out as JSON text after every change (`onDoc`).

export interface BlogEditorHandle extends DOMImperativeFactory {
  /** Reports the document now, if it changed (the screen is about to close). */
  flush: () => void;
  /** The screen came back to the front: ask again for pictures that failed, recount the photos. */
  refresh: () => void;
}

/** How long after a change the photos of a public blog are counted again. */
const GAP_DELAY_MS = 1500;

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function BarIcon({ children }: { children: ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" {...stroke} aria-hidden="true">
      {children}
    </svg>
  );
}

type Props = EditorProps & { dom?: DOMProps; ref?: Ref<BlogEditorHandle> };

export default function BlogEditorDom({ ref, ...props }: Props) {
  const { strings, kindLabels, bottomInset } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const scroller = useRef<HTMLDivElement>(null);
  const titleBox = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState(props.initialTitle);
  const [cover, setCover] = useState(props.coverPhotoId);
  const [banner, setBanner] = useState(props.banner);
  const [meta, setMeta] = useState(props.meta);
  const [busy, setBusy] = useState(false);
  /** Why the last save or regeneration did not work; null when nothing is wrong. */
  const [problem, setProblem] = useState<string | null>(null);
  /** Photos of a public blog that are not public yet. */
  const [unpublished, setUnpublished] = useState(0);

  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titlePending = useRef<string | null>(null);

  const { editor, flush } = useBlogEditor({
    initialDoc: props.initialDoc,
    onChange: (doc) => latest.current.onDoc(doc),
    onProblem: setProblem,
    scroller,
  });

  // The photos the document shows (and its cover) that a public blog cannot show yet.
  const coverRef = useRef(cover);
  useEffect(() => {
    coverRef.current = cover;
  }, [cover]);
  const gapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshGap = useCallback(() => {
    if (gapTimer.current !== null) clearTimeout(gapTimer.current);
    gapTimer.current = setTimeout(() => {
      gapTimer.current = null;
      if (!editor) return;
      const ids = new Set<string>();
      if (coverRef.current) ids.add(coverRef.current);
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'photo') ids.add(String(node.attrs.photoId));
        else if (node.type.name === 'photoGrid') {
          for (const id of node.attrs.photoIds as string[]) ids.add(id);
        }
        return true;
      });
      latest.current
        .countUnpublished([...ids])
        .then(setUnpublished)
        .catch(() => undefined);
    }, GAP_DELAY_MS);
  }, [editor, latest]);
  useEffect(() => {
    if (!editor) return;
    refreshGap();
    editor.on('update', refreshGap);
    return () => {
      editor.off('update', refreshGap);
      if (gapTimer.current !== null) clearTimeout(gapTimer.current);
    };
  }, [editor, refreshGap]);
  useEffect(refreshGap, [cover, refreshGap]);

  // Pictures come from the native side; the functions of the props change identity with every
  // message from the native side, so the store gets one that always calls the current one.
  useEffect(() => {
    setImageLoader((ids) => latest.current.loadImages(ids));
  }, [latest]);

  const flushTitle = useCallback(() => {
    if (titleTimer.current !== null) {
      clearTimeout(titleTimer.current);
      titleTimer.current = null;
    }
    const pending = titlePending.current;
    if (pending === null) return;
    titlePending.current = null;
    void latest.current.onTitle(pending);
  }, [latest]);

  const flushAll = useCallback(() => {
    flushTitle();
    void flush().then(
      (saved) => latest.current.onFlushed(saved),
      () => latest.current.onFlushed(false),
    );
  }, [flush, flushTitle, latest]);

  // Pictures that failed while the page was in the background (or under another screen) are
  // asked for again, and a public blog counts its photos again (the publish page may have run).
  const refresh = useCallback(() => {
    retryFailedImages();
    refreshGap();
  }, [refreshGap]);

  useDOMImperativeHandle(ref as Ref<BlogEditorHandle>, () => ({ flush: flushAll, refresh }), [
    flushAll,
    refresh,
  ]);

  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('pagehide', flushTitle);
    window.addEventListener('blur', flushTitle);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('pagehide', flushTitle);
      window.removeEventListener('blur', flushTitle);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [flushTitle, refresh]);

  // While a regeneration runs nothing can be typed: what is typed then would be replaced.
  useEffect(() => {
    editor?.setEditable(!busy);
  }, [editor, busy]);

  const changeTitle = (value: string) => {
    setTitle(value);
    titlePending.current = value;
    if (titleTimer.current !== null) clearTimeout(titleTimer.current);
    titleTimer.current = setTimeout(flushTitle, 600);
  };

  // The title grows with its text.
  useLayoutEffect(() => {
    const box = titleBox.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }, [title]);

  const viewContext = useMemo(() => ({ strings, kindLabels }), [strings, kindLabels]);

  const run = (tr: ReturnType<typeof insertBlocks> | null, focus = false) => {
    if (!editor || !tr) return;
    editor.view.dispatch(tr);
    if (focus) editor.view.focus();
  };

  const addText = () => {
    if (!editor) return;
    const tr = insertParagraph(editor.state);
    if (tr) run(tr, true);
    else editor.view.focus();
  };
  const addPhotos = async () => {
    const ids = await latest.current.pickPhotos();
    if (editor && ids.length > 0) {
      run(insertBlocks(editor.state, photoBlocks(editor.state.schema, ids)));
    }
  };
  const addPlace = async () => {
    const place = await latest.current.pickPlace();
    if (editor && place) run(insertBlocks(editor.state, [placeBlock(editor.state.schema, place)]));
  };
  const addRoute = () => {
    if (editor) run(insertBlocks(editor.state, [routeBlock(editor.state)]));
  };
  const addNote = async () => {
    const note = await latest.current.pickNote();
    if (editor && note) run(insertBlocks(editor.state, [noteBlock(editor.state.schema, note)]));
  };

  const regenerate = async () => {
    if (!editor || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      flushTitle();
      // A document that could not be saved is not in the database: regenerating would replace it.
      // The reason is already on the screen (`onProblem`).
      if (!(await flush())) return;
      const result = await latest.current.regenerate();
      if (!result.ok) {
        setProblem(result.message);
        return;
      }
      editor.commands.setContent(JSON.parse(result.doc) as object);
      titlePending.current = null;
      setTitle(result.title);
      setCover(result.cover);
      setBanner(result.banner);
      setMeta(result.meta);
    } catch {
      // The native side did not answer: the document is as it was.
    } finally {
      setBusy(false);
    }
  };

  const changeCover = async () => {
    const id = await latest.current.pickCover();
    if (id) setCover(id);
  };

  // A tap on a bar button must not take the focus from the document: the keyboard stays up.
  const keepFocus = (event: MouseEvent) => event.preventDefault();

  return (
    <ViewContextProvider value={viewContext}>
      <style>{editorCss}</style>
      <div className={busy ? 'page busy' : 'page'} aria-busy={busy}>
        <div className="scroll" ref={scroller}>
          {problem ? (
            <div className="banner problem" role="alert">
              <span>{problem}</span>
              <button type="button" onClick={() => setProblem(null)}>
                {strings.dismiss}
              </button>
            </div>
          ) : null}
          {unpublished > 0 ? (
            <div className="banner warn">
              <span>{counted(strings.unpublishedOne, strings.unpublished, unpublished)}</span>
              <button type="button" onClick={() => void latest.current.openPublish()}>
                {strings.publishNow}
              </button>
            </div>
          ) : null}
          {banner ? (
            <div className="banner">
              <NoteIcon size={18} />
              <span>{banner}</span>
              <button type="button" disabled={busy} onClick={() => void regenerate()}>
                {busy ? strings.regenerating : strings.regenerate}
              </button>
            </div>
          ) : null}

          <div className="cover">
            {cover ? (
              <Picture photoId={cover} />
            ) : (
              <div className="cover-empty">{strings.addCover}</div>
            )}
            <button type="button" onClick={() => void changeCover()}>
              {cover ? strings.changeCover : strings.addCover}
            </button>
          </div>

          <div className="head">
            <textarea
              ref={titleBox}
              className="title"
              rows={1}
              value={title}
              readOnly={busy}
              maxLength={200}
              placeholder={strings.titlePlaceholder}
              onChange={(event) => changeTitle(event.target.value.replace(/\n/g, ' '))}
            />
            {meta ? <span className="meta">{meta}</span> : null}
          </div>

          {editor ? <EditorContent editor={editor} /> : null}
        </div>

        <nav className="bar" aria-label={strings.insertBar} style={{ paddingBottom: bottomInset }}>
          <button type="button" onMouseDown={keepFocus} onClick={addText}>
            <BarIcon>
              <path d="M5 6h14M12 6v13M9 19h6" />
            </BarIcon>
            {strings.insertText}
          </button>
          <button type="button" onMouseDown={keepFocus} onClick={() => void addPhotos()}>
            <BarIcon>
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <circle cx="9" cy="10" r="1.75" />
              <path d="m21 16-5-5-8 8" />
            </BarIcon>
            {strings.insertPhoto}
          </button>
          <button type="button" onMouseDown={keepFocus} onClick={() => void addPlace()}>
            <PinIcon />
            {strings.insertPlace}
          </button>
          <button type="button" onMouseDown={keepFocus} onClick={addRoute}>
            <BarIcon>
              <circle cx="6" cy="19" r="2.25" />
              <circle cx="18" cy="5" r="2.25" />
              <path d="M8.25 19H15.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7h7.25" />
            </BarIcon>
            {strings.insertRoute}
          </button>
          <button type="button" onMouseDown={keepFocus} onClick={() => void addNote()}>
            <NoteIcon size={22} />
            {strings.insertNote}
          </button>
        </nav>
      </div>
    </ViewContextProvider>
  );
}
