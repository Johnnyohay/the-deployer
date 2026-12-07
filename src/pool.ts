/** Runs fn over items, at most `limit` at a time, keeping their order in the result. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

/** How many AI requests to send at once (the in-job model serves 4 together; services take more). */
export const AI_PARALLEL = Number(process.env.AI_PARALLEL ?? 4);
