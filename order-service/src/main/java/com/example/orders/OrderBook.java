package com.example.orders;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableSet;
import java.util.TreeSet;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class OrderBook {
    enum Side { BUY, SELL }
    record Request(Side side, BigDecimal price, BigDecimal quantity) {}
    record Order(UUID id, long sequence, Side side, BigDecimal price, BigDecimal remaining) {
        Order withRemaining(BigDecimal amount) {
            return new Order(id, sequence, side, price, amount);
        }
    }
    record Trade(long number, BigDecimal price, BigDecimal quantity) {}
    record Snapshot(long revision, List<Order> bids, List<Order> asks, Trade lastTrade, HistoryUpdate historyUpdate) {}
    record HistoryUpdate(UUID epoch, long version, List<TradeHistory.Bucket> buckets) {}
    record HistorySnapshot(UUID epoch, long version, @JsonUnwrapped TradeHistory.Series series) {}
    private record Receipt(Request request, Order order) {}
    private record Fill(Order maker, BigDecimal quantity) {}

    private static final Comparator<Order> BY_PRICE = Comparator.comparing(Order::price);
    private final NavigableSet<Order> bids = new TreeSet<>(BY_PRICE.reversed().thenComparingLong(Order::sequence));
    private final NavigableSet<Order> asks = new TreeSet<>(BY_PRICE.thenComparingLong(Order::sequence));
    private final Map<UUID, Receipt> receipts = new HashMap<>();
    private long revision;
    private long tradeNumber;
    private Trade lastTrade;
    private final TradeHistory history;
    private HistoryUpdate historyUpdate = new HistoryUpdate(UUID.randomUUID(), 0, List.of());

    OrderBook(TradeHistory history) {
        this.history = history;
        for (int level = 1; level <= 4; level++) {
            var size = BigDecimal.valueOf(level * 15L, 2);
            place(new Request(Side.BUY, BigDecimal.valueOf(64000 - level * 10L), size));
            place(new Request(Side.SELL, BigDecimal.valueOf(64000 + level * 10L), size));
        }
    }

    Order place(Request request) {
        return place(request, null);
    }

    synchronized Order place(Request request, UUID key) {
        if (request.side() == null || !valid(request.price(), 2) || !valid(request.quantity(), 8)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid side, price or quantity");
        }
        Receipt receipt = receipts.get(key);
        if (receipt != null) {
            Request original = receipt.request();
            if (request.side() != original.side() || request.price().compareTo(original.price()) != 0
                    || request.quantity().compareTo(original.quantity()) != 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency key already used for a different order");
            }
            return receipt.order();
        }
        var buying = request.side() == Side.BUY;
        var opposite = buying ? asks : bids;
        boolean crosses = !opposite.isEmpty() && crosses(request, opposite.first());
        if (!crosses && asks.size() + bids.size() >= 200) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The demo book is full");
        }

        var remaining = request.quantity();
        var fills = new ArrayList<Fill>();
        for (Order maker : opposite) {
            if (remaining.signum() == 0 || !crosses(request, maker)) break;
            var filled = remaining.min(maker.remaining());
            fills.add(new Fill(maker, filled));
            remaining = remaining.subtract(filled);
        }
        if (!fills.isEmpty()) {
            var buckets = history.record(Instant.now(), fills.stream().map(fill -> fill.maker().price()).toList());
            historyUpdate = new HistoryUpdate(historyUpdate.epoch(), historyUpdate.version() + 1, buckets);
        }
        for (Fill fill : fills) {
            Order maker = fill.maker();
            var filled = fill.quantity();
            opposite.remove(maker);
            lastTrade = new Trade(++tradeNumber, maker.price(), filled);
            if (maker.remaining().compareTo(filled) > 0) {
                opposite.add(maker.withRemaining(maker.remaining().subtract(filled)));
            }
        }

        var order = new Order(UUID.randomUUID(), ++revision, request.side(), request.price(), remaining);
        if (remaining.signum() > 0) {
            (buying ? bids : asks).add(order);
        }
        if (key != null) {
            receipts.put(key, new Receipt(request, order));
        }
        notifyAll();
        return order;
    }

    private boolean crosses(Request order, Order maker) {
        int comparison = order.price().compareTo(maker.price());
        return order.side() == Side.BUY ? comparison >= 0 : comparison <= 0;
    }

    private boolean valid(BigDecimal value, int decimals) {
        return value != null && value.signum() > 0 && value.scale() <= decimals
                && value.compareTo(BigDecimal.valueOf(1_000_000_000L)) <= 0;
    }

    synchronized void cancel(UUID id) {
        if (!bids.removeIf(order -> order.id().equals(id)) && !asks.removeIf(order -> order.id().equals(id))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Order is no longer open");
        }
        revision++;
        notifyAll();
    }

    synchronized Snapshot snapshot() {
        return new Snapshot(revision, List.copyOf(bids), List.copyOf(asks), lastTrade, historyUpdate);
    }

    synchronized HistorySnapshot history(String period) {
        return new HistorySnapshot(historyUpdate.epoch(), historyUpdate.version(), history.read(period, Instant.now()));
    }

    // One MVC stream writer waits here per gateway, regardless of browser count.
    synchronized Snapshot awaitChange(long previous) throws InterruptedException {
        if (revision == previous) {
            wait(10_000);
        }
        return revision == previous ? null : snapshot();
    }
}
