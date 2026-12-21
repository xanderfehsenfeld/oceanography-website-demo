/**
 * `make`, remembering what it returned for the last `size` keys, so that the
 * same key gives back the same object: the map's layers then know the array
 * is already on the GPU. Arguments after the key are only what `make` needs;
 * they are not compared.
 */
export function memoLast<K, Args extends unknown[], V>(
  size: number,
  make: (key: K, ...args: Args) => V
) {
  const cache = new Map<K, V>()
  return (key: K, ...args: Args): V => {
    if (cache.has(key)) return cache.get(key)!
    const value = make(key, ...args)
    if (cache.size >= size) cache.delete(cache.keys().next().value!)
    cache.set(key, value)
    return value
  }
}
