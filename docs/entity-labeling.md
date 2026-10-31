# 대상 통합 타임라인과 기록 라벨링

## 서비스 경계

React → mapping-service → history-service API로 조회합니다. 서비스 간 DB 직접 조인은 없습니다. history-service가 원천 이력·식별자 인덱스·수집 배치 스냅샷을 소유하고, mapping-service가 승인된 식별자 집합·라벨 판단을 소유합니다. 수집은 기존 ingestion/Kafka 경로를 유지합니다.

라벨 명령을 현재 mapping-service에 배치한 이유는 매핑 철회와 라벨 적용의 순서를 한 DB 트랜잭션에서 보장하기 위해서입니다. history API 호출은 잠금 밖에서 수행하고, 저장 직전 mapping_head의 프로젝트 잠금을 잡아 승인 버전을 재검사합니다. 라벨 정의·적용·철회, 현재 상태, 영수증, 저널, outbox가 원자적으로 커밋됩니다. 조회 복제본이나 별도 annotation-service로 추출할 경우에는 승인 버전의 확정/유효성 프로토콜을 먼저 마련해야 합니다.

## 조회 규칙

- 대상 ID는 기존 DB 식별자 앵커를 그대로 사용합니다. APPROVED 매핑만 원천 ID·이름공간·값 범위로 확장합니다. 다른 원천에서 우연히 같은 값이 나타나도 합치지 않습니다.
- DB는 STATE_SNAPSHOT과 TIME_MARKER, 로그/CSV는 LOG_ENTRY를 포함합니다. 동일 revision_id가 여러 식별자에 걸려도 한 번 표시합니다.
- 기존 history_identifier 투영에 시각과 history_sequence를 추가했습니다. 각 식별자 범위를 복합 인덱스로 제한하고 정렬한 다음 UNION으로 합칩니다. OFFSET이나 전체 이력의 애플리케이션 메모리 정렬을 사용하지 않습니다.
- 정렬은 `(sort_time, history_sequence)`입니다. 날짜 구간은 시작 시각, 시각 미상은 observed_at에 배치합니다. 표시할 때 원래 shape/basis를 보존합니다.
- 최초 조회에서 이미 커밋된 accepted_batch 목록을 15분 스냅샷에 고정합니다. 이후 들어온 배치, 특히 과거 시각의 지연 도착 데이터는 그 조회에 끼어들지 않습니다.
- 스냅샷은 프로젝트·대상·매핑 버전·정확한 식별자 범위에 결합됩니다. 매핑 버전은 정렬된 승인 매핑 ID/버전 집합의 SHA-256입니다. 조회 전후 버전을 검사하고 페이지 간 변경도 거절합니다. 이는 영구 과거 조회 기능이 아니라 단기 일관된 읽기입니다.
- 브라우저는 라벨 대상 선택 시 스냅샷/매핑 버전을 고정합니다. 다른 창의 매핑 변경은 주기 조회로 표시하고, 서버는 저장 직전 다시 검사합니다. 전체 새로고침으로 읽기 스냅샷이 바뀌어도 기존 선택을 새 근거로 자동 전환하지 않습니다.

## 라벨 데이터

`label_definition`: 프로젝트별 이름(대소문자 무시 중복 금지), 설명. 현재는 정의 수정/삭제 없이 새 정의를 만듭니다.

`annotation`: 대상, 라벨 ID와 이름, ACTIVE/WITHDRAWN, version, 이유, `basis`와 `records`를 보존합니다. basis에는 승인 매핑 ID/버전·식별자 범위·조회 스냅샷 ID가 포함됩니다. records에는 선택한 revision_id/record_id/source_id/checksum이 포함됩니다. 체크섬은 이력 저장 시 보존한 값이며, 화면에서 원본을 열 때 파일 무결성도 확인합니다.

`annotation_record`: 동일 프로젝트/대상/기록/라벨의 중복 유효 적용을 막는 검색 투영입니다. 일부 기록만 겹치는 배치도 409로 전체 거절합니다. 기존 적용을 철회한 후 새 적용을 생성할 수 있습니다. 수정·철회는 원본 이력을 변경하지 않습니다.

`annotation_event`: LabelCreated, AnnotationApplied, AnnotationWithdrawn을 TemporalRecord로 기록합니다. mapping_event와 동일한 프로젝트 revision 카운터를 사용하므로 각 개별 테이블의 번호에는 간격이 있을 수 있습니다. 둘을 합치면 판단 순서를 확인할 수 있습니다. Kafka `wc.platform.events.v1`의 동일한 `project|mapping` 키로 outbox 발행합니다.

매핑이 바뀌면 기존 라벨은 자동 삭제/철회되지 않습니다. 당시 판단으로 보존하고 `basis_current=false`로 표시합니다. 이 비교는 보수적으로 승인 집합 전체를 비교합니다. 무관한 연결 추가만 있어도 재검토 표시될 수 있습니다. 승인 연결이 0개가 된 대상도 라벨 이력이 있으면 대상 목록에 남습니다. 과거 라벨 철회는 이력 서비스 가용성에 의존하지 않습니다.

## 공개 API (mapping-service, 8084)

모든 경로 앞에 `/api/v1/projects/{project}`를 붙입니다. 로그인 세션과 프로젝트 권한이 필요하며 POST에는 `Idempotency-Key`와 `X-CSRF-TOKEN`을 보냅니다. 연결 승인은 관리자·검수자, 라벨 적용은 관리자·검수자·작업자가 수행합니다. 작업자는 자신의 라벨만 철회할 수 있습니다. [접근 제어](security-runtime.md)를 참고하세요.

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/entities?after=&limit=30` | 승인 연결 또는 라벨 이력이 있는 대상, 문자열 커서 |
| GET | `/entities/{entity}/timeline?mappingVersion=&snapshot=&cursor=&limit=50` | 최초는 빈 조회 토큰, 후속은 응답의 버전/스냅샷/커서 |
| GET / POST | `/labels` | 목록(after 숫자 커서), 생성 `{name,description}` |
| GET / POST | `/entities/{entity}/annotations` | 판단 목록(after 숫자 커서), 라벨 적용 |
| GET | `/annotations/{id}` | 적용 당시 근거를 포함한 개별 판단 |
| POST | `/annotations/{id}/withdraw` | `{reason}`, `If-Match: <version>` 필요 |
| GET | `/annotation-events?annotationId=&afterRevision=0&limit=100` | 변경 저널, 빈 ID는 프로젝트 전체 |

적용 요청:

```json
{
  "labelId": "label-uuid",
  "mappingVersion": "timeline-response-sha256",
  "snapshotId": "timeline-response-snapshot-id",
  "revisionIds": ["record-revision-uuid"],
  "reason": "DB 관측과 로그 원본을 비교해 결제 지연으로 판단했습니다."
}
```

200: 완료. 400: 입력 오류. 404: 해당 프로젝트의 라벨/판단 없음. 409: 매핑 변경·이미 적용·잘못된 전이·명령 키 재사용. 410: 만료/조회 범위 불일치. 412: 철회 버전 충돌. 422: 대상 승인 연결 한도 초과. 503: 이력 서비스 오류. 응답을 받지 못했으면 같은 본문과 멱등 키로 재시도합니다.

history-service의 내부 POST `/internal/v1/projects/{project}/entity-records/search`, `/internal/v1/projects/{project}/entity-records/verify`는 원천 범위를 입력받습니다. 일반 웹 프록시에 직접 노출하지 않으며 `X-Service-Key`가 필요합니다. 공개 API에서는 서비스 키만으로 사용자 요청을 수행할 수 없습니다. verify는 요청한 모든 기록이 같은 프로젝트·대상 범위·조회 배치에 속하는지 확인합니다.

## 마이그레이션과 검증

history V5는 기존 식별자에 정렬 키를 채우고 DB TIME_MARKER 식별자를 추가합니다. 매핑 화면의 식별자 검색은 여전히 상태/로그 원본만 표시합니다. mapping V3는 라벨/판단 테이블과 불변 트리거를 추가합니다. 실행 중인 서비스를 중지하고 빌드·재시작하면 Flyway가 적용합니다. 기존 자료를 삭제하지 않습니다. 대용량 운영 DB에서는 이 인덱스/백필을 점검 창 또는 별도 단계로 나눠야 합니다.

```powershell
.\scripts\stop-local.ps1 -AppsOnly
cd backend
.\mvnw.cmd package
cd ..\frontend
npm run build
cd ..
.\scripts\start-infra.ps1
.\scripts\start-apps.ps1
node scripts/entity-smoke.mjs
# mapping 검증 프로젝트도 새로 만들고 DB/로그 수집부터 통합 검증합니다.
```

`scripts/annotation-db-check.sql`은 wc_mapping DB에서 트랜잭션을 롤백하며 저널/근거/라벨 정의의 불변성과 삭제 방지를 검증합니다. `scripts/validate-contracts.py`는 `.local/annotation-records.json`도 검사합니다.

MVP 한도: 대상당 승인 연결 100개, 페이지·한 번의 라벨 적용 최대 100개 기록. 데이터셋 발행, 라벨 검수 워크플로, 기간 라벨, 자동 라벨, 식별자 재사용 기간, 대상 병합/분할은 포함하지 않습니다. 운영 부하 성능 수치는 아직 측정하지 않았습니다.
