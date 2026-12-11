// The page shows on this device, not the session's machine: `pageUrl` maps the machine's `localhost` to its address
// where known, otherwise `localhost` is this device, which the bar says.
import { Empty } from "../ui/empty";
import { Input } from "nsh/base";
import { batch, cleanup, effect, type InputRef, openUrl, signal, Text, View, WebView, type WebViewNavigation, type WebViewRef } from "nsh";
import { Icon } from "../ui/glyph";
import { isLocalPage, pageUrl, unreachable } from "../app/links";
import { Button, IconButton } from "../ui/button";
import { Menu, type MenuAction, MenuTrigger } from "../ui/menu";
import { cells } from "../lib/traits";
import { compact, Region } from "../ui/space";
import { iconSize } from "../ui/scale";
import { z } from "zod";
import { persistedRecord } from "../lib/persisted";
import { definePanel, newPanelId, type PanelProps } from "./kind";
import { panelView } from "./view";
import { BarField, barInput } from "./parts";
import { showsWait, waitPhase } from "../ui/feedback";
import { paced } from "../ui/motion";
import * as icon from "../ui/icon";

export type BrowserData = { kind: "browser"; url: string; id: string };

/** The page each browser panel is at, by id, so a panel shown again, or in a later launch, reopens it. */
const pages = persistedRecord("pages", z.string(), 400);

const pageName = (url: string) => {
  try {
    return new URL(url).host || url || "New page";
  } catch {
    return url || "New page";
  }
};

/** What was typed as an address: a URL as written, else a host with `https://` (`http://` for a local server). */
export function addressOf(typed: string): string {
  const text = typed.trim();
  // `localhost:3000` is a host and a port, not a scheme.
  const hostAndPort = /^[^\s/:]+:\d+(\/|$)/.test(text);
  if (!text || (!hostAndPort && /^[a-z][a-z\d+.-]*:/i.test(text))) return text;
  const local = `http://${text}`;
  return isLocalPage(local) ? local : `https://${text}`;
}

/** An address as the bar shows it while not typed in: a secure page's without its scheme and a site's root without
 * its slash, as Chrome and Firefox show them (`addressOf` reads it back the same). A plain `http://` stays, as a warning. */
export function shownAddress(url: string): string {
  if (!url.startsWith("https://") || isLocalPage(url)) return url;
  return url.slice("https://".length).replace(/^([^/?#]+)\/$/, "$1");
}

function failureOf(error: { message: string; code?: string }) {
  switch (error.code) {
    case "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM":
      return { title: "Web pages don't show here", detail: "This device has no web view. Open the page in your browser." };
    case "ERR_ACCESS_DENIED":
      return { title: "Koi may not open this page", detail: error.message };
    case "ERR_NSH_WEBVIEW_TERMINATED":
      return { title: "The page stopped", detail: "Its web content ended. Reload to show it again." };
    default:
      return { title: "Couldn't load the page", detail: error.message };
  }
}

export function BrowserPanel(props: PanelProps<BrowserData>) {
  const id = props.panel.id;
  let view: WebViewRef | undefined;
  let input: InputRef | undefined;
  // Where the page was scrolled when this panel's view last went (its address is `pages`'): put back once it loads. A page
  // let go while hidden is built again at its address, scrolled here; one kept (`pages.ts`) never went.
  const memory = panelView.of("browser", props.viewKey);
  let scrolled = memory.get().scroll;
  cleanup(() => void view?.evaluate("scrollY").then(({ value }) => typeof value === "number" && memory.set({ scroll: value }), () => {}));
  // The last address asked for: navigating within the page does not change it.
  const src = signal(pages.get(id) ?? pageUrl(props.host, addressOf(props.panel.url)));
  const nav = signal<WebViewNavigation>();
  const failure = signal<{ message: string; code?: string }>();
  const address = signal(shownAddress(src()));
  const typing = signal(false);
  const available = signal(!cells);
  if (available()) void WebView.available().then(available.set);

  const url = () => nav()?.url || src();
  const loading = () => nav()?.loading ?? false;
  const secure = () => url().startsWith("https://");
  const loadPhase = waitPhase(loading);

  // Each of these writes several signals: in one batch the bar and the title update once.
  const go = (typed: string) =>
    batch(() => {
      const next = pageUrl(props.host, addressOf(typed));
      typing.set(false);
      if (!next) return void address.set(shownAddress(url()));
      failure.set(undefined);
      address.set(shownAddress(next));
      pages.set(id, next);
      // The same address again: load it again.
      if (next === src()) view?.reload();
      else src.set(next);
    });

  // Opened again with another address (a link to this panel's page): show it.
  let asked = props.panel.url;
  effect(() => {
    if (props.panel.url !== asked) go((asked = props.panel.url));
  });

  const navigated = (event: WebViewNavigation) =>
    batch(() => {
      if (scrolled && !event.loading) (view?.injectJavaScript(`scrollTo(0, ${scrolled})`), (scrolled = undefined));
      nav.set(event);
      if (event.url) pages.set(id, event.url);
      if (!typing()) address.set(shownAddress(event.url || src()));
      props.retitle(event.title.trim() || undefined);
    });

  const openOutside = () => void openUrl(url()).catch(() => {});
  // The page is served on the session's machine, which this device cannot reach.
  const elsewhere = () => unreachable(props.host, url());
  const shown = () => {
    const error = failure();
    if (error) return failureOf(error);
    if (!available()) return failureOf({ message: "", code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
  };

  // The bar is a browser's toolbar: Back and Forward, the address in a pill (the page's state at its start, Reload or
  // Stop at its end, as Chrome's and Firefox's omnibox), then Open in browser. A narrow panel (a phone's page, a slim
  // dock) is Chrome's phone toolbar: the pill takes the row, Forward and Open in browser fold into the overflow menu,
  // and Back shows only once the page has somewhere to go back to, so it never stands idle beside the page's own Back.
  // Narrow is the panel's own room (`Region`), not the window's.
  const reload = () => (failure.set(undefined), view?.reload());
  const more = (): MenuAction<"forward" | "open">[] => [
    { id: "forward", label: "Forward", icon: icon.arrowRight, disabled: !nav()?.canGoForward },
    { id: "open", label: "Open in browser", icon: icon.openExternal },
  ];

  function Toolbar() {
    const inCompact = compact();
    return (
      <View class="flex-row items-center gap-1 border-b-(length:--hairline) border-border p-1">
        <If when={!inCompact() || nav()?.canGoBack}>
          <IconButton kind="chip" icon={icon.arrowLeft} label="Back" onPress={() => view?.goBack()} disabled={!nav()?.canGoBack} />
        </If>
        <If when={!inCompact()}>
          <IconButton kind="chip" icon={icon.arrowRight} label="Forward" onPress={() => view?.goForward()} disabled={!nav()?.canGoForward} />
        </If>
        <BarField
          icon={secure() ? icon.locked : icon.web}
          trailing={
            <If when={loading()} else={<IconButton kind="chip" icon={icon.refresh} label="Reload" onPress={reload} class="rounded-full" />}>
              <IconButton kind="chip" icon={icon.close} label="Stop" onPress={() => view?.stopLoading()} class="rounded-full" />
            </If>
          }
        >
          <Input
            value={address()}
            onChange={({ value }) => (typing.set(true), address.set(value))}
            // Gone to, the page has the focus, as a browser's: the keyboard goes down.
            onSubmit={({ text }) => (go(text), input?.blur())}
            ref={(ref) => (input = ref)}
            placeholder="Search or type an address"
            accessibilityLabel="Address"
            keyboardType="url"
            returnKeyType="go"
            autoCapitalize="none"
            autoCorrect={false}
            selectTextOnFocus
            class={barInput}
          />
        </BarField>
        <If when={inCompact()} else={<IconButton kind="chip" icon={icon.openExternal} label="Open in browser" onPress={openOutside} />}>
          <Menu
            items={more()}
            onSelect={(id) => (id === "forward" ? view?.goForward() : openOutside())}
            accessibilityLabel="More"
            refocus={false}
            trigger={<MenuTrigger icon={icon.more} kind="bar" accessibilityLabel="More" />}
          />
        </If>
      </View>
    );
  }

  return (
    <Region class="flex-1 bg-background">
      <Toolbar />
      {/* The load line: in its own reserved 2 points, so the page never moves for it; drawn only for a load that takes
          longer than `waits.quiet` (a page from the cache never flickers it), fading in and out. */}
      <View class="h-0.5">
        <View
          accessibilityLabel={showsWait(loadPhase()) ? "Loading" : undefined}
          class={`h-full w-full bg-primary/60 transition-opacity ${paced.quick} ease-out motion-reduce:transition-none ${showsWait(loadPhase()) ? "opacity-100" : "opacity-0"}`}
        />
      </View>
      <If when={elsewhere()}>
        <View class="flex-row items-center gap-2 border-b-(length:--hairline) border-border bg-raised px-3 py-1">
          <Icon icon={icon.web} size={iconSize.inline} class="text-faint" />
          <Text class="flex-1 text-xs text-muted-foreground">This page is served on {props.host.name}; here it opens on this device.</Text>
        </View>
      </If>
      <View class="flex-1">
        <If when={available()}>
          <WebView
            ref={(ref) => (view = ref)}
            src={src()}
            onLoadStart={(event) => batch(() => (failure.set(undefined), navigated(event)))}
            onLoad={navigated}
            onNavigationStateChange={navigated}
            onError={(error) => failure.set(error)}
            desktop={{ allowsBackForwardNavigationGestures: true }}
            ios={{ allowsBackForwardNavigationGestures: true }}
            class="flex-1"
          />
        </If>
        <If when={shown()}>
          {(state) => (
            <View class="absolute inset-0 bg-background">
              <Empty icon={icon.warning} title={state().title} detail={state().detail}>
                <View class="flex-row flex-wrap justify-center gap-2 pt-1">
                  <If when={available()}>
                    <Button label="Reload" icon={icon.refresh} onPress={reload} />
                  </If>
                  <Button label="Open in browser" icon={icon.openExternal} onPress={openOutside} />
                </View>
              </Empty>
            </View>
          )}
        </If>
      </View>
    </Region>
  );
}

export const browserPanel = definePanel<BrowserData>({
  kind: "browser",
  name: "Browser",
  icon: icon.web,
  id: (panel) => panel.id,
  title: (panel) => pageName(panel.url),
  data: z.object({ kind: z.literal("browser"), url: z.string(), id: z.string() }),
  Content: BrowserPanel,
  closed: (panel) => pages.set(panel.id, undefined),
  tile: {
    hint: () => "A dev server's page, or any address",
    offered: () => !cells,
    ask: { label: "Address", placeholder: "localhost:3000, or any address", keyboard: "url" },
    panel: (_, url) => ({ kind: "browser", url, id: newPanelId() }),
  },
});
