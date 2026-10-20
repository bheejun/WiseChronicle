package io.wisechronicle.mapping;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication(scanBasePackages={"io.wisechronicle.mapping","io.wisechronicle.common"})
public class MappingApplication {
    public static void main(String[] args) { SpringApplication.run(MappingApplication.class,args); }
}
