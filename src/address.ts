// The app's address on the web: what the main pane shows, as the page's URL
// fragment (`#/settings`, `#/<machine>/<session>`), so the browser's back and
// forward step through what was opened and a reload or a shared link opens it
// again. nsh keeps the address (`UrlScheme`): the app sets it as it changes
// and hears the browser move it. Phones navigate their `NavStack`, whose pages
// the browser's back already pops.
import { effect, platform, signal, UrlScheme, untracked } from "nsh";
import { hosts } from "./machines";
import { openSession, phone, shown } from "./nav";
import { settingsOpen } from "./settings";

const fragment = () => {
  if (settingsOpen()) return "#/settings";
  const open = shown();
  return open ? `#/${encodeURIComponent(open.host.name)}/${encodeURIComponent(open.id)}` : "#/";
};
const base = () => (UrlScheme.url() ?? "").split("#")[0];

/** A session the address names that is not listed yet: opened once its machine lists it. */
const wanted = signal<{ machine: string; id: string }>();
effect(() => {
  const want = wanted();
  const host = want && hosts().find((each) => each.name === want.machine);
  if (want && host?.sessions().some((session) => session.id === want.id)) untracked(() => (wanted.set(undefined), openSession(host, want.id)));
});

/** Shows what `url`'s fragment names. */
function follow(url: string) {
  const [, first, second] = (url.split("#")[1] ?? "").split("/").map(decodeURIComponent);
  settingsOpen.set(first === "settings");
  if (first === "settings") return;
  shown.set(undefined);
  wanted.set(first && second ? { machine: first, id: second } : undefined);
}

if (platform.os === "web" && !phone) {
  follow(UrlScheme.url() ?? "");
  UrlScheme.on("change", ({ url }) => follow(url));
  // Each change of what shows is an entry of the history; none while a session the address names is on its way.
  effect(() => {
    const next = fragment();
    const url = UrlScheme.url() ?? "";
    // Something else opened meanwhile: the address follows it instead.
    if (wanted() && (shown() || settingsOpen())) untracked(() => wanted.set(undefined));
    if (!wanted() && !url.endsWith(next)) untracked(() => UrlScheme.setUrl(base() + next, { history: url.includes("#") ? "push" : "replace" }));
  });
}
