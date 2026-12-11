// One suggestion in the composer's tray when the provider's prompt cache for this conversation has expired: the next prompt
// would send all of it again at full price, so compacting first may be cheaper. The harness says whether and when its cache
// expires (`HarnessContext.promptCache`); nothing here names a provider. The notice reads the time as a label does
// (src/ui/time.ts): it shows at the moment the cache expires, and its age counts while it shows.
import { signal } from "nsh";
import { agents, busy, type Host } from "../host";
import { isStale } from "../host/context";
import { messageOf } from "../lib/errors";
import { TrayNotice } from "../composer/tray";
import { staleCache } from "../theme/preferences";
import { notify } from "../ui/toast";
import { compact as tokens } from "../lib/tokens";
import { longAge, now } from "../ui/time";
import { sessionOf } from "../host/session-table";

/** Sessions whose suggestion is put off until their cache changes (the next turn writes a new expiry), by `host\nsession`. */
const putOff = signal<Readonly<Record<string, number>>>({});

export function StaleCache(props: { host: Host; session: string }) {
  const key = () => `${props.host.id}\n${props.session}`;
  const info = () => sessionOf(props.host, props.session);
  const stale = () => {
    const session = info();
    const { suggest, tokens: threshold } = staleCache();
    const cache = session?.cache;
    return suggest && session && agents[session.agent].harness.context?.compact && cache && putOff()[key()] !== cache.expiresAt
      && isStale(cache, now((at) => (at > cache.expiresAt ? Infinity : cache.expiresAt + 1)), threshold, busy(session.status) || session.queue.length > 0) ? cache : undefined;
  };
  const compact = () => void props.host.compact(props.session).catch((error) => notify(messageOf(error), { tone: "error" }));
  return (
    <If when={stale()}>
      {(cache) => (
        <TrayNotice
          notice={{
            text: `The prompt cache expired ${longAge(cache().expiresAt)}, and this conversation holds ${tokens(cache().tokens)} tokens. Compact before continuing?`,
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
