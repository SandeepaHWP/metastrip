/**
 * Run `worker` over items with bounded concurrency. Results are emitted in
 * input order as soon as every earlier item has finished.
 */
export async function runOrdered<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
  emit: (result: R) => void,
): Promise<R[]> {
  const results: (R | undefined)[] = new Array<R | undefined>(items.length)
  let next = 0
  let emitted = 0

  const flush = (): void => {
    while (emitted < items.length && results[emitted] !== undefined) {
      emit(results[emitted] as R)
      emitted++
    }
  }

  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index] as T)
      flush()
    }
  }

  const lanes = Math.max(1, Math.min(concurrency, items.length))
  await Promise.all(Array.from({ length: lanes }, lane))
  return results as R[]
}
