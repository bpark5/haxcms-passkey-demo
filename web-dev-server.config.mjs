import { createPasskeyApi } from "./server/passkey-api.mjs";

// Vercel Dev changes the upstream Host header to its loopback proxy target.
function requestOrigin(context) {
  const originalHost = process.env.VERCEL_CLI_VERSION && context.get("x-vercel-deployment-url");
  return `${context.protocol}://${originalHost || context.host}`;
}

export default {
  hostname: "localhost",
  open: false,
  watch: true,
  dedupe: true,
  // Vercel Dev reserves /demo-api for the rewrites to its hosted function.
  middleware: [createPasskeyApi({ pathPrefix: "/local-demo-api", requestOrigin })],
  nodeResolve: {
    exportConditions: ["browser", "development"],
  },
};
