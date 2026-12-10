// Runs docs/pricing/engine-check.mjs (the quote engine against the 2027 price list, worked by hand) as part of
// npm test, so its checks (the Crazy Patch line's wording, Gray and Tan, the freight boundaries) can't be skipped.
// It stays runnable on its own too: npm run pricing:check.
await import('../../docs/pricing/engine-check.mjs')
