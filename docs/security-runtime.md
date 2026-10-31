# 영속 실행과 프로젝트 접근 제어

2026-10-21 구현 기준. 이 문서는 로컬·소규모 파일럿 실행을 다룹니다.

## 실행과 최초 로그인

Windows 네이티브:

```powershell
Set-Location C:\WiseChronicle
.\scripts\stop-local.ps1 -AppsOnly
.\backend\mvnw.cmd -f backend/pom.xml package
if ($LASTEXITCODE -ne 0) { throw 'Backend build failed' }
npm ci --prefix frontend
npm run build --prefix frontend
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
.\scripts\start-infra.ps1
.\scripts\start-apps.ps1
```

웹은 `http://127.0.0.1:5174/`입니다. 최초 관리자 사용자명은 `bheejun`이며 첫 실행 전에 `WC_BOOTSTRAP_ADMIN_USER`로 변경할 수 있습니다. `start-apps.ps1`이 `init-security.ps1`을 호출해 **처음 한 번만** `.local/secrets/admin-password`와 `service-key`를 생성합니다. 비밀번호는 파일에서 확인하고 로그인 후 **계정·권한 → 내 비밀번호 변경**으로 변경합니다. 변경 이후 파일의 초기 비밀번호는 유효하지 않습니다. 파일 삭제·재생성이나 재시작으로 기존 사용자 비밀번호가 초기화되지 않습니다.

기존 로컬 프로젝트는 최초 계정 생성 때 관리자에게 연결하고 `LegacyProjectOwnerAssigned` 이벤트를 남깁니다. 기존 승인·라벨 이벤트의 `local-api-principal`은 수정하지 않습니다. 이후 생성된 프로젝트는 생성자가 프로젝트 관리자가 됩니다. 시스템 관리자는 계정 생성 권한을 가지며, 참여하지 않은 프로젝트 데이터에 자동으로 접근하지 않습니다.

Compose:

```powershell
.\scripts\init-fixtures.ps1
.\scripts\init-security.ps1
docker compose --profile apps up -d --build --wait
```

서비스 키는 backend에만 Docker secret으로 전달합니다. web에는 서비스 키가 없습니다. `.env.example`은 사용자명과 HTTPS 쿠키 설정의 예시입니다. 네이티브 PowerShell은 `.env`를 자동으로 읽지 않으므로 필요한 환경변수는 실행 터미널에 지정합니다. HTTPS로 서비스할 때는 `WC_COOKIE_SECURE=true`를 설정합니다.

## 역할과 API 경계

| 작업 | 관리자 | 검수자 | 작업자 | 조회자 |
|---|---|---|---|---|
| 프로젝트 이력·원본·판단 조회 | 가능 | 가능 | 가능 | 가능 |
| 원천 등록·업로드·수집 요청 | 가능 | — | — | — |
| 연결 제안·라벨 정의·적용 | 가능 | 가능 | 가능 | — |
| 연결 승인·거절·철회 | 가능 | 가능 | — | — |
| 라벨 철회 | 전체 | 전체 | 자신이 적용한 라벨 | — |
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

| 저장 대상 | 네이티브 위치 | Compose 위치 |
|---|---|---|
| PostgreSQL / 로그인 세션 | `.local/postgres` | `postgres-data` volume |
| Kafka 메타데이터·메시지·consumer offset | `.local/kafka` | `kafka-data` volume |
| 수집 원본·배치 | `.local/raw` | `raw-data` volume |
| 최초 로그인 / 서비스 인증 파일 | `.local/secrets` | 호스트 파일을 secret으로 mount |

네이티브 Kafka는 `127.0.0.1:19092`, controller는 `19093`을 사용합니다. 클러스터 ID를 저장하고 기존 저장소를 재포맷하지 않습니다. `stop-local.ps1`은 브로커 종료 요청 후 데이터 핸들이 닫힐 때까지 기다립니다. Compose는 기존 `9092`를 사용합니다. 두 환경은 PostgreSQL·API 포트가 겹치므로 동시에 실행하지 않습니다.

원래 실행 중이던 임시 Kafka는 앱을 정지한 상태에서 `KafkaState export`로 6개 토픽·245개 메시지를 보관한 후 새 영속 브로커에 import했습니다. 원래 DB와 raw도 `.local/backups/before-auth-*`에 백업했습니다. 이 이전은 완료됐으므로 반복 실행하지 않습니다. import는 기존 토픽이 있으면 거절합니다. 예전 consumer offset은 이전하지 않으며, 이관한 메시지를 inbox의 멱등 처리로 다시 확인합니다.

Kafka 기본 보존 기간은 7일입니다. 단, Windows 네이티브 개발 브로커는 메모리 맵 세그먼트 파일 삭제가 실패해 브로커가 종료되는 Kafka 제약(KAFKA-1194) 때문에 시간 기반 삭제를 끄며, `.local/kafka`가 계속 커집니다. 재시작 영속성이 무제한 보관이나 호스트 장애에 대한 복제를 뜻하지 않습니다. 원본과 판단 저널은 DB/raw에 별도로 보존합니다. 현재 브로커는 단일 노드·replica 1이며 다중 호스트 고가용성은 후속 범위입니다.

일관된 네이티브 백업과 복원 검증:

```powershell
.\scripts\stop-local.ps1 -AppsOnly
.\scripts\backup-local.ps1
$wcBackup = (Get-Content .local/latest-backup.path -Raw).Trim()
.\scripts\verify-backup.ps1 -BackupPath $wcBackup
.\scripts\start-apps.ps1
```

백업 스크립트는 앱이 실행 중이면 중단합니다. 5개 DB의 dump와 raw, 파일별 SHA-256·테이블별 건수 명세를 보관합니다. 복원 검증은 별도의 임시 DB에 실제 restore하고 건수를 대조한 뒤 그 임시 DB만 제거합니다. 업무 DB에 덮어쓰지 않습니다. 실행한 검증에서 45개 테이블과 120개 백업 파일의 검사에 통과했습니다. 이후 데이터가 늘면 건수도 달라집니다.

이 백업은 DB/raw 복원 검증이며 Kafka 메시지 백업과 운영 전체 복구 시간 보장은 아닙니다. 별도 호스트 복원 시 DB 역할·권한과 서비스 인증 설정도 준비해야 합니다. 백업·secrets·수집 원본은 Git 추적에서 제외됩니다.

## 검증

```powershell
node scripts/smoke.mjs
node scripts/entity-smoke.mjs
node scripts/auth-smoke.mjs
.\scripts\persistence-check.ps1
```

첫 두 명령은 기존 수집·매핑·라벨 통합 검사 64개를 수행합니다. 인증 검사 23개는 여러 실제 테스트 계정으로 프로젝트 격리, 역할, CSRF, 세션 교체·폐기, 비밀번호 변경, 멱등성, 실제 판단자를 확인합니다. 총 87개 검사에 통과했습니다. 테스트 계정은 새 합성 프로젝트에만 참여합니다. 초기 관리자 비밀번호를 바꾼 경우 테스트 실행 터미널의 `WC_TEST_USER`, `WC_TEST_PASSWORD`를 지정합니다.

영속성 검사는 전체 앱·Kafka·PostgreSQL을 종료하고 재시작합니다. Kafka 메시지와 commit된 consumer offset, 로그인 세션, 멤버십, 수집 작업, 매핑, 라벨, 불변 판단 저널, 기록·원본 체크섬이 유지되는지 대조합니다. **실제 Windows 네이티브 환경에서 통과했습니다.** 작업 중인 세션에서 실행하면 서비스가 잠시 중단되므로 검증 시에만 실행합니다.

`.github/workflows/verify.yml`은 Java/React 빌드, 통합·권한 검사, 공통 계약 검사, Compose 컨테이너 전체 재생성 후 영속성 검사를 정의합니다. 이 PC에는 Docker가 없어 Compose 실행 결과는 CI에서 별도 확인해야 합니다. Windows 검증 결과를 Compose 검증 결과로 해석하지 않습니다.

OIDC/SSO, 계정 복구·관리자 비밀번호 재설정, MFA, 외부 HTTPS 배포, 복제 Kafka/DB, 대용량 부하·재해 복구 SLA는 이번 구현 범위에 포함되지 않습니다.
