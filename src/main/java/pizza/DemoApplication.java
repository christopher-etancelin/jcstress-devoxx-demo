package pizza;

import pizza.counter.PizzaCounter;
import pizza.counter.db.DbVoteCounter;
import pizza.counter.VoteCounter;

import io.javalin.Javalin;
import io.javalin.config.JavalinConfig;
import io.javalin.http.staticfiles.Location;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public final class DemoApplication {

    private DemoApplication() {}

    public static void main(String[] args) {
        String startImpl = args.length > 0 ? args[0] : System.getenv().getOrDefault("VOTE_IMPL", "memory");

        final AtomicReference<PizzaCounter> counterRef = new AtomicReference<>(createCounter(startImpl));
        final AtomicReference<String>       implRef    = new AtomicReference<>(startImpl);

        Javalin app = Javalin.create(DemoApplication::configure);

        app.post("/votes/{itemId}", ctx -> {
            String itemId = ctx.pathParam("itemId");
            int newCount = counterRef.get().vote(itemId);
            ctx.json(Map.of("votes", newCount));
        });

        app.get("/votes", ctx -> ctx.json(counterRef.get().getVotes()));

        app.get("/votes/{itemId}", ctx -> {
            String itemId = ctx.pathParam("itemId");
            ctx.json(Map.of("votes", counterRef.get().getVotesFor(itemId)));
        });

        app.get("/info", ctx -> ctx.json(Map.of("impl", implRef.get())));

        app.delete("/votes", ctx -> {
            counterRef.get().resetVotes();
            ctx.status(204);
        });

        app.post("/impl/{name}", ctx -> {
            String name = ctx.pathParam("name");
            counterRef.set(createCounter(name));
            implRef.set(name);
            ctx.json(Map.of("impl", name));
        });

        app.post("/storm", ctx -> {
            String countStr       = ctx.queryParam("count");
            String concurrencyStr = ctx.queryParam("concurrency");
            int count       = (countStr       != null && !countStr.isEmpty())       ? Integer.parseInt(countStr)       : 1000;
            int concurrency = (concurrencyStr != null && !concurrencyStr.isEmpty()) ? Integer.parseInt(concurrencyStr) : 50;

            PizzaCounter counter = counterRef.get();
            counter.resetVotes();

            List<String> items = PizzaCounter.PIZZAS;
            ExecutorService executor = Executors.newFixedThreadPool(concurrency);
            AtomicInteger sent = new AtomicInteger(0);

            for (int i = 0; i < count; i++) {
                final String item = items.get(i % items.size());
                executor.submit(() -> {
                    try { counter.vote(item); sent.incrementAndGet(); } catch (Exception ignored) {}
                });
            }

            executor.shutdown();
            executor.awaitTermination(30, TimeUnit.SECONDS);

            Map<String, Integer> votes = counter.getVotes();
            int actual = votes.values().stream().mapToInt(Integer::intValue).sum();

            ctx.json(Map.of(
                "expected", count,
                "actual",   actual,
                "lost",     count - actual,
                "breakdown", votes
            ));
        });

        // ── JCStress reports ────────────────────────────────────────
        Path jcstressDir = Path.of("build/reports/jcstress");

        app.get("/jcstress/status", ctx -> {
            if (!Files.isDirectory(jcstressDir)) {
                ctx.json(Map.of("lastModified", 0L));
                return;
            }
            try (Stream<Path> files = Files.list(jcstressDir)) {
                long maxTs = files
                        .filter(p -> p.toString().endsWith(".html"))
                        .mapToLong(p -> {
                            try { return Files.getLastModifiedTime(p).toMillis(); }
                            catch (IOException e) { return 0L; }
                        })
                        .max().orElse(0L);
                ctx.json(Map.of("lastModified", maxTs));
            }
        });

        app.get("/jcstress/reports", ctx -> {
            if (!Files.isDirectory(jcstressDir)) {
                ctx.json(List.of());
                return;
            }
            try (Stream<Path> files = Files.list(jcstressDir)) {
                List<Map<String, String>> reports = files
                        .filter(p -> p.toString().endsWith(".html"))
                        .sorted()
                        .map(p -> {
                            String filename = p.getFileName().toString();
                            String name = filename.replace(".html", "");
                            boolean isIndex = filename.equals("index.html");
                            return Map.of(
                                    "file", filename,
                                    "name", isIndex ? "Résumé global" : name,
                                    "type", isIndex ? "summary" : "test"
                            );
                        })
                        .collect(Collectors.toList());
                ctx.json(reports);
            }
        });

        app.get("/jcstress/reports/{file}", ctx -> {
            String file = ctx.pathParam("file");
            if (file.contains("..") || file.contains("/") || !file.endsWith(".html")) {
                ctx.status(400).result("Invalid filename");
                return;
            }
            Path report = jcstressDir.resolve(file);
            if (!Files.exists(report)) {
                ctx.status(404).result("Report not found");
                return;
            }
            ctx.contentType("text/html").result(Files.readString(report));
        });

        app.start(7070);

        System.out.println("Javalin started on http://localhost:7070  [impl=" + startImpl + "]");
    }

    private static PizzaCounter createCounter(String name) {
        return switch (name) {
            case "db" -> new DbVoteCounter("pizza_votes");
            default   -> new VoteCounter();
        };
    }

    private static void configure(JavalinConfig config) {
        config.staticFiles.add(sc -> {
            sc.hostedPath = "/";
            sc.directory  = "public";
            sc.location   = Location.CLASSPATH;
        });
        config.requestLogger.http((ctx, ms) ->
            System.out.println(ctx.req().getMethod() + " " + ctx.req().getRequestURI() + " " + ms + "ms"));
    }
}
