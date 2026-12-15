import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { templates } from "../../packages/research/strategy.ts";
export function openStore(file = "data/research.sqlite") {
  if (file !== ":memory:") mkdirSync("data", { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,body TEXT NOT NULL,PRIMARY KEY(kind,id));
 CREATE TABLE IF NOT EXISTS signals(day TEXT,strategy TEXT,version INTEGER,code TEXT,body TEXT,PRIMARY KEY(day,strategy,version,code));`);
  const parse = (row) => (row ? JSON.parse(row.body) : null);
  const put = (kind, id, data) =>
    db
      .prepare("INSERT OR REPLACE INTO records VALUES(?,?,?)")
      .run(kind, id, JSON.stringify(data));
  const get = (kind, id) =>
    parse(
      db
        .prepare("SELECT body FROM records WHERE kind=? AND id=?")
        .get(kind, id),
    );
  const list = (kind, limit = 100) =>
    db
      .prepare("SELECT body FROM records WHERE kind=? ORDER BY id DESC LIMIT ?")
      .all(kind, limit)
      .map(parse);
  const signal = db.prepare("INSERT OR IGNORE INTO signals VALUES(?,?,?,?,?)");
  function save(s) {
    return signal.run(s.day, s.strategy, s.version, s.code, JSON.stringify(s))
      .changes;
  }
  function signals(day = "", strategy = "", code = "") {
    return db
      .prepare(
        "SELECT body FROM signals WHERE (?='' OR day=?) AND (?='' OR strategy=?) AND (?='' OR code=?) ORDER BY rowid DESC LIMIT 300",
      )
      .all(day, day, strategy, strategy, code, code)
      .map(parse);
  }
  function version(s) {
    db.exec("BEGIN IMMEDIATE");
    try {
      put("strategy", s.id, s);
      put("versions/" + s.id, String(s.version).padStart(8, "0"), s);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  for (const s of templates) if (!get("strategy", s.id)) version(s);
  return { db, get, put, list, save, signals, version };
}
