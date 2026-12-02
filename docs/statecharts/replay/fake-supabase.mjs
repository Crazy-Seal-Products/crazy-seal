// A small in-memory stand-in for the Supabase query builder, enough for the code paths being replayed.
// Every query resolves on a later microtask, so concurrent callers interleave the way real requests do.
// hooks.before / hooks.after run around each query: { table, op, query } => void | Promise, and may throw
// (to play "the server stopped here") or change rows (to play another request landing in between).
import { randomUUID } from 'node:crypto'

// functions: { name: (args, db) => value } stands in for Postgres functions called with db.rpc(name, args).
// One that isn't given answers the way PostgREST does for a function that doesn't exist.
export function createFakeDb({ tables = {}, unique = {}, functions = {} } = {}) {
  const db = { tables, unique, functions, hooks: { before: [], after: [] }, log: [] }
  for (const name of Object.keys(unique)) db.tables[name] ??= []
  db.from = (table) => new Query(db, table)
  db.rows = (table) => (db.tables[table] ??= [])
  db.rpc = (name, args = {}) => {
    const run = async () => {
      await Promise.resolve()
      const fn = db.functions[name]
      if (!fn) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` } }
      try {
        return { data: await fn(args, db), error: null }
      } catch (err) {
        return { data: null, error: { code: err?.code ?? 'P0001', message: err?.message ?? String(err) } }
      }
    }
    // Thenable like supabase-js's builder, with the abortSignal() it offers.
    const call = { then: (resolve, reject) => run().then(resolve, reject), abortSignal: () => call }
    return call
  }
  return db
}

class Query {
  constructor(db, table) {
    Object.assign(this, { db, table, op: 'select', filters: [], returning: false, mode: null, rangeArgs: null, limitN: null })
  }
  // select('id', { count: 'exact', head: true }) answers with a count and no rows. Rows come back
  // whole whatever columns are named, plus any JSON-path aliases ("to:payload->to",
  // "email:payload->lead->>Email"), which PostgREST computes and the code reads by alias.
  select(cols, opts) {
    if (this.op !== 'select') this.returning = true
    else if (opts?.count) { this.counting = true; this.head = Boolean(opts.head) }
    this.aliases = [...String(cols ?? '').matchAll(/(?:^|,)\s*(\w+):(\w+)((?:->>?\w+)+)/g)].map(([, alias, column, path]) => ({ alias, column, keys: path.split(/->>?/).filter(Boolean) }))
    return this
  }
  insert(rows) { this.op = 'insert'; this.payload = [rows].flat(); return this }
  update(values) { this.op = 'update'; this.payload = values; return this }
  upsert(rows, opts = {}) {
    this.op = 'upsert'
    this.payload = [rows].flat()
    this.conflict = (opts.onConflict || 'id').split(',')
    this.ignoreDuplicates = Boolean(opts.ignoreDuplicates)
    return this
  }
  delete() { this.op = 'delete'; return this }
  eq(k, v) { this.filters.push((r) => r[k] === v); return this }
  neq(k, v) { this.filters.push((r) => r[k] !== v); return this }
  in(k, vs) { this.filters.push((r) => vs.includes(r[k])); return this }
  is(k, v) { this.filters.push((r) => (r[k] ?? null) === v); return this }
  // Postgres ILIKE through PostgREST: % (or *) matches any run of characters and _ any one
  // character, ignoring case; a backslash makes the next character literal.
  ilike(k, v) {
    const literal = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const source = [...String(v).matchAll(/\\(.)|([%*])|(_)|(.)/gs)]
      .map(([, escaped, many, one, plain]) => (escaped != null ? literal(escaped) : many ? '.*' : one ? '.' : literal(plain)))
      .join('')
    const pattern = new RegExp(`^${source}$`, 'is')
    this.filters.push((r) => pattern.test(String(r[k] ?? '')))
    return this
  }
  gt(k, v) { this.filters.push((r) => r[k] > v); return this }
  gte(k, v) { this.filters.push((r) => r[k] >= v); return this }
  lt(k, v) { this.filters.push((r) => r[k] != null && r[k] < v); return this }
  lte(k, v) { this.filters.push((r) => r[k] <= v); return this }
  contains(k, vs) { this.filters.push((r) => [vs].flat().every((v) => (r[k] ?? []).includes(v))); return this }
  // PostgREST or(): comma-separated column.eq."value" terms.
  or(expr) {
    const terms = [...expr.matchAll(/([a-z_]+)\.eq\."((?:[^"\\]|\\.)*)"/g)].map(([, col, val]) => [col, val])
    if (!terms.length) throw new Error(`fake db: unsupported or(${expr})`)
    this.filters.push((r) => terms.some(([col, val]) => r[col] === val))
    return this
  }
  not(k, op, v) {
    if (op !== 'is') throw new Error(`fake db: unsupported not(${op})`)
    this.filters.push((r) => (r[k] ?? null) !== v)
    return this
  }
  range(a, b) { this.rangeArgs = [a, b]; return this }
  limit(n) { this.limitN = n; return this }
  order(k, { ascending = true } = {}) { this.sortBy = { k, dir: ascending ? 1 : -1 }; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybe'; return this }
  then(resolve, reject) { return this.run().then(resolve, reject) }

  async run() {
    await Promise.resolve()
    for (const hook of this.db.hooks.before) await hook({ table: this.table, op: this.op, query: this })
    const result = this.execute()
    this.db.log.push({ table: this.table, op: this.op, ok: !result.error })
    for (const hook of this.db.hooks.after) await hook({ table: this.table, op: this.op, query: this, result })
    await Promise.resolve()
    return result
  }

  execute() {
    const rows = this.db.rows(this.table)
    const match = (r) => this.filters.every((f) => f(r))
    const shape = (list) => {
      if (this.mode === 'single') return list.length === 1 ? { data: list[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'not exactly one row' } }
      if (this.mode === 'maybe') return { data: list[0] ?? null, error: null }
      return { data: list, error: null }
    }
    const copy = (r) => {
      const out = structuredClone(r)
      for (const { alias, column, keys } of this.aliases ?? []) out[alias] = keys.reduce((v, k) => (v == null ? null : v[k]), out[column]) ?? null
      return out
    }
    if (this.op === 'select') {
      let list = rows.filter(match)
      if (this.sortBy) {
        const { k, dir } = this.sortBy
        list = [...list].sort((a, b) => (a[k] < b[k] ? -dir : a[k] > b[k] ? dir : 0))
      }
      const count = list.length
      if (this.rangeArgs) list = list.slice(this.rangeArgs[0], this.rangeArgs[1] + 1)
      if (this.limitN != null) list = list.slice(0, this.limitN)
      if (this.counting) return this.head ? { data: null, count, error: null } : { ...shape(list.map(copy)), count }
      return shape(list.map(copy))
    }
    if (this.op === 'insert') {
      for (const row of this.payload)
        for (const cols of this.db.unique[this.table] || [])
          if (rows.some((r) => cols.every((c) => r[c] === row[c])))
            return { data: null, error: { code: '23505', message: `duplicate key on ${cols.join(',')}` } }
      const added = this.payload.map((row) => ({ id: randomUUID(), ...copy(row) }))
      rows.push(...added)
      return this.returning ? shape(added.map(copy)) : { data: null, error: null }
    }
    if (this.op === 'upsert') {
      const out = []
      for (const row of this.payload) {
        // As in Postgres, a NULL in the conflict columns never conflicts.
        const hit = this.conflict.every((c) => row[c] != null) ? rows.find((r) => this.conflict.every((c) => r[c] === row[c])) : null
        if (hit && this.ignoreDuplicates) continue
        if (hit) Object.assign(hit, copy(row)), out.push(hit)
        else { const added = { id: randomUUID(), ...copy(row) }; rows.push(added); out.push(added) }
      }
      return this.returning ? shape(out.map(copy)) : { data: null, error: null }
    }
    if (this.op === 'update') {
      const hit = rows.filter(match)
      for (const r of hit) Object.assign(r, copy(this.payload))
      return this.returning ? shape(hit.map(copy)) : { data: null, error: null }
    }
    if (this.op === 'delete') {
      const keep = rows.filter((r) => !match(r))
      rows.length = 0
      rows.push(...keep)
      return { data: null, error: null }
    }
    throw new Error(`fake db: unsupported op ${this.op}`)
  }
}
