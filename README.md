# Paper exchange

Two independently runnable Spring Boot applications share a simulated BTC/USD market. Open two browser tabs to act as a trader in one and a market observer in the other.

```text
WebFluxDemo/
├── order-service/   Spring MVC order book and matching engine
└── feed-service/    Spring WebFlux market feed, WebSockets and React UI
```

## Run locally

With Docker Compose and Linux containers, run the following from the repository root.

```powershell
docker compose up -d --build
```

Open [the exchange](http://127.0.0.1:8080). The order API is on port 8081. PostgreSQL 18 is on `127.0.0.1:55432`, database `trading`, user `trading`, local password `trading-local`. Compose keeps the database in the named `trade-history` volume across `docker compose down` and subsequent starts. The application images build from source. Use `docker compose logs order-service` to check database startup.

### Run the Java services from the IDE or Gradle

Start just PostgreSQL with `docker compose up -d --wait postgres` and use JDK 25 for both modules. If switching from the complete stack, first stop the containerized apps with `docker compose stop feed-service order-service` to free their ports.

From the repository root, start the **MVC order service** in one PowerShell terminal.

```powershell
.\gradlew.bat :order-service:bootRun
```

Start the **WebFlux feed service** in a second terminal.

```powershell
.\gradlew.bat :feed-service:bootRun
```

On macOS or Linux, use `./gradlew` in place of `.\gradlew.bat`. Run `.\gradlew.bat test` with Docker running. The integration tests create disposable PostgreSQL databases with Testcontainers.

### Copy history from an existing H2 demo

Stop the old order service to release its file lock, start the Compose database, and run `.\gradlew.bat :order-service:importH2History` before starting the new order service. The importer opens `order-service/data/trade-history.mv.db` read-only. For another file, set `H2_HISTORY_PATH` to the absolute path without the `.mv.db` suffix. The import copies all minute aggregates in one transaction. Repeating it verifies identical rows, and a conflicting minute rolls the import back. The legacy H2 driver is scoped to this migration task.

### Connect to RDS for PostgreSQL

Deploy the same order-service image with `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, and `SPRING_DATASOURCE_PASSWORD` set by the deployment. For example, use `jdbc:postgresql://<rds-endpoint>:5432/trading?sslmode=verify-full&sslrootcert=/certs/rds-ca.pem` with the RDS CA bundle mounted at that path. Create the target database and grant the app role access to its schema. By default the service creates the `trade_minute` table on startup. If provisioning the table separately, apply `order-service/src/main/resources/schema.sql`, grant the app role SELECT, INSERT and UPDATE, and set `SPRING_SQL_INIT_MODE=never`. [RDS PostgreSQL TLS documentation](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/PostgreSQL.Concepts.General.SSL.html)

## Follow an order

1. On a fresh book the best bid is **63,990** and the best ask is **64,010**. Buy **0.10 BTC at 64,000**. Both tabs should show a new highest bid and the same book revision.
2. In the second tab, sell **0.04 BTC at 64,000**. The bid falls to **0.06 BTC**. The last execution updates to **64,000**. The simulated reference price ticks independently every second.
3. Cancel the remaining bid. It disappears in both tabs. Reload either tab to receive the current snapshot.
4. Stop the order service while leaving the feed service up. The UI disables commands until the feed reconnects. Restarting the order service creates a fresh seeded book.

## How the services cooperate

```mermaid
sequenceDiagram
    participant UI as React tabs
    participant M as WebFlux / Reactor Netty (8080)
    participant O as Spring MVC / Tomcat (8081)
    UI->>M: Open WebSocket /ws/market
    M->>O: Subscribe to /internal/book-events (SSE)
    O-->>M: Current snapshot
    M-->>UI: Market snapshot over WebSocket
    UI->>M: POST /api/orders or DELETE /api/orders/{id}
    M->>O: Forward command using WebClient
    O->>O: Match or cancel and increment revision
    par HTTP response
        O-->>M: Command result
        M-->>UI: HTTP status and result
    and Event feed
        O-->>M: Updated order book
        M-->>UI: Broadcast market snapshot
    end
```

- **MVC owns order state.** Start in `order-service/src/main/java/com/example/orders/OrderBook.java`. A servlet request executes one command synchronously. A short lock serializes matching and revision changes. Orders match by best price, then arrival sequence, at the resting order's price. An MVC stream writer waits for changes and performs blocking I/O outside the book lock.
- **WebFlux owns connections.** See `feed-service/src/main/java/com/example/webfluxdemo/MarketFeed.java`. The first WebSocket subscriber opens the SSE connection. Reactor combines book updates with a simulated reference-price stream. Connected tabs share one upstream subscription. The final disconnect releases it. Commands travel through `OrderCommands.java`, which returns a `Mono` while the MVC service handles the request.
- **Delivery favors current state.** Market frames contain the complete book and latest trade. Separate `tradeHistory` frames on the same socket carry the cumulative chart points affected by a matched order. Each stream has its own backpressure handling. A successful command response and its WebSocket update can arrive in either order.

## Inspect the wire

Submitting an order adds a **Pending…** row to **Recent orders in this tab**. The tab keeps its latest 20 submissions. The live depth table continues to use confirmed resting quantities. The order receipt supplies the exact order ID and its acceptance revision (`sequence`). Once the displayed book in the same service epoch reaches that revision or later, the row shows **Filled** for a fully executed receipt or **Open** for a resting ID still in the snapshot. A previously resting order that disappears shows **Closed**, since the snapshot can omit both fills and cancellations. After a service restart, **Accepted** indicates an acknowledged resting order whose current outcome cannot be established from the new book.

Each market frame includes the order-service epoch in `book.epoch`. The client checks revisions before buffering frames for paint, reuses the book on a repeated revision, and drops older snapshots. A new epoch starts its own revision sequence.

The connection pill shows the round-trip time from the browser to the feed-service. A visible tab sends a text frame such as `ping:1` on connection, on return to the tab, and ten seconds after each reply. The gateway answers that tab with `pong:1`. A probe unanswered for ten seconds triggers a reconnect. Failed connections retry with exponential backoff and jitter, up to 30 seconds. The browser keeps the last book visible with a **Stale data** label and disables placement and cancellation until it receives a fresh online snapshot.

Hidden tabs keep the market socket open and retain the latest book snapshot. They pause latency probes, chart rendering, and the chart's history subscription. Returning to the tab fetches the selected period once and applies any versioned updates received during that fetch. Run the frontend checks with `node --test feed-service/src/test/js/*.test.cjs`.

The **Execution price history** chart measures the USD-per-BTC price of each matched fill. For example, on a fresh book buying 0.20 BTC at a limit of 64,020 fills at two prices: 64,010 and 64,020. The chart shows a low of 64,010, an arithmetic average of 64,015 and a high of 64,020. Each fill counts once regardless of quantity. Resting orders, cancellations and simulated ticks do not contribute.

The order service writes the minute aggregate and reads the affected 1-, 5-, 30- and 120-minute UTC buckets in one PostgreSQL transaction. After commit, the book's SSE snapshot carries these points, the order-service instance identifier (`epoch`), and a history version incremented once per matched order. WebFlux pushes this update once to connected browsers. Reference-price ticks and unmatched orders leave the chart alone.

Switch between **Line** and **Candles** for the selected period. A candle opens at the first execution price, tracks its high and low, and closes at the latest execution price. The active interval is marked **Forming** until rollover. A neutral wick represents an older interval whose first or last price is unknown. Hover, tap, or focus the canvas and use the arrow keys to inspect a candle. Escape selects the latest candle.

React loads the selected period over HTTP, then replaces the affected point as each WebSocket update arrives. It reloads history on reconnect, period changes, version gaps or a new server epoch. A local timer ages out expired points without polling. Each view ends at the end of its currently open UTC bucket. Hour and six-hour views show minutes, the day view shows five-minute intervals, the week uses 30 minutes and the calendar month uses two hours. Hover or use the arrow keys on the chart to inspect intervals. Run the client recovery tests with `node --test feed-service/src/test/js/live-history.test.cjs`.

| Service | Endpoint | Purpose |
| --- | --- | --- |
| MVC or WebFlux | `POST /api/orders` | Send `{"side":"BUY","price":"64000.00","quantity":"0.10"}`. The response contains the order ID and remaining quantity. |
| MVC or WebFlux | `DELETE /api/orders/{id}` | Cancel an open order. Returns 204, or 404 if already closed. |
| MVC | `GET /api/book` | Read the current snapshot once. |
| MVC or WebFlux | `GET /api/trade-history?period=1h` | Time window, interval width and ordered high/average/low points. Accepts `1h`, `6h`, `24h`, `1w` and `1m`. |
| MVC | `GET /internal/book-events` | Observe snapshot events directly with `curl.exe -N http://127.0.0.1:8081/internal/book-events`. |
| WebFlux | `GET /ws/market` (WebSocket upgrade) | Inspect JSON messages in browser developer tools under Network → WS. |

React sends a UUID in the `Idempotency-Key` header for each new order. If confirmation is lost, **Retry order** resends the original key, side, price and quantity, including after a refresh in the same tab. A confirmed placement clears the quantity field. Both HTTP endpoints accept keyed requests and continue to accept unkeyed placements. Reusing an accepted key with the same order returns its original `201` receipt, even after a fill or cancellation. Reusing it for different order details returns `409`. PostgreSQL claims the unique request key before matching. The receipt and any minute update commit together before the service publishes a new book revision. Replaying a receipt after restart returns the original acceptance even if the order has since left the book. Keys accepted by the former in-memory implementation expire at cutover.

Both services bind to loopback. All tabs share one anonymous paper book and can cancel any open order. The book holds up to 200 resting orders. Open orders reset on restart. Execution history and keyed receipts persist in PostgreSQL. A local fan-out check connected 1,000 WebSocket subscribers and verified that every subscriber received a placement and its cancellation. Sustained trading throughput and latency are unmeasured.

Spring's [MVC streaming documentation](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-ann-async.html) and [WebFlux WebSocket reference](https://docs.spring.io/spring-framework/reference/web/webflux-websocket.html) cover the underlying APIs.
