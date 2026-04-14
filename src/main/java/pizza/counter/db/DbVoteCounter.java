package pizza.counter.db;

import pizza.counter.PizzaCounter;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

public final class DbVoteCounter implements PizzaCounter {

    private static final HikariDataSource DATA_SOURCE = DataSource.build();

    private final String table;

    public DbVoteCounter() {
        this.table = "pizza_votes_" + UUID.randomUUID().toString().replace("-", "_");
        init();
    }

    public DbVoteCounter(String table) {
        this.table = table;
    }

    @Override
    public int vote(String pizza) {
        try (Connection conn = DATA_SOURCE.getConnection()) {
            conn.setAutoCommit(true);
            try (PreparedStatement ins = conn.prepareStatement(
                    "INSERT INTO " + table + " (pizza, votes) VALUES (?, 0) " +
                    "ON CONFLICT (pizza) DO NOTHING")) {
                ins.setString(1, pizza);
                ins.executeUpdate();
            }
            int current = 0;
            try (PreparedStatement read = conn.prepareStatement(
                    "SELECT votes FROM " + table + " WHERE pizza = ?")) {
                read.setString(1, pizza);
                try (ResultSet rs = read.executeQuery()) {
                    if (rs.next()) current = rs.getInt(1);
                }
            }
            int next = current + 1;
            try (PreparedStatement upd = conn.prepareStatement(
                    "UPDATE " + table + " SET votes = ? WHERE pizza = ? RETURNING votes")) {
                upd.setInt(1, next);
                upd.setString(2, pizza);
                try (ResultSet rs = upd.executeQuery()) {
                    return rs.next() ? rs.getInt(1) : next;
                }
            }
        } catch (SQLException e) {
            throw new RuntimeException(e);
        }
    }

    @Override
    public void resetVotes() {
        try (Connection conn = DATA_SOURCE.getConnection()) {
            conn.setAutoCommit(false);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("DELETE FROM " + table);
            }
            try (PreparedStatement ins = conn.prepareStatement(
                    "INSERT INTO " + table + " (pizza, votes) VALUES (?, 0)")) {
                for (String pizza : PizzaCounter.PIZZAS) {
                    ins.setString(1, pizza);
                    ins.addBatch();
                }
                ins.executeBatch();
            }
            conn.commit();
        } catch (SQLException ignored) {}
    }

    @Override
    public Map<String, Integer> getVotes() {
        try (Connection conn = DATA_SOURCE.getConnection();
             PreparedStatement sel = conn.prepareStatement(
                     "SELECT pizza, votes FROM " + table)) {
            Map<String, Integer> result = new HashMap<>();
            try (ResultSet rs = sel.executeQuery()) {
                while (rs.next()) result.put(rs.getString("pizza"), rs.getInt("votes"));
            }
            return result;
        } catch (SQLException ignored) {}
        return null;
    }

    @Override
    public int getVotesFor(String pizza) {
        try (Connection conn = DATA_SOURCE.getConnection();
             PreparedStatement sel = conn.prepareStatement(
                     "SELECT votes FROM " + table + " WHERE pizza = ?")) {
            sel.setString(1, pizza);
            try (ResultSet rs = sel.executeQuery()) {
                if (rs.next()) return rs.getInt("votes");
            }
        } catch (SQLException ignored) {}
        return 0;
    }

    private void init() {
        try (Connection conn = DATA_SOURCE.getConnection();
             Statement stmt = conn.createStatement()) {
            stmt.execute("CREATE TABLE " + table +
                    " (pizza VARCHAR(255) PRIMARY KEY, votes INT NOT NULL DEFAULT 0)");
        } catch (SQLException e) {
            throw new IllegalStateException("Unable to init table " + table, e);
        }
    }

    // ── DataSource configuration ──────────────────────────────
    private static final class DataSource {
        private DataSource() {}

        static HikariDataSource build() {
            HikariConfig cfg = new HikariConfig();
            String dbUrl = System.getenv("DB_URL");
            if (dbUrl != null && !dbUrl.isBlank()) {
                cfg.setJdbcUrl(dbUrl);
                cfg.setUsername(System.getenv().getOrDefault("DB_USER",     "postgres"));
                cfg.setPassword(System.getenv().getOrDefault("DB_PASSWORD", "postgres"));
            } else {
                String host = System.getenv().getOrDefault("DB_HOST",     "localhost");
                String port = System.getenv().getOrDefault("DB_PORT",     "5432");
                String db   = System.getenv().getOrDefault("DB_NAME",     "pizzavotes");
                String user = System.getenv().getOrDefault("DB_USER",     "postgres");
                String pass = System.getenv().getOrDefault("DB_PASSWORD", "postgres");
                cfg.setJdbcUrl("jdbc:postgresql://" + host + ":" + port + "/" + db);
                cfg.setUsername(user);
                cfg.setPassword(pass);
            }
            cfg.setMaximumPoolSize(10);
            cfg.setMinimumIdle(2);
            cfg.setPoolName("pizzavotes-pool");
            return new HikariDataSource(cfg);
        }
    }
}
