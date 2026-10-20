package io.wisechronicle.common;

import java.io.*;
import java.nio.file.*;
import java.net.URI;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.regions.Region;

public interface BlobStore {
    void put(String key, Path file) throws IOException;
    InputStream open(String key) throws IOException;

    @Configuration
    class ConfigurationBeans {
        @Bean
        BlobStore blobs(@Value("${wc.storage.mode:filesystem}") String mode,
                @Value("${wc.storage.root:../.local/raw}") String root,
                @Value("${wc.storage.bucket:wisechronicle}") String bucket,
                @Value("${wc.storage.endpoint:}") String endpoint) throws IOException {
            if(mode.equals("s3")) {
                var builder=S3Client.builder().region(Region.US_EAST_1).forcePathStyle(true);
                if(!endpoint.isBlank()) builder.endpointOverride(URI.create(endpoint));
                var client=builder.build();
                return new BlobStore() {
                    public void put(String key, Path file) { client.putObject(b -> b.bucket(bucket).key(key),RequestBody.fromFile(file)); }
                    public InputStream open(String key) { return client.getObject(b -> b.bucket(bucket).key(key)); }
                };
            }
            Path base=Path.of(root).toAbsolutePath().normalize(); Files.createDirectories(base);
            return new BlobStore() {
                Path path(String key) {
                    Path p=base.resolve(key).normalize();
                    if(!p.startsWith(base)) throw new ApiException(400,"Invalid object key");
                    return p;
                }
                public void put(String key,Path file) throws IOException {
                    Path destination=path(key); Files.createDirectories(destination.getParent());
                    if(Files.exists(destination)) {
                        if(Files.mismatch(file,destination)!=-1) throw new IOException("Immutable object conflict");
                        return;
                    }
                    Path temporary=Files.createTempFile(destination.getParent(),"upload-",".tmp");
                    try {
                        Files.copy(file,temporary,StandardCopyOption.REPLACE_EXISTING);
                        try { Files.move(temporary,destination,StandardCopyOption.ATOMIC_MOVE); }
                        catch(FileAlreadyExistsException concurrent) {
                            if(Files.mismatch(file,destination)!=-1) throw new IOException("Immutable object conflict");
                        }
                    } finally { Files.deleteIfExists(temporary); }
                }
                public InputStream open(String key) throws IOException { return Files.newInputStream(path(key)); }
            };
        }
    }
}
