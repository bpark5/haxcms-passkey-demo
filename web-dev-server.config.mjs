import { createPasskeyApi } from "./server/passkey-api.mjs";

export default {
  hostname: "localhost",
  open: false,
  watch: true,
  dedupe: true,
  middleware: [createPasskeyApi()],
  nodeResolve: {
    exportConditions: ["browser", "development"],
  },
};
