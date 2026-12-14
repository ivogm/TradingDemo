package com.example.webfluxdemo;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.TimeoutException;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientRequestException;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;

@RestController
class OrderCommands {
    private final WebClient orders;

    OrderCommands(WebClient orders) {
        this.orders = orders;
    }

    @PostMapping(value = "/api/orders", consumes = MediaType.APPLICATION_JSON_VALUE)
    Mono<ResponseEntity<byte[]>> place(@RequestBody JsonNode request,
                                       @RequestHeader(value = "Idempotency-Key", required = false) UUID key) {
        var command = orders.post().uri("/api/orders").contentType(MediaType.APPLICATION_JSON);
        if (key != null) {
            command.header("Idempotency-Key", key.toString());
        }
        return forward(command.bodyValue(request));
    }

    @DeleteMapping("/api/orders/{id}")
    Mono<ResponseEntity<byte[]>> cancel(@PathVariable UUID id) {
        return forward(orders.delete().uri("/api/orders/{id}", id));
    }

    @GetMapping("/api/trade-history")
    Mono<ResponseEntity<byte[]>> history(@RequestParam(defaultValue = "1h") String period) {
        return forward(orders.get().uri("/api/trade-history?period={period}", period));
    }

    private Mono<ResponseEntity<byte[]>> forward(WebClient.RequestHeadersSpec<?> request) {
        return request.exchangeToMono(response -> response.bodyToMono(byte[].class)
                        .defaultIfEmpty(new byte[0])
                        .map(body -> {
                            var result = ResponseEntity.status(response.statusCode());
                            response.headers().contentType().ifPresent(result::contentType);
                            return result.body(body);
                        }))
                .timeout(Duration.ofSeconds(5))
                .onErrorReturn(WebClientRequestException.class, ResponseEntity.status(HttpStatus.BAD_GATEWAY).build())
                .onErrorReturn(TimeoutException.class, ResponseEntity.status(HttpStatus.GATEWAY_TIMEOUT).build());
    }
}
