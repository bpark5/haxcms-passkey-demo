import { fileURLToPath } from "node:url";
import { openPasskeyStore, privateDirectory } from "./passkey-store.mjs";

export function createLocalPasskeyStateFactory({ directory, now = Date.now } = {}) {
  const path = directory || fileURLToPath(new URL(`../${privateDirectory}/`, import.meta.url));
  const store = openPasskeyStore(path, "demo-admin");
  const sessions = new Map();
  const signInChallenges = new Map();

  return accountId => {
    const key = token => `${accountId}.${token}`;

    function currentSession(token) {
      const session = sessions.get(key(token));
      if (session && session.expiresAt > now()) return session;
      sessions.delete(key(token));
      return undefined;
    }

    return {
      password() {
        const account = store.account(accountId);
        return account && account.password;
      },
      createAccount: password => store.createAccount(accountId, password),
      account: () => store.account(accountId),
      saveSignInChallenge(token, challenge) {
        for (const [id, pending] of signInChallenges) {
          if (pending.expiresAt <= now()) signInChallenges.delete(id);
        }
        signInChallenges.set(key(token), challenge);
      },
      consumeSignInChallenge(token) {
        const challenge = signInChallenges.get(key(token));
        signInChallenges.delete(key(token));
        return challenge;
      },
      updateCounter: (credential, counter) => store.updateCounter(accountId, credential, counter),
      hasSession: token => !!currentSession(token),
      createSession(token, lifetime) {
        for (const [key, session] of sessions) {
          if (session.expiresAt <= now()) sessions.delete(key);
        }
        sessions.set(key(token), { expiresAt: now() + lifetime });
      },
      deleteSession: token => sessions.delete(key(token)),
      saveChallenge(token, registration) {
        const session = currentSession(token);
        if (!session) return false;
        session.registration = registration;
        return true;
      },
      consumeChallenge(token) {
        const session = currentSession(token);
        if (!session) return undefined;
        const registration = session.registration;
        delete session.registration;
        return registration;
      },
      addPasskey(token, passkey) {
        if (!currentSession(token)) return "expired";
        return store.add(accountId, passkey) ? "saved" : "duplicate";
      },
      renamePasskey(token, credentialId, name) {
        if (!currentSession(token)) return "expired";
        return store.rename(accountId, credentialId, name) ? "renamed" : "missing";
      },
      removePasskey(token, credentialId) {
        if (!currentSession(token)) return "expired";
        return store.remove(accountId, credentialId) ? "removed" : "missing";
      },
    };
  };
}
