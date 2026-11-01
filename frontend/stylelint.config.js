const spacingAndRadius = '/^(padding|margin|gap|row-gap|column-gap|inset|top|right|bottom|left|border-radius|border-(top|bottom)-(left|right)-radius)/'

// src/ui.css is the theme file: the one place that defines colors, spacing and radius.
export default {
  ignoreFiles: ['src/ui.css'],
  rules: {
    'color-no-hex': [true, { message: '색은 src/ui.css에서만 정의합니다. 대신 var(--foreground), var(--primary) 같은 ui.css 토큰을 쓰세요.' }],
    'color-named': ['never', { message: '색 이름 대신 var(--foreground), var(--primary) 같은 src/ui.css 토큰을 쓰세요.' }],
    'function-disallowed-list': [['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color'],
      { message: '색 함수 대신 var(--foreground), var(--primary) 같은 src/ui.css 토큰을 쓰세요.' }],
    'declaration-property-unit-disallowed-list': [{ [spacingAndRadius]: ['px', 'rem', 'em'] },
      { message: '간격·radius 값 대신 calc(var(--spacing) * n) 또는 var(--radius-sm|md|lg|xl) 같은 src/ui.css 토큰을 쓰세요.' }],
  },
}
