# 영속 실행과 프로젝트 접근 제어

2026-10-21 구현 기준. 이 문서는 Docker Compose 기반 로컬·소규모 파일럿 실행을 다룹니다.

## 실행과 최초 로그인

개발·검증 실행은 Docker Compose(Linux 컨테이너)만 사용합니다. 호스트에 JDK·Maven·Node.js·PostgreSQL이 없어도 됩니다.

```sh
docker compose --profile apps up -d --build --wait
```

웹은 `http://127.0.0.1:5175/`입니다(`.env`의 `WC_WEB_PORT`로 변경 가능). 최초 관리자 사용자명은 `bheejun`이며 첫 실행 전에 `.env`의 `WC_BOOTSTRAP_ADMIN_USER`로 변경할 수 있습니다. 일회성 `init` 서비스([`scripts/init-local.sh`](../scripts/init-local.sh))가 **처음 한 번만** `secrets` volume에 `admin-password`와 `service-key`를 생성합니다. 이미 있으면 덮어쓰지 않고, 비밀번호는 출력하지 않습니다. 비밀번호는 아래 명령으로 직접 확인하고, 로그인 후 **계정·권한 → 내 비밀번호 변경**으로 변경합니다.

```sh
docker compose --profile apps run --rm --no-deps --entrypoint sh init -c 'cat /secrets/admin-password'
```

변경 이후 volume의 초기 비밀번호는 유효하지 않습니다. 재시작·재빌드로 기존 사용자 비밀번호가 초기화되지 않습니다. `docker compose --profile apps down -v`로 volume을 지우면 DB와 함께 새 비밀번호가 생성됩니다.

기존 로컬 프로젝트는 최초 계정 생성 때 관리자에게 연결하고 `LegacyProjectOwnerAssigned` 이벤트를 남깁니다. 기존 승인·라벨 이벤트의 `local-api-principal`은 수정하지 않습니다. 이후 생성된 프로젝트는 생성자가 프로젝트 관리자가 됩니다. 시스템 관리자는 계정 생성 권한을 가지며, 참여하지 않은 프로젝트 데이터에 자동으로 접근하지 않습니다.

서비스 키는 backend 컨테이너에만 `/run/secrets/service-key`로 읽기 전용 마운트합니다(초기 비밀번호는 control에만). web에는 서비스 키가 없습니다. `.env.example`은 사용자명, HTTPS 쿠키 설정, PostgreSQL 호스트 포트의 예시입니다. HTTPS로 서비스할 때는 `WC_COOKIE_SECURE=true`를 설정합니다.

## 역할과 API 경계

| 작업 | 관리자 | 검수자 | 작업자 | 조회자 |
|---|---|---|---|---|
| 프로젝트 이력·원본·판단 조회 | 가능 | 가능 | 가능 | 가능 |
| 원천 등록·업로드·수집 요청 | 가능 | — | — | — |
| HTTP 이벤트 전송, 객체 유형·객체·관계 관리 | 가능 | — | — | — |
| 기록에 객체·라벨 연결 제안 | 가능 | 가능 | 가능 | — |
| 제안 검수·승인 철회·데이터셋 발행 | 가능 | 가능 | — | — |
| 발행본 조회·다운로드 | 가능 | 가능 | 가능 | 가능 |
| 연결 제안·라벨 정의·적용 | 가능 | 가능 | 가능 | — |
| 연결 승인·거절·철회 | 가능 | 가능 | — | — |
| 대상 타임라인에 직접 적용한 라벨 철회 | 전체 | 전체 | 자신이 적용한 라벨 | — |
| 프로젝트 멤버·역할 변경 | 가능 | — | — | — |

권한은 UI 표시와 별도로 각 Spring API의 실제 매칭된 경로와 프로젝트 ID에 적용합니다. `X-User-Id`, `X-Role`, 기존 `X-Api-Key`로 사용자를 가장할 수 없습니다. 프로젝트 목록도 자신의 멤버십 범위만 반환합니다. 마지막 프로젝트 관리자의 제거·강등을 거절하며, 멤버 변경은 `If-Match`와 `Idempotency-Key`를 사용합니다. 접근 해제도 버전을 보존해 재초대 시 이전 버전을 재사용하지 않습니다.

control-service가 사용자와 프로젝트 멤버십, Spring Session JDBC 세션을 소유합니다. 다른 서비스는 매 요청마다 control의 인증 API에서 세션과 최신 권한을 확인하며 control DB를 직접 조회하지 않습니다. control이 중단되면 새 사용자 요청을 허용하지 않고 503을 반환합니다. 워커의 기존 수집/정규화 처리는 사용자 세션에 의존하지 않습니다. 권한 변경은 다음 요청부터 적용하며 이미 승인되어 실행 중인 요청을 취소하는 기능은 아닙니다.

세션 쿠키는 `WCSESSION`, HttpOnly, SameSite=Strict이며 기본 유휴 만료 시간은 8시간입니다. 로그인 때 세션 ID와 CSRF 토큰을 교체하고, 로그아웃·비밀번호 변경 때 세션을 무효화합니다. 비밀번호 변경은 다른 기기의 세션도 종료합니다. 비밀번호는 BCrypt cost 12로 보관하며 12자 이상·UTF-8 72바이트 이하로 제한합니다. 로그인 실패 응답은 계정 존재 여부를 구분하지 않으며 동일 사용자명·접속 주소의 시도를 5분간 10회로 제한합니다.

브라우저는 `/auth/csrf` 후 로그인하고 `/auth/me`에서 최신 CSRF 토큰을 받습니다. 모든 변경 요청은 `X-CSRF-TOKEN`을 보냅니다. 원본 조회를 포함한 history와 ingestion, mapping API에도 인증·권한 검사를 적용합니다.

서비스 간 호출은 별도의 `/internal/v1/projects/{project}/...` 경로와 `X-Service-Key`를 사용합니다. 허용 범위는 원천 정의 조회, 기록·원본 조회, 대상 기록 검색·검증뿐입니다. 서비스 키로 공개 API의 승인·라벨·권한 변경을 실행할 수 없습니다. 키는 32자 이상이며 `.local/secrets/service-key` 또는 `WC_SERVICE_KEY`를 사용합니다.

## 사용자 기준 판단 이력

새 매핑·라벨·프로젝트 변경 이벤트의 `actor`는 서버에서 확정한 `id`, `type: HUMAN`, 당시 `display_name`을 보존합니다. 사용자 ID는 불변 UUID입니다. 사용자 이름을 HTTP 헤더나 요청 본문에서 받아 작성자를 결정하지 않습니다. 요청 멱등성 해시에도 사용자 ID를 포함합니다.

라벨의 `created_by`는 수정할 수 없으며 작업자의 자기 라벨 철회 검사에 사용합니다. 검수자 철회는 최초 작성자와 별도의 이벤트 작성자를 남깁니다. 과거 라벨에는 기존 `local-api-principal`을 보존하므로 프로젝트 관리자·검수자가 철회할 수 있습니다. 자동 수집 상태 전이는 서비스 행위로, 사용자가 요청한 수집은 사용자 행위로 기록됩니다.

멤버 변경은 control 프로젝트 저널에 저장하고 outbox를 통해 전달합니다. 사용자 생성·로그인·로그아웃·비밀번호 변경은 control의 append-only `security_event`에 저장하며 비밀번호·세션 토큰은 감사 데이터에 넣지 않습니다.

## 영속성·이전·백업

| 저장 대상 | Compose named volume |
|---|---|
| PostgreSQL / 로그인 세션 | `postgres-data` |
| Kafka 메타데이터·메시지·consumer offset | `kafka-data` |
| 수집 원본·배치 | `raw-data` |
| 최초 로그인 / 서비스 인증 파일 | `secrets` |
| 예제 Git 원천 | `git-fixture` |

Kafka는 컨테이너 사이에서 `kafka:29092`, 호스트에서 `127.0.0.1:9092`를 사용합니다. 클러스터 ID가 고정되어 있어 기존 저장소를 재포맷하지 않습니다. Kafka 기본 보존 기간은 7일입니다. 재시작 영속성이 무제한 보관이나 호스트 장애에 대한 복제를 뜻하지 않습니다. 원본과 판단 저널은 DB/raw에 별도로 보존합니다. 현재 브로커는 단일 노드·replica 1이며 다중 호스트 고가용성은 후속 범위입니다.

이전 Windows 네이티브 실행 환경(`.local/postgres`, `.local/kafka`, `.local/raw`)은 더 이상 지원하지 않습니다. 해당 디렉터리는 자동으로 이전·삭제하지 않습니다.

일관된 cold 백업과 격리 복원 검증:

```sh
sh scripts/backup.sh create .local/backups/checkpoint-1
sh scripts/backup.sh verify .local/backups/checkpoint-1
```

`create`는 앱 컨테이너를 정지한 뒤 5개 DB의 테이블별 건수를 기록하고, PostgreSQL·Kafka까지 정지한 상태에서 다섯 volume을 각각 `tar.gz`로 보관한 후 SHA-256 목록을 만들고 전체를 다시 시작합니다. 비어 있지 않은 대상 디렉터리에는 쓰지 않습니다. `verify`는 체크섬을 확인하고, PostgreSQL 보관본을 임시 volume에 풀어 네트워크 없는 임시 컨테이너로 실행한 뒤 테이블별 건수를 대조하고 그 임시 컨테이너·volume만 제거합니다. 업무 volume에 덮어쓰지 않습니다.

백업에는 서비스 키와 초기 관리자 비밀번호가 포함되므로 접근이 통제된 저장소에 보관합니다. 고객 설치형의 백업·복원은 [Linux 표준 설치](linux-installation.md)의 `wcctl backup` / `restore`를 사용합니다. 백업·secrets·수집 원본은 Git 추적에서 제외됩니다.

## 검증

```sh
export WC_TEST_PASSWORD="$(docker compose exec -T control sh -c 'cat /run/secrets/admin-password')"
export WC_SERVICE_KEY="$(docker compose exec -T control sh -c 'cat /run/secrets/service-key')"
node scripts/smoke.mjs
node scripts/entity-smoke.mjs
node scripts/auth-smoke.mjs
sh scripts/recovery-check.sh
sh scripts/persistence-check.sh
```

첫 두 명령은 기존 수집·매핑·라벨 통합 검사 64개를 수행합니다. 인증 검사 23개는 여러 실제 테스트 계정으로 프로젝트 격리, 역할, CSRF, 세션 교체·폐기, 비밀번호 변경, 멱등성, 실제 판단자를 확인합니다. 테스트 계정은 새 합성 프로젝트에만 참여합니다. 초기 관리자 비밀번호를 바꾼 경우 `WC_TEST_USER`, `WC_TEST_PASSWORD`를 새 값으로 지정합니다.

`recovery-check.sh`는 history·normalizer를 정지한 동안 수집을 완료하고 재시작 후 Kafka backlog 반영을 확인합니다. `persistence-check.sh`는 volume을 유지한 채 모든 컨테이너를 삭제·재생성(`down` → `up --wait`)하고 Kafka 메시지와 commit된 consumer offset, 로그인 세션, 멤버십, 수집 작업, 매핑, 라벨, 불변 판단 저널, 기록·원본 체크섬이 유지되는지 대조합니다. 실행 중 서비스가 잠시 중단되므로 검증 시에만 실행합니다.

`.github/workflows/verify.yml`의 `compose` 작업은 Java 단위 테스트·React 빌드 후 같은 Compose 구성으로 통합·권한·계약 검사, 복구 검사, 컨테이너 재생성 영속성 검사, 백업 복원 검증을 실행합니다.

OIDC/SSO, 계정 복구·관리자 비밀번호 재설정, MFA, 외부 HTTPS 배포, 복제 Kafka/DB, 대용량 부하·재해 복구 SLA는 이번 구현 범위에 포함되지 않습니다.
