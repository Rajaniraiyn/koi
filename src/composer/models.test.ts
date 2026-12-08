import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { type Agent, createHost, type HarnessModel, type Host } from "../host";
import { eachAgent } from "../host/agents";
import { createCatalog } from "../host/catalog";
import { hostStorage } from "../host/storage";
import { localSystem } from "../host/system";
import { deferred } from "../lib/deferred";
import { echoHarnesses, until } from "../sync/testing";
import { modelCatalog } from "./models";

const current = { id: "current", label: "Current", isDefault: true };

test("composers share discovery, retry another harness after failure and observe its health", async () => {
  const host = createHost("shared-model-catalog", "Desk", echoHarnesses);
  let modelCalls = 0;
  let healthCalls = 0;
  let forcedHealth = 0;
  let signedIn = true;
  const machine: Host = {
    ...host,
    async models(agent) {
      if (agent !== "codex") return [];
      if (++modelCalls === 1) throw new Error("Try again");
      return [current];
    },
    async health(refresh, _fresh, agent) {
      if (agent !== "codex") return {};
      healthCalls++;
      if (refresh) {
        forcedHealth++;
        signedIn = true;
      }
      return { codex: { installed: true, signedIn, message: "" } };
    },
  };
  const first = modelCatalog(() => machine, (): Agent => "claude-code");
  const second = modelCatalog(() => machine, (): Agent => "claude-code");
  first.load(["codex"], true);
  second.load(["codex"], true);
  await until(() => first().codex?.length === 0 && second().codex?.length === 0);
  expect([modelCalls, healthCalls]).toEqual([1, 1]);

  signedIn = false;
  second.load(["codex"], true);
  await until(() => first().codex?.[0]?.id === current.id && !!first.issues().codex);
  expect(second().codex).toEqual(first().codex);
  expect(second.issues().codex).toBe("Sign in to Codex in a terminal");
  expect([modelCalls, healthCalls, forcedHealth]).toEqual([2, 2, 0]);

  first.check("codex");
  await until(() => !first.issues().codex && !second.issues().codex);
  expect([modelCalls, healthCalls, forcedHealth]).toEqual([3, 3, 1]);
});

test("a superseded native model discovery cannot replace the accepted capability snapshot", async () => {
  const system = localSystem();
  const earlier = deferred<HarnessModel[]>();
  let modelCalls = 0;
  const harness = {
    ...echoHarnesses.codex.harness,
    async models() {
      modelCalls++;
      if (modelCalls === 1) throw new Error("Native discovery is unavailable");
      return modelCalls === 2 ? earlier.promise : [current];
    },
  };
  const hostId = "superseded-model-catalog";
  const saved = { id: "saved", label: "Saved", isDefault: true };
  await Storage.setItem(`host:${hostId}:models:codex`, JSON.stringify([saved]));
  const catalog = createCatalog(hostStorage(hostId), eachAgent(() => ({ harness })), system.sandbox, system.home, async () => undefined);
  expect(await catalog.models("codex")).toEqual([saved]);
  expect(catalog.knownModel("codex")).toEqual(saved);

  const stale = catalog.models("codex", true, true);
  await until(() => modelCalls === 2);
  expect(await catalog.models("codex", true, true)).toEqual([current]);
  const old = { id: "old", label: "Old", isDefault: true };
  earlier.resolve([old]);
  expect(await stale).toEqual([old]);
  expect(catalog.knownModel("codex")).toEqual(current);
  expect(catalog.knownModel("codex", old.id)).toBeUndefined();
});
