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
  await app.waitUntil(() => app.value("label:Address") === "https://example.com");
  expect(app.shows("role:button[Back]")).toBe(true);
  expect(app.shows("role:button[Forward]")).toBe(true);
  expect(app.shows("role:button[Open in browser]")).toBe(true);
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
