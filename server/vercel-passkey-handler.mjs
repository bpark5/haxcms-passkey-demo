import { isIP } from "node:net";
import { apiPath, createPasskeyApi } from "./passkey-api.mjs";
import { createRedisPasskeyState, createRedisRateLimiter } from "./redis-passkey-state.mjs";

const routes = {
  session: "/session", signup: "/signup", options: "/passkeys/options", register: "/passkeys",
  "sign-out-everywhere": "/session/everywhere", "verify-options": "/passkeys/verification/options",
  "sign-in-options": "/passkey-sign-in/options", "sign-in": "/passkey-sign-in",
};

function httpsOrigin(value) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.href === url.origin + "/") return url.origin;
  } catch {
    return undefined;
  }
}

function allowedOrigins(env) {
  if (env.PASSKEY_ORIGIN) return new Set([httpsOrigin(env.PASSKEY_ORIGIN)].filter(Boolean));
  const hosts = [env.VERCEL_URL, env.VERCEL_BRANCH_URL];
  if (env.VERCEL_ENV === "production") hosts.push(env.VERCEL_PROJECT_PRODUCTION_URL);
  return new Set(hosts.filter(Boolean).map(host => httpsOrigin("https://" + host)).filter(Boolean));
}

export function createVercelPasskeyHandler(env, fetchImpl = globalThis.fetch) {
  const origins = allowedOrigins(env);
  const upstashConfigured = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN;
  const redisURL = httpsOrigin(upstashConfigured ? env.UPSTASH_REDIS_REST_URL : env.KV_REST_API_URL);
  const redisToken = upstashConfigured ? env.UPSTASH_REDIS_REST_TOKEN : env.KV_REST_API_TOKEN;
  const handlers = new Map();

  return async request => {
    const url = new URL(request.url);
    const headers = new Headers({ "Cache-Control": "no-store" });
    const json = (body, status) => Response.json(body, { status, headers });

    if (!origins.size || !redisURL || !redisToken) {
      return json({ message: "The hosted demo is missing its Redis or HTTPS origin configuration." }, 503);
    }
    if (!origins.has(url.origin)) {
      return json({ message: "Open the demo on its configured HTTPS origin." }, 403);
    }
    let path = url.pathname;
    if (path === "/api/passkeys") {
      const route = url.searchParams.get("route");
      if (!Object.hasOwn(routes, route)) return json({ message: "Demo endpoint not found." }, 404);
      path = apiPath + routes[route];
    }

    if (!handlers.has(url.origin)) {
      handlers.set(url.origin, createPasskeyApi({
        allowedOrigin: origin => origin === url.origin,
        clientAddress: context => {
          const address = context.get("x-vercel-forwarded-for");
          return address && isIP(address) ? address : undefined;
        },
        limitAttempt: createRedisRateLimiter({
          url: redisURL, token: redisToken, rpID: url.hostname, fetchImpl,
        }),
        createState: accountId =>
          createRedisPasskeyState({ url: redisURL, token: redisToken, rpID: url.hostname, accountId, fetchImpl }),
      }));
    }
    const cookie = request.headers.get("cookie") || "";
    const context = {
      path,
      method: request.method,
      protocol: "https",
      host: url.host,
      req: request.body,
      get: name => request.headers.get(name),
      set: (name, value) => headers.set(name, value),
      is: type => (request.headers.get("content-type") || "").split(";")[0].trim() === type,
      cookies: {
        get(name) {
          const pair = cookie.split(";").map(item => item.trim())
            .find(item => item.startsWith(name + "="));
          return pair && pair.slice(name.length + 1);
        },
        set: (name, value, options) => {
          const maxAge = value ? options.maxAge / 1000 : 0;
          headers.append("Set-Cookie", `${name}=${value || ""}; Path=${options.path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`);
        },
      },
      app: { emit: (_event, error) => console.error(error.message) },
    };
    await handlers.get(url.origin)(context, () => {});
    return json(context.body || { message: "Demo endpoint not found." }, context.status || (context.body ? 200 : 404));
  };
}
