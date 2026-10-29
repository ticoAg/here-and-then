import { migrations } from '@hereandthen/db/migrations';
import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { db } from '@/db';
import '@/i18n'; // initialises i18next before the first screen renders
import { refreshAccount } from '@/features/account/account-store';
import { useCloudSync } from '@/features/cloud';
import { usePendingPoiMatching } from '@/features/notes/pending-poi';
import { runAppOpenTasks } from '@/features/sources/source-actions';
import { hydrateSettings, useSettings } from '@/features/sources/settings-store';
import { listSources } from '@/features/sources/sources-repo';
import { useTrackPersistence } from '@/features/track/persist';
import { colors } from '@/ui/theme';

export default function RootLayout() {
  const { success, error } = useMigrations(db, migrations);
  const hydrated = useSettings((s) => s.hydrated);

  useEffect(() => {
    if (success) hydrateSettings();
  }, [success]);

  if (error) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text>Database migration failed: {error.message}</Text>
      </View>
    );
  }
  // Migrations and the stored settings are read once at startup, before any screen renders.
  if (!success || !hydrated) return null;

  return <AppShell />;
}

/**
 * Onboarding gate. Until onboarding is complete (at least one source was chosen and the first
 * scan was started on screen 01), only the source screens exist, so the app opens on 01
 * (选择数据源). After that the tabs and the feature screens exist and the app opens on the map.
 *
 * `Stack.Protected` removes the guarded routes while the guard is false; the first route that is
 * left, `sources/select`, then becomes the initial one.
 */
function AppShell() {
  const onboarded = useSettings((s) => s.onboardingComplete);
  // Only a launch that starts onboarded runs the app-open tasks; the first scan of a fresh
  // install is started by the scan screen.
  const [startedOnboarded] = useState(onboarded);
  // Moves track points buffered by the native recorder into track_points (JS is the only writer).
  useTrackPersistence();

  // Notes saved offline get their place matched when the app starts, returns to the foreground
  // and every few minutes (src/features/notes/pending-poi.ts).
  usePendingPoiMatching();

  // Cloud sync and replica uploads; idle until the user signs in (src/features/cloud).
  useCloudSync();

  // Reads the stored Cloud session (if any); local mode never needs one.
  useEffect(() => {
    void refreshAccount();
  }, []);

  useEffect(() => {
    if (!startedOnboarded) return;
    const { autoScan } = useSettings.getState();
    void runAppOpenTasks(autoScan, listSources(db).length > 0);
  }, [startedOnboarded]);

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.ground } }}
      >
        <Stack.Screen name="sources/select" />
        <Stack.Screen name="sources/scan" />
        <Stack.Protected guard={onboarded}>
          <Stack.Screen name="(tabs)" />
          {/* Screens of the features. See src/navigation/routes.ts. */}
          <Stack.Screen name="photo/[id]" />
          <Stack.Screen name="fix" options={{ presentation: 'modal' }} />
          <Stack.Screen name="heading" />
          <Stack.Screen name="trips/new" />
          <Stack.Screen name="trips/[id]" />
          <Stack.Screen name="note/new" options={{ presentation: 'modal' }} />
          <Stack.Screen name="note/[id]" />
          <Stack.Screen name="poi/pick" options={{ presentation: 'modal' }} />
          {/* Cloud (M3). Sign in only when a Cloud action asks for it: requestSignIn(). */}
          <Stack.Screen name="account/sign-in" options={{ presentation: 'modal' }} />
          <Stack.Screen name="account/index" />
          <Stack.Screen name="permissions/index" />
          <Stack.Screen name="permissions/batch" />
          <Stack.Screen name="publish" options={{ presentation: 'modal' }} />
          <Stack.Screen name="privacy-zones/[id]" />
          {/* Blogs and public content (M4). See src/navigation/routes.ts for the owners. */}
          <Stack.Screen name="blog/[id]/index" />
          <Stack.Screen name="blog/[id]/publish" options={{ presentation: 'modal' }} />
          <Stack.Screen name="place/[provider]/[providerId]" />
          <Stack.Screen name="public/blog/[id]" />
          <Stack.Screen name="public/photo/[id]/index" />
          <Stack.Screen name="public/photo/[id]/same-spot" />
          <Stack.Screen name="public/user/[id]" />
          {/* P2P sharing (M5). See src/navigation/routes.ts. */}
          <Stack.Screen name="share/new" />
          <Stack.Screen name="share/session" />
          <Stack.Screen name="share/join" />
          <Stack.Screen name="share/receive" />
          <Stack.Screen name="share/received/index" />
          <Stack.Screen name="share/received/[id]" />
          <Stack.Screen name="share/received/photo/[id]" />
        </Stack.Protected>
      </Stack>
    </>
  );
}
