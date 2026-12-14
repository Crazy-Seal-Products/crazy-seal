# Statecharts

Each folder models one flow where the order of events matters, checks it with TLC (the TLA+ model checker), and draws the result as a statechart in plain words. Red boxes are states that break a rule; the report gives the shortest path to each one.

| Flow | Folder | Recheck skill |
|---|---|---|
| Who can get into a Pro Hub account | [`pro-access/`](pro-access/) | `verify-pro-access-model` |
| The local copy of Shopify orders | [`shopify-copy/`](shopify-copy/) | `verify-shopify-copy-model` |
| An admin viewing a dealer's Pro Hub or a contractor's portal (View as, Open portal) | [`view-as/`](view-as/) | `verify-view-as-model` |
| Contractor records: the dealer-list import, admin edits, brand studio, page addresses, linked Shopify customers | [`contractor-records/`](contractor-records/) | `verify-contractor-records-model` |
| A quote's life from price to order: checkout through a Shopify draft, the live offer, reprices, staff overrides, closing and reopening, Place order, the proposal, the order marking it ordered | [`quote-checkout/`](quote-checkout/) | `verify-quote-checkout-model` |
| Who owns and belongs to a contractor company: owners, invites, access turned off and on, automatic companies | [`contractor-team/`](contractor-team/) | `verify-contractor-team-model` |
| Quote requests from contractor pages | [`quote-requests/`](quote-requests/) | `verify-quote-requests-model` |
| The public contractor finder's search | [`contractor-finder/`](contractor-finder/) | `verify-contractor-finder-model` |
| The warranty review: Approve, Ask for more, Doesn't qualify, undo and put back, the add-photos link, the certificate and request emails | [`warranty-review/`](warranty-review/) | `verify-warranty-review-model` |
| Lead owners and the Leads board: Claim, Release, assigning on the page and through Curtis Live, stage moves and Undo, the staff quote's claim, the lead's history | [`lead-claims/`](lead-claims/) | `verify-lead-claims-model` |
| Prospects: Research next and its holds, research saves and the log, stage moves, Do not contact | [`prospects/`](prospects/) | `verify-prospects-model` |
| Crazy Curtis's confirm cards and the portal Curtis's requests (presses, Cancel, expiry, View as, the demo, spoken yeses, read marks, today's limits) | [`curtis-cards/`](curtis-cards/) | `verify-curtis-cards-model` |
| The "on its way" email: once per box across webhooks, retries and refreshes; off until `SHIPMENT_EMAILS_FROM` | [`shipment-emails/`](shipment-emails/) | `verify-shipment-emails-model` |
| Contractor onboarding: the steps, Qualified marked or taken away, and the welcome video before the portal | [`onboarding-gate/`](onboarding-gate/) | `verify-onboarding-gate-model` |

In the four contractor-era folders (View as, contractor records, quote requests, the finder), `today.cfg` is the code as it is and `before.cfg` the code before its 2026-11-10 fix; their charts follow the same names. The Pro Hub access and Shopify copy folders use `before-fix*.cfg` for the code before their fixes and `fixed*.cfg` for the code with them.

`replay/` runs the real code through each bug path with a fake database, a fake Shopify and a fake Gmail, using plain Node (22.18+) and this repo's installed packages. From `replay/crazy-seal/`:

| Replay | Command |
|---|---|
| Pro Hub access, Shopify copy | `node --import ./register.mjs --test <name>.test.mjs` |
| View as | `node --import ./register-view-as.mjs --test view-as.test.mjs` |
| Contractor records | `node --import ./contractor-records.register.mjs --test contractor-records.test.mjs` |
| Quote requests | `node --import ./register-quote-requests.mjs --test quote-requests.test.mjs` |
| Pro Hub access and View as in the contractor portal | `node --import ./register-portal.mjs --test pro-access-portal.test.mjs view-as-portal.test.mjs` |
| Contractor records: portal and Shopify links | `node --import ./contractor-records-portal.register.mjs --test contractor-records-portal.test.mjs contractor-records-sync.test.mjs` |
| Quote checkout | `node --import ./quote-checkout.register.mjs --test quote-checkout.test.mjs staff-quote-flow.test.mjs curtis-live-quotes.test.mjs` |
| Contractor team | `node --import ./contractor-team.register.mjs --test contractor-team.test.mjs team-switches.test.mjs demo.test.mjs` |
| Warranty review | `node --import ./warranty-review.register.mjs --test warranty-review.test.mjs` |
| Lead claims, Prospects | `node --import ./staff-admin.register.mjs --test lead-claims.test.mjs prospects.test.mjs` |
| Curtis cards | `node --import ./curtis-cards.register.mjs --test curtis-cards.test.mjs` |
| Shipment emails | `node --import ./shipment-emails.register.mjs --test shipment-emails.test.mjs` |
| Onboarding gate | `node --import ./contractor-team.register.mjs --test onboarding-gate.test.mjs` |

The six folders added on 2026-12-14 (warranty-review, lead-claims, prospects, curtis-cards, shipment-emails, onboarding-gate) were checked with TLC directly, with no charts yet; in each, `today*.cfg` is the code at bc78356d and `fixed*.cfg` / `proposed*.cfg` a fix (applied, or waiting on a decision, as its skill says). The quote-checkout and contractor-team folders, and the 2026-12-05 updates to view-as, pro-access and contractor-records, were checked with TLC directly (no charts yet). The fixes of 2026-12-05 (listed in [`FIXES-2026-12-05.md`](FIXES-2026-12-05.md), for a second check) are a switch in each model: `Fixed` (quote-checkout, contractor-team), `ActiveOwnerView` with `PermissionCache = FALSE` (view-as), `Hardened` (pro-access), `Guarded` (contractor-records) and `Atomic` (contractor links). `today*.cfg`, `hardened-*.cfg` and `links-*.cfg` are the code after them; `before*.cfg` the code before. Each skill lists what still breaks and why.

Several of those fixes are in the database (`supabase/migrations/038`-`042`). The replays run them as JavaScript copies (`replay/crazy-seal/db-guards.mjs` and the trigger in `quote-checkout.fakes.mjs`), and two checks run the migrations' own SQL in PGlite against those copies:

| Check | Command (from `replay/crazy-seal/`, with PGlite installed outside the repo) |
|---|---|
| link_quote_order (038) | `PGLITE_DIR=<dir> node --test quote-checkout.sql-check.mjs` |
| Team, records, staff and media guards (039-042) | `PGLITE_DIR=<dir> node --test db-guards.sql-check.mjs` |

The finder runs in the browser, so its replay is a live one against the dev server; `verify-contractor-finder-model` says how.

## Tools

The models are checked and drawn with the `/statechart` skill from Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/main/pstack):

```bash
claude plugin marketplace add cursor/plugins
```

```bash
claude plugin install pstack@cursor-plugins
```

The checker needs Node 22.18+, Java 11+ and `tla2tools.jar` (TLA+ 1.7.4). On a Mac or in Linux it runs as pstack ships it. On Eric's Windows machine, `statechart` runs a patched Windows copy and `statechart-wsl` runs it inside WSL; the Company Engineers repo's `docs/statecharts/README.md` has the setup. Charts are rendered to SVG with Pele (`pele@1.9.0`).

Without pstack, TLC can run straight from `tla2tools.jar`. On a Mac it can live in the user folder (Temurin Java 21 in `~/.local/jre-21`, TLA+ 1.7.4 in `~/.local/tlaplus`), with a wrapper: `~/.local/tlaplus/tlc -config today.cfg -metadir <scratch folder> -workers auto <Spec>.tla`. TLC reports one broken rule per state, so check each rule alone (one `INVARIANT` line, `-workers 1`) to get its shortest path.
