package io.wisechronicle.common;

import java.util.*;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.admin.NewTopic;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.*;
import org.springframework.scheduling.annotation.*;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration
@EnableScheduling
public class Messaging {
    public static final String PLATFORM = "wc.platform.events.v1";
    public static String rawTopic(String type) {
        return switch(type) { case "POSTGRESQL" -> "wc.raw.db.v1"; case "GIT" -> "wc.raw.git.v1"; case "CSV" -> "wc.raw.csv.v1"; default -> "wc.raw.log.v1"; };
    }
    @Bean
    KafkaAdmin.NewTopics topics(@Value("${wc.kafka.partitions:6}") int partitions, @Value("${wc.kafka.replicas:1}") int replicas) {
        return new KafkaAdmin.NewTopics(
            List.of(PLATFORM, rawTopic("POSTGRESQL"),rawTopic("GIT"),rawTopic("CSV"),rawTopic("LOG_FILE"),"wc.history.revised.v1")
                .stream().map(t -> TopicBuilder.name(t).partitions(partitions).replicas(replicas).build()).toArray(NewTopic[]::new));
    }
    public static void enqueue(JdbcTemplate db, String id, String topic, String key, Object body) {
        db.update("INSERT INTO outbox(message_id,topic,stream_key,body) VALUES (?,?,?,?::jsonb) ON CONFLICT(message_id) DO NOTHING",
            id, topic, key, Json.write(body));
    }
    @Bean
    @ConditionalOnProperty(name="wc.outbox.enabled", havingValue="true", matchIfMissing=true)
    Relay relay(JdbcTemplate db, KafkaTemplate<String,String> kafka, TransactionTemplate tx) { return new Relay(db,kafka,tx); }
    public static class Relay {
        private static final Logger LOG=LoggerFactory.getLogger(Relay.class);
        private final JdbcTemplate db; private final KafkaTemplate<String,String> kafka; private final TransactionTemplate tx;
        Relay(JdbcTemplate db, KafkaTemplate<String,String> kafka, TransactionTemplate tx) { this.db=db; this.kafka=kafka; this.tx=tx; }
        @Scheduled(fixedDelayString="${wc.outbox.interval:300}")
        public void publish() {
            for (int i=0;i<20;i++) {
                Boolean found=tx.execute(status -> {
                    var rows=db.queryForList("""
                        SELECT * FROM outbox o WHERE published_at IS NULL AND retry_at<=now()
                        AND NOT EXISTS (SELECT 1 FROM outbox p WHERE p.topic=o.topic AND p.stream_key=o.stream_key
                            AND p.sequence<o.sequence AND p.published_at IS NULL)
                        ORDER BY sequence FOR UPDATE SKIP LOCKED LIMIT 1
                        """);
                    if(rows.isEmpty()) return false;
                    var row=rows.getFirst();
                    try {
                        kafka.send(row.get("topic").toString(),row.get("stream_key").toString(),row.get("body").toString()).get(5,TimeUnit.SECONDS);
                        db.update("UPDATE outbox SET published_at=now() WHERE message_id=?",row.get("message_id"));
                    } catch(Exception e) {
                        db.update("UPDATE outbox SET attempts=attempts+1,retry_at=now()+interval '5 seconds' WHERE message_id=?",row.get("message_id"));
                        LOG.warn("Outbox delivery will retry: {}",row.get("message_id"));
                        if(e instanceof InterruptedException) Thread.currentThread().interrupt();
                    }
                    return true;
                });
                if(!Boolean.TRUE.equals(found)) break;
            }
        }
    }
}
