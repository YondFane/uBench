import java.sql.Types;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public class DatabasePagingProbe {
    public static void main(String[] args) {
        var columns = List.of(
            new DatabaseTable.Column("id", Types.BIGINT, "int8", false, false, false),
            new DatabaseTable.Column("group", Types.VARCHAR, "varchar", false, false, false));
        var table = new DatabaseTable.Shape(columns, List.of("group", "id"), true, "t", "shape");
        var pages = new TablePages();
        var filters = List.of(Map.of("column", "id", "operator", "gt", "value", "1"));
        for (int page = 0; page < 50; page++) {
            var rows = Collections.nCopies(200, List.of(String.valueOf(page), "g"));
            pages.record("postgresql", table, filters, page * 200, true, rows);
            if (!pages.start(table, filters, (page + 1) * 200).equals(List.of("g", String.valueOf(page))))
                throw new AssertionError("Incorrect key order");
        }
        var values = new ArrayList<Object>();
        var bindings = new ArrayList<DatabaseTable.Column>();
        var last = pages.start(table, filters, 10000);
        var condition = DatabaseTable.afterBoundary(table, "mysql", last, values, bindings);
        if (!condition.equals("(`group` > ? OR `group` = ? AND `id` > ?)") ||
            !values.equals(List.of("g", "g", "49")) || !bindings.equals(List.of(columns.get(1), columns.get(1), columns.get(0))))
            throw new AssertionError("Incorrect MySQL index ranges");
        values.clear();
        bindings.clear();
        condition = DatabaseTable.afterBoundary(table, "postgresql", last, values, bindings);
        if (!condition.equals("(\"group\", \"id\") > (?, CAST(? AS BIGINT))") ||
            !values.equals(last) || !bindings.equals(List.of(columns.get(1), columns.get(0))))
            throw new AssertionError("Incorrect PostgreSQL boundary types");
        if (pages.start(table, List.of(), 10000) != null) throw new AssertionError("Stale filter");
        var other = new DatabaseTable.Shape(columns, List.of("group", "id"), true, "t", "changed");
        if (pages.start(other, filters, 10000) != null) throw new AssertionError("Stale shape");
        pages.record("postgresql", table, filters, 400, true, Collections.nCopies(200, List.of("5", "other")));
        if (pages.start(table, filters, 200) == null || pages.start(table, filters, 800) != null)
            throw new AssertionError("Stale forward history or missing back history");
        pages.record("postgresql", table, filters, 0, true, Collections.nCopies(200, List.of("1", "x".repeat(4097))));
        if (pages.start(table, filters, 200) != null) throw new AssertionError("Oversize key");
        for (String name : List.of("status_level", "custom_domain", "citext")) {
            var state = new DatabaseTable.Column("group", Types.VARCHAR, name, false, false, false);
            for (var keys : List.of(List.of("group"), List.of("group", "id"))) {
                var custom = new DatabaseTable.Shape(List.of(columns.get(0), state), keys, true, "t", name);
                pages.record("postgresql", custom, filters, 0, true, Collections.nCopies(200, List.of("1", "a")));
                if (pages.start(custom, filters, 200) != null) throw new AssertionError("Unsafe key " + name);
            }
        }
        var mysql = new DatabaseTable.Shape(List.of(
            new DatabaseTable.Column("id", Types.INTEGER, "INT", false, false, false),
            new DatabaseTable.Column("group", Types.VARCHAR, "VARCHAR", false, false, false)),
            table.keys(), true, "t", "mysql");
        pages.record("mysql", mysql, filters, 0, true, Collections.nCopies(200, List.of("1", "a")));
        if (!List.of("a", "1").equals(pages.start(mysql, filters, 200))) throw new AssertionError("MySQL boundary");
        var keyless = new DatabaseTable.Shape(columns, List.of(), false, "t", "no keys");
        pages.record("postgresql", keyless, filters, 0, true, Collections.nCopies(200, List.of("1", "a")));
        if (pages.start(keyless, filters, 200) != null) throw new AssertionError("Missing key");
    }
}
