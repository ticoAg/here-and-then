import { Text, type TextProps } from 'react-native';

import { colors, fonts } from './theme';

/** Numbers and technical text in IBM Plex Mono. `medium` is the weight used for big figures. */
export function MonoText({ medium, style, ...props }: TextProps & { medium?: boolean }) {
  return (
    <Text
      {...props}
      style={[{ fontFamily: medium ? fonts.monoMedium : fonts.mono, color: colors.ink }, style]}
    />
  );
}
