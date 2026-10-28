import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// Tab bar tint colors are plain strings at runtime; RN's ColorValue type also admits null/native colors.
const tab = (title: string, icon: IconName) => ({
  title,
  tabBarIcon: ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons name={icon} color={color as string} size={size} />
  ),
});

export default function TabsLayout() {
  return (
    <Tabs>
      <Tabs.Screen name="index" options={tab('Map', 'map-outline')} />
      <Tabs.Screen name="trips" options={tab('Trips', 'airplane-outline')} />
      <Tabs.Screen name="add" options={tab('+', 'add-circle-outline')} />
      <Tabs.Screen name="gallery" options={tab('Gallery', 'images-outline')} />
      <Tabs.Screen name="me" options={tab('Me', 'person-outline')} />
    </Tabs>
  );
}
