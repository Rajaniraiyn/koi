// One suggestion above the composer when the provider's prompt cache for this conversation has expired: the next prompt
// would send all of it again at full price, so compacting first may be cheaper. The harness says whether and when its cache
// expires (`HarnessContext.promptCache`); nothing here names a provider. No timer runs: the clock is read when the
// session opens and when the app returns to the foreground or wakes from sleep, which is when a late return happens.
import { effect, lifecycle, signal, wakeCount } from "nsh";
import { agents, busy, type Host } from "../host";
import { isStale } from "../host/context";
import { messageOf } from "../lib/errors";
import { ComposerNotice } from "../composer/notice";
import { staleCache } from "../theme/preferences";
import { notify } from "../ui/toast";
import { compact as tokens } from "../lib/tokens";

/** Sessions whose suggestion is put off until their cache changes (the next turn writes a new expiry), by `host\nsession`. */
const putOff = signal<Readonly<Record<string, number>>>({});

/** "12 minutes", "3 hours", "2 days". */
export function ago(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${Math.round(hours / 24)} days`;
}

export function StaleCache(props: { host: Host; session: string }) {
  const now = signal(Date.now());
  effect(() => {
    wakeCount();
    if (lifecycle() === "active") now.set(Date.now());
  });
  const key = () => `${props.host.id}\n${props.session}`;
  const info = () => props.host.sessions().find((session) => session.id === props.session);
  const stale = () => {
    const session = info();
    const { suggest, tokens: threshold } = staleCache();
    const cache = session?.cache;
    return suggest && session && agents[session.agent].harness.context?.compact && cache && putOff()[key()] !== cache.expiresAt
      && isStale(cache, now(), threshold, busy(session.status) || session.queue.length > 0) ? cache : undefined;
  };
  const compact = () => void props.host.compact(props.session).catch((error) => notify(messageOf(error), { tone: "error" }));
  return (
    <If when={stale()}>
      {(cache) => (
        <ComposerNotice
          notice={{
            text: `The prompt cache expired ${ago(now() - cache().expiresAt)} ago, and this conversation holds ${tokens(cache().tokens)} tokens. Compact before continuing?`,
            actions: [
              { label: "Compact", onPress: compact },
              { label: "Not now", onPress: () => putOff.update((all) => ({ ...all, [key()]: cache().expiresAt })) },
            ],
          }}
        />
      )}
    </If>
  );
}
