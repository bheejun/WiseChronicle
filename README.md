# WiseChronicle

고객사 내부 설치형을 기본 제공 방식으로 개발합니다. [운영 방침](docs/operating-policy.md), [Linux 표준 설치](docs/linux-installation.md), [요구 사양](docs/capacity-planning.md)을 참고하세요. 고객용 패키지 소스는 `deploy/linux`에 있으며 아래 개발용 Compose 환경과 구분합니다.

DB·파일·Git·HTTP 이벤트를 공통 타임라인에 모으고, 업무 객체와 라벨을 연결해 검수된 데이터셋을 만드는 플랫폼입니다. [원천별 수집 모델, 자원 탐색과 발행](docs/resource-studio.md)에서 사용 순서와 수집기 실행 방법을 확인하세요.

## 현재 구현

- React 19 / TypeScript / Vite 반응형 웹: 프로젝트, 원천 등록, 파일 업로드, 수집 현황, 타임라인·원본 조회, 플랫폼 저널.
- Java 21 / Spring Boot 4.1.1: `control-service`, `ingestion-service`, `history-service`, `mapping-service`와 서비스별 PostgreSQL DB.
- 플랫폼 append-only 저널, 명령 멱등성, aggregate 버전 충돌 검사, transactional outbox / consumer inbox.
- JSONL·텍스트 로그, CSV, PostgreSQL snapshot·수동 증분 polling, 서버에 지정한 로컬 Git 저장소의 커밋 이력.
- 원본 파일 및 배치 체크섬, 200건/약 2 MB 배치, 작업 lease·fencing·heartbeat, 유형별 Kafka 토픽.
- 시간 미상·날짜 구간·시간대 처리. DB 현재 상태와 생성·변경 시각 주장을 별도 기록으로 보존.
- 조회 스냅샷을 고정한 커서 페이지네이션. 실패한 정규화 레코드는 quarantine에 보관.
- 대상 매핑: DB·로그 식별자 검색, 원본 대조, 연결 제안 → 승인·거절 → 승인 철회. 판단 이유·근거 버전·체크섬과 변경 저널 보존.
- 승인된 연결만 반환하는 대상 식별 API. 같은 로그 식별자의 중복 대상 승인 방지, 멱등 명령, 동시 수정 충돌 검사.
- 대상 통합 타임라인: 승인된 DB·로그 식별자로 전체 수집 기록을 모으고 DB 생성·수정 시각 주장까지 함께 표시. 중복 제거, 조회 스냅샷·커서 페이지네이션, 원본 확인.
- 기록 단위 라벨링: 프로젝트별 라벨 생성, 기록 1~100개 선택 후 이유와 함께 적용·철회. 기록 버전·체크섬·당시 매핑 버전 보존, 변경 저널·멱등 명령·동시성 검사.

- HTTP 이벤트와 CDC 변경분 수신, 파일 추가분 추적, 공유 폴더 수집과 PostgreSQL·Git 반복 수집을 위한 [실행 도구](deploy/linux/wc-collect.py).
- **자원 탐색**에서 날짜별로 원천 → 기록 유형 → 승인된 대상 경로를 살펴보고 실제 필드와 원본을 확인합니다.
- **객체 관리**에서 고객사별 유형·필드·객체·방향 있는 관계를 등록하고 역참조와 승인 이력을 조회합니다.
- **검수 · 데이터셋**에서 기록별 객체 연결과 의미 라벨 제안을 검수하고, 승인한 판단을 버전별 JSONL로 발행합니다.

기존 대상 타임라인의 직접 적용 라벨은 별도 흐름으로 유지합니다. 기간·대상 전체 라벨, 자동 매핑 규칙, 대상 병합·분할, 재해석 버전 활성화는 후속 범위입니다. [로그인·권한·영속 실행 안내](docs/security-runtime.md)를 참고하세요.

### 대상 타임라인과 라벨링

1. **대상 매핑**에서 DB·로그 연결을 승인하고 **대상 타임라인 · 라벨링 열기**를 누르거나 왼쪽 **대상 타임라인 · 라벨** 메뉴를 엽니다.
2. 대상 식별자를 고르면 승인된 모든 연결의 이력이 시간순으로 표시됩니다. 기록을 눌러 원본과 시간의 의미를 확인하세요.
3. **라벨 만들기**에서 이름·설명을 등록하고, 기록을 선택한 뒤 라벨과 판단 이유를 입력해 적용합니다.
4. 아래 **라벨 판단 이력**에서 적용 당시 근거·변경 저널을 보거나 이유를 남기고 철회합니다.

매핑을 철회하면 최신 타임라인에서 해당 식별자 범위가 제외됩니다. 기존 라벨은 삭제하지 않고 **연결 변경 · 근거 재검토**로 표시합니다. 매핑 버전이 바뀐 조회나 15분이 지난 조회에서는 새 라벨 적용을 거절하므로 **최신 타임라인**에서 다시 선택하세요. DB 시각 주장은 과거 상태를 복원한 이력이 아니며, 시각 미상 로그는 관측 시각에 배치됩니다.

대상당 승인 연결은 최대 100개, 조회/라벨 적용은 한 번에 최대 100개 기록을 지원합니다. 라벨 판단 목록은 별도로 페이지를 넘길 수 있고, 기록의 라벨 배지는 불러온 판단 목록을 반영합니다. 전체 설계와 API는 [대상 타임라인·라벨링](docs/entity-labeling.md)을 참고하세요.

## 실행

개발·검증 환경은 **Docker Compose(Linux 컨테이너) 하나**입니다. 호스트에는 Docker Engine 또는 Docker Desktop(Compose v2 포함)만 있으면 되며 JDK·Maven·Node.js·PostgreSQL·PowerShell은 필요하지 않습니다. 백엔드 JAR와 웹 번들은 이미지 빌드 단계에서 컨테이너 안에서 만들어집니다. 통합 검증 스크립트(`scripts/*.mjs`, `scripts/*.sh`)를 실행할 때만 Node.js 24와 POSIX `sh`(Linux·macOS·WSL·Git Bash)를 사용합니다.

```sh
docker compose --profile apps up -d --build --wait
```

웹: **http://127.0.0.1:5175** (`.env`의 `WC_WEB_PORT`로 변경 가능. 5174는 프런트엔드 개발 서버 `npm run dev`가 씁니다)\
API: control `8081`, ingestion `8082`, history `8083`, mapping `8084`\
PostgreSQL: `127.0.0.1:55433`, Kafka: `127.0.0.1:9092`. Windows에서 55433이 Hyper-V 예약 포트 범위(`netsh int ipv4 show excludedportrange protocol=tcp`)에 걸리면 `.env`에 `WC_POSTGRES_PORT`로 다른 호스트 포트를 지정하세요. 컨테이너끼리는 항상 `postgres:5432`를 사용합니다.

`apps` 프로필의 일회성 `init` 서비스([`scripts/init-local.sh`](scripts/init-local.sh))가 백엔드보다 먼저 실행되어 서비스 키, 최초 관리자 비밀번호, 예제 Git 저장소를 named volume에 만듭니다. 이미 있으면 덮어쓰지 않으며 비밀번호는 로그에 출력하지 않습니다. 백엔드에는 필요한 파일만 `/run/secrets/*`로 읽기 전용 마운트하고, 웹 컨테이너에는 서비스 키가 없습니다.

최초 관리자 기본 사용자명은 **`bheejun`**입니다. 첫 실행 전에 `.env`의 `WC_BOOTSTRAP_ADMIN_USER`로 바꿀 수 있습니다(`.env.example` 참고). 초기 비밀번호는 필요할 때 직접 읽습니다.

```sh
docker compose --profile apps run --rm --no-deps --entrypoint sh init -c 'cat /secrets/admin-password'
```

로그인 후 **계정·권한**에서 비밀번호 변경, 사용자 생성, 프로젝트 역할 지정을 할 수 있습니다.

Kafka KRaft 단일 노드와 PostgreSQL 18을 사용합니다. 서비스마다 별도 DB/로그인 역할을 만들며, 상태는 모두 named volume에 보존합니다: `postgres-data`, `kafka-data`(메시지·consumer offset), `raw-data`(원본), `secrets`, `git-fixture`. 최초 DB 초기화 후 `init.sql` 수정만으로 기존 볼륨에 변경이 적용되지는 않습니다.

```sh
docker compose up -d --wait                           # Kafka와 PostgreSQL만
docker compose --profile apps up -d --build --wait    # 코드 변경 후 다시 빌드·교체(데이터 유지)
docker compose --profile apps logs -f control         # 서비스 로그
docker compose --profile apps down                    # 전체 종료: 볼륨 유지
docker compose --profile apps down -v                 # 이 프로젝트의 볼륨까지 삭제(초기화, 새 비밀번호 생성)
```

기존 Compose 볼륨에 mapping 서비스를 추가할 때는 먼저 아래 명령으로 새 DB를 준비합니다. 기존 데이터는 유지됩니다.

```sh
docker compose exec -T postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1 < infra/postgres/mapping-bootstrap.sql
```

## 검증과 예제 데이터

서비스 실행 후, 생성된 관리자 비밀번호와 서비스 키를 현재 셸에만 전달합니다.

```sh
export WC_TEST_PASSWORD="$(docker compose exec -T control sh -c 'cat /run/secrets/admin-password')"
export WC_SERVICE_KEY="$(docker compose exec -T control sh -c 'cat /run/secrets/service-key')"
node scripts/smoke.mjs
node scripts/mapping-smoke.mjs
```

독립적인 테스트 프로젝트를 만들고 4개 원천을 수집합니다. 멱등성, 동시 수정, 원본 조회, 다른 프로젝트 ID로 근거 조회 차단, 시간 미상 처리, 중복 파일과 서로 다른 줄의 동일 로그, 늦은 도착 중 고정 페이지 조회를 검사합니다. 결과는 `.local/smoke-result.json`에 저장합니다. 테스트 데이터를 보존하므로 웹에서도 확인할 수 있습니다.

```sh
python -m pip install -r scripts/requirements-dev.txt
python scripts/validate-contracts.py
```

검증 결과: 시간 의미 단위 테스트 6개, 통합 검사 19개 통과. 예제 9개와 실제 서비스 출력 49개가 공통 JSON Schema를 통과했습니다. 플랫폼 저널 수정 차단, 서비스 간 DB 접근 차단, 원천 DB 읽기 전용 역할도 확인했습니다. 이는 기능 검증이며 **대용량 처리량·장애 복구 SLA의 측정 결과는 아닙니다.**

대상 매핑 추가 검증: 통합 검사 22개 통과. 서로 다른 원천·이름공간 격리, 근거 위조/다른 프로젝트 근거 차단, 승인 중복 방지, 동시 승인·거절, 철회 후 식별 해제, 재제안, 멱등 재시도와 목록 페이지네이션을 검사합니다. `.local/mapping-result.json`에 검증 프로젝트를 남깁니다. 매핑 이벤트 10개를 포함해 총 68개 레코드의 공통 계약 검증을 통과했습니다.

`scripts/mapping-db-check.sql`을 `wc_mapping`으로 실행하면 저널·근거 수정 차단, 제안 삭제 차단, 승인된 식별자 유일성 제약을 검증합니다. 모든 의도적인 쓰기는 롤백합니다.

웹의 **대상 매핑 → 연결 제안 만들기**에서 DB와 로그의 식별자를 선택하고 이유를 입력합니다. 제안 상세에서 원본·시간 의미를 확인한 후 승인 또는 거절할 수 있습니다. 승인한 연결은 이유를 남기고 철회할 수 있으며, 거절·철회 후 재검토는 새로운 제안으로 진행합니다.

화면은 `npm run ui-check`([frontend/ui-checks](frontend/ui-checks/README.md))로 라이트·다크와 1440px·390px에서 확인합니다. [대상 매핑 검토 화면](docs/screenshots/mapping-review.png).

`sh scripts/recovery-check.sh`는 history·normalizer 컨테이너를 중지한 동안 수집을 완료하고, 재시작 후 Kafka backlog가 반영되는지 확인합니다. 먼저 `smoke.mjs`를 실행해야 합니다.

[타임라인 화면](docs/screenshots/timeline.png), [모바일 화면](docs/screenshots/mobile.png), [다크 모드](docs/screenshots/dark.png), [대상 타임라인·라벨](docs/screenshots/entity-timeline.png), [계정·권한](docs/screenshots/project-access.png).

### 사용자 권한과 재시작 검증

```sh
node scripts/entity-smoke.mjs       # 매핑 22 + 대상/라벨 23
node scripts/auth-smoke.mjs         # 사용자·권한 23
node scripts/studio-smoke.mjs       # 테스트 프로젝트와 사용자 생성, 원천 6개, 검수·발행·감사 검증
python3 scripts/test-collector.py   # 파일 추적, 응답 유실과 재시작 검증
sh scripts/persistence-check.sh     # 모든 컨테이너 재생성 후 데이터·세션·Kafka 대조
```

수집 19개를 포함한 기존 통합 64개와 새 인증·권한 검사 23개를 제공합니다. 백업·격리 DB 복원 절차는 [영속 실행 안내](docs/security-runtime.md#영속성이전백업)를 참고하세요. GitHub Actions `compose` 작업이 같은 Compose 구성으로 빌드·통합 검사·복구·재생성·백업 복원 검증을 실행합니다.

## 개발 구성

```text
frontend/                   React 웹, Vite 개발 프록시, Nginx 이미지
backend/
  common/                   JSON/ID, API key 필터, blob store, Kafka/outbox
  control-service/          프로젝트·원천 카탈로그, 플랫폼 저널
  ingestion-service/        업로드·작업 API, 유형별 수집 워커
  history-service/          정규화, 공통 이력, 스냅샷 조회, 원본 근거
  mapping-service/          대상 연결·통합 타임라인, 기록 라벨·철회, 불변 판단 저널
contracts/                  공통 TemporalRecord JSON Schema
fixtures/                   JSONL·CSV 예제(테스트 Git 저장소는 init 서비스가 볼륨에 생성)
infra/postgres/             로컬 DB 초기화
scripts/                    초기화·통합 검증·백업(POSIX sh, Node.js)
```

DB 계정은 `wc_control / local-control`, `wc_ingestion / local-ingestion`, `wc_history / local-history`, `wc_mapping / local-mapping`입니다. 원천 예제 DB `wc_fixture`는 `wc_reader / local-reader`로 읽습니다. 이 값과 DB 비밀번호는 로컬 예제 전용입니다. `.env.example`을 참고하세요. 브라우저는 세션·CSRF로 인증하며, 서비스 간 내부 경로는 별도의 서비스 키를 사용합니다. 웹 프록시는 공통 API key를 주입하지 않습니다.

## 설계 문서

- [로그인·프로젝트 권한·영속 실행·백업/복원](docs/security-runtime.md)

- [원격 개발 인수인계와 실행·검증·커밋 절차](docs/HANDOFF.md)
- [실제 MSA 구조·확장 방법·API·운영 제약](docs/msa-runtime.md)
- [라벨링을 포함한 전체 MVP 목표 설계](docs/mvp-architecture.md)
- [공통 시계열 레코드 JSON Schema](contracts/temporal-record.schema.json)
- [원천별 기록·플랫폼 이벤트 예시](examples/temporal-records.json)
- [연결·라벨·데이터셋 목표 모델](examples/mapping-and-annotation.json)
