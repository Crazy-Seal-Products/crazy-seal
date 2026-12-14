// A small in-memory stand-in for the Supabase query builder, enough for the code paths being replayed.
// Every query resolves on a later microtask, so concurrent callers interleave the way real requests do.
// hooks.before / hooks.after run around each query: { table, op, query } => void | Promise, and may throw
// (to play "the server stopped here") or change rows (to play another request landing in between).
import { randomUUID } from 'node:crypto'

// functions: { name: (args, db) => value } stands in for Postgres functions called with db.rpc(name, args)
// (db.functions, which a fake can also add to). One that throws answers as Postgres's error does; one
// that isn't given answers the way PostgREST does for a function that doesn't exist (PGRST202).
// db.missingColumns = { table: ['column'] } plays a migration that hasn't been applied: writing one of
// those columns is refused whole (PGRST204), as PostgREST refuses a column it doesn't know.
export function createFakeDb({ tables = {}, unique = {}, functions = {} } = {}) {
  // guards: like BEFORE triggers, ({ table, op, query }) => void, run synchronously right before a
  // write executes (after every hook), so nothing else runs between their checks and the write. A
  // guard refuses the write by setting query.failWith = { code, message }.
  const db = { tables, unique, functions, hooks: { before: [], after: [] }, guards: [], log: [], missingColumns: {} }
  for (const name of Object.keys(unique)) db.tables[name] ??= []
  db.from = (table) => new Query(db, table)
  db.rows = (table) => (db.tables[table] ??= [])
  // A call runs the before hooks (as `rpc:<name>`), the function whole, then the after hooks.
  db.rpc = (name, args = {}) => {
    const run = async () => {
      await Promise.resolve()
      for (const hook of db.hooks.before) await hook({ table: `rpc:${name}`, op: 'rpc', query: { args } })
      const fn = db.functions[name]
      let result
      if (!fn) result = { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` } }
      else {
        try {
          result = { data: await fn(args, db), error: null }
        } catch (err) {
          result = { data: null, error: { code: err?.code ?? 'P0001', message: err?.message ?? String(err) } }
        }
      }
      db.log.push({ table: `rpc:${name}`, op: 'rpc', ok: !result.error })
      for (const hook of db.hooks.after) await hook({ table: `rpc:${name}`, op: 'rpc', query: { args }, result })
      await Promise.resolve()
      return result
    }
    // Thenable like supabase-js's builder, with the abortSignal() it offers.
    const call = { then: (resolve, reject) => run().then(resolve, reject), abortSignal: () => call }
    return call
  }
  return db
}

// PostgREST's logic trees for or(): comma-separated terms, each column.op.value (eq, neq, is, lt,
// gt, lte, gte, in.(a,b)), optionally not., or a nested and(...) / or(...). Values may be quoted.
function splitTop(s) {
  const out = []
  let depth = 0
  let quoted = false
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '\\' && quoted) {
      cur += ch + s[++i]
      continue
    }
    if (ch === '"') quoted = !quoted
    else if (!quoted && ch === '(') depth++
    else if (!quoted && ch === ')') depth--
    if (!quoted && depth === 0 && ch === ',') {
      out.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur) out.push(cur)
  return out
}
const unquote = (v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v)
function ilikePattern(v) {
  const literal = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const source = [...String(v).matchAll(/\\(.)|([%*])|(_)|(.)/gs)]
    .map(([, escaped, many, one, plain]) => (escaped != null ? literal(escaped) : many ? '.*' : one ? '.' : literal(plain)))
    .join('')
  return new RegExp(`^${source}$`, 'is')
}
export function logicTerm(term) {
  const nested = term.match(/^(and|or)\((.*)\)$/s)
  if (nested) {
    const parts = splitTop(nested[2]).map(logicTerm)
    return nested[1] === 'and' ? (r) => parts.every((f) => f(r)) : (r) => parts.some((f) => f(r))
  }
  const m = term.match(/^([a-z_]+(?:->>\w+)?)\.(not\.)?(eq|neq|is|lt|gt|lte|gte|in|ilike|match)\.(.*)$/s)
  if (!m) throw new Error(`fake db: unsupported or() term ${term}`)
  const [, col, not, op, raw] = m
  const v = unquote(raw)
  if (op === 'ilike' || op === 'match') {
    const pattern = op === 'ilike' ? ilikePattern(v) : new RegExp(v)
    const keys = col.split('->>')
    return (r) => Boolean(not) !== pattern.test(String(keys.reduce((value, key) => value?.[key], r) ?? ''))
  }
  const has = (r) => r[col] !== undefined && r[col] !== null
  let f
  if (op === 'eq') f = (r) => has(r) && String(r[col]) === v
  else if (op === 'neq') f = (r) => has(r) && String(r[col]) !== v
  else if (op === 'is') f = (r) => (v === 'null' ? !has(r) : v === 'true' ? r[col] === true : v === 'false' ? r[col] === false : false)
  else if (op === 'in') {
    const vals = splitTop(raw.replace(/^\(|\)$/g, '')).map(unquote)
    f = (r) => has(r) && vals.includes(String(r[col]))
  } else f = (r) => has(r) && (op === 'lt' ? r[col] < v : op === 'gt' ? r[col] > v : op === 'lte' ? r[col] <= v : r[col] >= v)
  return not ? (r) => !f(r) : f
}

class Query {
  constructor(db, table) {
    Object.assign(this, { db, table, op: 'select', filters: [], returning: false, mode: null, rangeArgs: null, limitN: null })
  }
  // select(cols, { count: 'exact', head: true }) answers with count. Rows come back whole whatever
  // columns are named, plus any JSON-path aliases ("to:payload->to", "email:payload->lead->>Email"),
  // which PostgREST computes and the code reads by alias.
  select(cols, opts = {}) {
    if (this.op !== 'select') this.returning = true
    else this.columns = cols ?? '*'
    if (opts?.count) this.counting = true
    if (opts?.head) this.head = true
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
    const pattern = ilikePattern(v)
    this.filters.push((r) => pattern.test(String(r[k] ?? '')))
    return this
  }
  // Postgres LIKE: % matches any run of characters and _ any one, case counts.
  like(k, v) {
    const source = [...String(v)].map((c) => (c === '%' ? '.*' : c === '_' ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')
    const pattern = new RegExp(`^${source}$`, 's')
    this.filters.push((r) => pattern.test(String(r[k] ?? '')))
    return this
  }
  // Array columns: overlaps (any element in common) and contains (every given element).
  overlaps(k, vs) { this.filters.push((r) => (r[k] ?? []).some((x) => vs.includes(x))); return this }
  contains(k, vs) { this.filters.push((r) => vs.every((x) => (r[k] ?? []).includes(x))); return this }
  gt(k, v) { this.filters.push((r) => r[k] > v); return this }
  gte(k, v) { this.filters.push((r) => r[k] >= v); return this }
  lt(k, v) { this.filters.push((r) => r[k] != null && r[k] < v); return this }
  lte(k, v) { this.filters.push((r) => r[k] <= v); return this }
  contains(k, vs) { this.filters.push((r) => [vs].flat().every((v) => (r[k] ?? []).includes(v))); return this }
  // PostgREST or(): any of the terms (logicTerm above). PostgREST applies an or() twice on an update
  // or delete that returns its rows: to choose the rows, and again to the rows as they are
  // afterwards. So an update that changes a column its own or() looks at can change the row and
  // return nothing; `logic` keeps these filters so execute() can do the same.
  or(expr) {
    const terms = splitTop(expr).map(logicTerm)
    const test = (r) => terms.some((f) => f(r))
    this.filters.push(test)
    ;(this.logic ??= []).push(test)
    return this
  }
  not(k, op, v) {
    if (op !== 'is') throw new Error(`fake db: unsupported not(${op})`)
    this.filters.push((r) => (r[k] ?? null) !== v)
    return this
  }
  range(a, b) { this.rangeArgs = [a, b]; return this }
  limit(n) { this.limitN = n; return this }
  // supabase-js's type-only cast.
  returns() { return this }
  // Each order() adds a sort key after the ones before it, as PostgREST's order=a,b does.
  order(k, { ascending = true } = {}) { (this.sortKeys ??= []).push({ k, dir: ascending ? 1 : -1 }); return this }
  single() { this.mode = 'single'; return this }
  // supabase-js's returns<T>() only changes the TypeScript type.
  returns() { return this }
  maybeSingle() { this.mode = 'maybe'; return this }
  then(resolve, reject) { return this.run().then(resolve, reject) }

  async run() {
    await Promise.resolve()
    for (const hook of this.db.hooks.before) await hook({ table: this.table, op: this.op, query: this })
    const unknown = (this.db.missingColumns[this.table] ?? []).find((col) => this.payload && [this.payload].flat().some((row) => row && col in row))
    if (unknown) this.failWith = { code: 'PGRST204', message: `Could not find the '${unknown}' column of '${this.table}' in the schema cache` }
    for (const guard of this.db.guards) if (!this.failWith) guard({ table: this.table, op: this.op, query: this })
    const result = this.failWith ? { data: null, error: this.failWith } : this.execute()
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
      if (this.sortKeys) {
        const keys = this.sortKeys
        list = [...list].sort((a, b) => {
          for (const { k, dir } of keys) {
            if (a[k] < b[k]) return -dir
            if (a[k] > b[k]) return dir
          }
          return 0
        })
      }
      const count = list.length
      if (this.rangeArgs) list = list.slice(this.rangeArgs[0], this.rangeArgs[1] + 1)
      if (this.limitN != null) list = list.slice(0, this.limitN)
      // Counting keeps the rows in data too unless head is asked for (contractor-team.fakes.mjs
      // derives its own count from data).
      if (this.counting) return this.head ? { data: null, count, error: null } : { ...shape(list.map(copy)), count }
      return shape(list.map(copy))
    }
    if (this.op === 'insert') {
      for (const row of this.payload)
        for (const cols of this.db.unique[this.table] || [])
          // As in Postgres, a NULL in a unique column never conflicts with another row.
          if (cols.every((c) => row[c] != null) && rows.some((r) => cols.every((c) => r[c] === row[c])))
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
        if (hit) { Object.assign(hit, copy(row)); out.push(hit) }
        else { const added = { id: randomUUID(), ...copy(row) }; rows.push(added); out.push(added) }
      }
      return this.returning ? shape(out.map(copy)) : { data: null, error: null }
    }
    if (this.op === 'update') {
      const hit = rows.filter(match)
      for (const r of hit) Object.assign(r, copy(this.payload))
      const returned = hit.filter((r) => (this.logic ?? []).every((f) => f(r)))
      return this.returning ? shape(returned.map(copy)) : { data: null, error: null }
    }
    if (this.op === 'delete') {
      const gone = rows.filter(match)
      const keep = rows.filter((r) => !match(r))
      rows.length = 0
      rows.push(...keep)
      // With .select(), a delete answers with the rows it removed.
      return this.returning ? shape(gone.map(copy)) : { data: null, error: null }
    }
    throw new Error(`fake db: unsupported op ${this.op}`)
  }
}
