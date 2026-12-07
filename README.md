# HAXCMS Passkey Demo

A Lit web component for password sign-in, passkey enrollment, and passkey sign-in. The login card uses the HAXCMS settings panel's design tokens, icons, and avatar.

## Try the live demo

1. Open the [HAXCMS Passkey Demo on Vercel](https://haxcms-passkey-demo.vercel.app) and choose **Create account**.
2. Choose a username and password, then select **Add a passkey** and complete your browser's prompt. The saved passkey appears under **Account security**.
3. Sign out, enter the same username, and choose **Next**. Complete the automatic passkey prompt to sign back in.
4. To see account separation, sign out and create a second account. Choose **Not now** at the enrollment prompt to see its empty passkey list.

## Run locally

Use Node.js 22 or later and a browser with WebAuthn support.

```sh
npm ci
npm start
```

Open [http://localhost:8000](http://localhost:8000). Use the `localhost` hostname because the server uses it as the WebAuthn relying party ID. `npm start -- --port 8001` runs the same demo on a different port. The GitHub Pages build shows the interface. The local development server and Vercel provide the sign-in and enrollment API.

Use **Create account** to choose a username and password. Usernames are case-insensitive and can contain 3–32 letters, numbers, hyphens, or underscores, starting with a letter or number. Any nonempty password up to 128 characters works. The built-in account remains available for demonstrations.

| Username | Password |
| --- | --- |
| `admin` | `demo123` |

## Run with Vercel Dev

From the repository root, run `vercel dev --local --listen 127.0.0.1:3000` and open [http://localhost:3000](http://localhost:3000). Keep `localhost` in the browser URL for WebAuthn, even if the terminal shows `127.0.0.1`.

Vercel Dev starts the web development server on its assigned port. The browser uses `/local-demo-api` on `localhost`, so sign-in and passkey enrollment use the local store in `.passkey-data` without Redis. Deployed sites use `/demo-api`, which Vercel rewrites to the hosted function. [Vercel Dev documentation](https://vercel.com/docs/cli/dev)

Changes to backend modules restart the local server automatically. Sign in again after a restart because local sessions are held in memory.

## Run on Vercel

1. Use the connected Vercel project for this repository. `vercel.json` runs `npm ci`, builds the frontend into `public`, and rewrites the existing `/demo-api/*` endpoints to the Node.js function in `api/passkeys.js`.
2. In the Vercel Marketplace, connect an Upstash Redis database to this project for the environment you intend to deploy. The function reads `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. It also supports the `KV_REST_API_URL` and `KV_REST_API_TOKEN` pair used by some Vercel integrations. Keep the token in the project's server environment variables. [Upstash's Vercel setup guide](https://upstash.com/docs/redis/howto/vercelintegration)
3. Leave Vercel's system environment variables enabled. On production, the function automatically recognizes the domain reported by `VERCEL_PROJECT_PRODUCTION_URL`. If you use another alias or want to lock enrollment to a specific domain, set `PASSKEY_ORIGIN` to its exact HTTPS origin, such as `https://passkeys.example.com`. Apply the setting to the environment serving that domain. [Vercel's system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)
4. Deploy the updated code after connecting Redis or changing environment variables. Open the connected HTTPS domain, create an account, and enroll a passkey. To confirm persistence, sign out, redeploy, and sign in again on the same domain. [Vercel's environment variables](https://vercel.com/docs/environment-variables)

WebAuthn binds a passkey to its relying party hostname. Use the same hostname across deployments to keep access to its enrollments. `localhost` and each deployed hostname have separate account stores. Anyone who signs in to the shared `admin` demo account can manage that account’s passkeys. Use a personal demo account to keep your enrollments separate. Use Vercel Deployment Protection if access should be limited to your team. [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection)

## Demo passkey enrollment and sign-in

1. Choose **Create account** and submit your username and password. The demo signs you in and offers to add a passkey. Select **Add a passkey** and complete the browser prompt, or select **Not now** to continue to **Account security** and enroll later.
2. Sign out, enter your username, and choose **Next**. If your account has a passkey, the browser opens its passkey prompt automatically. Complete the prompt to sign in.
3. Cancel the prompt to use your password or choose **Sign in with a passkey** to retry. Accounts without an enrolled passkey go directly to the password screen.
4. Sign out and create a second account on the same domain. Its **Account security** page starts with an empty passkey list. Restart the server and sign back in to the first account to confirm its passkey is still there.

To remove an enrollment, open **Account security**, select the trash icon next to the passkey, and confirm **Delete passkey**. The server removes that credential from the account. You can still sign in with your password. If you delete the last passkey, the enrollment offer returns the next time you sign in with your password. The passkey provider may still display its copy until you remove it there.

If you need a software authenticator, open Chrome DevTools' **WebAuthn** panel and add a CTAP2 virtual authenticator. Enable resident keys, user verification, and automatic user presence. Leave the virtual authenticator disabled to demo your device's passkey prompt.

## What the backend stores

Password and successful passkey sign-ins create the same server-side session with an HTTP-only cookie. On Vercel, the cookie also requires HTTPS. The server binds enrollment challenges to the signed-in session. For passkey sign-in, it resolves the entered username, offers only that account's credentials, and binds the challenge to the account's user handle and a temporary browser cookie. Both challenges expire after two minutes and are consumed on the first verification attempt. SimpleWebAuthn checks the challenge, origin, relying party ID, and user verification. During passkey sign-in it also verifies the assertion against the stored public key and counter before the server updates that counter and starts the session.

Locally, the server keeps sessions and pending challenges in memory and persists accounts and their credentials in `.passkey-data/accounts.json`. The development server blocks requests for that directory. On Vercel, Redis keeps sessions and challenges with expiration times and persists accounts and credentials across function instances and redeploys. Redis consumes each challenge atomically so simultaneous verification requests cannot reuse it.

Both stores persist a salted scrypt password hash for each created account and a random WebAuthn user handle. Each account’s passkeys include the credential ID, base64url-encoded COSE public key, signature counter, transports, enrollment timestamp, and optional display name. The private key stays with the passkey provider.

## Future HAXCMS integration

For step-up verification, HAXCMS could issue a fresh, single-use assertion challenge for the signed-in account and requested save scope. After looking up the credential under that account, HAXCMS would verify the assertion with the stored public key and counter, save the updated counter, and call the existing custom-code nonce issuer. The save request would continue to use the `X-HAXCMS-Reauthentication` header.

## Checks

- `npm test` runs the backend enrollment checks and the Chrome component tests.
- `npm run build` builds the static demo and generates its component manifest.
- `hax audit` checks DDD and HAX conventions.

If the browser tests cannot find Chrome, set `CHROME_PATH` to the Chrome or Chromium executable.

## Credits

A brighter future dreamed and developed by the Penn State [HAXTheWeb](https://hax.psu.edu/) initiative.
