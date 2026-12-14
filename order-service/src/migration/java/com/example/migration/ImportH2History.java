package com.example.migration;

import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

public class ImportH2History {
    private static String setting(String name, String fallback) {
        return System.getenv().getOrDefault(name, fallback);
    }

    public static void main(String[] args) throws Exception {
        String file = setting("H2_HISTORY_PATH", "./data/trade-history");
        String target = setting("SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:55432/trading");
        if (!target.startsWith("jdbc:postgresql:")) throw new IllegalArgumentException("Expected a PostgreSQL target");
        String columns = "epoch_minute, lowest, highest, price_sum, fill_count";
        try (var source = DriverManager.getConnection("jdbc:h2:file:" + file + ";IFEXISTS=TRUE;ACCESS_MODE_DATA=r",
                     setting("H2_HISTORY_USERNAME", ""), setting("H2_HISTORY_PASSWORD", ""));
             var dest = DriverManager.getConnection(target, setting("SPRING_DATASOURCE_USERNAME", "trading"),
                     setting("SPRING_DATASOURCE_PASSWORD", "trading-local"))) {
            dest.setAutoCommit(false);
            try (var schema = ImportH2History.class.getResourceAsStream("/schema.sql");
                 var ddl = dest.createStatement()) {
                ddl.execute(new String(schema.readAllBytes(), StandardCharsets.UTF_8));
            }
            int inserted = 0;
            int verified = 0;
            try (var query = source.createStatement();
                 var rows = query.executeQuery("SELECT " + columns + " FROM trade_minute ORDER BY epoch_minute");
                 var insert = dest.prepareStatement("INSERT INTO trade_minute (" + columns +
                         ") VALUES (?, ?, ?, ?, ?) ON CONFLICT (epoch_minute) DO NOTHING");
                 var matches = dest.prepareStatement("SELECT 1 FROM trade_minute WHERE epoch_minute = ? AND " +
                         "lowest = ? AND highest = ? AND price_sum = ? AND fill_count = ?")) {
                while (rows.next()) {
                    bind(insert, rows);
                    if (insert.executeUpdate() == 1) {
                        inserted++;
                    } else {
                        bind(matches, rows);
                        try (var existing = matches.executeQuery()) {
                            if (!existing.next()) throw new SQLException("Conflicting minute " + rows.getLong(1));
                        }
                        verified++;
                    }
                }
                dest.commit();
            } catch (Exception failure) {
                dest.rollback();
                throw failure;
            }
            System.out.printf("Imported %d minutes. Verified %d identical existing minutes.%n", inserted, verified);
        }
    }

    private static void bind(PreparedStatement stmt, ResultSet row) throws SQLException {
        stmt.setLong(1, row.getLong(1));
        stmt.setBigDecimal(2, row.getBigDecimal(2));
        stmt.setBigDecimal(3, row.getBigDecimal(3));
        stmt.setBigDecimal(4, row.getBigDecimal(4));
        stmt.setLong(5, row.getLong(5));
    }
}
