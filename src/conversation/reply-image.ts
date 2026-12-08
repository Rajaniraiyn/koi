/** An image in a reply: at most the text's width (the TextView's own cap) and a fixed height, fitted whole, so a huge
 * one cannot take over the thread or move it far as it loads. Its own module so the views that style prose can share
 * it without importing the message view (which would close an import cycle through the session cards). */
export const replyImage = "max-h-96 object-contain";
