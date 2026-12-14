package io.wisechronicle.history;

import io.wisechronicle.common.Json;
import java.time.*;
import java.util.*;

public final class TemporalNormalizer {
    private TemporalNormalizer() {}
    public static final String VERSION="normalizer-1";
    public static List<Map<String,Object>> normalize(Map<String,Object> batch,Map<String,Object> raw) {
        Map<String,Object> data=Json.map(raw.get("payload")),config=Json.map(batch.get("source_config"));
        String type=batch.get("source_type").toString();
        var records=new ArrayList<Map<String,Object>>();
        if(type.equals("POSTGRESQL")) {
            records.add(record(batch,raw,"state","STATE_SNAPSHOT","row.state_observed","OBSERVE",Map.of("state",data),instant(raw.get("observed_at").toString(),"OBSERVATION")));
            for(String column:List.of(Json.text(config,"createdField","created_at"),Json.text(config,"updatedField","updated_at"))) {
                if(data.get(column)==null) continue;
                String basis=column.equals(Json.text(config,"createdField","created_at"))?"SOURCE_CREATED":"SOURCE_UPDATED";
                records.add(record(batch,raw,column,"TIME_MARKER","row."+column+"_reported","REPORT",
                    Map.of("field",column,"reported_value",data.get(column)),time(data.get(column),basis,config)));
            }
        } else if(type.equals("API")&&"CDC".equals(config.get("format"))) {
            String operation=switch(Json.text(data,"op","")) {
                case "c" -> "INSERT"; case "u" -> "UPDATE"; case "d" -> "DELETE"; case "r" -> "OBSERVE";
                default -> throw new IllegalArgumentException("Invalid CDC operation");
            };
            Object timestamp=data.get(Json.text(config,"timeField","timestamp"));
            boolean snapshot=operation.equals("OBSERVE");
            var timing=snapshot?instant(raw.get("observed_at").toString(),"OBSERVATION"):time(timestamp,"OCCURRED",config);
            records.add(record(batch,raw,"change",snapshot?"STATE_SNAPSHOT":"STATE_CHANGE",
                "row."+operation.toLowerCase(Locale.ROOT),operation,data,timing));
        } else if(type.equals("GIT")) {
            var record=record(batch,raw,"commit","VCS_COMMIT","repository.commit_observed","COMMIT",data,time(data.get("committer_time"),"GIT_COMMITTER",config));
            record.put("additional_times",List.of(time(data.get("author_time"),"GIT_AUTHOR",config)));records.add(record);
        } else {
            String field=Json.text(config,"timeField","timestamp");
            records.add(record(batch,raw,"entry","LOG_ENTRY",Json.text(data,"event_type","log.entry"),"REPORT",data,time(data.get(field),"OCCURRED",config)));
        }
        return records;
    }
    public static Map<String,Object> time(Object raw,String basis,Map<String,Object> config) {
        if(raw==null||raw.toString().isBlank()) return Map.of("shape","UNKNOWN","basis",basis,"precision","UNKNOWN");
        String text=raw.toString(),zone=Json.text(config,"timezone","");
        try {
            Instant parsed;
            try { parsed=OffsetDateTime.parse(text).toInstant(); }
            catch(Exception e) {
                if(zone.isBlank()) throw new IllegalArgumentException("Timezone required");
                if(text.matches("\\d{4}-\\d{2}-\\d{2}")) {
                    var day=LocalDate.parse(text);var timezone=ZoneId.of(zone);
                    return Map.of("shape","INTERVAL","basis",basis,"precision","DAY","from",day.atStartOfDay(timezone).toInstant().toString(),
                        "to",day.plusDays(1).atStartOfDay(timezone).toInstant().toString(),"from_inclusive",true,"to_inclusive",false,"source_timezone",zone,"raw_value",text);
                }
                var local=LocalDateTime.parse(text.replace(' ','T'));
                var timezone=ZoneId.of(zone);
                if(timezone.getRules().getValidOffsets(local).size()!=1) throw new IllegalArgumentException("Ambiguous local time");
                parsed=local.atZone(timezone).toInstant();
            }
            var result=new LinkedHashMap<String,Object>(instant(text,basis));
            result.put("at",parsed.toString());result.put("raw_value",text);
            if(!zone.isBlank()) result.put("source_timezone",zone);
            return result;
        } catch(Exception e) { return Map.of("shape","UNKNOWN","basis",basis,"precision","UNKNOWN","raw_value",text); }
    }
    static Map<String,Object> instant(String time,String basis) {
        int digits=0;var matcher=java.util.regex.Pattern.compile("\\.(\\d+)").matcher(time);
        if(matcher.find()) digits=matcher.group(1).length();
        String precision=digits>6?"NANOSECOND":digits>3?"MICROSECOND":digits>0?"MILLISECOND":"SECOND";
        if(time.matches(".*[T ]\\d{2}:\\d{2}(?:Z|[+-]\\d{2}:\\d{2})?")) precision="MINUTE";
        return Map.of("shape","INSTANT","basis",basis,"precision",precision,"at",time);
    }
    private static Map<String,Object> record(Map<String,Object> batch,Map<String,Object> raw,String slot,String kind,String eventType,String operation,Map<String,Object> payload,Map<String,Object> time) {
        if(eventType.isBlank()||eventType.length()>200) throw new IllegalArgumentException("Invalid event type");
        String id=Json.id(raw.get("raw_id").toString(),slot),revision=Json.id(id,VERSION);
        Map<String,Object> config=Json.map(batch.get("source_config")),data=Json.map(raw.get("payload"));
        var identifiers=new ArrayList<Map<String,Object>>();
        String nested="API".equals(batch.get("source_type"))&&"CDC".equals(config.get("format"))?("d".equals(data.get("op"))?"before":"after"):"";
        Json.map(config.get("idFields")).forEach((field,namespace) -> {
            var value=(nested.isEmpty()?data:Json.map(data.get(nested))).get(field);
            if(value!=null&&!value.toString().isBlank()) identifiers.add(Map.of("namespace",namespace.toString(),"value",value.toString(),"role","SUBJECT","field_path",
                (nested.isEmpty()?"":"/"+nested)+"/"+field.replace("~","~0").replace("/","~1")));
        });
        var flags=new ArrayList<String>();
        if(time.get("shape").equals("UNKNOWN")) flags.add("TIME_UNKNOWN");
        if(kind.equals("STATE_SNAPSHOT")) flags.add("HISTORY_BEFORE_OBSERVATION_UNKNOWN");
        if(kind.equals("TIME_MARKER")) flags.add("HISTORICAL_STATE_NOT_AVAILABLE");
        if(kind.equals("VCS_COMMIT")) flags.add("DEPLOYMENT_TIME_UNKNOWN");
        if(data.containsKey("_unstructured")) flags.add("UNSTRUCTURED_RECORD");
        if(!nested.isEmpty()) flags.add("SOURCE_REPORTED_CDC");
        var result=new LinkedHashMap<String,Object>();
        result.put("schema_version","1.0");result.put("record_id",id);result.put("revision_id",revision);result.put("project_id",batch.get("project_id"));
        result.put("origin","EXTERNAL");result.put("kind",kind);result.put("event_type",eventType);result.put("operation",operation);
        result.put("source",Map.of("id",batch.get("source_id"),"type",batch.get("source_type"),"generation",raw.get("generation"),"native_record_key",raw.get("native_record_key"),"locator",raw.get("locator")));
        result.put("time",time);result.put("observed_at",raw.get("observed_at"));result.put("recorded_at",Instant.now().toString());
        result.put("identifiers",identifiers);result.put("payload",payload);result.put("evidence",List.of(Map.of("raw_id",raw.get("raw_id"),"role","PRIMARY")));
        result.put("provenance",Map.of("method","DIRECT","parser_version",VERSION,"pipeline_version","pipeline-1","extraction_slot",slot,"quality_flags",flags));
        return result;
    }
}
