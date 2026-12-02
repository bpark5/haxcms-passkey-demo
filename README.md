# HAXCMS Passkey Demo

A Lit web component for password sign-in and passkey enrollment. The login card uses the HAXCMS settings panel's design tokens, icons, and avatar.

## Run locally

Use Node.js 22 or later and a browser with WebAuthn support.

```sh
npm ci
npm start
```

Open [http://localhost:8000](http://localhost:8000). Use the `localhost` hostname because the server uses it as the WebAuthn relying party ID. `npm start -- --port 8001` runs the same demo on a different port. The GitHub Pages build shows the interface. The local development server provides the sign-in and enrollment API.

| Username | Password |
| --- | --- |
| `admin` | `demo123` |

## Demo passkey enrollment

1. Sign in as `admin`. Select **Add a passkey** and complete the browser prompt. Expand **Credential ID** to see the saved enrollment.
2. Stop the dev server with Ctrl+C and run `npm start` again. Sign in as `admin` to confirm the same passkey is still listed.

If you need a software authenticator, open Chrome DevTools' **WebAuthn** panel and add a CTAP2 virtual authenticator. Enable resident keys, user verification, and automatic user presence. Leave the virtual authenticator disabled to demo your device's passkey prompt.

## What the backend stores

The password check creates a server-side session with an HTTP-only cookie. Sessions and pending registration challenges are held in memory. The server issues a new challenge for the signed-in session, expires it after two minutes, and consumes it on the first verification attempt. SimpleWebAuthn checks the challenge, origin, relying party ID, and user verification.

The store at `.passkey-data/accounts.json` persists a random WebAuthn user handle under the `demo-admin` account ID. Each enrollment stores the credential ID, base64url-encoded COSE public key, signature counter, transports, and enrollment timestamp. The development server blocks requests for the data directory. The private key stays with the passkey provider. Run one demo server per store.

## Future HAXCMS integration

For step-up verification, HAXCMS could issue a fresh, single-use assertion challenge for the signed-in account and requested save scope. After looking up the credential under that account, HAXCMS would verify the assertion with the stored public key and counter, save the updated counter, and call the existing custom-code nonce issuer. The save request would continue to use the `X-HAXCMS-Reauthentication` header. This demo ends at enrollment.

## Checks

- `npm test` runs the backend enrollment checks and the Chrome component tests.
- `npm run build` builds the static demo and generates its component manifest.
- `hax audit` checks DDD and HAX conventions.

If the browser tests cannot find Chrome, set `CHROME_PATH` to the Chrome or Chromium executable.

## Credits

A brighter future dreamed and developed by the Penn State [HAXTheWeb](https://hax.psu.edu/) initiative.
