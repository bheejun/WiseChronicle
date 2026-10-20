package io.wisechronicle.mapping;

import io.wisechronicle.common.ApiException;

public final class MappingState {
    private MappingState() {}
    public static String transition(String from, String action) {
        return switch(action) {
            case "APPROVE" -> { require(from,"PROPOSED"); yield "APPROVED"; }
            case "REJECT" -> { require(from,"PROPOSED"); yield "REJECTED"; }
            case "WITHDRAW" -> { require(from,"APPROVED"); yield "WITHDRAWN"; }
            default -> throw new ApiException(400,"지원하지 않는 연결 결정입니다.");
        };
    }
    private static void require(String actual, String expected) {
        ApiException.require(actual.equals(expected),409,"현재 상태에서는 이 결정을 할 수 없습니다. 목록을 새로고침하세요.");
    }
}
