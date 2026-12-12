import java.sql.Types;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;

/** One bounded set of page boundaries per read-only JDBC worker.
 * 每个只读 JDBC 进程仅保留一组有界的分页边界。 */
final class TablePages {
    private String signature;
    private Object filters;
    private final TreeMap<Integer, List<String>> starts = new TreeMap<>();

    void clear() {
        starts.clear();
        signature = null;
        filters = null;
    }

    List<String> start(DatabaseTable.Shape shape, Object selection, int offset) {
        if (offset > 0 && shape.signature().equals(signature) && selection.equals(filters))
            return starts.get(offset);
        return null;
    }

    // PostgreSQL also reports enums as JDBC VARCHAR, but cannot compare them to string parameters.
    // PostgreSQL 枚举也会报告为 JDBC VARCHAR，但不能直接与字符串参数比较。
    private static boolean comparable(String kind, DatabaseTable.Column column) {
        String name = column.nativeType();
        if (name == null) return false;
        if (kind.equals("postgresql")) return switch (column.type()) {
            case Types.VARCHAR -> name.equals("varchar") || name.equals("text");
            case Types.BIGINT -> name.equals("int8") || name.equals("bigserial");
            case Types.INTEGER -> name.equals("int4") || name.equals("serial");
            case Types.SMALLINT -> name.equals("int2") || name.equals("smallserial");
            default -> false;
        };
        if (!kind.equals("mysql")) return false;
        return switch (column.type()) {
            case Types.VARCHAR -> name.equals("VARCHAR");
            case Types.INTEGER, Types.BIGINT, Types.SMALLINT, Types.TINYINT ->
                List.of("INT", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT").contains(name.replace(" UNSIGNED", ""));
            default -> false;
        };
    }

    void record(String kind, DatabaseTable.Shape shape, Object selection, int offset, boolean more, List<?> rows) {
        if (offset == 0 || !shape.signature().equals(signature) || !selection.equals(filters)) {
            clear();
            signature = shape.signature();
            filters = selection;
        }
        starts.tailMap(offset, false).clear();
        if (!more || offset >= 10000 || offset % 200 != 0 || rows.size() != 200 || shape.keys().isEmpty()) return;
        List<?> last = (List<?>) rows.get(rows.size() - 1);
        List<String> boundary = new ArrayList<>();
        int length = 0;
        for (String key : shape.keys()) {
            int index = 0;
            while (index < shape.columns().size() && !shape.columns().get(index).name().equals(key)) index++;
            if (index == shape.columns().size()) return;
            var column = shape.columns().get(index);
            // Only round-trip exact, non-null keys. Truncated and driver-specific values use bounded offsets.
            // 仅复用能精确往返的非空键，截断值及驱动特有类型沿用有界偏移。
            if (column.nullable() || !(last.get(index) instanceof String text)) return;
            if (!comparable(kind, column)) return;
            length += text.length();
            if (length > 4096) return;
            boundary.add(text);
        }
        starts.put(offset + 200, boundary);
    }
}
