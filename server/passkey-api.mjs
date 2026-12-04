import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { createLocalPasskeyState } from "./local-passkey-state.mjs";
import { privateDirectory } from "./passkey-store.mjs";

const challengeLifetime = 120_000;
const sessionLifetime = 8 * 60 * 60 * 1000;
export const apiPath = "/demo-api";
const cookieName = "haxcms_passkey_session";
const signInCookie = "haxcms_passkey_sign_in";
const routes = {
  "/session": ["GET", "POST", "DELETE"],
  "/passkey-sign-in/options": ["POST"],
  "/passkey-sign-in": ["POST"],
  "/passkeys/options": ["POST"],
  "/passkeys": ["POST", "PATCH", "DELETE"],
};

function readToken(context, name, options) {
  const cookie = context.cookies.get(name, options);
  return /^[A-Za-z0-9_-]{43}$/.test(cookie) ? cookie : undefined;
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
  state = createLocalPasskeyState({ directory, now }),
  requestOrigin = context => `${context.protocol}://${context.host}`,
  allowedOrigin = origin => /^https?:\/\/localhost(?::\d+)?$/.test(origin),
} = {}) {
  const username = "admin";
  const salt = randomBytes(16);
  const hash = scryptSync("demo123", salt, 32);

  async function accountSummary() {
    const { passkeys } = await state.account();
    return {
      username,
      passkeys: passkeys.map(({ credentialId, createdAt, name }) => ({ credentialId, createdAt, name })),
    };
  }

  async function signIn(context, previousToken, options) {
    const account = await accountSummary();
    const token = randomBytes(32).toString("base64url");
    await state.deleteSession(previousToken);
    await state.createSession(token, sessionLifetime);
    context.cookies.set(cookieName, token, { ...options, maxAge: sessionLifetime });
    context.body = { account };
  }

  async function signInWithPasskey(context, route, origin, sessionToken, cookieOptions) {
    const rpID = new URL(origin).hostname;
    const attempt = readToken(context, signInCookie, cookieOptions);
    const pending = attempt && await state.consumeSignInChallenge(attempt);
    if (route.endsWith("/options")) {
      const { username: submittedUsername } = await readJSON(context);
      if (submittedUsername !== username) {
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
      const id = randomBytes(32).toString("base64url");
      await state.saveSignInChallenge(id, {
        challenge: options.challenge, origin, userHandle, expiresAt: now() + challengeLifetime,
      }, challengeLifetime);
      context.cookies.set(signInCookie, id, { ...cookieOptions, maxAge: challengeLifetime });
      context.body = options;
      return;
    }

    context.cookies.set(signInCookie, null, cookieOptions);
    if (!pending || pending.origin !== origin || pending.expiresAt <= now()) {
      throw requestError(400, "The passkey sign-in request expired or was already used. Try again.");
    }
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
    await signIn(context, sessionToken, cookieOptions);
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
      const token = readToken(context, cookieName, cookieOptions);
      if (route === "/session") {
        if (context.method === "GET") {
          const active = await state.hasSession(token);
          context.body = { account: active ? await accountSummary() : null };
        } else if (context.method === "DELETE") {
          await state.deleteSession(token);
          context.cookies.set(cookieName, null, cookieOptions);
          context.body = { account: null };
        } else {
          const { username: submittedUsername, password } = await readJSON(context);
          const valid = typeof password === "string" && password.length <= 128 &&
            timingSafeEqual(scryptSync(password, salt, 32), hash);
          if (submittedUsername !== username || !valid) {
            throw requestError(401, "Username or password was incorrect.");
          }
          await signIn(context, token, cookieOptions);
        }
        return;
      }
      if (route.startsWith("/passkey-sign-in")) {
        await signInWithPasskey(context, route, origin, token, cookieOptions);
        return;
      }

      if (!await state.hasSession(token)) throw requestError(401, "Your session expired. Sign in again.");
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
        context.body = { account: await accountSummary() };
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
        context.body = { account: await accountSummary() };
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
      context.body = { account: await accountSummary() };
    } catch (error) {
      if (!error.status) context.app.emit("error", error, context);
      context.status = error.status || 500;
      context.body = { message: error.status ? error.message : "Unable to complete the request." };
    }
  };
}
