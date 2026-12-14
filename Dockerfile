FROM eclipse-temurin:25-jdk AS build
WORKDIR /workspace
COPY gradlew build.gradle settings.gradle ./
COPY gradle/wrapper/ gradle/wrapper/
COPY order-service/build.gradle order-service/
COPY feed-service/build.gradle feed-service/
ARG MODULE
COPY ${MODULE}/src/main/ ${MODULE}/src/main/
RUN --mount=type=cache,target=/root/.gradle,sharing=locked sh gradlew --no-daemon ":${MODULE}:bootJar" && cp "${MODULE}"/build/libs/*.jar /app.jar

FROM eclipse-temurin:25-jre
WORKDIR /app
COPY --from=build /app.jar app.jar
USER 10001
ENTRYPOINT ["java", "-jar", "app.jar"]
