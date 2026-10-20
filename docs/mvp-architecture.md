# WiseChronicle MVP 기능과 전체 아키텍처

설계 기준일: 2026-10-20

> 구현 업데이트: 실제 구현은 **control / ingestion / history / mapping의 독립 서비스·DB**, 유형별 수집 워커, 별도 정규화 워커로 구성된다. mapping은 DB·로그의 값별 연결 제안·승인·거절·철회, 승인 대상 통합 타임라인과 기록 단위 라벨 적용·철회를 지원한다. 자동 규칙·라벨 검수·구간 라벨·데이터셋은 후속이다. 현재 실행 구조, 서비스별 revision 범위, 구현 완료 범위는 [MSA 실행 설계](msa-runtime.md), [대상 타임라인·라벨링](entity-labeling.md), [README](../README.md)를 우선 참고한다. 아래 문서는 전체 MVP의 목표 설계다.

WiseChronicle은 기존 DB, 로그 파일, Git 등에 흩어진 시간 정보와 변경 흔적을 수집한다. 출처와 근거를 보존한 공통 이력으로 정규화하고, 같은 대상과 관련 작업을 연결해 타임라인을 만든다. 사용자는 그 위에서 개별 기록, 시간 구간, 사건의 흐름을 라벨링하고 검수된 데이터셋을 내보낸다.

플랫폼 자체도 이벤트 중심으로 동작한다. 라벨 부여와 정정, 매핑 승인, 대상 병합, 규칙 배포, 데이터셋 발행을 덮어쓰기 없이 기록한다. 조회용 테이블은 이 기록에서 생성한다.

## 1. 설계 결정

| 항목 | 결정 |
|---|---|
| FE | React 19 계열, TypeScript, Vite 기반 반응형 SPA |
| BE | Java 21, Spring Boot 4 계열, Spring MVC, Spring Security, Spring Kafka |
| 비동기 전달 | Apache Kafka, 용도별 토픽과 독립 consumer group |
| 영속 저장 | PostgreSQL 18: 플랫폼 이벤트, 이력 버전, 연결 결정, 라벨, 조회 projection |
| 원본과 산출물 | S3 호환 object storage: 원본 파일·배치, Git 근거, export manifest |
| 초기 배포 단위 | control-service, ingestion-service(API/유형별 collector), history-service(API/normalizer); relay는 각 서비스 내부 실행 |
| 분산 범위 | 서비스별 DB와 로그인 역할 분리. 로컬은 PostgreSQL cluster 하나를 공유하며 배포 시 DB별 독립 이전 가능 |
| 일관성 | DB transaction 안에 authoritative record와 outbox를 함께 저장. Kafka는 at-least-once 소비와 멱등 반영 |
| 이력 보존 | 원본, 해석, 연결, 사람의 판단을 분리하고 버전 고정 |
| 시간 모델 | 원천이 주장하는 시간, 관측 시간, 플랫폼 기록 시간을 각각 보존 |
| 초기 제외 | LLM 자동 판정, 범용 크롤링, 모든 DB 지원, 자체 stream engine, 분산 DB 샤딩 |

이 버전 선택은 구현 기준선이다. 실제 프로젝트 생성 시 호환되는 Spring Boot BOM과 보안 패치 버전을 잠근다. Spring Boot의 Java 호환 범위와 React의 지원 버전은 공식 문서에서 확인한다. [Spring 요구사항](https://docs.spring.io/spring-boot/system-requirements.html), [React 버전](https://react.dev/versions)

MVP 구현은 서비스마다 독립 DB를 소유하는 MSA로 시작한다. 수집 API와 수집 워커는 ingestion 서비스의 실행 역할이며 같은 서비스 DB를 공유한다. 정규화 워커와 조회 API도 history 서비스 내부 실행 역할이다. 서비스 사이에서는 다른 DB를 직접 조회하지 않고 API와 Kafka로 교환한다.

## 2. MVP 기능과 완료 조건

사용자 역할은 관리자, 라벨러, 검수자, 조회자로 시작한다. 한 사용자는 프로젝트마다 다른 역할을 가질 수 있다.

| 기능 | MVP 범위 | 완료 조건 |
|---|---|---|
| 프로젝트 | 구성원, 역할, 기본 timezone, 보존 정책 | 다른 프로젝트의 데이터에 접근할 수 없음 |
| 원천 연결 | PostgreSQL read-only 조회, JSONL/CSV 및 텍스트 로그 업로드, Git 저장소 이력 | 연결 검증과 수집 가능 기간·한계가 표시됨 |
| 데이터 탐색 | 테이블·컬럼, 시간 후보, PK·참조 키, 샘플 탐색 | 사용자가 시간 의미와 대상 키를 확인한 후 수집 시작 |
| 최초 수집 | 현재 DB snapshot, 보유 로그 파일, 접근 가능한 Git commit | 전체 수집 건수, 오류, 원본 위치와 checksum 추적 가능 |
| 증분 수집 | DB polling, 새 파일 업로드, Git fetch | 중단 후 재시작과 재입력에서 같은 근거가 중복 생성되지 않음 |
| 표준화 | 시간 파싱, 필드 매핑, before/after, 원본 연결 | 각 타임라인 항목에서 원본 근거로 이동 |
| 연결 | 키 기반 자동 연결, 외부 ID 대응표, 수동 승인·거절 | 같은 대상의 기록은 모이고 잘못된 연결은 되돌릴 수 있음 |
| 타임라인 | 대상·원천·유형별 lane, zoom, 필터, 구간 선택, 근거 보기 | 1개 대상의 다중 원천 이력을 함께 탐색 |
| 라벨링 | EVENT, INTERVAL, SEQUENCE 대상, 수동 라벨과 규칙 제안 | 제안과 승인 결과 구분, 충돌하는 수정 감지 |
| 검수 | 제출, 승인, 반려, 정정 이력 | 누가 무엇을 근거로 승인했는지 재현 |
| 자체 시계열 | 라벨·매핑·설정·규칙의 변경 이력과 시점 조회 | 당시 지식 기준 조회와 현재 해석 조회가 구분됨 |
| 재처리 | parser·mapping·label rule 버전 선택, diff 후 활성화 | 승인된 기존 라벨을 조용히 덮어쓰지 않음 |
| 내보내기 | JSONL + manifest, 평면 CSV 보조 export | 승인된 라벨과 입력 버전이 고정된 dataset version 생성 |
| 운영 화면 | 수집 지연, backlog, 실패 격리, 재시도, 이력 누락 | 연결별로 실패 원인과 재개 가능 여부 표시 |

PostgreSQL CDC는 다음 확장 단계로 설계에 포함한다. MVP 데모의 필수 수집 경로는 DB polling + 로그 파일 + Git이며, CDC는 WAL 설정과 replication 권한이 확보된 파일럿에서 추가한다. MySQL, SaaS API, 파일 실시간 tail agent, NLP 기반 연결은 이후 단계다.

### 대표 사용 흐름

1. 관리자가 프로젝트에 DB, 결제 로그, Git 저장소를 등록한다.
2. 탐색 화면에서 `orders.id`, `created_at`, `updated_at`의 의미와 timezone을 지정한다.
3. 로그의 `order_id`, `request_id` 추출 규칙을 샘플에 적용하고 확인한다.
4. 수집기는 원본을 보존하고 공통 기록을 생성한다.
5. `orders.id`와 로그의 `order_id`를 같은 주문 namespace에 매핑한다.
6. 라벨러가 주문 타임라인에서 실패 이벤트와 복구 구간을 선택한다.
7. 검수자가 원본 근거를 확인하고 라벨을 승인한다.
8. dataset v1을 발행하고, 이후 규칙 변경은 별도 버전으로 재처리한다.

Git 기록은 commit message에 주문·이슈 ID가 명시되어 있거나, 별도 release/deployment 근거가 있을 때 관계를 연결한다. 발생 시각이 가깝다는 이유만으로 주문 실패와 특정 commit을 연결하지 않는다.

## 3. 전체 구성

```mermaid
flowchart TB
    U["사용자"] --> FE["React 반응형 웹"]
    FE --> API["Spring API / 인증 / 명령 / 조회 / SSE"]
    DB["기존 PostgreSQL"] --> C["Collector workers"]
    LF["로그 파일 / CSV / JSONL"] --> C
    GIT["Git 저장소"] --> C
    C --> OBJ["Object storage / 원본"]
    C --> ING["수집 metadata / checkpoint / outbox"]
    API --> CTRL["플랫폼 event journal / command receipt / outbox"]
    ING --> RELAY["Outbox relay"]
    CTRL --> RELAY
    RELAY --> K["Kafka"]
    K --> N["정규화 workers"]
    N --> HIST["공통 이력과 버전 / outbox"]
    HIST --> RELAY
    K --> MAP["대상 연결 / 라벨 제안 workers"]
    MAP --> DER["연결·제안 버전 / outbox"]
    DER --> RELAY
    K --> PROJ["타임라인 projection / export workers"]
    PROJ --> READ["조회용 PostgreSQL"]
    PROJ --> OBJ
    API --> READ
    API --> CTRL
    API --> OBJ
```

ING, CTRL, HIST, DER, READ는 초기에는 같은 PostgreSQL cluster 안의 논리적 저장 영역이다. Object storage와 Kafka에는 업무 조회용 SQL을 맡기지 않는다.

Kafka는 기록의 비동기 전달, 처리기 분리, 제한된 기간의 재소비를 담당한다. 장기 재현의 기준은 PostgreSQL의 불변 기록과 object storage의 원본·manifest다. Kafka 토픽이 보존 기간에 의해 지워져도 보존 정책 내에서는 이 저장소에서 재처리할 수 있다.

Kafka의 순서는 partition 내 append 순서이며 서로 다른 원천의 실제 발생 순서를 보장하지 않는다. 토픽의 compaction도 모든 과거 변경을 남기는 정책이 아니다. 원본 이력 전달 토픽에는 일반 retention을 적용하고, 압축은 최신 상태 배포용 별도 토픽에서만 고려한다. [Kafka 설계](https://kafka.apache.org/42/design/design/)

## 4. 저장 모델의 네 층

| 층 | 핵심 객체 | 의미 |
|---|---|---|
| 원본 근거 | `RawRecord` | 수집 당시의 DB 행, 로그 줄, commit metadata 등 원본과 위치 |
| 공통 이력 | `TemporalRecord`와 revision | 원본에서 읽은 관측·변화·시각 주장, 또는 플랫폼 도메인 이벤트 |
| 연결과 판단 | `Entity`, `LinkDecision`, `AnnotationRevision` | 어떤 대상인지, 어떤 관계인지, 무슨 라벨인지에 대한 버전 있는 판단 |
| 조회와 배포 | `TimelineEdition`, projection, `DatasetVersion` | 특정 입력과 규칙으로 만든 조회 상태·배포 가능한 데이터셋 |

원본에 적힌 내용과 현실에서 확정된 사실은 구분한다. 예를 들어 로그가 `payment.success`라고 기록했다는 것은 직접 근거지만, 실제 정산까지 완료됐다는 보장은 아니다.

플랫폼 도메인 이벤트도 동일한 시간 envelope를 사용하지만 외부에서 수집한 원본과 저장·권한·발행 경로를 분리한다.

## 5. 시간과 이력의 의미

### 세 개의 시간

- `time`: 해당 기록이 주장하는 시점 또는 범위. 의미를 `basis`로 함께 기록한다.
- `observed_at`: collector가 원천을 실제 읽거나 관측한 시각.
- `recorded_at`: 플랫폼에 해당 revision을 영속 기록한 시각.

`time.basis`는 `OCCURRED`, `SOURCE_CREATED`, `SOURCE_UPDATED`, `DB_COMMIT`, `GIT_AUTHOR`, `GIT_COMMITTER`, `OBSERVATION`, `PLATFORM_ACTION`, `INFERRED_WINDOW`, `UNKNOWN` 중 하나다.

`time.shape`는 `INSTANT`, `INTERVAL`, `UNKNOWN`이다. 불명확한 시간은 정확한 시각으로 바꾸지 않는다. 모호한 timezone, 일 단위 날짜, clock skew는 quality flag로 표시한다.

일반 타임라인은 사용자가 선택한 시간 기준으로 정렬한다. 미상 시각은 별도 lane에 표시하거나 관측 시간 기준으로 전환한다. Kafka offset, UUID, 플랫폼 순번을 외부 사건의 발생 시간으로 사용하지 않는다.

### 지식 시점과 사건 시점

예를 들어 10월 18일 사건의 로그를 10월 20일 처음 수집했다면:

- 사건 시간은 10월 18일이다.
- 10월 19일 당시 플랫폼이 알고 있던 내용을 조회할 때는 제외된다.
- 현재 기준으로 10월 18일 타임라인을 조회할 때는 포함된다.

시점 조회는 `effective range`와 `knowledge snapshot`을 별도 입력으로 받는다. 라벨이 적용되는 시간 구간과 라벨을 붙인 시간도 다르다.

화면의 `knownAt` 날짜는 편의 입력이다. 서버는 그 날짜에 해당하는 보존된 platform revision과 intake watermark를 선택해 구체적인 snapshot token을 반환한다. 외부 시스템 전체의 동일 시각 분산 snapshot을 보장한다는 의미는 아니다. 정확한 재현에는 이 token과 edition을 저장한다.

### 순서와 timestamp 정밀도

원천 순서는 범위를 함께 저장한다. PostgreSQL CDC의 transaction/LSN/row position, 파일 generation과 byte offset, Git parent 관계 등이다. 서로 다른 범위의 순번을 직접 비교하지 않는다.

PostgreSQL `timestamptz` 조회 값은 microsecond 정밀도로 사용한다. 원본 nanosecond 값은 문자열 또는 numeric으로 별도 보존한다. JS `Date`의 millisecond 변환을 cursor나 이벤트 동일성 판정에 사용하지 않는다. 동일 시각의 표시 순서는 서버가 제공하는 안정적인 tie-breaker를 사용하며 인과 순서로 표현하지 않는다.

## 6. 원천별 변환 규칙

| 원천 | 생성하는 공통 기록 | 복원 가능한 범위 |
|---|---|---|
| DB 최초 snapshot | `STATE_SNAPSHOT` | 관측 당시 상태 |
| DB `created_at` | `TIME_MARKER`, `SOURCE_CREATED` | 원천이 보고하는 생성 시각 |
| DB `updated_at` | `TIME_MARKER`, `SOURCE_UPDATED` | 원천이 보고하는 최종 수정 시각 |
| DB polling 차이 | `STATE_CHANGE`, `INFERRED_WINDOW` | 두 관측 사이에 상태가 달랐다는 사실 |
| PostgreSQL CDC | `STATE_CHANGE`, INSERT/UPDATE/DELETE | CDC 시작 지점 이후 수집된 행 변경 |
| JSONL·텍스트 로그 | `LOG_ENTRY` | 파일에 실제 기록된 내용과 timestamp |
| Git commit | `VCS_COMMIT` | commit, parents, author/committer time, diff reference |
| 플랫폼 조작 | `PLATFORM_EVENT` | 사용자의 명령과 플랫폼의 확정된 업무 결정 |
| 규칙으로 유도 | `DERIVED_EVENT` | 버전 고정 규칙과 입력 근거에서 만든 해석 |

### DB snapshot의 오해 방지

10월 20일에 `status=PAID, created_at=10월 1일, updated_at=10월 19일`을 읽었다면 다음을 분리한다.

1. 10월 20일 관측된 PAID 상태.
2. 원천이 생성 시각을 10월 1일로 보고한다는 marker.
3. 원천이 최종 수정 시각을 10월 19일로 보고한다는 marker.

이 데이터만으로 10월 1일에 이미 PAID였다고 만들지 않는다. marker의 payload에는 해당 시각 필드만 넣고 현재 상태를 과거 시점의 상태처럼 첨부하지 않는다. 같은 raw record를 여러 공통 기록이 참조할 수 있다.

### Polling

- 최초 조회는 범위를 정한 read-only consistent snapshot으로 수집한다. source 부하를 고려해 배치 크기와 실행 시간을 제한한다.
- 증분 조회는 `(updated_at, primary_key)`의 keyset cursor와 overlap window를 사용한다. 비교 대상 timezone, timestamp 정밀도, tie 처리 규칙을 설정한다.
- cursor는 해당 배치의 raw 보관과 DB metadata commit 후에만 전진한다.
- `updated_at`의 단조 증가, 모든 수정 시 갱신, backdate 금지 여부를 source capability로 기록한다. 이 조건이 없으면 polling을 완전한 변경 이력으로 표시하지 않는다.
- overlap은 경계 누락을 줄이는 장치이며 모든 누락을 제거하지 않는다. 주기적 전체 reconciliation을 병행한다.
- hard delete는 일반 증분 query로 감지할 수 없다. soft-delete 필드 또는 완료된 전체 key snapshot 비교가 필요하다. 불완전 scan에서 누락된 행을 삭제로 확정하지 않는다.
- polling 차이의 before/after는 두 관측 상태다. 그 사이 여러 변경과 원복이 있었는지는 미상으로 남긴다.

### CDC 확장

Debezium PostgreSQL connector의 consistent snapshot과 이어지는 WAL stream을 사용한다. replication slot, logical replication, 필요한 권한, WAL 보존·lag를 연결 검증에 포함한다. CDC 도입 이전의 전체 이력이 WAL에 남아 있다고 가정하지 않는다. `before` 전체 값도 replica identity 설정 등에 따라 없을 수 있다. [Debezium PostgreSQL 문서](https://debezium.io/documentation/reference/stable/connectors/postgresql.html)

CDC는 처음에는 native Kafka topic에서 archive consumer가 raw record를 확정한 뒤 플랫폼 `raw.accepted` 흐름에 넣는다. archive backlog가 native topic retention을 초과하지 않도록 감시하며, 초과 가능 시 경고·수집 조정과 gap 기록을 수행한다.

### 로그 파일

업로드 객체는 immutable version으로 식별한다. record identity는 source, file generation, byte range, record ordinal을 포함한다. 메시지와 timestamp가 같아도 서로 다른 줄이면 별개다.

다중 행은 parser가 완성된 경계까지만 checkpoint한다. 잘못된 줄은 격리하고 원본 위치를 남긴다. 파일 rotation, truncate, 수집 중 교체는 새로운 generation으로 취급한다.

### Git

identity는 repository source ID와 commit object ID다. branch 이름은 관측 시점의 ref이며 commit identity가 아니다. author time과 committer time을 별도 저장하고 기본 표시 축을 명시한다. parent 목록으로 DAG를 보존하며 timestamp 정렬을 역사적 인과 순서로 취급하지 않는다.

force push로 접근 가능한 이력이 달라지면 ref 변경을 기록한다. 이미 보관한 commit과 근거는 정책에 따라 유지한다. commit은 배포 이벤트가 아니다. Git은 author와 committer 날짜를 각각 제공한다. [Git pretty formats](https://git-scm.com/docs/pretty-formats)

## 7. 공통 데이터 계약

정식 필드 구조는 `contracts/temporal-record.schema.json`, 원천별 예시는 `examples/temporal-records.json`에 둔다.

| 필드 | 역할 |
|---|---|
| `record_id` | revision이 바뀌어도 유지하는 논리적 기록 ID |
| `revision_id` | 특정 해석의 불변 ID |
| `project_id` | 접근·저장·연결의 격리 단위 |
| `origin` | EXTERNAL, DERIVED, PLATFORM |
| `kind`, `event_type`, `operation` | 관측 형태, 업무 의미, 변경 동작 |
| `source` | source ID, 원천 종류, record locator, 순서의 범위 |
| `time`, `additional_times` | 주 시간 축과 원천에 함께 존재하는 다른 시간 |
| `observed_at`, `recorded_at` | 관측과 플랫폼 기록 시간 |
| `identifiers` | 원천에서 추출한 namespace 있는 식별자 |
| `payload` | state, before/after, message 또는 platform event 내용 |
| `evidence` | raw ID, 원본 fragment, 해석에 사용한 부모 revision |
| `provenance` | parser 버전, pipeline 버전, DIRECT/INFERRED/SYSTEM, quality flag |
| `actor`, `aggregate`, `command_id` | 플랫폼 이벤트의 행위자·순서·명령 |

canonical `entity_id`는 이 불변 기록에 고정하지 않는다. 기록의 `identifiers`를 입력으로 별도 `LinkDecision`이 entity와 연결한다. 그래야 잘못된 매핑을 정정할 때 원본 이력을 바꾸지 않는다.

`EXTERNAL`은 원본 관측에서 직접 정규화한 기록의 출처를 뜻한다. polling 차이처럼 비교 과정의 추정이 포함되면 `provenance.method=INFERRED`로 표시한다. 여러 공통 기록을 업무 규칙으로 결합한 새 해석은 `DERIVED`로 구분한다.

### 동일성과 중복 처리

- Raw identity는 `(project_id, source_id, source_generation, native_record_key)`로 유일하게 한다.
- DB polling 관측 identity는 persisted collection run ID, collection, PK를 사용한다. 실패 재개는 같은 run ID를 재사용한다. 다른 관측의 같은 상태도 원본 관측으로는 보존할 수 있다.
- 반복 상태와 동일한 timestamp marker의 projection 중복은 semantic rule로 처리한다. 내용 hash만으로 raw 발생을 합치지 않는다.
- CDC identity는 source epoch와 connector가 제공한 transaction/LSN/row order 등 충분한 위치 정보를 조합한다. PK나 LSN 하나만 사용하지 않는다.
- `record_id`는 raw identity와 안정적인 extraction slot의 등록 결과다. `revision_id`는 기록 ID, parser/pipeline 버전, 부모 근거 집합의 등록 결과다. 같은 입력·버전 재처리는 같은 revision을 반환한다.
- parser 변경으로 기록 하나가 둘로 분할되면 새 record IDs와 `SUPERSEDES` lineage를 만든다. 기존 라벨은 이전 revision에 남기고 재검수 대상으로 표시한다.
- hash는 무결성과 후보 검색에 사용한다. key 충돌 또는 같은 locator의 다른 bytes는 충돌 상태로 격리한다.

## 8. 대상과 관계 연결

### 핵심 객체

`Entity`는 주문, 요청, 고객, 문서, commit 등이다. `Identifier`는 namespace와 값의 조합이다. `EntityRelation`은 요청이 주문에 속함, commit이 이슈를 언급함 같은 관계다.

namespace 예시:

```text
erp.public.orders.id: O-123       → Entity(order-123)
payment-log.order_id: O-123       → Entity(order-123)
payment-log.request_id: R-77     → Entity(request-77)
request-77 --BELONGS_TO--> order-123
git.commit_sha: abc...           → Entity(commit-abc)
```

동일한 문자열이라는 이유만으로 다른 namespace를 자동 합치지 않는다. source instance와 project 경계를 포함한다. 재사용 가능한 식별자는 validity interval을 함께 기록하고, 기간이 겹쳐 모호하면 검수 대상으로 남긴다.

### 연결 순서

1. 사용자가 승인한 동일 namespace의 exact key 규칙.
2. 외부 ID 대응표 또는 명시적 foreign key.
3. 같은 raw record 안에 공존하는 식별자에서 추출한 typed relation.
4. 명시적인 correlation ID, commit message의 issue reference.
5. 시간·유사도·맥락을 이용한 후보 제안.

1~4도 규칙 범위와 충돌 검사를 통과해야 자동 승인한다. 5는 기본적으로 사람에게 제안한다. 시간 근접성만으로 동일성이나 인과관계를 확정하지 않는다.

### LinkDecision

```text
decision_id, revision_id, project_id
subject: record revision 또는 identifier
predicate: IDENTIFIES / BELONGS_TO / REFERENCES / SAME_AS / RELATED_TO
object: entity 또는 다른 record revision
status: PROPOSED / ACCEPTED / REJECTED / REVOKED
method: EXACT_KEY / LOOKUP / EXPLICIT_REFERENCE / HEURISTIC / MANUAL
rule_version, evidence_revision_ids, reason, score
effective_from, effective_to, recorded_at, actor_id
```

`score`는 후보 순위 점수이며 통계적으로 보정한 확률이라는 의미를 부여하지 않는다.

Entity 병합은 `EntityMergeAccepted` 이벤트로 alias 해석을 바꾼다. 원래 entity IDs와 라벨 anchor를 삭제하지 않는다. 병합 취소·분리는 새로운 결정으로 남긴다. 이전 dataset과 edition의 매핑은 그대로 재현한다.

사람의 승인·거절·병합 결정은 platform journal이 기준이다. 승인된 규칙을 대량 적용해 생성하는 자동 연결은 불변 link revision과 `resolution.revised` 이벤트로 기록하고, 규칙 버전과 배치 manifest를 참조한다. 자동 연결 한 건마다 관리 journal의 project lock을 획득하지 않는다. 자동 결과를 사람이 수정하면 그 결정은 관리 journal에 남고 우선 적용된다.

## 9. 플랫폼 자체의 이벤트 중심 설계

### 명령과 이벤트

상태를 바꾸는 API는 명령을 받는다. 업무 규칙을 검증하고, 확정된 도메인 이벤트를 append한다.

```text
명령: ApproveAnnotation(annotation_id, expected_version)
이벤트: AnnotationApproved(annotation_id, annotation_revision_id, reviewer)
조회 상태: annotation_current.status = APPROVED
```

주요 이벤트:

```text
ProjectCreated / ProjectPolicyChanged
SourceRegistered / SourceConfigurationChanged / SourceDisabled
CollectionStarted / CollectionCompleted / CollectionFailed / CoverageGapDetected
ParsingRulePublished / MappingRulePublished / LabelRulePublished
EntityCreated / LinkProposed / LinkAccepted / LinkRevoked
EntityMergeAccepted / EntityMergeReversed
AnnotationCreated / AnnotationRevised / AnnotationSubmitted
AnnotationApproved / AnnotationRejected / AnnotationWithdrawn
ReplayRequested / ReplayCompleted / TimelineEditionActivated
DatasetVersionPublished / DatasetVersionWithdrawn
```

수집되는 외부 행마다 플랫폼 관리 이벤트를 추가하지 않는다. 외부 행은 공통 이력 stream에 들어간다. 관리 이벤트에는 수집 배치의 시작·완료·오류 등 업무상 의미 있는 전이를 남긴다. heartbeat, HTTP access log, CPU 지표는 운영 telemetry로 관리한다.

### 원자적 명령 처리

한 PostgreSQL transaction에서 다음을 처리한다.

1. 인증 주체와 project membership을 검증한다.
2. `(project_id, command_id)`에 대해 기존 처리 결과를 확인한다. 같은 ID에 다른 요청 본문이면 충돌을 반환한다.
3. project journal head를 잠그고 aggregate의 `expected_version`을 검사한다.
4. 다음 `project_revision`과 `aggregate_version`을 배정한다.
5. `platform_event`에 이벤트, event schema version, payload, actor, command ID를 append한다.
6. 즉시 응답에 필요한 작은 current projection과 command receipt를 갱신한다.
7. Kafka 배포용 outbox 행을 함께 저장한다.
8. commit 후 응답한다. 무거운 타임라인·export projection은 비동기로 처리한다.

project 단위 순번은 사람의 조작과 관리 이벤트에만 사용한다. 모든 외부 관측을 한 프로젝트 lock으로 직렬화하지 않는다. 동일 프로젝트에서 관리 명령량이 커지면 aggregate별 journal과 vector checkpoint로 확장하되, 기존 edition token의 재현성을 유지한다.

이벤트 payload에는 API 요청 원문만 저장하지 않는다. 승인된 대상 revision, 적용한 규칙 버전, 실제 결정 내용처럼 재생에 필요한 결과를 저장한다. 비결정적인 추천 점수나 외부 조회 결과도 판단 근거로 고정한다.

### 현재 상태와 과거 상태

- `platform_event`가 관리 도메인의 authoritative history다.
- `annotation_current`, `source_current`, `rule_current` 등은 재생 가능한 projection이다.
- 빠른 복원용 aggregate snapshot은 `aggregate_version`과 checksum을 가진다.
- 과거 조회는 snapshot과 그 이후 이벤트를 지정 revision까지 적용한다.
- 이벤트 schema가 달라지면 과거 event type별 upcaster 또는 구버전 reader를 제공한다. 과거 payload를 최신 형태로 덮어쓰지 않는다.
- 재생 중 source 연결, 메일, webhook, Kafka 외부 발행을 다시 수행하지 않는다. projection 재생과 실시간 side effect 처리를 구분한다.

라벨 변경뿐 아니라 원천 설정과 규칙 변경도 이력에 포함한다. 자격증명의 값은 secret store에 두고 이벤트에는 `secret_ref`와 secret version만 남긴다.

### 시간 이동 화면

사용자는 다음 세 가지 보기를 선택한다.

1. **현재 보기:** 활성 edition과 최신 승인 판단.
2. **당시 보기:** 보존된 knowledge snapshot에 포함된 원본·규칙·판단.
3. **재해석 비교:** 같은 입력 manifest에 구규칙과 신규칙을 적용한 결과 diff.

조회용 데이터는 늦게 반영될 수 있다. API는 `required_project_revision`과 `applied_project_revision`을 반환한다. 화면은 필요한 revision에 도달했을 때만 최신 반영 완료로 표시한다.

### 실시간 갱신과 고정 edition

worker가 만드는 live head는 진행 중인 상태다. 완성된 입력 batch와 소비 완료 지점에서 read snapshot을 발행하면 불변 edition이 된다. 일반 조회의 `latest`도 요청 시점에 한 edition으로 해석하고 이후 cursor는 그 edition을 고정한다.

새 데이터와 판단은 증분 projection을 만들고 준비된 새 edition으로 active pointer를 옮긴다. 같은 규칙의 정상 갱신은 자동 활성화하고, 규칙·parser를 바꾼 replay 결과는 diff 검토 후 활성화한다. event revisions와 변경 없는 projection segment는 edition 간 공유해 전체 이력을 매번 복사하지 않는다.

edition manifest는 외부 입력 checkpoint vector, 해석·연결 결과의 소비 위치, platform project revision을 함께 고정한다. 라벨 승인도 새로운 snapshot에서 조회되므로 이전 edition의 승인 상태는 바뀌지 않는다. 활성화 이벤트와 진행 알림은 다시 데이터 재계산을 유발하지 않도록 projector의 처리 대상을 제한한다.

## 10. 라벨과 검수

### 분류 체계

`LabelTaxonomyVersion`은 label ID, 이름, 설명, 허용 대상 종류, 값 타입, 선택지, 배타 그룹을 고정한다. 예: `payment.failed`, `delay.interval`, `recovered_after_retry`.

이름 변경과 의미 변경을 구분한다. 의미가 바뀌면 새로운 taxonomy version을 발행하고 이전 annotation의 기준을 유지한다.

### Annotation target

| 종류 | anchor | 용도 |
|---|---|---|
| EVENT | `record_id + revision_id` | 개별 로그·관측·변화 |
| INTERVAL | entity, 시간 축, `[start, end)`, edition, 확정 멤버 revision 목록 | 지연·복구·작업 구간 |
| SEQUENCE | 순서 있는 revision 목록, 순서 근거 | 재시도 패턴·업무 흐름 |

원천의 시간 불확실성과 라벨 구간은 다른 개념이다. `(10:00, 10:10]` 사이에 상태가 바뀌었다는 추정 범위를 확정된 10분 장애 구간으로 자동 해석하지 않는다.

INTERVAL을 제출할 때 그 edition에서 해당 구간에 포함된 revision 목록을 고정한다. 이후 늦게 도착한 기록은 기존 승인 annotation에 자동 편입하지 않고 재검수 후보로 제안한다.

SEQUENCE의 순서는 `SOURCE_ORDER`, `EXPLICIT_RELATION`, `ANNOTATOR_ORDER` 중 근거를 기록한다. 화면에서 timestamp로 정렬한 순서만으로 인과관계를 주장하지 않는다.

### Revision과 상태

```text
DRAFT → SUBMITTED → APPROVED
                 → REJECTED → 새 revision의 DRAFT
APPROVED → 정정 revision 생성 → 재검수
```

annotation revision은 target, label value, taxonomy version, 근거, 작성자를 고정한다. 제출·승인·반려는 해당 revision에 대한 platform events로 저장한다.

규칙은 `PROPOSAL`을 만든다. 사람이 승인한 라벨을 자동으로 덮어쓰지 않는다. rule version, 입력 revision 집합, 결과를 보존해 같은 제안의 재생성을 식별한다.

동시 편집은 `ETag/If-Match`와 aggregate version으로 처리한다. 오래된 버전의 수정은 `412 Precondition Failed`로 반환하고 변경 diff를 보여준다. 자동 병합은 하지 않는다. 검수 권한은 작성 권한과 구분하며, 자기 승인 허용 여부는 project policy에 둔다.

## 11. Spring 애플리케이션과 모듈

```text
backend/
  apps/
    api-app/
    collector-app/
    processor-app/
    relay-app/
  modules/
    event-contract/
    identity-access/
    project-catalog/
    source-catalog/
    ingestion/
    normalization/
    entity-resolution/
    annotation/
    timeline-query/
    replay-export/
    event-journal/
    persistence/
```

| 실행 단위 | 책임 | 확장 기준 |
|---|---|---|
| API | REST, 인증, 명령, timeline query, SSE | 요청 지연·CPU |
| Collector | DB 조회, 파일 해석 전 수집, Git fetch | source별 backlog·IO·lease |
| Processor | 정규화, 연결, 규칙 제안, projection, replay, export | consumer lag·처리 시간 |
| Relay | committed outbox를 Kafka에 전달 | 가장 오래된 미전달 outbox의 나이 |

Processor는 동일 배포 이미지에서 job type/consumer group별로 실행할 수 있게 한다. 최초에는 한 worker 배포로 시작해도 소비 그룹은 분리하고, replay/export 부하가 커지면 별도 배포한다.

도메인 모듈의 repository를 다른 모듈에서 직접 호출하지 않는다. 명령 인터페이스와 버전 있는 이벤트 계약으로 연결한다. 같은 DB의 transaction을 사용하는 명령도 table ownership은 유지한다.

Spring MVC 기반 API와 JDBC 기반 bulk 작업을 사용한다. 관리 메타데이터에는 Spring Data JPA를 사용할 수 있지만 대량 이력 insert, cursor query, projection은 명시적 JDBC SQL로 구현한다. Spring Batch는 snapshot·replay·export의 chunk 실행과 재개 metadata에 사용하고, 외부 원천 checkpoint는 별도로 관리한다.

## 12. Kafka 토픽과 전달 계약

| 토픽 | key | 소비자 |
|---|---|---|
| `wc.raw.accepted.v1` | project + source + stream/shard | normalizer |
| `wc.history.revised.v1` | project + record ID | resolver, label proposer, 미연결 timeline projector |
| `wc.platform.events.v1` | project ID | timeline projector, 작업 dispatcher, UI notifier |
| `wc.resolution.revised.v1` | project + entity/identifier scope | timeline projector, 구간·흐름 label proposer |
| `wc.label.proposed.v1` | project + target ID | proposal projector |
| `wc.job.commands.v1` | job ID | collector/replay/export dispatcher |
| `wc.processing.failed.v1` | original message ID | 운영·복구 worker |

공통 Kafka message는 `message_id`, `type`, `schema_version`, `project_id`, `subject_id`, `revision_id`, `origin_run_id`, `trace_id`, `payload_ref`를 포함한다. 대용량 원본은 메시지 본문으로 반복 전달하지 않는다.

`wc.job.commands.v1`의 consumer는 긴 작업을 listener 안에서 끝내지 않는다. 명령을 inbox와 durable job registry에 저장한 후 ack하고, 별도의 job runner가 lease를 얻어 실행한다. 긴 snapshot·replay 중 consumer rebalance가 작업 소유권을 결정하게 하지 않는다.

초기 운영값은 주요 토픽 6 partitions, replication factor 3, producer `acks=all`, `min.insync.replicas=2`로 제안한다. 실제 worker 수와 부하 시험으로 조정한다. 단일 source stream 또는 project key의 hotspot은 한 partition의 처리량에 제한되므로 외부 수집에는 독립적인 shard key를 허용한다.

파티션 수를 바꾸면 key의 매핑이 달라질 수 있다. 변경 시 신규 토픽과 controlled cutover 또는 소비 중단·drain 절차를 사용한다. 확장 중 순서가 유지된다고 가정하지 않는다.

### Outbox와 소비 멱등성

Relay는 publish 성공 뒤 죽을 수 있으므로 재발행을 허용한다. consumer는 `(consumer_name, message_id, processing_version)`의 inbox unique key와 업무 반영을 같은 DB transaction에서 기록하고, commit 후 Kafka offset을 ack한다.

같은 aggregate의 outbox는 version 순으로 전달한다. relay가 병렬 실행되어도 aggregate/project별 lease owner와 fencing token으로 순서를 관리한다. consumer는 누락된 version을 감지하면 기다리거나 DB journal에서 채우며 최신 상태를 무조건 덮어쓰지 않는다.

Kafka의 transaction은 Kafka 안의 read/process/write를 묶는 데 활용할 수 있지만 PostgreSQL 및 object storage까지 자동으로 원자화하지는 않는다. 본 설계의 end-to-end 보장은 at-least-once 전달과 멱등 저장, outbox/inbox 조합으로 구현한다. [Spring Kafka EOS](https://docs.spring.io/spring-kafka/reference/kafka/exactly-once.html)

### 원본 보관과 checkpoint

1. collector가 원천 record를 읽는다.
2. object storage에 immutable batch object를 업로드하고 checksum을 확인한다.
3. DB transaction에서 raw metadata, batch manifest, checkpoint, outbox를 함께 저장한다.
4. Kafka 발행은 relay가 수행한다.

2 성공 후 3 실패는 참조 없는 object를 만들 수 있다. 재시도는 동일 batch identity를 사용하고, 미참조 object는 유예 기간 후 정리한다. 3이 성공하기 전에 checkpoint를 전진시키지 않는다.

동일 source/shard의 collector는 lease와 단조 증가 fencing token을 사용한다. 모든 checkpoint commit은 현재 token을 조건으로 검사한다. lease가 만료된 worker가 뒤늦게 checkpoint를 덮어쓰지 못한다.

### 실패 처리

일시적 네트워크 오류는 지수 backoff와 jitter로 재시도한다. 파싱 오류·schema 불일치는 원본과 오류를 durable failure store에 남기고 `QUARANTINED`로 표시한다.

격리 기록도 intake manifest에 포함해 누락 건수를 노출한다. 정상 처리나 durable 격리 저장 전에는 offset을 ack하지 않는다. 재시도는 원래 message ID와 raw ID를 유지한다. 운영자가 skip한 경우에는 사유와 `CoverageGapDetected`를 기록한다.

## 13. PostgreSQL 논리 스키마

모든 업무 테이블에 `project_id`를 둔다. PK·FK·unique key에 project 경계를 포함한다. 전역 UUID가 있다고 project 검증을 생략하지 않는다.

| schema / table | 주요 컬럼과 제약 |
|---|---|
| `control.project` | project_id, name, policy_version |
| `control.membership` | project_id, subject_id, role |
| `control.journal_head` | project_id PK, last_project_revision |
| `control.aggregate_head` | project_id, aggregate_type, aggregate_id, version |
| `control.platform_event` | project_id + event_id PK; project_revision UNIQUE; aggregate ID + version UNIQUE; envelope JSONB |
| `control.command_receipt` | project_id + command_id UNIQUE; request_hash, result_ref |
| `control.source_current` | source_id, config_revision, secret_ref, capabilities, coverage |
| `control.rule_version` | rule_id, version_id, kind, immutable definition, artifact_digest |
| `ingest.collection_run` | run_id, source_id, generation, status, lease_token |
| `ingest.source_checkpoint` | source_id + shard PK, cursor JSONB, fencing_token |
| `ingest.raw_record` | raw_id, source ID, native key, generation, blob_ref, byte range, checksum, observed_at |
| `ingest.batch_manifest` | manifest_id, run_id, raw membership, complete flag, committed checkpoint |
| `ingest.coverage_segment` | source, collection, range, COMPLETE/PARTIAL/UNKNOWN/GAP, reason |
| `history.record` | record_id, source_id, extraction_slot, origin |
| `history.record_revision` | revision_id, record_id, pipeline version, time bounds, recorded_at, envelope JSONB |
| `history.evidence` | revision_id, raw_id 또는 parent_revision_id, fragment |
| `resolution.entity` | entity_id, type, created_event_id |
| `resolution.identifier` | identifier_id, namespace, value, source scope |
| `resolution.link_revision` | decision_id, revision_id, predicate, subject/object, validity, status, evidence |
| `annotation.taxonomy_version` | version_id, label definitions |
| `annotation.annotation_revision` | annotation_id, revision_id, taxonomy version, target, value, author |
| `annotation.target_member` | annotation_revision_id + ordinal, record_revision_id |
| `annotation.review_event` | platform_event_id, annotation_revision_id, action, reviewer |
| `readmodel.timeline_edition` | edition_id, input manifest, platform revision, rule versions, status |
| `readmodel.timeline_entry` | projection_segment_id, entity_id, revision_id, lane, sort_time, time bounds |
| `readmodel.edition_segment` | edition_id + projection_segment_id; 변경 없는 segment 공유 |
| `readmodel.annotation_current` | annotation_id, active_revision_id, status, aggregate_version |
| `delivery.dataset_version` | dataset_id, version_id, edition_id, frozen members, manifest_ref, checksum |
| `infra.outbox` | message_id PK, owner, stream_key, sequence, payload, published_at |
| `infra.inbox` | consumer + message_id + processing_version UNIQUE |
| `infra.job` | job_id, kind, status, lease, input refs, progress, failure_ref |

`evidence`는 raw_id 또는 parent_revision_id 중 하나를 명시적으로 참조한다. 구현에서는 CHECK 제약과 project를 포함한 FK로 검증한다.

`platform_event`, raw record, record revision, link revision, annotation revision은 append-only로 관리한다. current projection, lease, checkpoint, job 진행률, outbox 전달 상태는 갱신할 수 있다. 중요한 업무 상태 전이는 이벤트에 남긴다.

### 인덱스와 조회

- raw dedup: `(project_id, source_id, generation, native_record_key) UNIQUE`
- platform events: `(project_id, project_revision)` 및 `(project_id, aggregate_id, aggregate_version)`
- timeline segment: `(project_id, projection_segment_id, entity_id, sort_time, record_id, revision_id)`; edition membership으로 범위 제한
- event revisions: `(project_id, record_id, recorded_at)` 및 출처·유형·시간 필터 인덱스
- identifiers: `(project_id, namespace, value, source_scope)`
- annotation target membership: `(project_id, record_revision_id, annotation_revision_id)`
- interval overlap: `tstzrange` + GiST; query 범위는 기본 `[from, to)`

MVP는 unpartitioned table과 필요한 B-tree/GiST로 시작한다. 데이터가 커지면 record revision/projection을 날짜와 project shard 기준으로 partition한다. PostgreSQL의 partitioned unique 제약에 맞춰 key와 FK를 함께 마이그레이션하며, 전역 record registry/dedup registry는 별도로 유지한다.

### ER 관계

```mermaid
erDiagram
    SOURCE ||--o{ RAW_RECORD : collects
    RAW_RECORD ||--o{ EVIDENCE : supports
    RECORD ||--|{ RECORD_REVISION : versions
    RECORD_REVISION ||--|{ EVIDENCE : cites
    RECORD_REVISION ||--o{ LINK_REVISION : resolved_by
    ENTITY ||--o{ LINK_REVISION : receives
    RECORD_REVISION ||--o{ TARGET_MEMBER : labeled_in
    ANNOTATION_REVISION ||--|{ TARGET_MEMBER : anchors
    PLATFORM_EVENT ||--o{ ANNOTATION_REVISION : creates
    PLATFORM_EVENT ||--o{ REVIEW_EVENT : records
    TIMELINE_EDITION ||--o{ TIMELINE_ENTRY : contains
    DATASET_VERSION }o--|| TIMELINE_EDITION : freezes
```

## 14. 재처리와 데이터셋 재현성

입력은 확정된 batch manifest와 platform revision의 조합으로 고정한다. 여러 source의 수집 경계는 각각의 checkpoint를 담은 vector로 나타낸다. 아직 commit되지 않았을 수 있는 연속 번호만으로 high watermark를 정하지 않는다.

`ReplayRequest`는 다음을 지정한다.

```text
input_manifest_id
source_checkpoint_vector
platform_project_revision
parser_versions / mapping_rule_versions / label_rule_versions
taxonomy_version
code_artifact_digest
```

새 edition에 projection과 제안을 생성하고, 건수·추가·삭제·변경·미해결 연결·라벨 영향을 비교한다. 검사 후 `TimelineEditionActivated`를 발행해 active pointer를 전환한다. 이전 edition은 보존한다.

같은 입력과 처리 버전에서는 의미적으로 같은 결과를 얻도록 한다. run ID와 처리 시각 등 실행 metadata는 동일성 비교에서 제외한다. 규칙이 외부 lookup이나 model 출력에 의존한다면 그 결과도 버전이 고정된 입력에 포함한다.

Dataset manifest는 raw checksum, record revision IDs, link decision revisions, annotation revisions와 승인 event IDs, taxonomy, edition, rules, export format version, code digest를 포함한다. 큰 membership 목록은 별도 object로 저장하고 checksum으로 참조한다.

승인된 annotation만 export한다면 지정한 knowledge snapshot에서 승인 상태였던 revision을 선택한다. 이후 정정한 결과가 과거 dataset에 섞이지 않도록 한다.

## 15. API 계약

공통 prefix는 `/api/v1/projects/{projectId}`다. resource ID와 함께 project 접근 권한을 검증한다.

| Method / path | 처리 |
|---|---|
| `POST /sources` | source 등록 명령 |
| `POST /sources/{id}/probe` | 연결·schema·시간 후보 검사, 202 job |
| `POST /sources/{id}/collections` | 수집 시작, 202 job |
| `POST /uploads` | 제한된 upload URL 생성 |
| `POST /uploads/{id}/complete` | checksum 검증 후 수집 예약 |
| `GET /sources/{id}/coverage` | 기간·정밀도·gap |
| `POST /rules/{id}/versions` | parser/mapping/label rule version 생성 |
| `POST /rules/{id}/previews` | 샘플에 dry-run, 업무 데이터 변경 없음 |
| `POST /rules/{id}/versions/{version}/publish` | 규칙 배포 명령 |
| `GET /entities` | type·identifier 검색 |
| `GET /entities/{id}/timeline` | edition, 시간축, 범위, filter, cursor |
| `GET /records/{id}/revisions/{revisionId}` | 정규화 기록과 근거 |
| `GET /raw-records/{id}/preview` | 마스킹된 원본 fragment |
| `GET /link-proposals` | 검수 대기 후보 |
| `POST /links/{id}/decisions` | 승인·거절·철회 명령 |
| `POST /entities/{id}/merge-decisions` | 병합·병합 취소 명령 |
| `POST /annotations` | draft 생성 |
| `POST /annotations/{id}/revisions` | 새 내용과 target revision |
| `POST /annotations/{id}/submissions` | 제출 명령 |
| `POST /annotations/{id}/reviews` | 승인·반려 명령 |
| `GET /label-taxonomies` | 분류 체계와 버전 조회 |
| `POST /label-taxonomies/{id}/versions` | 새 라벨 분류 체계 버전 발행 |
| `GET /annotation-proposals` | 이벤트·구간·흐름 라벨 제안 조회 |
| `GET /annotations/{id}/history` | platform event 이력 |
| `GET /platform-events` | aggregate별·project revision별 이력 |
| `POST /knowledge-snapshots/resolve` | knownAt을 재현용 snapshot token으로 변환 |
| `POST /replays` | 재처리, 202 job |
| `POST /timeline-editions/{id}/activate` | edition 전환 명령 |
| `POST /datasets/{id}/versions` | 입력과 승인 revision 고정 후 export, 202 job |
| `GET /jobs/{id}` | 진행률·실패·checkpoint |
| `GET /stream` | SSE로 job 상태·projection revision 알림 |

명령 API는 `Idempotency-Key`를 필수로 한다. 기존 aggregate 변경 API는 `If-Match`도 요구한다. `202`는 예약된 상태이며 `Location`에 job URL을 반환한다. 검증 오류는 422, 오래된 version은 412, 업무상 충돌은 409, 원천의 일시적 연결 실패는 job failure 상태로 표현한다.

Timeline query 예시:

```http
GET /api/v1/projects/project-demo/entities/order-123/timeline
    ?editionId=edition-1
    &axis=SOURCE_TIME
    &from=2026-10-20T00:00:00Z
    &to=2026-10-21T00:00:00Z
    &limit=200
```

```json
{
  "edition_id": "edition-1",
  "knowledge_snapshot_id": "knowledge-1",
  "applied_project_revision": 46,
  "items": [],
  "next_cursor": null,
  "coverage": {"status": "PARTIAL", "unresolved_count": 2},
  "time_policy": {"unknown_time": "SEPARATE_LANE"}
}
```

실제 item은 temporal record revision, entity link revision, 표시 시간 근거, 최신 허용 라벨 projection을 포함한다. cursor는 edition, query hash, 정렬 tuple을 담은 서명 token이다. 페이지 중 edition이 바뀌어 생기는 중복·누락을 방지한다.

넓은 시간 범위는 먼저 서버 histogram을 조회한다. `GET /entities/{id}/timeline/buckets?bucket=...`로 원천별 개수·오류·미상 시간을 집계하고 zoom 시 상세 항목을 가져온다.

## 16. React 화면과 반응형 동작

메인 화면은 프로젝트 개요, 원천 관리, 매핑 규칙, 타임라인 작업실, 검수함, 데이터셋, 처리 이력으로 구성한다.

| 뷰포트 | 타임라인 작업실 |
|---|---|
| Desktop 1200px 이상 | 왼쪽 대상·필터, 중앙 lane과 기록 목록, 오른쪽 원본·라벨 panel |
| Tablet 768–1199px | 필터 drawer, 중앙 timeline, 선택 항목의 접이식 상세 |
| Mobile 767px 이하 | 세로 event list 중심, 원본·라벨은 별도 sheet, 구간은 시작/끝 입력과 탭 선택 |

모바일에서도 검수와 라벨 정정을 지원한다. 드래그에만 의존하지 않고 키보드·터치·시간 입력을 제공한다.

UI 핵심:

- 원천별 lane과 공통 entity lane.
- 정확한 시각은 점, 불확실한 범위는 band, 시간 미상은 별도 영역.
- DB snapshot과 실제 변경 기록에 서로 다른 배지.
- 파싱된 값 옆에 원본 필드와 timezone.
- 추정 링크와 승인 링크의 시각적 구분.
- 원본 근거, 연결 사유, 라벨 이력을 같은 선택 항목에서 열기.
- 당시 보기에는 knowledge snapshot과 적용 rules를 항상 표시.
- 수집 누락과 late arrival을 빈 구간으로 표시하며 정상 상태로 간주하지 않기.

React Router는 URL 기반 project/entity/edition/filter 탐색, TanStack Query는 서버 상태 cache·pagination·mutation invalidation에 사용한다. 컴포넌트 로컬 상태에는 선택·drawer·편집 draft만 둔다. 서버 결과 전체를 별도 전역 store에 중복 저장하지 않는다. [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview)

대량 목록은 virtualization, 넓은 시간축은 서버 bucket 집계로 처리한다. 화면에 전체 이력을 내려받지 않는다. SSE는 작은 갱신 알림만 전달하고 실제 데이터는 REST로 조회한다. reconnect 시 상태를 다시 조회하므로 알림 자체는 원본 이력이 아니다.

## 17. 배포와 운영

개발 환경은 Docker Compose로 FE, API, collector, processor, relay, PostgreSQL, Kafka, S3 호환 저장소를 띄운다. 개발 Kafka는 단일 node로 단순화할 수 있다.

운영에서는 API 최소 2 replicas, Kafka 3 brokers, PostgreSQL primary/standby와 백업, 내구성 있는 object storage를 기본으로 한다. worker replica 수는 group별 lag와 처리 시간으로 조정한다. Kubernetes는 운영 환경이 있을 때 사용하며 로컬 MVP의 필수 조건은 아니다.

Collector를 고객 네트워크 내부에 두는 확장도 허용한다. outbound TLS 방식으로 원본 업로드와 수집 acknowledgement를 전달하고, 중앙에서 고객 DB로 직접 접속할 필요를 줄인다. 이 agent 배포 방식은 MVP 이후 단계다.

### 접근 제어와 보존

- OIDC 로그인과 Spring Security, secure HttpOnly session cookie. 세션은 Spring Session JDBC로 공유하고 CSRF 검증을 적용한다.
- browser에 source DB 접속정보나 object storage 영구 credential을 전달하지 않는다.
- project scope를 모든 query와 background job에 적용한다. RLS는 defense-in-depth로 추가하고, migration owner와 runtime role을 분리한다.
- RLS 적용 시 runtime role은 BYPASSRLS를 갖지 않고 table owner로 실행하지 않는다. connection pool에서는 transaction-local project context를 사용한다. [PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- 원본 preview에는 field masking을 적용하고 다운로드 권한을 별도 검사한다.
- source 접속은 관리자가 허용한 host·port와 network policy를 사용한다. 업로드 파일의 크기와 압축 해제 한도를 제한한다.
- project별 원본·정규화 이력·dataset 보존 기간을 설정한다. 삭제·보존 만료는 근거의 availability와 재현 가능한 기간에 반영한다.
- append-only는 업무 이력의 변경 방식이다. 명시적인 삭제 정책에 따른 원본 삭제·민감정보 제거는 관리 경로에서 수행하고 최소한의 비민감 삭제 기록을 남긴다.

### 관측 항목

수집 lag, source coverage, polling scan 상태, Kafka consumer lag, outbox oldest age, 미해결 링크 비율, 격리 비율, annotation 검수 대기, projection revision 차이, replay duration, export checksum 오류를 측정한다.

서비스 tracing은 원천의 업무 correlation ID와 별개인 `trace_id`를 사용한다. `project_id`, job ID, raw ID, message ID로 장애 지점을 추적한다.

### 초기 검증 목표

실측 성능 약속이 아니라 파일럿에서 검증할 가정이다.

- 파일럿 1~3개 프로젝트, 프로젝트당 최대 100만 공통 기록, 동시 사용자 20명.
- 시간 범위를 제한한 대상 timeline 200건 조회 P95 1초 이내.
- 원본이 수집기까지 도착한 뒤 기본 projection 반영 P95 10초 이내. polling 간격은 별도다.
- control command commit 이후 화면의 경량 상태는 즉시 응답, 무거운 projection은 revision 진행을 표시.
- 100만 기록 replay는 별도 worker에서 수행하고 API 응답 지연을 침해하지 않도록 quota 적용.
- 같은 입력 중복 전달 시 관측 identity·도메인 결정의 중복 반영 0건.

복구 시 PostgreSQL backup과 object manifests의 대응을 점검하고, 누락된 projection은 재생한다. Kafka retention은 replay 편의 기간이며 장기 보존 정책을 대신하지 않는다.

## 18. 구현 순서와 검증 시나리오

| 단계 | 산출물 | 통과 기준 |
|---|---|---|
| A | event 계약, project journal, outbox/inbox, 기본 인증 | 같은 command 재시도와 stale version을 올바르게 처리 |
| B | DB snapshot·polling, 로그 업로드, Git 수집 | raw provenance·checkpoint·coverage가 남음 |
| C | 정규화와 entity linking, timeline projection | 다중 원천 주문 흐름을 보여주고 불확실성을 표시 |
| D | taxonomy, event/interval/sequence annotation, 검수 | revision과 승인 근거가 재현됨 |
| E | knowledge snapshot, replay, dataset export | 당시 판단과 현재 재해석을 비교하고 export를 고정 |
| F | 부하·장애·권한 검증, 파일럿 | 수집 재개, 격리 복구, 프로젝트 격리 검증 |

필수 검증 사례:

1. `created_at` marker에 현재 DB 상태를 과거 상태로 붙이지 않는다.
2. polling 사이 여러 변경을 알 수 없다는 품질 정보가 보존된다.
3. 같은 timestamp의 서로 다른 로그 두 줄은 별개 기록이다.
4. source ID가 다른 같은 숫자 키가 자동으로 같은 entity가 되지 않는다.
5. Kafka 재전달과 collector lease 만료 이후에도 중복·오래된 checkpoint 반영이 없다.
6. object upload 성공/DB 실패, DB 성공/Kafka 실패를 각각 복구한다.
7. parser 변경과 entity 병합 취소 후에도 기존 승인 라벨 anchor와 dataset이 유지된다.
8. 늦게 도착한 과거 기록이 당시 보기에는 없고 현재 보기에는 나타난다.
9. 타임라인 pagination 도중 새 데이터가 들어와도 고정 edition의 결과가 흔들리지 않는다.
10. 승인 이후 구간에 새 기록이 들어와도 기존 annotation membership은 바뀌지 않는다.
11. platform event replay가 source 수집이나 외부 side effect를 재실행하지 않는다.
12. 프로젝트 A의 ID를 프로젝트 B 요청에 넣어도 데이터와 원본이 노출되지 않는다.

## 19. 범위 확장 기준

CDC를 먼저 추가할 조건은 polling의 중간 변경 누락이 실제 라벨 품질을 해치는 경우다. 검색 엔진은 PostgreSQL의 전문검색·필터 성능 한계가 확인될 때 추가한다. 분석 저장소는 대규모 집계가 운영 query를 방해할 때 분리한다.

분산 서비스 분리는 normalization, replay/export, timeline query 순으로 부하와 소유권을 보고 결정한다. label command와 review의 일관성 경계는 유지한다.

남은 제품 결정은 파일럿 업종, 실제 원천 schema, 하루 발생량, 수집 가능한 권한, 보존 기간, 라벨 정의다. 현재 설계는 이 값들을 설정과 version으로 받도록 하며, 한 가지 업종에 공통 이력 모델을 고정하지 않는다.
