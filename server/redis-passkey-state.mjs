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

/** One durable account per relying party. Session and challenge keys expire independently. */
export function createRedisPasskeyState({ url, token, rpID, fetchImpl = globalThis.fetch }) {
  const prefix = `haxcms-passkey:v1:${rpID}:demo-admin`;
  const userHandleKey = prefix + ":user-handle";
  const credentialsKey = prefix + ":passkeys";
  const sessionKey = id => prefix + ":session:" + id;
  const challengeKey = id => prefix + ":challenge:" + id;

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
    async account() {
      const [userHandle, values] = await Promise.all([
        getUserHandle(), redis("HVALS", credentialsKey),
      ]);
      return { userHandle, passkeys: values.map(value => JSON.parse(value)) };
    },
    hasSession: async id => !!id && (await redis("EXISTS", sessionKey(id))) === 1,
    createSession: (id, lifetime) => redis("SET", sessionKey(id), "admin", "PX", lifetime),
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
  };
}
