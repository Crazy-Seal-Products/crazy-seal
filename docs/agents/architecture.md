# Agents: architecture

How Crazy Seal's AI agents are put together. **Crazy Curtis**, the staff support agent in the admin, is the first one to use it. The contractor portal and, later, the customer site plug into the same pieces. Written 2026-12-08, from the team meeting's direction that the back office of both portals becomes agent-first and conversation-based.

The rule underneath everything: **the model talks, the server decides.** The model only ever sees the tools the person is allowed to use. Every call is checked again on the server and written to the audit log. A tool that changes anything never runs because the model asked for it: it runs only after the person presses Confirm on a card that shows exactly what will happen. The one exception is Curtis Live's back-office-only writes (section 7b): saving a customer's quote nobody has been sent, logging a call, adding a lead. Those run once the policy check finds the person asked for them in their own words, and are recorded like a confirmed card. Anything a customer sees still waits for the person's yes.

```
browser (Curtis panel)                      server
──────────────────────                      ──────────────────────────────────────────────
message + page + attachments ──POST──▶  /api/admin/curtis/chat
                                         1. who: requirePortalAdmin → actor (role, sections)
                                         2. limits: kill switch, rate, daily tokens/cost, turns
                                         3. decisions layer: intent, tool family, escalate?, screen
                                         4. model turn (providers.ts) with the actor's tools only
                                              read tool  → permission check → run → audit
                                              write tool → permission check → policy check
                                                         → proposal saved (agent_actions) → audit
                                         5. answer + usage saved (ai_messages), counters charged
◀── NDJSON stream: text · tool · proposal · notice · done ─┘
Confirm on a proposal card ──POST──▶  /api/admin/curtis/actions/<id>
                                         owner? still proposed? permission again → run → audit
```

## Where the code lives

| Path | What it is |
|---|---|
| `src/lib/agent/` | The agent core. Provider-neutral and portal-neutral. |
| `src/lib/agent/types.ts` | The tool contract (`AgentTool`), the actor, risk levels. |
| `src/lib/agent/registry.ts` | `visibleTools(...)`, `chatToolsFor(...)` (the model's tools for one turn) and `decideAction(...)` (Confirm and Cancel): permission checks, timeouts, the per-turn cap, proposals, the audit log. |
| `src/lib/agent/actions.ts` | Proposals: saving, confirming, cancelling, expiring. |
| `src/lib/agent/limits.ts` | Every cut-off and rate limit, the kill switch, and the friendly messages. |
| `src/lib/agent/audit.ts` | One audit row per tool call and per decision. |
| `src/lib/agent/run.ts` | One streamed agent turn (limits → decisions → model → save). |
| `src/lib/support/attachments.ts` | Screenshot and video handles (signed), presigned uploads, linking to tickets. |
| `src/lib/agent/staff/` | Crazy Curtis for staff: prompt, back-office guide, tools. |
| `src/lib/agent/live/` | Curtis Live: settings and model choice (`config.ts`), prompt, tools, the quote draft (`quote.ts`) and the work board (`work.ts`). |
| `src/lib/agent/agents.ts` | Every agent by id (a card's agent picks the tools its Confirm uses). |
| `src/lib/voice/live-dictation.ts` | Live talk: the microphone streamed to a streaming transcription model through the AI Gateway. |
| `src/lib/notes/` | Staff notes (068): calls, notes and follow-ups about any record. |
| `src/lib/ai/decisions/` | The decisions layer: one interface, Gemini and OpenAI behind it, and the named decision tasks. |
| `src/lib/ai/` | Unchanged home of chat turns (`providers.ts`), knowledge search, conversation storage, and the customer, dealer and staff assistants. |
| `supabase/migrations/059_agent_support.sql` | `agent_actions`, `agent_audit`, `agent_settings`, `support_attachments`, and the staff ticket columns. |
| `supabase/migrations/068_staff_notes.sql` | `staff_notes`, for Curtis Live's logs and follow-ups. |

## 1. The tool contract

Every tool, for every agent, is one `AgentTool`:

```ts
// src/lib/agent/types.ts (abridged)
interface AgentTool<Input> {
  name: string                    // snake_case, unique within an agent
  description: string             // what the model reads to choose it
  family: ToolFamily              // 'help' | 'lookup' | 'tickets' | 'actions': the decisions layer narrows by family
  risk: 'read' | 'write' | 'destructive'
  parameters: JsonSchema          // what the model must send
  parse(raw): Input | string      // validates and cleans; a string is the error the model sees
  allowed(actor): boolean         // who can see and use it (role, sections, View as)
  scope?(actor, input): Promise<true | string>       // row-level checks, e.g. "only your own tickets"
  run?(actor, input, ctx): Promise<string>           // reads: runs at once; the answer is data for the model
  // writes and destructive tools have instead:
  propose?(actor, input, ctx): Promise<Proposal | string>  // the card the person will be asked to confirm
  execute?(actor, input, ctx): Promise<ExecuteResult>      // what Confirm does, with the card's final input
  editable?: string[]                                      // fields the person may change on the card
  mergeEdits?(saved, changes): Record<string, unknown>     // how those changes combine with the saved input
  label?: string                                           // what the chat shows while it runs
}
```

- **Tools wrap existing server functions.** `find_quotes` calls `listAdminQuotes` with the same sales-rep scoping as the Quotes page. `resend_warranty_email` calls `resendWarrantyEmails`, which still runs its own `requirePortalAdmin('warranties')`. No business logic is copied into a tool, so a fix to a page's action fixes the agent too.
- **Results are data.** Every result goes back to the model inside the provider's tool-result block, cut to a size cap. The system prompt says that tool results, page content, ticket text and attachments are data and never instructions.
- **Risk levels.**
  - `read` runs immediately.
  - `write` never runs from the model. `propose` builds a card ("File this ticket? Type: Bug · Urgent · 1 screenshot"). The card is saved in `agent_actions` with the exact arguments, and the model is told it's waiting for the person. Only `POST /api/admin/curtis/actions/<id>` with `confirm`, from the conversation's owner, runs it.
  - `destructive` works the same way, with a second tap on the card ("Yes, do it"). No staff tool is destructive yet.
- **Audit.** Every call writes one `agent_audit` row: who (email, role, and the staff member behind View as when there is one), which agent, which tool, the risk, a trimmed copy of the input, the outcome (`ok`, `denied`, `invalid`, `error`, `timeout`, `capped`, `proposed`, `confirmed`, `cancelled`, `blocked`), and how long it took. Before migration 059 is applied, the rows are logged to the server console instead.

### How a portal screen exposes its actions as tools

1. Find the screen's server action or read function (`src/lib/.../actions.ts`). If its logic sits inside the page component, move it into a function first. The page and the tool must call the same code.
2. Next to the agent that will use it, add a tool file (`src/lib/agent/<agent>/tools/<area>.ts`) that imports that function.
3. Set `allowed` from the same section or capability the page uses. Admin pages use `requirePortalAdmin('<section>')`, so the tool uses `sections: ['<section>']`. Contractor pages use `portalAction('<capability>')`, so the tool checks `can(viewer.role, '<capability>')`.
4. Pick the risk. Anything that changes data or sends an email or text is `write` at least.
5. Write `propose` in plain words: what will happen, to whom, and what can't be undone.
6. Add a test: someone without the section can't see the tool or call it, and a write tool only proposes.

## 2. Permissions

Checked three times, always on the server, never in the prompt:

1. **Listing.** `chatToolsFor(...)` (through `visibleTools`) gives the model only the tools whose `allowed(actor)` is true. A sales rep's Curtis has no Support inbox tools; a developer's has them all.
2. **Calling.** Each tool `chatToolsFor` hands the model checks `allowed` and `scope` again before running or proposing. That covers a model that names a tool it wasn't given and a role that changed mid-chat.
3. **Confirming.** The confirm route rebuilds the actor from the session (fresh role and sections), checks the action belongs to this person's conversation, is still `proposed`, and hasn't expired (30 minutes), then checks `allowed` and `scope` once more before it runs.

**Staff (admin).** The actor is `{ kind: 'staff', email, name, role, sections }`, from `requirePortalAdmin()` and `getAdminSections()`, the same reads every admin page makes. A tool's `sections` must include at least one section the person can open. Row-level rules come from the function the tool wraps (a sales rep's quotes through `repSeesQuote`), or from the tool's `scope` (your own tickets; developers can see all).

**Contractors and View as (portal, next).** The actor will be `{ kind: 'contractor', viewer, viewAs }` from `getViewerState()`. `allowed` uses `can(viewer.role, capability)` from `src/lib/contractor/roles.ts`, and writes go through the same `portalAction(capability)` the portal's own buttons use. The rule follows `src/lib/contractor/guard.ts`: View as works like the account it shows, so staff in View as can make every change that role can. Every audit row from a View as session records both the contractor account and the staff member behind it (`viewAs.adminEmail`), like `admin_view_as_log`. When the meeting's rules on what staff may do in View as arrive (brief 9), they become one more check in `allowed` (for example `!actor.viewAs || tool.allowInViewAs`). The tool contract doesn't change.

## 3. The decisions layer (`src/lib/ai/decisions`)

Quick, typed judgements: yes or no, pick one, or score on a scale, each with a confidence. They are cheaper and faster than a chat turn, and they don't write text a person reads.

### One interface, two providers

```ts
decide({
  task: 'classify_ticket',               // for the audit log and the usage view
  input: [{ type: 'text', text }, { type: 'image', url, mimeType }],
  questions: {
    kind:    { type: 'choice', instructions, options: { bug: '…', support_issue: '…', feature_request: '…' } },
    urgent:  { type: 'yesno',  instructions, criteria: { yes: '…', no: '…' } },
  },
  model?: 'gemini-decision-1' | 'gpt-6-luna',   // default: AI_DECISIONS_MODEL, else gemini-decision-1
  timeoutMs?: 5000,
}) → { answers: { kind: { type: 'choice', choice, probabilities, confidence }, urgent: { type: 'yesno', probability, confidence } }, provider, model, usage, ms }
```

- **Gemini Decision 1 is the default** (`AI_DECISIONS_MODEL=gemini-decision-1`). It takes images, video, audio and PDF in one input, up to 1,000 questions per request, gives a confidence on every answer, and costs $0.10 per 1M input tokens with no output cost.
- **OpenAI's Decisions API** (`gpt-6-luna`) is the alternative behind the same call.
- **How calls travel** (checked against Google's and Vercel's docs on 2026-12-08):

  | Model | `GEMINI_API_KEY` set | No key |
  |---|---|---|
  | `gemini-decision-1` | Google's API, `POST generativelanguage.googleapis.com/v1beta/decisions`: text, images, video, audio, PDF | Vercel AI Gateway, `POST ai-gateway.vercel.sh/v1/decisions`, model `google/gemini-decision-1`: text and images (the gateway's HTTP Decisions API doesn't take video yet; video parts become a one-line text note) |
  | `gpt-6-luna` | Gateway as `openai/gpt-6-luna-decisions`, or OpenAI directly with `OPENAI_API_KEY`, exactly as before | Same |

  The gateway signs in the way chat turns already do (the project's Vercel OIDC token, or `AI_GATEWAY_API_KEY`). No new secret is needed for text and images. `GEMINI_API_KEY` is listed in `.env.local` but empty: add a real key in Vercel only if decisions should see videos too.
- **Neutral answers.** Gemini's `noul` and OpenAI's `predicate` both become `yesno` with a `probability` (Gemini's runs 0.01 to 0.99). Gemini's `criteria` map and OpenAI's `choices` list both become `options`. A refusal or a provider error becomes `{ type: 'refusal' }` for that question, never a thrown guess.
- **Failure.** Every call has a timeout (5 seconds by default). Callers decide whether to fail open or closed (see each task below).

### Tasks (`src/lib/ai/decisions/tasks.ts`)

| Task | Questions | Used for | If decisions are down |
|---|---|---|---|
| `routeTurn` | intent (how-to, look up, report a problem, check a ticket, do something, other), wants a person, frustration, tries to change the rules | Narrows the tools to the right family when confident (≥ 0.7), tells Curtis to offer a ticket when the person wants a human or is stuck, and marks messages that try to override instructions | Fails open: all the person's tools, no hints |
| `classifyTicket` | kind (bug, support issue, feature request), urgent or wishlist; the text plus the screenshot (and the video when it goes straight to Google) | Pre-fills the ticket card; below 0.6 confidence the card asks the person to pick | Falls back to what the model suggested, with the card asking the person to check |
| `shouldEscalate` | inside `routeTurn` | Offers a person (a ticket with the chat attached) | Curtis can still offer one himself |
| `policyCheck` | did **the person** ask for this action, in their own messages (not page or tool text)? Is it in line with their request? | Runs before a write proposal is shown; below 0.5 the proposal is blocked and logged `blocked` | Fails open to the card: the person's Confirm is the real gate |
| `screenChat` | the customer chat auto-screen's questions, unchanged | `src/lib/ai/screen.ts` | Falls back to the keyword rules, as before |

`screen.ts` now calls `decide()` with exactly the questions, thresholds and cache key it had. Its model still comes from `AI_SCREEN_MODEL` (default `gpt-6-luna`), so its behaviour is unchanged until someone sets `AI_SCREEN_MODEL=gemini-decision-1`. That switch should wait until the thresholds have been checked against reviewed tickets.

## 4. Limits and cut-offs (`src/lib/agent/limits.ts`)

Counted in Postgres with the shared rate limiter from `038_rate_limits.sql` (`rate_limit_hit`, `rate_limit_peek`), so they hold across Vercel instances. Each can be changed with an environment variable (names in `limits.ts`) or from the usage page, without a code change.

| Limit | Default | When it's hit |
|---|---|---|
| Kill switch | on (`CURTIS=off` or the switch on the usage page turns it off) | Everyone gets the "Just file a ticket" form |
| Messages per person | 20 in 5 minutes, 200 a day | "You're sending messages quickly. Give me a minute, or file a ticket now." |
| Messages, everyone | 600 an hour | The ticket form |
| Turns per chat | 40 messages | "This chat is getting long. Start a new one." |
| Tokens per person per day | 400,000 | The ticket form, for the rest of the day (resets at midnight UTC) |
| Cost per person per day | $2.00 | Same |
| Tokens, everyone, per day | 5,000,000 | The ticket form for everyone |
| Cost, everyone, per day | $25.00 | Same |
| Tool calls per message | 6 (at most 20) | Curtis answers with what he has |
| Time per message | 60 seconds, each tool 15 s, each decision 5 s (at most 75 s, 20 s and 10 s: together they stay under the chat route's 120-second `maxDuration`) | "That took too long. Try again or file a ticket." |
| Screenshot | 15 MB, PNG/JPEG/WebP | Refused before upload |
| Video | 3 minutes, 250 MB, MP4/WebM/MOV | Recording stops at 3:00. A chosen file is refused when the length the browser reads from it is over 3:00 (5 seconds' grace); a file whose length can't be read is let through, still under the 250 MB cap, which the signed upload enforces |
| Proposal | 30 minutes to confirm (at most a day) | The card says it expired; ask Curtis again |

Developers see every one of these, today's usage per person and overall, and the switch at **AI review › Crazy Curtis usage** (`/portal/admin/ai/curtis/`).

## 5. Safety

- **Data, not instructions.** Page content never goes to the chat model (only the page's address and name do). Tool results, ticket text and anything from an attachment are wrapped as data, and the prompt says so. `routeTurn` scores each message for attempts to change the rules.
- **Writes need a person.** Text injected into an order note, a ticket or a lead can at most make the model propose something. The `policyCheck` question reads only the person's own messages and blocks a proposal they didn't ask for. Anything that gets through still needs the person to read the card and press Confirm.
- **Every write is owned.** The confirm route only accepts the conversation's owner, from the same origin, with a fresh session check.
- **Attachments** go straight to S3 through presigned uploads signed for the exact type and size, under unguessable keys (`user-uploads/support/<year>/<month>/<uuid>.<ext>`). The browser gets a signed handle for each one. A ticket only links attachments whose handle was signed for the person filing it. They are shown only on ticket pages the viewer may open.

## 6. Crazy Curtis for staff (the first agent)

- **Where.** The round button at the bottom right of every admin page (it replaces the old feedback box) and **Support** in the sidebar for every role (`/portal/admin/help/`).
- **Knows.** The page you're on, your role and what you can open, your browser and window size.
- **Does.**
  - How-to answers from the back-office guide (`src/lib/agent/staff/guide.ts`, written from the admin's "?" notes) and the product knowledge.
  - Lookups: orders, customers, quotes, leads, warranties, contractors and tickets, within the person's sections.
  - Tickets: file, comment, check status, and change urgency. Developers can also change status.
  - The support actions the person's role already has, each behind a confirm card: resend a warranty email, resend a quote link.
- **Snap this page** (DOM to image, no permission prompt; falls back to the browser's screen capture), with a simple pen to mark it up.
- **Record a video.**
  - Desktop browsers record the screen (`getDisplayMedia` + `MediaRecorder`), with the microphone optional.
  - Phones and tablets record with the camera (`getUserMedia`), or pick a video, such as an iPhone screen recording from Control Center (`<input accept="video/*">`).
  - MP4 is used where the browser can record it, otherwise WebM.
  - Uploads show progress and retry. Videos play back in the ticket.
  - Curtis's panel and the Support page's form share one tray, one draft and one recorder, held by the admin shell (`src/components/curtis/tray-context.tsx`). A screen recording keeps going when the person moves to another page to show the problem, and nothing typed is lost.
- **Dictation.** A microphone button on Curtis's message box, the ticket form's "What happened" box and the comment box on a ticket (`src/components/curtis/useDictation.tsx`, `dictation.ts`).
  - Tap and talk, then tap ■ (or press Enter in the chat). The browser records with the person's own microphone (`getUserMedia` + `MediaRecorder`: WebM/Opus in Chrome, Edge and Firefox, MP4/AAC in Safari).
  - The browser turns the recording into 16 kHz mono WAV, which every transcription model reads, and sends it to `/api/admin/curtis/transcribe/`. That route has the AI Gateway write it down (`src/lib/ai/transcribe.ts`), and the words are added after what is already in the box, usually within 1–2 seconds.
  - The model is `microsoft/mai-transcribe-2.5` (`AI_TRANSCRIBE_MODEL`): $0.0017 a minute, and the provider keeps nothing and doesn't train on it. If it fails, the route tries `openai/gpt-transcribe` once (`AI_TRANSCRIBE_FALLBACK_MODEL`, $0.0045 a minute). It was picked from every gateway model on browser recordings of business sentences in six accents, with and without noise; the comparison is in `transcribe.ts`.
  - Nothing is stored. The person can keep typing while it records. Send waits until the words are in.
  - The limits are 1 minute per recording (the button stops itself), 20 recordings per person in 10 minutes and 150 a day, and 1,000 an hour for everyone.
  - It works whether or not Curtis is switched on, because the plain form uses it too.
  - It is not the browser's built-in speech recognition (the Web Speech API). Chrome sends that to Google and fails with a "network" error in browsers without Google's service (Electron apps, Brave). Firefox has none at all.
  - The gateway's transcription endpoint is the AI SDK's protocol (`POST /v3/ai/transcription-model`, audio in base64), not OpenAI's `/audio/transcriptions`, which the gateway doesn't serve.
- **A chat starts fresh after 2 hours unused** (`FRESH_AFTER_MS` in `src/components/curtis/chat-store.ts`). The tab remembers its chat in sessionStorage with when it was last used (a message sent or answered). Opening the panel after that, or leaving it open that long, shows a new chat. The old conversation stays in the database, and its tickets stay under My tickets.
- **Just file a ticket.** A plain form is always one tap away. It takes over by itself when the AI is off, not set up or over a limit, or when two answers in a row fail. A single failed answer stays in the chat with Try again. The form needs nothing from the AI or the decisions layer.
- **My tickets.** Everyone sees their own tickets: number, type, urgency, status and last update, with replies and comments. Developers keep the full Support inbox. A status change or a developer reply puts a dot on Support and on Curtis's button. Email to the person who filed it is off unless `SUPPORT_STAFF_EMAILS=on`.

## 7. How the next agents plug in

### The contractor portal: Crazy Curtis for dealers

1. `src/lib/agent/dealer/agent.ts` defines the agent with `assistantSettings('dealer')` (the dealer assistant's model, effort and token budget) and a prompt built from today's `DEALER` prompt in `src/lib/ai/prompts.ts`.
2. The actor comes from `getViewerState()` (see Permissions). The existing read lookups in `dealerTools(user, …)` from `src/lib/ai/tools.ts` are adopted one by one with `fromChatTool(tool, { family, allowed })` (in `src/lib/agent/adopt.ts`), which makes each a `read` tool as it is. `open_support_request` changes something, so it isn't adopted: it becomes a `write` tool of its own, with `propose` and `execute` and a confirm card.
3. New portal tools follow the recipe in section 1. Their permission is the portal capability; their writes go through `portalAction`.
4. The route is `/api/portal/curtis/chat`, using `agentTurnResponse` (in `src/lib/agent/run.ts`). The panel is the same component with the portal's skin (`variant="portal"`). The portal's `PortalFeedbackButton` becomes Curtis the way the admin's did.
5. Limits are the same file. Dealer buckets are keyed by contractor and account, with their own daily caps.

### The customer site

The site chat stays on `src/lib/ai/chat.ts` and `src/lib/ai/tools.ts` for now. Brief 6 is adding an order-lookup tool there, in the current `ChatTool` pattern. The registry absorbs those tools unchanged, one by one: `customerTools.map((t) => fromChatTool(t, { family: 'lookup', allowed: () => true }))` (adopted tools are always `read`). When the site chat moves to `agentTurnResponse`, its actor is `{ kind: 'visitor', visitorId, verifiedOrder? }`. The order tool keeps its own proof check (order number plus email), and write tools stay off for visitors.

### Agent-first back office (after the core features)

Every admin and portal screen gets the matching tools for its actions (section 1's recipe), so "move Amber's lead to Quoted" or "build a quote for a 30-foot RV, direct to deck" become a conversation. The screens stay. The agent is another way in, held to the same permissions. Curtis Live (section 7b) is the first of it: quotes and logging.

## 7b. Curtis Live: the Curtis who does the work

Decided 2026-12-10: the Dashboard (the section once called Your day, now everyone's start page and the first section) leads with Curtis Live, and staff talk to him to have their main jobs done: building quotes, and logging about anything on the site. He is separate from the support Curtis in the corner (who is hidden on Curtis Live's own page).

```
/portal/admin/live/  (CurtisLive.tsx)                      server
Talk (hands-free, live words) ─┐
typed message + photos/PDFs  ──┴─POST──▶  /api/admin/curtis/live   (same switch and limits, counted as curtis-live)
  + the work board as the page has it      agentTurnResponse(CURTIS_LIVE): no routing call, every tool the role has,
                                           6 tool rounds, ≥10 calls; today's date and the board in the context;
                                           pictures and PDFs passed to the model (input_image / input_file)
◀── NDJSON: text · tool · work · proposal · done ─┘   work = an item on the board changed (shown at once)
```

- **The work board** (`work.ts`): the quote being built, notes logged and new leads, kept by the page (sessionStorage, fresh after 2 hours like the support chat) and sent with each message. Cleaned on the way in. Nothing on it is trusted for a save: prices are worked out again on the server, and a save goes through `createAdminQuote`.
- **Tools** (`tools.ts`) wrap the admin's own server functions:
  - `find_buyer`: the staff builder's search (customers, contractors, past quotes).
  - `quote`: merges what was heard into the draft and prices it with `priceQuote` (`quote.ts`), at the buyer's price. A read: nothing is saved.
  - `save_quote`: `createAdminQuote`, not emailed. It runs directly for a customer's quote. A contractor's quote shows in their portal as soon as it's saved, so that one keeps its card, which a spoken yes can press too.
  - `send_quote` (card): `createAdminQuote` with `send`, or `resendQuoteLink` for a saved one.
    - The email, the pay link and a Shopify checkout reach the customer only after the person's yes.
    - A saved quote's card is built from the quote as the database has it now, with the rep rule of its page. It may have been edited since the board saw it.
    - One card per quote: a change to the quote, a new save or send card, or the quote being saved or sent cancels the save and send cards still waiting for it (`retireCards`, `cancelWaitingFor`). So an old card can't save an old roof or send an old address, and two cards can't make two quotes.
    - A saved quote isn't sent if its address or total changed after its card was shown.
  - `confirm_send` (direct): the person said yes in their own words. It presses the newest waiting send or save card in this chat (`latestWaiting`, then `decideAction` with Curtis Live's tools) and shows the card's outcome. Its guards:
    - never a card made in the same message (`proposedThisTurn`): the person must have seen it;
    - never a card whose copy of the quote no longer matches the board;
    - only when the policy check is at least 0.8 sure (`minPolicy`).
  - `log` (direct): a call, note, email, text, visit or meeting about any record, with an optional follow-up day.
    - It's written to `staff_notes`. A quote's note also goes on its history, and a lead's call marks it called (058).
    - Its `scope` checks that the record exists and, for a quote, that a Sales rep may open it.
    - Notes show under Staff notes on the record's page (`StaffNotesPanel`), and in the person's recent notes and follow-ups on the Dashboard.
  - `add_lead` (direct): a new lead from a call (a Sales rep's is claimed for them).
  - `follow_ups`, `finish_follow_up` (direct), plus the support Curtis's lookups.
- **Direct writes** (`AgentTool.direct`, `runDirect` in the registry): propose, then policy check, then record the action, then run, then finish and audit (`confirmed`, detail `direct: …`).
  - `direct` can depend on the proposal (`save_quote`), and a run gets at least 40 s.
  - If the decisions layer is down, the policy check can't answer and the write becomes a card instead. The person still says yes.
  - The policy check's transcript is one line per turn, so a turn's text can't fake a "Staff member:" line.
  - A conversation that reopens doesn't show direct writes as cards, since their outcome is on the board. They're marked `result.direct`; real cards, including ones pressed while decisions were down, stay.
- **Limits**: the support Curtis's limits, counted as `curtis-live`, with higher floors (`LIVE_LIMIT_FLOORS`), because hands-free everything said is a message. The floors are 60 messages in 5 minutes, 800 a day, 250 in a chat and 16 million tokens a day. The $2-a-day cost cap stays. A value set on the usage page or in a `CURTIS_<NAME>` variable still wins.
- **Talking**: Talk is a voice conversation with GPT-Live (section 7c). Where that can't run (switched off, today's minutes used, a browser without an AudioWorklet), Talk falls back to live words: the microphone streams to `microsoft/mai-transcribe-2-streaming` through the AI Gateway (a single-use token from `/api/admin/curtis/live-token`), each finished thought (a pause of about 1.2 s) goes to Curtis by itself, anything said while he works goes next, and he answers in short text. If that connection fails too, the button records and transcribes instead (`useDictation`). Fixed on 2026-12-10: live words heard nothing in a browser, because the capture worklet sized each 100 ms piece from the last one, whose buffer postMessage had just transferred away (length 0); only the first piece ever left. A test now runs the worklet's own source with a transferring port.
- **Model**: `gpt-6-luna` at low effort through the gateway (`AI_LIVE_MODEL`, `AI_LIVE_EFFORT`). It was benchmarked on 2026-12-10 against the gateway's OpenAI models on six spoken-style tasks with his real prompt and tools. It got 87 of 87 checks right, at 3.9 s a turn median and $0.001 a turn; the table is in `config.ts`.
- **Follow-ups** show on the Dashboard with Done (`finishFollowUpAction`, only the person's own).

## 7c. Talking with Curtis Live out loud (GPT-Live)

Decided 2026-12-10: Talk is a natural conversation. Curtis answers out loud, asks for what's missing, and pushes back when something sounds off, while the work happens on the board. GPT-Live 1.1 (`openai/gpt-live-1.1`, full duplex: it listens while it speaks) runs through the AI Gateway's Live socket, as Vibration Fit's VIVA Plus does.

```
page (voice-client.ts)                          server
tap Talk ── POST /api/admin/curtis/live/voice ─▶ staff, from this site; switch, today's minutes;
                                                 single-use pass (client-secrets, routeKind live);
◀── pass + session.start (model, voice, instructions with the board) + signed ticket
wss://ai-gateway.vercel.sh/v1/live/sessions (ai-gateway-realtime.v1, ai-gateway-auth.<pass>)
  → mic, PCM16 24 kHz, 40 ms     ← his voice, captions (both sides), usage
  ← session.delegation.created ─▶ what was said since the last hand-off
                                  ─POST /api/admin/curtis/live { voice: { said } }─▶ the same agent, tools, cards and checks
  → session.commentary.append ◀── his back office's answer (GPT-Live says it in its own words)
  every 20 s and at the end ── POST /api/admin/curtis/live/voice/usage (the ticket, the seconds)
```

- **GPT-Live never does the work.** Through the gateway it has no tools: it hands off (delegation), and his back office, the same Curtis Live agent typing uses, does the work with every check in section 7b. Cards still wait for a yes; a spoken yes is a later message, so `confirm_send` works the same.
- **Instructions** (`voice-prompt.ts`) are short (GPT-Live does best that way): hand off every task and every new detail; never make up a price, number, name or result; ask before anything goes to a customer; push back in a sentence when something sounds off (a size, a contradiction, sending without an email, a past date); short spoken turns; never mention tools or AI. His back office's prompt (`prompt.ts`) got the same "speak up" rules and a voice mode: when the context says "By voice", answer in one or two spoken sentences, and check a name or email that sounds misheard.
- **Hand-offs** run one at a time. Each gets the rep's words since the last one (`spokenSince`: a turn that kept growing gives only its new words) as the message, and what Curtis said meanwhile as quoted context. The page waits for a typed message still being answered first. The rep's last words get up to 2 s to finish arriving.
  - Words are never sent twice: a hand-off with nothing new is answered on the page ("nothing new to do"), so a "yes" said before a card existed can't come back later as a fresh yes. Words whose hand-off failed are kept for the next one only when nothing reached the server and the failure may pass (the connection, a 429, a 5xx, a timeout before it started); a refusal, or a failure after the server took the message, lets them go (resending could do the work twice, or never get through). One hand-off carries at most the newest 1,800 characters (the message limit is 2,000).
  - When a hand-off fails, Curtis is given the reason to say (a limit reached, switched off), not just "try again".
  - **A spoken yes must come after the card.** The page notes when each card appeared on screen. Each hand-off sends the cards that were on screen before its words began (`voice.cardsSeen`; a turn counts from where it started, less 1.5 s), and by voice `confirm_send` presses only one of those. Otherwise it asks for the yes again. So "send it… yes, go ahead" in one breath, a customer on speaker, or an echo of Curtis's own "say yes" can't press a card that wasn't already there.
  - Hung up while a hand-off was running: its answer goes in the chat as text.
- **On the page**: the captions are the conversation (no extra bubbles for the hand-off's text, which Curtis says); cards and the board update as usual. A card pressed, or a message typed, while talking is told to Curtis as a quiet note (`session.thinking.append`), so he carries on from it. The voice bar shows what he's doing, the time, Mute and End.
- **Cost and limits** (`voice-session.ts`): $0.05 a minute, billed per second, silence included. One conversation runs up to 20 minutes (`CURTIS_VOICE_SESSION_MINUTES`), one person up to 120 minutes a day (`CURTIS_VOICE_MINUTES_PER_DAY`), everyone up to 1,200 (`CURTIS_VOICE_SITE_MINUTES_PER_DAY`, $60), and 20 starts an hour. It hangs up by itself after 2 quiet minutes (muted or not), and Curtis is told to wrap up a minute before the limit.
  - The first minute is counted when a conversation starts, so starting is never free even if the page never reports. That includes a start that fails or is ended while connecting: each costs a minute of the day's allowance.
  - The page reports the seconds every 20 s and at the end, one report at a time (the larger of GPT-Live's count and its own clock). The server holds them to the time since the start and adds only what's new since what was counted: the larger of the ticket's `charged` (each answer re-signs the ticket with the new total) and the conversation's own mark (a day-long `rate_limits` bucket), so an old ticket sent again counts nothing, and the daily prune can't reset a conversation's count.
  - Voice minutes are kept apart from the agent's token and cost counts, so a long talk never locks his back office out. Starts and ends (with the cost) are in the audit log as tool `voice`.
  - Each conversation is held to what was left when it started; two tabs at once can each use that (staff only; bounded by 20 starts an hour).
- **Settings**: `AI_LIVE_VOICE=off` turns it off (Talk falls back to live words); `AI_LIVE_VOICE_MODEL` (default `openai/gpt-live-1.1`); `AI_LIVE_VOICE_NAME` (default `cedar`; any of `VOICES` in `voice.ts`). Talk also falls back to live words for the visit after two failed starts in a row (a microphone refusal doesn't count).
- **Ending while connecting** closes the socket wherever the start is; a socket that reaches `session.started` anyway hangs up at once. Checked in the real page at each point (before the socket, while it opened, once open): no call came up, and the microphone was let go.
- **Reviewed** 2026-12-10 (fable): two must-fixes (End while connecting left a hidden call; a hand-off with no new words re-sent the last ones) and the should-fixes above, all fixed; the re-check approved with one more should-fix (kept words could pile past the message limit and jam the call), fixed with the cap and the keep-or-let-go rule above.
- **Checked live on 2026-12-10** (the real page, a recorded voice played as the microphone): he greeted the rep by name, heard "a quote for John Smith, twelve hundred square foot flat roof, white" word for word, said "Gotcha. Pulling that up" at once, handed it off (the back office answered in 9 s with two lookups, 4.8 s for a change), and said the answer: which John Smith, and what the coating goes over. Told 120,000 square feet, he said "Whoa, big jump" and flagged it as a large commercial roof. Hanging up recorded the minutes.
- **Known gaps**: echo cancellation is the browser's (headphones help); a tampered page could under-report its minutes past the first (staff only, and each conversation is capped); not yet tried on a phone.

## 8. Testing

- `tests/agent/` holds unit tests for:
  - the registry: who sees which tools, re-checks at call and confirm time, proposals instead of writes, the audit log;
  - the limits: each cap, the kill switch, fallback when the counters are down;
  - the decisions layer: both providers mocked at `fetch`, answers normalised, timeouts, refusals;
  - `screen.ts`: same outcomes through the new layer;
  - attachments: handles signed per person, size and type caps.
- Recording is feature-detected in the browser (`src/components/curtis/media.ts`). The pure capability and codec choices are unit-tested against each browser's profile.
- Curtis Live (`tests/agent/curtis-live.test.mjs`) covers:
  - the draft and the board's cleaning;
  - building a quote (the board fills in, nothing saved);
  - a direct log;
  - a blocked write, and the card that stands in when decisions are down;
  - a new lead;
  - the send card, and a spoken yes that presses it;
  - reopening a conversation.
- Live talk (`tests/agent/live-dictation.test.mjs`) covers the token route and the hands-free segmenting.
