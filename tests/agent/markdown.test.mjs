// Links in the assistants' answers (src/components/assistant/markdown.ts): a site link opens in the
// admin, another site opens in a new tab, and nothing that browsers read as another site
// ("//host", "/\host") passes as a site link. Answers can repeat text planted in a record.
import test from 'node:test'
import assert from 'node:assert/strict'

const { markdownToHtml } = await import('@/components/assistant/markdown')

test('a site link stays a site link; another site opens in a new tab', () => {
  assert.match(markdownToHtml('[Open the order](/portal/admin/orders/123/)'), /<a href="\/portal\/admin\/orders\/123\/" class=/)
  assert.match(markdownToHtml('[Docs](https://example.com/x)'), /href="https:\/\/example\.com\/x" target="_blank" rel="noopener noreferrer"/)
})

test('"//host" and "/\\host" are not links at all', () => {
  for (const evil of ['//evil.example/login', '/\\evil.example/login', '/portal\\..\\evil']) {
    const html = markdownToHtml(`[Open the order](${evil})`)
    assert.doesNotMatch(html, /<a /, `${evil} must not become a link`)
  }
})
