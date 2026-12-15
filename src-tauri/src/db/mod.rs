use rusqlite::{Connection, Result};

pub const SCHEMA_SQL: &str = include_str!("schema.sql");

pub fn init_index_db(db_path: &str) -> Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL;")?;
    conn.execute_batch(SCHEMA_SQL)?;
    Ok(conn)
}
