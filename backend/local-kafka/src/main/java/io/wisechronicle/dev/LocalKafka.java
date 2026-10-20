package io.wisechronicle.dev;

import java.util.concurrent.CountDownLatch;
import org.springframework.kafka.test.EmbeddedKafkaKraftBroker;

/** Development-only ephemeral broker. Docker Compose is the durable local environment. */
public class LocalKafka {
    public static void main(String[] args) throws Exception {
        var broker=new EmbeddedKafkaKraftBroker(1,6);
        broker.brokerProperties(java.util.Map.of("auto.create.topics.enable","false","offsets.topic.replication.factor","1"));
        broker.afterPropertiesSet();
        Runtime.getRuntime().addShutdownHook(new Thread(broker::destroy));
        System.out.println("LOCAL_KAFKA_READY "+broker.getBrokersAsString());
        new CountDownLatch(1).await();
    }
}
