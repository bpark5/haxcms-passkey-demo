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
  let enrollmentProofs;
  let verificationAttempts;
  let signOuts;
  let recoveryEmailVerified;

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
    enrollmentProofs = [];
    verificationAttempts = [];
    signOuts = [];
    recoveryEmailVerified = undefined;
    const account = () => ({ username: "casey", passkeys: savedPasskeys,
      ...(recoveryEmailVerified === undefined ? {} : { recoveryEmailVerified }) });
    fetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (url === "/local-demo-api/passkey-sign-in/options") {
        passkeyAccounts.push(JSON.parse(options.body).username);
        return Promise.resolve(Response.json(signInOptions || { challenge: "dGVzdA", rpId: "localhost" }));
      }
      if (url === "/local-demo-api/passkey-sign-in") {
        expect(JSON.parse(options.body).id).to.equal("Y2FzZXk");
        return Promise.resolve(Response.json({ account: account() }));
      }
      if (url === "/local-demo-api/signup") {
        const { username, password } = JSON.parse(options.body);
        if (username === "casey") {
          return Promise.resolve(Response.json({ message: "That username is already taken." }, { status: 409 }));
        }
        expect(options.method).to.equal("POST");
        expect(password).to.equal("sample-password");
        return Promise.resolve(Response.json({ account: { username, passkeys: [] } }, { status: 201 }));
      }
      if (url === "/local-demo-api/passkeys/verification/options") {
        verificationAttempts.push(JSON.parse(options.body));
        return Promise.resolve(Response.json({
          challenge: "dGVzdA", rpId: "localhost", allowCredentials: [{ id: savedPasskeys[0].credentialId }],
        }));
      }
      if (url === "/local-demo-api/recovery/resend") {
        expect(JSON.parse(options.body)).to.deep.equal({ action: "recover-passkey" });
        return Promise.resolve(Response.json({ sent: true }));
      }
      if (url === "/local-demo-api/recovery/email") {
        const { email, assertion, password } = JSON.parse(options.body);
        expect(email).to.equal("casey@example.com");
        expect(password).to.equal("casey-example-password");
        expect(assertion).to.equal(undefined);
        return Promise.resolve(Response.json({ sent: true }));
      }
      if (url === "/local-demo-api/recovery/email/verify") {
        expect(JSON.parse(options.body).code).to.equal("123456");
        recoveryEmailVerified = true;
        return Promise.resolve(Response.json({ account: account() }));
      }
      if (url === "/local-demo-api/recovery/passkey") {
        expect(JSON.parse(options.body)).to.deep.equal({ password: "casey-example-password" });
        return Promise.resolve(Response.json({ sent: true }));
      }
      if (url === "/local-demo-api/passkeys/options" || url === "/local-demo-api/recovery/passkey/options") {
        if (url.includes("/recovery/")) {
          const { code } = JSON.parse(options.body);
          if (code !== "654321") {
            return Promise.resolve(Response.json({ message: "The code was incorrect. Request a new code." }, { status: 403 }));
          }
        }
        enrollmentProofs.push(JSON.parse(options.body));
        return Promise.resolve(Response.json({
          challenge: "dGVzdA", rp: { id: "localhost", name: "Test" },
          user: { id: "Y2FzZXk", name: "casey", displayName: "casey" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        }));
      }
      if (url === "/local-demo-api/passkeys" && options.method === "POST") {
        const response = JSON.parse(options.body);
        savedPasskeys.push({ credentialId: response.id, createdAt: "2026-12-01T00:00:00.000Z" });
        return Promise.resolve(Response.json({ account: account() }));
      }
      if (url === "/local-demo-api/passkeys" && options.method === "DELETE") {
        const { credentialId, password } = JSON.parse(options.body);
        expect(password).to.equal("casey-example-password");
        deletedPasskeys.push(credentialId);
        savedPasskeys = savedPasskeys.filter(item => item.credentialId !== credentialId);
        return Promise.resolve(Response.json({ account: account() }));
      }
      if (url === "/local-demo-api/passkeys" && options.method === "PATCH") {
        const { credentialId, name } = JSON.parse(options.body);
        savedPasskeys = savedPasskeys.map(item => item.credentialId === credentialId ? { ...item, name } : item);
        return Promise.resolve(Response.json({ account: account() }));
      }
      if (options.method === "DELETE" && url === "/local-demo-api/session") {
        signOuts.push(url);
        return Promise.resolve(Response.json({ account: null }));
      }
      if (url !== "/local-demo-api/session") return fetch(url, options);
      if (options.method !== "POST") return Promise.resolve(Response.json({ account: null }));
      const attempt = JSON.parse(options.body);
      loginAttempts.push(attempt);
      if (attempt.username !== "casey" || attempt.password !== "casey-example-password") {
        return Promise.resolve(Response.json({ message: "Username or password was incorrect." }, { status: 401 }));
      }
      return Promise.resolve(Response.json({ account: account() }));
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
    fill("username", "casey");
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
    fill("username", "casey");
    await submit();
    await waitUntil(() => root.querySelector("#password"));
    expect(root.querySelector("#username")).to.equal(null);
    expectFullWidthField("password");
    expect(root.querySelector(".welcome").textContent).to.contain("Welcome back, casey!");
    expect(loginAttempts).to.be.empty;

    fill("password", "wrong");
    await submit();
    await waitUntil(() => root.querySelector('[role="alert"]'));
    expect(root.querySelector(".add-passkey")).to.equal(null);
    expect(root.querySelector("#password")).to.exist;

    fill("password", "casey-example-password");
    await submit();
    await waitUntil(() => root.querySelector(".add-passkey"));
    expect(root.querySelector("h1").textContent.trim()).to.equal("Add a passkey?");
    expect(root.querySelector(".welcome strong").textContent).to.equal("casey");
    expect(loginAttempts[1]).to.deep.equal({ username: "casey", password: "casey-example-password" });
    const skip = root.querySelector(".account-actions .text-button");
    expect(skip.textContent.trim()).to.equal("Not now");
    skip.click();
    await waitUntil(() => root.querySelector("h1").textContent.trim() === "Account security");
    expect(root.querySelector(".account-actions .add-passkey")).to.exist;
    const logOut = root.querySelector(".log-out");
    expect(logOut.textContent.trim()).to.equal("Log out");
    expect(logOut.querySelector("simple-icon-lite").getAttribute("aria-hidden")).to.equal("true");
    logOut.click();
    await waitUntil(() => root.querySelector("#username"));
    expect(signOuts).to.deep.equal(["/local-demo-api/session"]);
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
      fill("username", "casey");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      fill("password", "casey-example-password");
      await submit();
    }
    await logIn();
    await waitUntil(() => root.querySelector(".passkey-row"));
    expect(root.querySelector("h1").textContent.trim()).to.equal("Account security");
    expect(root.querySelector(".passkey-row strong").textContent).to.equal("Passkey");
    const credentialDetails = root.querySelector(".passkeys details");
    const credentialSummary = credentialDetails.querySelector("summary");
    credentialSummary.focus();
    expect(getComputedStyle(credentialSummary).backgroundColor).to.equal("rgba(0, 0, 0, 0)");
    credentialSummary.click();
    credentialSummary.blur();
    expect(credentialDetails.open).to.equal(true);
    expect(getComputedStyle(credentialSummary).backgroundColor).to.equal("rgba(0, 0, 0, 0)");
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
    deleteButton.click();
    const dialog = root.querySelector(".verification-dialog");
    await waitUntil(() => dialog.open);
    expect(deletedPasskeys).to.be.empty;
    dialog.querySelector(".cancel-verification").click();
    await waitUntil(() => !dialog.open);
    expect(deletedPasskeys).to.be.empty;

    deleteButton.click();
    await waitUntil(() => dialog.open);
    expect(dialog.querySelector(".verify-passkey")).to.equal(null);
    expectFullWidthField("confirmation-password");
    fill("confirmation-password", "casey-example-password");
    const confirm = dialog.querySelector("button.danger");
    const style = getComputedStyle(confirm);
    expect(style.backgroundRepeat).to.equal("no-repeat");
    expect(parseFloat(style.backgroundSize)).to.be.lessThan(confirm.offsetWidth);
    confirm.click();
    await waitUntil(() => !root.querySelector(".passkey-row"));
    expect(deletedPasskeys).to.deep.equal(["test-credential"]);
    expect(root.querySelector(".notice").textContent.trim()).to.equal("Passkey deleted from this account.");
    expect(root.querySelector("h1").textContent.trim()).to.equal("Account security");

    root.querySelector(".log-out").click();
    await waitUntil(() => root.querySelector("#username"));
    expect(signOuts).to.deep.equal(["/local-demo-api/session"]);
    await logIn();
    await waitUntil(() => root.querySelector("h1").textContent.trim() === "Add a passkey?");
  });

  it("passes the a11y audit", async () => {
    await expect(element).shadowDom.to.be.accessible();
  });

  it("offers identical sign-in choices after any username without checking for passkeys", async () => {
    const root = element.shadowRoot;
    for (const username of ["casey", "unknown-user"]) {
      expect(root.querySelector(".passkey-login")).to.equal(null);
      fill("username", username);
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      expect(passkeyAccounts).to.deep.equal([]);
      expect(root.querySelector('[role="alert"]')).to.equal(null);
      expect(root.querySelector(".passkey-login").disabled).to.equal(false);
      root.querySelector(".switch-account").click();
      await waitUntil(() => root.querySelector("#username"));
    }
  });

  function mockAssertion() {
    const buffer = new Uint8Array([1]).buffer;
    return {
      id: "Y2FzZXk", rawId: new TextEncoder().encode("casey").buffer, type: "public-key",
      response: { authenticatorData: buffer, clientDataJSON: buffer, signature: buffer },
      getClientExtensionResults: () => ({}),
    };
  }

  for (const cancelled of [false, true]) {
    it(cancelled ? "keeps password sign-in available after the user cancels a passkey prompt"
      : "signs in with a discoverable passkey when the user chooses it", async () => {
      const root = element.shadowRoot;
      signInOptions = { challenge: "dGVzdA", rpId: "localhost" };
      savedPasskeys = [{ credentialId: "Y2FzZXk", createdAt: "2026-12-01T00:00:00.000Z" }];
      const credentials = globalThis.navigator.credentials;
      const originalGet = credentials.get;
      const prompts = [];
      credentials.get = async ({ publicKey }) => {
        prompts.push(publicKey.allowCredentials);
        if (cancelled) throw new DOMException("Cancelled", "NotAllowedError");
        return mockAssertion();
      };
      try {
        fill("username", "casey");
        await submit();
        await waitUntil(() => root.querySelector("#password"));
        expect(prompts).to.be.empty;
        root.querySelector(".passkey-login").click();
        await waitUntil(() => root.querySelector(cancelled ? '[role="alert"]' : ".passkey-row"));
        expect(passkeyAccounts).to.deep.equal(["casey"]);
        expect(prompts).to.deep.equal([undefined]);
        expect(loginAttempts).to.be.empty;
        if (cancelled) {
          expect(root.querySelector('[role="alert"]').textContent).to.contain("canceled");
          fill("password", "casey-example-password");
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

  it("confirms the password for the first passkey and verifies it to enroll a second", async () => {
    const root = element.shadowRoot;
    const credentials = globalThis.navigator.credentials;
    const originalGet = credentials.get;
    const originalCreate = credentials.create;
    let cancelled = true;
    credentials.get = async ({ publicKey }) => {
      expect(publicKey.allowCredentials).to.have.length(1);
      if (cancelled) throw new DOMException("Cancelled", "NotAllowedError");
      return mockAssertion();
    };
    credentials.create = async () => {
      const id = savedPasskeys.length ? "c2Vjb25k" : "Y2FzZXk";
      const buffer = new Uint8Array([1]).buffer;
      return {
        id, rawId: buffer, type: "public-key",
        response: { clientDataJSON: buffer, attestationObject: buffer },
        getClientExtensionResults: () => ({}),
      };
    };
    try {
      fill("username", "casey");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      fill("password", "casey-example-password");
      await submit();
      await waitUntil(() => root.querySelector(".add-passkey"));

      const dialog = root.querySelector(".verification-dialog");
      root.querySelector(".add-passkey").click();
      await waitUntil(() => dialog.open);
      expect(dialog.querySelector(".verify-passkey")).to.equal(null);
      expect(dialog.querySelector("#confirmation-password").value || "").to.equal("");
      fill("confirmation-password", "casey-example-password");
      dialog.querySelector('button[type="submit"]').click();
      await waitUntil(() => root.querySelectorAll(".passkey-row").length === 1);
      expect(enrollmentProofs).to.deep.equal([{ password: "casey-example-password" }]);

      root.querySelector(".add-passkey").click();
      await waitUntil(() => dialog.open);
      expect(dialog.querySelector("#confirmation-password")).to.equal(null);
      dialog.querySelector(".verify-passkey").click();
      await waitUntil(() => root.querySelector('[role="alert"]'));
      expect(savedPasskeys).to.have.length(1);
      expect(enrollmentProofs).to.have.length(1);

      cancelled = false;
      root.querySelector(".add-passkey").click();
      await waitUntil(() => dialog.open);
      dialog.querySelector(".verify-passkey").click();
      await waitUntil(() => root.querySelectorAll(".passkey-row").length === 2);
      expect(enrollmentProofs[1].assertion.id).to.equal("Y2FzZXk");
      expect(verificationAttempts).to.deep.equal([{ action: "add" }, { action: "add" }]);
    } finally {
      credentials.get = originalGet;
      credentials.create = originalCreate;
    }
  });

  it("uses a password to set up email and enroll a replacement when an existing passkey is unavailable", async () => {
    const root = element.shadowRoot;
    recoveryEmailVerified = false;
    savedPasskeys = [{ credentialId: "Y2FzZXk", createdAt: "2026-12-01T00:00:00.000Z" }];
    const credentials = globalThis.navigator.credentials;
    const originalGet = credentials.get;
    const originalCreate = credentials.create;
    credentials.get = async () => {
      throw new DOMException("Existing passkey unavailable in this browser", "NotAllowedError");
    };
    credentials.create = async () => {
      const buffer = new Uint8Array([1]).buffer;
      return {
        id: "c2Vjb25k", rawId: buffer, type: "public-key",
        response: { clientDataJSON: buffer, attestationObject: buffer },
        getClientExtensionResults: () => ({}),
      };
    };
    const action = text => [...root.querySelectorAll(".account-actions button")]
      .find(button => button.textContent.trim() === text);
    try {
      fill("username", "casey");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      fill("password", "casey-example-password");
      await submit();
      await waitUntil(() => action("Set up recovery email"));

      const verification = root.querySelector(".verification-dialog");
      const codeDialog = root.querySelector(".recovery-code-dialog");
      action("Set up recovery email").click();
      await waitUntil(() => verification.open);
      fill("recovery-email", "casey@example.com");
      expect(verification.querySelector(".verify-passkey")).to.equal(null);
      fill("confirmation-password", "casey-example-password");
      verification.querySelector('button[type="submit"]').click();
      await waitUntil(() => codeDialog.open);
      expect(verificationAttempts).to.be.empty;
      fill("recovery-code", "123456");
      codeDialog.querySelector('button[type="submit"]').click();

      await waitUntil(() => action("Can’t use your passkey?"));
      action("Can’t use your passkey?").click();
      await waitUntil(() => verification.open);
      fill("confirmation-password", "casey-example-password");
      verification.querySelector('button[type="submit"]').click();
      await waitUntil(() => codeDialog.open);
      const recover = codeDialog.querySelector('button[type="submit"]');
      expect(recover.textContent.trim()).to.equal("Add a replacement passkey");
      fill("recovery-code", "111111");
      recover.click();
      await waitUntil(() => codeDialog.querySelector('[role="alert"]'));
      expect(codeDialog.open).to.equal(true);
      const resend = codeDialog.querySelector(".recovery-resend");
      expect(resend.textContent.trim()).to.equal("Request a new code");
      const resendBounds = resend.getBoundingClientRect();
      const recoverBounds = recover.getBoundingClientRect();
      expect(resendBounds.top).to.be.greaterThan(recoverBounds.bottom);
      expect(resendBounds.right).to.be.closeTo(recoverBounds.right, 1);
      resend.click();
      await waitUntil(() => codeDialog.querySelector('[role="status"]').textContent.includes("New code sent"));
      fill("recovery-code", "654321");
      recover.click();
      await waitUntil(() => root.querySelectorAll(".passkey-row").length === 2);
      expect(enrollmentProofs).to.deep.equal([{ code: "654321" }]);
    } finally {
      credentials.get = originalGet;
      credentials.create = originalCreate;
    }
  });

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
      fill("username", "casey");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      expect(getComputedStyle(root.querySelector("#password")).backgroundColor).to.equal("rgba(0, 0, 0, 0)");
      await expect(element).shadowDom.to.be.accessible();
    });
  });
});
