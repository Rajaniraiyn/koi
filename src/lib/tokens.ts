/** "940", "12.4k", "1.2M". */
export const compact = (n: number) => {
  const [scale, unit] = n >= 999_950 ? [1_000_000, "M"] : n >= 1000 ? [1000, "k"] : [1, ""];
  return `${Number((n / scale).toFixed(scale === 1 ? 0 : 1))}${unit}`;
};
