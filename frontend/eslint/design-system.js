import { readFileSync } from 'node:fs'

const themeFile = new URL('../src/ui.css', import.meta.url)

// The root is the browser's 16px, so one Tailwind spacing step is 0.25rem = 4px. Radius follows --radius: 0.625rem in ui.css.
const ROOT_PX = 16
const SPACING_STEP_PX = ROOT_PX / 4
const RADIUS_TOKENS = { sm: 6, md: 8, lg: 10, xl: 14, '2xl': 16, '3xl': 24 }
// Tailwind's default type, line-height, tracking and breakpoint scales (ADR 0002: only these steps).
const FONT_SIZES = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30, '4xl': 36 }
const LEADINGS = { none: 1, tight: 1.25, snug: 1.375, normal: 1.5, relaxed: 1.625, loose: 2 }
const TRACKINGS = { tighter: -0.05, tight: -0.025, normal: 0, wide: 0.025, wider: 0.05, widest: 0.1 }
const BREAKPOINTS = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 }
const nearest = (scale, value) => Object.entries(scale).sort((a, b) => Math.abs(a[1] - value) - Math.abs(b[1] - value))[0][0]

const REPLACEMENTS = {
  button: '@/components/ui/button의 Button',
  input: '@/components/ui/input의 Input',
  select: '@/components/ui/native-select의 NativeSelect',
  textarea: '@/components/ui/textarea의 Textarea',
  table: 'shadcn Table(`npx -y shadcn@3.5.0 add table`로 추가한 뒤 @/components/ui/table의 Table)',
  dialog: '@/components/ui/dialog의 Dialog',
}
const INPUT_TYPE_REPLACEMENTS = {
  checkbox: 'shadcn Checkbox(`npx -y shadcn@3.5.0 add checkbox`로 추가한 뒤 @/components/ui/checkbox의 Checkbox)',
  radio: 'shadcn RadioGroup(`npx -y shadcn@3.5.0 add radio-group`로 추가한 뒤 @/components/ui/radio-group의 RadioGroup)',
}

const COLOR_PREFIXES = new Set(['bg', 'text', 'border', 'border-x', 'border-y', 'border-t', 'border-r', 'border-b', 'border-l', 'border-s', 'border-e',
  'ring', 'ring-offset', 'outline', 'fill', 'stroke', 'shadow', 'inset-shadow', 'drop-shadow', 'from', 'via', 'to', 'accent', 'caret', 'decoration', 'divide', 'placeholder'])
const SPACING_PREFIXES = new Set(['p', 'px', 'py', 'pt', 'pr', 'pb', 'pl', 'ps', 'pe', 'm', 'mx', 'my', 'mt', 'mr', 'mb', 'ml', 'ms', 'me',
  'gap', 'gap-x', 'gap-y', 'space-x', 'space-y', 'inset', 'inset-x', 'inset-y', 'top', 'right', 'bottom', 'left', 'start', 'end',
  'translate-x', 'translate-y', 'scroll-m', 'scroll-mx', 'scroll-my', 'scroll-mt', 'scroll-mb', 'scroll-p', 'scroll-px', 'scroll-py', 'scroll-pt', 'scroll-pb'])
const RADIUS_PREFIXES = new Set(['rounded', 'rounded-t', 'rounded-r', 'rounded-b', 'rounded-l', 'rounded-s', 'rounded-e',
  'rounded-tl', 'rounded-tr', 'rounded-br', 'rounded-bl', 'rounded-ss', 'rounded-se', 'rounded-ee', 'rounded-es'])

const COLOR_IN_TEXT = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\([^)]*\)/g
const COLOR_VALUE = /^(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(.*\))$/
const LENGTH_VALUE = /^(-?)([\d.]+)(px|rem|em)$/

function loadThemeColors() {
  const css = readFileSync(themeFile, 'utf8')
  const themes = [...css.matchAll(/^(?::root|\.dark)\s*\{([^}]*)\}/gm)].map(([, body]) => body).join('\n')
  // Opaque values only: a translucent token such as the dark --border (#ffffff1a) would otherwise match plain white.
  return [...themes.matchAll(/--([\w-]+):\s*(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\s*;/g)].map(([, name, hex]) => ({ name, rgb: toRgb(hex) }))
}
let themeColors
const theme = () => (themeColors ??= loadThemeColors())

function toRgb(hex) {
  let h = hex.slice(1).toLowerCase()
  if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('')
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
}

const ADD_TOKEN = '같은 색이 꼭 필요하면 src/ui.css의 :root·.dark와 @theme inline에 토큰을 추가하세요.'
function suggestColor(value, prefix) {
  const use = name => (prefix ? `${prefix}-${name}` : `text-${name}, bg-${name} 같은 클래스`)
  if (!value.startsWith('#')) return `ui.css 토큰을 쓰세요(예: ${use('primary')}). ${ADD_TOKEN}`
  const rgb = toRgb(value)
  const [best] = theme().map(t => ({ ...t, d: Math.hypot(...t.rgb.map((c, i) => c - rgb[i])) })).sort((a, b) => a.d - b.d)
  if (best.d === 0) return `${use(best.name)}를 쓰세요(토큰 --${best.name}).`
  return `ui.css 토큰을 쓰세요. 가장 가까운 것은 ${use(best.name)}(--${best.name})입니다. ${ADD_TOKEN}`
}

function suggestLength(prefix, sign, px) {
  if (RADIUS_PREFIXES.has(prefix)) {
    const [name] = Object.entries(RADIUS_TOKENS).sort((a, b) => Math.abs(a[1] - px) - Math.abs(b[1] - px))[0]
    return `${prefix}-${name}를 쓰세요(radius 토큰 --radius-${name}).`
  }
  const step = Math.round((px / SPACING_STEP_PX) * 2) / 2
  return `${sign}${prefix}-${step}를 쓰세요(spacing 1단계 = ${SPACING_STEP_PX}px).`
}

// Splits a class token into its variant chain and utility, ignoring colons inside brackets (e.g. `max-[700px]:p-[3px]`).
function utilityOf(token) {
  let depth = 0, cut = -1
  for (let i = 0; i < token.length; i++) {
    const c = token[i]
    if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (c === ':' && depth === 0) cut = i
  }
  return token.slice(cut + 1).replace(/^!|!$/g, '')
}

function arbitraryProblem(token) {
  const breakpoint = /(?:^|:)(max|min)-\[([\d.]+)(px|rem|em)\]:/.exec(token)
  if (breakpoint) {
    const px = Number(breakpoint[2]) * (breakpoint[3] === 'px' ? 1 : ROOT_PX)
    const name = nearest(BREAKPOINTS, px)
    return { kind: 'breakpoint', replacement: `${breakpoint[1] === 'max' ? `max-${name}:` : `${name}:`}를 쓰세요(Tailwind 기본 브레이크포인트 ${name} = ${BREAKPOINTS[name]}px).` }
  }
  const utility = utilityOf(token)
  const m = /^(-?)([a-z]+(?:-[a-z]+)*)-\[(.+)\]$/.exec(utility)
  if (!m) return null
  const [, sign, prefix, raw] = m
  const value = raw.replace(/^(?:color|length):/, '')
  if (value.includes('var(--')) return null
  if (COLOR_PREFIXES.has(prefix) && COLOR_VALUE.test(value)) return { kind: 'color', replacement: suggestColor(value, prefix) }
  const len = LENGTH_VALUE.exec(value)
  if (len && prefix === 'text') {
    const name = nearest(FONT_SIZES, Number(len[2]) * (len[3] === 'px' ? 1 : ROOT_PX))
    return { kind: 'font-size', replacement: `text-${name}를 쓰세요(${FONT_SIZES[name]}px).` }
  }
  if (prefix === 'leading' && /^[\d.]+(px|rem|em)?$/.test(value)) {
    const ratio = len ? (Number(len[2]) * (len[3] === 'px' ? 1 : ROOT_PX)) / ROOT_PX : Number(value)
    return { kind: 'line-height', replacement: `leading-${nearest(LEADINGS, ratio)}를 쓰세요.` }
  }
  if (prefix === 'tracking' && /^-?[\d.]+(px|em)$/.test(value)) {
    const em = value.endsWith('em') ? parseFloat(value) : parseFloat(value) / ROOT_PX
    return { kind: 'letter-spacing', replacement: `tracking-${nearest(TRACKINGS, em)}를 쓰세요.` }
  }
  if (len && (SPACING_PREFIXES.has(prefix) || RADIUS_PREFIXES.has(prefix))) {
    const px = Number(len[2]) * (len[3] === 'px' ? 1 : ROOT_PX)
    return { kind: RADIUS_PREFIXES.has(prefix) ? 'radius' : 'spacing', replacement: suggestLength(prefix, sign || len[1], px) }
  }
  return null
}

function eachString(context, visit) {
  return {
    Literal(node) { if (typeof node.value === 'string') visit(node, node.value) },
    TemplateElement(node) { visit(node, node.value.cooked ?? node.value.raw) },
  }
}

const noRawElement = {
  meta: { type: 'problem', docs: { description: 'Use the shadcn/ui components in src/components/ui instead of native form, table and dialog elements.' },
    messages: { raw: '<{{element}}> 대신 {{replacement}}를 쓰세요.' }, schema: [] },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || !(node.name.name in REPLACEMENTS)) return
        const element = node.name.name
        const type = node.attributes.find(a => a.type === 'JSXAttribute' && a.name.name === 'type' && a.value?.type === 'Literal')?.value.value
        const replacement = (element === 'input' && INPUT_TYPE_REPLACEMENTS[type]) || REPLACEMENTS[element]
        context.report({ node, messageId: 'raw', data: { element: type && element === 'input' ? `input type="${type}"` : element, replacement } })
      },
    }
  },
}

const noInlineStyle = {
  meta: { type: 'problem', docs: { description: 'Style through Tailwind classes backed by ui.css tokens, not the style prop.' },
    messages: { style: 'style 속성 대신 ui.css 토큰을 쓰는 Tailwind 클래스(bg-primary, text-muted-foreground, p-4, rounded-lg 등)를 쓰세요.' }, schema: [] },
  create(context) {
    return { JSXAttribute(node) { if (node.name.name === 'style') context.report({ node, messageId: 'style' }) } }
  },
}

const noArbitraryValue = {
  meta: { type: 'problem', docs: { description: 'No hard-coded color, spacing or radius in Tailwind arbitrary values.' },
    messages: { arbitrary: '{{token}}: 하드코딩된 {{kind}}입니다. 대신 {{replacement}}' }, schema: [] },
  create(context) {
    const kinds = { color: '색', spacing: '간격', radius: 'radius', 'font-size': '글자 크기', 'line-height': '줄 높이', 'letter-spacing': '자간', breakpoint: '브레이크포인트' }
    return eachString(context, (node, text) => {
      for (const token of text.split(/\s+/)) {
        const problem = token.includes('[') && arbitraryProblem(token)
        if (problem) context.report({ node, messageId: 'arbitrary', data: { token, kind: kinds[problem.kind], replacement: problem.replacement } })
      }
    })
  },
}

const noColorLiteral = {
  meta: { type: 'problem', docs: { description: 'Colors are defined only in src/ui.css.' },
    messages: { color: '{{color}}: 색은 src/ui.css에서만 정의합니다. 대신 {{replacement}}' }, schema: [] },
  create(context) {
    return eachString(context, (node, text) => {
      const rest = text.split(/(\s+)/).map(token => (token.includes('[') && arbitraryProblem(token) ? ' ' : token)).join('')
      for (const [color] of rest.matchAll(COLOR_IN_TEXT)) context.report({ node, messageId: 'color', data: { color, replacement: suggestColor(color, '') } })
    })
  },
}

const EXCEPTION = /--\s*\S.*\(expires (\d{4}-\d{2}-\d{2}), approved-by [^)\s]+\)\s*$/
const exceptionFormat = {
  meta: { type: 'problem', docs: { description: 'A design-system exception needs a reason, an expiry date and the approving human.' },
    messages: {
      format: 'design-system 규칙 예외에는 "-- <이유> (expires YYYY-MM-DD, approved-by <이름>)"가 필요합니다.',
      expired: '이 design-system 예외는 {{date}}에 만료되었습니다. 코드를 고치거나 사람의 승인을 받아 날짜를 갱신하세요.',
    }, schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const text = comment.value.trim()
          if (!/^eslint-disable/.test(text) || !text.includes('design-system/')) continue
          const m = EXCEPTION.exec(text)
          if (!m) context.report({ loc: comment.loc, messageId: 'format' })
          else if (m[1] < new Date().toISOString().slice(0, 10)) context.report({ loc: comment.loc, messageId: 'expired', data: { date: m[1] } })
        }
      },
    }
  },
}

export default {
  meta: { name: 'design-system' },
  rules: {
    'no-raw-element': noRawElement,
    'no-inline-style': noInlineStyle,
    'no-arbitrary-value': noArbitraryValue,
    'no-color-literal': noColorLiteral,
    'exception-format': exceptionFormat,
  },
}
