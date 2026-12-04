// A compact age, as T3 Code's rows show it: now, 5m, 2h, 3d, 2w. One clock
// for every row, ticking twice a minute.
import { signal } from "nsh";

const now = signal(Date.now());
setInterval(() => now.set(Date.now()), 30_000);

export function ago(time: number) {
  if (!time) return "";
  const minutes = Math.floor((now() - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / (60 * 24))}d`;
  return `${Math.floor(minutes / (60 * 24 * 7))}w`;
}
