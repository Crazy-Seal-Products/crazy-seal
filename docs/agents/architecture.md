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

**Contractors and View as (portal).** The actor is `{ kind: 'contractor', viewer, viewAs }` from `getViewerState()`. `allowed` uses `can(viewer.role, capability)` from `src/lib/contractor/roles.ts`, and writes go through the same `portalAction(capability)` the portal's own buttons use. The rule follows `src/lib/contractor/guard.ts`: View as works like the account it shows, so staff in View as can make every change that role can. Every audit row from a View as session records both the contractor account and the staff member behind it (`viewAs.adminEmail`), like `admin_view_as_log`. When the meeting's rules on what staff may do in View as arrive (brief 9), they become one more check in `allowed` (for example `!actor.viewAs || tool.allowInViewAs`). The tool contract doesn't change.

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

### The contractor portal: Crazy Curtis for contractors (built 2026-12-14)

One Curtis, in two places, with one conversation and nothing to pick (no tabs, no forms):

- **The Crazy Curtis page** (`/portal/support/`, the menu's Support item, `src/app/portal/(app)/support/page.tsx` and `src/components/contractor/support/SupportView.tsx`): the chat fills the page, with the account's requests to the Crazy Seal team beside it (a row opens its thread and a reply box, which marks the reply read). There is no Crazy Seal phone number or email on the page, in the chat or in his answers (the user, 2026-12-14: contractors get their rep's contact details privately); to reach a person he sends a request, or tells them to contact their rep. `?ticket=<id>` (the link in a reply's email) opens that request when it's theirs.
- **The corner button** (`src/components/contractor/curtis/PortalCurtis.tsx`): the round seal in the bottom-right of every other portal page (it replaced the feedback button; the welcome tour's "Ask Crazy Curtis" step points at it) opens a panel with the same chat (`CurtisChat.tsx`). It steps aside on the Crazy Curtis page, and its header has a full-screen link to that page. On a phone the panel fills the screen and follows the part the keyboard leaves (`visualViewport`), so the message box stays in sight on an iPhone. An unread badge shows requests with a reply they haven't read.

What used to be tabs is the conversation. Asking a question, sending something to the team and checking on a request are all just things they say; the decisions layer routes the turn (`src/lib/ai/decisions/tasks.ts` takes an `audience`: for contractors, routing and the policy check describe a contractor in their portal, with their own intents and "Contractor:" transcript lines). When Curtis is off or over a limit, the same message box sends their message (and photos) straight to the team through `/api/pro/support`, which needs no AI. The Support page's older support agent is retired: `/api/pro/support/chat` answers 410, and the requests list leaves out Curtis's own chats.

`curtisFor(account)` (`src/lib/agent/dealer/status.ts`) gives the portal layout and the Crazy Curtis page the switch state, the unread count and the key the browser keeps the chat under (`portal:<proUserId>`, with `:view` in a View as so staff never continue the account's own chat). Events in `src/components/contractor/curtis/events.ts` keep the two places in step: `openPortalCurtis()` (a Home card or the tour), `askPortalCurtis(text)`, `portalRequestsChanged()` (a card sent a request or reply; the page re-reads its list) and `setPortalUnread(n)` (the page read a reply; the badge updates).

- **Agent.** `src/lib/agent/dealer/agent.ts`: `CURTIS_DEALER` (`curtis-dealer`) with the dealer assistant's model settings (`AI_DEALER_MODEL`), its own prompt (`prompt.ts`, version `curtis-dealer-…`) and tools (`tools.ts`), and its own limit counters. Chats are stored as `assistant = 'dealer'` with the account's `pro_user_id`; the prompt version tells them apart from the retired agent's chats.
- **Actor.** `contractorActor()` builds `{ kind: 'contractor', email, role: 'contractor:<role>', contractorRole, proUserId, account, viewer, viewAs }` from `getViewerState()`, the read every portal page makes. `viewer` is null for the personal portal (an account on no team, or one its company turned off). In a View as, `viewAs` names the staff member; their email goes on every audit row and proposal. The agent core is generic over the actor (`AgentTool<I, A>`, `AgentDefinition<A>`, `AnyActor`), so the staff agents are unchanged.
- **What he sees.** Each lookup calls the function the portal page uses, with the page's own viewer, and is open to the page's capability (`can(role, …)` from `src/lib/contractor/roles.ts`; account pages like Orders, Warranties and Training also for the personal portal):
  - `portal_help`: the portal guide (`guide.ts`): every menu page (`src/lib/contractor/nav.ts`), a few everyday jobs, and every "?" note in the portal, collected by `scripts/build-help-notes.mjs` into `dealer/help-notes.generated.ts`. Pages the role can't open are marked.
  - `search_knowledge`: product and install material, dealer notes included.
  - `my_account` (statuses, orders, warranties missing, rebate), `my_dashboard`, `my_orders` (one order with its shipments and tracking), `my_warranties`, `my_quotes`, `my_customers`, `my_projects`, `my_jobs`, `my_prices` (list prices and their discount; never Crazy Seal's costs), `my_team`.
  - `my_roofs` (the roof workspace: condition, next inspection, overdue ones marked), `my_inspections` (due in the next 30 days or overdue, the latest ones, open problems worst first), `my_training` (the program's lessons and the next one; progress lives in the browser, so the chat sends the lessons this device has finished with each message as `portal.training`).
  - `my_support_requests`, `get_support_request` (never internal notes). Showing a request with a new reply marks it read, except in a View as.
- **Starter questions** follow the page they're on (`PAGE_SUGGESTIONS` in `CurtisChat.tsx`), and a request with an unread reply adds "Show me the Crazy Seal team's reply".
- **Photos and talking.** A camera button adds photos or short videos under the message box (`photos.ts`: iPhone HEIC and very large pictures become JPEGs in the browser first), uploaded through `/api/portal/curtis/uploads` (photos and video only, the account's own upload limits) as signed handles. A request's card says how many go with it, and the ones under the box when Send is pressed are the ones linked (`linkAttachments`); Curtis can't attach someone else's. The microphone button writes what they say into the box (`useDictation` with `/api/portal/curtis/transcribe`, its own limits); `next.config.ts` lets portal pages use the microphone (`Permissions-Policy: microphone=(self)`), and the camera button uses the phone's own camera picker.
- **What he can do.** Only two writes, each behind a card the account presses: `open_support_request` (type and urgency on the card, photos added; the request says it came from Curtis, the company and role, and names staff in a View as) and `reply_to_support_request` (their own requests only). Cards are confirmed at `/api/portal/curtis/actions/<id>`, which accepts only `curtis-dealer` cards in the account's own Curtis chat; the admin's confirm route refuses them. The team answers by email, and Curtis can show the answer any time.
- **Routes.** `/api/portal/curtis/chat` (POST a message with any photo handles and training progress, GET a chat to reopen it), `/api/portal/curtis/actions/<id>`, `/api/portal/curtis/uploads`, `/api/portal/curtis/transcribe`. A base view (View as of someone with no account) gets the plain send-to-the-team box, since there's no account to keep a chat under.
- **Switches, limits and usage.** The same limits file, with the contractors' own counters (`checkBeforeTurn({ audience: 'contractor' })`, `curtisStatus('contractor')`). `CURTIS=off` and the usage page's switch turn off both Curtises; `CURTIS_PORTAL=off` turns off only the portal's chat. Messages and notices say tickets go to "the Crazy Seal team", not the developers. Admin › AI › Curtis has a **Contractors** view (`curtisUsage('contractor')`): today per account, the week, tools used, the latest request cards, the model and the portal switch.
- **Not yet.** No portal writes beyond requests (he tells them which page and button does it). Staff in a View as share the account's limits.

### The customer site

The site chat stays on `src/lib/ai/chat.ts` and `src/lib/ai/tools.ts` for now. Brief 6 is adding an order-lookup tool there, in the current `ChatTool` pattern. The registry absorbs those tools unchanged, one by one: `customerTools.map((t) => fromChatTool(t, { family: 'lookup', allowed: () => true }))` (adopted tools are always `read`). When the site chat moves to `agentTurnResponse`, its actor is `{ kind: 'visitor', visitorId, verifiedOrder? }`. The order tool keeps its own proof check (order number plus email), and write tools stay off for visitors.

### Agent-first back office (after the core features)

Every admin and portal screen gets the matching tools for its actions (section 1's recipe), so "move Amber's lead to Quoted" or "build a quote for a 30-foot RV, direct to deck" become a conversation. The screens stay. The agent is another way in, held to the same permissions. Curtis Live (section 7b) is the first of it: quotes and logging.

## 7b. Curtis Live: the Curtis who does the work

The Dashboard task cards open the quote builder, call log, new lead form and My follow-ups directly. Activity shows recent open leads, scoped to the signed-in rep for Sales reps. Only Talk to Curtis requests voice. The support Curtis in the corner stays separate.

The shared admin layout owns the call. Internal navigation leaves a compact call bar with mute, end and return controls. Back and Forward never request microphone access. The Live workspace owns the available viewport while the route loads. A confirmation requires returning to the visible card.

```
/portal/admin/live/  (CurtisLive.tsx)                      server
Talk (hands-free, live words) ─┐
typed message + photos/PDFs  ──┴─POST──▶  /api/admin/curtis/live   (same switch and limits, counted as curtis-live)
  + the work board as the page has it      agentTurnResponse(CURTIS_LIVE): no routing call, every tool the role has,
                                           6 tool rounds, ≥10 calls; today's date and the board in the context;
                                           pictures and PDFs passed to the model (input_image / input_file)
◀── NDJSON: text · tool · work · panel · proposal · done ─┘   work = an item on the board changed (shown at once)
```

- **The work board** (`work.ts`): the quote being built, notes logged and new leads, kept by the page (sessionStorage, fresh after 2 hours like the support chat) and sent with each message. Cleaned on the way in. Nothing on it is trusted for a save: prices are worked out again on the server, and a save goes through `createAdminQuote`.
- **Live layout** starts with the admin menu and Activity closed for this visit. A phone shows open work, tool progress and confirmation cards in place of the transcript. The same voice controls stay mounted. Desktop keeps the conversation alongside open work.
- **Record lookups** in `records.ts` check the matching admin section. `find_customers`, `find_warranties` (registration, claim or transfer) and `find_projects` (website stories, or a named contractor’s open jobs with Quotes access) open one record or a numbered set of matches. Orders, quotes, leads, contractors, applications and products use the same controls. A lookup can browse without an identifier, pick an example or page through results. Only brief references go back with the next turn. The page keeps these panels and the personal follow-up list in memory and leaves them out of session storage.
- **Around the admin** (`admin-tools.ts`, 2026-12-13): `sales_numbers` (Overview's totals, comparisons, channels, products, states and discount codes), `sales_rep_standings`, `find_discounts` and `abandoned_carts`, each for dates as on the date bar (today, month to date, year to date or custom); `update_lead` (stage, claim, release, assign by the rep's name, unassign, called back) and `set_warranty_status` (a registration's Approve, Doesn't qualify with the reason, or back to To review, which also undoes an approval while its certificate email hasn't gone). Each shows only to roles with its page and goes through the page's own server action, which checks the role again (a Sales rep changes only their own and unclaimed leads; only admins assign). Lead and warranty changes are direct writes: back office only, still only when asked (the policy check). Approving a warranty registration is the exception (2026-12-14): it can email the customer their certificate, so it shows its card first, as the photo viewer asks for a second press.
- **The rest of the warranty buttons** (`warranty-tools.ts`, 2026-12-14, "everything warranty-wise can be covered"): `request_warranty_info` (Ask for more: what's missing and a note, emailed to the customer and the installer) and `resend_warranty_info_request` (the same request again), each a card that names who gets the email; `update_warranty_claim` (status and resolution notes: a card when the new status emails the customer, otherwise direct); `update_warranty_transfer` (status and transfer notes, direct); `edit_warranty_details` (a registration's, claim's or transfer's Edit details and a registration's installer, direct, only the fields asked for). They call `requestMoreInfo`, `resendInfoRequest`, `saveClaim`, `saveTransfer`, `saveRegistrationDetails`, `saveInstaller`, `saveClaimDetails` and `saveTransferDetails` with the page's own form fields (the record as it is now, with the asked-for fields changed), so `requirePortalAdmin('warranties')` still runs. Emailing cards refuse View as demo records before they're offered, and are pressed on screen: a spoken or typed yes presses only quote and ticket cards. Sorting photos into Before and After stays in the photo viewer. Not covered yet, on purpose: prices, contractor and portal accounts, site pages, users and roles, scheduled jobs and the order and refund side of Shopify; he offers to open those pages.
- **Refunds and cancelling orders** (`order-tools.ts`, 2026-12-13): `refund_order` (everything still refundable, some items, or a dollar amount) and `cancel_order` (before it ships; refund, restock and email the customer are choices on the card). Admins and Developers with Orders only (the admin has no refund button, so nobody else gains one). Each is worked out from Shopify at that moment (`suggestedRefund`, the payment to return it to), shows a red card with the exact amount, needs a clear ask (`minPolicy` 0.85), and runs only on its button: `confirm_send` and `confirm_ticket` don't take these cards, so a spoken or typed yes can't. Pressing it works the refund out again and stops if the amount changed. The customer is emailed only if the card says so; a refund never changes inventory. Needs the store to grant the site's Shopify app `write_orders` (on 2026-12-13 it had read scopes only, which also means quote checkout's `draftOrderCreate` will hand every checkout to staff until `write_draft_orders` is granted); until then Curtis says so instead of showing a card.
- **Explaining the admin**: `backoffice_help` searches the hand-written guide (`staff/guide.ts`) and every "?" help note on every page (`staff/help-notes.generated.ts`, 700-odd, collected from the pages' `help` props and the sidebar by `scripts/build-help-notes.mjs`, which `npm run dev` and `npm run build` run first). The page the person is on counts first, and "what does this mean" there lists that page's notes.
  - The search is a word match on the server (about 2 ms in production, no AI call), and its answer is about 1,200 tokens. Tool results aren't kept in the conversation: later turns re-send only what was said. In production, an answer that used `backoffice_help` cost a median $0.0007. The notes were about $0.0001 of that; the rest is the prompt and tool list sent twice (once to call the tool, once to answer).
  - A Decisions call to pick the notes first (Gemini Decision 1, the same $0.10 per million input tokens as gpt-6-luna, with no cache discount) would cost about what it saves ($0.00007 for a `route_turn`-sized call) and add 0.3–0.6 s to every question, which hurts most on voice. It was considered and not built (2026-12-13). Revisit only if the word match picks the wrong notes, since that would be a gain in accuracy, not cost.
- **Panel controls** use `set_panel` to emit a visibility change for the admin menu, Activity or work. Closing a panel preserves the draft and leaves confirmation rules in effect.
- **Staff support** shares the regular Curtis tool registry, with Live’s board lookups taking precedence for matching names. Each tool keeps its role and record checks. Any signed-in staff member can file a ticket, list or read their own tickets, add comments and change urgency. Inbox search and status changes still require Support inbox access.
  - A spoken or typed request to report a problem uses `file_ticket`. The card carries the affected page, browser and signed pictures from that message. PDFs stay in Live. On confirmation the shared filing code links the ticket to the Live conversation and returns its number and My tickets link.
  - The ticket button also opens the regular Support form on the work board during a call. It uses the shared ticket draft and attachment tray and works without the AI service.
- **Tools** (`tools.ts`) wrap the admin's own server functions:
  - `find_buyer`: the staff builder's search (customers, contractors, past quotes).
  - `quote`: merges what was heard into the draft and prices it with `priceQuote` (`quote.ts`), at the buyer's price. A read: nothing is saved.
  - `save_quote`: `createAdminQuote`, not emailed. It runs directly for a customer's quote. A contractor's quote shows in their portal as soon as it's saved, so that one keeps its card, which a spoken yes can press too.
  - `send_quote` (card): `createAdminQuote` with `send`, or `resendQuoteLink` for a saved one.
    - The email, the pay link and a Shopify checkout reach the customer only after the person's yes.
    - A saved quote's card is built from the quote as the database has it now, with the rep rule of its page. It may have been edited since the board saw it.
    - One card per quote: a change to the quote, a new save or send card, or the quote being saved or sent cancels the save and send cards still waiting for it (`retireCards`, `cancelWaitingFor`). So an old card can't save an old roof or send an old address, and two cards can't make two quotes.
    - A saved quote isn't sent if its address or total changed after its card was shown.
  - `confirm_send` and `confirm_ticket` require a clear yes to a previously displayed card. The server checks for exactly one unexpired proposal for the person and chat across all card types. Multiple pending cards require pressing the intended button. Each confirmation can only run its own action through `decideAction`. Ticket confirmation takes the type and urgency selected on that same card. Both paths enforce these rules:
    - never a card made in the same message (`proposedThisTurn`): the person must have seen it;
    - never a card whose copy of the quote no longer matches the board;
    - only when the policy check is at least 0.8 sure the latest message approved the action. If unavailable, the original card stays ready for a button press.
  - `log` (direct): a call, note, email, text, visit or meeting about any record, with an optional follow-up day.
    - It's written to `staff_notes`. A quote's note also goes on its history, and a lead's call marks it called (058).
    - Its `scope` checks that the record exists and, for a quote, that a Sales rep may open it.
    - Notes show under Staff notes on the record's page (`StaffNotesPanel`), and under My follow-ups.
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
- **My follow-ups** opens from the Dashboard and offers Done (`finishFollowUpAction`, only the person's own).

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

- **GPT-Live hands off the work** to the same Curtis Live agent that handles typed messages. The checks in section 7b apply to both. A spoken yes to a ticket or quote is a later message.
- **Instructions** (`voice-prompt.ts`) are short (GPT-Live does best that way): hand off every task and every new detail; never make up a price, number, name or result; ask before anything goes to a customer; push back in a sentence when something sounds off (a size, a contradiction, sending without an email, a past date); short spoken turns; never mention tools or AI. His back office's prompt (`prompt.ts`) got the same "speak up" rules and a voice mode: when the context says "By voice", answer in one or two spoken sentences, and check a name or email that sounds misheard.
- **Hand-offs** run one at a time. Each gets the rep's words since the last one (`spokenSince`: a turn that kept growing gives only its new words) as the message, and what Curtis said meanwhile as quoted context. The page waits for a typed message still being answered first. The rep's last words get up to 2 s to finish arriving.
  - Words are never sent twice: a hand-off with nothing new is answered on the page ("nothing new to do"), so a "yes" said before a card existed can't come back later as a fresh yes. Words whose hand-off failed are kept for the next one only when nothing reached the server and the failure may pass (the connection, a 429, a 5xx, a timeout before it started); a refusal, or a failure after the server took the message, lets them go (resending could do the work twice, or never get through). One hand-off carries at most the newest 1,800 characters (the message limit is 2,000).
  - When a hand-off fails, Curtis is given the reason to say (a limit reached, switched off), not just "try again".
  - **A spoken yes must come after the card.** The page notes when each card appeared on screen. Each hand-off sends the cards that were on screen before its words began in `voice.cardsSeen`. A turn counts from where it started, less 1.5 s. Both `confirm_send` and `confirm_ticket` require the matching card to be in that list.
  - Hung up while a hand-off was running: its answer goes in the chat as text.
- **On the page**: the captions are the conversation (no extra bubbles for the hand-off's text, which Curtis says); cards and the board update as usual. A card pressed, or a message typed, while talking is told to Curtis as a quiet note (`session.thinking.append`), so he carries on from it. The voice bar shows what he's doing, the time, Mute and End.
- **Cost and limits** (`voice-session.ts`): $0.05 a minute, billed per second, silence included. One conversation runs up to 20 minutes (`CURTIS_VOICE_SESSION_MINUTES`), one person up to 120 minutes a day (`CURTIS_VOICE_MINUTES_PER_DAY`), everyone up to 1,200 (`CURTIS_VOICE_SITE_MINUTES_PER_DAY`, $60), and 20 starts an hour. It hangs up by itself after a quiet minute (muted or not; two minutes until 2026-12-13), and Curtis is told to wrap up a minute before the limit. Tapping Talk again picks up where it left off: the new call is told the conversation's last lines (up to 12, `cleanRecent` in `voice.ts`) and welcomes them back; the back office keeps the whole conversation and the board either way.
  - The first minute is counted when a conversation starts, so starting is never free even if the page never reports. That includes a start that fails or is ended while connecting: each costs a minute of the day's allowance.
  - The page reports the seconds every 20 s and at the end, one report at a time (the larger of GPT-Live's count and its own clock). The server holds them to the time since the start and adds only what's new since what was counted: the larger of the ticket's `charged` (each answer re-signs the ticket with the new total) and the conversation's own mark (a day-long `rate_limits` bucket), so an old ticket sent again counts nothing, and the daily prune can't reset a conversation's count.
  - Voice minutes are kept apart from the agent's token and cost counts, so a long talk never locks his back office out. Starts and ends are in the audit log as tool `voice`. Since 2026-12-13 an end row reads `ended <id>: <reason>, <counted> s, used <seconds> s`: counted is what went against the limits (never under the first minute), used is how long it really ran, and its `cost_usd` is for the used seconds (what GPT-Live bills). Before that, the row had only the counted seconds and their cost, which made every short conversation look like a full minute ($0.05); the usage page works their real length out from the start and end rows instead.
  - Each conversation is held to what was left when it started; two tabs at once can each use that (staff only; bounded by 20 starts an hour).
- **Usage page** (developers only, Admin › AI review › Curtis Live usage, `src/app/portal/admin/ai/live/page.tsx`, numbers from `src/lib/agent/live/usage.ts`): the last 24 hours, 7 or 30 days. Estimated cost (AI answers from `ai_messages.cost_usd`, quick decisions and voice from `agent_audit.cost_usd`) and a month at that rate; voice minutes as really talked (and, apart, as counted against the limits) and conversations (each `voice` start and end row joined by its id; one with no end shows as "still on, or never reported"), how each ended; conversations, messages, answer time (median and slowest 10%), first words, failures and timeouts, tokens and cache share; each tool's calls, success and time; cards shown and confirmed (quotes sent, tickets filed); models; limits hit; the voice limits and today's site minutes. Per day (store time) and per person. It only reads.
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
  - staff tool parity, ticket filing with only Support access, screenshots, edits and cancellation, plus early and ambiguous spoken confirmations;
  - reopening a conversation.
- Live talk (`tests/agent/live-dictation.test.mjs`) covers the token route and the hands-free segmenting.
- Contractors' Curtis (`tests/agent/curtis-portal.test.mjs`) covers each role's lookups, a sales rep's scoping and another company's records, the portal guide, the request card (only the account, only the portal's confirm route), staff named in a View as, the portal switch's wording, keeping his chats out of the Support page's older chat, the retired older agent (410), and a cut-off card's portal wording.
