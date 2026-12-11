package com.example.orders;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static com.example.orders.OrderBook.Side.*;
import static org.junit.jupiter.api.Assertions.*;

class OrderBookTest {
    private final OrderBook book = new OrderBook();

    private OrderBook.Order place(OrderBook.Side side, String price, String quantity) {
        return book.place(new OrderBook.Request(side, new BigDecimal(price), new BigDecimal(quantity)));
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
