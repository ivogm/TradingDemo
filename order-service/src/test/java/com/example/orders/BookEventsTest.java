package com.example.orders;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.datasource.url=jdbc:tc:postgresql:18-alpine:///book_events_test")
class BookEventsTest {
    @LocalServerPort int port;

    @Test
    void streamsInitialSnapshotBeforeAnyCommandArrives() {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/internal/book-events"))
                .timeout(Duration.ofSeconds(5)).build();
        assertTimeoutPreemptively(Duration.ofSeconds(8), () -> {
            try (var client = HttpClient.newHttpClient()) {
                var response = client.send(request, HttpResponse.BodyHandlers.ofLines());
                assertEquals(200, response.statusCode());
                try (var lines = response.body()) {
                    String frame = lines.findFirst().orElseThrow();
                    assertTrue(frame.startsWith("data:"));
                    var snapshot = new ObjectMapper().readTree(frame.substring(5));
                    assertFalse(snapshot.get("bids").isEmpty());
                    assertFalse(snapshot.get("asks").isEmpty());
                }
            }
        });
    }
}
