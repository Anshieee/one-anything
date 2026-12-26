// A small JS/TS tokenizer. It is not a parser: it only needs to tell code apart from
// comments, strings, template literals and regexes so imports can be read reliably.

const REGEX_AFTER = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await'])
const ID_START = /[A-Za-z_$\u0080-\uffff]/
const ID_PART = /[\w$\u0080-\uffff]/

/** Split source into tokens: { t: 'id' | 'str' | 'tpl' | 'num' | 'p', v }. */
export function tokenize(src) {
  const tokens = []
  const braces = [] // true marks a `${` opened inside a template literal
  let i = 0
  const n = src.length
  if (src.startsWith('#!')) i = src.indexOf('\n') === -1 ? n : src.indexOf('\n')

  const prevAllowsRegex = () => {
    const last = tokens[tokens.length - 1]
    if (!last) return true
    if (last.t === 'id') return REGEX_AFTER.has(last.v)
    if (last.t === 'p') return !/^[)\]]$/.test(last.v)
    return false
  }

  // Reads a template body from i (just after ` or }), until ` or ${.
  const readTemplate = () => {
    let text = ''
    while (i < n) {
      const c = src[i]
      if (c === '\\') { text += src[i + 1] ?? ''; i += 2; continue }
      if (c === '`') { i++; return { text, open: false } }
      if (c === '$' && src[i + 1] === '{') { i += 2; return { text, open: true } }
      text += c
      i++
    }
    return { text, open: false }
  }

  while (i < n) {
    const c = src[i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue }
    if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e === -1 ? n : e; continue }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e === -1 ? n : e + 2; continue }
    if (c === '"' || c === "'") {
      // A string cannot span lines. If it is not closed on its line (JSX text such as
      // "Don't"), treat the quote as punctuation so the damage stays on one line.
      let j = i + 1
      let v = ''
      while (j < n && src[j] !== c && src[j] !== '\n') {
        if (src[j] === '\\') { v += src[j + 1] ?? ''; j += 2 } else v += src[j++]
      }
      if (src[j] === c) { tokens.push({ t: 'str', v }); i = j + 1 } else { tokens.push({ t: 'p', v: c }); i++ }
      continue
    }
    if (c === '`') {
      i++
      const { text, open } = readTemplate()
      tokens.push({ t: 'tpl', v: text, dynamic: open })
      if (open) braces.push(true)
      continue
    }
    if (c === '/' && prevAllowsRegex()) {
      // Regex literal, one line only; fall back to punctuation if it does not close.
      let j = i + 1
      let inClass = false
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === '[') inClass = true
        else if (src[j] === ']') inClass = false
        else if (src[j] === '/' && !inClass) break
        j++
      }
      if (src[j] === '/') {
        j++
        while (j < n && ID_PART.test(src[j])) j++
        tokens.push({ t: 're', v: src.slice(i, j) })
        i = j
      } else { tokens.push({ t: 'p', v: '/' }); i++ }
      continue
    }
    if (ID_START.test(c)) {
      let j = i + 1
      while (j < n && ID_PART.test(src[j])) j++
      tokens.push({ t: 'id', v: src.slice(i, j) })
      i = j
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i + 1
      while (j < n && /[\w.]/.test(src[j])) j++
      tokens.push({ t: 'num', v: src.slice(i, j) })
      i = j
      continue
    }
    if (c === '{') { braces.push(false); tokens.push({ t: 'p', v: c }); i++; continue }
    if (c === '}') {
      if (braces.pop()) {
        // End of a `${...}` expression: continue the template literal.
        i++
        const { open } = readTemplate()
        tokens.push({ t: 'tpl', v: '', dynamic: true, tail: true })
        if (open) braces.push(true)
        continue
      }
      tokens.push({ t: 'p', v: c }); i++
      continue
    }
    if (c === '.' && src[i + 1] === '.' && src[i + 2] === '.') { tokens.push({ t: 'p', v: '...' }); i += 3; continue }
    tokens.push({ t: 'p', v: c })
    i++
  }
  return tokens
}

const literal = (tok) => tok && (tok.t === 'str' || (tok.t === 'tpl' && !tok.dynamic)) ? tok.v : null

/**
 * Read imports from source. Returns { imports, ids, strings } where each import is
 * { spec, kind: 'import' | 'export' | 'side-effect' | 'dynamic' | 'require', typeOnly, names }.
 * `names` lists imported binding names (not type-only ones); '*' marks a namespace import.
 */
export function findImports(src) {
  const toks = tokenize(src)
  const imports = []
  const at = (k) => toks[k]
  const isP = (k, v) => toks[k]?.t === 'p' && toks[k].v === v
  const isId = (k, v) => toks[k]?.t === 'id' && toks[k].v === v
  const afterDot = (k) => isP(k - 1, '.') && !isP(k - 2, '.')

  // Collect names in `{ a, type B, c as d }` from index k (at `{`); returns [names, index after `}`].
  const readBraces = (k) => {
    const names = []
    let j = k + 1
    let expectName = true
    while (j < toks.length && !isP(j, '}')) {
      const tok = at(j)
      if (isP(j, ',')) expectName = true
      else if (expectName && tok.t === 'id') {
        if (tok.v === 'type' && at(j + 1)?.t === 'id' && !isId(j + 1, 'as')) { j += 2; expectName = false; continue }
        names.push(tok.v)
        expectName = false
      }
      j++
    }
    return [names, j + 1]
  }

  for (let k = 0; k < toks.length; k++) {
    const tok = at(k)
    if (tok.t !== 'id' || afterDot(k)) continue

    if (tok.v === 'require' && isP(k + 1, '(') && literal(at(k + 2)) !== null && isP(k + 3, ')')) {
      imports.push({ spec: literal(at(k + 2)), kind: 'require', typeOnly: false, names: [] })
      continue
    }
    if (tok.v === 'import') {
      if (isP(k + 1, '.')) continue // import.meta
      if (isP(k + 1, '(')) {
        const spec = literal(at(k + 2))
        if (spec !== null) imports.push({ spec, kind: 'dynamic', typeOnly: false, names: [] })
        continue
      }
      if (at(k + 1)?.t === 'str') {
        imports.push({ spec: at(k + 1).v, kind: 'side-effect', typeOnly: false, names: [] })
        continue
      }
      let j = k + 1
      let typeOnly = false
      if (isId(j, 'type') && !isId(j + 1, 'from') && !isP(j + 1, ',')) { typeOnly = true; j++ }
      const names = []
      // import x = require('y') (TypeScript) is picked up by the require rule.
      while (j < toks.length && j < k + 200) {
        if (isP(j, '{')) { const [ns, next] = readBraces(j); names.push(...ns); j = next; continue }
        if (isP(j, '*')) { names.push('*'); j += 3; continue } // * as ns
        if (isId(j, 'from') && literal(at(j + 1)) !== null) {
          imports.push({ spec: literal(at(j + 1)), kind: 'import', typeOnly, names: typeOnly ? [] : names })
          k = j + 1
          break
        }
        if (at(j)?.t === 'id' && !isId(j, 'from')) names.push('default')
        else if (!isP(j, ',')) break
        j++
      }
      continue
    }
    if (tok.v === 'export') {
      let j = k + 1
      let typeOnly = false
      if (isId(j, 'type') && (isP(j + 1, '{') || isP(j + 1, '*'))) { typeOnly = true; j++ }
      if (isP(j, '{')) j = readBraces(j)[1]
      else if (isP(j, '*')) { j++; if (isId(j, 'as')) j += 2 }
      else continue
      if (isId(j, 'from') && literal(at(j + 1)) !== null) {
        imports.push({ spec: literal(at(j + 1)), kind: 'export', typeOnly, names: [] })
        k = j + 1
      }
    }
  }

  const ids = new Set()
  const strings = new Set()
  for (const tok of toks) {
    if (tok.t === 'id') ids.add(tok.v)
    else if (tok.t === 'str') strings.add(tok.v)
  }
  return { imports, ids, strings }
}
