import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { getStoredLoggedIn, setStoredLoggedIn } from '@/lib/auth';

interface AuthContextValue {
  // null while the initial AsyncStorage read is in flight — the root layout
  // uses this to keep the splash wordmark up until we actually know.
  loggedIn: boolean | null;
  login: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);

  useEffect(() => {
    getStoredLoggedIn().then(setLoggedIn);
  }, []);

  async function login() {
    await setStoredLoggedIn(true);
    setLoggedIn(true);
  }

  async function logout() {
    await setStoredLoggedIn(false);
    setLoggedIn(false);
  }

  return <AuthContext.Provider value={{ loggedIn, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
