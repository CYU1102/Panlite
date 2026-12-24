import type Database from 'better-sqlite3'
import log from 'electron-log'
import { initializeCatalogSchema } from './catalog-store'
import { initializeTransferPlanSchema } from './transfer-plan-store'
import { initializeTaskSchedulingSchema } from './task-scheduling-store'
import { initializeAiProcessingCoverageSchema } from './ai/processing-coverage-store'
import { initializeStorageAnalysisSchema } from './storage-analysis-store'
import { initializeAiWorkflowSchema } from './ai/document-workflow-store'
import { initializeFileBackupSchema } from './file-backup-store'
import { initializeAutomationRuleSchema } from './automation-rule-store'

/** 数据库迁移系统 */
interface MigrationSeeds {
  seedDefaultTgChannels: () => void
  seedDefaultKkSources: () => void
  seedDefaultCrawlerSources: () => void
  seedCuratedSearchSources: () => void
}

interface Migration {
  id: string
  description: string
  up: (db: Database.Database, seeds: MigrationSeeds) => void
}

const migrations: Migration[] = [
  {
    id: '001_add_logs_columns',
    description: 'Add account_id and task_id to logs table',
    up: (db) => {
      const columns = db.prepare('PRAGMA table_info(logs)').all() as { name: string }[]
      const colNames = new Set(columns.map((c) => c.name))
      if (!colNames.has('account_id')) {
        db.exec('ALTER TABLE logs ADD COLUMN account_id TEXT')
      }
      if (!colNames.has('task_id')) {
        db.exec('ALTER TABLE logs ADD COLUMN task_id TEXT')
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_logs_task ON logs(task_id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_logs_account ON logs(account_id)')
    },
  },
  {
    id: '002_add_tg_channels_and_crawler_sources',
    description: 'Add tg_channels and crawler_sources tables for local search',
    up: (db, seeds) => {
      // 创建TG频道表
      db.exec(`
        CREATE TABLE IF NOT EXISTS tg_channels (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          channel TEXT NOT NULL,
          platform TEXT NOT NULL,
          max_count INTEGER DEFAULT 20,
          weight INTEGER DEFAULT 0,
          status INTEGER DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)

      // 创建爬虫源表（与xinyue-search的qf_api_list表结构对应）
      db.exec(`
        CREATE TABLE IF NOT EXISTS crawler_sources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          url TEXT NOT NULL,
          platform TEXT NOT NULL,
          max_count INTEGER DEFAULT 20,
          weight INTEGER DEFAULT 0,
          status INTEGER DEFAULT 1,

          -- 与xinyue-search的html_item, html_title, html_url, html_url2对应
          -- 格式: "tag+class" (如 "div+resource-item" 或 "h3+title")
          html_item TEXT NOT NULL DEFAULT 'div+',
          html_title TEXT NOT NULL DEFAULT 'h3+',
          html_url TEXT NOT NULL DEFAULT 'a+',
          html_url2 TEXT NOT NULL DEFAULT 'div+',

          -- 与xinyue-search的html_type对应
          -- 0: 从列表页直接提取链接
          -- 1: 需要进入详情页提取链接
          html_type INTEGER DEFAULT 0,

          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)

      // 创建KK搜索源表
      db.exec(`
        CREATE TABLE IF NOT EXISTS kk_sources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          platform TEXT NOT NULL,
          api_type INTEGER DEFAULT 0,
          max_count INTEGER DEFAULT 20,
          weight INTEGER DEFAULT 0,
          status INTEGER DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)

      // 创建索引
      db.exec('CREATE INDEX IF NOT EXISTS idx_tg_channels_status ON tg_channels(status)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_tg_channels_platform ON tg_channels(platform)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_crawler_sources_status ON crawler_sources(status)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_crawler_sources_platform ON crawler_sources(platform)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_kk_sources_status ON kk_sources(status)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_kk_sources_platform ON kk_sources(platform)')

      // 预置默认TG频道
      seeds.seedDefaultTgChannels()

      // 预置默认KK搜索源
      seeds.seedDefaultKkSources()

      // 预置默认网页爬虫源
      seeds.seedDefaultCrawlerSources()

      log.info('Migration 002: Added tg_channels, crawler_sources, and kk_sources tables')
    },
  },
  {
    id: '003_replace_search_sources_with_curated_sites',
    description: 'Replace legacy search sources with the curated built-in resource catalog',
    up: (db, seeds) => {
      const columns = db.prepare('PRAGMA table_info(search_sources)').all() as { name: string }[]
      const names = new Set(columns.map((column) => column.name))
      if (!names.has('category')) db.exec("ALTER TABLE search_sources ADD COLUMN category TEXT NOT NULL DEFAULT '网盘搜索'")
      if (!names.has('risk_level')) db.exec("ALTER TABLE search_sources ADD COLUMN risk_level TEXT NOT NULL DEFAULT 'medium'")
      if (!names.has('capabilities')) db.exec("ALTER TABLE search_sources ADD COLUMN capabilities TEXT NOT NULL DEFAULT '[]'")
      db.exec('DELETE FROM search_sources')
      seeds.seedCuratedSearchSources()
      log.info('Migration 003: Replaced legacy search sources with curated sites')
    },
  },
  {
    id: '004_add_ai_workspace_tables',
    description: 'Add independent AI workspace documents and tasks',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS share_subscriptions (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          platform TEXT NOT NULL,
          url TEXT NOT NULL,
          password TEXT,
          title TEXT,
          target_dir_id TEXT NOT NULL,
          target_dir_path TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          last_signature TEXT,
          seen_file_ids TEXT,
          last_error TEXT,
          last_checked_at INTEGER,
          last_synced_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_documents (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'local',
          source_account_id TEXT,
          source_file_id TEXT,
          source_path TEXT,
          extension TEXT NOT NULL DEFAULT '',
          mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          size INTEGER NOT NULL DEFAULT 0,
          sha256 TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'queued',
          content_preview TEXT,
          error_message TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_documents_status ON ai_documents(status);
        CREATE INDEX IF NOT EXISTS idx_ai_documents_hash ON ai_documents(sha256);

        CREATE TABLE IF NOT EXISTS ai_tasks (
          id TEXT PRIMARY KEY,
          task_type TEXT NOT NULL,
          title TEXT NOT NULL,
          document_id TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          progress INTEGER NOT NULL DEFAULT 0,
          message TEXT,
          error_message TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          finished_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status);
        CREATE INDEX IF NOT EXISTS idx_ai_tasks_created ON ai_tasks(created_at);
      `)
    },
  },
  {
    id: '005_add_ai_document_chunks',
    description: 'Add local chunks for independent AI document retrieval',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_document_chunks (
          id TEXT PRIMARY KEY,
          document_id TEXT NOT NULL,
          chunk_index INTEGER NOT NULL,
          page_number INTEGER,
          section TEXT,
          content TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (document_id) REFERENCES ai_documents(id) ON DELETE CASCADE
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_chunks_document_index
          ON ai_document_chunks(document_id, chunk_index);
        CREATE INDEX IF NOT EXISTS idx_ai_chunks_document
          ON ai_document_chunks(document_id);

        INSERT OR IGNORE INTO ai_document_chunks
          (id, document_id, chunk_index, page_number, section, content, created_at)
        SELECT 'legacy-' || id, id, 0, NULL, '已导入内容', content_preview, created_at
        FROM ai_documents
        WHERE status = 'ready' AND content_preview IS NOT NULL AND length(trim(content_preview)) > 0;
      `)
    },
  },
  {
    id: '006_add_ai_conversations',
    description: 'Add persistent AI conversations and messages',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_conversations (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          document_ids TEXT NOT NULL DEFAULT '[]',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_conversations_updated
          ON ai_conversations(updated_at DESC);

        CREATE TABLE IF NOT EXISTS ai_conversation_messages (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL,
          message_index INTEGER NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
          content TEXT NOT NULL,
          citations TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_ai_conversation_messages_order
          ON ai_conversation_messages(conversation_id, message_index);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_conversation_messages_unique_index
          ON ai_conversation_messages(conversation_id, message_index);
      `)
    },
  },
  {
    id: '007_add_ai_chunk_embeddings',
    description: 'Add optional semantic vectors for hybrid AI document retrieval',
    up: (db) => {
      db.exec('ALTER TABLE ai_document_chunks ADD COLUMN embedding TEXT')
    },
  },
  {
    id: '008_add_task_execution_token',
    description: 'Add an execution token to task rows so stale workers cannot update a newer attempt',
    up: (db) => {
      const columns = db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]
      const names = new Set(columns.map((column) => column.name))
      if (!names.has('execution_token')) {
        // Nullable by design: rows created by older versions and terminal rows
        // do not have an active worker until they are claimed again.
        db.exec('ALTER TABLE tasks ADD COLUMN execution_token TEXT')
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_execution_token ON tasks(execution_token)')
    },
  },
  {
    id: '009_add_task_operations',
    description: 'Persist remote operation keys and results across task attempts',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS task_operations (
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          operation_key TEXT NOT NULL,
          execution_token TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('prepared', 'started', 'succeeded')),
          result_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (task_id, operation_key)
        )
      `)
    },
  },
  {
    id: '010_repair_share_subscriptions_table',
    description: 'Create the share subscription table for databases that already applied migration 004',
    up: (db) => {
      // share_subscriptions was originally added to migration 004 after that
      // migration had already shipped. Existing profiles therefore recorded
      // 004 as applied without ever creating this table. Keep the repair in a
      // new migration so both old and fresh profiles converge on one schema.
      db.exec(`
        CREATE TABLE IF NOT EXISTS share_subscriptions (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          platform TEXT NOT NULL,
          url TEXT NOT NULL,
          password TEXT,
          title TEXT,
          target_dir_id TEXT NOT NULL,
          target_dir_path TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          last_signature TEXT,
          seen_file_ids TEXT,
          last_error TEXT,
          last_checked_at INTEGER,
          last_synced_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_share_subscriptions_account
          ON share_subscriptions(account_id);
        CREATE INDEX IF NOT EXISTS idx_share_subscriptions_status
          ON share_subscriptions(status);
      `)
    },
  },
  {
    id: '011_add_personal_file_catalog',
    description: 'Add local file catalog, resumable scans, labels and virtual collections',
    up: (db) => {
      initializeCatalogSchema(db)
      db.exec(`
        CREATE TRIGGER catalog_account_deleted AFTER DELETE ON accounts BEGIN
          DELETE FROM catalog_accounts WHERE id = OLD.id;
        END;
        CREATE TRIGGER catalog_account_platform_changed AFTER UPDATE OF platform ON accounts
        WHEN OLD.platform <> NEW.platform BEGIN
          DELETE FROM catalog_accounts WHERE id = OLD.id;
        END;
      `)
    },
  },
  {
    id: '012_add_saved_transfer_plans',
    description: 'Persist versioned migration plans, preview evidence and per-file results',
    up: (db) => { initializeTransferPlanSchema(db) },
  },
  {
    id: '013_add_versioned_file_backups',
    description: 'Persist content-addressed file versions, restore previews and retention journals',
    up: (db) => { initializeFileBackupSchema(db) },
  },
  {
    id: '015_add_automation_rules',
    description: 'Persist versioned automation rules, trigger receipts and original task provenance',
    up: (db) => { initializeAutomationRuleSchema(db) },
  },
  {
    id: '020_add_storage_analysis',
    description: 'Persist explicit content evidence and storage organization plans',
    up: (db) => { initializeStorageAnalysisSchema(db) },
  },
  {
    id: '021_add_task_scheduling',
    description: 'Persist task priority and admission windows separately from execution checkpoints',
    up: (db) => { initializeTaskSchedulingSchema(db) },
  },
  {
    id: '022_add_ai_source_coverage_and_timing',
    description: 'Preserve media citation timestamps and distinguish parsed-text coverage from source completeness',
    up: (db) => { initializeAiProcessingCoverageSchema(db) },
  },
  {
    id: '023_add_complete_document_workflows',
    description: 'Persist complete document processing batches, structured results and extraction templates',
    up: (db) => { initializeAiWorkflowSchema(db) },
  },
  {
    id: '024_stage_catalog_directory_metadata',
    description: 'Stage catalog metadata until the complete directory can be committed',
    up: (db) => { initializeCatalogSchema(db) },
  },
  // 添加更多迁移...
]

export function getSupportedDatabaseMigrations(): readonly string[] { return migrations.map(migration => migration.id) }

export function runMigrations(db: Database.Database, seeds: MigrationSeeds): void {
  // 创建迁移记录表
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id TEXT PRIMARY KEY,
      description TEXT,
      applied_at INTEGER NOT NULL
    )
  `)

  const applied = new Set(
    (db.prepare('SELECT id FROM _migrations').all() as { id: string }[]).map((r) => r.id),
  )

  for (const migration of migrations) {
    if (applied.has(migration.id)) continue
    try {
      log.info(`DB migration: applying ${migration.id} - ${migration.description}`)
      db.transaction(() => {
        migration.up(db, seeds)
        db.prepare('INSERT INTO _migrations (id, description, applied_at) VALUES (?, ?, ?)').run(
          migration.id, migration.description, Date.now(),
        )
      })()
      log.info(`DB migration: applied ${migration.id}`)
    } catch (err) {
      log.error(`DB migration failed: ${migration.id}`, err)
      throw new Error(`Database migration ${migration.id} failed: ${String(err)}`)
    }
  }
}
