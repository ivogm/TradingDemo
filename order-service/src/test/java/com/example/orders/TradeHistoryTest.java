package com.example.orders;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = "spring.datasource.url=jdbc:tc:postgresql:18-alpine:///trade_history_test")
class TradeHistoryTest {
    @Autowired TradeHistory history;
    @Autowired OrderBook book;

    @Test
    void bucketsExecutionsByMinuteAndWeightsLongerPeriodsByFillCount() {
        var now = Instant.parse("2025-03-31T12:04:30Z");
        history.record(now.minusSeconds(75), List.of(new BigDecimal("100"), new BigDecimal("200")));
        history.record(now.minusSeconds(70), List.of(new BigDecimal("300")));
        var updates = history.record(now, List.of(new BigDecimal("400")));
        var fiveMinutes = updates.stream().filter(bucket -> bucket.minutes() == 5).findFirst().orElseThrow();
        assertEquals(4, fiveMinutes.point().fills());
        assertEquals(0, fiveMinutes.priceSum().compareTo(new BigDecimal("1000")));
        assertEquals(Instant.parse("2025-03-31T12:00:00Z"), fiveMinutes.point().start());
        history.record(now.minusSeconds(3 * 3600), List.of(new BigDecimal("20")));
        var hour = history.read("1h", now);
        assertEquals(2, hour.points().size());
        var minute = hour.points().getFirst();
        assertEquals(3, minute.fills());
        assertEquals(0, minute.average().compareTo(new BigDecimal("200")));
        assertEquals(0, minute.lowest().compareTo(new BigDecimal("100")));
        assertEquals(0, minute.highest().compareTo(new BigDecimal("300")));
        for (String period : List.of("24h", "1w", "1m")) {
            var group = history.read(period, now).points().getLast();
            assertTrue(updates.stream().anyMatch(bucket -> group.equals(bucket.point())));
            assertEquals(4, group.fills());
            assertEquals(0, group.average().compareTo(new BigDecimal("250")));
        }
        assertEquals(3, history.read("6h", now).points().size());
        assertEquals(Instant.parse("2025-02-28T14:00:00Z"), history.read("1m", now).start());
    }

    @Test
    void recordsEveryMakerExecutionOnlyOnceEvenWhenOrderIsRetried() {
        UUID key = UUID.randomUUID();
        var buy = new OrderBook.Request(OrderBook.Side.BUY, new BigDecimal("64020"), new BigDecimal("0.20"));
        book.place(buy, key);
        var update = book.snapshot().historyUpdate();
        book.place(buy, key);
        assertEquals(update, book.snapshot().historyUpdate());
        assertEquals(1, update.version());
        assertEquals(4, update.buckets().size());
        for (var bucket : update.buckets()) {
            assertEquals(2, bucket.point().fills());
            assertEquals(0, bucket.point().average().compareTo(new BigDecimal("64015")));
        }
        var point = history.read("1h", Instant.now()).points().getLast();
        assertEquals(2, point.fills());
        assertEquals(0, point.average().compareTo(new BigDecimal("64015")));
    }
}
