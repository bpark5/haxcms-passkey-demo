import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import { createLocalPasskeyState } from "./local-passkey-state.mjs";
import { privateDirectory } from "./passkey-store.mjs";

const challengeLifetime = 120_000;
const sessionLifetime = 8 * 60 * 60 * 1000;
export const apiPath = "/demo-api";
const cookieName = "haxcms_passkey_session";
const routes = {
  "/session": ["GET", "POST", "DELETE"],
  "/passkeys/options": ["POST"],
  "/passkeys": ["POST"],
};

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
  state = createLocalPasskeyState({ directory, now }),
  allowedOrigin = origin => /^http:\/\/localhost(?::\d+)?$/.test(origin),
} = {}) {
  const username = "admin";
  const salt = randomBytes(16);
  const hash = scryptSync("demo123", salt, 32);

  async function accountSummary() {
    const { passkeys } = await state.account();
    return {
      username,
      passkeys: passkeys.map(({ credentialId, createdAt }) => ({ credentialId, createdAt })),
    };
  }

  return async (context, next) => {
    let path;
    try {
      path = decodeURIComponent(context.path);
    } catch {
      context.status = 400;
      return;
    }
    // The dev server serves hidden directories, including files referenced by inline module requests.
    const inlineSources = new URLSearchParams(context.querystring).getAll("source");
    if ([path, ...inlineSources].some(value => typeof value === "string" &&
      value.toLowerCase().split(/[/\\]/).includes(privateDirectory))) {
      context.status = 404;
      return;
    }

    if (!path.startsWith(apiPath + "/")) return next();
    context.type = "application/json";
    context.set("Cache-Control", "no-store");
    const route = path.slice(apiPath.length);
    const methods = Object.hasOwn(routes, route) ? routes[route] : undefined;
    const origin = `${context.protocol}://${context.host}`;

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
        signed: false, httpOnly: true, sameSite: "strict", path: apiPath, secure: context.protocol === "https",
      };
      const cookie = context.cookies.get(cookieName, cookieOptions);
      const token = /^[A-Za-z0-9_-]{43}$/.test(cookie) ? cookie : undefined;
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
          const account = await accountSummary();
          const newToken = randomBytes(32).toString("base64url");
          await state.deleteSession(token);
          await state.createSession(newToken, sessionLifetime);
          context.cookies.set(cookieName, newToken, { ...cookieOptions, maxAge: sessionLifetime });
          context.body = { account };
        }
        return;
      }

      if (!await state.hasSession(token)) throw requestError(401, "Your session expired. Sign in again.");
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
