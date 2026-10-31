# WiseChronicle 1차 구현: 서비스 경계와 실행 설계

2026-10-21. 코드 기준 구현 범위다. 로그인·프로젝트 권한·영속 브로커와 복원 검증은 [영속 실행과 접근 제어](security-runtime.md)에 정리했다. 대상 매핑 제안·승인·거절·철회, 승인 대상 통합 타임라인, 기록 단위 라벨 적용·철회를 포함한다. 세부 API와 판단 보존 규칙은 [대상 타임라인·라벨링](entity-labeling.md), 전체 목표는 `mvp-architecture.md`에 있다.

## 1. 서비스는 업무 책임으로, 워커는 부하 유형으로 분리

```mermaid
flowchart LR
    UI[React 웹] --> GW[Vite 또는 Nginx]
    GW --> C[Control API]
    GW --> I[Ingestion API]
    GW --> H[History API]
    GW --> M[Mapping API]
    M --> MDB[(Mapping DB)]
    M --> H
    C --> CDB[(Control DB)]
    I --> IDB[(Ingestion DB)]
    I --> RAW[(원본 저장소)]
    W1[파일·Git 수집 워커] --> IDB
    W2[DB 수집 워커] --> IDB
    W1 --> RAW
    W2 --> RAW
    IDB --> R[Ingestion Outbox Relay]
    R --> K[Kafka: 원천 유형별 Raw 토픽]
    K --> N[정규화 워커]
    RAW --> N
    N --> HDB[(History DB)]
    H --> HDB
    H --> RAW
    CDB --> CE[플랫폼 이벤트 토픽]
    IDB --> CE
    MDB --> CE
    HDB --> HE[이력 생성 알림 토픽]
```

| 서비스 | 책임 / DB | 독립 확장 단위 |
|---|---|---|
| control | 프로젝트·원천 카탈로그, 설정 저널 / `wc_control` | API 인스턴스 |
| ingestion | 수집 요청, 원본 배치, checkpoint, 수집 저널 / `wc_ingestion` | API, 파일 워커, DB 워커, 필요 시 Git 워커 |
| history | 정규화, 이력 버전, 조회 snapshot, quarantine / `wc_history` | 조회 API와 Kafka normalizer |
| mapping | 대상 연결 제안·판단·식별 해석 / `wc_mapping` | 명령·조회 API와 outbox relay |
| 현재 labeling | mapping-service / wc_mapping | 기록 단위 라벨 명령·불변 판단·저널, 매핑과 원자적 유효성 검사 |
| 향후 labeling 분리 | 라벨·검수 / 소유 DB | 독립 검수 워크플로와 승인 버전 확인 프로토콜 마련 후 분리 |

네 서비스의 소스는 하나의 Maven 저장소에 있다. 서비스 사이에서 DB JOIN이나 다른 서비스 테이블 직접 접근은 없다. ingestion이 control API로 원천 설정을 받아 **작업에 설정 snapshot을 저장**한다. 워커는 해당 설정을 읽어 수집한다. mapping은 history API에서 불변 기록과 체크섬 검증된 원본을 확인하며, 이 네트워크 작업은 결정 transaction 전에 끝낸다.

수집 API와 collector는 ingestion 서비스의 서로 다른 실행 역할이다. 파일 형식마다 독립 DB를 가진 서비스를 만들면 작업 재시도, 원본 보관, 설정·권한 처리가 중복된다. 먼저 실행 역할을 분리하고, 자원 사용과 커넥터 장애를 프로세스로 격리한다.

`common`은 기술적 기능만 공유한다. 서비스의 업무 테이블·엔티티는 공유 라이브러리에 두지 않는다. 메시지 계약 변경 시 이전 소비자와의 호환성을 유지해야 한다.

## 2. 실제 배포 역할

Compose `apps` profile:

| 컨테이너 | 코드 | 주요 설정 |
|---|---|---|
| control | control-service | 기본 |
| ingestion | ingestion-service | `COLLECTOR_ENABLED=false` |
| collector-files | ingestion-service | `COLLECTOR_TYPES=LOG_FILE,CSV,GIT` |
| collector-db | ingestion-service | `COLLECTOR_TYPES=POSTGRESQL` |
| history | history-service | `NORMALIZER_ENABLED=false` |
| normalizer | history-service | `NORMALIZER_ENABLED=true`, `RAW_TOPICS=...` |
| mapping | mapping-service | `HISTORY_URL=http://history:8083`, 전용 DB, port 8084 |
| web | React + Nginx | 내부 API 프록시 |

```bash
docker compose --profile apps up -d --build \
  --scale collector-files=3 --scale collector-db=1 --scale normalizer=3
```

워커에는 host port를 할당하지 않는다. 작업은 `FOR UPDATE SKIP LOCKED`로 점유한다. 120초 lease, 30초 heartbeat, fencing token으로 오래된 워커의 checkpoint 갱신을 막는다. 인스턴스당 수집 작업 하나를 처리하므로 인스턴스 수로 원천 DB 동시 조회 수를 제한할 수 있다.

정규화는 Kafka consumer group을 공유한다. 기본 concurrency는 인스턴스당 2이고 raw topic은 각각 6 partitions다. 같은 history 이미지에 서로 겹치지 않는 `RAW_TOPICS`를 지정해 로그·DB·Git 워커 풀을 추가로 격리할 수 있다.

여러 호스트로 나누면 로컬 filesystem volume을 공유할 수 없다. `STORAGE_MODE=s3`, `S3_BUCKET`, 필요 시 `S3_ENDPOINT`와 AWS credential provider 설정을 사용한다. S3 adapter는 있지만 실제 S3 연동은 미검증이다. bucket 생성·권한·보존 정책·객체 잠금은 배포 설정에서 정해야 한다.

## 3. 수집과 전달의 신뢰 경계

1. 업로드 원본을 SHA-256 기반 키로 저장하고 수집 작업과 `CollectionRequested`를 DB transaction에 기록한다.
2. 워커가 원천을 스트리밍으로 읽어 최대 200건 또는 약 2 MB의 JSONL raw batch를 보관한다.
3. lease를 확인한 transaction에서 batch metadata·checkpoint·outbox를 함께 저장한다.
4. relay는 Kafka 승인을 받은 다음 outbox를 발행 완료로 표시한다. 장애 구간에서 같은 메시지가 다시 발행될 수 있다.
5. history는 checksum을 검증하고 한 transaction에서 inbox·batch·이력·이력 알림 outbox를 반영한다.
6. 같은 메시지는 inbox, 같은 논리 기록의 해석 버전은 unique revision ID로 중복 반영을 막는다.

원본 업로드와 DB transaction 사이의 실패는 참조되지 않는 파일을 남길 수 있다. 자동 orphan GC는 미구현이다. 참조 여부와 유예 기간을 확인하는 정리가 필요하다. 원본 보관에 성공하기 전에는 수집 checkpoint를 진행하지 않는다.

플랫폼 저널과 history revision에는 UPDATE/DELETE 차단 trigger가 있다. 운영 배포에서는 런타임 역할과 migration owner를 더 엄격히 분리해야 한다.

| 토픽 | 메시지 | key |
|---|---|---|
| `wc.raw.log.v1` | 로그 raw batch 참조 | project + source + job |
| `wc.raw.csv.v1` | CSV raw batch 참조 | project + source + job |
| `wc.raw.db.v1` | DB 관측 batch 참조 | project + source + job |
| `wc.raw.git.v1` | Git batch 참조 | project + source + job |
| `wc.platform.events.v1` | 플랫폼 도메인 이벤트 | 서비스 내 project stream |
| `wc.history.revised.v1` | 새 record/revision ID | project + record |

Kafka는 원문 검색 DB가 아니다. 기간·대상 조회는 history DB에서 수행한다. Kafka 보존 기간 이후에도 원본과 서비스 저널을 따로 보관해야 한다. [Kafka 설계](https://kafka.apache.org/42/design/design/)

## 4. 공통 데이터와 연결 준비

`contracts/temporal-record.schema.json`을 따른다.

| 필드 | 의미 |
|---|---|
| record_id / revision_id | 논리 기록 ID / 해석 버전 ID |
| project_id / source | 프로젝트, 원천, generation, 원천 내부 키, 원본 위치 |
| origin / kind | 외부 관측·추론·플랫폼 행동 / 상태·시각 주장·로그·커밋 |
| time | 원천 시각, 해석 근거, 정밀도, INSTANT / INTERVAL / UNKNOWN |
| observed_at / recorded_at | 수집기가 본 시각 / 플랫폼이 기록한 시각 |
| identifiers | `namespace + value` 형태의 대상 키 후보 |
| payload / evidence | 기록 내용 / 원본 raw ID 또는 부모 revision |
| provenance | 파서·파이프라인 버전, 추출 위치, 품질 표시 |

DB `orders.id=O-123`, JSONL `order_id=O-123`, CSV `order_id=O-123`을 식별자로 기록한다. mapping은 **project + source instance + namespace + value**를 식별 범위로 사용한다. 같은 이름공간과 값이라도 서로 다른 원천이면 별도이며, 승인 전에는 연결되지 않는다. 현재는 DB 식별자 하나를 기준 대상으로 삼아 로그 식별자와 값별 수동 매핑을 한다. 승인 대상별 타임라인과 기록 선택 라벨링을 지원한다. 시간 범위, 대상 병합/분할, 자동 매핑 규칙, 구간/흐름 라벨은 후속이다.

시간이 같다는 이유로 같은 사건이라고 연결하지 않는다. Git commit 시각은 배포 시각이 아니며, DB 현재 행을 `created_at` 시점의 상태로 소급하지 않는다.

같은 source의 같은 파일 bytes는 같은 generation이므로 재업로드해도 같은 논리 기록이다. 같은 내용이 다른 줄에 나타나면 ordinal이 달라 별도 기록이다. DB 재조회는 새로운 관측 generation이다. Git은 source + commit SHA 기준으로 중복을 제거한다.

## 5. 분산 환경의 시간과 순서

`project_revision`은 **`(source.id, project_id)`로 구분한 서비스 저널 안에서만** 비교한다. control·ingestion·mapping의 숫자를 합쳐 전역 순서로 쓰지 않는다. 각 서비스는 프로젝트의 저널 head를 잠근 뒤 revision을 할당한다. ingestion sequence는 서비스 전체에서 할당하므로 프로젝트별로 빈 번호가 있을 수 있다.

aggregate version은 동일 대상의 수정 충돌을 막는다. Kafka offset은 topic/partition의 전달 위치다. 둘 다 실제 사건 발생 시각을 대신하지 않는다.

향후 manifest에는 `{control_revision, mapping_revision, labeling_revision, history_snapshot_id}`처럼 각 저널의 기준을 명시한다. 이전 목표 설계의 단일 project revision 설명은 단일 서비스 저널 범위로 해석해야 한다.

타임라인 표시 위치는 원천의 `at` 또는 구간 시작이며, 시각 미상은 `observed_at`을 사용하되 미상 표시를 유지한다. 조회 시작 시 DB에 이미 커밋된 accepted batch 집합을 snapshot에 고정한다. 최대 sequence만 사용하면 지연 커밋된 batch가 페이지 사이에 끼어들 수 있어 실제 batch membership을 저장한다. TTL은 15분이며 만료 시 HTTP 410이다.

## 6. 원천별 범위

| 원천 | 구현 | 한계 |
|---|---|---|
| PostgreSQL | read-only / repeatable read snapshot, PK 순서, watermark 60초 중첩 수동 polling | 중간 변경·삭제를 복원하지 않음. 과거 시각으로 쓴 행·timestamp 미갱신 행을 놓칠 수 있음. 스케줄·CDC·before/after diff 미구현 |
| JSONL / text | UTF-8 줄별 파싱, 비정형 메시지 보존, 원본 업로드 참조 | 업로드 100 MB, 줄 100만 문자, raw record 약 2 MB 제한. 압축·멀티라인 parser 후속 |
| CSV | 헤더와 record ordinal 보존 | 일반 로그형 관측. 도메인 schema·타입 검증 후속 |
| Git | 서버 지정 로컬 저장소, SHA·부모·author/committer time·제목 | 원격 인증·clone/fetch·diff 추출 미구현 |

DB/Git 작업이 lease를 잃으면 새 snapshot 요청이 필요하다. 진행 중 snapshot과 새로운 원천 상태를 한 작업에 섞지 않는다. 이미 보관된 부분 배치는 남으며 coverage는 PARTIAL이다. 파일은 checkpoint까지 건너뛰며 다시 읽는다. offset으로 바로 이동하는 최적화는 아직 없다.

## 7. 주요 API

브라우저는 로그인 세션을 사용한다. 변경 요청에는 `X-CSRF-TOKEN`과 `Idempotency-Key`를 지정한다. 각 서비스가 프로젝트 권한을 검사하며 서비스 키는 별도 내부 경로에만 허용한다. 아래 경로에는 모두 `/api/v1` prefix가 붙는다.

| 서비스 | 메서드 / 경로 | 요청 |
|---|---|---|
| control | GET / POST `/projects` | POST `{projectId,name}` |
| control | GET / POST `/projects/{p}/sources` | POST `{sourceId,name,type,config}` |
| control | GET `/projects/{p}/platform-events` | `afterRevision`, `limit` |
| control | POST `/projects/{p}/events` | 저널 개발용 append, `If-Match`, `{aggregateType,aggregateId,eventType,payload}` |
| ingestion | POST `/projects/{p}/sources/{s}/uploads` | multipart `file` |
| ingestion | POST `/projects/{p}/sources/{s}/collections` | `{mode:"SNAPSHOT"}` 또는 `"INCREMENTAL"` |
| ingestion | GET `/projects/{p}/jobs[/{job}]` | 수집 작업 |
| ingestion | GET `/projects/{p}/collection-events` | `afterRevision` |
| history | GET `/projects/{p}/timeline` | `source`, `snapshot`, `cursor`, `limit` |
| history | GET `/projects/{p}/records/{revision}/evidence` | 원본과 checksum |
| history | GET `/projects/{p}/history-stats`, `/quarantine` | 집계·격리 기록 |
| history | GET `/projects/{p}/records/{revision}` | 프로젝트 범위의 불변 공통 기록 |
| history | GET `/projects/{p}/identifiers` | 필수 `source`, 선택 `namespace`, `value`(정확 일치), `after`, `limit` |
| mapping | GET / POST `/projects/{p}/mappings` | GET: `status`, `after`, `limit`; POST: 아래 제안 형식 |
| mapping | GET `/projects/{p}/mappings/{id}` | 근거·현재 판단 상태·버전 |
| mapping | POST `/projects/{p}/mappings/{id}/decisions` | `If-Match` 필수, `{action:"APPROVE" 또는 "REJECT" 또는 "WITHDRAW",reason}` |
| mapping | GET `/projects/{p}/mapping-events` | `mappingId`, `afterRevision`, `limit` |
| mapping | GET `/projects/{p}/mapping-resolutions` | 필수 `source`, `namespace`, `value`; 현재 승인된 `entity_ids`만 반환 |

같은 멱등 키로 다른 요청은 409, aggregate version 충돌은 412다. 업로드·수집은 202를 반환한다. `COMPLETED`는 원본 수집 완료이며 정규화 완료보다 먼저 보일 수 있다.

카탈로그는 생성 전용이다. 임의 SQL·JDBC URL·비밀번호를 웹에서 받지 않는다. DB 연결과 Git repository는 서버 환경 변수로 설정한다. 원천별 credential reference·권한·정책 저장은 후속이다. 웹 프록시는 공통 API key를 주입하지 않는다. 사용자·역할은 control의 인증 API로 확인하며 다른 서비스가 control DB를 직접 조회하지 않는다.

## 8. 대용량 운영으로 가는 순서

### 대상 매핑의 구현 계약

제안 요청 예시:

```json
{
  "database": {"sourceId":"db","revisionId":"수집된-DB-revision","namespace":"erp.orders.id","value":"O-123","fieldPath":"/id"},
  "log": {"sourceId":"logs","revisionId":"수집된-로그-revision","namespace":"payment.order_id","value":"O-123","fieldPath":"/order_id"},
  "reason":"로그의 order_id가 주문 PK를 참조함을 확인했습니다."
}
```

서버는 양쪽 기록이 같은 프로젝트인지, 원천 유형이 DB 관측/로그인지, 선택한 필드·이름공간·값이 실제 기록에 있는지 확인한다. 원본 체크섬도 검사한다. 승인 시 원본을 다시 확인하며, 철회·거절은 history 서비스가 중단되어도 수행할 수 있다.

상태 전이는 `PROPOSED → APPROVED 또는 REJECTED`, `APPROVED → WITHDRAWN`이다. 거절·철회는 종료 상태이며 다시 검토하려면 새 제안을 만든다. 한 로그 식별자는 한 DB 대상에만 승인된다. 여러 로그 식별자는 같은 DB 대상에 연결할 수 있다. DB 대상 ID는 원천·이름공간·값으로 결정되므로 재제안해도 유지된다.

결정 transaction은 프로젝트별 head lock 아래에서 현재 버전, 중복 승인, 멱등 receipt를 확인한다. 상태 projection·불변 event·receipt·outbox가 함께 commit된다. API 인스턴스 여러 개에서도 동일하게 동작한다. 이는 사람의 검토 명령을 위한 직렬화이며, 대량 자동 매핑 처리량은 아직 측정하지 않았다. 대량 수집 경로에는 이 잠금을 사용하지 않는다.

식별자 검색은 history 소유의 `history_identifier` projection을 사용한다. migration으로 기존 자료를 채우며 새 history insert와 같은 transaction에서 추가한다. DB timestamp marker는 중복 후보에서 제외한다. 원천/정확 값 검색 인덱스와 keyset 페이지네이션이 있으며, 목록은 고정 snapshot이 아니라 현재 자료의 페이지다. 원본과 해석 기록은 수정하지 않는다.

판단 journal은 공통 TemporalRecord 형식의 `MappingProposed`, `MappingApproved`, `MappingRejected`, `MappingWithdrawn` 이벤트다. 저널·제안 근거의 UPDATE/DELETE는 DB trigger로 차단한다. 현재 상태는 `mapping_link` projection으로 조회한다. Kafka 전달 key는 `project + "|mapping"`이며 순서는 이 서비스 프로젝트 저널 범위다.

최초 배포 migration의 식별자 backfill은 전체 기존 history를 읽으므로 큰 운영 DB에서는 배포 창과 실행 시간을 먼저 측정해야 한다. 현재 대용량 무중단 backfill 작업기는 없다.

### 확장 순서

1. **관측성**: 원천별 속도·lease loss·outbox age·Kafka lag·정규화 오류율·DB 지연을 측정한다. 현재 actuator는 기본 health/info이며 운영 대시보드는 없다.
2. **수집 분리**: 파일/Git CPU 작업과 DB I/O 작업을 분리한다. 고객/원천별 동시 작업 제한·rate limit을 추가한다. 단일 대형 파일/테이블은 현재 작업 하나다. 안전한 byte-range / PK range 분할은 후속이다.
3. **정규화 병렬화**: 유형별 consumer pool과 topic partition을 조정한다. API와 normalizer를 각각 늘린다.
4. **DB 병목 완화**: history insert를 JDBC batch/COPY로 바꾸고, count를 누적 projection으로 옮긴다. 연결 수는 인스턴스 수 × Hikari pool 수에 원천 DB 연결을 더해 계산한다. pool 기본 상한은 6, minimum idle은 1이다. `DB_POOL_SIZE`로 조정하며 instance 확장 전에 DB budget을 확인한다.
5. **저장소 분리**: raw는 S3, history는 시간/프로젝트 partition 또는 별도 조회 저장소로 확장한다. 영속 journal 정합성과 snapshot 의미를 유지한다. 현재 DB partitioning은 미적용이다.
6. **운영 안정화**: 복제 Kafka, 비밀 관리, TLS/ACL, OIDC/SSO(로컬 계정·프로젝트 RBAC는 구현), 운영 재해 복구(네이티브 백업/격리 복원은 검증), schema compatibility CI, 보존/삭제 정책, quarantine 재처리와 parser 버전 활성화.

outbox pending, timeline `(project, source?, sort_time, sequence)`, journal `(project, revision)`, snapshot cleanup에 필요한 인덱스를 둔다. Kafka는 기본 6 partitions / replica 1의 로컬 환경이며 throughput·SLA 수치는 측정하지 않았다.

## 9. 다음 구현 묶음

1. source discovery와 parser configuration 검증, 원천별 연결 설정.
2. mapping: 식별자 인덱스, 대상 timeline, 연결 제안/승인·정정 저널.
3. labeling: EVENT/INTERVAL/SEQUENCE annotation, optimistic concurrency, 검수.
4. 재처리와 dataset manifest: raw·record revision·mapping/label revision 고정.
5. polling 스케줄, PostgreSQL CDC, 원격 Git fetch, 부하·장애 복구 테스트.
