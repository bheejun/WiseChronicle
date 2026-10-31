# WiseChronicle 원격 개발 인수인계

2026-10-21 KST 기준. 원격 세션에서 기존 작업을 이어받아 실행·수정·검증·커밋하는 절차입니다. **같은 Windows PC에 접속했다면 `C:\WiseChronicle`과 기존 로컬 데이터를 그대로 사용합니다. 다른 PC라면 저장소를 clone하고 실행 환경과 GitHub 인증을 새로 구성합니다.**

로그인·권한·영속 Kafka가 추가됐습니다. 최신 절차와 역할은 [영속 실행과 접근 제어](security-runtime.md)를 먼저 확인하세요. 앱 최초 계정은 `bheejun`, 초기 비밀번호 파일은 `.local/secrets/admin-password`입니다. 아래 GitHub CLI 인증과 앱 로그인은 별개입니다.

고객 배포는 [내부 설치형 운영 방침](operating-policy.md)을 따릅니다. `deploy/linux`의 [Linux 설치 패키지](linux-installation.md)는 개발 환경과 별도 설정·볼륨을 사용하며 기본 관리자명은 `admin`입니다. [요구 사양](capacity-planning.md)은 부하 시험 전 추정치입니다. 아직 Linux 실기동 결과가 없으므로 Windows 실행 검증과 혼동하지 않습니다.

## 1. 현재 상태

| 항목 | 기준 |
|---|---|
| 저장소 | https://github.com/bheejun/WiseChronicle — 비공개 모노레포 |
| 소유 계정 | `bheejun` |
| 기본 브랜치 | `main` |
| 초기 MVP 커밋 | `764fe9a` — 수집, 이벤트 저널, 대상 매핑 |
| 통합 타임라인 도입 커밋 | `b3f1d58` — 대상 통합 타임라인, 기록 라벨링 |
| 기존 작업 폴더 | `C:\WiseChronicle` |
| 로컬 웹 | http://127.0.0.1:5174/ |
| 문서 작성 시 실행 상태 | 웹 HTTP 200, API 8081~8084 모두 health `UP` |

이 문서 커밋 이후 `main`의 HEAD는 기능 커밋보다 앞설 수 있습니다. 접속 시 `git log -3 --oneline`과 health를 다시 확인하세요. 현재 실행 프로세스는 Windows 서비스로 등록한 구성이 아니므로 재부팅·로그오프 뒤에는 재시작이 필요할 수 있습니다.

이미 구현된 기능:

- 프로젝트·원천 등록, JSONL/텍스트 로그·CSV·PostgreSQL snapshot/polling·Git 커밋 수집.
- 원본/체크섬 보존, Kafka 정규화, 시계열 조회, 플랫폼 변경 저널, outbox/inbox.
- DB·로그 식별자 연결 제안, 원본 근거 검토, 승인·거절·철회.
- 승인 대상별 통합 타임라인, DB 관측 상태와 생성/수정 시각 주장 구분, 중복 제거, 조회 스냅샷.
- 프로젝트별 라벨 정의, 기록 1~100개에 라벨·판단 이유 적용, 철회, 당시 연결/기록 버전과 변경 이력 보존.

OIDC/SSO, 라벨 검수, 기간/흐름 라벨, 데이터셋 발행, 자동 매핑, 대상 병합/분할은 아직 구현하지 않았습니다. 현재 웹은 **로컬 계정과 프로젝트별 역할**을 지원합니다. 최초 관리자는 사용자를 만들고 프로젝트에 초대할 수 있습니다.

## 2. 같은 PC의 새 원격 세션에서 시작

PowerShell 7 터미널에서 실행합니다. 먼저 기존 작업을 확인하고, 변경 사항이 있다면 누구의 작업인지 확인한 뒤 이어가세요. 같은 체크아웃에서 두 세션이 동시에 파일을 수정하거나 커밋하지 않는 것이 좋습니다.

```powershell
Set-Location C:\WiseChronicle
git status --short --branch
git remote -v
git log -3 --oneline

foreach ($wcPort in 8081,8082,8083,8084) {
    Invoke-RestMethod "http://127.0.0.1:$wcPort/actuator/health"
}
```

API가 이미 `UP`이면 그대로 사용합니다. 빌드가 존재하지만 서비스가 내려가 있다면 아래를 실행합니다. 빌드가 없으면 5절의 전체 실행 순서를 먼저 따릅니다.

```powershell
.\scripts\start-infra.ps1
.\scripts\start-apps.ps1
```

### 새 터미널에서 도구를 못 찾는 경우

Codex 터미널과 일반 원격 터미널의 PATH는 다를 수 있습니다. 다음은 **이 PC에서 확인한 경로**이며 다른 PC에는 그대로 적용하지 않습니다.

| 도구 | 확인된 버전 | 기존 PC 위치 |
|---|---|---|
| PowerShell | 7.6.5 | `C:\Users\jhcho\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe` |
| JDK | Temurin 25.0.4.1 | `C:\Program Files\Eclipse Adoptium\jdk-25.0.4.101-hotspot` |
| Node.js / npm | 24.20.0 / 11.19.0 | `C:\Program Files\nodejs` |
| Git | 2.53.0.windows.3 | `C:\Users\jhcho\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd` |
| PostgreSQL 도구 | 18.6 | `C:\Program Files\PostgreSQL\18\bin` |
| GitHub CLI | 2.102.1 | `C:\WiseChronicle\.tools\github-cli\bin\gh.exe` |

기존 PC에서 PATH 보완이 필요할 때 현재 터미널에만 적용합니다.

```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-25.0.4.101-hotspot'
$env:WC_PG_BIN = 'C:\Program Files\PostgreSQL\18\bin'
$wcGitBin = 'C:\Users\jhcho\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd'
$env:Path = "$env:JAVA_HOME\bin;C:\Program Files\nodejs;$wcGitBin;$env:WC_PG_BIN;$env:Path"

java -version
node --version
npm --version
git --version
```

프로젝트의 Java 컴파일 대상은 **21**이며 기존 PC에서 빌드·실행한 JDK는 25입니다. Maven은 `backend/mvnw.cmd`가 3.9.11을 준비하므로 전역 Maven 설치는 필요하지 않습니다. Codex 캐시 경로는 앱 업데이트나 Windows 사용자에 따라 달라질 수 있습니다.

## 3. GitHub 인증과 커밋 작성자

현재 PC의 `bheejun` 인증은 GitHub CLI의 Windows 자격 증명 저장소에 있습니다. **다른 Windows 사용자나 다른 PC에는 자동으로 전달되지 않습니다.** Codex의 GitHub 커넥터 계정과 터미널의 `gh` 계정도 별개입니다.

기존 PC:

```powershell
Set-Location C:\WiseChronicle
$wcGh = Join-Path (Get-Location) '.tools\github-cli\bin\gh.exe'
& $wcGh auth status
& $wcGh api user --jq .login       # bheejun인지 확인
```

새 PC에서는 GitHub CLI를 설치한 후 `$wcGh = (Get-Command gh).Source`로 지정합니다. 로그인하지 않았거나 다른 계정이라면 실제 사용할 계정으로 인증하고 다시 확인합니다.

```powershell
& $wcGh auth login --hostname github.com --git-protocol https --web
& $wcGh api user --jq .login
& $wcGh auth setup-git
```

표시된 **새 코드**를 https://github.com/login/device 에 입력하고 `bheejun`으로 로그인한 뒤 **Authorize GitHub CLI**까지 완료해야 합니다. 만료·거절된 코드나 이전 대화의 코드는 재사용하지 않습니다. 비밀번호·PAT·인증 토큰을 채팅이나 저장소 파일에 적지 않습니다.

이번에 추가한 `.github/workflows/verify.yml`을 push하려면 GitHub CLI 인증에 `workflow` 범위가 필요합니다. 현재 PC에서 확인한 인증에는 이 범위가 없습니다. 워크플로 업로드 시 `& $wcGh auth refresh --hostname github.com --scopes workflow`를 실행하고 본인이 브라우저 승인을 완료한 뒤 push합니다. 일반 코드 변경과 로컬 실행에는 이 추가 인증이 필요하지 않습니다.

작성자 설정은 해당 저장소에만 적용합니다. 커밋 작성자 설정과 GitHub push 권한은 서로 다릅니다.

```powershell
git config --local user.name bheejun
git config --local user.email 128471362+bheejun@users.noreply.github.com
git remote -v                    # https://github.com/bheejun/WiseChronicle.git
```

## 4. 다른 PC에 새로 구성

Windows에서 PowerShell 7, Git, JDK 21 이상, Node.js 24, PostgreSQL 18 도구, GitHub CLI를 준비합니다. 위 표의 버전은 기존 PC의 검증 버전입니다. PostgreSQL 설치 프로그램의 기본 DB 서버를 프로젝트용으로 사용하지 않아도 됩니다. 스크립트가 별도 클러스터를 만듭니다.

먼저 3절대로 GitHub 인증을 완료합니다. 기존 `C:\WiseChronicle` 폴더가 없다면:

```powershell
Set-Location C:\
gh repo clone bheejun/WiseChronicle WiseChronicle
Set-Location C:\WiseChronicle
git config --local user.name bheejun
git config --local user.email 128471362+bheejun@users.noreply.github.com
```

clone에는 소스·설계·예제 파일만 포함됩니다. `.local`의 DB/원본/실행 로그/검증 결과, `.tools`, `node_modules`, Maven 빌드 결과, GitHub 인증은 포함되지 않습니다. 새 환경에서는 5절 실행 후 7절의 통합 검증으로 예제 워크스페이스를 생성하면 됩니다.

이 스크립트들은 Windows용입니다. Linux/WSL에서는 PowerShell 네이티브 실행 절차를 그대로 사용하지 않습니다. `compose.yml`로 컨테이너 구성이 제공되지만 **실제 Compose 실행은 아직 검증하지 않았습니다**. 기존 PC에는 Docker가 설치되어 있지 않습니다. Compose 경로와 기존 볼륨 업그레이드는 [README 실행 절차](../README.md#실행)를 참고하세요.

## 5. 빌드와 실행

아래는 새 환경의 첫 실행 또는 기존 환경의 전체 재빌드 순서입니다. 각 단계가 성공한 것을 확인하고 다음 단계로 진행합니다. 특히 PowerShell의 외부 명령 실패는 항상 스크립트를 자동 중단시키지 않으므로 종료 코드를 확인합니다.

```powershell
Set-Location C:\WiseChronicle
# 기존 앱이 있으면 먼저 정지. DB/Kafka와 저장 데이터는 유지됩니다.
.\scripts\stop-local.ps1 -AppsOnly

Set-Location backend
.\mvnw.cmd package
if ($LASTEXITCODE -ne 0) { throw 'Backend build failed' }

Set-Location ..\frontend
npm ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }

Set-Location ..
.\scripts\start-infra.ps1
.\scripts\start-apps.ps1
```

네이티브 실행에서 `start-apps.ps1`은 수집 워커를 포함한 API 네 개와 Vite 개발 서버를 실행합니다. FE 수정은 Vite가 반영하고, BE 수정은 JAR 재빌드·재시작이 필요합니다. `start-apps.ps1`은 이미 실행 중인 프로세스를 재사용하므로, 코드 수정 후 이 명령만 다시 실행해도 새 JAR로 교체되지는 않습니다.

| 서비스 | 주소/포트 | 저장소/역할 |
|---|---|---|
| web | `127.0.0.1:5174` | React, Vite API 프록시 |
| control | `127.0.0.1:8081` | `wc_control`, 프로젝트·원천 |
| ingestion | `127.0.0.1:8082` | `wc_ingestion`, 수집 작업·원본 저장 |
| history | `127.0.0.1:8083` | `wc_history`, 정규화·이력·원본 조회 |
| mapping | `127.0.0.1:8084` | `wc_mapping`, 매핑·대상 조회·라벨 |
| PostgreSQL | `127.0.0.1:55433` | `.local/postgres`, 별도 개발 클러스터 |
| 원천 예제 DB | 동일 PostgreSQL | `wc_fixture`, `wc_reader`로 수집 |
| 네이티브 Kafka | `127.0.0.1:19092` | `.local/kafka`, 주소는 `.local/kafka.bootstrap` |

```powershell
Get-Content .local/kafka.bootstrap
foreach ($wcPort in 8081,8082,8083,8084) {
    Invoke-RestMethod "http://127.0.0.1:$wcPort/actuator/health"
}
```

Kafka 주소를 코드나 문서의 이전 포트로 고정하지 마세요. `start-apps.ps1`이 현재 bootstrap 파일을 읽습니다. 터미널에 이전 `KAFKA_BOOTSTRAP_SERVERS`가 남아 있으면 그것이 우선하므로, **네이티브 Kafka를 쓸 때만** 필요에 따라 `Remove-Item Env:KAFKA_BOOTSTRAP_SERVERS -ErrorAction SilentlyContinue`로 이전 값을 지운 뒤 앱을 시작합니다.

### 환경변수

기본 로컬 DB 역할/예제 비밀번호는 [README](../README.md#개발-구성)와 각 서비스의 `application.yml`에 있습니다. `.env.example`도 참고하세요. 네이티브 PowerShell 스크립트는 **`.env`를 자동으로 불러오지 않습니다**. `WC_BOOTSTRAP_ADMIN_USER`, `WC_COOKIE_SECURE` 등은 앱을 시작할 PowerShell의 `$env:...`에 설정합니다. 서비스 인증 파일은 `start-apps.ps1`이 적용합니다. Compose는 `.env`를 사용합니다.

`DB_URL`, `DB_USER`, `DB_PASSWORD`, `PORT`를 공통 터미널에 일괄 설정하면 네 API가 같은 값으로 실행될 수 있습니다. 기본 실행에서는 서비스별 `application.yml` 기본값을 사용하세요. 사용자 지정 원천 DB는 ingestion의 `SOURCE_DB_URL/USER/PASSWORD`, Git 경로는 `GIT_REPOSITORY`로 설정합니다.

## 6. 원격 브라우저와 로컬 데이터

원격 데스크톱으로 개발 PC 화면을 보고 있다면 그 PC의 브라우저에서 `http://127.0.0.1:5174/`를 엽니다. 내 노트북 브라우저의 `127.0.0.1`은 노트북 자신을 가리킵니다. SSH 원격 개발이라면 에디터에서 **원격 5174 포트만 전달**하거나, SSH 접속이 이미 설정된 경우 클라이언트에서 다음 형태로 연결합니다.

```text
ssh -N -L 5174:127.0.0.1:5174 <개발PC사용자>@<개발PC주소>
```

웹 프록시가 세션 쿠키와 CSRF 헤더를 각 API로 전달하므로 API 네 개를 직접 노출할 필요가 없습니다. 원격 개발에는 기존 포트 전달을 사용합니다. 외부 배포에는 HTTPS와 네트워크 접근 정책을 별도로 구성하세요.

보존해야 하는 로컬 상태:

- `.local/postgres`: 프로젝트·원천·이력·매핑·라벨·계정·세션 데이터.
- `.local/kafka`: 영속 브로커 클러스터 ID·메시지·consumer offset.
- `.local/secrets`: 서비스 인증 파일·최초 관리자 비밀번호. Git에 올리지 않습니다.
- `.local/raw`: 수집 원본. DB만 복구하고 이 디렉터리를 놓치면 원본 확인이 실패합니다.
- `.local/*.out.log`, `*.err.log`, `postgres.log`: 실행 진단 로그.
- `.local/*.process.json`: 해당 PC의 프로세스 ID·시작 시각. 다른 PC로 옮겨 재사용하지 않습니다.
- `fixtures/git`: 실행 스크립트가 만드는 예제 Git 저장소. 코드 저장소와 별개이며 Git 추적에서 제외됩니다.

**네이티브 Kafka도 이제 영속 브로커입니다.** `.local/kafka`의 메타데이터·메시지·consumer offset이 전체 재시작 후에도 유지되는 것을 검증했습니다. 기본 Kafka 보존 기간은 7일이지만, Windows 네이티브 브로커는 세그먼트 삭제 시 브로커가 종료되는 Kafka 제약 때문에 시간 기반 삭제를 끕니다. 원본·판단 저널의 장기 보관은 DB/raw가 담당합니다. 일반 BE 수정에는 `-AppsOnly` 종료를 사용해 Kafka를 유지하세요. 전체 종료는 `.\scripts\stop-local.ps1`입니다. 대기 수집 작업이 없는지 확인한 후 실행합니다.

다른 PC로 기존 데이터를 옮겨야 한다면 PostgreSQL 백업/복원과 raw 파일 이전을 함께 계획합니다. 실행 중인 `.local/postgres` 디렉터리를 단순 복사하거나 개발 데이터를 GitHub에 올리지 않습니다. 기존 PC의 다른 프로젝트 프로세스나 DB는 정지하지 않습니다.

## 7. 검증과 예제 워크스페이스

앱 실행 후 저장소 루트에서:

```powershell
node scripts/smoke.mjs
if ($LASTEXITCODE -ne 0) { throw 'Ingestion smoke failed' }
node scripts/entity-smoke.mjs
if ($LASTEXITCODE -ne 0) { throw 'Entity and annotation smoke failed' }
```

`entity-smoke.mjs`가 내부에서 `mapping-smoke.mjs`를 실행하므로 위 두 명령으로 **수집 19 + 매핑 22 + 대상/라벨 23 = 통합 검증 64개**를 수행합니다. 별도로 매핑만 점검하려면 `node scripts/mapping-smoke.mjs`를 사용합니다. 테스트는 새 프로젝트와 합성 예제 데이터를 만들고 남깁니다. 기존 프로젝트의 업무 데이터를 대상으로 실행하지 않습니다.

```powershell
Get-Content .local/entity-result.json
Get-Content .local/smoke-result.json
```

`entity-result.json`의 `project`, `entity`, `mappingId`, `annotationId`가 최신 통합 예제입니다. `mapping-result.json`은 매핑 검증 직후의 결과이므로, 이어서 수행한 entity 검증에서 그 매핑이 철회되어 있을 수 있습니다. 브라우저에서 해당 프로젝트를 고르고 **대상 타임라인 · 라벨**로 들어가면 됩니다. 이름이 같은 테스트 프로젝트가 여러 개라면 ID도 확인하세요.

JSON Schema 검증에는 Python과 `scripts/requirements-dev.txt`가 필요합니다. Python이 설치된 새 환경에서는 프로젝트 전용 가상환경을 사용합니다.

```powershell
python -m venv .local/venv
.\.local\venv\Scripts\python.exe -m pip install -r scripts/requirements-dev.txt
.\.local\venv\Scripts\python.exe scripts/validate-contracts.py
```

기존 PC에서는 PATH의 `python`이 Microsoft Store 실행 별칭으로 연결됩니다. 이미 준비한 런타임과 프로젝트 전용 패키지를 사용할 수 있습니다.

```powershell
$wcPython = 'C:\Users\jhcho\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
$env:PYTHONPATH = Join-Path (Get-Location) '.local/python-packages'
& $wcPython scripts/validate-contracts.py
```

이전 검증은 단위 테스트 6개, 통합 64개, 공통 계약 77개 레코드 통과입니다. 계약 검증 건수는 `.local/*-records.json`의 존재와 테스트 결과에 따라 달라집니다. 데스크톱·390px 모바일에서 라벨 생성·적용·철회도 확인했습니다. 운영 부하 시험과 Compose 실행 검증은 남아 있습니다.

DB 불변성 검증은 `scripts/mapping-db-check.sql`, `scripts/annotation-db-check.sql`을 `wc_mapping`에 실행합니다. 스크립트 내부의 의도적 쓰기는 롤백됩니다. 샘플 실행:

```powershell
$wcSavedPassword = $env:PGPASSWORD
try {
    $env:PGPASSWORD = 'local-mapping'   # 저장소의 로컬 개발용 기본값
    & "$env:WC_PG_BIN\psql.exe" -h 127.0.0.1 -p 55433 -U wc_mapping -d wc_mapping -v ON_ERROR_STOP=1 -f scripts/annotation-db-check.sql
} finally {
    $env:PGPASSWORD = $wcSavedPassword
}
```

위 명령 전에 `WC_PG_BIN`을 2절대로 설정합니다. `.\scripts\recovery-check.ps1`은 history 프로세스를 실제로 중단했다가 재시작하는 추가 검증이므로, `smoke.mjs` 이후 필요할 때만 실행합니다.

## 8. 코드에서 먼저 볼 위치

| 작업 | 파일/디렉터리 |
|---|---|
| 전체 화면·탭 | `frontend/src/App.tsx` |
| 매핑 제안·검토 화면 | `frontend/src/MappingWorkbench.tsx` |
| 통합 타임라인·라벨 화면 | `frontend/src/EntityWorkbench.tsx`, `entity.css` |
| 개발/컨테이너 API 경로 | `frontend/vite.config.ts`, `frontend/nginx.conf.template` |
| 승인 상태·결정 저널 | `backend/mapping-service/.../mapping/Mappings.java` |
| 승인 식별자 범위·통합 조회 중계 | 같은 패키지의 `Entities.java`, `HistoryGateway.java` |
| 라벨 생성·적용·철회 | 같은 패키지의 `Annotations.java`, `EntityController.java` |
| 식별자 인덱스 기반 조회·선택 검증 | `backend/history-service/.../history/EntityRecordsController.java` |
| 시각 해석·정규화 | 같은 패키지의 `TemporalNormalizer.java` |
| 공통 API 인증·오류·outbox | `backend/common/src/main/java/io/wisechronicle/common/` |

위 `...`는 `src/main/java/io/wisechronicle`입니다. DB 변경은 각 서비스의 `src/main/resources/db/migration/`에 **새 Flyway 마이그레이션**을 추가합니다. 최신 번호는 history V5, mapping V4, control V4, ingestion V3입니다. 이미 적용한 SQL 파일을 수정하면 checksum 검증이 실패할 수 있습니다.

설계 원칙:

- 원본 이력, 매핑 근거, 라벨 적용 당시 근거와 판단 이벤트는 불변입니다. 정정은 새 결정/철회로 남깁니다.
- 서비스마다 DB를 소유하며 다른 서비스 DB를 직접 조인하지 않습니다. 통합 조회는 mapping → history API로 수행합니다.
- 라벨 명령은 현재 mapping-service에 있습니다. 매핑 철회와 라벨 적용의 경합을 같은 짧은 프로젝트 잠금으로 제어하기 위한 배치입니다. 네트워크 조회는 잠금 밖에서 하고 저장 직전 승인 버전을 재검사합니다.
- 매핑/라벨 판단은 공통 프로젝트 revision과 Kafka stream key를 공유합니다. 개별 저널 테이블의 번호에는 간격이 생길 수 있습니다.
- 타임라인의 15분 조회 스냅샷·매핑 버전을 선택 시 고정하고, 오래된 연결로 새 라벨을 적용하지 않습니다. 매핑 변경은 기존 라벨을 삭제하지 않고 근거 재검토 상태로 표시합니다.

상세 API·구현 한도는 [대상 타임라인과 라벨링](entity-labeling.md), 현재 MSA는 [실행 구조](msa-runtime.md), 장기 목표는 [MVP 목표 설계](mvp-architecture.md)를 먼저 읽습니다. 목표 설계의 모든 기능이 구현된 것은 아닙니다.

## 9. 수정 후 커밋과 업로드

작업을 시작할 때 변경 사항을 확인한 뒤 최신 브랜치를 받습니다. 아래 절차는 작업 폴더가 깨끗한 경우입니다. 기존 변경이 있으면 먼저 그 작업을 보존·정리합니다.

```powershell
git status --short --branch
git fetch origin
git switch main
git pull --ff-only
git switch -c feat/next-improvement    # 실제 작업에 맞는 새 브랜치 이름 사용
```

수정 범위에 맞춰 빌드/검증한 다음 변경한 파일만 stage합니다. 아래 파일명과 커밋 메시지는 예시입니다.

```powershell
git diff --check
git diff --stat
git status --short
git add -- docs/HANDOFF.md           # 실제 변경한 파일 경로로 교체
git diff --cached --check
git diff --cached --stat
git commit -m "Describe the concrete change"
git push -u origin HEAD
git status --short --branch
```

기능 브랜치는 검토 후 `main`에 반영합니다. push가 non-fast-forward로 거절되면 원격 변경을 먼저 확인하고 통합하세요. 인수인계 과정에서 기존 작업을 `reset --hard`하거나 원격을 force push하지 않습니다. `.gitignore`는 `.local`, `.tools`, `.env`와 변형 파일, 의존성/빌드 결과를 제외합니다. 토큰·실제 DB 비밀번호·수집 원본은 커밋하지 않습니다.

## 10. 자주 막히는 지점

| 증상 | 확인할 항목 |
|---|---|
| JAR 재패키징/이름 변경 실패 | 실행 중인 JAR 잠금. `stop-local.ps1 -AppsOnly` 후 재빌드 |
| 새 터미널에서 java/git/gh가 없음 | 2·3절의 실제 경로, 현재 사용자, PATH 확인 |
| private repo를 못 찾거나 push 실패 | `gh api user --jq .login` 결과와 origin URL, Git 자격 증명 설정 확인 |
| Kafka 연결 실패 | `.local/kafka.bootstrap`와 남아 있는 `KAFKA_BOOTSTRAP_SERVERS` 비교. 인프라 확인 후 앱 재시작 |
| 포트 충돌 | WiseChronicle이 쓰는 5174/55433/8081~8084의 소유 프로세스 확인. 다른 프로젝트를 임의 종료하지 않기 |
| API 401/403 | 로그인 세션, 프로젝트 역할, 변경 요청의 CSRF 토큰 확인. API key만으로 공개 API에 접근할 수 없음 |
| 브라우저에서 타임라인이 비어 있음 | 프로젝트 선택, 수집 작업 완료, 정규화 로그, 매핑 APPROVED 상태 확인 |
| 라벨 적용 409/410 | 매핑 변경 또는 스냅샷 만료. 최신 타임라인에서 다시 선택 |
| 철회 412 | 다른 요청이 버전을 변경함. 최신 판단을 확인하고 다시 시도 |
| 원본 근거 조회 실패 | `.local/raw` 보존 여부와 체크섬 오류, history 로그 확인 |
| Flyway 오류 | 이미 적용한 파일 수정 여부, 각 서비스 전용 DB 접속 여부 확인 |

```powershell
Get-Content .local/history.out.log -Tail 80
Get-Content .local/mapping.out.log -Tail 80
Get-Content .local/ingestion.err.log -Tail 80
```

## 11. 다음 개발 세션에 전달할 요청

아래 내용을 새 개발 세션에 붙여 넣으면 현재 기능과 로컬 데이터를 보존하면서 다음 작업을 시작할 수 있습니다.

```text
WiseChronicle 작업을 이어받아 주세요.
저장소는 https://github.com/bheejun/WiseChronicle 이고 기존 Windows 경로는 C:\WiseChronicle 입니다.
먼저 docs/HANDOFF.md, README.md, docs/entity-labeling.md를 읽고 Git 상태와 실행 중인 서비스를 확인하세요.
현재는 승인된 DB·로그 통합 타임라인·라벨링, 영속 Kafka, 사용자 로그인·프로젝트별 권한까지 구현돼 있습니다. docs/security-runtime.md도 읽으세요.
기존 .local DB/raw 데이터와 다른 프로젝트 프로세스를 보존하고, 새 작업 범위에 맞게 수정·검증하세요.
커밋 전 diff와 GitHub CLI 계정(bheejun)을 확인하고, 변경 파일만 포함해 커밋하세요.
다음 구현할 작업은: [여기에 구체적인 작업을 적으세요]
```
