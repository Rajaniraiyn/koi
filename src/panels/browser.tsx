// The page shows on this device, not the session's machine: `pageUrl` maps the machine's `localhost` to its address
// where known, otherwise `localhost` is this device, which the bar says.
import { effect, openUrl, signal, Text, View, WebView, type WebViewNavigation, type WebViewRef } from "nsh";
import { Icon } from "nsh-icon";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw, TriangleAlert, X } from "nsh-icon-lucide";
import { isLocalPage, pageUrl, unreachable } from "../app/links";
import { Button, IconButton } from "../ui/button";
import { Input } from "../ui/input";
import { iconSize, small } from "../ui/scale";
import { terminal, touch } from "../lib/platform";
import { definePanel, newPanelId, type PanelProps } from "./kind";
import { State } from "./parts";

export type BrowserData = { kind: "browser"; url: string; id: string };

/** The page each browser panel is at, by id, so a panel shown again reopens it. */
const pages = new Map<string, string>();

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
  // The last address asked for: navigating within the page does not change it.
  const src = signal(pages.get(id) ?? pageUrl(props.host, addressOf(props.panel.url)));
  const nav = signal<WebViewNavigation>();
  const failure = signal<{ message: string; code?: string }>();
  const address = signal(src());
  const typing = signal(false);
  const available = signal(!terminal);
  if (available()) void WebView.available().then(available.set);

  const url = () => nav()?.url || src();
  const loading = () => nav()?.loading ?? false;

  function go(typed: string) {
    const next = pageUrl(props.host, addressOf(typed));
    typing.set(false);
    if (!next) return void address.set(url());
    failure.set(undefined);
    address.set(next);
    pages.set(id, next);
    // The same address again: load it again.
    if (next === src()) view?.reload();
    else src.set(next);
  }

  // Opened again with another address (a link to this panel's page): show it.
  let asked = props.panel.url;
  effect(() => {
    if (props.panel.url !== asked) go((asked = props.panel.url));
  });

  const navigated = (event: WebViewNavigation) => {
    nav.set(event);
    if (event.url) pages.set(id, event.url);
    if (!typing()) address.set(event.url || src());
    props.retitle(event.title.trim() || undefined);
  };

  const openOutside = () => void openUrl(url()).catch(() => {});
  // The page is served on the session's machine, which this device cannot reach.
  const elsewhere = () => unreachable(props.host, url());
  const shown = () => {
    const error = failure();
    if (error) return failureOf(error);
    if (!available()) return failureOf({ message: "", code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
  };

  return (
    <View class="flex-1 bg-background">
      <View class={`${small} flex-row items-center gap-0.5 border-b border-border px-1`}>
        <IconButton small icon={ArrowLeft} label="Back" onPress={() => view?.goBack()} class={nav()?.canGoBack ? "" : "opacity-40"} />
        <IconButton small icon={ArrowRight} label="Forward" onPress={() => view?.goForward()} class={nav()?.canGoForward ? "" : "opacity-40"} />
        <If when={loading()} else={<IconButton small icon={RotateCw} label="Reload" onPress={() => (failure.set(undefined), view?.reload())} />}>
          <IconButton small icon={X} label="Stop" onPress={() => view?.stopLoading()} />
        </If>
        <Input
          value={address()}
          onChange={({ value }) => (typing.set(true), address.set(value))}
          onSubmit={({ text }) => go(text)}
          placeholder="Address"
          accessibilityLabel="Address"
          keyboardType="url"
          returnKeyType="go"
          autoCapitalize="none"
          autoCorrect={false}
          selectTextOnFocus
          class={`mx-1 flex-1 ${touch ? "" : "min-h-0 h-(--control-xs)"} text-xs`}
        />
        <IconButton small icon={ExternalLink} label="Open in browser" onPress={openOutside} />
      </View>
      <View class="h-0.5">
        <If when={loading()}>
          <View class="h-full w-full bg-primary/60" accessibilityLabel="Loading" />
        </If>
      </View>
      <If when={elsewhere()}>
        <View class="flex-row items-center gap-2 border-b border-border bg-raised px-3 py-1">
          <Icon icon={Globe} size={iconSize.small} class="text-faint" />
          <Text class="flex-1 text-xs text-muted-foreground">This page is served on {props.host.name}; here it opens on this device.</Text>
        </View>
      </If>
      <View class="flex-1">
        <If when={available()}>
          <WebView
            ref={(ref) => (view = ref)}
            src={src()}
            onLoadStart={(event) => (failure.set(undefined), navigated(event))}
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
              <State icon={TriangleAlert} title={state().title} detail={state().detail}>
                <View class="flex-row gap-2 pt-1">
                  <If when={available()}>
                    <Button label="Reload" icon={RotateCw} onPress={() => (failure.set(undefined), view?.reload())} />
                  </If>
                  <Button label="Open in browser" icon={ExternalLink} onPress={openOutside} />
                </View>
              </State>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}

export const browserPanel = definePanel<BrowserData>({
  kind: "browser",
  name: "Browser",
  icon: Globe,
  id: (panel) => panel.id,
  title: (panel) => pageName(panel.url),
  Content: BrowserPanel,
  closed: (panel) => void pages.delete(panel.id),
  tile: {
    hint: () => "A dev server's page, or any address",
    offered: () => !terminal,
    ask: { label: "Address", placeholder: "localhost:3000, or any address", keyboard: "url" },
    panel: (_, url) => ({ kind: "browser", url, id: newPanelId() }),
  },
});
