package com.example.orders;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class TradeHistory {
    record Point(Instant start, BigDecimal highest, BigDecimal average, BigDecimal lowest, long fills,
                 BigDecimal open, BigDecimal close) {}
    record Series(Instant start, Instant end, int bucketMinutes, List<Point> points) {}
    record Bucket(int minutes, BigDecimal priceSum, Point point) {}

    // Keep null endpoints in their actual time positions. Flat legacy minutes have exact endpoints.
    private static final String AGGREGATES = """
            MAX(highest), SUM(price_sum), MIN(lowest), SUM(fill_count),
            (array_agg(COALESCE(open_price, CASE WHEN lowest = highest THEN lowest END) ORDER BY epoch_minute))[1],
            (array_agg(COALESCE(close_price, CASE WHEN lowest = highest THEN lowest END) ORDER BY epoch_minute DESC))[1]
            """;

    private final JdbcTemplate db;

    TradeHistory(JdbcTemplate db) {
        this.db = db;
    }

    @Transactional
    public List<Bucket> record(Instant executedAt, List<BigDecimal> prices) {
        BigDecimal low = prices.getFirst();
        BigDecimal high = low;
        BigDecimal sum = BigDecimal.ZERO;
        for (var price : prices) {
            low = low.min(price);
            high = high.max(price);
            sum = sum.add(price);
        }
        // One atomic statement for all the executions produced by this order.
        db.update("""
                INSERT INTO trade_minute AS m (epoch_minute, lowest, highest, price_sum, fill_count, open_price, close_price)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (epoch_minute) DO UPDATE SET
                    lowest = LEAST(m.lowest, EXCLUDED.lowest), highest = GREATEST(m.highest, EXCLUDED.highest),
                    price_sum = m.price_sum + EXCLUDED.price_sum, fill_count = m.fill_count + EXCLUDED.fill_count,
                    open_price = COALESCE(m.open_price, CASE WHEN m.lowest = m.highest THEN m.lowest END),
                    close_price = EXCLUDED.close_price
                """, executedAt.getEpochSecond() / 60, low, high, sum, prices.size(), prices.getFirst(), prices.getLast());
        long minute = executedAt.getEpochSecond() / 60;
        // Read the affected UTC buckets in the same transaction as the minute write.
        return db.query("SELECT w.minutes, " + AGGREGATES + """
                FROM (VALUES (1), (5), (30), (120)) w(minutes)
                JOIN trade_minute m ON m.epoch_minute BETWEEN ? - MOD(?, w.minutes) AND ?
                GROUP BY w.minutes ORDER BY w.minutes
                """, (rs, row) -> {
                    int width = rs.getInt(1);
                    return new Bucket(width, rs.getBigDecimal(3), point(minute - minute % width, rs));
                }, minute, minute, minute);
    }

    Series read(String period, Instant now) {
        int width = switch (period) {
            case "24h" -> 5;
            case "1w" -> 30;
            case "1m" -> 120;
            default -> 1;
        };
        long minute = now.getEpochSecond() / 60;
        Instant end = Instant.ofEpochSecond((minute - minute % width + width) * 60);
        Instant start = switch (period) {
            case "1h" -> end.minus(1, ChronoUnit.HOURS);
            case "6h" -> end.minus(6, ChronoUnit.HOURS);
            case "24h" -> end.minus(1, ChronoUnit.DAYS);
            case "1w" -> end.minus(7, ChronoUnit.DAYS);
            case "1m" -> end.atZone(ZoneOffset.UTC).minusMonths(1).toInstant();
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown history period");
        };
        long first = start.getEpochSecond() / 60;
        var points = db.query("""
                SELECT epoch_minute - MOD(epoch_minute, ?) AS bucket,
                """ + AGGREGATES + """
                FROM trade_minute WHERE epoch_minute >= ? AND epoch_minute < ?
                GROUP BY bucket ORDER BY bucket
                """, (rs, row) -> point(rs.getLong(1), rs), width, first, minute + 1);
        return new Series(start, end, width, points);
    }

    private Point point(long minute, ResultSet row) throws SQLException {
        long fills = row.getLong(5);
        BigDecimal average = row.getBigDecimal(3).divide(BigDecimal.valueOf(fills), 6, RoundingMode.HALF_UP);
        return new Point(Instant.ofEpochSecond(minute * 60), row.getBigDecimal(2), average, row.getBigDecimal(4),
                fills, row.getBigDecimal(6), row.getBigDecimal(7));
    }
}
