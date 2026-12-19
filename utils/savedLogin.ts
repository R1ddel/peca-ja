/**
 * Credenciais salvas localmente (AsyncStorage) quando o usuário marca “Lembrar de mim”.
 * Escopos: cliente, equipe do comércio, entregador.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type SavedLoginScope = 'customer' | 'staff' | 'driver';

export type SavedLogin = {
  email: string;
  password: string;
  savedAt?: string;
};

const KEY: Record<SavedLoginScope, string> = {
  customer: '@pecaja_saved_login_customer_v1',
  staff: '@pecaja_saved_login_staff_v1',
  driver: '@pecaja_saved_login_driver_v1',
};

export async function getSavedLogin(scope: SavedLoginScope): Promise<SavedLogin | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY[scope]);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLogin>;
    const email = String(parsed?.email || '').trim().toLowerCase();
    if (!email) return null;
    return {
      email,
      password: String(parsed?.password || ''),
      savedAt: parsed?.savedAt,
    };
  } catch {
    return null;
  }
}

export async function saveLogin(
  scope: SavedLoginScope,
  email: string,
  password?: string
): Promise<void> {
  const payload: SavedLogin = {
    email: email.trim().toLowerCase(),
    password: String(password || ''),
    savedAt: new Date().toISOString(),
  };
  await AsyncStorage.setItem(KEY[scope], JSON.stringify(payload));
}

export async function clearSavedLogin(scope: SavedLoginScope): Promise<void> {
  await AsyncStorage.removeItem(KEY[scope]);
}
