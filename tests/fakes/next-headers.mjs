// next/headers in tests: cookies() and headers() read what the test put on globalThis.__cs
// (cookies: a Map of name -> value, headers: a Headers).
export async function cookies() {
  const jar = (globalThis.__cs.cookies ??= new Map())
  return {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    has: (name) => jar.has(name),
    set: (name, value) => void jar.set(typeof name === 'object' ? name.name : name, typeof name === 'object' ? name.value : value),
    delete: (name) => void jar.delete(name),
  }
}
export async function headers() {
  return (globalThis.__cs.headers ??= new Headers())
}
