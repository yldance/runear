import fs from 'fs';
import path from 'path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function resolveWasmFile(): string {
  // Works both in Vitest/Node and bundled Electron main process
  const candidates = [
    path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.join(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm'),
    path.join(__dirname, '../../../node_modules/sql.js/dist/sql-wasm.wasm'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return require.resolve('sql.js/dist/sql-wasm.wasm');
}

async function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: () => resolveWasmFile(),
    });
  }
  return sqlJsPromise;
}

export class LocalDatabase {
  private db: Database;
  private filePath: string | null;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  private constructor(db: Database, filePath: string | null) {
    this.db = db;
    this.filePath = filePath;
  }

  static async open(filePath: string | null): Promise<LocalDatabase> {
    const SQL = await getSqlJs();
    let db: Database;
    if (filePath && fs.existsSync(filePath)) {
      const buffer = fs.readFileSync(filePath);
      db = new SQL.Database(new Uint8Array(buffer));
    } else {
      db = new SQL.Database();
    }

    const instance = new LocalDatabase(db, filePath);
    instance.runMigrations();
    if (filePath && !fs.existsSync(filePath)) {
      instance.flush();
    }
    return instance;
  }

  private runMigrations(): void {
    this.db.run(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'wordbook',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS study_items (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        item_type TEXT NOT NULL DEFAULT 'word',
        payload_json TEXT NOT NULL,
        mastery_status TEXT NOT NULL DEFAULT 'new',
        is_starred INTEGER NOT NULL DEFAULT 0,
        listen_count INTEGER NOT NULL DEFAULT 0,
        hard_count INTEGER NOT NULL DEFAULT 0,
        last_listened_at INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_study_items_collection
        ON study_items(collection_id, sort_order);

      CREATE TABLE IF NOT EXISTS playback_scripts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        item_type TEXT NOT NULL DEFAULT 'word',
        is_builtin INTEGER NOT NULL DEFAULT 0,
        steps_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_stats (
        date TEXT PRIMARY KEY,
        listen_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      -- Reserved for P1 Video/Audio Intensive Listening & Chunk Slicing
      CREATE TABLE IF NOT EXISTS media_sources (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        file_path TEXT NOT NULL,
        subtitle_path TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    // Incremental safe column migrations for existing local SQLite databases
    const colInfo = this.all<{ name: string }>('PRAGMA table_info(collections)');
    const colNames = new Set(colInfo.map((c) => c.name));
    if (!colNames.has('source_pack_id')) {
      this.db.run('ALTER TABLE collections ADD COLUMN source_pack_id TEXT');
    }
    if (!colNames.has('source_pack_version')) {
      this.db.run('ALTER TABLE collections ADD COLUMN source_pack_version TEXT');
    }
    if (!colNames.has('current_group_index')) {
      this.db.run('ALTER TABLE collections ADD COLUMN current_group_index INTEGER NOT NULL DEFAULT 0');
    }

    const itemInfo = this.all<{ name: string }>('PRAGMA table_info(study_items)');
    const itemNames = new Set(itemInfo.map((c) => c.name));
    if (!itemNames.has('review_stage')) {
      this.db.run('ALTER TABLE study_items ADD COLUMN review_stage INTEGER NOT NULL DEFAULT 0');
    }
    if (!itemNames.has('next_review_at')) {
      this.db.run('ALTER TABLE study_items ADD COLUMN next_review_at INTEGER');
    }

    // Incremental safe migrations for media_sources (P1 Video/Audio Intensive Listening)
    const mediaInfo = this.all<{ name: string }>('PRAGMA table_info(media_sources)');
    const mediaNames = new Set(mediaInfo.map((c) => c.name));
    if (!mediaNames.has('audio_path')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN audio_path TEXT');
    }
    if (!mediaNames.has('media_type')) {
      this.db.run("ALTER TABLE media_sources ADD COLUMN media_type TEXT NOT NULL DEFAULT 'video'");
    }
    if (!mediaNames.has('collection_id')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN collection_id TEXT');
    }
    if (!mediaNames.has('transcript_status')) {
      this.db.run("ALTER TABLE media_sources ADD COLUMN transcript_status TEXT NOT NULL DEFAULT 'none'");
    }
    if (!mediaNames.has('transcript_error')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN transcript_error TEXT');
    }
    if (!mediaNames.has('transcript_engine')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN transcript_engine TEXT');
    }
    if (!mediaNames.has('source_url')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN source_url TEXT');
    }
    if (!mediaNames.has('source_platform')) {
      this.db.run("ALTER TABLE media_sources ADD COLUMN source_platform TEXT NOT NULL DEFAULT 'local'");
    }
    if (!mediaNames.has('thumbnail_path')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN thumbnail_path TEXT');
    }
    if (!mediaNames.has('file_size_bytes')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN file_size_bytes INTEGER NOT NULL DEFAULT 0');
    }
    if (!mediaNames.has('audio_size_bytes')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN audio_size_bytes INTEGER NOT NULL DEFAULT 0');
    }
    if (!mediaNames.has('video_slimmed')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN video_slimmed INTEGER NOT NULL DEFAULT 0');
    }
    if (!mediaNames.has('last_played_at')) {
      this.db.run('ALTER TABLE media_sources ADD COLUMN last_played_at INTEGER');
    }
  }

  run(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params as never[]);
    this.markDirty();
  }

  all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params as never[]);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | null {
    const rows = this.all<T>(sql, params);
    return rows[0] ?? null;
  }

  transaction<T>(fn: () => T): T {
    this.db.run('BEGIN TRANSACTION;');
    try {
      const result = fn();
      this.db.run('COMMIT;');
      this.markDirty();
      return result;
    } catch (err) {
      this.db.run('ROLLBACK;');
      throw err;
    }
  }

  private markDirty(): void {
    this.dirty = true;
    if (!this.filePath) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.flush();
    }, 250);
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.filePath || (!this.dirty && fs.existsSync(this.filePath))) return;

    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const data = this.db.export();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.filePath);
    this.dirty = false;
  }

  close(): void {
    this.flush();
    this.db.close();
  }
}
