package io.wisechronicle.common;

import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class ServiceCredential {
    private final String value;
    public ServiceCredential(@Value("${WC_SERVICE_KEY:}") String key,@Value("${WC_SERVICE_KEY_FILE:}") String file) throws Exception {
        value=file.isBlank()?key:Files.readString(Path.of(file)).strip();
        if(value.length()<32) throw new IllegalStateException("Set WC_SERVICE_KEY_FILE or WC_SERVICE_KEY (32+ characters). The Compose init service or the Linux package generates it.");
    }
    public String value() { return value; }
    public boolean matches(String candidate) { return candidate!=null && MessageDigest.isEqual(value.getBytes(StandardCharsets.UTF_8),candidate.getBytes(StandardCharsets.UTF_8)); }
}
