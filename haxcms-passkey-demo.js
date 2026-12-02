/**
 * Copyright 2026 Brandon Park
 * @license Apache-2.0, see LICENSE for full text.
 */
import { LitElement, html } from "lit";
import { DDDSuper } from "@haxtheweb/d-d-d/d-d-d.js";
import { I18NMixin } from "@haxtheweb/i18n-manager/lib/I18NMixin.js";
import "@haxtheweb/rpg-character/rpg-character.js";
import "@haxtheweb/simple-fields/lib/simple-fields-field.js";
import "@haxtheweb/simple-icon/lib/simple-icon-lite.js";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { authenticationStyles } from "./lib/authentication-styles.js";
import { haxUiStyles } from "./lib/hax-ui-styles.js";

const icons = {
  key: new URL("./icons/key.svg", import.meta.url).href,
  login: new URL("./icons/login.svg", import.meta.url).href,
  visibility: new URL("./icons/visibility.svg", import.meta.url).href,
  visibilityOff: new URL("./icons/visibility-off.svg", import.meta.url).href,
};
const localesPath = new URL("./locales/", import.meta.url).href.slice(0, -1);
const demoAccount = { username: "admin", password: "demo123" };

/**
 * Password sign-in and passkey enrollment for the local HAXCMS demo.
 * @demo index.html
 * @element haxcms-passkey-demo
 */
export class HaxcmsPasskeyDemo extends DDDSuper(I18NMixin(LitElement)) {
  static get tag() {
    return "haxcms-passkey-demo";
  }

  static get properties() {
    return {
      ...super.properties,
      title: { type: String },
      _account: { state: true },
      _ready: { state: true },
      _busy: { state: true },
      _supported: { state: true },
      _showPassword: { state: true },
      _username: { state: true },
      _password: { state: true },
      _notice: { state: true },
      _error: { state: true },
    };
  }

  static get styles() {
    return [super.styles, haxUiStyles, authenticationStyles];
  }

  constructor() {
    super();
    this.title = "";
    this._account = null;
    this._busy = true;
    this._notice = "";
    this._error = "";
    this._username = "";
    this._password = "";
    this._showPassword = false;
    this.t = {
      ...this.t,
      loginTitle: "Login to HAX",
      loginDescription: "Enter your demo account username and password.",
      username: "Username",
      password: "Password",
      usernamePlaceholder: "Enter your username",
      passwordPlaceholder: "Enter your password",
      showPassword: "Show password",
      hidePassword: "Hide password",
      login: "Login",
      signingIn: "Signing in…",
      demoCredentials: "Demo credentials",
      accountTitle: "Account security",
      signedIn: "Signed in as",
      addPasskey: "Add a passkey",
      empty: "No passkeys enrolled.",
      passkey: "Passkey",
      credentialId: "Credential ID",
      signOut: "Sign out",
      passkeyPrompt: "Follow the prompt from your browser or device.",
      passkeyAdded: "Passkey added to this account.",
      passkeyCancelled: "The passkey prompt was canceled or timed out. You can try again.",
      passkeysUnsupported: "Passkeys are unavailable in this browser.",
      sessionExpired: "Your session ended. Sign in again.",
      serverUnavailable: "Start the local demo with npm start to sign in and enroll a passkey.",
      requestFailed: "Unable to complete the request. Try again.",
    };
    this.registerLocalization({
      context: this,
      localesPath,
    });
  }

  async firstUpdated() {
    try {
      const { account } = await this._request("/session");
      this._supported = browserSupportsWebAuthn();
      this._account = account;
      this._ready = true;
    } catch (error) {
      this._notice = error.status === 503 ? error.message : this.t.serverUnavailable;
    } finally {
      this._busy = false;
    }
  }

  render() {
    const account = this._account;
    return html`
      <div class="overlay">
        <main class="authentication-prompt" aria-labelledby="authentication-title">
          <header class="titlebar">
            <h1 id="authentication-title" tabindex="-1">
              <simple-icon-lite src=${icons.key} aria-hidden="true"></simple-icon-lite>
              ${account ? this.t.accountTitle : this.title || this.t.loginTitle}
            </h1>
          </header>
          <div class="prompt-content">
            <rpg-character seed=${account ? account.username : "admin"} height="95" width="75" aria-hidden="true"></rpg-character>
            <p class="welcome">
              ${account ? html`${this.t.signedIn} <strong>${account.username}</strong>.` : this.t.loginDescription}
            </p>
            ${this._error ? html`<p class="error-message" role="alert">${this._error}</p>` : ""}
            ${account ? this._renderAccount(account) : this._renderLogin()}
            <p class="welcome notice" role="status">${this._notice}</p>
          </div>
        </main>
      </div>
    `;
  }

  _renderLogin() {
    const disabled = this._busy || !this._ready;
    return html`
      <form @submit=${this._signIn} @keydown=${this._submitOnEnter}>
        <div class="field">
          <simple-fields-field id="username" label=${this.t.username}
            placeholder=${this.t.usernamePlaceholder} autocomplete="username"
            .value=${this._username} ?disabled=${disabled}
            @value-changed=${this._updateUsername}></simple-fields-field>
        </div>
        <div class="field password-input">
          <simple-fields-field id="password" label=${this.t.password}
            placeholder=${this.t.passwordPlaceholder} autocomplete="current-password"
            type=${this._showPassword ? "text" : "password"}
            .value=${this._password} ?disabled=${disabled}
            @value-changed=${this._updatePassword}></simple-fields-field>
          <button type="button" class="show-password" ?disabled=${disabled}
            aria-label=${this._showPassword ? this.t.hidePassword : this.t.showPassword}
            aria-pressed=${String(this._showPassword)} @click=${this._togglePassword}>
            <simple-icon-lite src=${this._showPassword ? icons.visibility : icons.visibilityOff}
              aria-hidden="true"></simple-icon-lite>
          </button>
        </div>
        <button class="continue-button" type="submit" ?disabled=${disabled || !this._username || !this._password}>
          <simple-icon-lite src=${icons.login} aria-hidden="true"></simple-icon-lite>
          ${this._ready && this._busy ? this.t.signingIn : this.t.login}
        </button>
      </form>
      <details class="demo-accounts">
        <summary>${this.t.demoCredentials}</summary>
        <dl>
          <div><dt>${demoAccount.username}</dt><dd><code>${demoAccount.password}</code></dd></div>
        </dl>
      </details>
    `;
  }

  _renderAccount(account) {
    return html`
      ${account.passkeys.length ? html`
        <ul class="passkeys" aria-label=${this.t.accountTitle}>
          ${account.passkeys.map(passkey => html`
            <li>
              <strong>${this.t.passkey}</strong>
              <time datetime=${passkey.createdAt}>${new Date(passkey.createdAt).toLocaleDateString()}</time>
              <details>
                <summary>${this.t.credentialId}</summary>
                <code>${passkey.credentialId}</code>
              </details>
            </li>
          `)}
        </ul>
      ` : html`<p class="welcome">${this.t.empty}</p>`}
      <div class="account-actions">
        <button class="continue-button" type="button" ?disabled=${this._busy || !this._supported}
          @click=${this._addPasskey}>
          <simple-icon-lite src=${icons.key} aria-hidden="true"></simple-icon-lite>
          ${this.t.addPasskey}
        </button>
        ${!this._supported ? html`<p class="welcome">${this.t.passkeysUnsupported}</p>` : ""}
        <button class="text-button" type="button" ?disabled=${this._busy} @click=${this._signOut}>
          ${this.t.signOut}
        </button>
      </div>
    `;
  }

  _updateUsername(event) {
    this._username = event.currentTarget.value || "";
  }

  _updatePassword(event) {
    this._password = event.currentTarget.value || "";
  }

  _togglePassword() {
    this._showPassword = !this._showPassword;
  }

  _submitOnEnter(event) {
    if (event.key === "Enter" && event.target.localName === "simple-fields-field") {
      event.preventDefault();
      event.currentTarget.requestSubmit();
    }
  }

  async _request(path, method = "GET", body) {
    const response = await globalThis.fetch(`/demo-api${path}`, {
      method,
      cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const type = response.headers.get("content-type") || "";
    if (!type.includes("application/json")) throw new Error(this.t.requestFailed);
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.message || this.t.requestFailed), {
      status: response.status,
    });
    return data;
  }

  async _signIn(event) {
    event.preventDefault();
    if (this._busy || !this._ready || !this._username || !this._password) return;
    this._busy = true;
    this._error = "";
    this._notice = "";
    try {
      const { account } = await this._request("/session", "POST", {
        username: this._username.trim(),
        password: this._password,
      });
      this._account = account;
      this._showPassword = false;
    } catch (error) {
      this._error = error.message;
    } finally {
      this._password = "";
      this._busy = false;
    }
    await this.updateComplete;
    this.renderRoot.querySelector(this._account ? "h1" : "#password").focus();
  }

  async _addPasskey() {
    if (this._busy || !this._account || !this._supported) return;
    this._busy = true;
    this._error = "";
    this._notice = this.t.passkeyPrompt;
    try {
      const optionsJSON = await this._request("/passkeys/options", "POST");
      const response = await startRegistration({ optionsJSON });
      const { account } = await this._request("/passkeys", "POST", response);
      this._account = account;
      this._notice = this.t.passkeyAdded;
    } catch (error) {
      this._notice = "";
      if (error.status === 401) {
        this._account = null;
        this._error = this.t.sessionExpired;
      } else if (error.name === "NotAllowedError") {
        this._notice = this.t.passkeyCancelled;
      } else {
        this._error = error.message;
      }
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    this.renderRoot.querySelector(this._account ? ".account-actions .continue-button" : "#username").focus();
  }

  async _signOut() {
    if (this._busy) return;
    this._busy = true;
    this._notice = "";
    this._error = "";
    try {
      await this._request("/session", "DELETE");
      this._account = null;
      this._username = "";
    } catch (error) {
      this._error = error.message;
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    this.renderRoot.querySelector(this._account ? ".text-button" : "#username").focus();
  }

  haxHooks() {
    return { gizmoRegistration: "haxgizmoRegistration" };
  }

  haxgizmoRegistration() {
    globalThis.dispatchEvent(new CustomEvent("i18n-manager-register-element", {
      detail: {
        namespace: "haxcms-passkey-demo.haxProperties",
        localesPath,
      },
    }));
  }

  static get haxProperties() {
    return new URL("./lib/haxcms-passkey-demo.haxProperties.json", import.meta.url).href;
  }
}

globalThis.customElements.define(HaxcmsPasskeyDemo.tag, HaxcmsPasskeyDemo);
