import { html, fixture, expect, waitUntil } from '@open-wc/testing';
import "../haxcms-passkey-demo.js";

describe("HaxcmsPasskeyDemo test", () => {
  let element;
  let fetch;
  beforeEach(async () => {
    fetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (url !== "/demo-api/session") return fetch(url, options);
      const account = options.method === "POST" ? { username: "admin", passkeys: [] } : null;
      return Promise.resolve(Response.json({ account }));
    };
    element = await fixture(html`<haxcms-passkey-demo></haxcms-passkey-demo>`);
    await waitUntil(() => element._ready);
  });

  afterEach(() => {
    globalThis.fetch = fetch;
  });

  it("shows the account view after password sign-in and returns to login on sign-out", async () => {
    const root = element.shadowRoot;
    expect(root.querySelector("h1").textContent.trim()).to.equal("Login to HAX");
    for (const [name, value] of [["username", "admin"], ["password", "demo123"]]) {
      const input = root.querySelector(`#${name}`).shadowRoot.querySelector("input");
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }
    await waitUntil(() => !root.querySelector('button[type="submit"]').disabled);
    root.querySelector('button[type="submit"]').click();
    await waitUntil(() => root.querySelector(".account-actions"));
    expect(root.querySelector(".welcome strong").textContent).to.equal("admin");
    expect(root.querySelector(".account-actions .continue-button").textContent.trim()).to.equal("Add a passkey");
    root.querySelector(".text-button").click();
    await waitUntil(() => root.querySelector("#password"));
    expect(root.querySelector("#password").value).to.equal("");
  });

  it("passes the a11y audit", async () => {
    await expect(element).shadowDom.to.be.accessible();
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
  });
});
