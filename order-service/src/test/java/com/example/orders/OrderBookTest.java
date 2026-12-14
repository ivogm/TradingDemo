package com.example.orders;

import java.math.BigDecimal;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static com.example.orders.OrderBook.Side.*;
import static org.junit.jupiter.api.Assertions.*;

class OrderBookTest {
    private final TradeHistory history = org.mockito.Mockito.mock(TradeHistory.class);
    private final OrderBook book = new OrderBook(history);

    private OrderBook.Order place(OrderBook.Side side, String price, String quantity) {
        return book.place(new OrderBook.Request(side, new BigDecimal(price), new BigDecimal(quantity)));
    }

    @Test
    void simultaneousRetriesMatchOnlyOnce() throws Exception {
        UUID key = UUID.randomUUID();
        var request = new OrderBook.Request(BUY, new BigDecimal("64010"), new BigDecimal("0.10"));
        long revision = book.snapshot().revision();
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> { start.await(); return book.place(request, key); });
            var retry = executor.submit(() -> { start.await(); return book.place(request, key); });
            start.countDown();
            assertEquals(first.get(), retry.get());
        }
        var state = book.snapshot();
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
    void matchesBestPriceThenOldestOrderAndKeepsPartialRemainder() {
        var first = place(SELL, "64001", "0.2");
        var second = place(SELL, "64001", "0.3");
        var incoming = place(BUY, "64005", "0.4");
        var state = book.snapshot();
        assertEquals(0, incoming.remaining().signum());
        assertEquals(second.id(), state.asks().getFirst().id());
        assertEquals(new BigDecimal("0.1"), state.asks().getFirst().remaining());
        assertEquals(new BigDecimal("64001"), state.lastTrade().price());
        assertThrows(ResponseStatusException.class, () -> book.cancel(first.id()));
        book.cancel(second.id());
        assertEquals(state.revision() + 1, book.snapshot().revision());
    }

    @Test
    void failedHistoryWriteLeavesRestingOrdersAndRevisionIntact() {
        org.mockito.Mockito.doThrow(new IllegalStateException("write failed")).when(history)
                .record(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyList());
        var before = book.snapshot();
        assertThrows(IllegalStateException.class, () -> place(BUY, "64020", "0.3"));
        assertEquals(before, book.snapshot());
    }

    @Test
    void rejectsInvalidOrderWithoutPublishingARevision() {
        var before = book.snapshot();
        assertThrows(ResponseStatusException.class, () -> place(BUY, "64000.001", "1"));
        assertThrows(ResponseStatusException.class, () -> place(SELL, "64000", "0"));
        assertEquals(before, book.snapshot());
    }

    @Test
    void crossingSellRestsUnfilledQuantityAtItsLimit() {
        var order = place(SELL, "63985", "0.25");
        assertEquals(new BigDecimal("0.10"), order.remaining());
        assertEquals(order, book.snapshot().asks().getFirst());
        assertEquals(new BigDecimal("63990"), book.snapshot().lastTrade().price());
    }
}
