// A small JS/TS tokenizer. It is not a parser: it only needs to tell code apart from
// comments, strings, template literals, regexes and JSX text so imports can be read reliably.

const REGEX_AFTER = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await'])
const ID_START = /[A-Za-z_$\u0080-\uffff]/
const ID_PART = /[\w$\u0080-\uffff]/
const JSX_NAME = /[\w$.:\-\u0080-\uffff]/
const WS = /\s/

/**
 * Split source into tokens: { t: 'id' | 'str' | 'tpl' | 'num' | 're' | 'jsx' | 'p', v }.
 * With jsx on (.js .jsx .tsx), JSX elements are read as markup: their text is skipped and
 * only the code inside `{...}` and quoted attribute values becomes tokens.
 */
export function tokenize(src, { jsx = true } = {}) {
  const tokens = []
  const n = src.length
  let i = src.startsWith('#!') ? (src.indexOf('\n') === -1 ? n : src.indexOf('\n')) : 0

  const last = () => tokens[tokens.length - 1]
  // True where an expression may start, so `/` is a regex and `<` may open JSX.
  const exprStart = () => {
    const t = last()
    if (!t) return true
    if (t.t === 'id') return REGEX_AFTER.has(t.v)
    if (t.t === 'p') return t.v !== ')' && t.v !== ']'
    return false
  }
  const skipWs = () => { while (i < n && WS.test(src[i])) i++ }

  // A quoted string. JSX attribute strings may span lines; code strings may not.
  const readString = (multiline) => {
    const q = src[i]
    let j = i + 1
    let v = ''
    while (j < n && src[j] !== q && (multiline || src[j] !== '\n')) {
      if (src[j] === '\\' && !multiline) { v += src[j + 1] ?? ''; j += 2 } else v += src[j++]
    }
    if (src[j] !== q) return false
    tokens.push({ t: 'str', v })
    i = j + 1
    return true
  }

  const readTemplate = () => {
    i++ // opening backtick
    let text = ''
    let dynamic = false
    while (i < n) {
      const c = src[i]
      if (c === '\\') { text += src[i + 1] ?? ''; i += 2; continue }
      if (c === '`') { i++; break }
      if (c === '$' && src[i + 1] === '{') { i += 2; dynamic = true; code(true); continue }
      text += c
      i++
    }
    tokens.push({ t: 'tpl', v: text, dynamic })
  }

  // Places where a `<` turned out not to open JSX. The answer depends only on the place, and
  // without it nested broken markup is read again from every level: 2^depth times.
  const notJsx = new Set()
  const element = () => {
    const at = i
    if (notJsx.has(at)) return false
    if (readElement()) return true
    notJsx.add(at)
    return false
  }

  // One JSX element from `<`. Returns false when this is not JSX (a generic such as
  // `<T,>(x) =>`, or no closing tag before the end of the file); the caller then rolls back.
  const readElement = () => {
    i++ // <
    let name = ''
    if (src[i] !== '>') {
      if (!ID_START.test(src[i] ?? '')) return false
      while (i < n && JSX_NAME.test(src[i])) name += src[i++]
      skipWs()
      if (src[i] === ',') return false // <T,>
      if (/^extends\s/.test(src.slice(i, i + 8)) && !/^extends\s*=/.test(src.slice(i, i + 12))) return false
      // Attributes
      for (;;) {
        skipWs()
        if (i >= n) return false
        if (src[i] === '/' && src[i + 1] === '>') { i += 2; return true }
        if (src[i] === '>') { i++; break }
        if (src[i] === '{') { i++; if (!code(true)) return false; continue }
        if (!ID_START.test(src[i])) return false
        while (i < n && JSX_NAME.test(src[i])) i++
        skipWs()
        if (src[i] !== '=') continue
        i++
        skipWs()
        if (src[i] === '"' || src[i] === "'") { if (!readString(true)) return false } else if (src[i] === '{') { i++; if (!code(true)) return false } else if (src[i] === '<') { if (!element()) return false } else return false
      }
    } else i++
    // Children: text is skipped, `{...}` is code, `<` opens a child or the closing tag.
    for (;;) {
      while (i < n && src[i] !== '<' && src[i] !== '{') i++
      if (i >= n) return false
      if (src[i] === '{') { i++; if (!code(true)) return false; continue }
      let j = i + 1
      while (j < n && WS.test(src[j])) j++
      if (src[j] === '/') {
        j++
        let close = ''
        while (j < n && src[j] !== '>') { if (!WS.test(src[j])) close += src[j]; j++ }
        if (close !== name) return false
        i = j + 1
        return true
      }
      if (!element()) return false
    }
  }

  const tryJsx = () => {
    const at = i
    const len = tokens.length
    if (element()) { tokens.push({ t: 'jsx' }); return true }
    i = at
    tokens.length = len
    return false
  }

  // Code until the end, or until the `}` that closes an enclosing `${` or JSX `{`.
  function code(untilBrace) {
    let depth = 0
    while (i < n) {
      const c = src[i]
      if (WS.test(c)) { i++; continue }
      if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e === -1 ? n : e; continue }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e === -1 ? n : e + 2; continue }
      if (c === '"' || c === "'") {
        // Not closed on its line: treat the quote as punctuation so damage stays on one line.
        if (!readString(false)) { tokens.push({ t: 'p', v: c }); i++ }
        continue
      }
      if (c === '`') { readTemplate(); continue }
      if (c === '<' && jsx && (src[i + 1] === '>' || ID_START.test(src[i + 1] ?? '')) && exprStart() && tryJsx()) continue
      if (c === '/' && exprStart()) {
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
      if (c === '{') depth++
      if (c === '}') {
        if (depth === 0 && untilBrace) { i++; return true }
        depth--
      }
      if (c === '.' && src[i + 1] === '.' && src[i + 2] === '.') { tokens.push({ t: 'p', v: '...' }); i += 3; continue }
      tokens.push({ t: 'p', v: c })
      i++
    }
    return !untilBrace
  }

  code(false)
  return tokens
}

const literal = (tok) => tok && (tok.t === 'str' || (tok.t === 'tpl' && !tok.dynamic)) ? tok.v : null
const DIRECTIVE_END = new Set([';', '}'])

/**
 * Read imports from source. Returns { imports, ids, strings, directives } where each import is
 * { spec, kind: 'import' | 'export' | 'side-effect' | 'dynamic' | 'require', typeOnly, names }.
 * `names` lists imported binding names (not type-only ones); '*' marks a namespace import.
 * `directives` holds string directives such as 'use server', at the top of the file or of a function body.
 */
export function findImports(src, options) {
  const toks = tokenize(src, options)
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
  const directives = new Set()
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k]
    if (tok.t === 'id') ids.add(tok.v)
    else if (tok.t === 'str') {
      strings.add(tok.v)
      // A directive: a lone string statement first in the file (after other directives)
      // or first in a function body, `) {` or `=> {`.
      const next = toks[k + 1]
      const ends = !next || (next.t === 'p' ? DIRECTIVE_END.has(next.v) : next.t !== 'tpl')
      let p = k - 1
      while (p >= 0 && (toks[p].t === 'str' || isP(p, ';'))) p--
      const top = p < 0
      const body = isP(k - 1, '{') && (isP(k - 2, ')') || (isP(k - 2, '>') && isP(k - 3, '=')))
      if (ends && (top || body)) directives.add(tok.v)
    }
  }
  return { imports, ids, strings, directives }
}
