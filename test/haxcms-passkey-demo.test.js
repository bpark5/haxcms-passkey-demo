import { html, fixture, expect, waitUntil } from '@open-wc/testing';
import { saveAvatarCode } from "@haxtheweb/rpg-character/lib/rpg-character-avatar.js";
import { encodeCharacter } from "@haxtheweb/rpg-character/lib/rpg-character-code.js";
import "../haxcms-passkey-demo.js";

describe("HaxcmsPasskeyDemo test", () => {
  let element;
  let fetch;
  let loginAttempts;
  let passkeyAccounts;
  let signInOptions;
  let savedPasskeys;
  let deletedPasskeys;

  function fill(name, value) {
    const field = element.shadowRoot.querySelector(`#${name}`);
    const input = field.shadowRoot.querySelector("input");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }

  function expectFullWidthField(name) {
    const field = element.shadowRoot.querySelector(`#${name}`);
    const input = field.shadowRoot.querySelector("input");
    input.focus();
    expect(input.getBoundingClientRect().width).to.be.closeTo(field.getBoundingClientRect().width, 1);
    expect(parseFloat(getComputedStyle(field).outlineWidth)).to.equal(0);
    expect(parseFloat(getComputedStyle(input).outlineWidth)).to.be.greaterThan(0);
  }

  async function submit() {
    const button = element.shadowRoot.querySelector('button[type="submit"]');
    await waitUntil(() => !button.disabled);
    button.click();
  }

  beforeEach(async () => {
    loginAttempts = [];
    passkeyAccounts = [];
    signInOptions = null;
    savedPasskeys = [];
    deletedPasskeys = [];
    fetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (url === "/local-demo-api/passkey-sign-in/options") {
        passkeyAccounts.push(JSON.parse(options.body).username);
        if (signInOptions) return Promise.resolve(Response.json(signInOptions));
        return Promise.resolve(Response.json({ message: "No passkey is enrolled." }, { status: 404 }));
      }
      if (url === "/local-demo-api/passkey-sign-in") {
        expect(JSON.parse(options.body).id).to.equal("YWRtaW4");
        return Promise.resolve(Response.json({ account: { username: "admin", passkeys: savedPasskeys } }));
      }
      if (url === "/local-demo-api/signup") {
        const { username, password } = JSON.parse(options.body);
        if (username === "admin") {
          return Promise.resolve(Response.json({ message: "That username is already taken." }, { status: 409 }));
        }
        expect(options.method).to.equal("POST");
        expect(password).to.equal("sample-password");
        return Promise.resolve(Response.json({ account: { username, passkeys: [] } }, { status: 201 }));
      }
      if (url === "/local-demo-api/passkeys" && options.method === "DELETE") {
        const { credentialId } = JSON.parse(options.body);
        deletedPasskeys.push(credentialId);
        savedPasskeys = savedPasskeys.filter(item => item.credentialId !== credentialId);
        return Promise.resolve(Response.json({ account: { username: "admin", passkeys: savedPasskeys } }));
      }
      if (url === "/local-demo-api/passkeys" && options.method === "PATCH") {
        const { credentialId, name } = JSON.parse(options.body);
        savedPasskeys = savedPasskeys.map(item => item.credentialId === credentialId ? { ...item, name } : item);
        return Promise.resolve(Response.json({ account: { username: "admin", passkeys: savedPasskeys } }));
      }
      if (url !== "/local-demo-api/session") return fetch(url, options);
      if (options.method !== "POST") return Promise.resolve(Response.json({ account: null }));
      const attempt = JSON.parse(options.body);
      loginAttempts.push(attempt);
      if (attempt.username !== "admin" || attempt.password !== "demo123") {
        return Promise.resolve(Response.json({ message: "Username or password was incorrect." }, { status: 401 }));
      }
      return Promise.resolve(Response.json({ account: { username: "admin", passkeys: savedPasskeys } }));
    };
    element = await fixture(html`<haxcms-passkey-demo></haxcms-passkey-demo>`);
    await waitUntil(() => element._ready);
  });

  afterEach(() => {
    globalThis.fetch = fetch;
  });

  it("starts with the HAX default avatar and follows the username as it is typed", async () => {
    const root = element.shadowRoot;
    const avatar = root.querySelector("rpg-character");
    expect(avatar.seed).to.equal("");
    expect(avatar.code).to.equal("");
    expect(avatar.width).to.equal(88);
    expect(avatar.height).to.equal(110);

    const savedAvatar = encodeCharacter({ hat: "coffee" });
    saveAvatarCode("avatar-demo", savedAvatar);
    try {
      fill("username", "ava");
      await waitUntil(() => avatar.seed === "ava");
      expect(avatar.code).to.equal("");
      fill("username", "avatar-demo");
      await waitUntil(() => avatar.seed === "avatar-demo" && avatar.code === savedAvatar);
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      expect(avatar.seed).to.equal("avatar-demo");
      root.querySelector(".switch-account").click();
      await waitUntil(() => avatar.seed === "" && avatar.code === "");
    } finally {
      saveAvatarCode("avatar-demo", "");
    }
  });

  it("creates a separate account from the login screen and offers passkey enrollment", async () => {
    const root = element.shadowRoot;
    root.querySelector(".signup-link").click();
    await waitUntil(() => root.querySelector("#password"));
    expect(root.querySelector("h1").textContent.trim()).to.equal("Create account");
    expectFullWidthField("username");
    expectFullWidthField("password");
    expect(root.querySelector("#password").getAttribute("autocomplete")).to.equal("new-password");
    fill("username", "admin");
    fill("password", "sample-password");
    await submit();
    await waitUntil(() => root.querySelector('[role="alert"]'));
    expect(root.querySelector('[role="alert"]').textContent).to.equal("That username is already taken.");
    fill("username", "chris");
    fill("password", "sample-password");
    await submit();
    await waitUntil(() => root.querySelector(".add-passkey"));
    expect(root.querySelector(".welcome strong").textContent).to.equal("chris");
    expect(root.querySelector("h1").textContent.trim()).to.equal("Add a passkey?");
  });

  it("asks to enroll a passkey only after successful password sign-in and lets the user skip it", async () => {
    const root = element.shadowRoot;
    expect(root.querySelector("h1").textContent.trim()).to.equal("Login to HAX");
    expectFullWidthField("username");
    expect(root.querySelector("#password")).to.equal(null);
    fill("username", "admin");
    await submit();
    await waitUntil(() => root.querySelector("#password"));
    expect(root.querySelector("#username")).to.equal(null);
    expectFullWidthField("password");
    expect(root.querySelector(".welcome").textContent).to.contain("Welcome back, admin!");
    expect(loginAttempts).to.be.empty;

    fill("password", "wrong");
    await submit();
    await waitUntil(() => root.querySelector('[role="alert"]'));
    expect(root.querySelector(".add-passkey")).to.equal(null);
    expect(root.querySelector("#password")).to.exist;

    fill("password", "demo123");
    await submit();
    await waitUntil(() => root.querySelector(".add-passkey"));
    expect(root.querySelector("h1").textContent.trim()).to.equal("Add a passkey?");
    expect(root.querySelector(".welcome strong").textContent).to.equal("admin");
    expect(loginAttempts[1]).to.deep.equal({ username: "admin", password: "demo123" });
    const skip = root.querySelector(".account-actions .text-button");
    expect(skip.textContent.trim()).to.equal("Not now");
    skip.click();
    await waitUntil(() => root.querySelector("h1").textContent.trim() === "Account security");
    expect(root.querySelector(".account-actions .add-passkey")).to.exist;
    root.querySelector(".text-button").click();
    await waitUntil(() => root.querySelector("#username"));
    expect(root.querySelector("#username").value).to.equal("");
    expect(root.querySelector("#password")).to.equal(null);
  });

  it("returns to username entry when the user chooses Not you?", async () => {
    const root = element.shadowRoot;
    fill("username", "someone-else");
    await submit();
    await waitUntil(() => root.querySelector(".switch-account"));
    root.querySelector(".switch-account").click();
    await waitUntil(() => root.querySelector("#username"));
    expect(root.querySelector("#username").value).to.equal("");
    expect(root.querySelector("#password")).to.equal(null);
    expect(loginAttempts).to.be.empty;
  });

  it("skips the enrollment offer for a saved passkey and deletes it only after confirmation", async () => {
    const root = element.shadowRoot;
    savedPasskeys = [{ credentialId: "test-credential", createdAt: "2026-12-01T00:00:00.000Z" }];
    async function logIn() {
      fill("username", "admin");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      fill("password", "demo123");
      await submit();
    }
    await logIn();
    await waitUntil(() => root.querySelector(".passkey-row"));
    expect(root.querySelector("h1").textContent.trim()).to.equal("Account security");
    expect(root.querySelector(".passkey-row strong").textContent).to.equal("Passkey");
    const renameButton = root.querySelector(".rename-passkey");
    expect(renameButton.getAttribute("aria-label")).to.equal("Rename passkey");
    expect(renameButton.querySelector("simple-icon-lite").src).to.include("/icons/edit.svg");
    renameButton.click();
    const renameDialog = root.querySelector(".rename-passkey-dialog");
    expect(renameDialog.open).to.equal(true);
    expectFullWidthField("passkey-name");
    expect(root.querySelector("#passkey-name").label).to.equal("Passkey name");
    renameDialog.querySelector('button[type="submit"]').click();
    await waitUntil(() => renameDialog.querySelector('[role="alert"]'));
    fill("passkey-name", "  Laptop  ");
    renameDialog.querySelector('button[type="submit"]').click();
    await waitUntil(() => root.querySelector(".passkey-row strong").textContent === "Laptop");
    root.querySelector(".rename-passkey").click();
    expect(root.querySelector("#passkey-name").value).to.equal("Laptop");
    renameDialog.querySelector('button[type="button"]').click();
    expect(renameDialog.open).to.equal(false);
    const deleteButton = root.querySelector(".passkey-row button.danger");
    const dialog = root.querySelector(".delete-passkey-dialog");
    deleteButton.click();
    expect(dialog.open).to.equal(true);
    expect(deletedPasskeys).to.be.empty;
    dialog.querySelector('button[type="submit"]').click();
    await waitUntil(() => !dialog.open);
    expect(deletedPasskeys).to.be.empty;

    deleteButton.click();
    const confirm = dialog.querySelector("button.danger");
    const style = getComputedStyle(confirm);
    expect(style.backgroundRepeat).to.equal("no-repeat");
    expect(parseFloat(style.backgroundSize)).to.be.lessThan(confirm.offsetWidth);
    confirm.click();
    await waitUntil(() => !root.querySelector(".passkey-row"));
    expect(deletedPasskeys).to.deep.equal(["test-credential"]);
    expect(root.querySelector(".notice").textContent.trim()).to.equal("Passkey deleted from this account.");
    expect(root.querySelector("h1").textContent.trim()).to.equal("Account security");

    root.querySelector(".account-actions .text-button").click();
    await waitUntil(() => root.querySelector("#username"));
    await logIn();
    await waitUntil(() => root.querySelector("h1").textContent.trim() === "Add a passkey?");
  });

  it("passes the a11y audit", async () => {
    await expect(element).shadowDom.to.be.accessible();
  });

  it("shows only password sign-in for an account without an enrolled passkey", async () => {
    const root = element.shadowRoot;
    expect(root.querySelector(".passkey-login")).to.equal(null);
    fill("username", "admin");
    await submit();
    await waitUntil(() => root.querySelector("#password"));
    expect(passkeyAccounts).to.deep.equal(["admin"]);
    expect(root.querySelector('[role="alert"]')).to.equal(null);
    expect(root.querySelector(".passkey-login")).to.equal(null);
  });

  for (const cancelled of [false, true]) {
    it(cancelled ? "opens the passkey prompt first and offers password after cancellation"
      : "opens the passkey prompt first and signs in without a password", async () => {
      const root = element.shadowRoot;
      signInOptions = { challenge: "dGVzdA", rpId: "localhost",
        allowCredentials: [{ type: "public-key", id: "YWRtaW4" }] };
      savedPasskeys = [{ credentialId: "YWRtaW4", createdAt: "2026-12-01T00:00:00.000Z" }];
      const credentials = globalThis.navigator.credentials;
      const originalGet = credentials.get;
      const prompts = [];
      credentials.get = async ({ publicKey }) => {
        prompts.push({ allowed: [...new Uint8Array(publicKey.allowCredentials[0].id)],
          hadPassword: !!root.querySelector("#password") });
        if (cancelled) throw new DOMException("Cancelled", "NotAllowedError");
        const buffer = new Uint8Array([1]).buffer;
        return {
          id: "YWRtaW4", rawId: new TextEncoder().encode("admin").buffer, type: "public-key",
          response: { authenticatorData: buffer, clientDataJSON: buffer, signature: buffer },
          getClientExtensionResults: () => ({}),
        };
      };
      try {
        fill("username", "admin");
        await submit();
        await waitUntil(() => root.querySelector(cancelled ? "#password" : ".passkey-row"));
        expect(passkeyAccounts).to.deep.equal(["admin"]);
        expect(prompts).to.deep.equal([{ allowed: [97, 100, 109, 105, 110], hadPassword: false }]);
        expect(loginAttempts).to.be.empty;
        if (cancelled) {
          expect(root.querySelector('[role="alert"]').textContent).to.contain("canceled");
          const retry = root.querySelector(".passkey-login");
          expect(retry.disabled).to.equal(false);
          retry.click();
          await waitUntil(() => prompts.length === 2 && !retry.disabled);
          expect(passkeyAccounts).to.deep.equal(["admin", "admin"]);
          fill("password", "demo123");
          await submit();
          await waitUntil(() => root.querySelector(".passkey-row"));
        } else {
          expect(root.querySelector(".notice").textContent).to.contain("You signed in with your passkey.");
        }
      } finally {
        credentials.get = originalGet;
      }
    });
  }

  describe("dark mode", () => {
    const root = document.documentElement;
    const body = document.body;
    let previous;
    beforeEach(() => {
      previous = {
        scheme: root.style.colorScheme,
        background: body.style.backgroundColor,
        color: body.style.color,
      };
      // light-dark() resolves against the used color-scheme. The explicit
      // Canvas background is needed because axe assumes a white page when
      // none is set, which would hide dark mode contrast failures.
      root.style.colorScheme = "dark";
      body.style.backgroundColor = "Canvas";
      body.style.color = "CanvasText";
    });
    afterEach(() => {
      root.style.colorScheme = previous.scheme;
      body.style.backgroundColor = previous.background;
      body.style.color = previous.color;
    });

    it("passes the a11y audit in dark mode", async () => {
      await expect(element).shadowDom.to.be.accessible();
    });

    it("keeps both steps' field wrappers transparent around the rounded inputs", async () => {
      const root = element.shadowRoot;
      expect(getComputedStyle(root.querySelector("#username")).backgroundColor).to.equal("rgba(0, 0, 0, 0)");
      fill("username", "admin");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      expect(getComputedStyle(root.querySelector("#password")).backgroundColor).to.equal("rgba(0, 0, 0, 0)");
      await expect(element).shadowDom.to.be.accessible();
    });
  });
});
