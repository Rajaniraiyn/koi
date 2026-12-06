// Test app: the whole shell (`App`), as `app.tsx` lays it out in its window, over one echo machine with a session shown,
// never a real agent. On iOS, Android and the web no machine of this one runs (they run no agents), so the session is
// the echo machine's.
import { mount } from "nsh";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { hiddenTitleBar } from "../ui/title-bar";
import { openSession } from "./nav";
import { App } from "./shell";

const host = createHost("preview", "preview", echoHarnesses);
host.addWorkspace("/work");
void host.createSession("/work").then((id) => openSession(host, id));

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1180, height: 760 }} titleBar={hiddenTitleBar()}>
      {App}
    </Window>
  ) : (
    <App />
  ),
);
