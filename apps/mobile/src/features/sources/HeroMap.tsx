import { StyleSheet, View } from 'react-native';

import { colors, radii } from '@/ui/theme';

type Pin = { x: number; y: number; rotation: number; known: boolean; tone: string };

// Positions are fractions of the card, so the picture scales with the screen width.
const PINS: Pin[] = [
  { x: 0.13, y: 0.1, rotation: 150, known: true, tone: '#9DB59A' },
  { x: 0.42, y: 0.33, rotation: 255, known: true, tone: '#E7B98A' },
  { x: 0.62, y: 0.2, rotation: 220, known: true, tone: '#B9CFD9' },
  { x: 0.73, y: 0.61, rotation: 275, known: true, tone: '#D9C49B' },
  { x: 0.27, y: 0.76, rotation: 0, known: false, tone: '#C9CCC8' },
  { x: 0.85, y: 0.77, rotation: 0, known: false, tone: '#D8D3C8' },
];

/**
 * Decorative map picture of the onboarding screen: a stylised lake and park with photo pins,
 * orange fans where the heading is known and dashed rings where it is not.
 */
export function HeroMap() {
  return (
    <View
      style={styles.card}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.park} />
      <View style={styles.lake} />
      <View style={[styles.road, { top: '22%', left: 0, right: 0, height: 6 }]} />
      <View style={[styles.road, { top: 0, bottom: 0, left: '80%', width: 6 }]} />
      <View style={[styles.road, { top: '70%', left: '84%', right: 0, height: 3 }]} />
      <View style={[styles.main, { top: 0, bottom: 0, right: 16, width: 7 }]} />
      {PINS.map((pin) => (
        <View
          key={`${pin.x}-${pin.y}`}
          style={[styles.pinAnchor, { left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }]}
        >
          {pin.known ? (
            // A zero-size box at the pin centre; rotating it swings the fan around the pin.
            <View style={[styles.fanPivot, { transform: [{ rotate: `${pin.rotation}deg` }] }]}>
              <View style={styles.fan} />
            </View>
          ) : (
            <View style={styles.unknownRing} />
          )}
          <View style={[styles.pin, { backgroundColor: pin.tone }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    height: 176,
    borderRadius: radii.hero,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  park: {
    position: 'absolute',
    left: -40,
    top: -50,
    width: 170,
    height: 110,
    borderRadius: 60,
    backgroundColor: '#D3E1CA',
  },
  lake: {
    position: 'absolute',
    left: '17%',
    top: '28%',
    width: '58%',
    height: '58%',
    borderRadius: 60,
    backgroundColor: '#C4D8E0',
  },
  road: { position: 'absolute', backgroundColor: colors.card },
  main: { position: 'absolute', backgroundColor: '#EDD8A8' },
  pinAnchor: { position: 'absolute', width: 28, height: 28 },
  pin: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2.5,
    borderColor: colors.card,
  },
  fanPivot: { position: 'absolute', left: 14, top: 14, width: 0, height: 0 },
  // Triangle with its apex at the pivot, pointing up before rotation.
  fan: {
    position: 'absolute',
    left: -12,
    top: -31,
    width: 0,
    height: 0,
    borderLeftWidth: 12,
    borderRightWidth: 12,
    borderBottomWidth: 31,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'rgba(234, 88, 12, 0.5)',
  },
  unknownRing: {
    position: 'absolute',
    left: -5,
    top: -5,
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#3E4641',
  },
});
