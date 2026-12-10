// Load hook: compiles the repo's .tsx files (JSX) with TypeScript's own transpiler, which Node's
// built-in type stripping can't do. Only files under src/ that a test imports (the brand studio's
// designs, src/lib/brand-studio/templates.tsx) go through it; .ts files keep Node's own handling.
import ts from 'typescript'

export async function load(url, context, next) {
  if (!url.startsWith('file:') || !url.endsWith('.tsx')) return next(url, context)
  const { source } = await next(url, { ...context, format: 'module' })
  const { outputText } = ts.transpileModule(String(source), {
    fileName: new URL(url).pathname,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  })
  return { format: 'module', source: outputText, shortCircuit: true }
}
