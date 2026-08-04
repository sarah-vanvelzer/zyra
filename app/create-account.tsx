import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, TouchableWithoutFeedback, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/components/AuthProvider';
import { borderWidths, colors, fonts, spacing } from '@/theme';

export default function CreateAccountScreen() {
  const router = useRouter();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const canContinue = email.trim().length > 0 && password.length > 0 && password === confirmPassword;

  async function handleContinue() {
    if (!canContinue) return;
    await login();
    router.replace('/');
  }

  // Mocked auth has no real distinct sign-in flow — a "returning" user in
  // this MVP is indistinguishable from a new one, so Log In just completes
  // the same mock session rather than leading to a dead-end or a duplicate
  // screen that isn't part of this build.
  async function handleLogIn() {
    await login();
    router.replace('/');
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View style={styles.content}>
            <Text style={styles.heading}>Create your account</Text>

            <TextInput
              style={styles.input}
              placeholder="Email"
              placeholderTextColor={colors.muted}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              returnKeyType="next"
            />
            <TextInput
              style={styles.input}
              placeholder="Password"
              placeholderTextColor={colors.muted}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              // "password" wasn't enough on its own to stop iOS's strong-
              // password suggestion overlay — "oneTimeCode" is the standard
              // RN workaround that fully opts the field out of that
              // heuristic; autoComplete="off" is a second layer on top.
              textContentType="oneTimeCode"
              autoComplete="off"
              passwordRules=""
              returnKeyType="next"
            />
            <TextInput
              style={styles.input}
              placeholder="Confirm password"
              placeholderTextColor={colors.muted}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
              textContentType="oneTimeCode"
              autoComplete="off"
              passwordRules=""
              returnKeyType="done"
              onSubmitEditing={handleContinue}
            />

            <Pressable style={styles.button} onPress={handleContinue} disabled={!canContinue}>
              <Text style={styles.buttonText}>Continue</Text>
            </Pressable>

            <View style={styles.logInRow}>
              <Text style={styles.logInText}>
                Already have an account?{' '}
                <Text style={styles.logInLink} onPress={handleLogIn}>
                  Log in
                </Text>
              </Text>
            </View>
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// Figma spec for this screen specifically. The input pills and the Continue
// button share the exact same shape as Welcome's "Get Started" button
// (height 51, radius 18, ~33pt horizontal margins) — achieved here the same
// way, via the content container's padding rather than a fixed width, so it
// scales naturally instead of assuming a literal 393pt screen.
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 33,
  },
  heading: {
    fontFamily: fonts.heading,
    fontSize: 40,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
  input: {
    fontFamily: fonts.labelBold,
    fontSize: 20,
    color: colors.text,
    height: 51,
    borderWidth: borderWidths.regular,
    borderColor: colors.border,
    borderRadius: 18,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.white,
    marginTop: spacing.lg,
  },
  button: {
    backgroundColor: colors.black,
    borderRadius: 18,
    height: 51,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xl,
  },
  buttonText: {
    fontFamily: fonts.labelBold,
    fontSize: 25,
    letterSpacing: 0,
    color: colors.white,
    textAlign: 'center',
  },
  logInRow: {
    marginTop: spacing.lg,
    alignItems: 'center',
  },
  logInText: {
    fontFamily: fonts.labelBold,
    fontSize: 15,
    color: colors.text,
  },
  logInLink: {
    fontFamily: fonts.extraBold,
    color: colors.text,
  },
});
