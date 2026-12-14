package io.wisechronicle.ingestion;

import io.wisechronicle.common.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;
import tools.jackson.databind.DeserializationFeature;
import static io.wisechronicle.common.ApiException.require;

final class PushRecords {
    private PushRecords() {}
    static List<Map<String,Object>> parse(byte[] bytes,boolean lines,Map<String,Object> config) {
        require(bytes.length<=4_000_000,413,"요청당 최대 4 MB입니다.");
        var result=new ArrayList<Map<String,Object>>();
        boolean cdc="CDC".equals(config.get("format"));
        try {
            String body=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
            var reader=Json.MAPPER.readerFor(Object.class).with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
            for(String part:lines?body.split("\\R"):new String[]{body}) {
                if(part.isBlank()) continue;
                Object decoded=reader.readValue(part);
                for(var value:!lines&&decoded instanceof List<?> list?list:Collections.singletonList(decoded)) {
                    require(result.size()<500,413,"요청당 최대 500건입니다.");
                    require(value instanceof Map<?,?>,400,"JSON 객체를 보내세요.");
                    var row=Json.map(value);
                    String encoded=Json.write(row);
                    require(!encoded.contains("\\u0000")&&encoded.getBytes(StandardCharsets.UTF_8).length<=450_000,400,"입력에 널 문자가 있거나 단일 레코드 크기를 초과했습니다.");
                    String event=Json.text(row,"event_type","log.entry");
                    require(!event.isBlank()&&event.length()<=200,400,"이벤트 이름을 확인하세요.");
                    if(cdc) {
                        String operation=Json.text(row,"op","");
                        require(Set.of("c","u","d","r").contains(operation)
                            &&(row.get(operation.equals("d")?"before":"after") instanceof Map<?,?>),
                            400,"CDC는 op(c/u/d/r)와 변경 후 값, 삭제는 변경 전 값이 필요합니다.");
                    }
                    result.add(row);
                }
            }
        } catch(CharacterCodingException|tools.jackson.core.JacksonException invalid) {
            throw new ApiException(400,"UTF-8 JSON 또는 줄 단위 JSON 형식을 확인하세요.");
        }
        require(!result.isEmpty(),400,"받은 기록이 없습니다.");
        return result;
    }
}
