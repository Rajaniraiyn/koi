// The app's address on the web: what the main pane shows, as the page's URL
// fragment (`#/settings`, `#/<machine>/<session>`), so the browser's back and
// forward step through what was opened and a reload or a shared link opens it
// again. nsh keeps the address (`UrlScheme`): the app sets it as it changes
// and hears the browser move it. Phones follow the same fragment for the
// session they show; Settings' pages there are their `NavStack`'s, whose pages
// the browser's back already pops. A link to a session its machine no longer
// lists (deleted, or a stale link) goes back to `#/`, and says so.
import { effect, platform, signal, UrlScheme, untracked } from "nsh";
import { hosts } from "../sync/machines";
import { openSession, openSettings, shown } from "./nav";
import { settingsOpen } from "../settings/preferences";
import { notify } from "../ui/toast";
import { phone } from "../lib/platform";

const fragment = () => {
  if (settingsOpen() && !phone) return "#/settings";
  const open = shown();
  return open ? `#/${encodeURIComponent(open.host.name)}/${encodeURIComponent(open.id)}` : "#/";
};
const base = () => (UrlScheme.url() ?? "").split("#")[0];

/** A session the address names that is not listed yet: opened once its machine lists it. */
const wanted = signal<{ machine: string; id: string }>();
effect(() => {
  const want = wanted();
  const host = want && hosts().find((each) => each.name === want.machine);
  // A machine lists all its sessions once it is connected: one it does not list is gone.
  if (!want || !host || host.connected?.() === false) return;
  const listed = host.sessions().some((session) => session.id === want.id);
  untracked(() => {
    wanted.set(undefined);
    if (listed) return openSession(host, want.id);
    UrlScheme.setUrl(`${base()}#/`, { history: "replace" });
    notify(`That session is no longer on ${want.machine}`, { tone: "error" });
  });
});

/** Shows what `url`'s fragment names. */
function follow(url: string) {
  const [, first, second] = (url.split("#")[1] ?? "").split("/").map(decodeURIComponent);
  if (first === "settings") return settingsOpen() || openSettings();
  settingsOpen.set(false);
  shown.set(undefined);
  wanted.set(first && second ? { machine: first, id: second } : undefined);
}

if (platform.os === "web") {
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
