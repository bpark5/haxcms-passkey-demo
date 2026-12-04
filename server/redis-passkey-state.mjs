import { randomBytes } from "node:crypto";

const saveChallengeWithSession = `
  if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
  redis.call('PSETEX', KEYS[2], ARGV[1], ARGV[2])
  return 1
`;
const saveCredentialWithSession = `
  if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
  return redis.call('HSETNX', KEYS[2], ARGV[1], ARGV[2])
`;
const renameCredentialWithSession = `
  if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
  local stored = redis.call('HGET', KEYS[2], ARGV[1])
  if not stored then return 0 end
  local credential = cjson.decode(stored)
  credential.name = ARGV[2]
  redis.call('HSET', KEYS[2], ARGV[1], cjson.encode(credential))
  return 1
`;
const removeCredentialWithSession = `
  if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
  return redis.call('HDEL', KEYS[2], ARGV[1])
`;
const updateCredentialCounter = `
  local stored = redis.call('HGET', KEYS[1], ARGV[1])
  if not stored then return 0 end
  local credential = cjson.decode(stored)
  if credential.counter ~= tonumber(ARGV[2]) then return 0 end
  local nextCounter = tonumber(ARGV[3])
  if credential.counter ~= nextCounter then
    credential.counter = nextCounter
    redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(credential))
  end
  return 1
`;

/** Scope credentials, sessions, and challenges to an account on this relying party. */
export function createRedisPasskeyState({ url, token, rpID, accountId, fetchImpl = globalThis.fetch }) {
  const prefix = `haxcms-passkey:v1:${rpID}:${accountId}`;
  const passwordKey = prefix + ":password";
  const userHandleKey = prefix + ":user-handle";
  const credentialsKey = prefix + ":passkeys";
  const sessionKey = id => prefix + ":session:" + id;
  const challengeKey = id => prefix + ":challenge:" + id;
  const signInKey = id => prefix + ":sign-in:" + id;

  async function redis(...command) {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Passkey store returned HTTP ${response.status}.`);
    const data = await response.json();
    if (data.error || !Object.hasOwn(data, "result")) throw new Error("Passkey store command failed.");
    return data.result;
  }

  async function getUserHandle() {
    const stored = await redis("GET", userHandleKey);
    if (stored) return stored;
    const candidate = randomBytes(32).toString("base64url");
    const created = await redis("SET", userHandleKey, candidate, "NX");
    return created === "OK" ? candidate : redis("GET", userHandleKey);
  }

  return {
    async password() {
      const stored = await redis("GET", passwordKey);
      return stored ? JSON.parse(stored) : undefined;
    },
    async createAccount(password) {
      return (await redis("SET", passwordKey, JSON.stringify(password), "NX")) === "OK";
    },
    async account() {
      const [userHandle, values] = await Promise.all([
        getUserHandle(), redis("HVALS", credentialsKey),
      ]);
      const passkeys = values.map(value => {
        const credential = JSON.parse(value);
        // Redis Lua's JSON encoder represents an empty transports array as an object.
        if (!Array.isArray(credential.transports)) credential.transports = [];
        return credential;
      });
      return { userHandle, passkeys };
    },
    saveSignInChallenge: (id, challenge, lifetime) =>
      redis("SET", signInKey(id), JSON.stringify(challenge), "PX", lifetime),
    async consumeSignInChallenge(id) {
      const value = await redis("GETDEL", signInKey(id));
      return value ? JSON.parse(value) : undefined;
    },
    async updateCounter(credential, counter) {
      const updated = await redis("EVAL", updateCredentialCounter, 1, credentialsKey,
        credential.credentialId, credential.counter, counter);
      return updated === 1;
    },
    hasSession: async id => !!id && (await redis("EXISTS", sessionKey(id))) === 1,
    createSession: (id, lifetime) => redis("SET", sessionKey(id), accountId, "PX", lifetime),
    async deleteSession(id) {
      if (id) await redis("DEL", sessionKey(id), challengeKey(id));
    },
    async saveChallenge(id, registration, lifetime) {
      return (await redis("EVAL", saveChallengeWithSession, 2, sessionKey(id), challengeKey(id),
        lifetime, JSON.stringify(registration))) === 1;
    },
    async consumeChallenge(id) {
      const value = await redis("GETDEL", challengeKey(id));
      return value ? JSON.parse(value) : undefined;
    },
    async addPasskey(id, passkey) {
      const saved = await redis("EVAL", saveCredentialWithSession, 2, sessionKey(id), credentialsKey,
        passkey.credentialId, JSON.stringify(passkey));
      if (saved === -1) return "expired";
      return saved === 1 ? "saved" : "duplicate";
    },
    async renamePasskey(id, credentialId, name) {
      const renamed = await redis("EVAL", renameCredentialWithSession, 2,
        sessionKey(id), credentialsKey, credentialId, name);
      if (renamed === -1) return "expired";
      return renamed === 1 ? "renamed" : "missing";
    },
    async removePasskey(id, credentialId) {
      const removed = await redis("EVAL", removeCredentialWithSession, 2,
        sessionKey(id), credentialsKey, credentialId);
      if (removed === -1) return "expired";
      return removed === 1 ? "removed" : "missing";
    },
  };
}
