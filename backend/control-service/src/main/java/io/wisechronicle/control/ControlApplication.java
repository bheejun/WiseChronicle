package io.wisechronicle.control;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
@SpringBootApplication(scanBasePackages={"io.wisechronicle.control","io.wisechronicle.common"})
public class ControlApplication { public static void main(String[] args) { SpringApplication.run(ControlApplication.class,args); } }
