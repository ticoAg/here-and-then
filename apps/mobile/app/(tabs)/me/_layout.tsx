import { Stack } from 'expo-router';

export default function MeLayout() {
  // Screens draw their own titles; the benchmark screen (s1) turns the header on.
  return <Stack screenOptions={{ headerShown: false }} />;
}
