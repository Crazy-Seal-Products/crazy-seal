// next/navigation in tests: redirect() and notFound() throw, as they do in Next.js, with the target
// on the error for the test to read.
export function redirect(url) {
  throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}`, redirectTo: url })
}
export function notFound() {
  throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_NOT_FOUND' })
}
export function permanentRedirect(url) {
  redirect(url)
}

// Rendering client controls to static HTML needs a URL but never navigates.
export function useRouter() {
  return {}
}
export function useSearchParams() {
  return new URLSearchParams()
}
