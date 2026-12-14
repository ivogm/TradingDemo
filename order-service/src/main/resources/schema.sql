CREATE TABLE IF NOT EXISTS trade_minute (
    epoch_minute BIGINT PRIMARY KEY,
    lowest NUMERIC(18, 2) NOT NULL,
    highest NUMERIC(18, 2) NOT NULL,
    price_sum NUMERIC(38, 2) NOT NULL,
    fill_count BIGINT NOT NULL
);
