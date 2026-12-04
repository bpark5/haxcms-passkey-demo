import { html, fixture, expect, waitUntil } from '@open-wc/testing';
import "../haxcms-passkey-demo.js";

describe("HaxcmsPasskeyDemo test", () => {
  let element;
  let fetch;
  let loginAttempts;
  let passkeyAccounts;
  let savedPasskeys;
  let deletedPasskeys;

  function fill(name, value) {
    const field = element.shadowRoot.querySelector(`#${name}`);
    const input = field.shadowRoot.querySelector("input");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }

  async function submit() {
    const button = element.shadowRoot.querySelector('button[type="submit"]');
    await waitUntil(() => !button.disabled);
    button.click();
  }

  beforeEach(async () => {
    loginAttempts = [];
    passkeyAccounts = [];
    savedPasskeys = [];
    deletedPasskeys = [];
    fetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (url === "/local-demo-api/passkey-sign-in/options") {
        passkeyAccounts.push(JSON.parse(options.body).username);
        return Promise.resolve(Response.json({ message: "No passkey is enrolled." }, { status: 404 }));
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

  it("asks to enroll a passkey only after successful password sign-in and lets the user skip it", async () => {
    const root = element.shadowRoot;
    expect(root.querySelector("h1").textContent.trim()).to.equal("Login to HAX");
    expect(root.querySelector("#password")).to.equal(null);
    fill("username", "admin");
    await submit();
    await waitUntil(() => root.querySelector("#password"));
    expect(root.querySelector("#username")).to.equal(null);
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

  it("offers passkey sign-in on the password screen and sends the selected username", async () => {
    const root = element.shadowRoot;
    expect(root.querySelector(".passkey-login")).to.equal(null);
    fill("username", "admin");
    await submit();
    await waitUntil(() => root.querySelector(".passkey-login"));
    const button = root.querySelector(".passkey-login");
    expect(button.disabled).to.equal(false);
    button.click();
    await waitUntil(() => element.shadowRoot.querySelector('[role="alert"]'));
    expect(element.shadowRoot.querySelector('[role="alert"]').textContent).to.equal("No passkey is enrolled.");
    expect(button.disabled).to.equal(false);
    expect(passkeyAccounts).to.deep.equal(["admin"]);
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
      fill("username", "admin");
      await submit();
      await waitUntil(() => root.querySelector("#password"));
      expect(getComputedStyle(root.querySelector("#password")).backgroundColor).to.equal("rgba(0, 0, 0, 0)");
      await expect(element).shadowDom.to.be.accessible();
    });
  });
});
