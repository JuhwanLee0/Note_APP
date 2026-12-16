import { isRole, type Role } from "./permissions";

export interface FolderRow {
  id: string;
  space_id: string;
  path: string;
  created_at: number;
}

export interface DocumentRow {
  space_id: string;
  folder_id: string | null;
  doc_id: string;
  created_at: number;
  updated_at: number;
}

export async function getSpaceRole(
  db: D1Database,
  spaceId: string,
  userId: string,
): Promise<Role | null> {
  const row = await db
    .prepare("SELECT role FROM space_members WHERE space_id = ? AND user_id = ?")
    .bind(spaceId, userId)
    .first<{ role: string }>();
  if (!row || !isRole(row.role)) return null;
  return row.role;
}

export async function folderBelongsToSpace(
  db: D1Database,
  spaceId: string,
  folderId: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT id FROM folders WHERE id = ? AND space_id = ?")
    .bind(folderId, spaceId)
    .first<{ id: string }>();
  return row !== null;
}

export async function listFolders(
  db: D1Database,
  spaceId: string,
): Promise<Array<{ id: string; path: string; createdAt: number }>> {
  const result = await db
    .prepare("SELECT id, path, created_at FROM folders WHERE space_id = ? ORDER BY path")
    .bind(spaceId)
    .all<{ id: string; path: string; created_at: number }>();
  return result.results.map((row) => ({
    id: row.id,
    path: row.path,
    createdAt: row.created_at,
  }));
}

export async function createFolder(
  db: D1Database,
  spaceId: string,
  folderId: string,
  path: string,
  createdAt: number,
): Promise<void> {
  await db
    .prepare("INSERT INTO folders (id, space_id, path, created_at) VALUES (?, ?, ?, ?)")
    .bind(folderId, spaceId, path, createdAt)
    .run();
}

export async function registerDocument(
  db: D1Database,
  spaceId: string,
  folderId: string | null,
  docId: string,
  now: number,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO documents (space_id, folder_id, doc_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(space_id, doc_id) DO UPDATE SET updated_at = excluded.updated_at, folder_id = COALESCE(excluded.folder_id, documents.folder_id)",
    )
    .bind(spaceId, folderId, docId, now, now)
    .run();
}
