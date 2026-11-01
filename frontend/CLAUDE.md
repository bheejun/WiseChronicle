# frontend 작업 규칙

화면은 shadcn/ui와 Tailwind v4로만 그립니다([ADR 0001](../docs/adr/0001-adopt-shadcn-ui.md)). 테마 파일은 `src/ui.css` 하나입니다. 아래 규칙은 `npm run lint`가 강제하고, CI(`.github/workflows/verify.yml`)도 같은 명령을 실행합니다. 에러 메시지에 대신 쓸 컴포넌트나 토큰이 나옵니다.

| 규칙 | 강제하는 것 |
| --- | --- |
| `src/components/ui` 밖에서 `<button>`, `<input>`, `<select>`, `<textarea>`, `<table>`, `<dialog>`를 직접 쓰지 않는다 | ESLint `design-system/no-raw-element` |
| TSX `style` 속성을 쓰지 않는다 | ESLint `design-system/no-inline-style` |
| Tailwind 임의값으로 색·간격·radius를 하드코딩하지 않는다(`bg-[#...]`, `p-[13px]`, `rounded-[9px]`) | ESLint `design-system/no-arbitrary-value` |
| hex·rgb·hsl 색은 `src/ui.css`에서만 정의한다 | ESLint `design-system/no-color-literal`, Stylelint `color-no-hex`·`function-disallowed-list`·`color-named` |
| CSS에서 간격·radius를 px/rem으로 하드코딩하지 않는다 | Stylelint `declaration-property-unit-disallowed-list` |
| `cn`은 `@/lib/utils`에서 가져온다(shadcn CLI가 `"cn"`으로 잘못 생성함) | ESLint `no-restricted-imports` |
| 레거시 허용 목록 `eslint-suppressions.json`은 줄어들기만 한다 | ESLint suppressions(초과·미정리 시 실패), `scripts/check-lint-allowlist.mjs`(기준 브랜치보다 늘면 실패) |
| 규칙 예외는 이유·만료일·승인자를 단다: `// eslint-disable-next-line design-system/<규칙> -- <이유> (expires YYYY-MM-DD, approved-by <이름>)` | ESLint `design-system/exception-format` |

허용 목록의 위반을 고쳤다면 `npx eslint . --prune-suppressions`로 목록을 줄입니다. 새 위반을 `--suppress-all`로 목록에 넣지 않습니다.

규칙 자체를 바꾸면 `npm run test:lint-rules`의 사례도 함께 고칩니다.
