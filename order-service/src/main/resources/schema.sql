CREATE TABLE IF NOT EXISTS trade_minute (
    epoch_minute BIGINT PRIMARY KEY,
    lowest NUMERIC(18, 2) NOT NULL,
    highest NUMERIC(18, 2) NOT NULL,
    price_sum NUMERIC(38, 2) NOT NULL,
    fill_count BIGINT NOT NULL
);

ALTER TABLE trade_minute ADD COLUMN IF NOT EXISTS open_price NUMERIC(18, 2);
ALTER TABLE trade_minute ADD COLUMN IF NOT EXISTS close_price NUMERIC(18, 2);

CREATE TABLE IF NOT EXISTS order_receipt (
    request_key UUID PRIMARY KEY,
    side VARCHAR(4) NOT NULL,
    price NUMERIC NOT NULL,
    quantity NUMERIC NOT NULL,
    order_id UUID,
    sequence_number BIGINT,
    remaining NUMERIC
);
