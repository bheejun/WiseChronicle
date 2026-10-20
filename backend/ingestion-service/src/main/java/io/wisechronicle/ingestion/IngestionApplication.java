package io.wisechronicle.ingestion;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
@SpringBootApplication(scanBasePackages={"io.wisechronicle.ingestion","io.wisechronicle.common"})
public class IngestionApplication { public static void main(String[] args) { SpringApplication.run(IngestionApplication.class,args); } }
