import { expect, test } from "nsh/test";
import { acceptFiles } from "./files";

/** A 1×1 PNG. */
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (char) => char.charCodeAt(0));
const heic = Uint8Array.from([0, 0, 0, 24, ...Array.from("ftypheic", (char) => char.charCodeAt(0)), 0, 0, 0, 0]);

test("inline photos use their actual format and other formats stay available as files", async () => {
  const added = await acceptFiles(0, [
    new File([png], "screenshot", { type: "" }),
    new File([png], "mislabeled.jpg", { type: "image/jpeg" }),
    new File([heic], "IMG_0001.HEIC", { type: "image/heic" }),
    new File([heic], "unlabeled", { type: "image/png" }),
  ]);
  expect(added.map((image) => [image.name, image.mediaType])).toEqual([
    ["screenshot", "image/png"],
    ["mislabeled.jpg", "image/png"],
    ["IMG_0001.HEIC", "image/heic"],
    ["unlabeled", "image/heic"],
  ]);
});
