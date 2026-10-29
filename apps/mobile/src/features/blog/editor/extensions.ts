import { blogExtensions } from '@hereandthen/blog-schema/tiptap';
import { Extension, type AnyExtension, type Node } from '@tiptap/core';
import { gapCursor } from '@tiptap/pm/gapcursor';
import { history, redo, undo } from '@tiptap/pm/history';
import { ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import type { ComponentType } from 'react';

import {
  DaySectionView,
  NoteQuoteView,
  PhotoGridView,
  PhotoView,
  PoiCardView,
  RouteMapView,
} from './node-views';

// The extensions of the editor: the shared schema (`blogExtensions()` of blog-schema, nodes and
// marks only) with the React node views of the custom blocks, and the editing behaviour the schema
// leaves out (undo, and a caret between two blocks that are not text).

const VIEWS: Record<string, ComponentType<ReactNodeViewProps>> = {
  daySection: DaySectionView,
  photo: PhotoView,
  photoGrid: PhotoGridView,
  poiCard: PoiCardView,
  routeMap: RouteMapView,
  noteQuote: NoteQuoteView,
};

/** Undo and redo, and the gap cursor (the caret between two blocks that are not text). */
export const EditingBehavior = Extension.create({
  name: 'editingBehavior',
  addProseMirrorPlugins() {
    return [history(), gapCursor()];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-z': () => undo(this.editor.state, this.editor.view.dispatch),
      'Mod-y': () => redo(this.editor.state, this.editor.view.dispatch),
      'Shift-Mod-z': () => redo(this.editor.state, this.editor.view.dispatch),
    };
  },
});

export function editorExtensions(): AnyExtension[] {
  const extensions = blogExtensions().map((extension) => {
    const view = VIEWS[extension.name];
    if (!view) return extension;
    // `extend` on a node adds the view without touching its schema.
    return (extension as Node).extend({
      addNodeView() {
        return ReactNodeViewRenderer(view);
      },
    });
  });
  return [...extensions, EditingBehavior];
}
