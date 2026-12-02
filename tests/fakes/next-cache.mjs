// next/cache in tests: revalidation is recorded, caches are pass-through.
export function revalidatePath(path) {
  ;(globalThis.__cs.revalidated ??= []).push(path)
}
export function revalidateTag(tag) {
  ;(globalThis.__cs.revalidated ??= []).push(`tag:${tag}`)
}
export const unstable_cache = (fn) => fn
export function unstable_noStore() {}
