'use dom';

import { s3Paragraphs, type S3Language } from '@hereandthen/blog-schema';
import { EditorContent } from '@tiptap/react';
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from 'expo/dom';
import { useEffect, useLayoutEffect, useMemo, useRef, type Ref } from 'react';

import {
  insertBlocks,
  insertParagraph,
  noteBlock,
  photoBlocks,
  placeBlock,
  routeBlock,
} from './commands';
import { setImageLoader } from './images';
import { ViewContextProvider } from './node-views';
import { editorCss } from './styles';
import type { EditorStrings, Json } from './types';
import { useBlogEditor, type CaretState } from './use-blog-editor';

// The editor of the S3 test tool (`/me/s3`, docs/tech-stack.md section 9): the same TipTap setup
// and node views as the blog editor (`useBlogEditor`), without the page around it, plus what the
// criteria need measured: a document of 5000 characters, each custom block on demand, the save
// round trip, and where the caret is while the keyboard is up.

export type S3Block = 'paragraph' | 'photo' | 'grid' | 'place' | 'route' | 'note';

export interface S3Handle extends DOMImperativeFactory {
  /** Answers with `onSave(token, json)` at once: the native side times the round trip. */
  requestSave: (token: Json) => void;
  /** Appends paragraphs of the language until the document has about `chars` more characters. */
  generate: (chars: Json, language: Json) => void;
  insert: (block: Json) => void;
  /** Sends the document to the native side `times` times and reports each round trip. */
  measureSaves: (times: Json) => void;
  focusEnd: () => void;
}

export type S3Stats = {
  /** Characters of text in the document. */
  chars: number;
  /** Length of the JSON text. */
  jsonBytes: number;
  blocks: number;
};

type Props = {
  initialDoc: string;
  strings: EditorStrings;
  bottomInset: number;
  onSave: (token: number, json: string) => Promise<void>;
  /** One DOM -> native -> DOM round trip in ms, from `measureSaves`. */
  onTiming: (ms: number) => Promise<void>;
  onCaret: (state: CaretState) => Promise<void>;
  onStats: (stats: S3Stats) => Promise<void>;
  loadImages: (ids: string[]) => Promise<Record<string, string | null>>;
  dom?: DOMProps;
  ref?: Ref<S3Handle>;
};

const SAMPLE_PLACE = {
  provider: 'osm',
  providerId: 'node/s3-1',
  name: 'Zheduo Pass',
  lat: 30.07,
  lng: 101.8,
  kind: 'saddle',
} as const;

const SAMPLE_NOTE = {
  noteId: 's3-note',
  text: 'The lake is milky blue.',
  kind: 'voice',
  time: 1_760_000_000_000,
  offsetMin: 480,
  place: 'Milk Lake',
  lat: 29.1,
  lng: 100.3,
} as const;

export default function S3EditorDom({ ref, ...props }: Props) {
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });
  const scroller = useRef<HTMLDivElement>(null);

  const { editor, flush } = useBlogEditor({
    initialDoc: props.initialDoc,
    onChange: async (json) => {
      // The ordinary autosave path: the round trip of this call is what the blog editor pays.
      const started = performance.now();
      await propsRef.current.onSave(-1, json);
      void propsRef.current.onTiming(performance.now() - started);
    },
    scroller,
    onCaret: (state) => {
      void propsRef.current.onCaret(state);
    },
  });

  useEffect(() => {
    setImageLoader((ids) => propsRef.current.loadImages(ids));
  }, [propsRef]);

  useEffect(() => {
    if (!editor) return;
    const reportStats = () => {
      let blocks = 0;
      editor.state.doc.forEach((day) => {
        blocks += day.childCount;
      });
      void propsRef.current.onStats({
        chars: editor.state.doc.textContent.length,
        jsonBytes: JSON.stringify(editor.getJSON()).length,
        blocks,
      });
    };
    reportStats();
    const update = reportStats;
    editor.on('update', update);
    return () => {
      editor.off('update', update);
    };
  }, [editor, propsRef]);

  useDOMImperativeHandle(
    ref as Ref<S3Handle>,
    () => ({
      requestSave: (token) => {
        if (!editor) return;
        void propsRef.current.onSave(Number(token), JSON.stringify(editor.getJSON()));
      },
      generate: (chars, language) => {
        if (!editor) return;
        const { schema } = editor.state;
        const paragraphs = s3Paragraphs(language as S3Language, Number(chars)).map((text) =>
          schema.nodes.paragraph!.create(null, schema.text(text)),
        );
        // At the end of the last day.
        editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size - 1, paragraphs));
      },
      insert: (value) => {
        if (!editor) return;
        const block = value as S3Block;
        const { state } = editor;
        const nodes = {
          paragraph: () => null,
          photo: () => photoBlocks(state.schema, ['s3-photo-1']),
          grid: () => photoBlocks(state.schema, ['s3-photo-1', 's3-photo-2', 's3-photo-3']),
          place: () => [placeBlock(state.schema, SAMPLE_PLACE)],
          route: () => [routeBlock(state)],
          note: () => [noteBlock(state.schema, SAMPLE_NOTE)],
        }[block]();
        const tr = nodes === null ? insertParagraph(state) : insertBlocks(state, nodes);
        if (tr) editor.view.dispatch(tr);
        if (block === 'paragraph') editor.view.focus();
      },
      measureSaves: (times) => {
        if (!editor) return;
        void (async () => {
          for (let i = 0; i < Number(times); i++) {
            const started = performance.now();
            await propsRef.current.onSave(-2, JSON.stringify(editor.getJSON()));
            void propsRef.current.onTiming(performance.now() - started);
          }
        })();
      },
      focusEnd: () => {
        editor?.commands.focus('end');
      },
    }),
    [editor],
  );

  const viewContext = useMemo(
    () => ({ strings: props.strings, kindLabels: { saddle: 'Pass' } }),
    [props.strings],
  );

  return (
    <ViewContextProvider value={viewContext}>
      <style>{editorCss}</style>
      <div className="page">
        <div className="scroll" ref={scroller} onBlur={() => void flush()}>
          {editor ? <EditorContent editor={editor} /> : null}
        </div>
      </div>
    </ViewContextProvider>
  );
}
