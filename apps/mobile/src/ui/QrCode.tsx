import { encodeQr, qrSvgPath, type QrEcc } from '@hereandthen/core';
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

/** Modules of white around the code. The standard asks for 4; scanners cope with 2 on a screen. */
const QUIET_MODULES = 4;

/**
 * A QR code drawn with react-native-svg from the encoder in @hereandthen/core (no QR dependency,
 * docs/tech-stack.md 7.5). Always black on white, also in a dark theme: scanners need the contrast.
 * Throws a `RangeError` for text longer than a QR code holds (about 666 bytes at the default level).
 */
export function QrCode({
  value,
  size = 240,
  ecc = 'M',
}: {
  value: string;
  /** Width and height in dp, quiet zone included. */
  size?: number;
  ecc?: QrEcc;
}) {
  const { path, viewBox } = useMemo(() => {
    const qr = encodeQr(value, ecc);
    return { path: qrSvgPath(qr), viewBox: qr.size + QUIET_MODULES * 2 };
  }, [value, ecc]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${viewBox} ${viewBox}`}>
      <Rect width={viewBox} height={viewBox} fill="#FFFFFF" />
      <Path d={path} fill="#000000" transform={`translate(${QUIET_MODULES} ${QUIET_MODULES})`} />
    </Svg>
  );
}
