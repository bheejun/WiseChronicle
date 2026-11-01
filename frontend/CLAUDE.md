# frontend 작업 규칙

화면은 shadcn/ui와 Tailwind v4로만 그립니다([ADR 0001](../docs/adr/0001-adopt-shadcn-ui.md)). 디자인은 기존 화면을 재현하지 않고 shadcn 기본 디자인 언어와 블록 패턴을 따릅니다([ADR 0002](../docs/adr/0002-modern-shadcn-design.md)). 글자 크기와 브레이크포인트는 Tailwind 기본 단계만 씁니다. 테마 파일은 `src/ui.css` 하나이고, 색 토큰은 `:root`(라이트)와 `.dark`(다크)에 같은 이름으로 정의합니다. 테마 전환은 `src/lib/theme.ts`의 `getTheme`/`setTheme`를 씁니다. 아래 규칙은 `npm run lint`가 강제하고, CI(`.github/workflows/verify.yml`)도 같은 명령을 실행합니다. 에러 메시지에 대신 쓸 컴포넌트나 토큰이 나옵니다.

| 규칙 | 강제하는 것 |
| --- | --- |
| `src/components/ui` 밖에서 `<button>`, `<input>`, `<select>`, `<textarea>`, `<table>`, `<dialog>`를 직접 쓰지 않는다 | ESLint `design-system/no-raw-element` |
| TSX `style` 속성을 쓰지 않는다 | ESLint `design-system/no-inline-style` |
| Tailwind 임의값으로 색·간격·radius를 하드코딩하지 않는다(`bg-[#...]`, `p-[13px]`, `rounded-[9px]`) | ESLint `design-system/no-arbitrary-value` |
| 글자 크기·줄 높이·자간·브레이크포인트는 Tailwind 기본 단계만 쓴다(`text-[11px]`, `leading-[1.7]`, `max-[700px]:` 금지) | ESLint `design-system/no-arbitrary-value` |
| hex·rgb·hsl 색은 `src/ui.css`에서만 정의한다 | ESLint `design-system/no-color-literal`, Stylelint `color-no-hex`·`function-disallowed-list`·`color-named` |
| CSS에서 간격·radius를 px/rem으로 하드코딩하지 않는다 | Stylelint `declaration-property-unit-disallowed-list` |
| `cn`은 `@/lib/utils`에서 가져온다(shadcn CLI가 `"cn"`으로 잘못 생성함) | ESLint `no-restricted-imports` |
| 레거시 허용 목록 `eslint-suppressions.json`은 없앴다. 다시 만들지 않는다 | `scripts/check-lint-allowlist.mjs`(파일이 없으면 허용 0건, 기준 브랜치보다 늘면 실패) |
| 규칙 예외는 이유·만료일·승인자를 단다: `// eslint-disable-next-line design-system/<규칙> -- <이유> (expires YYYY-MM-DD, approved-by <이름>)` | ESLint `design-system/exception-format` |

위반은 허용 목록에 넣지 않고 코드를 고칩니다(`--suppress-all` 금지). 고칠 수 없을 때만 위 표의 예외 주석을 씁니다.

규칙 자체를 바꾸면 `npm run test:lint-rules`의 사례도 함께 고칩니다.

화면을 바꾸면 실행 중인 앱에 `npm run ui-check`를 돌려 라이트·다크와 1440px·390px 동작을 확인합니다([ui-checks/README.md](ui-checks/README.md)).
