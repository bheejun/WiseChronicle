package io.wisechronicle.dev;

import java.nio.file.*;
import java.util.*;
import kafka.server.KafkaConfig;
import kafka.server.KafkaRaftServer;
import org.apache.kafka.common.Uuid;
import org.apache.kafka.common.utils.Time;
import org.apache.kafka.metadata.storage.Formatter;

/** Single-node development broker with a stable cluster identity and durable logs. */
public class LocalKafka {
    public static void main(String[] args) throws Exception {
        Path root=Path.of(args.length==0?".local/kafka":args[0]).toAbsolutePath().normalize();
        Files.createDirectories(root);
        Path logs=root.resolve("data"), cluster=root.resolve("cluster.id"), stop=root.resolve("stop.request");
        Files.deleteIfExists(stop);
        if(!Files.exists(cluster)) {
            if(Files.exists(logs.resolve("meta.properties"))) throw new IllegalStateException("Cluster identity missing; restore it instead of formatting existing data");
            Files.writeString(cluster,Uuid.randomUuid().toString(),StandardOpenOption.CREATE_NEW);
        }
        if(!Files.exists(logs.resolve("meta.properties"))) {
            if(Files.exists(logs)) try(var files=Files.list(logs)) {
                if(files.findAny().isPresent()) throw new IllegalStateException("Kafka metadata missing in a non-empty data directory; restore the backup");
            }
            new Formatter().setNodeId(1).setClusterId(Files.readString(cluster).strip())
                .setControllerListenerName("CONTROLLER").setDirectories(List.of(logs.toString()))
                .setHasDynamicQuorum(false).run();
        }
        var metadata=new Properties();try(var input=Files.newInputStream(logs.resolve("meta.properties"))){metadata.load(input);}
        if(!Files.readString(cluster).strip().equals(metadata.getProperty("cluster.id"))) throw new IllegalStateException("Kafka cluster identity does not match its data directory");
        var properties=new Properties();
        properties.putAll(Map.of("process.roles","broker,controller","node.id","1",
            "listeners","PLAINTEXT://127.0.0.1:19092,CONTROLLER://127.0.0.1:19093",
            "advertised.listeners","PLAINTEXT://127.0.0.1:19092",
            "controller.quorum.voters","1@127.0.0.1:19093","controller.listener.names","CONTROLLER",
            "listener.security.protocol.map","PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT",
            "inter.broker.listener.name","PLAINTEXT","log.dirs",logs.toString()));
        properties.putAll(Map.of("offsets.topic.replication.factor","1","transaction.state.log.replication.factor","1",
            "transaction.state.log.min.isr","1","auto.create.topics.enable","false","num.partitions","6",
            "group.initial.rebalance.delay.ms","0","log.retention.hours","168","log.flush.interval.messages","1"));
        // Windows cannot rename memory-mapped segment files, so retention deletion and compaction fail every log dir (KAFKA-1194).
        if(System.getProperty("os.name").startsWith("Windows")) properties.putAll(Map.of("log.retention.ms","-1","log.cleaner.enable","false"));
        var server=new KafkaRaftServer(new KafkaConfig(properties),Time.SYSTEM);
        Runtime.getRuntime().addShutdownHook(new Thread(server::shutdown));
        server.startup();
        System.out.println("LOCAL_KAFKA_READY 127.0.0.1:19092");
        while(!Files.exists(stop)) Thread.sleep(500);
        server.shutdown();
        server.awaitShutdown();
        Files.deleteIfExists(stop);
    }
}
