// A new session not made yet: "What should we work on?" over the composer, with the workspace it
// goes to. The first prompt makes the session there (with the chosen agent, model and mode, else the
// workspace's last), sends it and opens it. A failed send keeps the text and shows why.
import { keyboardFrame, resource, signal, Text, View } from "nsh";
import { Folder, FolderPlus, MessageSquareDashed } from "nsh-icon-lucide";
import { type Agent, agentIds, permissionModesOf } from "../host";
import { ImageDrop } from "../composer/attachments";
import { Composer } from "../composer/composer";
import { promptSender } from "../composer/sender";
import { setDraft } from "../composer/drafts";
import { hosts } from "../sync/machines";
import { addWorkspace, chooseTarget, type Target, targetName, targets } from "../sidebar/model";
import { Menu, MenuTrigger } from "../ui/menu";
import { terminal } from "../lib/platform";
import { keepComposerFocus } from "./focus";
import { openSession, openSettings } from "./nav";
import { ComposerNotice } from "../composer/notice";
import { suggestionsFor } from "../composer/completions";
import { agentHealth, defaultModelOf, modelCatalog } from "../composer/models";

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
  const catalog = modelCatalog(host);
  const health = agentHealth(host, catalog);
  const picked = signal<{ agent?: Agent; models: Partial<Record<Agent, string>>; modes: Partial<Record<Agent, string>> }>({ models: {}, modes: {} });
  const agent = (): Agent => picked().agent ?? defaults()?.agent ?? agentIds[0];
  const model = () => picked().models[agent()] ?? defaults()?.agents[agent()].model ?? defaultModelOf(catalog()?.[agent()]);
  const mode = () => picked().modes[agent()] ?? defaults()?.agents[agent()].permissionMode;
  const sender = promptSender({
    host,
    key: () => draftKey(props.target),
    issue: () => {
      const issue = health.issues()[agent()];
      return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: health.check }, { label: "Open Settings", onPress: () => openSettings(agent()) }] } : undefined;
    },
  });

  /** Makes the session in the chosen workspace and starts it; one that fails to start is removed. */
  const send = async () => {
    const target = props.target;
    let made: string | undefined;
    const sent = await sender.submit(async ({ text, images }) => {
      const id = await (target.scratch ? target.host.createScratchSession() : target.host.createSession(target.path));
      try {
        await target.host.setAgent(id, agent());
        const chosen = model();
        if (chosen) await target.host.setModel(id, chosen);
        const permissionMode = mode();
        if (permissionMode) await target.host.setPermissionMode(id, permissionMode);
        await target.host.send(id, text, images);
        made = id;
      } catch (error) {
        target.host.removeSession(id).catch(() => {});
        throw error;
      }
    });
    if (!sent || !made) return;
    keepComposerFocus();
    openSession(target.host, made);
  };

  return (
    <ImageDrop count={sender.images().length} onAttach={(added) => sender.setImages([...sender.images(), ...added])} class="flex-1" style={{ paddingBottom: keyboardFrame().height }}>
      {/* In a terminal the hero sits low, like a shell's prompt. */}
      <View class={`justify-end px-4 pb-6 ${terminal ? "grow-2" : "flex-1"}`}>
        <View class="w-full max-w-(--content-width) items-center gap-2 self-center">
          <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
          <View class="flex-row items-center gap-0.5">
            <Text class="text-sm text-muted-foreground">in</Text>
            <TargetPicker target={props.target} />
          </View>
        </View>
      </View>
      <View class="w-full max-w-(--content-width) gap-2 self-center px-4">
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
            agentIssues: health.picker(),
          }}
          permission={{ modes: permissionModesOf(agent()), value: mode() ?? "", onChange: (chosen) => picked.update((was) => ({ ...was, modes: { ...was.modes, [agent()]: chosen } })) }}
          docked={false}
          attachments={{ images: sender.images(), onChange: sender.setImages }}
        />
      </View>
      <View class="flex-1" />
    </ImageDrop>
  );
}
