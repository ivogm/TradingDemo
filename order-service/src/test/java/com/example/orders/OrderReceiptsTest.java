package com.example.orders;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.web.server.ResponseStatusException;

import static com.example.orders.OrderBook.Side.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest(properties = "spring.datasource.url=jdbc:tc:postgresql:18-alpine:///receipt_tests")
class OrderReceiptsTest {
    @Autowired OrderReceipts receipts;
    @Autowired JdbcTemplate db;
    @MockitoSpyBean TradeHistory history;
    final Clock clock = Clock.fixed(Instant.parse("2025-01-03T09:00:15Z"), ZoneOffset.UTC);
    OrderBook book;

    @BeforeEach
    void freshBook() {
        db.update("DELETE FROM trade_minute");
        db.update("DELETE FROM order_receipt");
        book = new OrderBook(history, receipts, clock);
    }

    @Test
    void simultaneousRetriesMatchOnlyOnce() throws Exception {
        var secondInstance = new OrderBook(history, receipts, clock);
        UUID key = UUID.randomUUID();
        var request = new OrderBook.Request(BUY, new BigDecimal("64010"), new BigDecimal("0.10"));
        long revision = book.snapshot().revision();
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> { start.await(); return book.place(request, key); });
            var retry = executor.submit(() -> { start.await(); return secondInstance.place(request, key); });
            start.countDown();
            assertEquals(first.get(), retry.get());
        }
        var states = java.util.List.of(book.snapshot(), secondInstance.snapshot());
        var state = states.stream().filter(s -> s.revision() > revision).findFirst().orElseThrow();
        assertEquals(1, states.stream().filter(s -> s.revision() == revision).count());
        assertEquals(1, db.queryForObject("SELECT count(*) FROM order_receipt", Integer.class));
        assertEquals(1, db.queryForObject("SELECT fill_count FROM trade_minute", Integer.class));
        assertEquals(revision + 1, state.revision());
        assertEquals(1, state.lastTrade().number());
        assertEquals(new BigDecimal("0.05"), state.asks().getFirst().remaining());
    }

    @Test
    void replaysOriginalReceiptAfterCancellationAndRejectsChangedPayload() {
        UUID key = UUID.randomUUID();
        var request = new OrderBook.Request(BUY, new BigDecimal("64000"), new BigDecimal("0.10"));
        var original = book.place(request, key);
        book.cancel(original.id());
        var beforeRetry = book.snapshot();
        var equivalent = new OrderBook.Request(BUY, new BigDecimal("64000.00"), new BigDecimal("0.1"));
        assertEquals(original, book.place(equivalent, key));
        var changed = new OrderBook.Request(SELL, request.price(), request.quantity());
        var conflict = assertThrows(ResponseStatusException.class, () -> book.place(changed, key));
        assertEquals(HttpStatus.CONFLICT, conflict.getStatusCode());
        assertEquals(beforeRetry, book.snapshot());
        assertNotEquals(original.id(), book.place(request, UUID.randomUUID()).id());
    }

    @Test
    void delayedRetryBeforeAndAfterBookRestartNeverCallsHistoryWriter() {
        book.snapshot().bids().forEach(bid -> book.cancel(bid.id()));
        var one = BigDecimal.ONE;
        var a = new OrderBook.Request(BUY, new BigDecimal("100"), one);
        var b = new OrderBook.Request(BUY, new BigDecimal("105"), one);
        book.place(new OrderBook.Request(SELL, a.price(), one));
        book.place(new OrderBook.Request(SELL, b.price(), one));
        var key = UUID.randomUUID();
        var original = book.place(a, key);
        book.place(b, UUID.randomUUID());
        clearInvocations(history);
        for (var instance : java.util.List.of(book, new OrderBook(history, receipts, clock))) {
            var before = instance.snapshot();
            assertEquals(original, instance.place(a, key));
            assertEquals(before, instance.snapshot());
        }
        verify(history, never()).record(any(), anyList());
        assertEquals(1, db.queryForObject("""
                SELECT count(*) FROM trade_minute WHERE open_price=100 AND close_price=105
                    AND fill_count=2 AND price_sum=205
                """, Integer.class));
    }

    @Test
    void receiptCompletionFailureRollsBackClaimHistoryAndBook() {
        var key = UUID.randomUUID();
        var request = new OrderBook.Request(BUY, new BigDecimal("64010"), new BigDecimal("0.1"));
        var before = book.snapshot();
        db.execute("ALTER TABLE order_receipt ADD CONSTRAINT fail_completion CHECK (order_id IS NULL)");
        try {
            assertThrows(DataIntegrityViolationException.class, () -> book.place(request, key));
            assertEquals(before, book.snapshot());
            assertEquals(0, db.queryForObject("SELECT count(*) FROM order_receipt", Integer.class));
            assertEquals(0, db.queryForObject("SELECT count(*) FROM trade_minute", Integer.class));
        } finally {
            db.execute("ALTER TABLE order_receipt DROP CONSTRAINT fail_completion");
        }
        book.place(request, key);
        assertEquals(1, db.queryForObject("SELECT fill_count FROM trade_minute", Integer.class));
    }
}
