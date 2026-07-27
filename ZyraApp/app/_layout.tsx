import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from '@/components/AuthProvider';
import { colors, fonts } from '@/theme';

SplashScreen.preventAutoHideAsync();

// The native launch splash (app.json) is just a static image and hides the
// moment fonts are ready — that gap is unavoidable but should be short. This
// is the actual "ZYRA" wordmark screen from the design, shown in JS (so it
// can use the real heading font) while the mocked auth flag is being read.
const MIN_SPLASH_MS = 2000;

function SplashWordmark() {
  return (
    <View style={styles.splash}>
      <Text style={styles.wordmark}>Zyra</Text>
    </View>
  );
}

function RootLayoutNav() {
  const { loggedIn } = useAuth();
  const [minDurationElapsed, setMinDurationElapsed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setMinDurationElapsed(true), MIN_SPLASH_MS);
    return () => clearTimeout(timer);
  }, []);

  if (loggedIn === null || !minDurationElapsed) {
    return <SplashWordmark />;
  }

  return (
    <GestureHandlerRootView style={styles.flex}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Protected guard={!loggedIn}>
          <Stack.Screen name="welcome" />
          <Stack.Screen name="create-account" />
        </Stack.Protected>
        <Stack.Protected guard={loggedIn}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
      </Stack>
      <StatusBar style="dark" />
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'BebasNeue-Regular': require('../assets/fonts/BebasNeue-Regular.otf'),
    'Haskoy-Bold': require('../assets/fonts/Haskoy-Bold.otf'),
    'Haskoy-ExtraBold': require('../assets/fonts/Haskoy-ExtraBold.otf'),
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    // `initialMetrics` is what actually fixes the safe-area jump — without a
    // SafeAreaProvider at all (the previous state here), every SafeAreaView
    // in the app computed its inset from 0 on the very first render and
    // corrected once the native module reported the real value shortly
    // after, since there was nothing supplying it synchronously. Even with a
    // bare SafeAreaProvider, insets still arrive via an async native bridge
    // round-trip on the first frame; initialWindowMetrics is captured at
    // launch (before JS starts) and threaded in directly, so the real inset
    // is there for the very first render — no 0-then-corrected gap for
    // anything (the Home heading included) positioned relative to it.
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <AuthProvider>
        <RootLayoutNav />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  splash: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Figma spec for the splash wordmark specifically (distinct from the
  // shared typography.heading used everywhere else): Bebas Neue 130, line
  // height auto (omitted so the font's own default applies, not a custom
  // value), 0% letter spacing.
  wordmark: {
    fontFamily: fonts.heading,
    fontSize: 130,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
});
