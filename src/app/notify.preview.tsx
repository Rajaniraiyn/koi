// Test-only app: Koi with a stand-in for a notification press: `koi://notification?id=…`.
import "./theme";
import "../../app";
import { UrlScheme } from "nsh";
import { openNotified } from "./notify";

UrlScheme.on("open", ({ url }) => {
  const link = new URL(url);
  if (link.host === "notification") openNotified(link.searchParams.get("id") ?? "");
});
