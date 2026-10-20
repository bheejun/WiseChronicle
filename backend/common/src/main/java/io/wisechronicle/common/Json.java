package io.wisechronicle.common;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

public final class Json {
    private Json() {}
    public static final JsonMapper MAPPER = JsonMapper.builder()
        .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).build();
    public static String write(Object value) { return MAPPER.writeValueAsString(value); }
    @SuppressWarnings("unchecked")
    public static Map<String,Object> object(String value) { return MAPPER.readValue(value, Map.class); }
    @SuppressWarnings("unchecked")
    public static Map<String,Object> map(Object value) { return value instanceof Map ? (Map<String,Object>) value : Map.of(); }
    public static String text(Map<String,Object> map, String key, String fallback) {
        Object value = map.get(key); return value == null ? fallback : value.toString();
    }
    public static String sha(String value) { return sha(value.getBytes(StandardCharsets.UTF_8)); }
    public static String sha(byte[] value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value)); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }
    public static String id(String... parts) { return UUID.nameUUIDFromBytes(write(List.of(parts)).getBytes(StandardCharsets.UTF_8)).toString(); }
}
