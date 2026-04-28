import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as BetterSqlite3 from 'better-sqlite3';
const Database = (BetterSqlite3 as any).default ?? BetterSqlite3;
import { join } from 'path';
import { Message } from '../llm/llm.service';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private db: any;

  onModuleInit() {
    const dbPath = join(process.cwd(), 'data.db');
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.migrate();
    this.logger.log(`SQLite storage initialized: ${dbPath}`);
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT 'Новый чат',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT,
        tool_calls TEXT,
        tool_call_id TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
    `);
  }

  // ── Sessions ──────────────────────────────────────────────────────────────

  createSession(id: string, title = 'Новый чат'): void {
    const now = Date.now();
    this.db.prepare(`
      INSERT OR IGNORE INTO sessions (id, title, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(id, title, now, now);
  }

  listSessions(): Array<{ id: string; title: string; created_at: number; updated_at: number }> {
    return this.db.prepare(`
      SELECT id, title, created_at, updated_at
      FROM sessions
      ORDER BY updated_at DESC
    `).all() as any;
  }

  updateSessionTitle(id: string, title: string): void {
    this.db.prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`)
      .run(title, Date.now(), id);
  }

  touchSession(id: string): void {
    this.db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`)
      .run(Date.now(), id);
  }

  deleteSession(id: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
  }

  sessionExists(id: string): boolean {
    const row = this.db.prepare(`SELECT id FROM sessions WHERE id = ?`).get(id);
    return !!row;
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  saveMessage(sessionId: string, msg: any): void {
    this.db.prepare(`
      INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      msg.role,
      msg.content ?? null,
      msg.tool_calls ? JSON.stringify(msg.tool_calls) : null,
      msg.tool_call_id ?? null,
      Date.now(),
    );
    this.touchSession(sessionId);
  }

  loadMessages(sessionId: string): any[] {
    const rows = this.db.prepare(`
      SELECT role, content, tool_calls, tool_call_id
      FROM messages
      WHERE session_id = ?
      ORDER BY id ASC
    `).all(sessionId) as any[];

    return rows.map((row) => {
      const msg: any = { role: row.role };
      if (row.content !== null) msg.content = row.content;
      if (row.tool_calls) msg.tool_calls = JSON.parse(row.tool_calls);
      if (row.tool_call_id) msg.tool_call_id = row.tool_call_id;
      return msg;
    });
  }

  clearMessages(sessionId: string): void {
    this.db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(sessionId);
    this.touchSession(sessionId);
  }
}
