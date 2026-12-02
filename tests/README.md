# Tests

Plain Node tests (`node:test`, Node 22.18+, which runs the repo's TypeScript directly). Nothing here
reaches a live system: the database, Gmail, and the request-only parts of Next.js are swapped for
fakes, and every network call goes through a `fetch` the test controls.

```bash
npm test                 # everything: these tests and the statechart replays
npm test -- leads        # only suites whose path contains "leads"
```

| Piece | What it is |
|---|---|
| `register.mjs`, `hooks.mjs` | Loader setup: maps `@/…` to `src/…` and swaps packages for the fakes below. |
| `fakes/supabase.mjs` | `createAdminClient()` returns the in-memory database from `docs/statecharts/replay/fake-supabase.mjs`. |
| `fakes/nodemailer.mjs` | Records each email on `globalThis.__cs.mail`; fails while `__cs.mailFails` is set. The real templates in `src/lib/email` run. |
| `fakes/next-*.mjs` | `after()` queues its work for `runAfter()`; `cookies()`/`headers()` read `__cs`; `redirect()` throws. |
| `helpers.mjs` | `setup()` builds a fresh world, `request()`/`post()` make requests the routes accept, `runAfter()` runs queued work. |

The statechart replays in `docs/statecharts/replay/crazy-seal` keep their own loaders; `scripts/run-tests.mjs` runs both sets and is what `npm test` and CI call.

## Where the in-memory database copies PostgREST on purpose

It is small, but a few behaviours of the real thing are copied because code has depended on them
(or been broken by them):

- An `or()` filter on an update or delete is applied again to the rows it returns. An update that
  changes a column its own `or()` looks at changes the row and returns nothing. (The quote checkout
  claim did exactly that; see `tests/quotes`.) Plain filters (`eq`, `is`, `lt`…) are not re-applied.
- A `NULL` in a unique column never conflicts with another row.
- `delete().select()` returns the rows it removed.
- `db.missingColumns = { table: ['column'] }` refuses a write that names that column, the way
  PostgREST refuses a column from a migration that hasn't been applied (`PGRST204`). A function
  that isn't given to `setup({ functions })` answers `PGRST202` the same way.

What the fakes can't show is checked against a real Postgres and PostgREST: the migrations with
`scripts/test-migrations.mjs`, and the whole site by running it locally (see the README, "Develop").
