// Mocked auth for MVP — no real backend. A single flag in AsyncStorage is
// the entire "session."

import AsyncStorage from '@react-native-async-storage/async-storage';

const LOGGED_IN_KEY = 'zyra:loggedIn';

export async function getStoredLoggedIn(): Promise<boolean> {
  const value = await AsyncStorage.getItem(LOGGED_IN_KEY);
  return value === 'true';
}

export async function setStoredLoggedIn(value: boolean): Promise<void> {
  await AsyncStorage.setItem(LOGGED_IN_KEY, value ? 'true' : 'false');
}
