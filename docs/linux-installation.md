# WiseChronicle Linux 표준 설치

`0.2.0-preview.1`은 고객 내부 단일 서버용 소스 설치 패키지입니다. 기본 방향은 [운영 방침](operating-policy.md), 자원 예산은 [요구 사양](capacity-planning.md)을 따릅니다. 현재 제공 파일에는 컨테이너 이미지가 포함되지 않습니다. 인터넷에 연결된 Linux 빌드 환경에서 이미지를 준비하면 고객 서버에서 소스 빌드 없이 반입할 수 있습니다.

## 준비

- Ubuntu Server 24.04 LTS x86_64, 4 vCPU·8 GiB RAM·100 GiB SSD 이상을 PoC 기준으로 준비합니다. 기동 시 최소 20 GiB의 여유 공간이 필요합니다. 내부 운영은 8 vCPU·16 GiB·200 GiB 이상부터 검토합니다.
- Docker Engine 28 이상과 Compose 플러그인 2.30 이상을 [Docker 공식 절차](https://docs.docker.com/engine/install/ubuntu/)로 설치합니다. 이 패키지는 OS 설정이나 Docker 설치를 자동 변경하지 않습니다.
- `python3` 3.12 이상, `openssl`, Bash를 준비합니다. 소스 빌드에 필요한 Java·Maven·Node는 빌드 컨테이너가 제공합니다.
- 고객 DNS 이름, 서버 내부 IPv4, 해당 이름의 TLS 인증서 체인과 암호화되지 않은 PEM 개인 키를 준비합니다. 인증서 발급·갱신은 고객이 관리합니다. 브라우저는 고객 CA를 신뢰해야 합니다.
- Docker 데이터 경로와 백업 경로는 고객 암호화 디스크·접근 통제 정책을 적용합니다. 아래 예제의 경로와 `wc.company.internal`, `10.0.0.10`은 고객 환경 값으로 바꿉니다.

호스트 관리자 또는 Docker 관리 권한으로 실행합니다. Docker 권한 자체가 호스트에 대한 높은 권한이므로 일반 웹 사용자에게 부여하지 않습니다.

## 패키지 생성과 무결성

개발 체크아웃에서 다음 명령으로 현재 소스를 패키징합니다. 커밋되지 않은 구현도 포함하며 `.local`, `.env`, 원본, 비밀번호, `node_modules`, 빌드 산출물과 Git 이력은 제외합니다.

```powershell
python scripts/package-linux.py
```

생성 위치는 `.local/releases/wisechronicle-0.2.0-preview.1-linux-amd64-source.tar.gz`입니다. 같은 이름을 덮어쓰지 않으므로 다시 만들 때는 `--output 다른경로`를 사용합니다. 릴리스에는 파일별 `SHA256SUMS`, 버전과 Git revision·수정 여부를 담은 `release.json`이 있습니다.

Linux에서 공급받은 파일의 체크섬을 검증한 뒤 전용 릴리스 디렉터리에 풉니다.

```bash
sha256sum -c wisechronicle-0.2.0-preview.1-linux-amd64-source.tar.gz.sha256
tar -xzf wisechronicle-0.2.0-preview.1-linux-amd64-source.tar.gz
cd wisechronicle-0.2.0-preview.1
sha256sum -c SHA256SUMS
```

체크섬 파일과 패키지를 신뢰할 수 있는 반입 경로로 전달해야 합니다. 체크섬은 공급자 신원을 인증하는 서명이 아닙니다.

## 최초 설치

릴리스 파일과 영속 설정 디렉터리를 분리합니다. 다음 명령은 비밀번호를 생성하지만 서비스는 시작하지 않습니다. 기존 설정 디렉터리는 덮어쓰지 않습니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle init \
  --project wisechronicle --host wc.company.internal \
  --bind-ip 10.0.0.10 --port 8443 --admin admin \
  --cert /secure-input/fullchain.pem --key /secure-input/server.key
sudo ./wcctl --state-dir /opt/wisechronicle check
```

`init`은 인증서 유효기간·호스트명·개인 키 일치를 확인합니다. 최초 관리자 비밀번호는 `/opt/wisechronicle/secrets/admin-password`에 있고 화면이나 로그에 출력하지 않습니다. 첫 로그인 후 계정 화면에서 변경합니다. 파일의 초기 비밀번호를 수정해도 기존 계정 비밀번호가 바뀌지는 않습니다.

호스트의 상태·secrets 디렉터리는 `0700`으로 제한합니다. Compose 파일 secret은 비루트 컨테이너가 읽을 수 있도록 `0644`이며 상위 디렉터리로 호스트 접근을 제한합니다. Docker Compose의 파일 기반 secret은 암호화 비밀 저장소가 아니므로 호스트와 백업의 저장 암호화는 별도로 적용합니다. [Compose secrets 방식](https://docs.docker.com/compose/how-tos/use-secrets/)

인터넷이 가능한 Linux 빌드 서버에서는 다음을 실행합니다. 최초 빌드에는 Maven·npm·OS 패키지와 베이스 이미지 다운로드가 필요합니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle build
sudo ./wcctl --state-dir /opt/wisechronicle up
sudo ./wcctl --state-dir /opt/wisechronicle status
```

접속 주소는 `https://wc.company.internal:8443/`입니다. `up`은 로컬 이미지만 사용하고 모든 컨테이너를 재생성하며 health/readiness를 기다립니다. 데이터 볼륨은 유지하지만 짧은 서비스 중단이 발생합니다. 이미지가 없으면 자동 다운로드 대신 중단합니다. 이 명령으로 비밀 파일·인증서의 새 bind mount도 반영됩니다.

PoC 전용으로 `init --host localhost --dev-cert`를 사용하면 loopback 전용 30일 인증서를 만들 수 있습니다. 외부 주소에 개발 인증서를 사용하는 것은 거절합니다. 고객 도입에는 신뢰된 인증서를 사용합니다.

## 폐쇄망 이미지 반입

이미지를 만든 환경에서 다음과 같이 내보냅니다. 이 파일에는 고객 상태 디렉터리나 비밀번호가 들어가지 않습니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle export-images /release/wisechronicle-images.tar
```

소스 설치 패키지와 `wisechronicle-images.tar`, `wisechronicle-images.tar.json`을 함께 반입합니다. 고객 서버에서 별도로 `init`한 뒤 다음을 실행합니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle load-images /incoming/wisechronicle-images.tar
sudo ./wcctl --state-dir /opt/wisechronicle check
sudo ./wcctl --state-dir /opt/wisechronicle up
```

이미지 파일의 SHA-256과 실제 로드된 이미지 ID를 대조합니다. 버전이 다른 manifest는 거절합니다. OS·Python·OpenSSL·Docker 설치는 이미지 반입 범위에 포함되지 않습니다.

## 원천 연결

신규 설치에서는 로그·CSV 업로드와 HTTP 이벤트 수신을 지원합니다. PostgreSQL과 Git은 고객이 연결을 설정한 뒤 사용합니다. 설치본의 `wc-collect.py`는 별도로 실행하는 수집 도구입니다. [원천별 모델과 실행 예제](resource-studio.md)를 참고하세요. 기존 설치를 갱신하는 경우 수집기의 `WC_COLLECTOR_TYPES`에 `API`가 있어야 HTTP 작업이 처리됩니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle source postgres \
  --url 'jdbc:postgresql://db.company.internal:5432/business?sslmode=verify-full' \
  --user wc_reader --password-file /secure-input/source-db-password \
  --ca-file /secure-input/source-db-ca.pem
sudo ./wcctl --state-dir /opt/wisechronicle source git --path /srv/approved-repository
sudo ./wcctl --state-dir /opt/wisechronicle up
```

PostgreSQL 원천의 CA 인증서가 필요한 경우 `--ca-file`로 지정합니다. 컨테이너에 읽기 전용으로 제공하고 JDBC `sslrootcert` 경로를 자동 추가합니다. 플랫폼 웹 인증서와 원천 DB의 CA는 별개입니다. 파일 갱신 후에는 `up`으로 다시 기동합니다.

DB 계정에는 승인한 테이블 또는 뷰의 SELECT만 허용합니다. 현재 수집기는 전체 컬럼을 읽으므로 컬럼 제한에는 전용 뷰를 사용합니다. 하나의 설치가 공유하는 원천 연결이며 프로젝트별 연결 비밀 저장소는 아직 없습니다. Git은 미리 준비한 로컬 checkout을 읽기 전용으로 mount하며 컨테이너 UID `10001`이 읽을 수 있어야 합니다. 자동 clone·인증·갱신은 고객 측 작업으로 관리합니다.

수집 서비스만 원천 연결을 위한 송신 네트워크를 추가로 사용합니다. 고객 방화벽에서 허용할 목적지를 제한합니다. 웹 포트 외의 서비스·DB·Kafka 포트는 호스트에 공개하지 않습니다.

## 저장 위치와 서비스 중지

| 대상 | 위치 |
|---|---|
| 설정·인증서·비밀 파일 | `/opt/wisechronicle` |
| PostgreSQL | `wisechronicle_postgres-data` Docker volume |
| Kafka 메시지·메타데이터·consumer offset | `wisechronicle_kafka-data` volume |
| 원본·수집 배치 | `wisechronicle_raw-data` volume |
| 고객 Git checkout | 고객 지정 경로, 읽기 전용 mount |

프로젝트 이름을 변경하면 볼륨 접두어도 달라집니다. 설치 ID 라벨이 다른 볼륨·컨테이너는 사용하지 않도록 검사합니다. 이미 설치한 환경의 `WC_INSTALLATION_ID`·Kafka cluster ID·DB 비밀번호 파일을 임의로 바꾸지 않습니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle stop
sudo ./wcctl --state-dir /opt/wisechronicle up
sudo ./wcctl --state-dir /opt/wisechronicle down
```

`stop`은 컨테이너를 멈추고 `down`은 컨테이너·네트워크를 제거합니다. 둘 다 데이터 볼륨을 보존합니다. 이 도구에는 볼륨 제거 명령이 없습니다. Docker daemon이 부팅 시 시작되면 `restart: unless-stopped` 정책으로 실행 상태의 컨테이너가 다시 올라옵니다. 명시적으로 stop/down한 환경은 `up`이 필요합니다.

## 백업과 새 환경 복원

현재는 일관성을 위해 전체 서비스를 중지하는 cold backup입니다. 백업 동안 웹 접근과 수집이 중단됩니다. DB·Kafka·원본을 함께 압축하고 설정·비밀 파일·TLS 키도 포함합니다. 별도 암호화 저장소와 보존 기간을 준비합니다. 고객 Git 원천과 원천 DB 자체는 이 백업 대상이 아닙니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle backup /backup/wc-20261021
sudo ./wcctl --state-dir /opt/wisechronicle verify-backup /backup/wc-20261021
```

백업 폴더는 신규 경로여야 합니다. 완료 후 이전에 실행 중이던 서비스를 재시작합니다. 실패한 백업을 정상 완료본으로 취급하지 않으며, 원래 서비스 재시작도 실패하면 명령이 오류로 끝납니다. 파일 체크섬·압축 해제 가능 여부 검사는 실제 서비스 복원 시험을 대체하지 않습니다.

복원은 **같은 패키지 버전과 동일한 이미지 ID**, 빈 상태 디렉터리와 새 프로젝트 이름에만 수행합니다. 원본 환경에 덮어쓰지 않습니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle-recovery restore /backup/wc-20261021 \
  --project wisechronicle-recovery
# settings.json의 호스트·포트·인증서를 복원 대상에 맞게 확인합니다.
sudo ./wcctl --state-dir /opt/wisechronicle-recovery check
sudo ./wcctl --state-dir /opt/wisechronicle-recovery up
```

복원 직후에는 서비스가 중지되어 있고 웹 bind는 loopback입니다. 외부 DB·Git 수집을 다시 승인받아 연결하도록 해당 collector를 비활성화합니다. 로그인 세션도 DB 백업에 포함되므로 실제 재해 복구 시에는 기존 세션 유지 여부를 고객 인증 정책에 따라 검토합니다. 복원 후 로그인·타임라인·매핑·라벨·원본을 확인한 뒤 사용자를 연결합니다.

디스크가 고갈되거나 복원 중단으로 일부 볼륨만 생성된 경우 자동 덮어쓰기나 삭제를 시도하지 않습니다. 상태를 확인하고 다른 빈 프로젝트·상태 경로로 복원합니다. 원래 백업과 원본 설치는 그대로 보존합니다.

## 업데이트와 진단

이번 preview는 최초 설치·재시작·백업·새 환경 복원 도구를 제공합니다. 자동 버전 업그레이드·다운그레이드는 아직 제공하지 않습니다. 이후 릴리스에서 호환성을 확인하고, 고객이 정한 변경 시간에 백업→이미지 반입→설정 변경→기동 검증 순으로 진행합니다. PostgreSQL major 변경은 cold volume 복사로 업그레이드하지 않습니다.

```bash
sudo ./wcctl --state-dir /opt/wisechronicle diagnose /secure-output/wc-diagnostics.json
```

진단 파일에는 제품 버전·플랫폼과 서비스별 실행/health 상태만 포함합니다. 환경 변수, DB 내용, 원본, 인증서, 비밀 파일과 전체 애플리케이션 로그는 수집하지 않습니다. 자동 전송하지 않으므로 고객이 내용을 확인한 뒤 지원 담당자에게 전달합니다.

## 검증 범위

현재 Windows 개발 환경의 앱·재시작·백업 복원 검증과 이 Linux 패키지는 구분합니다. 이 작업 환경에는 Linux 서버와 Docker daemon이 없어 Linux 컨테이너 기동 결과를 확인하지 못했습니다. 설치 도구의 안전 동작, Compose 정적 설정, 패키지 체크섬을 로컬에서 검사하고, `.github/workflows/verify.yml`에 Linux 설치·HTTPS 수집·재시작·새 환경 복원 검사를 추가했습니다. CI 실행 성공 또는 고객 테스트 서버의 실제 성공 기록을 확인한 뒤 검증 완료로 표시합니다.
