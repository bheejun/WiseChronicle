# WiseChronicle 원격 개발 인수인계

2026-10-31 KST 기준. 원격 세션에서 기존 작업을 이어받아 실행·수정·검증·커밋하는 절차입니다. **개발·검증 환경은 Docker Compose(Linux 컨테이너)만 사용합니다.** 같은 PC라면 기존 체크아웃과 Compose named volume을 그대로 사용하고, 다른 PC라면 저장소를 clone하고 Docker와 GitHub 인증을 새로 구성합니다. 이전 Windows 네이티브 실행(PowerShell 스크립트, `.local/postgres`·`.local/kafka`)은 더 이상 지원하지 않습니다.

로그인·권한·영속 Kafka가 추가됐습니다. 최신 절차와 역할은 [영속 실행과 접근 제어](security-runtime.md)를 먼저 확인하세요. 앱 최초 계정은 `bheejun`이며 초기 비밀번호는 Compose `secrets` volume에 있습니다(4절). 아래 GitHub CLI 인증과 앱 로그인은 별개입니다.

고객 배포는 [내부 설치형 운영 방침](operating-policy.md)을 따릅니다. `deploy/linux`의 [Linux 설치 패키지](linux-installation.md)는 개발용 `compose.yml`과 별도 설정·볼륨을 사용하며 기본 관리자명은 `admin`입니다. [요구 사양](capacity-planning.md)은 부하 시험 전 추정치입니다.

## 1. 현재 상태

| 항목 | 기준 |
|---|---|
| 저장소 | https://github.com/bheejun/WiseChronicle — 비공개 모노레포 |
| 소유 계정 | `bheejun` |
| 기본 브랜치 | `main` |
| 초기 MVP 커밋 | `764fe9a` — 수집, 이벤트 저널, 대상 매핑 |
| 통합 타임라인 도입 커밋 | `b3f1d58` — 대상 통합 타임라인, 기록 라벨링 |
| 기존 작업 폴더 | `C:\WiseChronicle` |
| 로컬 웹 | http://127.0.0.1:5175/ |
| 실행 방식 | `docker compose --profile apps` (Compose 프로젝트 이름 `wisechronicle`) |

이 문서 커밋 이후 `main`의 HEAD는 기능 커밋보다 앞설 수 있습니다. 접속 시 `git log -3 --oneline`과 `docker compose --profile apps ps`를 다시 확인하세요. 컨테이너는 `restart: unless-stopped`이므로 Docker가 다시 시작되면 함께 올라옵니다.

이미 구현된 기능:

- 프로젝트·원천 등록, JSONL/텍스트 로그·CSV·PostgreSQL snapshot/polling·Git 커밋 수집.
- 원본/체크섬 보존, Kafka 정규화, 시계열 조회, 플랫폼 변경 저널, outbox/inbox.
- DB·로그 식별자 연결 제안, 원본 근거 검토, 승인·거절·철회.
- 승인 대상별 통합 타임라인, DB 관측 상태와 생성/수정 시각 주장 구분, 중복 제거, 조회 스냅샷.
- 프로젝트별 라벨 정의, 기록 1~100개에 라벨·판단 이유 적용, 철회, 당시 연결/기록 버전과 변경 이력 보존.

- 2026-12-14 추가분은 [수집 모델·객체 관리·검수·발행](resource-studio.md)에 정리했습니다. mapping DB의 Flyway V5와 변경된 수집기 및 웹 프록시를 함께 반영하세요. 개발 Compose에서 `node scripts/studio-smoke.mjs`는 별도 예제 프로젝트와 테스트 사용자를 생성합니다.

OIDC/SSO, 기간·흐름 라벨, 자동 매핑, 대상 병합·분할은 후속 범위입니다. 현재 웹은 **로컬 계정과 프로젝트별 역할**을 지원합니다. 최초 관리자는 사용자를 만들고 프로젝트에 초대할 수 있습니다.

## 2. 같은 PC의 새 원격 세션에서 시작

POSIX 셸(Linux·macOS·WSL·Git Bash)에서 실행합니다. 먼저 기존 작업을 확인하고, 변경 사항이 있다면 누구의 작업인지 확인한 뒤 이어가세요. 같은 체크아웃에서 두 세션이 동시에 파일을 수정하거나 커밋하지 않는 것이 좋습니다.

```sh
git status --short --branch
git remote -v
git log -3 --oneline
docker compose --profile apps ps
```

모든 서비스가 `healthy`이면 그대로 사용합니다. 내려가 있거나 코드가 바뀌었다면 아래 한 줄로 빌드·기동합니다. 백엔드 JAR와 웹 번들은 이미지 빌드 단계(`backend/Dockerfile`, `frontend/Dockerfile`)에서 컨테이너 안에서 만들어집니다.

```sh
docker compose --profile apps up -d --build --wait
```

### 호스트 도구

| 도구 | 용도 | 필수 |
|---|---|---|
| Docker Engine 또는 Docker Desktop(Compose v2, Linux 컨테이너) | 빌드·실행 전체 | 필수 |
| Git, GitHub CLI | 소스·커밋·PR | 필수 |
| Node.js 24 | `scripts/*.mjs` 통합 검증 | 검증 시 |
| POSIX `sh` | `scripts/*.sh` 복구·영속성·백업 검증 | 검증 시 |
| Python 3 | `scripts/validate-contracts.py`, Linux 패키지 테스트 | 선택 |

JDK·Maven·PostgreSQL 도구·PowerShell은 필요하지 않습니다. Windows의 Docker Desktop에서 새 터미널이 `docker`를 못 찾으면 `C:\Program Files\Docker\Docker\resources\bin`이 PATH에 있는지 확인합니다.

## 3. GitHub 인증과 커밋 작성자

현재 PC의 `bheejun` 인증은 GitHub CLI의 자격 증명 저장소에 있습니다. **다른 OS 사용자나 다른 PC에는 자동으로 전달되지 않습니다.** 에디터·에이전트의 GitHub 커넥터 계정과 터미널의 `gh` 계정도 별개입니다.

```sh
gh auth status
gh api user --jq .login       # bheejun인지 확인
```

로그인하지 않았거나 다른 계정이라면 실제 사용할 계정으로 인증하고 다시 확인합니다.

```sh
gh auth login --hostname github.com --git-protocol https --web
gh api user --jq .login
gh auth setup-git
```

표시된 **새 코드**를 https://github.com/login/device 에 입력하고 `bheejun`으로 로그인한 뒤 **Authorize GitHub CLI**까지 완료해야 합니다. 만료·거절된 코드나 이전 대화의 코드는 재사용하지 않습니다. 비밀번호·PAT·인증 토큰을 채팅이나 저장소 파일에 적지 않습니다.

`.github/workflows/*.yml`을 변경해 push하려면 GitHub CLI 인증에 `workflow` 범위가 필요합니다. 없다면 `gh auth refresh --hostname github.com --scopes workflow`를 실행하고 본인이 브라우저 승인을 완료한 뒤 push합니다. 일반 코드 변경과 로컬 실행에는 이 추가 인증이 필요하지 않습니다.

작성자 설정은 해당 저장소에만 적용합니다. 커밋 작성자 설정과 GitHub push 권한은 서로 다릅니다.

```sh
git config --local user.name bheejun
git config --local user.email 128471362+bheejun@users.noreply.github.com
git remote -v                    # https://github.com/bheejun/WiseChronicle.git
```

## 4. 다른 PC에 새로 구성

Docker(Compose v2 포함), Git, GitHub CLI를 설치하고 3절대로 GitHub 인증을 완료합니다. 검증 스크립트를 돌릴 PC에는 Node.js 24도 설치합니다.

```sh
gh repo clone bheejun/WiseChronicle WiseChronicle
cd WiseChronicle
git config --local user.name bheejun
git config --local user.email 128471362+bheejun@users.noreply.github.com
docker compose --profile apps up -d --build --wait
```

clone에는 소스·설계·예제 파일만 포함됩니다. DB/Kafka/원본/secrets는 Docker named volume에 있으므로 다른 PC로 전달되지 않습니다. 새 환경에서는 첫 `up` 때 일회성 `init` 서비스가 새 서비스 키·초기 관리자 비밀번호·예제 Git 저장소를 만들고, 7절의 통합 검증으로 예제 워크스페이스를 생성하면 됩니다. 초기 비밀번호 확인:

```sh
docker compose --profile apps run --rm --no-deps --entrypoint sh init -c 'cat /secrets/admin-password'
```

## 5. 빌드와 실행

```sh
docker compose --profile apps up -d --build --wait   # 첫 실행 또는 코드 변경 후 재빌드·교체(데이터 유지)
docker compose --profile apps ps                     # 상태·health
docker compose --profile apps logs -f history        # 서비스 로그
docker compose --profile apps restart mapping        # 한 서비스만 재시작
docker compose --profile apps down                   # 전체 종료(volume 유지)
```

`--wait`는 각 백엔드의 `/actuator/health/readiness`가 `UP`이 될 때까지 기다립니다. FE·BE 수정 모두 이미지 재빌드(`up -d --build`)로 반영됩니다. `down -v`는 이 프로젝트의 volume(DB·Kafka·원본·secrets)을 모두 삭제하므로 초기화가 목적일 때만 사용합니다.

| 서비스 | 호스트 주소 | 저장소/역할 |
|---|---|---|
| web | `127.0.0.1:5175` (`WC_WEB_PORT`) | React 정적 번들, Nginx API 프록시 |
| control | `127.0.0.1:8081` | `wc_control`, 프로젝트·원천·계정 |
| ingestion | `127.0.0.1:8082` | `wc_ingestion`, 수집 작업·원본 저장 |
| collector-files / collector-db | (내부) | 파일·Git / PostgreSQL 수집 워커 |
| history | `127.0.0.1:8083` | `wc_history`, 이력·원본 조회 |
| normalizer | (내부) | Kafka 정규화 워커 |
| mapping | `127.0.0.1:8084` | `wc_mapping`, 매핑·대상 조회·라벨 |
| PostgreSQL | `127.0.0.1:55433` | `postgres-data` volume |
| 원천 예제 DB | 동일 PostgreSQL | `wc_fixture`, `wc_reader`로 수집 |
| Kafka | `127.0.0.1:9092` (컨테이너 간 `kafka:29092`) | `kafka-data` volume |

### 환경변수

Compose는 저장소 루트의 `.env`를 읽습니다([`.env.example`](../.env.example)). `WC_BOOTSTRAP_ADMIN_USER`(첫 실행 전), `WC_COOKIE_SECURE`(HTTPS), `WC_POSTGRES_PORT`를 지정할 수 있습니다. Windows에서 55433이 Hyper-V 예약 포트 범위(`netsh int ipv4 show excludedportrange protocol=tcp`)에 걸려 `ports are not available` 오류가 나면 `.env`에 `WC_POSTGRES_PORT=55350`처럼 범위 밖 포트를 지정합니다. 기본 로컬 DB 역할/예제 비밀번호는 [README](../README.md#개발-구성)와 각 서비스의 `application.yml`에 있습니다. 서비스별 DB 주소·Kafka 주소·secret 경로는 `compose.yml`이 컨테이너에 설정합니다.

## 6. 원격 브라우저와 로컬 데이터

원격 데스크톱으로 개발 PC 화면을 보고 있다면 그 PC의 브라우저에서 `http://127.0.0.1:5175/`를 엽니다. 내 노트북 브라우저의 `127.0.0.1`은 노트북 자신을 가리킵니다. SSH 원격 개발이라면 에디터에서 **원격 5175 포트만 전달**하거나, SSH 접속이 이미 설정된 경우 클라이언트에서 다음 형태로 연결합니다.

```text
ssh -N -L 5175:127.0.0.1:5175 <개발PC사용자>@<개발PC주소>
```

웹 프록시가 세션 쿠키와 CSRF 헤더를 각 API로 전달하므로 API 네 개를 직접 노출할 필요가 없습니다. 외부 배포에는 HTTPS와 네트워크 접근 정책을 별도로 구성하세요.

보존해야 하는 로컬 상태(Compose named volume, `docker volume ls --filter label=com.docker.compose.project=wisechronicle`):

- `postgres-data`: 프로젝트·원천·이력·매핑·라벨·계정·세션 데이터.
- `kafka-data`: 브로커 메타데이터·메시지·consumer offset.
- `raw-data`: 수집 원본. DB만 복구하고 이 volume을 놓치면 원본 확인이 실패합니다.
- `secrets`: 서비스 키·최초 관리자 비밀번호. Git에 올리지 않습니다.
- `git-fixture`: `init` 서비스가 만드는 예제 Git 저장소. 코드 저장소와 별개입니다.
- `.local/*-result.json`, `.local/secrets/persistence-proof.json`: 호스트에서 실행한 검증 결과. Git 추적에서 제외됩니다.

Kafka 기본 보존 기간은 7일입니다. 원본·판단 저널의 장기 보관은 DB/raw가 담당합니다. 다른 PC로 기존 데이터를 옮겨야 한다면 `sh scripts/backup.sh create <새 디렉터리>`로 cold 백업을 만들고 `verify`로 확인한 뒤 전달합니다([영속 실행 안내](security-runtime.md#영속성이전백업)). 실행 중인 volume을 단순 복사하거나 개발 데이터를 GitHub에 올리지 않습니다. 같은 PC의 다른 프로젝트 컨테이너·DB는 정지하지 않습니다.

## 7. 검증과 예제 워크스페이스

앱 실행 후 저장소 루트에서, 생성된 관리자 비밀번호와 서비스 키를 현재 셸에만 전달하고 실행합니다.

```sh
export WC_TEST_PASSWORD="$(docker compose exec -T control sh -c 'cat /run/secrets/admin-password')"
export WC_SERVICE_KEY="$(docker compose exec -T control sh -c 'cat /run/secrets/service-key')"
node scripts/smoke.mjs
node scripts/entity-smoke.mjs
node scripts/auth-smoke.mjs
```

`entity-smoke.mjs`가 내부에서 `mapping-smoke.mjs`를 실행하므로 앞의 두 명령으로 **수집 19 + 매핑 22 + 대상/라벨 23 = 통합 검증 64개**, `auth-smoke.mjs`로 인증·권한 23개를 수행합니다. 별도로 매핑만 점검하려면 `node scripts/mapping-smoke.mjs`를 사용합니다. 테스트는 새 프로젝트와 합성 예제 데이터를 만들고 남깁니다. 기존 프로젝트의 업무 데이터를 대상으로 실행하지 않습니다.

```sh
cat .local/entity-result.json
cat .local/smoke-result.json
```

`entity-result.json`의 `project`, `entity`, `mappingId`, `annotationId`가 최신 통합 예제입니다. `mapping-result.json`은 매핑 검증 직후의 결과이므로, 이어서 수행한 entity 검증에서 그 매핑이 철회되어 있을 수 있습니다. 브라우저에서 해당 프로젝트를 고르고 **대상 타임라인 · 라벨**로 들어가면 됩니다. 이름이 같은 테스트 프로젝트가 여러 개라면 ID도 확인하세요.

서비스를 실제로 중단·재생성하는 추가 검증입니다. 실행 중 서비스가 잠시 중단됩니다.

```sh
sh scripts/recovery-check.sh       # smoke 이후: history·normalizer 정지 중 수집 → 재시작 후 Kafka backlog 반영
sh scripts/persistence-check.sh    # auth-smoke 이후: 모든 컨테이너 재생성 후 데이터·세션·Kafka offset 대조
```

JSON Schema 검증에는 Python과 `scripts/requirements-dev.txt`가 필요합니다. 프로젝트 전용 가상환경을 사용합니다.

```sh
python3 -m venv .local/venv
.local/venv/bin/python -m pip install -r scripts/requirements-dev.txt   # Windows Git Bash: .local/venv/Scripts/python
.local/venv/bin/python scripts/validate-contracts.py
```

계약 검증 건수는 `.local/*-records.json`의 존재와 테스트 결과에 따라 달라집니다. 운영 부하 시험은 남아 있습니다.

DB 불변성 검증은 `scripts/mapping-db-check.sql`, `scripts/annotation-db-check.sql`을 `wc_mapping`에 실행합니다. 스크립트 내부의 의도적 쓰기는 롤백됩니다. PostgreSQL 컨테이너 안의 `psql`을 사용하므로 호스트 도구가 필요 없습니다.

```sh
docker compose exec -T -e PGPASSWORD=local-mapping postgres psql -h 127.0.0.1 -U wc_mapping -d wc_mapping -v ON_ERROR_STOP=1 < scripts/annotation-db-check.sql
```

CI(`.github/workflows/verify.yml`의 `compose` 작업)는 같은 Compose 구성으로 위 통합 검사, 복구·재생성 검사, 백업 복원 검증을 실행합니다.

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

```sh
git status --short --branch
git fetch origin
git switch main
git pull --ff-only
git switch -c feat/next-improvement    # 실제 작업에 맞는 새 브랜치 이름 사용
```

수정 범위에 맞춰 빌드/검증한 다음 변경한 파일만 stage합니다. 아래 파일명과 커밋 메시지는 예시입니다.

```sh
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
| `docker` 명령이 없음 | Docker Desktop/Engine 실행 여부, PATH(Windows: `C:\Program Files\Docker\Docker\resources\bin`) |
| `ports are not available` | 다른 프로세스가 5175/55433/8081~8084/9092를 사용 중이거나 Windows 예약 포트 범위. 다른 프로젝트를 임의 종료하지 말고 `.env`의 `WC_WEB_PORT`, `WC_POSTGRES_PORT` 등으로 조정 |
| `up --wait`가 시간 초과 | `docker compose --profile apps ps`로 unhealthy 서비스 확인 후 `logs <서비스>` |
| init 서비스 실패 | `docker compose --profile apps logs init`. secrets·git-fixture volume 권한 확인 |
| 새 터미널에서 git/gh/node가 없음 | 2·3절의 도구 설치와 현재 사용자 PATH 확인 |
| private repo를 못 찾거나 push 실패 | `gh api user --jq .login` 결과와 origin URL, Git 자격 증명 설정 확인 |
| 로그인 실패(초기 비밀번호) | volume의 비밀번호를 4절 명령으로 다시 확인. 이미 변경했다면 변경한 값 사용 |
| API 401/403 | 로그인 세션, 프로젝트 역할, 변경 요청의 CSRF 토큰 확인. API key만으로 공개 API에 접근할 수 없음 |
| 브라우저에서 타임라인이 비어 있음 | 프로젝트 선택, 수집 작업 완료, normalizer 로그, 매핑 APPROVED 상태 확인 |
| 라벨 적용 409/410 | 매핑 변경 또는 스냅샷 만료. 최신 타임라인에서 다시 선택 |
| 철회 412 | 다른 요청이 버전을 변경함. 최신 판단을 확인하고 다시 시도 |
| 원본 근거 조회 실패 | `raw-data` volume 보존 여부와 체크섬 오류, history 로그 확인 |
| Flyway 오류 | 이미 적용한 파일 수정 여부, 각 서비스 전용 DB 접속 여부 확인 |
| Git Bash에서 `/run/...` 경로가 `C:/Program Files/Git/...`로 바뀜 | `sh -c '...'`로 감싸거나 `MSYS_NO_PATHCONV=1` 지정 |

```sh
docker compose --profile apps logs --tail 80 history normalizer
docker compose --profile apps logs --tail 80 mapping
docker compose --profile apps logs --tail 80 ingestion collector-files collector-db
```

## 11. 다음 개발 세션에 전달할 요청

아래 내용을 새 개발 세션에 붙여 넣으면 현재 기능과 로컬 데이터를 보존하면서 다음 작업을 시작할 수 있습니다.

```text
WiseChronicle 작업을 이어받아 주세요.
저장소는 https://github.com/bheejun/WiseChronicle 이고 기존 체크아웃 경로는 C:\WiseChronicle 입니다.
개발·검증 환경은 Docker Compose(Linux 컨테이너)만 사용합니다: docker compose --profile apps up -d --build --wait
먼저 docs/HANDOFF.md, README.md, docs/entity-labeling.md, docs/security-runtime.md를 읽고 Git 상태와 docker compose --profile apps ps를 확인하세요.
현재는 승인된 DB·로그 통합 타임라인·라벨링, 영속 Kafka, 사용자 로그인·프로젝트별 권한까지 구현돼 있습니다.
기존 Compose named volume(DB·Kafka·raw·secrets)과 다른 프로젝트 컨테이너를 보존하고(down -v 금지), 새 작업 범위에 맞게 수정·검증하세요.
커밋 전 diff와 GitHub CLI 계정(bheejun)을 확인하고, 변경 파일만 포함해 커밋하세요.
다음 구현할 작업은: [여기에 구체적인 작업을 적으세요]
```
