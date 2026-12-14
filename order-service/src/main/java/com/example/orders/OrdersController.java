package com.example.orders;

import java.io.IOException;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
class OrdersController {
    private final OrderBook book;

    OrdersController(OrderBook book) {
        this.book = book;
    }

    @GetMapping("/api/trade-history")
    OrderBook.HistorySnapshot history(@RequestParam(defaultValue = "1h") String period) {
        return book.history(period);
    }

    @PostMapping("/api/orders")
    @ResponseStatus(HttpStatus.CREATED)
    OrderBook.Order place(@RequestBody OrderBook.Request request,
                          @RequestHeader(value = "Idempotency-Key", required = false) UUID key) {
        return book.place(request, key);
    }

    @DeleteMapping("/api/orders/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancel(@PathVariable UUID id) {
        book.cancel(id);
    }

    @GetMapping("/api/book")
    OrderBook.Snapshot snapshot() {
        return book.snapshot();
    }

    @GetMapping(value = "/internal/book-events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter events() {
        SseEmitter emitter = new SseEmitter(0L);
        Thread writer = Thread.ofVirtual().name("book-events").unstarted(() -> {
            long revision = -1;
            try {
                while (!Thread.currentThread().isInterrupted()) {
                    var bookState = book.awaitChange(revision);
                    if (bookState == null) {
                        emitter.send(SseEmitter.event().comment("keepalive"));
                    } else {
                        revision = bookState.revision();
                        emitter.send(SseEmitter.event().data(bookState, MediaType.APPLICATION_JSON));
                    }
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (IOException | IllegalStateException disconnected) {
                // The servlet container handles the disconnected response.
            }
        });
        emitter.onCompletion(writer::interrupt);
        writer.start();
        return emitter;
    }
}
