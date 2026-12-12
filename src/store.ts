import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { requireThat } from "./model.ts";

type Row = Record<string, unknown>;
const migrations = [
  `CREATE TABLE binding (
    id TEXT PRIMARY KEY, conversation TEXT, enabled INTEGER NOT NULL, value TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX active_desk ON binding(conversation) WHERE enabled = 1 AND conversation IS NOT NULL;
  CREATE TABLE case_record (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES binding(id), value TEXT NOT NULL
  ) STRICT;
  CREATE INDEX case_owner ON case_record(owner, id);
  CREATE TABLE intake (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE intent (
    source TEXT NOT NULL, intent TEXT NOT NULL, case_id TEXT NOT NULL REFERENCES case_record(id),
    PRIMARY KEY(source, intent)
  ) STRICT;
  CREATE INDEX intent_case ON intent(case_id);
  CREATE TABLE task (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES case_record(id),
    assignee TEXT NOT NULL REFERENCES binding(id), value TEXT NOT NULL
  ) STRICT;
  CREATE INDEX task_case ON task(case_id);
  CREATE INDEX task_assignee ON task(assignee, id);
  CREATE TABLE evidence (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES case_record(id), value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE audit (id TEXT PRIMARY KEY, subject TEXT NOT NULL, value TEXT NOT NULL) STRICT;
  CREATE INDEX audit_subject ON audit(subject);
  CREATE TABLE notice (
    id TEXT PRIMARY KEY, recipient TEXT NOT NULL REFERENCES binding(id),
    available_at TEXT NOT NULL, value TEXT NOT NULL
  ) STRICT;
  CREATE INDEX notice_recipient ON notice(recipient, available_at, id);
  CREATE TABLE receipt (
    principal TEXT NOT NULL, generation INTEGER NOT NULL, key TEXT NOT NULL,
    digest TEXT NOT NULL, result TEXT NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY(principal, generation, key)
  ) STRICT;
  CREATE TABLE health (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`,
  `CREATE TABLE case_event (
    case_id TEXT NOT NULL REFERENCES case_record(id),
    event_id TEXT NOT NULL REFERENCES intake(id), intent TEXT NOT NULL,
    PRIMARY KEY(case_id, event_id, intent)
  ) STRICT;
  INSERT OR IGNORE INTO case_event
    SELECT a.subject, json_extract(a.value, '$.evidenceRefs[0]'),
      CASE WHEN json_extract(a.value, '$.action')='open' THEN json_extract(c.value, '$.intent') ELSE '' END
    FROM audit a JOIN case_record c ON c.id=a.subject
    WHERE json_extract(a.value, '$.action') IN ('open','link_event');
  CREATE TABLE event_head (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE fact (
    id TEXT PRIMARY KEY, agency TEXT NOT NULL, value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE draft (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES case_record(id),
    fact_id TEXT NOT NULL REFERENCES fact(id), value TEXT NOT NULL
  ) STRICT;
  CREATE INDEX draft_fact ON draft(fact_id);
  CREATE TABLE adapter_health (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`,
  `CREATE TABLE signal (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES case_record(id), issue_id TEXT REFERENCES issue(id), value TEXT NOT NULL
  ) STRICT;
  CREATE INDEX signal_case ON signal(case_id);
  CREATE INDEX signal_issue ON signal(issue_id);
  CREATE TABLE issue (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE issue_history (
    issue_id TEXT NOT NULL REFERENCES issue(id), at TEXT NOT NULL, value TEXT NOT NULL
  ) STRICT;
  CREATE INDEX issue_history_by_day ON issue_history(at, issue_id);
  CREATE TABLE rule (
    id TEXT PRIMARY KEY, topic TEXT NOT NULL, scope TEXT NOT NULL, version INTEGER NOT NULL, value TEXT NOT NULL,
    UNIQUE(topic, scope, version)
  ) STRICT;
  CREATE UNIQUE INDEX rule_active ON rule(topic, scope) WHERE json_extract(value, '$.state')='active';`,
];

export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path, { timeout: 5000 });
    try {
      this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON");
      this.write(() => {
        const version = Number(this.one("PRAGMA user_version")?.user_version);
        requireThat(version <= migrations.length, "unsupported_schema");
        for (let i = version; i < migrations.length; i++) {
          this.db.exec(migrations[i]);
          this.db.exec(`PRAGMA user_version = ${i + 1}`);
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close() { this.db.close(); }
  run(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).run(...args); }
  one(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...args);
  }
  records<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...args).map(row => JSON.parse(String(row.value)) as T);
  }
  record<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    const row = this.one(sql, ...args);
    return row && JSON.parse(String(row.value)) as T;
  }
  write<T>(action: () => T): T { return this.transaction("BEGIN IMMEDIATE", action); }
  read<T>(action: () => T): T { return this.transaction("BEGIN", action); }
  private transaction<T>(begin: string, action: () => T): T {
    this.db.exec(begin);
    try {
      const result = action();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
