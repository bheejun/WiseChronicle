package io.wisechronicle.history;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
@SpringBootApplication(scanBasePackages={"io.wisechronicle.history","io.wisechronicle.common"})
public class HistoryApplication { public static void main(String[] args) { SpringApplication.run(HistoryApplication.class,args); } }
