// The web address mirrors what the app shows, as the URL fragment (`#/settings`, `#/<machine id>/<session>`), so back,
// forward, reload and shared links work. Settings' pages are the app's stack's, which keeps the browser's history of
// them itself: its address replaces the entry rather than adding one. An address the app already shows is not
// followed again, so the stack's own history steps do not reset the page.
import { batch, effect, signal, UrlScheme, untracked } from "nsh";
import { hostById } from "./machines";
import { openSession, openSettings, settingsOpen, shown } from "./nav";
import { notify } from "../ui/toast";
import { inPage } from "../lib/traits";

const fragment = () => {
  if (settingsOpen()) return "#/settings";
  const open = shown();
  return open ? `#/${encodeURIComponent(open.host.id)}/${encodeURIComponent(open.id)}` : "#/";
};
const base = () => (UrlScheme.url() ?? "").split("#")[0];

/** A session the address names that is not listed yet: opened once its machine lists it, else dropped with a toast. */
const wanted = signal<{ machine: string; id: string }>();
effect(() => {
  const want = wanted();
  const host = want && hostById(want.machine);
  // A connected machine lists all its sessions: one it does not list is gone.
  if (!want || !host || host.connected?.() === false) return;
  const listed = host.sessions().some((session) => session.id === want.id);
  untracked(() => {
    wanted.set(undefined);
    if (listed) return openSession(host, want.id);
    UrlScheme.setUrl(`${base()}#/`, { history: "replace" });
    notify(`That session is no longer on ${host.name}`, { tone: "error" });
  });
});

/** Shows what `url`'s fragment names. */
function follow(url: string) {
  if (`#${url.split("#")[1] ?? "/"}` === untracked(fragment)) return;
  const [, first, second] = (url.split("#")[1] ?? "").split("/").map(decodeURIComponent);
  if (first === "settings") return settingsOpen() || openSettings();
  batch(() => {
    settingsOpen.set(false);
    shown.set(undefined);
    wanted.set(first && second ? { machine: first, id: second } : undefined);
  });
}

if (inPage) {
  follow(UrlScheme.url() ?? "");
  UrlScheme.on("change", ({ url }) => follow(url));
  effect(() => {
    const next = fragment();
    const url = UrlScheme.url() ?? "";
    // Something else opened meanwhile: the address follows it instead.
    if (wanted() && (shown() || settingsOpen())) untracked(() => wanted.set(undefined));
    // Settings' pages come and go with the stack's own entries.
    const settings = next === "#/settings" || url.endsWith("#/settings");
    if (!wanted() && !url.endsWith(next)) untracked(() => UrlScheme.setUrl(base() + next, { history: url.includes("#") && !settings ? "push" : "replace" }));
  });
}
