package io.wisechronicle.dev;

import java.io.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.admin.*;
import org.apache.kafka.clients.consumer.*;
import org.apache.kafka.clients.producer.*;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.*;

/** Offline migration of this project's topics and a restart check of messages plus group offsets. */
public class KafkaState {
    static Properties properties(String server) { var p=new Properties();p.put("bootstrap.servers",server);p.put("request.timeout.ms","10000");p.put("default.api.timeout.ms","30000");return p; }
    static KafkaConsumer<byte[],byte[]> consumer(String server) { var p=properties(server);p.put("enable.auto.commit","false");return new KafkaConsumer<>(p,new ByteArrayDeserializer(),new ByteArrayDeserializer()); }
    static KafkaProducer<byte[],byte[]> producer(String server) { var p=properties(server);p.put("acks","all");return new KafkaProducer<>(p,new ByteArraySerializer(),new ByteArraySerializer()); }
    static void bytes(DataOutputStream out,byte[] bytes) throws Exception { out.writeInt(bytes==null?-1:bytes.length);if(bytes!=null)out.write(bytes); }
    static byte[] bytes(DataInputStream in) throws Exception { int length=in.readInt();return length<0?null:in.readNBytes(length); }
    public static void main(String[] args) throws Exception {
        String action=args[0],server=args[1];Path file=Path.of(args[2]);
        try(Admin admin=Admin.create(properties(server))) {
            if(action.equals("export")) {
                var names=admin.listTopics().names().get(30,TimeUnit.SECONDS).stream().filter(n->n.startsWith("wc.")).sorted().toList();
                var descriptions=admin.describeTopics(names).allTopicNames().get(30,TimeUnit.SECONDS);
                long count=0;
                try(var out=new DataOutputStream(Files.newOutputStream(file,StandardOpenOption.CREATE_NEW));var consumer=consumer(server)) {
                    out.writeUTF("WiseChronicle Kafka archive v1");out.writeInt(names.size());
                    var partitions=new ArrayList<TopicPartition>();
                    for(String topic:names) {int size=descriptions.get(topic).partitions().size();out.writeUTF(topic);out.writeInt(size);for(int n=0;n<size;n++)partitions.add(new TopicPartition(topic,n));}
                    consumer.assign(partitions);consumer.seekToBeginning(partitions);var end=consumer.endOffsets(partitions);
                    long deadline=System.nanoTime()+Duration.ofMinutes(2).toNanos();
                    while(partitions.stream().anyMatch(p->consumer.position(p)<end.get(p))) {
                        if(System.nanoTime()>deadline)throw new IOException("Archive timed out");
                        for(var record:consumer.poll(Duration.ofMillis(500))) {
                            if(record.offset()>=end.get(new TopicPartition(record.topic(),record.partition())))continue;
                            out.writeBoolean(true);out.writeUTF(record.topic());out.writeInt(record.partition());out.writeLong(record.timestamp());bytes(out,record.key());bytes(out,record.value());
                            var headers=record.headers().toArray();out.writeInt(headers.length);for(var header:headers){out.writeUTF(header.key());bytes(out,header.value());}count++;
                        }
                    }
                    out.writeBoolean(false);
                }
                System.out.println("Archived "+count+" records across "+names.size()+" topics");
            } else if(action.equals("import")) {
                try(var in=new DataInputStream(Files.newInputStream(file));var producer=producer(server)) {
                    if(!in.readUTF().equals("WiseChronicle Kafka archive v1"))throw new IOException("Invalid archive");
                    int topics=in.readInt();var definitions=new ArrayList<NewTopic>();
                    for(int n=0;n<topics;n++)definitions.add(new NewTopic(in.readUTF(),in.readInt(),(short)1));
                    // Refuse to merge into existing topics. An interrupted import is investigated, never silently repeated.
                    admin.createTopics(definitions).all().get(30,TimeUnit.SECONDS);
                    long count=0;
                    while(in.readBoolean()) {
                        String topic=in.readUTF();int partition=in.readInt();long time=in.readLong();byte[] key=bytes(in),value=bytes(in);
                        var record=new ProducerRecord<byte[],byte[]>(topic,partition,time,key,value);
                        int headers=in.readInt();for(int n=0;n<headers;n++)record.headers().add(in.readUTF(),bytes(in));
                        producer.send(record).get(30,TimeUnit.SECONDS);count++;
                    }
                    System.out.println("Imported "+count+" records; consumers resume through idempotent inbox handling");
                }
            } else if(action.equals("seed")) {
                String topic="wc.persistence."+UUID.randomUUID(),group="persistence-"+UUID.randomUUID(),value=UUID.randomUUID().toString();
                admin.createTopics(List.of(new NewTopic(topic,1,(short)1))).all().get(30,TimeUnit.SECONDS);
                try(var producer=producer(server)) {
                    var result=producer.send(new ProducerRecord<byte[],byte[]>(topic,0,null,value.getBytes(java.nio.charset.StandardCharsets.UTF_8))).get(30,TimeUnit.SECONDS);
                    admin.alterConsumerGroupOffsets(group,Map.of(new TopicPartition(topic,0),new OffsetAndMetadata(result.offset()+1))).all().get(30,TimeUnit.SECONDS);
                    var proof=new Properties();proof.setProperty("topic",topic);proof.setProperty("group",group);proof.setProperty("value",value);proof.setProperty("offset",Long.toString(result.offset()));
                    try(var out=Files.newOutputStream(file)){proof.store(out,"Restart persistence proof");}
                }
                System.out.println("Kafka restart probe seeded");
            } else if(action.equals("verify")) {
                var proof=new Properties();try(var in=Files.newInputStream(file)){proof.load(in);}
                var partition=new TopicPartition(proof.getProperty("topic"),0);long offset=Long.parseLong(proof.getProperty("offset"));
                var committed=admin.listConsumerGroupOffsets(proof.getProperty("group")).partitionsToOffsetAndMetadata().get(30,TimeUnit.SECONDS);
                if(!committed.containsKey(partition)||committed.get(partition).offset()!=offset+1)throw new IOException("Committed group offset was lost");
                boolean found=false;
                try(var consumer=consumer(server)) {
                    consumer.assign(List.of(partition));consumer.seek(partition,offset);long deadline=System.nanoTime()+Duration.ofSeconds(20).toNanos();
                    while(!found&&System.nanoTime()<deadline)for(var record:consumer.poll(Duration.ofMillis(500)))if(record.offset()==offset&&new String(record.value(),java.nio.charset.StandardCharsets.UTF_8).equals(proof.getProperty("value")))found=true;
                }
                if(!found)throw new IOException("Kafka message was lost");System.out.println("PASS persisted Kafka message and committed consumer offset");
            } else throw new IllegalArgumentException("Use export, import, seed or verify");
        }
    }
}
