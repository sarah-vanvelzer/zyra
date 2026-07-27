import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAuth } from '@/components/AuthProvider';
import { colors, fonts, spacing } from '@/theme';

export default function ProfileScreen() {
  const router = useRouter();
  const { logout } = useAuth();

  async function handleLogOut() {
    await logout();
    router.replace('/');
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.content}>
        <Text style={styles.heading}>Profile</Text>
        <Pressable onPress={handleLogOut} hitSlop={12} style={styles.logoutWrap}>
          <Text style={styles.logoutText}>Log Out</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  // Two children (heading, logout) with space-between pins the heading to
  // the top and Log Out near the bottom without needing a flex spacer — the
  // tab bar itself is separate navigator chrome below this screen, so
  // paddingBottom alone is what keeps Log Out from touching it.
  content: {
    flex: 1,
    paddingHorizontal: 33, // matches Welcome/Create Account/New Item's shared side margin
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xl,
    justifyContent: 'space-between',
  },
  // Sized and treated like Create Account's headline (letterSpacing 0,
  // uppercase) rather than a hero size — Profile is a single-purpose
  // secondary screen, not a primary flow step. Bumped a bit past Create
  // Account's own 40 on request, since it read too small next to the rest
  // of the page.
  heading: {
    fontFamily: fonts.heading,
    fontSize: 64,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
  // Plain text control, not a button — no border, no fill, no pill. Sized to
  // the iPhone 16 Figma frame (Haskoy ExtraBold 15, full-opacity black, not
  // the muted 50% token — this is an actionable control, not secondary text).
  logoutWrap: {
    alignSelf: 'center',
  },
  logoutText: {
    fontFamily: fonts.extraBold,
    fontSize: 15,
    color: colors.black,
    textAlign: 'center',
  },
});
