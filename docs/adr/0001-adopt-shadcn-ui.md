# 0001. 프런트엔드 UI 컴포넌트로 shadcn/ui 도입

- 상태: Accepted (2026-10-31). "기존 화면과 같게" 원칙과 크기·색 관련 결정은 [0002](0002-modern-shadcn-design.md)가 대체합니다.
- 날짜: 2026-10-31
- 결정자: bheejun
- 관련: 브랜치 `feat/shadcn-ui` (기준 `main`), 스크린샷 `docs/screenshots/shadcn-prototype/`
- 이력: 프로토타입은 `feat/shadcn-ui-mapping-prototype`(dec9c92)에서 만들었습니다. PR #1로 실수로 병합되었다가 4a1e511로 되돌려졌고, `feat/shadcn-ui`가 그 되돌리기를 다시 되돌려 `main` 위에 복원했습니다. 2026-10-31에 도입이 확정되었습니다.

## 배경

프런트엔드는 React 19, TypeScript 7, Vite 8, TanStack Query, lucide-react로 구성되어 있습니다. 브랜치에서 직접 확인한 상태는 다음과 같습니다.

- 스타일은 전역 CSS 4개입니다. `style.css` 15.3 kB(5줄), `mapping.css` 6.2 kB(3줄), `entity.css` 5.4 kB(3줄), `auth.css` 2.0 kB(1줄)이며 모두 압축된 한 줄 형식입니다.
- CSS 변수가 없습니다. hex 색상이 260번 하드코딩되어 있습니다.
- `:root`에는 글꼴(`'DM Sans','Noto Sans KR',sans-serif`), 글자색 `#223348`, 배경 `#f5f7fa`, 14px만 있습니다. 글꼴은 `style.css` 첫 줄에서 Google Fonts를 `@import`합니다.
- path alias, ESLint, Tailwind가 없습니다.
- 화면 간에 클래스를 공유합니다. 예를 들어 EntityWorkbench는 `mapping.css`의 `.mapping-status`, `.evidence-caveat`, `.review-buttons`, `.checksum`을 사용합니다.

색과 간격이 화면마다 따로 정의되어 있습니다. 그래서 새 화면을 만들 때마다 비슷한 값을 다시 고르고 있습니다. 포커스 링, 비활성 상태, 오류 표시도 화면마다 조금씩 다릅니다.

## 결정

shadcn/ui(new-york 스타일, Tailwind CSS v4)를 컴포넌트 기반으로 도입합니다. 기존 화면은 한 번에 하나씩 옮깁니다. 이전하는 동안 기존 전역 CSS와 함께 둡니다.

이번 프로토타입은 "대상 매핑" 화면(`src/MappingWorkbench.tsx`)만 옮겼습니다. 동작, API 호출, 한국어 문구, 권한별 버튼 노출은 그대로이고 마크업과 스타일만 바꿨습니다. EntityWorkbench, AccessSettings, Auth, App 레이아웃, 백엔드는 바꾸지 않았습니다.

## 도입에 필요한 변경

| 항목 | 변경 |
| --- | --- |
| Tailwind | `tailwindcss@4.3.3`, `@tailwindcss/vite@4.3.3`(devDependencies)를 추가하고 `vite.config.ts`의 plugins에 `tailwindcss()`를 넣습니다. PostCSS 설정과 `tailwind.config`는 필요 없습니다. |
| alias | `tsconfig.json`에 `"paths": { "@/*": ["./src/*"] }`를 추가합니다. TS 7에는 `baseUrl`이 없어 paths만 씁니다. `vite.config.ts`에는 `resolve.alias['@']`를 추가합니다(`@types/node` 필요). |
| components.json | `style: new-york`, `tailwind.css: src/ui.css`, `config: ""`(v4), `cssVariables: true`, `iconLibrary: lucide`, aliases는 `@/components`, `@/components/ui`, `@/lib/utils`로 정합니다. |
| 런타임 의존성 | `radix-ui@1.8.1`, `class-variance-authority`, `clsx`, `tailwind-merge`. 버전은 기존 관례대로 정확히 고정했습니다. |
| 컴포넌트 | `src/components/ui/`에 button, badge, card, input, textarea, label, alert, native-select를 CLI로 생성했습니다. |
| 토큰 | `src/ui.css`에 기존 hex를 shadcn 토큰 이름으로 옮겼습니다. 아래를 참고합니다. |

### 기존 색·글꼴을 테마 토큰으로 옮기는 방법

`:root`에 shadcn 표준 이름으로 CSS 변수를 정의합니다. 그다음 `@theme inline`에서 `--color-*`로 연결합니다. 값은 기존 CSS에서 같은 역할로 쓰던 색을 그대로 가져왔습니다.

| 토큰 | 값 | 기존 사용처 |
| --- | --- | --- |
| `--background` / `--foreground` | `#f5f7fa` / `#223348` | `:root` 배경·글자색 |
| `--card` | `#ffffff` | `.workbench`, `.stat` |
| `--primary` / `--primary-foreground` | `#365e91` / `#ffffff` | `.primary` 버튼 |
| `--secondary` | `#edf2f8` | `.secondary:hover`, `.count` |
| `--muted` / `--muted-foreground` | `#f3f6fa` / `#7b8da3` | `.decision-reason` 배경, 필터 글자 |
| `--accent` / `--accent-foreground` | `#f2f7fd` / `#365e91` | 행 hover·선택 |
| `--border` / `--input` | `#e0e7ef` / `#dce4ee` | `.workbench` 테두리, `select,input` |
| `--ring` | `#749bff` | `button:focus-visible` outline |
| `--destructive` / `--destructive-surface` | `#a96655` / `#fff2ee` | `.error` |

shadcn 기본 토큰에 없는 상태색은 `--success`, `--warning`, `--info`, `--neutral`과 각 `-surface`로 추가했습니다. 매핑 상태 배지와 근거 경고, 승인 안내에 씁니다.

글꼴은 `@theme inline`의 `--font-sans`를 `style.css`의 `:root`와 같은 Pretendard 목록으로, `--font-mono`를 기존 `pre`와 같은 `ui-monospace,Consolas,monospace`로 정했습니다. 글꼴 파일은 PR #8이 앱 빌드에 포함한 Pretendard를 씁니다.

## 기존 전역 CSS와의 충돌 범위

충돌은 세 군데에서 생깁니다. 이번 프로토타입에서는 각각 다음과 같이 막았습니다.

1. **Tailwind preflight가 다른 화면을 바꿉니다.** preflight는 `h1`~`h6` 크기, `button` 배경, `img` display, 목록 스타일, `*`의 테두리를 전역으로 초기화합니다. 기존 화면은 브라우저 기본값에 기대는 곳이 있습니다(예: 클래스 없는 `h3`, `summary`). 그래서 `@import "tailwindcss"` 대신 `theme.css`와 `utilities.css`만 가져오고 preflight는 뺐습니다. 그 대신 shadcn 컴포넌트에 필요한 최소 초기화(테두리 스타일, 버튼 배경, textarea 글꼴)를 `[data-ui='shadcn']` 아래에서만 적용합니다.
2. **기존 전역 선택자가 유틸리티를 이깁니다.** 기존 CSS는 레이어 밖에 있습니다. 레이어 밖 규칙은 명시도와 무관하게 `@layer utilities`를 이깁니다. 영향받는 전역 규칙은 `h2{font-size:14px}`, `h1,h2,h3,h4,p{margin:0}`, `button{transition;cursor}`, `button:disabled{opacity:.5;cursor:wait}`, `button:focus-visible{outline}`, `select,input{border;padding}`, `dl{grid}`, `dd`, `pre`입니다. 기존 파일을 레이어로 옮기려면 Auth, EntityWorkbench의 CSS import를 고쳐야 해서 범위 밖입니다. 그래서 유틸리티를 `important`로 가져왔습니다. 유틸리티로 지정하지 않은 속성은 여전히 전역 규칙을 따릅니다. 예를 들어 비활성 버튼의 `cursor:wait`는 유지됩니다.
3. **클래스 이름 충돌.** 새 화면은 기존 클래스(`.primary`, `.workbench`, `.notice`, `.error`, `.empty` 등)를 쓰지 않습니다. 빌드 결과의 utilities 레이어 선택자 278개를 다른 화면이 쓰는 클래스 109개와 대조했습니다. 겹치는 이름은 0개입니다(측정).

`mapping.css`는 새 화면이 쓰지 않지만 계속 import합니다. EntityWorkbench가 이 파일의 클래스 4개를 빌려 쓰기 때문입니다. EntityWorkbench를 옮길 때 함께 지웁니다.

## 근거

### 화면 비교

같은 데이터에서 Playwright(Edge)로 1440px 데스크톱과 390px 모바일을 찍었습니다. 로그인은 스크립트가 `.local/secrets/admin-password`를 직접 읽어 입력했습니다.

| 상태 | 전 | 후 |
| --- | --- | --- |
| 데스크톱 목록 | `before-desktop-list.png` | `after-desktop-list.png` |
| 데스크톱 검토(승인 연결) | `before-desktop-review.png` | `after-desktop-review.png` |
| 모바일 목록 | `before-mobile-list.png` | `after-mobile-list.png` |
| 모바일 검토 | `before-mobile-review.png` | `after-mobile-review.png` |
| 데스크톱 제안 작성 | (없음) | `after-desktop-proposal.png` |

파일은 모두 `docs/screenshots/shadcn-prototype/`에 있습니다. 기존 기준 이미지 `docs/screenshots/mapping-review.png`는 auth 도입 전 화면이라 사이드바 메뉴가 다릅니다. 검토 패널의 구성은 같습니다.

관찰한 차이는 다음과 같습니다.

- 레이아웃, 정보 순서, 문구는 같습니다. 상단 머리말, 통계 카드, 사이드바는 App 소유라 바뀌지 않았습니다(눈으로 비교, 픽셀 비교는 하지 않음).
- 본문 글자가 1px 정도 커졌습니다(기존 10~13px, 새 화면 11~14px). shadcn 기본 크기(`text-xs`, `text-sm`)를 따랐기 때문입니다. 의도된 차이입니다.
- 원천 선택 상자가 내용 너비로 줄었습니다. shadcn `NativeSelect` 래퍼가 `w-fit`이기 때문입니다.
- 390px에서 가로 스크롤이 없습니다. 목록과 검토 상태 모두 `scrollWidth`가 390이었습니다(측정).

### 동작 확인

Playwright 스크립트로 다음을 확인했습니다. 저장 요청은 보내지 않았고, 스크립트가 매핑 쓰기 요청이 0건인지도 검사합니다.

- "검토 대기" 필터가 `aria-pressed=true`가 되고 목록이 6건에서 1건으로 줄어듭니다.
- 관리자(reviewer 권한)는 PROPOSED 연결에서 "연결 거절"과 "연결 승인"을 봅니다.
- 거절 입력란은 "거절 이유 · 검토한 버전 vN" 레이블로 찾을 수 있고, 이유가 없으면 "거절 확정"이 비활성입니다.
- 제안 작성에서 DB 식별자를 고르면 `aria-pressed=true`가 되고, "로그에서 같은 값 찾기"가 로그 검색어를 채웁니다. 로그 식별자와 이유가 없으면 "연결 제안 저장"이 비활성입니다.

`npm run build`(`tsc -b && vite build`)는 통과합니다.

## 트레이드오프

### 번들 크기 (측정, `vite build`)

| | CSS | CSS gzip | JS | JS gzip |
| --- | --- | --- | --- | --- |
| 전 | 28.78 kB | 6.95 kB | 328.83 kB | 98.47 kB |
| 후 | 57.51 kB | 11.96 kB | 372.84 kB | 112.24 kB |
| 차이 | +28.73 kB | +5.01 kB | +44.01 kB | +13.77 kB |

CSS 증가분 가운데 utilities 레이어는 24.1 kB입니다(측정). 나머지는 `@property` 선언과 토큰입니다. JS 증가분의 대부분은 `tailwind-merge`로 추정합니다. 패키지별로 나눠 측정하지는 않았습니다. 이 앱은 내부 업무 도구라 첫 로딩 크기보다 화면 일관성이 더 중요하다고 봅니다. 다른 화면을 옮기면 기존 CSS가 줄어드므로 CSS 순증은 줄어듭니다(추정).

공존 설정을 지운 최종 빌드(`feat/shadcn-app-port`)는 CSS 101.25 kB(gzip 25.51 kB), JS 426.46 kB(gzip 127.98 kB)입니다. 직전 3413b50의 CSS 101.18 kB(gzip 26.44 kB), JS 416.85 kB(gzip 125.58 kB)보다 CSS gzip은 0.93 kB 줄고 JS gzip은 2.40 kB 늘었습니다(측정). 두 빌드의 CSS에는 PR #8의 Pretendard `@font-face` 규칙 92개(48.16 kB)가 똑같이 들어 있습니다. JS 증가분은 App의 클래스 문자열입니다. App이 새로 가져온 모듈은 없고 `App.tsx` 원본이 24.2 kB에서 35.2 kB로 늘었습니다(추정).

### 전역 CSS와의 공존 기간

- 공존하는 동안 유틸리티는 `!important`입니다. 기존 CSS로 새 화면을 덮어쓰기 어렵습니다. 반대로 새 화면이 기존 화면을 덮어쓰는 일도 없습니다.
- preflight가 없는 상태라 shadcn 컴포넌트를 추가할 때마다 `[data-ui='shadcn']` 초기화가 충분한지 확인해야 합니다. 이번에도 textarea 글꼴이 브라우저 기본 고정폭으로 나와 한 줄을 추가했습니다.
- 모든 화면을 옮기면 `@import "tailwindcss"` 한 줄로 바꾸고 `important`, `data-ui` 범위, 기존 CSS 4개를 지웁니다. 이 단계 전까지는 두 스타일 체계를 함께 읽어야 합니다. 그래서 공존 기간은 짧을수록 좋습니다.

### 접근성

- 좋아진 점. 모든 상호작용 요소의 포커스 표시가 같은 링(`--ring`, 3px)으로 통일됩니다. 선택한 목록 행을 클래스 대신 `aria-current`로 표시해 보조 기술이 읽을 수 있습니다. 상태 필터의 `aria-pressed`, 입력란의 `label`/`aria-label`, 오류의 `role="alert"`, 알림의 `role="status"`는 그대로입니다. 원천 선택은 Radix Select 대신 native select를 써서 모바일 기본 선택기와 키보드 동작을 유지했습니다.
- 남은 문제. 보조 글자색 대비가 WCAG AA(4.5:1)에 못 미칩니다. `--muted-foreground #7b8da3`는 흰 배경에서 3.40:1입니다(계산). 기존 `#8a98aa`의 2.94:1보다는 높습니다. 경고 글자 `#9a7b45`는 배경 위에서 3.65:1입니다. 토큰 한 곳만 바꾸면 고칠 수 있지만 기존 화면 톤과의 차이를 디자인 결정으로 정해야 합니다.
- 아직 쓰지 않은 Dialog, Popover 등 Radix 기반 컴포넌트는 포커스 가두기와 Esc 닫기를 제공합니다. App의 직접 만든 모달(`.modal-backdrop`)을 옮길 때 가장 큰 개선이 기대됩니다(추정).

### 오프라인 설치형 빌드

- 이미지 빌드는 인터넷이 있는 준비 환경에서 `npm ci`로 합니다(`docs/operating-policy.md`, `frontend/Dockerfile`). 이 방식은 바뀌지 않습니다.
- Tailwind v4는 네이티브 바이너리(`@tailwindcss/oxide`, `lightningcss`)를 씁니다. Docker 빌드 이미지 `node:24-alpine`에 필요한 `linux-x64-musl`과 `linux-arm64-musl` 항목이 `package-lock.json`에 있는 것을 확인했습니다. GitHub Actions의 `compose`, `linux-package` 작업이 이 브랜치로 `frontend/Dockerfile`(`node:24-alpine`) 이미지 안에서 `vite build`를 통과했습니다(PR #1, 실행 41189061309). 두 작업은 이후 백엔드 스모크 단계에서 실패했지만 프런트엔드와 무관한 매핑 서비스 설정 누락이 원인이었고, PR #2로 고쳐졌습니다.
- 런타임에는 새 네트워크 의존이 없습니다. CSS는 빌드 때 정적으로 생성됩니다.
- 글꼴. 원래 Google Fonts `@import`는 폐쇄망에서 실패했습니다. 결정에 따라 PR #8에서 Pretendard(OFL-1.1)를 앱 빌드에 포함했습니다. 외부 요청이 14건에서 0건이 되었습니다(측정).

### shadcn CLI 주의점

`npx shadcn@3.5.0 add`는 TS 7 tsconfig(`baseUrl` 없음)에서 `@/lib/utils` alias를 해석하지 못했습니다. 그 결과 생성 파일이 `import { cn } from "cn"`이 되었습니다. 또 이름만 같은 무관한 npm 패키지 `cn@^0.5.1`이 dependencies에 설치되었습니다. 이번에는 패키지를 지우고 import를 고쳤습니다. 도입한다면 CLI 결과를 매번 diff로 검토해야 하며, CLI 대신 컴포넌트 소스를 직접 복사하는 방법도 검토할 만합니다. CLI는 `radix-ui`를 `^` 범위로 넣으므로 정확한 버전으로 다시 고정해야 합니다.

### 나머지 화면 이전 비용 (추정)

| 화면 | 규모 | 주요 작업 |
| --- | --- | --- |
| EntityWorkbench | TSX 171줄, `entity.css` 5.4 kB, `mapping.css` 클래스 4개 공유 | 매핑 화면과 구조가 비슷해 이번 패턴을 그대로 씁니다. 옮기면 `mapping.css`를 지울 수 있습니다. |
| App 레이아웃 | TSX 155줄, `style.css` 15.3 kB 대부분 | 사이드바, 모바일 메뉴, 타임라인, 원천 카드, 작업 표, 저널, 모달이 모두 여기 있습니다. 가장 큽니다. Dialog, Sheet, Table 도입이 필요합니다. |
| AccessSettings | TSX 37줄 | 작습니다. App 모달 패턴과 같이 옮깁니다. |
| Auth | TSX 55줄, `auth.css` 2.0 kB | 로그인 카드 하나입니다. 작습니다. |

매핑 화면(TSX 247줄, CSS 6.2 kB)은 한 작업 세션에 옮기고 확인했습니다. 나머지 전체는 이 규모의 3~4배로 봅니다. 가장 큰 위험은 App의 `style.css`입니다. 모든 화면이 공유하므로 마지막에 한 번에 지워야 합니다.

## 검토한 대안

- **전역 CSS를 유지하고 CSS 변수만 도입.** 가장 작은 변경입니다. 색은 정리되지만 포커스, 비활성, 대화상자 같은 상호작용 일관성은 해결하지 못합니다.
- **preflight를 포함한 전체 Tailwind 도입.** 설정은 한 줄입니다. 하지만 기존 화면 전체의 기본 스타일이 바뀝니다. 다른 화면을 건드리지 않는다는 조건에 맞지 않습니다.
- **기존 CSS를 `@layer legacy`로 옮기기.** `!important` 없이 유틸리티가 이기게 할 수 있습니다. 하지만 각 화면의 CSS import 위치를 바꿔야 해서 이번 범위 밖입니다. 다음 화면부터는 이 방식이 더 깔끔할 수 있습니다.
- **MUI, Mantine 같은 런타임 컴포넌트 라이브러리.** 테마를 런타임에 주입하고 번들이 큽니다. 컴포넌트 소스를 레포에 두고 직접 고칠 수 있는 shadcn/ui 방식이 현재 화면 수와 맞습니다.

## 후속 작업

2026-10-31에 정한 것입니다.

1. 도입을 확정합니다(Accepted).
2. 글자 크기가 약 1px 커진 것과 보조 글자색 대비(3.40:1)는 그대로 받아들입니다.
3. 글꼴은 폐쇄망에 반입할 수 있는 Pretendard를 빌드에 포함합니다(PR #8).
4. 나머지 화면은 아래 순서로 옮깁니다. 작은 화면부터 옮겨 방식을 다듬고, 모든 화면이 공유하는 공통 레이아웃과 `style.css`는 마지막에 한 번에 바꿉니다.

이전 작업입니다. 화면마다 PR 하나로 나누고, 앞 PR 위에 쌓습니다.

1. 완료(PR #9). EntityWorkbench를 옮기고 `mapping.css`, `entity.css`를 지웠습니다.
2. 완료(PR #10). 로그인(Auth)과 계정·권한 창(AccessSettings)을 옮겼습니다. `auth.css`에는 App 상단 계정 버튼 규칙만 남겼다가 3단계에서 지웠습니다.
3. 완료(PR #12). App 공통 레이아웃(사이드바, 상단 바, 통계, 타임라인, 원천, 작업 표, 저널, 모달)을 옮겼습니다. 모달은 shadcn `Dialog`를 씁니다. `ui.css`는 `@import "tailwindcss"` 한 줄로 바뀌어 preflight가 켜지고 `important`가 빠졌습니다. `[data-ui='shadcn']` 초기화와 모든 `data-ui` 속성, `style.css`, `auth.css`를 지웠습니다. 이제 `frontend/src`의 CSS는 `ui.css` 하나이고 `main.tsx`에서 한 번만 가져옵니다.
4. 완료(2026-11-01). `main`(71b3193)을 `docker compose --profile apps up -d --build --wait`로 띄워 확인했습니다. 기존 볼륨의 데이터는 유지되었습니다. Playwright(Edge)로 1440px과 390px에서 다음을 확인했습니다.
   - 로그인과 오류 알림, 계정·권한 대화상자(`aria-modal`, 포커스 가두기, Esc 닫기).
   - 사이드바, 모바일 메뉴, 상단 바, 타임라인과 상세, 원천, 저널, 프로젝트·원천 대화상자. 쓰기 요청 0건, 페이지 오류 0건, 가로 넘침 0px.
   - 매핑 목록, 필터, 검토, 권한별 철회 버튼.
   - 대상 타임라인·라벨의 대상과 기록 선택.
   - 글꼴은 Pretendard이고 외부 요청은 0건입니다. CI `compose`, `linux-package`는 PR #12에서 통과했습니다.

공존 설정은 남아 있지 않습니다. 다만 preflight를 켜면서 base 레이어에 다음을 고정했습니다. 모든 화면이 이 값에 맞춰져 있기 때문입니다.

- `html`의 글자 크기 14px. Tailwind의 rem 단위(`p-4`, `text-xs` 등)가 이 값을 기준으로 계산됩니다. 16px로 바뀌면 모든 화면이 약 14% 커집니다.
- `html`의 줄 높이 `normal`. preflight 기본값은 1.5입니다.
- 활성 버튼의 `cursor: pointer`. preflight는 버튼 커서를 `default`로 둡니다.
- `input`, `select`의 글자색 `--secondary-foreground`. 기존 전역 CSS가 값 글자색을 지정했고, 지정이 없으면 회색 레이블 색을 물려받습니다.
