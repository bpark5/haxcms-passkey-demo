import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createPasskeyApi } from "../server/passkey-api.mjs";
import { createVercelPasskeyHandler } from "../server/vercel-passkey-handler.mjs";

const origin = "http://localhost:8000";

async function call(api, path, { method = "GET", cookie, body, requestOrigin = origin } = {}) {
  let issuedCookie;
  const context = {
    path,
    query: {},
    method,
    protocol: "http",
    host: "localhost:8000",
    req: Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
    cookies: {
      get: () => cookie,
      set: (_name, value) => { issuedCookie = value; },
    },
    is: () => !!body,
    get: name => name === "origin" ? requestOrigin : undefined,
    set: () => {},
    app: { emit: (_event, error) => { throw error; } },
  };
  await api(context, () => assert.fail(`Unexpected fall-through for ${context.path}`));
  return { status: context.status || 200, body: context.body, cookie: issuedCookie };
}

async function signIn(api, username = "admin", password = "demo123") {
  return call(api, "/demo-api/session", { method: "POST", body: { username, password } });
}

function registrationResponse(options, expectedOrigin = origin) {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const cose = isoCBOR.encode(new Map([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")],
  ]));
  const id = randomBytes(32);
  const authData = Buffer.concat([
    createHash("sha256").update(options.rp.id).digest(),
    Buffer.from([0x45]), // User present, user verified, and attested credential data included.
    Buffer.alloc(4), // Signature counter.
    Buffer.alloc(16), // AAGUID.
    Buffer.from([0, id.length]),
    id,
    cose,
  ]);
  const attestationObject = isoCBOR.encode(new Map([
    ["fmt", "none"], ["attStmt", new Map()], ["authData", authData],
  ]));
  return {
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(JSON.stringify({
        type: "webauthn.create", origin: expectedOrigin, challenge: options.challenge,
      })).toString("base64url"),
      attestationObject: Buffer.from(attestationObject).toString("base64url"),
    },
  };
}

test("only admin can sign in and enroll a durable passkey with a single-use session challenge", async () => {
  const directory = await mkdtemp(join(tmpdir(), "haxcms-passkeys-"));
  const filename = join(directory, "accounts.json");
  const previousAccount = {
    userHandle: randomBytes(32).toString("base64url"),
    passkeys: [{ credentialId: "previous-account-credential" }],
  };
  let time = Date.now();
  const restart = () => createPasskeyApi({ directory, now: () => time });

  try {
    await writeFile(filename, JSON.stringify({ version: 1, accounts: { "demo-001": previousAccount } }));
    let api = restart();
    const options = cookie => call(api, "/demo-api/passkeys/options", { method: "POST", cookie });
    const verify = (cookie, body) => call(api, "/demo-api/passkeys", { method: "POST", cookie, body });
    const view = async cookie => (await call(api, "/demo-api/session", { cookie })).body.account;

    assert.equal((await options()).status, 401);
    assert.equal((await signIn(api, "admin", "wrong-password")).status, 401);
    assert.equal((await signIn(api, "alice", "alice-passkey-demo")).status, 401);
    assert.equal((await signIn(api, "bob", "bob-passkey-demo")).status, 401);
    assert.equal((await signIn(api, "alice", "demo123")).status, 401);
    assert.equal((await call(api, "/demo-api/session", {
      method: "POST", requestOrigin: "https://example.com",
      body: { username: "admin", password: "demo123" },
    })).status, 403);
    assert.equal((await call(api, "/%2epasskey-data/accounts.json")).status, 404);

    const admin = (await signIn(api)).cookie;
    const otherSession = (await signIn(api)).cookie;
    assert.ok(admin && otherSession && admin !== otherSession);
    assert.deepEqual(await view(admin), { username: "admin", passkeys: [] });

    const expired = (await options(admin)).body;
    time += 120_001;
    assert.match((await verify(admin, registrationResponse(expired))).body.message, /expired/);

    const adminOptions = (await options(admin)).body;
    assert.equal(adminOptions.user.name, "admin");
    assert.notEqual(adminOptions.user.id, previousAccount.userHandle);
    assert.deepEqual(adminOptions.excludeCredentials, []);
    const credential = registrationResponse(adminOptions);
    await options(otherSession);
    assert.equal((await verify(otherSession, credential)).status, 400);
    assert.match((await verify(otherSession, credential)).body.message, /already used/);
    assert.equal((await verify(admin, credential)).status, 201);
    assert.equal((await verify(admin, credential)).status, 400);
    assert.deepEqual((await options(admin)).body.excludeCredentials.map(item => item.id), [credential.id]);

    const data = JSON.parse(await readFile(filename, "utf8"));
    assert.deepEqual(data.accounts["demo-001"], previousAccount);
    const stored = data.accounts["demo-admin"].passkeys;
    assert.deepEqual(stored.map(item => item.credentialId), [credential.id]);
    assert.ok(stored[0].publicKeyCose);
    assert.equal(stored[0].counter, 0);

    api = restart();
    assert.equal(await view(admin), null);
    const newSession = (await signIn(api)).cookie;
    const adminView = await view(newSession);
    assert.deepEqual(adminView.passkeys.map(item => item.credentialId), [credential.id]);
    assert.equal(adminView.passkeys[0].publicKeyCose, undefined);
    assert.equal((await call(api, "/demo-api/session", { method: "DELETE", cookie: newSession })).cookie, null);
    assert.equal(await view(newSession), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
