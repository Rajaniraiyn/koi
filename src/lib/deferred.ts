/** A promise settled by another callback, including on older browsers. */
export function deferred<T = void>() {
  if (typeof Promise.withResolvers === "function") return Promise.withResolvers<T>();
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}
