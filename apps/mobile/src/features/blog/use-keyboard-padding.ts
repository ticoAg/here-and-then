import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, type LayoutChangeEvent } from 'react-native';

/**
 * Keeps the soft keyboard from covering the editor on Android, whichever way the system handles
 * it. Some configurations resize the window when the keyboard opens (the container gets shorter by
 * about the keyboard's height: nothing to do), some do not (edge-to-edge windows: the keyboard
 * covers the bottom of the screen). The hook looks at what happened to the container after the
 * keyboard appeared and, if it did not get shorter, returns the keyboard's height as bottom
 * padding for the editor.
 *
 * Put `onLayout` on the container that holds the editor and `padding` on the editor's wrapper
 * inside it. On iOS `KeyboardAvoidingView` does the work and the padding stays 0.
 */
export function useKeyboardPadding(): {
  padding: number;
  onLayout: (e: LayoutChangeEvent) => void;
} {
  const [padding, setPadding] = useState(0);
  const shown = useRef(false);
  const heightWithoutKeyboard = useRef(0);
  const heightNow = useRef(0);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    heightNow.current = event.nativeEvent.layout.height;
    if (!shown.current) heightWithoutKeyboard.current = heightNow.current;
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      shown.current = true;
      const keyboard = event.endCoordinates.height;
      // Give the system a moment to resize the window, then see whether it did.
      timer = setTimeout(() => {
        const shrunk = heightWithoutKeyboard.current - heightNow.current;
        setPadding(shrunk >= keyboard * 0.6 ? 0 : keyboard);
      }, 150);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      shown.current = false;
      if (timer !== null) clearTimeout(timer);
      setPadding(0);
    });
    return () => {
      if (timer !== null) clearTimeout(timer);
      show.remove();
      hide.remove();
    };
  }, []);

  return { padding, onLayout };
}
