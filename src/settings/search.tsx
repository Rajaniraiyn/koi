// Settings' search: one field that finds single settings across every page, as Windows' "Find a setting" and macOS's
// System Settings search do. Typing lists the matching rows by page in place of the list of pages; a result opens its
// page and asks for its row (`target`, `parts.tsx`), which scrolls into view and holds the selection's fill a moment.
// Clearing the field gives the list of pages back.
//
// Where the field sits follows the OS's own settings (`settings.tsx`): in the rail's bar on Windows and Linux, under
// the traffic lights atop the sidebar on macOS, atop the list of pages where it stands alone (iOS, Android, a narrow
// window). Its look is `SearchField`'s everywhere, the results the rail's own rows or the list's own links.
//
// The index. Settings' rows are JSX whose labels and conditions live in the pages, so nothing rendered can be searched
// before its page is open. What is data already is read from the data: each harness's options, the shortcuts Keyboard
// lists, the choices of a few rows. The rest is `written` below, one line per row, its `when` the page's own condition
// for showing it, so a result never opens on a row that is not there. `search.test.tsx` holds this list to the pages:
// every literal label of a row or title of a section in them is listed here (or among the few it says are not
// settings), and every label listed here is in them, so a row added, renamed or removed fails it until this follows.
import { computed, effect, type InputRef, keymap, signal, Text, untracked, View, type ViewRef } from "nsh";
import type { SettingsSection } from "../app/nav";
import { shortcuts } from "../app/commands";
import { hosts, local, machineList, pairing } from "../app/machines";
import { offersTray } from "../app/presence";
import { agentIds, agents, permissionModesOf } from "../host";
import { hardwareKeyboard } from "../lib/input";
import { browserChords, cells, os, systemWindows } from "../lib/traits";
import { palettes } from "../theme/palettes";
import { codeFonts, densityChoices, display, sendKey, staleCache, typeChoices } from "../theme/preferences";
import { IconButton } from "../ui/button";
import { feedbackChoices, offersSounds } from "../ui/feedback";
import { SearchField } from "../ui/input";
import { SidebarRow } from "../ui/row";
import { activityModes, paneChoices, schemes } from "./appearance";
import { LinkRow, pageInset, pageLead, Section, target } from "./parts";
import { composerKeys, delegable } from "./system";
import * as icon from "../ui/icon";
import { type } from "../ui/type";

/** A setting search can find: the label of its row (or the title of its section) on `page`, and what else it matches. */
export type Setting = {
  page: SettingsSection;
  label: string;
  /** The row's description, or what it says in substance where the page words it by the current value. */
  detail?: string;
  /** The title of the section it is in. */
  section?: string;
  /** Its choices' names, so "dark" finds Theme. */
  keywords?: string;
  /** Whether the page shows it now: the page's own condition. */
  when?: () => boolean;
};

const withMachine = () => hosts().length > 0;
const withDelegation = () => !!local?.delegation;

/** The rows whose labels the pages write out, in their order. */
export const written: Setting[] = [
  { page: "general", section: "New sessions", label: "Agent", detail: "Where a workspace has no sessions yet.", when: withMachine },
  { page: "general", section: "New sessions", label: "Reasoning effort", detail: "Applies to harnesses that support it.", when: withMachine },
  { page: "general", section: "Composer", label: "Send with", detail: "Which key sends a prompt and which adds a line", when: hardwareKeyboard },
  { page: "general", section: "Composer", label: "Follow-ups", detail: "A prompt sent while the agent works joins its turn or waits for it to end", keywords: "Steer Queue" },
  { page: "general", section: "Links", label: "Open web links in", detail: "A web page opens in a panel beside the conversation or in your browser.", keywords: "Koi Browser system", when: () => !cells },
  { page: "general", section: "Notifications", label: "Notify when a session finishes", detail: "A session finished, or stopped with an error." },
  { page: "general", section: "Notifications", label: "Notify when a session needs approval", detail: "A session waits for you to allow a tool." },
  { page: "general", section: "Notifications", label: "Play sounds", detail: "A quiet sound for the events above while Koi is in the background.", when: offersSounds },
  { page: "general", section: "Feedback", label: "Interface feedback", detail: "Haptics", when: () => feedbackChoices().length > 1 },
  { page: "general", section: "Archive", label: "Archive idle sessions", detail: "Sessions on this computer with no activity for this long.", when: () => !!local?.autoArchive },
  { page: "general", section: "This computer", label: "Open at login", detail: "Koi starts when you log in, so a paired phone finds this computer.", when: () => systemWindows },
  { page: "general", section: "This computer", label: "Keep running in the tray", detail: "Closing the window leaves Koi in the tray.", when: () => systemWindows && offersTray },

  { page: "appearance", section: "Theme", label: "Theme", detail: "Follows your system’s appearance.", keywords: schemes.map((scheme) => scheme.label).join(" ") },
  { page: "appearance", section: "Theme", label: "Palette", keywords: palettes.map((palette) => palette.label).join(" ") },
  { page: "appearance", section: "Theme", label: "Accent", detail: "Buttons, selection and focus rings." },
  { page: "appearance", section: "Text", label: "Reply text size", detail: "The conversation's text.", when: () => typeChoices },
  { page: "appearance", section: "Text", label: "Line height", keywords: "Relaxed Compact", when: () => typeChoices },
  { page: "appearance", section: "Text", label: "Code text size", detail: "Code blocks, diffs and files.", when: () => typeChoices },
  { page: "appearance", section: "Text", label: "Code font", when: () => typeChoices && codeFonts.length > 0 },
  { page: "appearance", section: "Layout", label: "Density", detail: "The height of rows, buttons and fields.", when: () => typeChoices && densityChoices() },
  { page: "appearance", section: "Layout", label: "Main pane", detail: "Inset as an island on the window, or flush beside the sidebar, edge to edge.", when: () => typeChoices && paneChoices() },
  { page: "appearance", section: "Layout", label: "Corners", detail: "How round buttons, cards and the pane are.", when: () => typeChoices },
  { page: "appearance", section: "Layout", label: "Conversation width", detail: "How wide replies and the composer grow in a large window.", when: () => typeChoices && paneChoices() },
  { page: "appearance", section: "Conversation", label: "Conversation background", keywords: "Plain Gradient", when: () => !cells },
  { page: "appearance", section: "Conversation", label: "Tool activity", keywords: activityModes.map((mode) => mode.label).join(" ") },
  { page: "appearance", section: "Conversation", label: "Expand tool groups", detail: "Show the steps in each group by default.", when: () => display().activity === "full" },
  { page: "appearance", section: "Conversation", label: "Show reasoning", detail: "The agent's thinking, among its work.", when: () => display().activity === "full" },
  { page: "appearance", section: "Files and diffs", label: "Wrap long lines", detail: "In diffs and files, rather than scrolling sideways." },
  { page: "appearance", section: "Files and diffs", label: "Diff layout", detail: "Split where the panel is wide enough.", keywords: "Unified Split" },
  { page: "appearance", section: "Sidebar", label: "Session times", keywords: "Ago Time Off" },

  { page: "harnesses", section: "Context", label: "Suggest compacting a stale conversation", detail: "When you return after the provider's prompt cache expired, offer to compact." },
  { page: "harnesses", section: "Context", label: "Only above", detail: "Tokens in the conversation.", when: () => staleCache().suggest },

  { page: "usage", label: "Dates" },
  { page: "usage", label: "Harness" },
  { page: "usage", label: "Model" },
  { page: "usage", label: "Chart metric", keywords: "Tokens Reported cost" },
  { page: "usage", section: "Daily usage", label: "Daily usage" },
  { page: "usage", section: "By harness and model", label: "By harness and model" },
  { page: "usage", section: "By machine", label: "By machine", detail: "Each machine counts what its sessions used, delegated tasks included." },

  { page: "devices", section: "Pair a device", label: "Pair a device", detail: "Scan to open the pairing link.", when: () => !!pairing() },
  { page: "devices", section: "Machines", label: "Machines", detail: "Desktops running Koi, and machines reached over SSH." },
  { page: "devices", section: "Machines", label: "Let agents delegate to this machine", when: () => withDelegation() && machineList().some(delegable) },
  {
    page: "devices",
    section: "Machines",
    label: "Access limit",
    detail: "The most a delegated task may do there.",
    when: () => machineList().some((machine) => delegable(machine) && local?.delegation?.access(machine.id) !== undefined),
  },
  { page: "devices", section: "Machines", label: "Copy-on-write checkouts", detail: "Saves disk on supported filesystems.", when: withDelegation },
  { page: "devices", section: "Machines", label: "Remove clean checkouts automatically", detail: "Clean isolated checkouts are removed when their session ends.", when: withDelegation },
  { page: "devices", section: "Isolated checkouts", label: "Isolated checkouts", detail: "Worktree checkouts created for delegated tasks.", when: () => withDelegation() && !!local?.worktrees },

  { page: "about", section: "Koi", label: "Version" },
  { page: "about", section: "Koi", label: "Platform" },
  { page: "about", section: "Koi", label: "This machine", when: () => !!local },
];

/** The rows that are data already: each harness's page (its status, defaults and own options) and Keyboard's
 * shortcuts, as those pages list them. */
export const derived = (): Setting[] => [
  ...agentIds.flatMap((agent): Setting[] => [
    { page: agent, section: "Status", label: "Installed", when: withMachine },
    { page: agent, section: "Status", label: "Signed in", when: withMachine },
    { page: agent, section: "New sessions", label: "Model", when: withMachine },
    ...(permissionModesOf(agent).length ? [{ page: agent, section: "New sessions", label: "Permission mode", when: withMachine }] : []),
    ...(agents[agent].harness.options ?? []).map((option) => ({ page: agent, section: "Harness options", label: option.label, detail: option.detail, when: withMachine })),
  ]),
  ...shortcuts().map((shortcut) => ({ page: "keyboard" as const, section: "App", label: shortcut.label, keywords: "shortcut" })),
  ...composerKeys(sendKey() === "mod+enter").map((shortcut) => ({ page: "keyboard" as const, section: "Composer", label: shortcut.label, keywords: "shortcut" })),
];

/** A page search groups by: its id, name and icon (`settings.tsx`'s). */
export type SearchPage = { id: SettingsSection; label: string; icon: string };
/** A result: a setting, or the page itself where its name matches (`row` false). */
type Result = { key: string; page: SearchPage; label: string; row: boolean };

/** The settings `text` finds on `pages` (the ones shown, in their order), grouped by page: every word of it somewhere in
 * a setting's label, description, section or choices. Within a page, labels that start with it come first, then labels
 * that hold every word, then the rest, each in the page's order. */
export function find(text: string, pages: SearchPage[], settings: Setting[] = [...written, ...derived()]) {
  const asked = text.trim().toLowerCase();
  const words = asked.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const holds = (...parts: (string | undefined)[]) => {
    const said = parts.filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => said.includes(word));
  };
  const rank = (setting: Setting) => (setting.label.toLowerCase().startsWith(asked) ? 0 : holds(setting.label) ? 1 : 2);
  return pages.flatMap((page) => {
    const seen = new Set<string>();
    const rows = settings
      .filter((setting) => setting.page === page.id && (setting.when?.() ?? true) && holds(setting.label, setting.detail, setting.section, setting.keywords))
      .map((setting, order) => ({ setting, order, rank: rank(setting) }))
      .sort((a, b) => a.rank - b.rank || a.order - b.order)
      .flatMap(({ setting }): Result[] => (seen.has(setting.label) ? [] : (seen.add(setting.label), [{ key: `${page.id}:${setting.label}`, page, label: setting.label, row: true }])));
    const results: Result[] = [...(holds(page.label) ? [{ key: page.id, page, label: page.label, row: false }] : []), ...rows];
    return results.length ? [{ page, results }] : [];
  });
}

/** What the field says, as the OS's own settings say it. */
export const searchLabel = os === "windows" ? "Find a setting" : os === "android" ? "Search settings" : "Search";
/** Find's key, as the keymap writes the app's own (`lib/keys.ts`): a browser keeps Mod+F for its own find. */
const findKey = browserChords ? "alt+f" : "mod+f";

/** The query, one for Settings: the rail and the list alone are one search, kept as the room swaps one for the other
 * (a window narrowed to the stacked layout keeps what was typed). */
export const query = signal("");

/**
 * The search of one list of pages (the rail, or the list alone): its `Field` and its `Results`, which may sit apart (the
 * field in the bar, the results in the rail's scroll). `active`: Mod+F focuses this field (the list shown, not one
 * under a pushed page). `collapsed`: there is no room for the field (a rail of icons alone), so a search button stands
 * in for it until it is asked for. `onLeave`: Escape in the empty field.
 */
export function settingsSearch(props: {
  pages: () => SearchPage[];
  onOpen: (id: SettingsSection) => void;
  active: () => boolean;
  collapsed?: () => boolean;
  onLeave?: () => void;
}) {
  let input: InputRef | undefined;
  /** The field asked for where it is collapsed: by its button or the shortcut. */
  const opened = signal(false);
  const searching = () => !!query().trim();
  const groups = computed(() => find(query(), props.pages()));
  const flat = computed(() => groups().flatMap((group) => group.results));
  const rows = new Map<string, ViewRef>();
  // Where the keyboard is: the field (-1) or a result, and whether it is in the search at all.
  const at = signal(-1);
  const inField = signal(false);
  const inResults = signal(false);

  const pick = (result: Result) => {
    props.onOpen(result.page.id);
    target.set(result.row ? { page: result.page.id, label: result.label } : undefined);
  };
  const focusField = () => {
    opened.set(true);
    input?.focus();
  };

  effect(() => {
    if (props.active()) return keymap.bind(findKey, focusField, { when: "always" });
  });
  // Up and Down walk from the field through the results and back, as a search's suggestions do; they stop at the ends.
  effect(() => {
    if (!(inField() || inResults()) || !flat().length) return;
    const move = (by: number) => {
      const list = untracked(flat);
      const next = Math.max(-1, Math.min(list.length - 1, untracked(at) + by));
      if (next < 0) input?.focus();
      else rows.get(list[next]!.key)?.focus();
    };
    return keymap.bind({ down: () => move(1), up: () => move(-1) }, { when: "always", overFocused: true });
  });
  // Escape on a result clears the search and puts the keyboard back in the field (the field's own Escape clears it
  // there, then leaves it).
  effect(() => {
    if (!inResults()) return;
    return keymap.bind("escape", () => (query.set(""), focusField()), { when: "always", overFocused: true });
  });

  const collapsed = () => !!props.collapsed?.() && !opened() && !searching();

  function Field(field: { class?: string }) {
    return (
      // The field takes its presses where it sits in a bar that drags the window: its icon and its edges too.
      <View
        desktop={{ windowDrag: false }}
        class={field.class ?? ""}
        onFocusIn={() => (inField.set(true), at.set(-1))}
        onFocusOut={() => (inField.set(false), !query() && opened.set(false))}
      >
        <If when={!collapsed()} else={<IconButton kind="bar" icon={icon.search} label={searchLabel} shortcut={findKey} onPress={focusField} />}>
          <SearchField
            ref={(ref) => (input = ref)}
            value={query()}
            onChange={query.set}
            placeholder={searchLabel}
            autoFocus={untracked(opened)}
            onSubmit={() => {
              const first = flat()[0];
              if (first) pick(first);
            }}
            onLeave={props.onLeave}
          />
        </If>
      </View>
    );
  }

  /** `rail`: the rail's rows under each page's name; `list`: the list's own sections of links, as the pages are. */
  function Results(results: { form: "rail" | "list" }) {
    const indexOf = (result: Result) => flat().findIndex((each) => each.key === result.key);
    const keep = (result: Result) => (ref: ViewRef) => rows.set(result.key, ref);
    const accessibilityLabel = (result: Result) => (result.row ? `${result.label}, ${result.page.label}` : result.page.label);
    return (
      <View class={results.form === "rail" ? "gap-(--space-gap)" : "gap-(--space-section)"} onFocusIn={() => inResults.set(true)} onFocusOut={() => inResults.set(false)}>
        <Each of={groups()} key={(group) => group.page.id}>
          {(group) => (
            <If
              when={results.form === "rail"}
              else={
                <Section title={group().page.label}>
                  <Each of={group().results} key={(result) => result.key}>
                    {(result) => (
                      <View onFocusIn={() => at.set(indexOf(result()))}>
                        <LinkRow ref={keep(result())} label={result().label} accessibilityLabel={accessibilityLabel(result())} icon={group().page.icon} onPress={() => pick(result())} />
                      </View>
                    )}
                  </Each>
                </Section>
              }
            >
              <View class="gap-0.5">
                <Text role="header" class={`px-2 pb-1 ${type.meta} font-medium text-faint`}>{group().page.label}</Text>
                <Each of={group().results} key={(result) => result.key}>
                  {(result) => (
                    <View onFocusIn={() => at.set(indexOf(result()))}>
                      <SidebarRow ref={keep(result())} onPress={() => pick(result())} accessibilityLabel={accessibilityLabel(result())}>
                        <Text class={`line-clamp-1 flex-1 ${type.body} text-foreground`}>{result().label}</Text>
                      </SidebarRow>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          )}
        </Each>
        <If when={!flat().length}>
          <Text class={`${results.form === "rail" ? "px-2" : `${pageInset} ${pageLead}`} py-2 ${type.body} text-muted-foreground`}>No matching settings</Text>
        </If>
      </View>
    );
  }

  return { Field, Results, searching, expanded: () => opened() || searching() };
}
