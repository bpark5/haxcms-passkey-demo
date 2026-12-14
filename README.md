# HAXCMS Passkey Demo

A Lit web component for password sign-in, passkey enrollment, and passkey sign-in. The login card uses the HAXCMS settings panel's design tokens, icons, and avatar.

## Try the live demo

This walkthrough applies once this version is deployed. You can also follow it locally.

1. Open the [HAXCMS Passkey Demo on Vercel](https://haxcms-passkey-demo.vercel.app) and choose **Create account**.
2. Choose a username and password, then select **Add a passkey**. Confirm your password and complete your browser's prompt. The saved passkey appears under **Account security**.
3. Sign out, enter the same username, and select **Next**. Choose **Sign in with a passkey** and pick the passkey for that username.
4. To see account separation, sign out and create a second account. Choose **Not now** at the enrollment prompt to see its empty passkey list.

## Run locally

Use Node.js 22 or later and a browser with WebAuthn support.

```sh
npm ci
npm start
```

Open [http://localhost:8000](http://localhost:8000). Use the `localhost` hostname because the server uses it as the WebAuthn relying party ID. `npm start -- --port 8001` runs the same demo on a different port. The GitHub Pages build shows the interface. The local development server and Vercel provide the sign-in and enrollment API.

Use **Create account** to choose a username and password. Usernames are case-insensitive and can contain 3–32 letters, numbers, hyphens, or underscores, starting with a letter or number. New accounts need a password between 2 and 128 characters. Existing accounts can still use their current passwords.

## Run with Vercel Dev

From the repository root, run `vercel dev --local --listen 127.0.0.1:3000` and open [http://localhost:3000](http://localhost:3000). Keep `localhost` in the browser URL for WebAuthn, even if the terminal shows `127.0.0.1`.

Vercel Dev starts the web development server on its assigned port. The browser uses `/local-demo-api` on `localhost`, so sign-in and passkey enrollment use the local store in `.passkey-data` without Redis. Vercel Dev defaults to the public origin `http://localhost:3000`. If you use another public port, set `PASSKEY_ORIGIN` to the exact browser origin when starting it. The local relying party ID is `localhost`. Deployed sites use `/demo-api`, which Vercel rewrites to the hosted function. [Vercel Dev documentation](https://vercel.com/docs/cli/dev)

Changes to backend modules restart the local server automatically. Sign in again after a restart because local sessions are held in memory.

## Run on Vercel

1. Use the connected Vercel project for this repository. `vercel.json` runs `npm ci`, builds the frontend into `public`, and rewrites the existing `/demo-api/*` endpoints to the Node.js function in `api/passkeys.js`.
2. In the Vercel Marketplace, connect an Upstash Redis database to this project for the environment you intend to deploy. The function reads `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. It also supports the `KV_REST_API_URL` and `KV_REST_API_TOKEN` pair used by some Vercel integrations. Keep the token in the project's server environment variables. [Upstash's Vercel setup guide](https://upstash.com/docs/redis/howto/vercelintegration)
3. Leave Vercel's system environment variables enabled. On production, the function automatically recognizes the domain reported by `VERCEL_PROJECT_PRODUCTION_URL`. If you use another alias or want to lock enrollment to a specific domain, set `PASSKEY_ORIGIN` to its exact HTTPS origin, such as `https://passkeys.example.com`. Set `PASSKEY_RP_ID` alongside `PASSKEY_ORIGIN` to specify an RP ID explicitly. Use the origin hostname or a registrable parent domain, without a scheme or port. The default RP ID is the origin hostname. Apply these settings to the environment serving that domain. [Vercel's system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)
4. Deploy the updated code after connecting Redis or changing environment variables. Open the connected HTTPS domain, create an account, and enroll a passkey. To confirm persistence, sign out, redeploy, and sign in again on the same domain. [Vercel's environment variables](https://vercel.com/docs/environment-variables)

WebAuthn binds a passkey to its relying party ID. Keep the existing origin and RP ID across updates to preserve access to enrollments. `localhost` and each deployed hostname have separate account stores. Use Vercel Deployment Protection if access should be limited to your team. [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection)

## Demo passkey enrollment and sign-in

1. Choose **Create account** and submit your username and password. The demo signs you in and offers to add a passkey. Select **Add a passkey** and confirm your password to enroll the first one, or choose **Not now** to enroll from **Account security** later.
2. To add another passkey, verify with one of the account's enrolled passkeys before completing enrollment.
3. To remove a passkey, choose its trash icon in **Account security**. You can confirm with your password or an enrolled passkey if another passkey will remain. Removing the last passkey requires your password. Your passkey provider may still display its copy until you remove it there.
4. To sign in with a passkey, enter your username, select **Next**, and choose **Sign in with a passkey**. Your browser may show passkeys for multiple accounts on the same site. Pick the passkey for the username you entered. If you cancel the prompt, you can try again or enter your password.

Choosing **Next** always brings up the same password screen and, in browsers with WebAuthn support, the same passkey button. The previous automatic prompt only appeared for enrolled accounts, which revealed whether a username had a passkey. The extra click keeps the sign-in choices the same for every username. The demo already enrolled discoverable credentials, so those passkeys still work with the browser's account picker.

If you need a software authenticator, open Chrome DevTools' **WebAuthn** panel and add a CTAP2 virtual authenticator. Enable resident keys, user verification, and automatic user presence. Leave the virtual authenticator disabled to demo your device's passkey prompt.

## Recover a lost passkey

1. In **Account security**, choose **Set up recovery email**, confirm your password, and enter the code sent to your inbox. You can do this even if your existing passkey is unavailable in that browser.
2. If you lose access to a passkey, sign in with your password. In **Account security**, choose **Can’t use your passkey?**, confirm your password, and request a code.
3. Enter the code and choose **Add a replacement passkey**. Complete the browser prompt. Enrollment revokes old sessions. The existing passkey entries stay available in **Account security**, where you can remove the lost one.

The demo saves one verified address per account. Until that address is set, someone who knows the account password can register an inbox they control. It does not provide a password reset or a way to replace that address.

Each code expires after ten minutes and is tied to the requesting session and purpose. An incorrect attempt consumes the code. Choose **Request a new code** in the code dialog to try again. You can request a replacement code for up to twenty minutes after confirming your password. Each resend replaces the previous code. The demo allows up to three code requests per account and ten per client address per ten minutes.

With `npm start` or Vercel Dev, the terminal prints the email code by default so you can try the flow without an email provider. To send real email locally or on Vercel, set these server environment variables. Hosted recovery is unavailable until all three are set.

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | Resend API key with permission to send email |
| `PASSKEY_RECOVERY_FROM` | Sender address on your verified Resend domain |
| `PASSKEY_RECOVERY_SECRET` | Random secret with at least 32 characters, shared by all instances |

[Resend email API](https://resend.com/docs/api-reference/emails/send-email)

## What the backend stores

Password and passkey sign-ins issue an HTTP-only, same-site session cookie. On Vercel it also requires HTTPS. The server stores SHA-256 digests of session tokens. A successful enrollment or removal invalidates all previous sessions for the account and gives the current browser a new eight-hour session. Renaming a passkey only changes its display name. **Log out** ends the current session. When updating an older hosted demo, users sign in again. The previous Redis session keys expire on their original TTL. Existing self-service accounts keep their credentials. Passkeys from the retired shared account remain separate from new accounts, including a new account named `admin`.

Fresh passkey checks are bound to the account, session, origin, and requested action, including the target credential for removals. The server consumes each challenge on the first verification attempt and gives the full authorization at most two minutes. Enrollment also requires a single-use registration challenge. Failed or canceled requests leave passkey enrollments and sessions unchanged.

Public passkey options are generated without an account lookup or a credential list. During verification the server checks the presented passkey and its user handle against the requested account. SimpleWebAuthn verifies the challenge, origin, relying party ID, user verification, and signature, and the server checks the stored counter.

The demo allows 30 password sign-in attempts per client address and 12 per normalized username per minute. Signup has its own budget of 8 attempts per address per minute, and issuing passkey sign-in options has a separate budget of 30 per address per minute. Password confirmations have a separate 12-attempt budget per account per minute. Rate-limited requests receive HTTP 429 with `Retry-After`.

The local server holds sessions, challenges, and rate limits in memory and persists accounts and credentials in `.passkey-data/accounts.json`. It blocks browser requests for that directory. On Vercel, Redis shares state and rate limits across function instances. It consumes challenges atomically and commits passkey changes and session revocation together.

Both stores persist a salted scrypt password hash for each created account, a random WebAuthn user handle, and a verified recovery email if the user sets one up. Pending email codes are stored as keyed digests. Each account’s passkeys include the credential ID, base64url-encoded COSE public key, signature counter, transports, enrollment timestamp, and optional display name. The private key stays with the passkey provider.

## Porting to HAXCMS core

Reuse HAXCMS’s existing identity, session, and rate-limiting infrastructure. Configure the WebAuthn origin and relying party ID for each deployment and keep both stable for enrolled passkeys. Use HAXCMS's account and password policies and session cookies. Keep the shared demo admin account and its legacy cookie format out of core.

## Future HAXCMS integration

For step-up verification, HAXCMS could issue a fresh, single-use assertion challenge for the signed-in account and requested save scope. After looking up the credential under that account, HAXCMS would verify the assertion with the stored public key and counter, save the updated counter, and call the existing custom-code nonce issuer. The save request would continue to use the `X-HAXCMS-Reauthentication` header.

## Checks

- `npm test` runs the backend enrollment checks and the Chrome component tests.
- `npm run build` builds the static demo and generates its component manifest.
- `hax audit` checks DDD and HAX conventions.

If the browser tests cannot find Chrome, set `CHROME_PATH` to the Chrome or Chromium executable.

## Credits

A brighter future dreamed and developed by the Penn State [HAXTheWeb](https://hax.psu.edu/) initiative.
