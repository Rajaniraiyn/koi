// A new session not made yet: "What should we work on?" over the composer, with the workspace it
// goes to. The first prompt makes the session there (with the chosen agent, model and mode, else the
// workspace's last), sends it and opens it. A failed send keeps the text and shows why.
import { keyboardFrame, resource, safeArea, signal, Text, View } from "nsh";
import { Folder, FolderPlus, MessageSquareDashed } from "nsh-icon-lucide";
import { type Agent, agentIds, permissionModesOf } from "../host";
import { AttachmentDrop } from "../composer/attachments";
import { Composer, composerBand, tapPutsKeyboardAway } from "../composer/composer";
import { promptSender } from "../composer/sender";
import { setDraft } from "../composer/drafts";
import { hosts } from "./machines";
import { addWorkspace, chooseTarget, type Target, targetName, targets } from "../sidebar/model";
import { Menu, MenuTrigger } from "../ui/menu";
import { cells } from "../lib/traits";
import { short, stacked } from "../ui/space";
import { keepComposerFocus } from "../lib/focus";
import { opening, openSession, openSettings } from "./nav";
import { ComposerNotice } from "../composer/notice";
import { suggestionsFor } from "../composer/completions";
import { defaultModelOf, modelCatalog } from "../composer/models";

/** Chooses the draft's workspace among every machine's, or adds one. */
function TargetPicker(props: { target: Target }) {
  const many = () => hosts().length > 1;
  const items = () => [
    ...targets().map((target, index) => ({
      id: String(index),
      label: many() ? `${targetName(target)} · ${target.host.name}` : targetName(target),
      icon: target.scratch ? MessageSquareDashed : Folder,
      checked: target.host === props.target.host && target.path === props.target.path,
    })),
    { id: "add", label: "Add workspace…", icon: FolderPlus, separated: true },
  ];
  return (
    <Menu
      items={items()}
      onSelect={(id) => (id === "add" ? addWorkspace() : chooseTarget(targets()[Number(id)]))}
      // Add workspace… leaves the focus to the folder picker.
      refocus={(id) => id !== "add"}
      accessibilityLabel="Workspace"
      trigger={
        <MenuTrigger icon={props.target.scratch ? MessageSquareDashed : Folder} label={targetName(props.target)} accessibilityLabel="Workspace" chevron>
          <If when={many()}>
            <Text class="line-clamp-1 shrink text-sm text-faint">{props.target.host.name}</Text>
          </If>
        </MenuTrigger>
      }
    />
  );
}

/** The draft's key in the drafts, per workspace. */
const draftKey = (target: Target) => `new\n${target.path}`;

export function Draft(props: { target: Target }) {
  const host = () => props.target.host;
  const defaults = resource(() => ({ host: host(), path: props.target.path }), ({ host, path }) => host.workspaceDefaults(path));
  const picked = signal<{ agent?: Agent; models: Partial<Record<Agent, string>>; modes: Partial<Record<Agent, string>> }>({ models: {}, modes: {} });
  const agent = (): Agent => picked().agent ?? defaults()?.agent ?? agentIds[0];
  const catalog = modelCatalog(host, agent);
  const model = () => picked().models[agent()] ?? defaults()?.agents[agent()]?.model ?? defaultModelOf(catalog()?.[agent()]);
  const mode = () => picked().modes[agent()] ?? defaults()?.agents[agent()]?.permissionMode;
  const sender = promptSender({
    host,
    key: () => draftKey(props.target),
    issue: () => {
      const issue = catalog.issues()[agent()];
      return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: () => catalog.check() }, { label: "Open Settings", onPress: () => openSettings(agent()) }] } : undefined;
    },
  });

  /** Makes the session in the chosen workspace and starts it; one that fails to start is removed. */
  const send = async () => {
    const target = props.target;
    let made: string | undefined;
    const sent = await sender.submit(async ({ text, files }) => {
      const id = await (target.scratch ? target.host.createScratchSession() : target.host.createSession(target.path));
      opening.set({ host: target.host, id });
      try {
        await target.host.setAgent(id, agent());
        const chosen = model();
        if (chosen) await target.host.setModel(id, chosen);
        const permissionMode = mode();
        if (permissionMode) await target.host.setPermissionMode(id, permissionMode);
        await target.host.send(id, text, files);
        made = id;
      } catch (error) {
        opening.set(undefined);
        // The send failed and rethrows; a cleanup that fails too leaves an empty session, which is listed and can be deleted.
        target.host.removeSession(id).catch((cleanup) => console.error("Could not remove the unsent session", cleanup));
        throw error;
      }
    });
    if (!sent || !made) return;
    keepComposerFocus();
    openSession(target.host, made);
  };

  return (
    <AttachmentDrop count={sender.files().length} onAttach={(added) => sender.setFiles([...sender.files(), ...added])} class={`flex-1 ${short() ? "justify-end" : ""}`} style={{ paddingBottom: keyboardFrame().height || safeArea().bottom }}>
      {/* In a terminal the hero sits low, like a shell's prompt; stacked, it is centered over the composer at the bottom, in the thumb's reach.
          Short (a phone on its side), the composer sits on the bottom edge under the place alone, and a soft keyboard
          leaves it the room by itself. */}
      {/* The page above the composer: a tap on it puts the soft keyboard away (`tapPutsKeyboardAway`); the workspace
          button in it takes its own. */}
      <View
        onPress={tapPutsKeyboardAway()}
        focusable={false}
        class={`px-4 ${short() ? "flex-1 justify-end pb-3" : `pb-6 ${cells ? "grow-2 justify-end" : stacked() ? "flex-1 justify-center" : "flex-1 justify-end"}`}`}
      >
        <If when={!short() || !keyboardFrame().height}>
          <View class="w-full max-w-(--content-width) items-center gap-2 self-center">
            <If when={!short()}>
              <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
            </If>
            <View class="flex-row items-center gap-0.5">
              <Text class="text-sm text-muted-foreground">in</Text>
              <TargetPicker target={props.target} />
            </View>
          </View>
        </If>
      </View>
      {/* Floats as far over the bottom edge (the home indicator, or the soft keyboard's top) as a session's composer does
          (`composerBand`), so it does not move between a draft and its session. */}
      <View class={`w-full max-w-(--content-width) gap-2 self-center px-4 ${composerBand()}`}>
        <If when={sender.notice()}>{(notice) => <ComposerNotice notice={notice()} />}</If>
        <Composer
          draft={sender.draft()}
          onDraft={(value) => setDraft(host(), draftKey(props.target), value)}
          onSend={() => void send()}
          busy={false}
          disabled={sender.blocked()}
          suggestions={suggestionsFor(host(), agent(), props.target.path)}
          model={{
            catalog: catalog(),
            agent: agent(),
            model: model(),
            onChange: (next, id) => picked.update((was) => ({ ...was, agent: next, models: { ...was.models, [next]: id } })),
            agentIssues: catalog.picker(),
            loadModels: catalog.load,
          }}
          permission={{ modes: permissionModesOf(agent()), value: mode() ?? "", onChange: (chosen) => picked.update((was) => ({ ...was, modes: { ...was.modes, [agent()]: chosen } })) }}
          docked={stacked()}
          attachments={{ files: sender.files(), onChange: sender.setFiles }}
        />
      </View>
      <If when={!stacked() && !short()}>
        <View class="flex-1" />
      </If>
    </AttachmentDrop>
  );
}
