package com.example.webfluxdemo;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.web.reactive.HandlerMapping;
import org.springframework.web.reactive.handler.SimpleUrlHandlerMapping;
import org.springframework.web.reactive.socket.WebSocketHandler;
import org.springframework.web.reactive.socket.WebSocketMessage;
import org.springframework.web.reactive.socket.server.support.WebSocketHandlerAdapter;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Sinks;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@Configuration
class MarketFeed {
    private static final Logger log = LoggerFactory.getLogger(MarketFeed.class);
    private static final Pattern PROBE = Pattern.compile("ping:[0-9]{1,16}");
    record BookUpdate(boolean online, JsonNode book, JsonNode history) {}
    record HistoryMessage(String type, JsonNode update) {}
    record MarketUpdate(boolean online, JsonNode book, BigDecimal referencePrice) {}

    @Bean
    WebClient ordersClient(@Value("${exchange.orders-url}") String url) {
        return WebClient.builder().baseUrl(url).build();
    }

    @Bean
    HandlerMapping marketSocket(WebClient ordersClient, ObjectMapper json) {
        var offline = new BookUpdate(false, null, null);
        Flux<BookUpdate> books = Flux.defer(() -> ordersClient.get().uri("/internal/book-events")
                        .accept(MediaType.TEXT_EVENT_STREAM).retrieve().bodyToFlux(ObjectNode.class))
                .map(book -> {
                    JsonNode history = book.remove("historyUpdate");
                    book.set("epoch", history.get("epoch"));
                    return new BookUpdate(true, book, history);
                })
                .onErrorResume(error -> {
                    log.warn("Order feed disconnected: {}", error.getMessage());
                    return Flux.empty();
                })
                .concatWithValues(offline)
                .repeatWhen(completed -> completed.delayElements(Duration.ofSeconds(1)))
                .startWith(offline)
                .replay(1).refCount(1);

        Flux<BigDecimal> prices = Flux.interval(Duration.ofSeconds(1))
                .scan(6_400_000L, (cents, tick) -> Math.max(1L,
                        cents + ThreadLocalRandom.current().nextLong(-450, 451)))
                .map(cents -> BigDecimal.valueOf(cents, 2));

        // Share one upstream subscription and one serialization across connected browsers.
        Flux<String> messages = Flux.combineLatest(books, prices,
                        (update, price) -> new MarketUpdate(update.online(), update.book(), price))
                .map(json::writeValueAsString)
                .replay(1).refCount(1);

        Flux<String> history = books.filter(update -> update.history() != null)
                .map(BookUpdate::history)
                .distinctUntilChanged()
                .map(update -> json.writeValueAsString(new HistoryMessage("tradeHistory", update)))
                .replay(1).refCount(1);

        WebSocketHandler handler = session -> {
            var closed = Sinks.<Void>empty();
            var replies = session.receive()
                    .filter(frame -> frame.getType() == WebSocketMessage.Type.TEXT)
                    .map(WebSocketMessage::getPayloadAsText)
                    .filter(text -> PROBE.matcher(text).matches())
                    .map(text -> "pong:" + text.substring(5))
                    .doOnComplete(closed::tryEmitEmpty);
            return session.send(Flux.merge(1, messages.onBackpressureLatest(), history.onBackpressureLatest(), replies)
                    .takeUntilOther(closed.asMono()).map(session::textMessage));
        };
        return new SimpleUrlHandlerMapping(Map.of("/ws/market", handler), -1);
    }

    @Bean
    WebSocketHandlerAdapter webSocketHandlerAdapter() {
        return new WebSocketHandlerAdapter();
    }
}
