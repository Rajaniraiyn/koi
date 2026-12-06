import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1000, height: 700 } as const;

test("what is typed as an address: https assumed, http for this machine's and the network's servers, a URL as written", async () => {
  const { addressOf } = await import("./browser");
  expect(addressOf("example.com")).toBe("https://example.com");
  expect(addressOf(" example.com/docs ")).toBe("https://example.com/docs");
  expect(addressOf("localhost:3000")).toBe("http://localhost:3000");
  expect(addressOf("192.168.1.20:8080/app")).toBe("http://192.168.1.20:8080/app");
  expect(addressOf("http://example.com")).toBe("http://example.com");
  expect(addressOf("about:blank")).toBe("about:blank");
  expect(addressOf("  ")).toBe("");
});

test("the address bar shows the page's address and goes where Enter says", async () => {
  const app = await open("./browser.preview.tsx", desktop);
  await app.waitUntil(() => app.value("label:Address") === "http://localhost:3000");
  await app.clear("label:Address");
  await app.type("label:Address", "example.com\n");
  // A secure page's address without its scheme, as browsers show it.
  await app.waitUntil(() => app.value("label:Address") === "example.com");
  expect(app.shows("role:button[Back]")).toBe(true);
  expect(app.shows("role:button[Forward]")).toBe(true);
  expect(app.shows("role:button[Open in browser]")).toBe(true);
});

test("a narrow panel keeps Reload in its bar, Back once there is a page to go back to, and folds Forward and Open in browser into More", async () => {
  const app = await open("./browser.preview.tsx", { platform: "android", width: 400, height: 800 });
  await app.waitUntil(() => app.value("label:Address") === "http://localhost:3000");
  expect(app.shows("role:button[Back]")).toBe(false);
  expect(app.shows("role:button[Reload]")).toBe(true);
  expect(app.shows("role:button[Forward]")).toBe(false);
  await app.press("role:button[More]");
  await app.waitFor("text:Open in browser");
  expect(app.shows("text:Forward")).toBe(true);
});

test("the bar shows a page's address as browsers do", async () => {
  const { shownAddress } = await import("./browser");
  expect(shownAddress("https://example.com/")).toBe("example.com");
  expect(shownAddress("https://example.com/docs/")).toBe("example.com/docs/");
  expect(shownAddress("http://example.com/")).toBe("http://example.com/");
  expect(shownAddress("http://localhost:3000")).toBe("http://localhost:3000");
});

test("where no web view shows pages, the panel offers the system's browser instead", async () => {
  const opened: string[] = [];
  const app = await open("./browser.preview.tsx", {
    ...desktop,
    modules: { nsh: { "WebView.available": async () => false, openUrl: async (url: string) => void opened.push(url) } },
  });
  await app.waitFor("text:Web pages don't show here");
  await app.press("role:button[Open in browser] >> nth=1");
  await app.waitUntil(() => opened.includes("http://localhost:3000"));
});
