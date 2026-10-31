import babelParser from '@babel/eslint-parser'
import designSystem from './eslint/design-system.js'

// typescript-eslint needs the TypeScript JS API, which TypeScript 7 no longer ships; these rules are syntactic, so Babel parses TSX here.
const tsx = {
  parser: babelParser,
  parserOptions: { requireConfigFile: false, babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['jsx', 'typescript'] } } },
}

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: tsx,
    plugins: { 'design-system': designSystem },
    rules: {
      'design-system/no-inline-style': 'error',
      'design-system/no-arbitrary-value': 'error',
      'design-system/no-color-literal': 'error',
      'design-system/exception-format': 'error',
      'no-restricted-imports': ['error', { paths: [{ name: 'cn', message: 'cn은 @/lib/utils에서 가져오세요. shadcn CLI가 alias를 못 읽으면 "cn"으로 잘못 생성합니다.' }] }],
    },
  },
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**'],
    rules: { 'design-system/no-raw-element': 'error' },
  },
]
