import crypto from 'crypto';
import type { PlaybackScript } from '@shared/models/playback-script';
import type { LocalDatabase } from '../database';

interface ScriptRow {
  id: string;
  name: string;
  description: string;
  item_type: 'word' | 'chunk';
  is_builtin: number;
  steps_json: string;
  created_at: number;
  updated_at: number;
}

function rowToScript(row: ScriptRow): PlaybackScript {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    itemType: row.item_type,
    isBuiltin: Boolean(row.is_builtin),
    steps: JSON.parse(row.steps_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ScriptRepository {
  constructor(private db: LocalDatabase) {}

  list(): PlaybackScript[] {
    const rows = this.db.all<ScriptRow>(
      'SELECT * FROM playback_scripts ORDER BY is_builtin DESC, created_at ASC',
    );
    return rows.map(rowToScript);
  }

  get(id: string): PlaybackScript | null {
    const row = this.db.get<ScriptRow>('SELECT * FROM playback_scripts WHERE id = ?', [id]);
    return row ? rowToScript(row) : null;
  }

  save(input: Omit<PlaybackScript, 'createdAt' | 'updatedAt'>): PlaybackScript {
    const now = Date.now();
    const existing = input.id ? this.get(input.id) : null;
    const id = existing ? existing.id : input.id || `script-${crypto.randomUUID().slice(0, 8)}`;

    if (existing) {
      this.db.run(
        `UPDATE playback_scripts
         SET name = ?, description = ?, item_type = ?, steps_json = ?, updated_at = ?
         WHERE id = ?`,
        [
          input.name.trim(),
          input.description.trim(),
          input.itemType,
          JSON.stringify(input.steps),
          now,
          id,
        ],
      );
    } else {
      this.db.run(
        `INSERT INTO playback_scripts (id, name, description, item_type, is_builtin, steps_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.name.trim(),
          input.description.trim(),
          input.itemType,
          input.isBuiltin ? 1 : 0,
          JSON.stringify(input.steps),
          now,
          now,
        ],
      );
    }

    return this.get(id)!;
  }

  clone(sourceId: string, newName?: string): PlaybackScript {
    const source = this.get(sourceId);
    if (!source) throw new Error(`Script not found: ${sourceId}`);
    return this.save({
      id: `script-${crypto.randomUUID().slice(0, 8)}`,
      name: newName?.trim() || `${source.name}（副本）`,
      description: source.description,
      itemType: source.itemType,
      isBuiltin: false,
      steps: source.steps.map((s) => ({ ...s, id: `${s.id}-${crypto.randomUUID().slice(0, 4)}` })),
    });
  }

  delete(id: string): void {
    const existing = this.get(id);
    if (!existing) return;
    if (existing.isBuiltin) {
      throw new Error('内置播报模板不可删除，你可以复制后自定义修改');
    }
    this.db.run('DELETE FROM playback_scripts WHERE id = ?', [id]);
  }
}
