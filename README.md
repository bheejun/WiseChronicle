# WiseChronicle

고객사 내부 설치형을 기본 제공 방식으로 개발합니다. [운영 방침](docs/operating-policy.md), [Linux 표준 설치](docs/linux-installation.md), [요구 사양](docs/capacity-planning.md)을 참고하세요. 고객용 패키지 소스는 `deploy/linux`에 있으며 아래 개발용 Compose 및 Windows 실행 환경과 구분합니다.

DB·파일·Git에 남아 있는 시간 정보와 변경 흔적을 수집해, 근거를 보존한 공통 타임라인을 만드는 플랫폼입니다. 연결과 라벨링을 위한 1차 구현으로 **React 화면 → Spring API → 원본 보관 → Kafka → 정규화 → 이력 조회**를 제공합니다.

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

라벨 검수·기간/대상 전체 라벨·데이터셋 발행·재해석 버전 활성화는 아직 구현하지 않았습니다. 대상 매핑은 **원천별 식별자 값 하나씩의 수동 검토**를 지원하며, 자동 매핑 규칙·기간별 식별자 재사용·대상 병합/분할은 후속 범위입니다. 사용자 로그인과 프로젝트별 관리자·작업자·검수자·조회자 권한을 지원합니다. 새 승인·라벨 판단에는 실제 사용자 ID와 표시 이름이 남고, 기존 이력은 보존합니다. [로그인·권한·영속 실행 안내](docs/security-runtime.md)를 참고하세요.

### 대상 타임라인과 라벨링

1. **대상 매핑**에서 DB·로그 연결을 승인하고 **대상 타임라인 · 라벨링 열기**를 누르거나 왼쪽 **대상 타임라인 · 라벨** 메뉴를 엽니다.
2. 대상 식별자를 고르면 승인된 모든 연결의 이력이 시간순으로 표시됩니다. 기록을 눌러 원본과 시간의 의미를 확인하세요.
3. **라벨 만들기**에서 이름·설명을 등록하고, 기록을 선택한 뒤 라벨과 판단 이유를 입력해 적용합니다.
4. 아래 **라벨 판단 이력**에서 적용 당시 근거·변경 저널을 보거나 이유를 남기고 철회합니다.

매핑을 철회하면 최신 타임라인에서 해당 식별자 범위가 제외됩니다. 기존 라벨은 삭제하지 않고 **연결 변경 · 근거 재검토**로 표시합니다. 매핑 버전이 바뀐 조회나 15분이 지난 조회에서는 새 라벨 적용을 거절하므로 **최신 타임라인**에서 다시 선택하세요. DB 시각 주장은 과거 상태를 복원한 이력이 아니며, 시각 미상 로그는 관측 시각에 배치됩니다.

대상당 승인 연결은 최대 100개, 조회/라벨 적용은 한 번에 최대 100개 기록을 지원합니다. 라벨 판단 목록은 별도로 페이지를 넘길 수 있고, 기록의 라벨 배지는 불러온 판단 목록을 반영합니다. 전체 설계와 API는 [대상 타임라인·라벨링](docs/entity-labeling.md)을 참고하세요.

## 실행

최초 관리자 기본 사용자명은 **`bheejun`**입니다. 초기 비밀번호는 자동 생성되는 **`.local/secrets/admin-password`** 파일에서 확인합니다. 로그인 후 **계정·권한**에서 비밀번호 변경, 사용자 생성, 프로젝트 역할 지정을 할 수 있습니다. 초기 비밀번호 파일과 서비스 키는 Git에 포함되지 않습니다.

### A. Docker Compose

Docker와 Compose가 있는 환경에서:

```powershell
.\scripts\init-fixtures.ps1           # 예제 Git 저장소 생성
.\scripts\init-security.ps1           # 최초 관리자 비밀번호·서비스 키 생성
docker compose up -d                 # Kafka와 PostgreSQL
docker compose --profile apps up -d --build  # 웹·API·워커 전체
```

웹: **http://127.0.0.1:5174**\
API: control `8081`, ingestion `8082`, history `8083`, mapping `8084`\
PostgreSQL: `127.0.0.1:55433`, Kafka: `127.0.0.1:9092`

Kafka KRaft 단일 노드와 PostgreSQL 18을 사용합니다. 서비스마다 별도 DB/로그인 역할을 만들며, 원본과 DB/Kafka 데이터는 named volume에 보존합니다. 최초 DB 초기화 후 `init.sql` 수정만으로 기존 볼륨에 변경이 적용되지는 않습니다.

기존 Compose 볼륨에 mapping 서비스를 추가할 때는 먼저 아래 명령으로 새 DB를 준비합니다. 기존 데이터는 유지됩니다.

```powershell
Get-Content infra/postgres/mapping-bootstrap.sql | docker compose exec -T postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

이 작업 PC에는 Docker가 설치되어 있지 않아 **Compose의 컨테이너 실행은 미검증**입니다. 아래 Windows 실행 경로에서 실제 PostgreSQL·Kafka 연동을 검증했습니다.

### B. Windows 네이티브 개발 환경

필수: Java 21+, Node.js 22.12+ 또는 24, Git, PostgreSQL 18 도구. Maven은 Wrapper가 내려받습니다. PostgreSQL은 기존 설치의 데이터를 사용하지 않고 `.local/postgres`에 별도 개발 클러스터를 만듭니다. 도구 경로를 자동으로 찾지 못하면 `WC_PG_BIN`을 지정하세요.

```powershell
cd backend
.\mvnw.cmd package
cd ..\frontend
npm ci
npm run build
cd ..
.\scripts\start-infra.ps1
.\scripts\start-apps.ps1
```

`start-infra.ps1`은 영속 KRaft 브로커를 `127.0.0.1:19092`에서 시작합니다. Kafka 클러스터·메시지·consumer offset은 `.local/kafka`, PostgreSQL은 `.local/postgres`, 원본은 `.local/raw`에 보관합니다. 전체 정지·재시작 후 데이터와 로그인 세션이 유지되는 것을 실제 검증했습니다. `start-apps.ps1`은 현재 bootstrap 주소와 서비스 인증 파일을 적용합니다.

기존 네이티브 환경도 `start-infra.ps1`을 다시 실행하면 mapping DB가 추가됩니다. Windows에서 실행 중인 JAR를 다시 빌드할 때는 먼저 `stop-local.ps1 -AppsOnly`로 앱을 종료하세요.

```powershell
.\scripts\stop-local.ps1 -AppsOnly   # 앱만 종료: Kafka·PostgreSQL 유지
.\scripts\start-apps.ps1            # 빌드 후 앱 재실행
.\scripts\stop-local.ps1            # 전체 종료: 로컬 저장 데이터 유지
```

인프라를 실행하는 A와 B는 포트가 겹치므로 동시에 사용하지 않습니다. Compose 인프라에 네이티브 앱을 붙이는 경우 `KAFKA_BOOTSTRAP_SERVERS=127.0.0.1:9092`를 설정해 이전 네이티브 브로커 주소 대신 사용하세요.

로그: `.local/*.out.log`, `.local/*.err.log`, `.local/postgres.log`.

## 검증과 예제 데이터

서비스 실행 후:

```powershell
node scripts/smoke.mjs
node scripts/mapping-smoke.mjs
```

독립적인 테스트 프로젝트를 만들고 4개 원천을 수집합니다. 멱등성, 동시 수정, 원본 조회, 다른 프로젝트 ID로 근거 조회 차단, 시간 미상 처리, 중복 파일과 서로 다른 줄의 동일 로그, 늦은 도착 중 고정 페이지 조회를 검사합니다. 결과는 `.local/smoke-result.json`에 저장합니다. 테스트 데이터를 보존하므로 웹에서도 확인할 수 있습니다.

```powershell
python -m pip install -r scripts/requirements-dev.txt
python scripts/validate-contracts.py
```

검증 결과: 시간 의미 단위 테스트 6개, 통합 검사 19개 통과. 예제 9개와 실제 서비스 출력 49개가 공통 JSON Schema를 통과했습니다. 플랫폼 저널 수정 차단, 서비스 간 DB 접근 차단, 원천 DB 읽기 전용 역할도 확인했습니다. 이는 기능 검증이며 **대용량 처리량·장애 복구 SLA의 측정 결과는 아닙니다.**

대상 매핑 추가 검증: 통합 검사 22개 통과. 서로 다른 원천·이름공간 격리, 근거 위조/다른 프로젝트 근거 차단, 승인 중복 방지, 동시 승인·거절, 철회 후 식별 해제, 재제안, 멱등 재시도와 목록 페이지네이션을 검사합니다. `.local/mapping-result.json`에 검증 프로젝트를 남깁니다. 매핑 이벤트 10개를 포함해 총 68개 레코드의 공통 계약 검증을 통과했습니다.

`scripts/mapping-db-check.sql`을 `wc_mapping`으로 실행하면 저널·근거 수정 차단, 제안 삭제 차단, 승인된 식별자 유일성 제약을 검증합니다. 모든 의도적인 쓰기는 롤백합니다.

웹의 **대상 매핑 → 연결 제안 만들기**에서 DB와 로그의 식별자를 선택하고 이유를 입력합니다. 제안 상세에서 원본·시간 의미를 확인한 후 승인 또는 거절할 수 있습니다. 승인한 연결은 이유를 남기고 철회할 수 있으며, 거절·철회 후 재검토는 새로운 제안으로 진행합니다.

브라우저에서 제안·승인, 390px iframe viewport에서 근거 카드와 승인 철회를 확인했습니다. [대상 매핑 검토 화면](docs/screenshots/mapping-review.png).

네이티브 환경에서 `.\scripts\recovery-check.ps1`을 실행하면 history 서비스를 중지한 동안 수집을 완료하고, 재시작 후 Kafka backlog가 반영되는지 확인합니다. 먼저 `smoke.mjs`를 실행해야 합니다.

데스크톱 및 390px iframe viewport에서 반응형 화면과 메뉴를 확인했습니다. [타임라인 화면](docs/screenshots/timeline.png), [모바일 화면](docs/screenshots/mobile.png).

### 사용자 권한과 재시작 검증

```powershell
node scripts/entity-smoke.mjs       # 매핑 22 + 대상/라벨 23
node scripts/auth-smoke.mjs         # 사용자·권한 23
.\scripts\persistence-check.ps1   # 전체 재시작 후 데이터·세션 대조
```

수집 19개를 포함한 기존 통합 64개와 새 인증·권한 검사 23개를 제공합니다. 백업·격리 DB 복원 절차는 [영속 실행 안내](docs/security-runtime.md#영속성이전백업)를 참고하세요. GitHub Actions에는 Compose 재생성 검증을 정의했습니다. 로컬 Docker는 설치돼 있지 않아 컨테이너 실행은 별도 CI 확인이 필요합니다.

## 개발 구성

```text
frontend/                   React 웹, Vite 개발 프록시, Nginx 이미지
backend/
  common/                   JSON/ID, API key 필터, blob store, Kafka/outbox
  control-service/          프로젝트·원천 카탈로그, 플랫폼 저널
  ingestion-service/        업로드·작업 API, 유형별 수집 워커
  history-service/          정규화, 공통 이력, 스냅샷 조회, 원본 근거
  mapping-service/          대상 연결·통합 타임라인, 기록 라벨·철회, 불변 판단 저널
  local-kafka/              Windows 개발용 임시 Kafka
contracts/                  공통 TemporalRecord JSON Schema
fixtures/                   JSONL·CSV·테스트 Git 저장소
infra/postgres/             로컬 DB 초기화
scripts/                    실행·종료·통합 검증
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
