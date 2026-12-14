import { PAGE_SIZE, RECORD_SECTIONS, WARRANTY_TYPES, type LiveLookupItem, type WarrantyType } from './work'
import type { ToolContext } from '../types'

const subjects = Object.values(RECORD_SECTIONS)
type Section = (typeof subjects)[number]
const singular = (s: Section) => s === 'warranties' ? 'warranty' : s.slice(0, -1)
const names = new Map<string, Section>(subjects.flatMap((s) => [[s, s], [singular(s), s]] as const))
names.set('dealer', 'contractors')
names.set('dealers', 'contractors')
for (const type of WARRANTY_TYPES) {
  names.set(type, 'warranties')
  names.set(type + 's', 'warranties')
}

function subject(text: string) {
  const words: string[] = text.toLowerCase().match(/[a-z]+/g) ?? []
  const sections = new Set(words.map((w) => names.get(w)).filter((s) => s !== undefined))
  if (sections.size !== 1) return
  const section = [...sections][0]
  const types = WARRANTY_TYPES.filter((t) => words.includes(t) || words.includes(t + 's'))
  return { section, type: types.length === 1 ? types[0] : undefined }
}

type Request = { section: Section; input: Record<string, unknown>; label: string }
function example(section: Section, type?: WarrantyType): Request {
  return { section, input: { mode: 'any', ...(type ? { type } : {}) }, label: type ?? singular(section) }
}

// A small set of unambiguous read-only commands. Use the ordinary, audited tool
// registry for these too. Leave complex requests and all writes to the agent.
export function browseRequest(ctx: ToolContext): Request | undefined {
  if (!ctx.live || ctx.live.files.length) return
  const text = ctx.turns.at(-1)?.content.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() ?? ''
  const command = text.replace(/^(?:(?:hey |okay |ok |curtis |please |just |can you |could you |would you ))+/, '').replace(/ please$/, '')
  const lists = [...ctx.live.work].reverse().filter((w): w is LiveLookupItem & { closed?: boolean } => 'rows' in w && w.kind !== 'followups')
  const paging = command.match(/^(?:show (?:me )?)?(?:(next|previous) page|page (\d+)(?: of the ([a-z]+) results)?)$/)
  if (paging) {
    const list = lists.find((w) => !w.closed && w.browse && w.kind !== 'followups' && (!paging[3] || RECORD_SECTIONS[w.kind] === paging[3]))
    if (!list?.browse || list.kind === 'followups') return
    const { total, ...filters } = list.browse
    const page = paging[2] ? Number(paging[2]) : filters.page + (paging[1] === 'next' ? 1 : -1)
    if (page < 1 || page > Math.ceil(total / PAGE_SIZE)) return
    const section = RECORD_SECTIONS[list.kind]
    return { section, input: { ...filters, page, contractor_id: list.contractorId }, label: singular(section) }
  }
  const action = command.match(/^(?:show(?: me)?|bring up|pull up|open|browse|list|scan|pick|give me|get me|find(?: me)?) (.+)$/)?.[1]
  if (!action) return
  const noun = action.replace(/^(?:all (?:the )?|the )/, '')
  if (names.has(noun) && noun.endsWith('s')) {
    const target = subject(noun)!
    return { section: target.section, input: { type: target.type }, label: target.type ?? singular(target.section) }
  }
  const any = action.replace(/ (?:(?:i dont|it doesnt|i do not) )+(?:care|matter)(?: (?:right )?now)?$/, '')
    .match(/^(?:any(?: one)?|(?:a |one )?(?:random|sample|example)(?: of (?:a |an )?)?)(?: (?:warranty )?([a-z]+))?(?: record)?$/)
  if (!any) return
  if (any[1] && !['one', 'record'].includes(any[1])) {
    const target = subject(any[1])
    return target ? example(target.section, target.type) : undefined
  }
  // "Any one" continues the last topic even if the previous reply asked for an ID.
  const previous = ctx.turns.slice(0, -1).findLast((t) => t.role === 'user')
  const topic = subject(previous?.content ?? '')
  const board = lists.find((w) => !w.closed)
  if (board && board.kind !== 'followups' && (!topic || RECORD_SECTIONS[board.kind] === topic.section)) {
    const section = RECORD_SECTIONS[board.kind]
    const request = example(section, topic?.type ?? board.browse?.type ?? (board.rows.length === 1 ? board.rows[0].type : undefined))
    const { status, from, to, query } = board.browse ?? {}
    return { ...request, input: { ...request.input, status, from, to, query, contractor_id: board.contractorId } }
  }
  const target = topic ?? subject(ctx.page.path)
  if (target) return example(target.section, target.type)
}
