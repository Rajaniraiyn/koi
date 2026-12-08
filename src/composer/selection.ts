import { type Agent, busy, type Host } from "../host";
import { confirm } from "../ui/dialog";

export async function selectRun(host: Host, id: string, agent: Agent, model?: string | null) {
  const session = host.sessions().find((entry) => entry.id === id);
  if (!session || (session.agent === agent && (model === undefined || model === (session.model ?? null)))) return;
  const switching = agent !== session.agent;
  if (switching && (busy(session.status) || session.queue.length)) throw new Error("Wait for the running turn and queued prompts to finish before switching harnesses.");
  let confirmed;
  if (session.hasMessages ?? host.chat(id).messages.length > 0) {
    const detail = switching
      ? "The new harness will receive the visible conversation as context and start with a fresh prompt cache."
      : "The selected model starts with its own prompt cache. The first reply with this model may take longer or use more billable input tokens.";
    if (!await confirm(switching ? "Switch harness?" : "Switch model?", switching ? "Switch harness" : "Switch model", detail, false)) return;
    confirmed = { agent: session.agent, model: session.model ?? null };
  }
  await host.selectModel(id, { agent, model, confirmed });
}
