// A test-only app: Koi itself, with a stand-in for the system's notification
// press, which a headless run cannot make: `koi://notification?id=…` opens
// what pressing the notification of that id opens (`notify.ts`).
import "../../app";
import { UrlScheme } from "nsh";
import { openNotified } from "./notify";

UrlScheme.on("open", ({ url }) => {
  const link = new URL(url);
  if (link.host === "notification") openNotified(link.searchParams.get("id") ?? "");
});
