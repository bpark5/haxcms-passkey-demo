import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createPasskeyApi } from "../server/passkey-api.mjs";
import { createVercelPasskeyHandler } from "../server/vercel-passkey-handler.mjs";

const origin = "http://localhost:8000";

async function call(api, path, { method = "GET", cookie, attempt, body, requestOrigin = origin } = {}) {
  let issuedCookie;
  let issuedAttempt;
  const context = {
    path,
    query: {},
    method,
    protocol: "http",
    host: "localhost:8000",
    req: Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
    cookies: {
      get: name => name === "haxcms_passkey_sign_in" ? attempt : cookie,
      set(name, value) {
        if (name === "haxcms_passkey_sign_in") issuedAttempt = value;
        else issuedCookie = value;
      },
    },
    is: () => !!body,
    get: name => name === "origin" ? requestOrigin : undefined,
    set: () => {},
    app: { emit: (_event, error) => { throw error; } },
  };
  await api(context, () => assert.fail(`Unexpected fall-through for ${context.path}`));
  return { status: context.status || 200, body: context.body, cookie: issuedCookie, attempt: issuedAttempt };
}

async function signIn(api, username = "admin", password = "demo123") {
  return call(api, "/local-demo-api/session", { method: "POST", body: { username, password } });
}

function registrationResponse(options, expectedOrigin = origin,
  { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })) {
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

function assertion(options, credentialId, userHandle, privateKey, originUrl = origin, counter = 1) {
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(options.rpId).digest(), Buffer.from([0x05]), Buffer.alloc(4),
  ]);
  authenticatorData.writeUInt32BE(counter, 33);
  const clientDataJSON = Buffer.from(JSON.stringify({
    type: "webauthn.get", origin: originUrl, challenge: options.challenge,
  }));
  const signature = sign("sha256", Buffer.concat([
    authenticatorData, createHash("sha256").update(clientDataJSON).digest(),
  ]), privateKey);
  return {
    id: credentialId, rawId: credentialId, type: "public-key", clientExtensionResults: {},
    response: {
      userHandle,
      authenticatorData: authenticatorData.toString("base64url"),
      clientDataJSON: clientDataJSON.toString("base64url"),
      signature: signature.toString("base64url"),
    },
  };
}

test("the built-in admin can enroll a durable passkey with a single-use session challenge", async () => {
  const directory = await mkdtemp(join(tmpdir(), "haxcms-passkeys-"));
  const filename = join(directory, "accounts.json");
  const previousAccount = {
    userHandle: randomBytes(32).toString("base64url"),
    passkeys: [{ credentialId: "previous-account-credential" }],
  };
  let time = Date.now();
  const restart = () => createPasskeyApi({ directory, now: () => time, pathPrefix: "/local-demo-api" });

  try {
    await writeFile(filename, JSON.stringify({ version: 1, accounts: { "demo-001": previousAccount } }));
    let api = restart();
    const options = cookie => call(api, "/local-demo-api/passkeys/options", { method: "POST", cookie });
    const verify = (cookie, body) => call(api, "/local-demo-api/passkeys", { method: "POST", cookie, body });
    const view = async cookie => (await call(api, "/local-demo-api/session", { cookie })).body.account;
    const loginOptions = (username = "admin") => call(api, "/local-demo-api/passkey-sign-in/options", {
      method: "POST", body: { username },
    });
    const passkeyLogin = (attempt, body) => call(api, "/local-demo-api/passkey-sign-in", { method: "POST", attempt, body });

    assert.equal((await options()).status, 401);
    assert.equal((await loginOptions()).status, 404);
    assert.equal((await signIn(api, "admin", "wrong-password")).status, 401);
    assert.equal((await signIn(api, "alice", "alice-passkey-demo")).status, 401);
    assert.equal((await signIn(api, "bob", "bob-passkey-demo")).status, 401);
    assert.equal((await signIn(api, "alice", "demo123")).status, 401);
    assert.equal((await call(api, "/local-demo-api/session", {
      method: "POST", requestOrigin: "https://example.com",
      body: { username: "admin", password: "demo123" },
    })).status, 403);
    assert.equal((await call(api, "/%2epasskey-data/accounts.json")).status, 404);
    assert.equal((await call(api, "/%2eenv.local")).status, 404);
    assert.equal((await call(api, "/%2evercel/repo.json")).status, 404);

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
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const credential = registrationResponse(adminOptions, origin, keys);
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

    const rename = (credentialId, name, cookie) => call(api, "/local-demo-api/passkeys", {
      method: "PATCH", body: { credentialId, name }, cookie,
    });
    assert.equal((await rename(credential.id, "Laptop")).status, 401);
    assert.equal((await rename(credential.id, "   ", admin)).status, 400);
    assert.equal((await rename(credential.id, "x".repeat(81), admin)).status, 400);
    assert.equal((await rename(previousAccount.passkeys[0].credentialId, "Other", admin)).status, 404);
    assert.equal((await rename(credential.id, "  Laptop  ", admin)).body.account.passkeys[0].name, "Laptop");

    api = restart();
    assert.equal(await view(admin), null);
    const unknownAccount = await loginOptions("alice");
    assert.equal(unknownAccount.status, 401);
    assert.equal(unknownAccount.attempt, undefined);
    assert.equal(unknownAccount.body.allowCredentials, undefined);
    const expiredLogin = await loginOptions();
    time += 120_001;
    assert.equal((await passkeyLogin(expiredLogin.attempt, {})).status, 400);
    const loginAttempt = await loginOptions();
    assert.deepEqual(loginAttempt.body.allowCredentials.map(item => item.id), [credential.id]);
    const proof = assertion(loginAttempt.body, credential.id, adminOptions.user.id, keys.privateKey);
    assert.equal((await passkeyLogin(undefined, proof)).status, 400);
    const rejected = await passkeyLogin(loginAttempt.attempt, {
      ...proof, response: { ...proof.response, signature: "AA" },
    });
    assert.equal(rejected.status, 401);
    assert.equal(rejected.cookie, undefined);
    assert.equal((await passkeyLogin(loginAttempt.attempt, proof)).status, 400);

    const wrongUser = await loginOptions();
    const wrongUserProof = assertion(wrongUser.body, credential.id, previousAccount.userHandle, keys.privateKey);
    assert.equal((await passkeyLogin(wrongUser.attempt, wrongUserProof)).status, 401);
    const nextAttempt = await loginOptions();
    const nextProof = assertion(nextAttempt.body, credential.id, undefined, keys.privateKey);
    const accepted = await passkeyLogin(nextAttempt.attempt, nextProof);
    assert.equal(accepted.status, 200);
    assert.equal((await passkeyLogin(nextAttempt.attempt, nextProof)).status, 400);
    assert.equal(JSON.parse(await readFile(filename, "utf8")).accounts["demo-admin"].passkeys[0].counter, 1);
    const newSession = accepted.cookie;
    const adminView = await view(newSession);
    assert.deepEqual(adminView.passkeys.map(item => item.credentialId), [credential.id]);
    assert.equal(adminView.passkeys[0].publicKeyCose, undefined);
    assert.equal(adminView.passkeys[0].name, "Laptop");
    const second = registrationResponse((await options(newSession)).body);
    assert.equal((await verify(newSession, second)).status, 201);
    const remove = (credentialId, cookie, requestOrigin) => call(api, "/local-demo-api/passkeys", {
      method: "DELETE", body: { credentialId }, cookie, requestOrigin,
    });
    assert.equal((await remove(credential.id)).status, 401);
    assert.equal((await remove(credential.id, newSession, "https://example.com")).status, 403);
    assert.equal((await remove(previousAccount.passkeys[0].credentialId, newSession)).status, 404);
    const deleted = await remove(credential.id, newSession);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body.account.passkeys.map(item => item.credentialId), [second.id]);
    const afterDelete = await loginOptions();
    const deletedProof = assertion(afterDelete.body, credential.id, undefined, keys.privateKey, origin, 2);
    assert.equal((await passkeyLogin(afterDelete.attempt, deletedProof)).status, 401);
    assert.equal((await call(api, "/local-demo-api/session", { method: "DELETE", cookie: newSession })).cookie, null);
    assert.equal(await view(newSession), null);
    api = restart();
    const reloaded = await view((await signIn(api)).cookie);
    assert.deepEqual(reloaded.passkeys.map(item => item.credentialId), [second.id]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function redisDouble() {
  const strings = new Map();
  const hashes = new Map();
  return async (url, options) => {
    assert.equal(url, "https://redis.example.com");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    const [command, key, ...args] = JSON.parse(options.body);
    let result;
    switch (command) {
      case "GET":
        result = strings.get(key) || null;
        break;
      case "SET": {
        const [value, mode, ttl] = args;
        if (mode === "PX") assert.equal(ttl, key.includes(":sign-in:") ? 120_000 : 8 * 60 * 60 * 1000);
        result = mode === "NX" && strings.has(key) ? null : "OK";
        if (result) strings.set(key, value);
        break;
      }
      case "EXISTS":
        result = Number(strings.has(key));
        break;
      case "DEL":
        result = [key, ...args].filter(id => strings.delete(id)).length;
        break;
      case "GETDEL":
        result = strings.get(key) || null;
        strings.delete(key);
        break;
      case "HVALS":
        result = [...(hashes.get(key) || new Map()).values()];
        break;
      case "EVAL": {
        const [keyCount, session, target, field, value] = args;
        if (keyCount === 1) {
          assert.match(key, /HGET/);
          const [hashKey, credentialId, previous, next] = args.slice(1);
          const hash = hashes.get(hashKey);
          const current = JSON.parse(hash.get(credentialId));
          result = Number(current.counter === previous);
          if (result && previous !== next) hash.set(credentialId, JSON.stringify({ ...current, counter: next }));
          break;
        }
        assert.equal(keyCount, 2);
        if (key.includes("PSETEX")) {
          assert.equal(field, 120_000);
          result = Number(strings.has(session));
          if (result) strings.set(target, value);
        } else if (key.includes("HDEL")) {
          const hash = hashes.get(target);
          result = strings.has(session) ? Number(!!hash && hash.delete(field)) : -1;
        } else if (key.includes("HGET")) {
          const hash = hashes.get(target);
          if (!strings.has(session)) {
            result = -1;
          } else if (!hash || !hash.has(field)) {
            result = 0;
          } else {
            hash.set(field, JSON.stringify({ ...JSON.parse(hash.get(field)), name: value }));
            result = 1;
          }
        } else {
          assert.match(key, /HSETNX/);
          const hash = hashes.get(target) || new Map();
          result = strings.has(session) ? Number(!hash.has(field)) : -1;
          if (result === 1) {
            hash.set(field, value);
            hashes.set(target, hash);
          }
        }
        break;
      }
      default:
        assert.fail(`Unexpected Redis command ${command}`);
    }
    return Response.json({ result });
  };
}

test("Vercel accepts the production domain and persists sessions and enrollments across function instances", async () => {
  const productionOrigin = "https://passkeys.example.com";
  const previewOrigin = "https://preview-demo.vercel.app";
  const env = {
    VERCEL_ENV: "production",
    VERCEL_PROJECT_PRODUCTION_URL: new URL(productionOrigin).host,
    VERCEL_URL: new URL(previewOrigin).host,
    UPSTASH_REDIS_REST_URL: "https://redis.example.com",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
  };
  const redis = redisDouble();
  const coldStart = () => createVercelPasskeyHandler(env, redis);
  const request = (handler, path, {
    method = "GET", cookie, body, host = productionOrigin, requestOrigin = host,
  } = {}) => handler(new Request(host + path, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }));

  const handler = coldStart();
  const credentials = { username: "admin", password: "demo123" };
  const loginPath = "/api/passkeys?route=session";
  const optionsPath = "/api/passkeys?route=options";
  const verifyPath = "/api/passkeys?route=register";
  assert.equal((await request(createVercelPasskeyHandler({}), loginPath)).status, 503);
  assert.equal((await request(handler, loginPath, { host: "https://other.example.com" })).status, 403);
  const override = createVercelPasskeyHandler({ ...env, PASSKEY_ORIGIN: previewOrigin }, redis);
  assert.equal((await request(override, loginPath)).status, 403);
  assert.equal((await request(override, loginPath, { host: previewOrigin })).status, 200);
  assert.equal((await request(handler, optionsPath, { method: "POST" })).status, 401);
  assert.equal((await request(handler, loginPath, {
    method: "POST", body: credentials, requestOrigin: previewOrigin,
  })).status, 403);

  const login = await request(handler, loginPath, { method: "POST", body: credentials });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("Set-Cookie");
  assert.match(setCookie, /Path=\/demo-api; Max-Age=28800; HttpOnly; Secure; SameSite=Strict/);
  const cookie = setCookie.split(";")[0];
  assert.deepEqual(await login.json(), { account: { username: "admin", passkeys: [] } });

  const issued = await request(coldStart(), optionsPath, { method: "POST", cookie });
  assert.equal(issued.status, 200);
  const options = await issued.json();
  assert.equal(options.rp.id, "passkeys.example.com");

  const wrongOrigin = registrationResponse(options, previewOrigin);
  assert.equal((await request(coldStart(), verifyPath, { method: "POST", cookie, body: wrongOrigin })).status, 400);
  const refreshed = await request(coldStart(), optionsPath, { method: "POST", cookie });
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credential = registrationResponse(await refreshed.json(), productionOrigin, keys);
  const results = await Promise.all([
    request(coldStart(), verifyPath, { method: "POST", cookie, body: credential }),
    request(coldStart(), verifyPath, { method: "POST", cookie, body: credential }),
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 400]);

  const account = await request(coldStart(), "/demo-api/session", { cookie });
  assert.equal(account.headers.get("cache-control"), "no-store");
  const listings = (await account.json()).account.passkeys;
  assert.deepEqual(listings.map(item => item.credentialId), [credential.id]);
  assert.equal(listings[0].publicKeyCose, undefined);
  const rename = await request(coldStart(), verifyPath, {
    method: "PATCH", cookie, body: { credentialId: credential.id, name: "Security key" },
  });
  assert.equal(rename.status, 200);
  assert.equal((await rename.json()).account.passkeys[0].name, "Security key");
  const newOptions = await request(coldStart(), optionsPath, { method: "POST", cookie });
  assert.equal((await newOptions.json()).user.id, options.user.id);

  const preview = await request(coldStart(), loginPath, { cookie, host: previewOrigin });
  assert.deepEqual(await preview.json(), { account: null });
  const logout = await request(coldStart(), loginPath, { method: "DELETE", cookie });
  assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
  assert.deepEqual(await (await request(coldStart(), loginPath, { cookie })).json(), { account: null });

  const attempt = await request(coldStart(), "/api/passkeys?route=sign-in-options", {
    method: "POST", body: { username: "admin" },
  });
  assert.equal(attempt.status, 200);
  const attemptCookie = attempt.headers.get("set-cookie").split(";")[0];
  const signInOptions = await attempt.json();
  assert.deepEqual(signInOptions.allowCredentials.map(item => item.id), [credential.id]);
  const proof = assertion(signInOptions, credential.id, options.user.id, keys.privateKey, productionOrigin);
  const submitProof = () => request(coldStart(), "/api/passkeys?route=sign-in", {
    method: "POST", cookie: attemptCookie, body: proof,
  });
  const accepted = await submitProof();
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).account.passkeys[0].name, "Security key");
  assert.equal((await submitProof()).status, 400);
  const sessionCookie = accepted.headers.getSetCookie().find(header => header.startsWith("haxcms_passkey_session="));
  assert.match(sessionCookie, /Secure; SameSite=Strict/);
  const activeCookie = sessionCookie.split(";")[0];
  assert.equal((await (await request(coldStart(), loginPath, { cookie: activeCookie })).json()).account.username, "admin");
  const deletion = await request(coldStart(), verifyPath, {
    method: "DELETE", cookie: activeCookie, body: { credentialId: credential.id },
  });
  assert.equal(deletion.status, 200);
  const reloaded = await request(coldStart(), loginPath, { cookie: activeCookie });
  assert.deepEqual((await reloaded.json()).account.passkeys, []);
});

async function verifySelfServiceAccounts(start, originUrl) {
  let request = start();
  const chris = { username: "Chris", password: "c123" };
  const robin = { username: "robin", password: "robin-demo-password" };
  const signup = body => request("/signup", { method: "POST", body });
  const enroll = async (cookie, keys) => {
    const options = await request("/passkeys/options", { method: "POST", cookie });
    assert.equal(options.status, 200);
    const response = registrationResponse(options.body, originUrl, keys);
    const verified = await request("/passkeys", { method: "POST", cookie, body: response });
    assert.equal(verified.status, 201);
    return { options: options.body, id: response.id };
  };
  const signInOptions = username => request("/passkey-sign-in/options", { method: "POST", body: { username } });
  assert.equal((await signup({ ...chris, username: "../chris" })).status, 400);
  assert.equal((await signup({ ...chris, password: "" })).status, 400);
  assert.equal((await signup({ ...chris, password: "x".repeat(129) })).status, 400);
  assert.equal((await signup({ ...chris, username: "ADMIN" })).status, 409);
  const results = await Promise.all([signup(chris), signup({ ...chris, username: "chris" })]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const chrisAccount = results.find(result => result.status === 201);
  assert.deepEqual(chrisAccount.body.account, { username: "chris", passkeys: [] });
  const robinAccount = await signup(robin);
  assert.equal(robinAccount.status, 201);
  assert.equal((await signInOptions("robin")).status, 404);

  const chrisKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const first = await enroll(chrisAccount.cookie, chrisKeys);
  const second = await enroll(robinAccount.cookie, generateKeyPairSync("ec", { namedCurve: "P-256" }));
  assert.equal(first.options.user.name, "chris");
  assert.equal(second.options.user.name, "robin");
  assert.notEqual(first.options.user.id, second.options.user.id);
  for (const method of ["PATCH", "DELETE"]) {
    assert.equal((await request("/passkeys", {
      method, cookie: robinAccount.cookie, body: { credentialId: first.id, name: "Wrong owner" },
    })).status, 404);
  }

  request = start();
  const wrongPassword = await request("/session", {
    method: "POST", body: { username: "chris", password: robin.password },
  });
  assert.equal(wrongPassword.status, 401);
  const returnedRobin = await request("/session", { method: "POST", body: robin });
  assert.deepEqual(returnedRobin.body.account.passkeys.map(item => item.credentialId), [second.id]);
  const returnedChris = await request("/session", { method: "POST", body: chris });
  assert.deepEqual(returnedChris.body.account.passkeys.map(item => item.credentialId), [first.id]);
  const robinAttempt = await signInOptions("robin");
  assert.deepEqual(robinAttempt.body.allowCredentials.map(item => item.id), [second.id]);
  const wrongProof = assertion(robinAttempt.body, first.id, first.options.user.id, chrisKeys.privateKey, originUrl);
  assert.equal((await request("/passkey-sign-in", { method: "POST", attempt: robinAttempt.attempt, body: wrongProof })).status, 401);

  const chrisAttempt = await signInOptions("Chris");
  assert.deepEqual(chrisAttempt.body.allowCredentials.map(item => item.id), [first.id]);
  const proof = assertion(chrisAttempt.body, first.id, first.options.user.id, chrisKeys.privateKey, originUrl);
  const signedIn = await request("/passkey-sign-in", {
    method: "POST", cookie: returnedRobin.cookie, attempt: chrisAttempt.attempt, body: proof,
  });
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.account.username, "chris");
  assert.deepEqual(signedIn.body.account.passkeys.map(item => item.credentialId), [first.id]);
  assert.deepEqual((await request("/session", { cookie: returnedRobin.cookie })).body, { account: null });
}

test("local self-service accounts isolate credentials across a restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "haxcms-signup-"));
  try {
    await verifySelfServiceAccounts(() => {
      const api = createPasskeyApi({ directory, pathPrefix: "/local-demo-api" });
      return (path, options) => call(api, "/local-demo-api" + path, options);
    }, origin);
    const data = await readFile(join(directory, "accounts.json"), "utf8");
    assert.doesNotMatch(data, /"c123"|"robin-demo-password"/);
    assert.ok(JSON.parse(data).accounts["user:chris"].password.hash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("hosted self-service accounts isolate credentials across function instances", async () => {
  const hostedOrigin = "https://passkeys.example.com";
  const redis = redisDouble();
  const env = {
    PASSKEY_ORIGIN: hostedOrigin,
    UPSTASH_REDIS_REST_URL: "https://redis.example.com",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
  };
  await verifySelfServiceAccounts(() => {
    const handler = createVercelPasskeyHandler(env, redis);
    return async (path, { method = "GET", cookie, attempt, body } = {}) => {
      const cookies = [cookie && "haxcms_passkey_session=" + cookie, attempt && "haxcms_passkey_sign_in=" + attempt];
      const response = await handler(new Request(hostedOrigin + (path === "/signup" ? "/api/passkeys?route=signup" : "/demo-api" + path), {
        method,
        headers: { Origin: hostedOrigin, Cookie: cookies.filter(Boolean).join("; "), "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }));
      const issued = name => response.headers.getSetCookie().find(value => value.startsWith(name + "="))
        ?.split(";")[0].slice(name.length + 1);
      return { status: response.status, body: await response.json(),
        cookie: issued("haxcms_passkey_session"), attempt: issued("haxcms_passkey_sign_in") };
    };
  }, hostedOrigin);
});
