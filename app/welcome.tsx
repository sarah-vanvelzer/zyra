import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, fonts, spacing } from '@/theme';

export default function WelcomeScreen() {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headingBox}>
        <Text style={styles.heading}>Welcome</Text>
      </View>
      <View style={styles.taglineBox}>
        <Text style={styles.tagline}>A home for everything you need to remember, without remembering it.</Text>
      </View>
      <Pressable style={styles.button} onPress={() => router.push('/create-account')}>
        <Text style={styles.buttonText}>Get Started</Text>
      </Pressable>
    </SafeAreaView>
  );
}

// Figma spec for this screen specifically (distinct from the shared
// typography tokens used elsewhere) — sizes, letter spacing, and the
// button's exact dimensions/radius below all come straight from that spec.
// headingBox/taglineBox positions are percentages of the 393x852 Figma
// frame (e.g. 368/852 top, 280/393 width) rather than hardcoded points, so
// the layout holds proportionally across device sizes while still matching
// that frame's ratios exactly.
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'flex-end',
  },
  headingBox: {
    position: 'absolute',
    top: '43.19%', // 368 / 852
    left: '14.38%', // (393 - 280) / 2 / 393
    right: '14.38%',
  },
  taglineBox: {
    position: 'absolute',
    top: '56.57%', // (368 + 114) / 852 — flush against the heading box's bottom edge
    marginTop: spacing.sm, // a touch of breathing room past that flush baseline
    left: '22.9%', // (393 - 212) / 2 / 393
    right: '22.9%',
  },
  heading: {
    fontFamily: fonts.heading,
    fontSize: 95,
    letterSpacing: 0,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  tagline: {
    fontFamily: fonts.body,
    fontSize: 18,
    letterSpacing: 0,
    color: colors.text,
    textAlign: 'center',
  },
  button: {
    backgroundColor: colors.black,
    borderRadius: 18,
    height: 51,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 33,
    marginBottom: spacing.lg,
  },
  buttonText: {
    fontFamily: fonts.labelBold,
    fontSize: 25,
    letterSpacing: 0,
    color: colors.white,
    textAlign: 'center',
  },
});
