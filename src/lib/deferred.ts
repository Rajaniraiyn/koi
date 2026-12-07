/** A promise and the function that settles it, for work that finishes elsewhere (nsh's lib has no `Promise.withResolvers`). */
export function deferred<T = void>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}
