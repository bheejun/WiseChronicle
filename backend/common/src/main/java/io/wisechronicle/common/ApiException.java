package io.wisechronicle.common;

public class ApiException extends RuntimeException {
    public final int status;
    public ApiException(int status, String message) { super(message); this.status = status; }
    public static void require(boolean valid, int status, String message) { if (!valid) throw new ApiException(status, message); }
    public static String id(String id) {
        require(id != null && id.matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}"), 400, "Invalid identifier");
        return id;
    }
}
