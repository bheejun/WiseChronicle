import { RuleTester } from 'eslint'
import babelParser from '@babel/eslint-parser'
import plugin from './design-system.js'

const tester = new RuleTester({
  plugins: { 'design-system': plugin },
  linterOptions: { reportUnusedDisableDirectives: 'off' },
  languageOptions: {
    parser: babelParser,
    parserOptions: { requireConfigFile: false, babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['jsx', 'typescript'] } } },
  },
})
const rule = name => plugin.rules[name]

tester.run('no-raw-element', rule('no-raw-element'), {
  valid: [
    "import { Button } from '@/components/ui/button'; const A = () => <Button className='w-full'>저장</Button>",
    "import { NativeSelect } from '@/components/ui/native-select'; const A = () => <NativeSelect aria-label='원천' />",
  ],
  invalid: [
    // MappingWorkbench.tsx before the migration (81e3caa)
    { code: "const A = () => <button className='primary' disabled={!write}>연결 제안 만들기</button>",
      errors: [{ message: '<button> 대신 @/components/ui/button의 Button를 쓰세요.' }] },
    { code: "const A = () => <select aria-label='원천' value={source} />",
      errors: [{ message: '<select> 대신 @/components/ui/native-select의 NativeSelect를 쓰세요.' }] },
    { code: "const A = () => <textarea required />", errors: [{ message: '<textarea> 대신 @/components/ui/textarea의 Textarea를 쓰세요.' }] },
    { code: "const A = () => <input value={draft} />", errors: [{ message: '<input> 대신 @/components/ui/input의 Input를 쓰세요.' }] },
    { code: "const A = () => <input type='checkbox' />", errors: [{ message: /<input type="checkbox"> 대신 shadcn Checkbox/ }] },
    { code: "const A = () => <table><tbody /></table>", errors: [{ message: /<table> 대신 shadcn Table/ }] },
    { code: "const A = () => <dialog open />", errors: [{ message: '<dialog> 대신 @/components/ui/dialog의 Dialog를 쓰세요.' }] },
  ],
})

tester.run('no-inline-style', rule('no-inline-style'), {
  valid: ["const A = () => <div className='bg-primary p-4 rounded-lg' />"],
  invalid: [{ code: "const A = () => <div style={{ color: '#223348', padding: 13 }} />", errors: [{ message: /^style 속성 대신 ui.css 토큰/ }] }],
})

tester.run('no-arbitrary-value', rule('no-arbitrary-value'), {
  valid: [
    "const c = 'bg-foreground p-3.5 rounded-lg'",
    // Sizes, system colors, token references and grid templates are outside the scales this rule enforces.
    "const c = 'md:hidden w-[238px] text-[CanvasText] bg-[var(--sidebar)] grid-cols-[0_1fr] max-h-[calc(100dvh-3.5rem)]'",
  ],
  invalid: [
    { code: "const c = 'bg-[#020618]'", errors: [{ message: 'bg-[#020618]: 하드코딩된 색입니다. 대신 bg-foreground를 쓰세요(토큰 --foreground).' }] },
    // A .dark value names the same token
    { code: "const c = 'bg-[#80aee9]'", errors: [{ message: 'bg-[#80aee9]: 하드코딩된 색입니다. 대신 bg-primary를 쓰세요(토큰 --primary).' }] },
    // App.tsx sidebar before tokens existed for it
    { code: "const c = 'md:text-[#abcdef]'", errors: [{ message: /^md:text-\[#abcdef\]: 하드코딩된 색입니다. 대신 ui.css 토큰을 쓰세요. 가장 가까운 것은 text-/ }] },
    // Legacy-parity values the redesign removed (ADR 0002)
    { code: "const c = 'text-[11px]'", errors: [{ message: 'text-[11px]: 하드코딩된 글자 크기입니다. 대신 text-xs를 쓰세요(12px).' }] },
    { code: "const c = 'leading-[1.7]'", errors: [{ message: 'leading-[1.7]: 하드코딩된 줄 높이입니다. 대신 leading-relaxed를 쓰세요.' }] },
    { code: "const c = 'tracking-[-1.3px]'", errors: [{ message: 'tracking-[-1.3px]: 하드코딩된 자간입니다. 대신 tracking-tighter를 쓰세요.' }] },
    { code: "const c = 'max-[700px]:hidden'", errors: [{ message: 'max-[700px]:hidden: 하드코딩된 브레이크포인트입니다. 대신 max-sm:를 쓰세요(Tailwind 기본 브레이크포인트 sm = 640px).' }] },
    { code: "const c = 'min-[1201px]:grid-cols-2'", errors: [{ message: 'min-[1201px]:grid-cols-2: 하드코딩된 브레이크포인트입니다. 대신 xl:를 쓰세요(Tailwind 기본 브레이크포인트 xl = 1280px).' }] },
    { code: "const c = `p-[13px] ${x}`", errors: [{ message: 'p-[13px]: 하드코딩된 간격입니다. 대신 p-3.5를 쓰세요(spacing 1단계 = 4px).' }] },
    { code: "const c = '-mt-[7px]'", errors: [{ message: '-mt-[7px]: 하드코딩된 간격입니다. 대신 -mt-2를 쓰세요(spacing 1단계 = 4px).' }] },
    { code: "const c = 'rounded-[14px]'", errors: [{ message: 'rounded-[14px]: 하드코딩된 radius입니다. 대신 rounded-xl를 쓰세요(radius 토큰 --radius-xl).' }] },
  ],
})

tester.run('no-color-literal', rule('no-color-literal'), {
  valid: ["const c = 'text-foreground'", "const id = '#root'"],
  invalid: [
    { code: "const fg = '#020618'", errors: [{ message: '#020618: 색은 src/ui.css에서만 정의합니다. 대신 text-foreground, bg-foreground 같은 클래스를 쓰세요(토큰 --foreground).' }] },
    { code: "const c = 'shadow-[12px_0_40px_#152c4422]'", errors: [{ message: /^#152c4422: 색은 src\/ui.css에서만 정의합니다/ }] },
    { code: "const c = 'rgb(54, 94, 145)'", errors: [{ message: /^rgb\(54, 94, 145\): 색은 src\/ui.css에서만 정의합니다/ }] },
  ],
})

tester.run('exception-format', rule('exception-format'), {
  valid: ['// eslint-disable-next-line design-system/no-raw-element -- 파일 선택 UI (expires 2999-01-01, approved-by bheejun)\nconst a = 1'],
  invalid: [
    { code: '// eslint-disable-next-line design-system/no-raw-element\nconst a = 1', errors: [{ messageId: 'format' }] },
    { code: '// eslint-disable-next-line design-system/no-raw-element -- 임시 (expires 2000-01-01, approved-by bheejun)\nconst a = 1', errors: [{ messageId: 'expired' }] },
  ],
})
