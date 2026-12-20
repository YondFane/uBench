import java.lang.reflect.Method;

/** Checks dialect guards without a database. 无需数据库即可验证方言保护。 */
public final class DatabaseSqlProbe {
    public static void main(String[] args) throws Exception {
        Method readOnly = Class.forName("Sql").getDeclaredMethod("readOnly", String.class, String.class);
        readOnly.setAccessible(true);
        Method tokens = Class.forName("Sql").getDeclaredMethod("tokens", String.class, String.class);
        Method production = Class.forName("Sql").getDeclaredMethod("production", java.util.List.class, String.class);
        tokens.setAccessible(true);
        production.setAccessible(true);
        for (String kind : new String[]{"mysql", "postgresql", "oracle"}) {
            for (String sql : new String[]{"/* comment */ SELECT 1", "WITH c AS (SELECT 1) SELECT * FROM c", "SELECT 'DELETE; UPDATE'"}) {
                if (!Boolean.TRUE.equals(readOnly.invoke(null, sql, kind))) throw new AssertionError(sql);
            }
            for (String sql : new String[]{"UPDATE test SET x=1", "SELECT * FROM test FOR UPDATE", "WITH c AS (DELETE FROM test RETURNING *) SELECT * FROM c"}) {
                if (!Boolean.FALSE.equals(readOnly.invoke(null, sql, kind))) throw new AssertionError(sql);
            }
            for (String sql : new String[]{"UPDATE t SET k = ' WHERE ' /* WHERE */", "DELETE FROM t LIMIT 1",
                    "UPDATE t SET k = (SELECT k FROM t2 WHERE k=1)", "WITH c AS (DELETE FROM t RETURNING *) SELECT * FROM c WHERE x=1",
                    "WITH c AS (SELECT * FROM t WHERE x=1) DELETE FROM t", "DELETE FROM t -- WHERE id = 1"}) {
                try { production.invoke(null, tokens.invoke(null, sql, kind), kind); throw new AssertionError(sql); }
                catch (java.lang.reflect.InvocationTargetException expected) {
                    if (!"DB_PRODUCTION_WHERE".equals(expected.getCause().getMessage())) throw expected;
                }
            }
            for (String sql : new String[]{"SELECT 'UPDATE DELETE DROP'", "DELETE FROM t WHERE k = 42", "UPDATE t SET x=2 WHERE k IN (SELECT k FROM t2)",
                    "WITH c AS (DELETE FROM t WHERE k=10 RETURNING *) SELECT * FROM c", "SELECT * FROM t FOR UPDATE"}) {
                if (!"".equals(production.invoke(null, tokens.invoke(null, sql, kind), kind))) throw new AssertionError(sql);
            }
            for (String sql : new String[]{"DROP TABLE t", "ALTER TABLE t DROP COLUMN x", "TRUNCATE TABLE t"}) {
                if (!(sql.startsWith("TRUNCATE") ? "TRUNCATE" : "DROP").equals(production.invoke(null, tokens.invoke(null, sql, kind), kind)))
                    throw new AssertionError(sql);
            }
            for (String sql : new String[]{"SELECT 1; DELETE FROM test", "SELECT 'unfinished", "SELECT 1 /*M! DELETE FROM t */"}) {
                try { readOnly.invoke(null, sql, kind); throw new AssertionError(sql); }
                catch (java.lang.reflect.InvocationTargetException expected) {
                    if (!"DB_SQL_UNSUPPORTED".equals(expected.getCause().getMessage())) throw expected;
                }
            }
        }
        System.out.println("SQL guards passed");
    }
}
