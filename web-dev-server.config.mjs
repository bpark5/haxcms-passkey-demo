import { createPasskeyApi } from "./server/passkey-api.mjs";
import { createRecoveryMailer } from "./server/recovery-mail.mjs";
import { parseOrigin, relyingPartyID } from "./server/webauthn-config.mjs";

// Vercel Dev forwards requests from its public localhost port to another local port.
const originSetting = process.env.PASSKEY_ORIGIN === undefined && process.env.VERCEL_CLI_VERSION
  ? "http://localhost:3000" : process.env.PASSKEY_ORIGIN;
const origin = parseOrigin(originSetting, true);
if (originSetting !== undefined && (!origin || origin.hostname !== "localhost")) {
  throw new Error("PASSKEY_ORIGIN for the development server must be a localhost origin.");
}
const rpID = relyingPartyID(new URL("http://localhost"), process.env.PASSKEY_RP_ID);
if (!rpID) throw new Error("PASSKEY_RP_ID for the development server must be localhost.");

export default {
  hostname: "localhost",
  open: false,
  watch: true,
  dedupe: true,
  // Vercel Dev reserves /demo-api for the rewrites to its hosted function.
  middleware: [createPasskeyApi({
    pathPrefix: "/local-demo-api", origin: origin && origin.origin, rpID,
    sendRecoveryCode: (_email, code) => console.log(`Demo recovery code: ${code}`),
    ...createRecoveryMailer(process.env),
  })],
  nodeResolve: {
    exportConditions: ["browser", "development"],
  },
};
