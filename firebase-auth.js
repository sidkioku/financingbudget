// Firebase Auth & Cloud Firestore Integration für Finanzplan
import { FIREBASE_CONFIG, FIREBASE_SDK_VERSION, isFirebaseConfigured } from './firebase-config.js';

const SDK_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;

let firebaseApp = null;
let auth = null;
let db = null;
let authMod = null;
let fsMod = null;
let currentUser = null;
let authUnsub = null;
let docUnsub = null;
let saveTimer = null;

const authListeners = new Set();

const ERROR_MESSAGES_DE = {
  'auth/invalid-email': 'Bitte gib eine gültige E-Mail-Adresse ein.',
  'auth/user-disabled': 'Dieses Konto wurde deaktiviert.',
  'auth/user-not-found': 'Es wurde kein Konto mit dieser E-Mail gefunden.',
  'auth/wrong-password': 'Das Passwort ist nicht korrekt.',
  'auth/invalid-credential': 'E-Mail oder Passwort ist nicht korrekt.',
  'auth/email-already-in-use': 'Diese E-Mail-Adresse ist bereits registriert.',
  'auth/weak-password': 'Das Passwort muss mindestens 6 Zeichen lang sein.',
  'auth/too-many-requests': 'Zu viele Versuche. Bitte warte kurz und versuche es erneut.',
  'auth/network-request-failed': 'Netzwerkfehler. Bitte prüfe deine Internetverbindung.',
  'auth/operation-not-allowed': 'E-Mail/Passwort-Anmeldung ist in Firebase noch nicht aktiviert.',
  'auth/missing-email': 'Bitte gib zuerst deine E-Mail-Adresse ein.',
  'auth/configuration-not-found': 'Firebase Authentication ist in deinem Projekt noch nicht eingerichtet.'
};

function mapAuthError(err) {
  const code = err && typeof err === 'object' ? err.code : '';
  if (code && ERROR_MESSAGES_DE[code]) {
    return ERROR_MESSAGES_DE[code];
  }
  return (err && err.message) || 'Ein unbekannter Fehler ist aufgetreten.';
}

/**
 * Recursively strips undefined values (Firestore rejects undefined fields).
 */
function stripUndefined(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)).filter((item) => item !== undefined);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out;
  }
  return value;
}

function buildUserDocument(uid, stateObj, user) {
  const clean = stripUndefined({
    ownerUid: uid,
    email: String(user?.email || '').slice(0, 320),
    displayName: String(user?.displayName || '').slice(0, 120),
    updatedAt: Number.isFinite(stateObj?.updatedAt) ? stateObj.updatedAt : Date.now(),
    deletedIds: Array.isArray(stateObj?.deletedIds) ? stateObj.deletedIds.slice(0, 5000) : [],
    settings: {
      baseSalary: Number(stateObj?.settings?.baseSalary) || 0,
      monthlyBudget: Number(stateObj?.settings?.monthlyBudget) || 0,
      salaryDay: Number(stateObj?.settings?.salaryDay) || 20,
      creditCardDay: Number(stateObj?.settings?.creditCardDay) || 28
    },
    fixedBills: Array.isArray(stateObj?.fixedBills) ? stateObj.fixedBills.slice(0, 500) : [],
    annualBills: Array.isArray(stateObj?.annualBills) ? stateObj.annualBills.slice(0, 500) : [],
    months: stateObj?.months && typeof stateObj.months === 'object' ? stateObj.months : {},
    ...(stateObj?.plan && typeof stateObj.plan === 'object'
      ? {
          plan: {
            startCash: Number.isFinite(Number(stateObj.plan.startCash)) ? Number(stateObj.plan.startCash) : 0,
            targetAmount: Number.isFinite(Number(stateObj.plan.targetAmount))
              ? Math.max(0, Number(stateObj.plan.targetAmount))
              : 0,
            targetLabel: String(stateObj.plan.targetLabel || 'Sparziel').slice(0, 80),
            horizonMonths: Math.min(60, Math.max(1, Number(stateObj.plan.horizonMonths) || 10)),
            pauseScalable: Boolean(stateObj.plan.pauseScalable),
            items: Array.isArray(stateObj.plan.items) ? stateObj.plan.items.slice(0, 200) : []
          }
        }
      : {})
  });
  return clean;
}

function notifyAuthListeners(user) {
  for (const cb of authListeners) {
    try {
      cb(user);
    } catch {
      // Ignore individual listener errors
    }
  }
}

async function initFirebase() {
  if (!isFirebaseConfigured()) {
    return { configured: false, error: null };
  }

  try {
    const [appMod, importedAuthMod, importedFsMod] = await Promise.all([
      import(`${SDK_BASE}/firebase-app.js`),
      import(`${SDK_BASE}/firebase-auth.js`),
      import(`${SDK_BASE}/firebase-firestore.js`)
    ]);

    authMod = importedAuthMod;
    fsMod = importedFsMod;
    firebaseApp = appMod.initializeApp(FIREBASE_CONFIG);
    auth = authMod.getAuth(firebaseApp);
    db = fsMod.getFirestore(firebaseApp);

    if (authUnsub) authUnsub();
    authUnsub = authMod.onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      notifyAuthListeners(currentUser);
    });

    return { configured: true, error: null };
  } catch (err) {
    return { configured: true, error: mapAuthError(err) };
  }
}

const readyPromise = initFirebase();

const FinanzplanCloud = {
  ready: readyPromise,

  isConfigured() {
    return isFirebaseConfigured();
  },

  isReady() {
    return Boolean(auth && db);
  },

  getCurrentUser() {
    return currentUser;
  },

  onAuthChange(callback) {
    authListeners.add(callback);
    return () => authListeners.delete(callback);
  },

  mapAuthError,

  async register(email, password, displayName = '') {
    await readyPromise;
    if (!auth) throw new Error('Firebase ist noch nicht konfiguriert.');
    const cred = await authMod.createUserWithEmailAndPassword(auth, email.trim(), password);
    const cleanName = String(displayName || '').trim().slice(0, 120);
    if (cleanName && cred.user) {
      await authMod.updateProfile(cred.user, { displayName: cleanName });
    }
    currentUser = auth.currentUser || cred.user;
    notifyAuthListeners(currentUser);
    return currentUser;
  },

  async login(email, password) {
    await readyPromise;
    if (!auth) throw new Error('Firebase ist noch nicht konfiguriert.');
    const cred = await authMod.signInWithEmailAndPassword(auth, email.trim(), password);
    currentUser = cred.user;
    return currentUser;
  },

  async resetPassword(email) {
    await readyPromise;
    if (!auth) throw new Error('Firebase ist noch nicht konfiguriert.');
    await authMod.sendPasswordResetEmail(auth, email.trim());
  },

  async logout() {
    this.unsubscribeUserState();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (auth && authMod) {
      await authMod.signOut(auth);
    }
    currentUser = null;
  },

  async loadUserState(uid) {
    await readyPromise;
    if (!db || !uid) return null;
    const ref = fsMod.doc(db, 'users', uid);
    const snap = await fsMod.getDoc(ref);
    return snap.exists() ? snap.data() : null;
  },

  async saveUserStateNow(uid, stateObj, user = currentUser) {
    await readyPromise;
    if (!db || !uid) return false;
    const ref = fsMod.doc(db, 'users', uid);
    const payload = buildUserDocument(uid, stateObj, user);
    await fsMod.setDoc(ref, payload);
    return true;
  },

  scheduleSaveUserState(uid, stateObj, user = currentUser, delayMs = 350) {
    if (!db || !uid) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      this.saveUserStateNow(uid, stateObj, user).catch((err) => {
        console.warn('Firestore save failed:', err);
      });
    }, delayMs);
  },

  subscribeUserState(uid, onRemoteState, onError) {
    this.unsubscribeUserState();
    if (!db || !uid) return () => {};
    const ref = fsMod.doc(db, 'users', uid);
    docUnsub = fsMod.onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        onRemoteState(snap.data());
      },
      (err) => {
        if (onError) onError(err);
      }
    );
    return docUnsub;
  },

  unsubscribeUserState() {
    if (docUnsub) {
      docUnsub();
      docUnsub = null;
    }
  }
};

window.FinanzplanCloud = FinanzplanCloud;
window.dispatchEvent(new CustomEvent('finanzplan-cloud-ready'));
