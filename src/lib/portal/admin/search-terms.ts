// Columns are fixed in the source definitions. Quote the entire PostgREST value,
// including commas/parentheses, and escape LIKE wildcards separately.
export function searchTerms({ table, columns }: { table: string; columns: string[] }, query: string): string {
  const term = query.replace(/^#/, '')
  const digits = /^[+()\d .-]+$/.test(term) ? term.replace(/\D/g, '') : ''
  const literal = term.replace(/[\\%_*]/g, (c) => '\\' + c).replaceAll(' ', '%')
  const matches = columns.map((column) => {
    if (column.includes('phone') && digits.length >= 7 && digits.length <= 16) {
      // Only digits enter the expression. A US country code may be absent.
      const number = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
      return `${column}.match."${[...number].join('[^0-9]*')}"`
    }
    return `${column}.ilike.${JSON.stringify('%' + literal + '%')}`
  })
  if (table.startsWith('shopify_') && /^\d{1,24}$/.test(term)) matches.push(`legacy_resource_id.eq.${term}`)
  if (table === 'contractors' && term.includes(' ')) {
    const split = term.lastIndexOf(' ')
    const first = JSON.stringify(term.slice(0, split))
    const last = JSON.stringify(term.slice(split + 1))
    matches.push(`and(or(first_name.ilike.${first},goes_by.ilike.${first}),last_name.ilike.${last})`)
  }
  return matches.join(',')
}
