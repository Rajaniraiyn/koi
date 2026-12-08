import { type FileUIPart, generateId } from "ai";
import { createHash } from "crypto";
import type { System } from "./system";

export type Attachment = { mediaType: string; data: string; name?: string };

export const attachmentLimits = { count: 4, bytes: 5_000_000 };
const inlineImageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
export const inlineImage = (mediaType: string) => inlineImageTypes.includes(mediaType);
const mime = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

export const attachmentType = (mediaType: string) => mime.test(mediaType) ? mediaType.toLowerCase() : "application/octet-stream";

/** Apply the same limits to local and paired clients before queuing a prompt. */
export function checkAttachments(files: Attachment[]) {
  if (files.length > attachmentLimits.count) throw new Error(`A prompt takes at most ${attachmentLimits.count} attachments`);
  for (const file of files) {
    const name = file.name ?? "An attachment";
    if (!mime.test(file.mediaType)) throw new Error(`${name} has an invalid media type`);
    const size = file.data.length * 0.75 - (file.data.endsWith("==") ? 2 : file.data.endsWith("=") ? 1 : 0);
    if (size > attachmentLimits.bytes) throw new Error(`${name} is over 5 MB`);
    if (file.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)) throw new Error(`${name} has invalid file data`);
  }
}

export const attachmentParts = (files: Attachment[]): FileUIPart[] =>
  files.map(({ mediaType, data, name }) => {
    const type = attachmentType(mediaType);
    return { type: "file", mediaType: type, url: `data:${type};base64,${data}`, filename: name };
  });

/** Keep files on the machine running the harness, outside the project. Retries and handoffs reuse their paths. */
export function sessionAttachments(system: System) {
  const folder = `${system.home}/.koi/attachments`;
  const files = new Map<string, { path: string; written: Promise<URL> }>();
  let ready: Promise<void> | undefined;
  let closed = false;
  const remove = (path: string) => Promise.resolve().then(() => system.sandbox.deleteFile({ path })).catch(() => false);
  return {
    stage(data: string, filename?: string): Promise<URL> {
      if (closed) return Promise.reject(new Error("The session is closed"));
      const key = JSON.stringify([filename, createHash("sha256").update(data).digest("hex")]);
      const kept = files.get(key);
      if (kept) return kept.written;
      const name = (filename ?? "attachment").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+|\.+$/g, "").slice(-96) || "attachment";
      const path = `${folder}/${generateId()}-${name}`;
      const written = (async () => {
        await (ready ??= system.makeFolder(folder, 0o700).catch((error) => { ready = undefined; throw error; }));
        const [, base64] = /^data:[^;,]+;base64,(.*)$/s.exec(data) ?? [];
        if (base64 === undefined) throw new Error("The attachment data is missing");
        await system.sandbox.writeBinaryFile({ path, content: Uint8Array.fromBase64(base64) });
        const portable = path.replaceAll("\\", "/");
        const encoded = portable.split("/").map((part) => /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)).join("/");
        return new URL(encoded.startsWith("//") ? `file:${encoded}` : `file://${encoded.startsWith("/") ? encoded : `/${encoded}`}`);
      })().catch(async (error) => {
        files.delete(key);
        await remove(path);
        throw error;
      });
      files.set(key, { path, written });
      return written;
    },
    close() {
      closed = true;
      for (const { path, written } of files.values()) void written.then(() => remove(path), () => {});
      files.clear();
    },
  };
}
