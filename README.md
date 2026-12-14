# Paper exchange

Two independently runnable Spring Boot applications share a simulated BTC/USD market. Open two browser tabs to act as a trader in one and a market observer in the other.

```text
WebFluxDemo/
├── order-service/   Spring MVC order book and matching engine
└── feed-service/    Spring WebFlux market feed, WebSockets and React UI
```

## Run locally

Install JDK 25 and make it available to Gradle. The included wrapper downloads the build dependencies on first use. React ships inside the feed service JAR.

From the repository root, start the **MVC order service** in one PowerShell terminal.

```powershell
.\gradlew.bat :order-service:bootRun
```

Start the **WebFlux feed service** in a second terminal.

```powershell
.\gradlew.bat :feed-service:bootRun
```

Open [the exchange](http://127.0.0.1:8080) in both tabs. On macOS or Linux, use `./gradlew` in place of `.\gradlew.bat`. Run `.\gradlew.bat test` to execute both projects' tests.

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
- **Delivery favors current state.** Frames contain a complete book and the latest trade. Rapid commands and slow consumers can skip intermediate revisions. A new or reconnecting subscriber receives current state. A successful command response and its WebSocket update can arrive in either order.

## Inspect the wire

| Service | Endpoint | Purpose |
| --- | --- | --- |
| MVC or WebFlux | `POST /api/orders` | Send `{"side":"BUY","price":"64000.00","quantity":"0.10"}`. The response contains the order ID and remaining quantity. |
| MVC or WebFlux | `DELETE /api/orders/{id}` | Cancel an open order. Returns 204, or 404 if already closed. |
| MVC | `GET /api/book` | Read the current snapshot once. |
| MVC | `GET /internal/book-events` | Observe snapshot events directly with `curl.exe -N http://127.0.0.1:8081/internal/book-events`. |
| WebFlux | `GET /ws/market` (WebSocket upgrade) | Inspect JSON messages in browser developer tools under Network → WS. |

React sends a UUID in the `Idempotency-Key` header for each new order. If confirmation is lost, **Retry order** resends the original key, side, price and quantity, including after a refresh in the same tab. A confirmed placement clears the quantity field. Both HTTP endpoints accept keyed requests and continue to accept unkeyed placements. Reusing an accepted key with the same order returns its original `201` receipt, even after a fill or cancellation. Reusing it for different order details returns `409`. Receipts live in memory with the order book and reset when the order service restarts.

Both services bind to loopback. All tabs share one anonymous paper book and can cancel any open order. The book holds up to 200 resting orders. State resets on restart. A local fan-out check connected 1,000 WebSocket subscribers and verified that every subscriber received a placement and its cancellation. Sustained trading throughput and latency are unmeasured.

Spring's [MVC streaming documentation](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-ann-async.html) and [WebFlux WebSocket reference](https://docs.spring.io/spring-framework/reference/web/webflux-websocket.html) cover the underlying APIs.
