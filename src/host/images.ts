import type { FileUIPart } from "ai";

export type ImageAttachment = { mediaType: string; data: string; name?: string };

/** What one prompt carries at most: image types both agents read, each under Claude's 5 MB. */
export const imageLimits = { count: 4, bytes: 5_000_000, types: ["image/jpeg", "image/png", "image/gif", "image/webp"] };

/** Refuses images over `imageLimits`, here and from devices. */
export function checkImages(images: ImageAttachment[]) {
  if (images.length > imageLimits.count) throw new Error(`A prompt takes at most ${imageLimits.count} images`);
  for (const image of images) {
    if (!imageLimits.types.includes(image.mediaType)) throw new Error(`Agents read no ${image.mediaType} images`);
    if (image.data.length * 0.75 > imageLimits.bytes) throw new Error(`${image.name ?? "An image"} is over 5 MB`);
  }
}

export const imageParts = (images: ImageAttachment[]): FileUIPart[] =>
  images.map(({ mediaType, data, name }) => ({ type: "file", mediaType, url: `data:${mediaType};base64,${data}`, filename: name }));
