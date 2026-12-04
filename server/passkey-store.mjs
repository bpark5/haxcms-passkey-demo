import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const privateDirectory = ".passkey-data";

export function openPasskeyStore(directory, accountId) {
  const filename = join(directory, "accounts.json");
  mkdirSync(directory, { recursive: true, mode: 0o700 });

  function write(accounts) {
    const temporary = join(directory, `accounts-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify({ version: 1, accounts }, null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      renameSync(temporary, filename);
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  let accounts;
  try {
    const data = JSON.parse(readFileSync(filename, "utf8"));
    if (data.version !== 1 || !data.accounts || typeof data.accounts !== "object" ||
      Array.isArray(data.accounts) || Object.values(data.accounts).some(account => !account ||
        typeof account.userHandle !== "string" || !Array.isArray(account.passkeys))) {
      throw new Error("Unsupported passkey store format.");
    }
    accounts = data.accounts;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    accounts = {};
  }

  // Keep credentials from earlier demos under their original account IDs.
  if (!Object.hasOwn(accounts, accountId)) {
    accounts[accountId] = { userHandle: randomBytes(32).toString("base64url"), passkeys: [] };
    write(accounts);
  }

  function writePasskeys(id, passkeys) {
    const updated = { ...accounts, [id]: { ...accounts[id], passkeys } };
    write(updated);
    accounts = updated;
  }

  return {
    createAccount(id, password) {
      if (Object.hasOwn(accounts, id)) return false;
      const updated = {
        ...accounts,
        [id]: { userHandle: randomBytes(32).toString("base64url"), passkeys: [], password },
      };
      write(updated);
      accounts = updated;
      return true;
    },
    account(id) {
      return accounts[id];
    },
    updateCounter(id, credential, counter) {
      const account = accounts[id];
      const index = account.passkeys.findIndex(item => item.credentialId === credential.credentialId);
      const current = account.passkeys[index];
      if (!current || current.counter !== credential.counter) return false;
      if (current.counter === counter) return true;

      writePasskeys(id, account.passkeys.with(index, { ...current, counter }));
      return true;
    },
    add(id, passkey) {
      if (Object.values(accounts).some(account =>
        account.passkeys.some(existing => existing.credentialId === passkey.credentialId))) {
        return false;
      }
      writePasskeys(id, [...accounts[id].passkeys, passkey]);
      return true;
    },
    rename(id, credentialId, name) {
      const { passkeys } = accounts[id];
      const index = passkeys.findIndex(item => item.credentialId === credentialId);
      if (index === -1) return false;
      writePasskeys(id, passkeys.with(index, { ...passkeys[index], name }));
      return true;
    },
    remove(id, credentialId) {
      const { passkeys } = accounts[id];
      const remaining = passkeys.filter(item => item.credentialId !== credentialId);
      if (remaining.length === passkeys.length) return false;
      writePasskeys(id, remaining);
      return true;
    },
  };
}
