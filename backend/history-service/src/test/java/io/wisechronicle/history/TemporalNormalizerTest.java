package io.wisechronicle.history;

import io.wisechronicle.common.Json;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class TemporalNormalizerTest {
    @Test void cdcDeletionIdentifiesBeforeAndSnapshotDoesNotInferHistory() {
        var batch=new HashMap<>(batch("API"));
        batch.put("source_config",Map.of("format","CDC","idFields",Map.of("id","orders.id")));
        var deletion=TemporalNormalizer.normalize(batch,raw(Map.of("op","d","before",Map.of("id","O-7")))).getFirst();
        assertThat(deletion).containsEntry("operation","DELETE").containsEntry("kind","STATE_CHANGE");
        assertThat(Json.map(deletion.get("time"))).containsEntry("shape","UNKNOWN");
        assertThat(Json.map(((List<?>)deletion.get("identifiers")).getFirst())).containsEntry("field_path","/before/id").containsEntry("value","O-7");
        var snapshot=TemporalNormalizer.normalize(batch,raw(Map.of("op","r","after",Map.of("id","O-7"),"timestamp","2000-01-01T00:00:00Z"))).getFirst();
        assertThat(snapshot).containsEntry("kind","STATE_SNAPSHOT");
        assertThat(Json.map(snapshot.get("time"))).containsEntry("basis","OBSERVATION").containsEntry("at","2026-10-20T14:00:00Z");
    }
    Map<String,Object> batch(String type) {
        return Map.of("project_id","p1","source_id","s1","source_type",type,
            "source_config",Map.of("timezone","Asia/Seoul","idFields",Map.of("id","orders.id")));
    }
    Map<String,Object> raw(Map<String,Object> payload) {
        return Map.of("raw_id","raw-1","generation","snapshot-1","native_record_key","O-123",
            "locator",Map.of("row",1),"observed_at","2026-10-20T14:00:00Z","payload",payload);
    }
    @Test void currentStateIsNeverBackdatedToCreatedOrUpdatedAt() {
        var records=TemporalNormalizer.normalize(batch("POSTGRESQL"),raw(Map.of(
            "id","O-123","status","PAID","created_at","2026-10-20T10:00:00+09:00","updated_at","2026-10-20T10:05:00+09:00")));
        assertThat(records).hasSize(3);
        assertThat(Json.map(records.getFirst().get("time"))).containsEntry("basis","OBSERVATION").containsEntry("at","2026-10-20T14:00:00Z");
        assertThat(Json.map(records.get(1).get("payload"))).doesNotContainKey("state").doesNotContainKey("status");
        assertThat(Json.map(records.get(2).get("time"))).containsEntry("basis","SOURCE_UPDATED").containsEntry("at","2026-10-20T01:05:00Z");
    }
    @Test void absentAndAmbiguousTimesStayUnknown() {
        assertThat(TemporalNormalizer.time(null,"OCCURRED",Map.of())).containsEntry("shape","UNKNOWN");
        assertThat(TemporalNormalizer.time("2026-10-20T10:00:00","OCCURRED",Map.of())).containsEntry("shape","UNKNOWN");
        assertThat(TemporalNormalizer.time("2026-11-01T01:30:00","OCCURRED",Map.of("timezone","America/New_York"))).containsEntry("shape","UNKNOWN");
        assertThat(TemporalNormalizer.time("2026-03-08T02:30:00","OCCURRED",Map.of("timezone","America/New_York"))).containsEntry("shape","UNKNOWN");
    }
    @Test void dateOnlyIsAnIntervalIncludingDstDayLength() {
        var time=TemporalNormalizer.time("2026-03-08","OCCURRED",Map.of("timezone","America/New_York"));
        assertThat(time).containsEntry("shape","INTERVAL").containsEntry("precision","DAY").containsEntry("to_inclusive",false);
        assertThat(Duration.between(Instant.parse(time.get("from").toString()),Instant.parse(time.get("to").toString())).toHours()).isEqualTo(23);
    }
    @Test void sourcePrecisionSurvivesTrailingZeros() {
        assertThat(TemporalNormalizer.time("2026-10-20T10:00:00.123000+09:00","OCCURRED",Map.of())).containsEntry("precision","MICROSECOND");
        assertThat(TemporalNormalizer.time("2026-10-20T10:00+09:00","OCCURRED",Map.of())).containsEntry("precision","MINUTE");
    }
    @Test void repeatedNormalizationKeepsIdentityAndPreservesUnknownFlag() {
        var raw=raw(Map.of("message","time missing","id","O-123"));
        var first=TemporalNormalizer.normalize(batch("LOG_FILE"),raw).getFirst();
        var next=TemporalNormalizer.normalize(batch("LOG_FILE"),raw).getFirst();
        assertThat(first.get("revision_id")).isEqualTo(next.get("revision_id"));
        assertThat(Json.map(first.get("provenance")).get("quality_flags")).isEqualTo(List.of("TIME_UNKNOWN"));
        assertThat(Json.map(first.get("time"))).doesNotContainKey("at");
        assertThatThrownBy(() -> TemporalNormalizer.normalize(batch("LOG_FILE"),raw(Map.of("event_type","x".repeat(201))))).isInstanceOf(IllegalArgumentException.class);
    }
    @Test void gitKeepsBothTimesWithoutInferringDeployment() {
        var record=TemporalNormalizer.normalize(batch("GIT"),raw(Map.of(
            "author_time","2026-10-19T10:00:00+09:00","committer_time","2026-10-20T10:00:00+09:00","commit","abc"))).getFirst();
        assertThat(Json.map(record.get("time"))).containsEntry("basis","GIT_COMMITTER");
        assertThat(record.get("additional_times")).isInstanceOf(List.class);
        assertThat(Json.map(record.get("provenance")).get("quality_flags")).isEqualTo(List.of("DEPLOYMENT_TIME_UNKNOWN"));
    }
}
