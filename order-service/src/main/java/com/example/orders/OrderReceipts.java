package com.example.orders;

import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class OrderReceipts {
    private final JdbcTemplate db;

    OrderReceipts(JdbcTemplate db) {
        this.db = db;
    }

    @Transactional
    public OrderBook.Placement accept(UUID key, OrderBook.Request request, Supplier<OrderBook.Placement> stage) {
        int claimed = db.update("""
                INSERT INTO order_receipt (request_key, side, price, quantity) VALUES (?, ?, ?, ?)
                ON CONFLICT (request_key) DO NOTHING
                """, key, request.side().name(), request.price(), request.quantity());
        if (claimed == 0) {
            return db.queryForObject("""
                    SELECT side, price, quantity, order_id, sequence_number, remaining
                    FROM order_receipt WHERE request_key = ?
                    """, (row, index) -> {
                if (!request.side().name().equals(row.getString("side"))
                        || request.price().compareTo(row.getBigDecimal("price")) != 0
                        || request.quantity().compareTo(row.getBigDecimal("quantity")) != 0) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency key already used for a different order");
                }
                var accepted = new OrderBook.Order(row.getObject("order_id", UUID.class), row.getLong("sequence_number"),
                        request.side(), row.getBigDecimal("price"), row.getBigDecimal("remaining"));
                return new OrderBook.Placement(accepted, List.of(), List.of(), true);
            }, key);
        }
        var placement = stage.get();
        var order = placement.order();
        db.update("UPDATE order_receipt SET order_id = ?, sequence_number = ?, remaining = ? WHERE request_key = ?",
                order.id(), order.sequence(), order.remaining(), key);
        return placement;
    }
}
