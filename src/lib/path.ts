// Paths of any machine Koi talks to, as text: `/` or `\` separated, with an optional drive. Never the local file system.

const driveOf = (path: string) => /^[a-zA-Z]:/.exec(path)?.[0] ?? "";

/** Whether `path` starts at a root (`/…`, `C:\…`). */
export function isAbsolute(path: string) {
  return path.slice(driveOf(path).length).replaceAll("\\", "/").startsWith("/");
}

/** `path` with `.` and `..` folded and its separators made `/`; absolute when it was. */
export function normalize(path: string) {
  const drive = driveOf(path);
  const rest = path.slice(drive.length).replaceAll("\\", "/");
  const parts: string[] = [];
  for (const part of rest.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `${drive}${rest.startsWith("/") ? "/" : ""}${parts.join("/")}`;
}

/** The last name in `path` (a folder's own name); the path itself when it has none (the root). */
export const nameOf = (path: string) => path.split(/[\\/]/).findLast(Boolean) ?? path;

/** The folder holding `path`; the root when it is at the top. */
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/** `path` on a machine, as given when absolute, else in `workspace`. */
export const resolvePath = (path: string, workspace: string | undefined) => (!workspace || isAbsolute(path) ? path : `${workspace.replace(/\/$/, "")}/${path}`);

/** `path` as a row says it: relative to `workspace` when inside it. */
export const shortPath = (path: string, workspace: string | undefined) => {
  const root = workspace?.replace(/\/$/, "");
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
};

/** `path` made absolute with its drive in lower case, to compare; none when it is relative. */
const absolute = (path: string) => (isAbsolute(path) ? normalize(path).replace(/^[A-Z]:/, (drive) => drive.toLowerCase()) : undefined);

/** Whether `path` is in one of `roots` (or is one), `..` folded. Links are not followed. */
export function isWithin(path: string, roots: string[]) {
  const target = absolute(path);
  if (!target) return false;
  return roots.some((root) => {
    const folder = absolute(root);
    return folder !== undefined && (target === folder || target.startsWith(folder.endsWith("/") ? folder : `${folder}/`));
  });
}
