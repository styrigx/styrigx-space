-- 0003_book.sql
-- 书库（/book/api/*，设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」）：三张表，表名都带 book_ 前缀。
-- 只有结构，上线时书架为空。与 src/book/api/_lib.js 的 BOOK_SCHEMA 一致（tests/workers/atlas-core/core.test.mjs 核对）。
-- 已上线后不改名、不重新编号；之后的结构变更接着编号。

CREATE TABLE book_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT DEFAULT '',
  lang TEXT DEFAULT '',
  format TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  r2_key TEXT NOT NULL,
  cover_key TEXT,
  pages INTEGER DEFAULT 0,
  tags TEXT DEFAULT '[]',
  visibility TEXT DEFAULT 'private' CHECK(visibility IN ('private','public')),
  in_shelf INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX book_items_visibility ON book_items (visibility);

CREATE INDEX book_items_created ON book_items (created_at DESC);

CREATE TABLE book_progress (
  book_id TEXT PRIMARY KEY,
  location TEXT DEFAULT '',
  percent REAL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE book_upload_sessions (
  upload_id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
