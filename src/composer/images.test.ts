import { expect, test } from "nsh/test";
import { acceptImages } from "./images";

/** A 1×1 PNG. */
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (char) => char.charCodeAt(0));
const heic = Uint8Array.from([0, 0, 0, 24, ...Array.from("ftypheic", (char) => char.charCodeAt(0)), 0, 0, 0, 0]);

test("pasted and dropped images are typed by their bytes, and what agents cannot read is refused as it comes, not at send", async () => {
  const added = await acceptImages(0, [
    new File([png], "screenshot", { type: "" }),
    new File([png], "mislabeled.jpg", { type: "image/jpeg" }),
    new File([heic], "IMG_0001.HEIC", { type: "image/heic" }),
    new File([heic], "unlabeled", { type: "image/png" }),
  ]);
  expect(added.map((image) => [image.name, image.mediaType])).toEqual([
    ["screenshot", "image/png"],
    ["mislabeled.jpg", "image/png"],
  ]);
});
