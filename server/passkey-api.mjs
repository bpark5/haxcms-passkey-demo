import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { createLocalPasskeyStateFactory } from "./local-passkey-state.mjs";
import { privateDirectory } from "./passkey-store.mjs";

const challengeLifetime = 120_000;
const sessionLifetime = 8 * 60 * 60 * 1000;
export const apiPath = "/demo-api";
const cookieName = "haxcms_passkey_session";
const signInCookie = "haxcms_passkey_sign_in";
const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,31}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const derivePassword = promisify(scrypt);
const routes = {
  "/session": ["GET", "POST", "DELETE"],
  "/signup": ["POST"],
  "/passkey-sign-in/options": ["POST"],
  "/passkey-sign-in": ["POST"],
  "/passkeys/options": ["POST"],
  "/passkeys": ["POST", "PATCH", "DELETE"],
};

function readToken(context, name, options) {
  const cookie = context.cookies.get(name, options);
  if (typeof cookie !== "string") return undefined;
  // The original admin sessions used an unprefixed token.
  if (tokenPattern.test(cookie)) return { username: "admin", id: cookie };
  const [username, id, extra] = cookie.split(".");
  if (!extra && usernamePattern.test(username) && tokenPattern.test(id) && cookie === `${username}.${id}`) {
    return { username, id };
  }
}

function createToken(username) {
  const id = randomBytes(32).toString("base64url");
  return { id, value: username === "admin" ? id : `${username}.${id}` };
}

function normalizeUsername(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function requestError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readJSON(context) {
  if (!context.is("application/json")) throw requestError(415, "Send an application/json body.");
  const chunks = [];
  let size = 0;
  for await (const chunk of context.req || []) {
    size += chunk.length;
    if (size > 32_768) throw requestError(413, "Request is too large.");
    chunks.push(chunk);
  }
  let result;
  try {
    result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw requestError(400, "Invalid JSON request.");
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw requestError(400, "Send a JSON object.");
  }
  return result;
}

export function createPasskeyApi({
  directory,
  now = Date.now,
  pathPrefix = apiPath,
  createState = createLocalPasskeyStateFactory({ directory, now }),
  requestOrigin = context => `${context.protocol}://${context.host}`,
  allowedOrigin = origin => /^https?:\/\/localhost(?::\d+)?$/.test(origin),
} = {}) {
  const demoSalt = randomBytes(16).toString("base64url");
  const demoPassword = { salt: demoSalt, hash: scryptSync("demo123", demoSalt, 32).toString("base64url") };
  const stateFor = username => createState(username === "admin" ? "demo-admin" : `user:${username}`);

  async function accountSummary(username, state) {
    const { passkeys } = await state.account();
    return {
      username,
      passkeys: passkeys.map(({ credentialId, createdAt, name }) => ({ credentialId, createdAt, name })),
    };
  }

  async function deleteSession(token) {
    if (token) await stateFor(token.username).deleteSession(token.id);
  }

  async function signIn(context, username, state, previousToken, options) {
    const account = await accountSummary(username, state);
    const token = createToken(username);
    await deleteSession(previousToken);
    await state.createSession(token.id, sessionLifetime);
    context.cookies.set(cookieName, token.value, { ...options, maxAge: sessionLifetime });
    context.body = { account };
  }

  async function signInWithPasskey(context, route, origin, sessionToken, cookieOptions) {
    const rpID = new URL(origin).hostname;
    const attempt = readToken(context, signInCookie, cookieOptions);
    const attemptState = attempt && stateFor(attempt.username);
    const pending = attempt && await attemptState.consumeSignInChallenge(attempt.id);
    if (route.endsWith("/options")) {
      const { username: submittedUsername } = await readJSON(context);
      const username = normalizeUsername(submittedUsername);
      if (!usernamePattern.test(username)) {
        throw requestError(401, "Passkey sign-in isn't available for this username.");
      }
      const state = stateFor(username);
      if (username !== "admin" && !await state.password()) {
        throw requestError(401, "Passkey sign-in isn't available for this username.");
      }
      const { userHandle, passkeys } = await state.account();
      if (!passkeys.length) {
        throw requestError(404, "No passkey is enrolled for this account. Sign in with your password to add one.");
      }
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        timeout: challengeLifetime,
        allowCredentials: passkeys.map(({ credentialId, transports }) => ({ id: credentialId, transports })),
      });
      const token = createToken(username);
      await state.saveSignInChallenge(token.id, {
        challenge: options.challenge, origin, userHandle, expiresAt: now() + challengeLifetime,
      }, challengeLifetime);
      context.cookies.set(signInCookie, token.value, { ...cookieOptions, maxAge: challengeLifetime });
      context.body = options;
      return;
    }

    context.cookies.set(signInCookie, null, cookieOptions);
    if (!pending || pending.origin !== origin || pending.expiresAt <= now()) {
      throw requestError(400, "The passkey sign-in request expired or was already used. Try again.");
    }
    const state = attemptState;
    const response = await readJSON(context);
    const { userHandle, passkeys } = await state.account();
    const credential = passkeys.find(passkey => passkey.credentialId === response.id);
    const returnedHandle = response.response && response.response.userHandle;
    if (pending.userHandle !== userHandle || !credential || !response.response ||
      (returnedHandle != null && returnedHandle !== pending.userHandle)) {
      throw requestError(401, "This passkey isn't enrolled for this account.");
    }

    let result;
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: pending.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: credential.credentialId,
          publicKey: Buffer.from(credential.publicKeyCose, "base64url"),
          counter: credential.counter,
        },
      });
    } catch {
      throw requestError(401, "Could not verify the passkey. Try again.");
    }
    if (!result.verified) throw requestError(401, "Could not verify the passkey. Try again.");
    if (pending.expiresAt <= now() || !await state.updateCounter(credential, result.authenticationInfo.newCounter)) {
      throw requestError(401, "The passkey sign-in request expired or changed. Try again.");
    }
    await signIn(context, attempt.username, state, sessionToken, cookieOptions);
  }

  return async (context, next) => {
    let path;
    try {
      path = decodeURIComponent(context.path);
    } catch {
      context.status = 400;
      return;
    }
    // The dev server can serve hidden files, including sources referenced by inline module requests.
    const inlineSources = new URLSearchParams(context.querystring).getAll("source");
    if ([path, ...inlineSources].some(value => value.toLowerCase().split(/[/\\]/).some(part =>
      part === privateDirectory || part === ".vercel" || part === ".env" || part.startsWith(".env.")))) {
      context.status = 404;
      return;
    }

    if (!path.startsWith(pathPrefix + "/")) return next();
    context.type = "application/json";
    context.set("Cache-Control", "no-store");
    const route = path.slice(pathPrefix.length);
    const methods = Object.hasOwn(routes, route) ? routes[route] : undefined;
    const origin = requestOrigin(context);

    try {
      if (!allowedOrigin(origin)) throw requestError(403, "Open the demo on its configured origin.");
      if (!methods) throw requestError(404, "Demo endpoint not found.");
      if (!methods.includes(context.method)) {
        context.set("Allow", methods.join(", "));
        throw requestError(405, "Method not allowed.");
      }
      if (context.method !== "GET" && context.get("origin") !== origin) {
        throw requestError(403, "This request must come from the demo page.");
      }

      const cookieOptions = {
        signed: false, httpOnly: true, sameSite: "strict", path: pathPrefix, secure: context.protocol === "https",
      };
      const session = readToken(context, cookieName, cookieOptions);
      if (route === "/signup") {
        const { username: submittedUsername, password } = await readJSON(context);
        const username = normalizeUsername(submittedUsername);
        if (!usernamePattern.test(username)) {
          throw requestError(400, "Use 3 to 32 letters, numbers, hyphens, or underscores. Start with a letter or number.");
        }
        if (typeof password !== "string" || !password) {
          throw requestError(400, "Enter a password.");
        }
        if (password.length > 128) {
          throw requestError(400, "Use a password of at most 128 characters.");
        }
        const state = stateFor(username);
        if (username === "admin" || await state.password()) {
          throw requestError(409, "That username is already taken.");
        }
        const salt = randomBytes(16).toString("base64url");
        const hash = (await derivePassword(password, salt, 32)).toString("base64url");
        if (!await state.createAccount({ salt, hash })) {
          throw requestError(409, "That username is already taken.");
        }
        await signIn(context, username, state, session, cookieOptions);
        context.status = 201;
        return;
      }
      if (route === "/session") {
        if (context.method === "GET") {
          const state = session && stateFor(session.username);
          const active = state && await state.hasSession(session.id);
          context.body = { account: active ? await accountSummary(session.username, state) : null };
        } else if (context.method === "DELETE") {
          await deleteSession(session);
          context.cookies.set(cookieName, null, cookieOptions);
          context.body = { account: null };
        } else {
          const { username: submittedUsername, password } = await readJSON(context);
          const username = normalizeUsername(submittedUsername);
          const state = usernamePattern.test(username) && stateFor(username);
          const passwordRecord = username === "admin" ? demoPassword : state && await state.password();
          const { salt, hash } = passwordRecord || demoPassword;
          const valid = typeof password === "string" && password.length <= 128 &&
            timingSafeEqual(await derivePassword(password, salt, 32), Buffer.from(hash, "base64url"));
          if (!passwordRecord || !valid) {
            throw requestError(401, "Username or password was incorrect.");
          }
          await signIn(context, username, state, session, cookieOptions);
        }
        return;
      }
      if (route.startsWith("/passkey-sign-in")) {
        await signInWithPasskey(context, route, origin, session, cookieOptions);
        return;
      }

      const state = session && stateFor(session.username);
      if (!state || !await state.hasSession(session.id)) {
        throw requestError(401, "Your session expired. Sign in again.");
      }
      const { username, id: token } = session;
      if (context.method === "PATCH") {
        const { credentialId, name } = await readJSON(context);
        const trimmedName = typeof name === "string" ? name.trim() : "";
        if (typeof credentialId !== "string" || !credentialId) {
          throw requestError(400, "Send the credential ID of the passkey to rename.");
        }
        if (!trimmedName || trimmedName.length > 80) {
          throw requestError(400, "Enter a passkey name between 1 and 80 characters.");
        }
        const renamed = await state.renamePasskey(token, credentialId, trimmedName);
        if (renamed === "expired") throw requestError(401, "Your session ended. Sign in again.");
        if (renamed === "missing") throw requestError(404, "This passkey isn't enrolled for this account.");
        context.body = { account: await accountSummary(username, state) };
        return;
      }
      if (context.method === "DELETE") {
        const { credentialId } = await readJSON(context);
        if (typeof credentialId !== "string" || !credentialId) {
          throw requestError(400, "Send the credential ID of the passkey to remove.");
        }
        const removed = await state.removePasskey(token, credentialId);
        if (removed === "expired") throw requestError(401, "Your session ended. Sign in again.");
        if (removed === "missing") throw requestError(404, "This passkey isn't enrolled for this account.");
        context.body = { account: await accountSummary(username, state) };
        return;
      }
      const rpID = new URL(origin).hostname;
      if (route === "/passkeys/options") {
        const { userHandle, passkeys } = await state.account();
        const options = await generateRegistrationOptions({
          rpID,
          rpName: "HAXCMS Passkey Demo",
          userID: Buffer.from(userHandle, "base64url"),
          userName: username,
          timeout: challengeLifetime,
          attestationType: "none",
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          excludeCredentials: passkeys.map(passkey => ({
            id: passkey.credentialId,
            transports: passkey.transports,
          })),
        });
        const registration = { challenge: options.challenge, origin, expiresAt: now() + challengeLifetime };
        if (!await state.saveChallenge(token, registration, challengeLifetime)) {
          throw requestError(401, "Your session ended. Sign in again.");
        }
        context.body = options;
        return;
      }

      const registration = await state.consumeChallenge(token);
      if (!registration || registration.origin !== origin || registration.expiresAt <= now()) {
        throw requestError(400, "The passkey request expired or was already used. Try again.");
      }

      const response = await readJSON(context);
      if (registration.expiresAt <= now()) {
        throw requestError(400, "The passkey request expired. Try again.");
      }
      let result;
      try {
        result = await verifyRegistrationResponse({
          response,
          expectedChallenge: registration.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        throw requestError(400, "Could not verify the passkey. Try again.");
      }
      if (!result.verified) throw requestError(400, "Could not verify the passkey. Try again.");

      const { credential } = result.registrationInfo;
      const saved = await state.addPasskey(token, {
        credentialId: credential.id,
        publicKeyCose: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: credential.transports || [],
        createdAt: new Date(now()).toISOString(),
      });
      if (saved === "expired") throw requestError(401, "Your session ended. Sign in again.");
      if (saved === "duplicate") throw requestError(409, "This passkey is already enrolled.");
      context.status = 201;
      context.body = { account: await accountSummary(username, state) };
    } catch (error) {
      if (!error.status) context.app.emit("error", error, context);
      context.status = error.status || 500;
      context.body = { message: error.status ? error.message : "Unable to complete the request." };
    }
  };
}
