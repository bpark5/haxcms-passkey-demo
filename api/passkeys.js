import { createVercelPasskeyHandler } from "../server/vercel-passkey-handler.mjs";

export default { fetch: createVercelPasskeyHandler(process.env) };
