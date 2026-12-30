// Firebase-Konfiguration für Finanzplan (sidkioku-financingbudget)
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyB1BEnsWm39z8rDlG5sGMJQiYxoZqWKfCQ',
  authDomain: 'sidkioku-financingbudget.firebaseapp.com',
  projectId: 'sidkioku-financingbudget',
  storageBucket: 'sidkioku-financingbudget.firebasestorage.app',
  messagingSenderId: '145539810815',
  appId: '1:145539810815:web:e7675da2037f47e65b13ca',
  measurementId: 'G-DQK9LKQ7CX'
};

export const FIREBASE_SDK_VERSION = '11.6.0';

/**
 * Checks whether placeholder values have been replaced with a real Firebase project config.
 */
export function isFirebaseConfigured() {
  const { apiKey, authDomain, projectId, appId } = FIREBASE_CONFIG;
  if (!apiKey || !authDomain || !projectId || !appId) return false;
  return (
    !apiKey.startsWith('DEIN_') &&
    !authDomain.startsWith('DEIN_') &&
    !projectId.startsWith('DEIN_') &&
    !appId.startsWith('DEINE_')
  );
}
