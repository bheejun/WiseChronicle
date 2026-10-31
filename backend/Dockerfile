FROM maven:3.9.11-eclipse-temurin-21 AS build
ARG SERVICE
WORKDIR /workspace
COPY . .
RUN mvn -B -q -pl ${SERVICE} -am -DskipTests package
RUN cp ${SERVICE}/target/${SERVICE}-0.1.0-SNAPSHOT.jar /app.jar
FROM eclipse-temurin:21-jre
RUN apt-get update && apt-get install -y --no-install-recommends git curl && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --create-home app && mkdir -p /data/raw && chown -R app:app /data
WORKDIR /app
ENV RAW_STORAGE_ROOT=/data/raw
COPY --from=build /app.jar app.jar
USER app
ENTRYPOINT ["java","-jar","app.jar"]
