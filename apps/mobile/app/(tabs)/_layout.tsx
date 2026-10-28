import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { ColorValue } from 'react-native';

import { routes } from '@/navigation/routes';
import { colors, radii } from '@/ui/theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// Tab bar tint colors are plain strings at runtime; RN's ColorValue type also admits null/native colors.
type TabIconProps = { color: ColorValue; focused: boolean; size: number };

function tabIcon(outline: IconName, solid: IconName) {
  return function TabIcon({ color, focused, size }: TabIconProps) {
    return <Ionicons name={focused ? solid : outline} color={color as string} size={size} />;
  };
}

function PlusIcon() {
  return (
    <View style={styles.plus}>
      <Ionicons name="add" color={colors.onInk} size={26} />
    </View>
  );
}

/** Five tabs: 地图, 旅程, the + button (opens the quick-note modal), 图库, 我的. */
export default function TabsLayout() {
  const { t } = useTranslation('tabs');
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.faint,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '500' },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.tabBorder },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('map'), tabBarIcon: tabIcon('map-outline', 'map') }}
      />
      <Tabs.Screen
        name="trips"
        options={{ title: t('trips'), tabBarIcon: tabIcon('git-branch-outline', 'git-branch') }}
      />
      <Tabs.Screen
        name="add"
        options={{
          title: t('addLabel'),
          tabBarLabel: () => null,
          tabBarAccessibilityLabel: t('addLabel'),
          tabBarIcon: PlusIcon,
        }}
        listeners={{
          // The + button is not a screen: it opens the quick-note modal over the current tab.
          tabPress: (event) => {
            event.preventDefault();
            router.push(routes.newNote({ from: 'tab' }));
          },
        }}
      />
      <Tabs.Screen
        name="gallery"
        options={{ title: t('gallery'), tabBarIcon: tabIcon('grid-outline', 'grid') }}
      />
      <Tabs.Screen
        name="me"
        options={{ title: t('me'), tabBarIcon: tabIcon('person-outline', 'person') }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  plus: {
    width: 52,
    height: 44,
    borderRadius: radii.control,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
