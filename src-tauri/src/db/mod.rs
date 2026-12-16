use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};

use crate::vault::frontmatter::normalize_nfc;
use crate::vault::{BacklinkItem, NoteMeta, SearchResult};

pub const SCHEMA_SQL: &str = include_str!("schema.sql");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WikiLink {
    pub position: i64,
    pub target_text: String,
}

pub fn init_index_db(db_path: &str) -> Result<Connection, rusqlite::Error> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL;")?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    conn.execute_batch(SCHEMA_SQL)?;
    Ok(conn)
}

/// Extract `[[target]]` and `[[target|alias]]` links from markdown body.
/// Position is the occurrence index, so duplicate links to the same target
/// are preserved as distinct rows.
pub fn extract_wikilinks(body: &str) -> Vec<WikiLink> {
    let mut links = Vec::new();
    let mut cursor = 0usize;

    while let Some(rel_start) = body[cursor..].find("[[") {
        let start = cursor + rel_start;
        let inner_start = start + 2;
        let Some(rel_end) = body[inner_start..].find("]]") else {
            break;
        };
        let end = inner_start + rel_end;
        let inner = &body[inner_start..end];
        if !inner.contains('\n') {
            let target = inner.split('|').next().unwrap_or("").trim();
            if !target.is_empty() {
                links.push(WikiLink {
                    position: links.len() as i64,
                    target_text: normalize_nfc(target),
                });
            }
        }
        cursor = end + 2;
    }

    links
}

pub fn upsert_note(conn: &mut Connection, meta: &NoteMeta, body: &str) -> Result<(), rusqlite::Error> {
    let title = normalize_nfc(&meta.title);
    let normalized_body = normalize_nfc(body);
    let links = extract_wikilinks(body);

    let tx = conn.transaction()?;

    let mut old_ids_stmt =
        tx.prepare("SELECT id FROM notes WHERE file_path = ?1 OR id = ?2")?;
    let old_ids: Vec<String> = old_ids_stmt
        .query_map(params![meta.file_path, meta.id], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(old_ids_stmt);

    for old_id in &old_ids {
        tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![old_id])?;
    }
    tx.execute(
        "DELETE FROM notes WHERE file_path = ?1 OR id = ?2",
        params![meta.file_path, meta.id],
    )?;

    tx.execute(
        "INSERT INTO notes (id, file_path, title, content_hash, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            meta.id,
            meta.file_path,
            title,
            meta.content_hash,
            meta.updated_at
        ],
    )?;

    tx.execute(
        "INSERT INTO notes_fts (note_id, title, body) VALUES (?1, ?2, ?3)",
        params![meta.id, title, normalized_body],
    )?;

    for link in &links {
        tx.execute(
            "INSERT INTO note_links (source_note_id, position, target_text, target_note_id)
             VALUES (?1, ?2, ?3, NULL)",
            params![meta.id, link.position, link.target_text],
        )?;
    }

    tx.commit()?;
    resolve_all_links(conn)?;
    Ok(())
}

pub fn remove_note_by_path(conn: &mut Connection, file_path: &str) -> Result<(), rusqlite::Error> {
    let mut stmt = conn.prepare("SELECT id FROM notes WHERE file_path = ?1")?;
    let ids: Vec<String> = stmt
        .query_map(params![file_path], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    for id in &ids {
        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])?;
        conn.execute("DELETE FROM notes WHERE id = ?1", params![id])?;
    }
    resolve_all_links(conn)?;
    Ok(())
}

pub fn resolve_all_links(conn: &Connection) -> Result<(), rusqlite::Error> {
    let mut notes_stmt = conn.prepare("SELECT id, title, file_path FROM notes")?;
    let notes: Vec<(String, String, String)> = notes_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(notes_stmt);

    let mut title_map: HashMap<String, Vec<String>> = HashMap::new();
    let mut path_map: HashMap<String, Vec<String>> = HashMap::new();

    for (id, title, file_path) in &notes {
        let title_key = normalize_nfc(title).to_lowercase();
        title_map.entry(title_key).or_default().push(id.clone());

        let path_key = normalize_link_target(file_path);
        path_map.entry(path_key).or_default().push(id.clone());
    }

    let mut links_stmt =
        conn.prepare("SELECT source_note_id, position, target_text FROM note_links")?;
    let links: Vec<(String, i64, String)> = links_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(links_stmt);

    for (source_id, position, target_text) in links {
        let normalized = normalize_nfc(target_text.trim());
        let key = normalized.to_lowercase();
        let has_path = normalized.contains('/') || normalized.contains('\\');

        let resolved = if has_path {
            let path_key = normalize_link_target(&normalized);
            single(&path_map, &path_key)
        } else {
            single(&title_map, &key)
        };

        conn.execute(
            "UPDATE note_links SET target_note_id = ?1
             WHERE source_note_id = ?2 AND position = ?3",
            params![resolved, source_id, position],
        )?;
    }

    Ok(())
}

fn normalize_link_target(value: &str) -> String {
    let mut s = normalize_nfc(value.trim()).replace('\\', "/");
    let lower = s.to_lowercase();
    if let Some(stripped) = lower.strip_suffix(".md") {
        s = stripped.to_string();
    } else {
        s = lower;
    }
    s.trim_start_matches("./").to_string()
}

fn single(map: &HashMap<String, Vec<String>>, key: &str) -> Option<String> {
    match map.get(key) {
        Some(ids) if ids.len() == 1 => Some(ids[0].clone()),
        _ => None,
    }
}

pub fn count_notes(conn: &Connection) -> Result<usize, rusqlite::Error> {
    conn.query_row("SELECT COUNT(*) FROM notes", [], |row| {
        row.get::<_, i64>(0).map(|v| v as usize)
    })
}

pub fn existing_hash(
    conn: &Connection,
    file_path: &str,
) -> Result<Option<String>, rusqlite::Error> {
    conn.query_row(
        "SELECT content_hash FROM notes WHERE file_path = ?1",
        params![file_path],
        |row| row.get::<_, String>(0),
    )
    .optional()
}

pub fn all_note_paths(conn: &Connection) -> Result<Vec<String>, rusqlite::Error> {
    let mut stmt = conn.prepare("SELECT file_path FROM notes")?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn search_notes(
    conn: &Connection,
    raw_query: &str,
) -> Result<Vec<SearchResult>, rusqlite::Error> {
    let query = normalize_nfc(raw_query.trim());
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let needle = query.to_lowercase();

    let mut fts_scores: HashMap<String, f64> = HashMap::new();
    if let Some(fts_query) = build_fts_query(&query) {
        let mut stmt =
            conn.prepare("SELECT note_id, bm25(notes_fts) FROM notes_fts WHERE notes_fts MATCH ?1")?;
        let iter = stmt.query_map(params![fts_query], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })?;
        for item in iter {
            let (note_id, score) = item?;
            fts_scores.insert(note_id, score);
        }
    }

    let mut stmt = conn.prepare(
        "SELECT n.id, n.title, n.file_path, f.body
         FROM notes n
         JOIN notes_fts f ON f.note_id = n.id",
    )?;
    let rows: Vec<(String, String, String, String)> = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let mut results = Vec::new();
    for (note_id, title, file_path, body) in rows {
        let norm_title = normalize_nfc(&title);
        let norm_body = normalize_nfc(&body);
        let title_lower = norm_title.to_lowercase();
        let body_lower = norm_body.to_lowercase();

        let title_rank = if title_lower == needle {
            Some(0.0)
        } else if title_lower.starts_with(&needle) {
            Some(1.0)
        } else if title_lower.contains(&needle) {
            Some(2.0)
        } else {
            None
        };

        let body_contains = body_lower.contains(&needle);
        let fts_hit = fts_scores.get(&note_id).copied();

        let rank = if let Some(rank) = title_rank {
            if title_lower == needle {
                0.0
            } else {
                rank + fts_hit.map(|s| (s.abs().min(0.99)) * 0.001).unwrap_or(0.0)
            }
        } else if fts_hit.is_some() {
            3.0
        } else if body_contains {
            4.0
        } else {
            continue;
        };

        let snippet = build_snippet(&norm_title, &norm_body, &title_lower, &body_lower, &needle);
        results.push(SearchResult {
            note_id,
            title: norm_title,
            file_path,
            snippet,
            rank,
        });
    }

    results.sort_by(|a, b| {
        a.rank
            .partial_cmp(&b.rank)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.title.cmp(&b.title))
            .then_with(|| a.note_id.cmp(&b.note_id))
    });

    Ok(results)
}

fn build_fts_query(query: &str) -> Option<String> {
    let terms: Vec<String> = query
        .split_whitespace()
        .filter(|t| !t.is_empty())
        .map(|token| format!("\"{}\"*", token.replace('"', "\"\"")))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

fn build_snippet(
    title: &str,
    body: &str,
    title_lower: &str,
    body_lower: &str,
    needle: &str,
) -> String {
    if let Some(byte_pos) = body_lower.find(needle) {
        let char_pos = body_lower[..byte_pos].chars().count();
        let needle_chars = needle.chars().count();
        let body_chars: Vec<char> = body.chars().collect();
        let start = char_pos.saturating_sub(40);
        let end = (char_pos + needle_chars + 60).min(body_chars.len());
        let mut snippet = String::new();
        if start > 0 {
            snippet.push('…');
        }
        snippet.extend(&body_chars[start..end]);
        if end < body_chars.len() {
            snippet.push('…');
        }
        return snippet;
    }

    if title_lower.contains(needle) {
        return title.to_string();
    }

    body.chars().take(120).collect()
}

pub fn get_backlinks(
    conn: &Connection,
    note_id: &str,
) -> Result<Vec<BacklinkItem>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT nl.source_note_id, n.title, n.file_path, nl.target_text, nl.position
         FROM note_links nl
         JOIN notes n ON n.id = nl.source_note_id
         WHERE nl.target_note_id = ?1
         ORDER BY n.file_path ASC, nl.position ASC",
    )?;
    let rows = stmt
        .query_map(params![note_id], |row| {
            Ok(BacklinkItem {
                source_note_id: row.get(0)?,
                source_title: row.get(1)?,
                source_file_path: row.get(2)?,
                target_text: row.get(3)?,
                position: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_duplicate_wikilinks_with_distinct_positions() {
        let body = "[[회의록]] 그리고 [[회의록|별칭]] 그리고 [[폴더/설교]]";
        let links = extract_wikilinks(body);
        assert_eq!(links.len(), 3);
        assert_eq!(links[0].target_text, "회의록");
        assert_eq!(links[1].target_text, "회의록");
        assert_eq!(links[2].target_text, "폴더/설교");
        assert_ne!(links[0].position, links[1].position);
    }

    #[test]
    fn normalizes_korean_search_text() {
        assert_eq!(normalize_nfc("기도제목"), "기도제목");
    }
}
