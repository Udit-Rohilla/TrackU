#!/usr/bin/env python3
"""Exercise the production USING/WITH CHECK policy expressions in SQLite.

This is a fallback policy-expression test, not a PostgreSQL RLS integration
test. It extracts expressions directly from SCHEMA.sql and the migration.
"""
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = (ROOT / "SCHEMA.sql").read_text()
MIGRATION = (ROOT / "migrations/2026-12-12-child-row-ownership.sql").read_text()
TABLES = ("task_tags", "subtasks", "time_logs", "recurring_history")


def balanced(text, start):
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "(": depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0: return text[start + 1:i]
    raise AssertionError("unclosed SQL expression")


def policies(text):
    found = {}
    for table in TABLES:
        m = re.search(r'CREATE POLICY "' + re.escape(table) + r': user owns rows".*?\bUSING\s*\(', text, re.S)
        assert m, f"missing {table} policy"
        using = balanced(text, m.end() - 1)
        checkm = re.search(r"\bWITH CHECK\s*\(", text[m.end():], re.S)
        assert checkm, f"missing {table} WITH CHECK"
        checkstart = m.end() + checkm.end() - 1
        found[table] = (using, balanced(text, checkstart))
    return found


def fixture():
    db = sqlite3.connect(":memory:")
    current_user = [None]
    db.create_function("auth_uid", 0, lambda: current_user[0])
    db.executescript("""
      CREATE TABLE tasks(id TEXT, user_id TEXT);
      CREATE TABLE tags(id TEXT, user_id TEXT);
      CREATE TABLE task_tags(id TEXT, task_id TEXT, tag_id TEXT);
      CREATE TABLE subtasks(id TEXT, task_id TEXT, user_id TEXT);
      CREATE TABLE time_logs(id TEXT, task_id TEXT, user_id TEXT);
      CREATE TABLE recurring_history(id TEXT, task_id TEXT, user_id TEXT);
      INSERT INTO tasks VALUES ('ta','A'),('tb','B');
      INSERT INTO tags VALUES ('ga','A'),('gb','B');
      INSERT INTO task_tags VALUES ('ja','ta','ga'),('jb','tb','gb'),('jbad','ta','gb');
      INSERT INTO subtasks VALUES ('sa','ta','A'),('sb','tb','B'),('sbad','ta','B');
      INSERT INTO time_logs VALUES ('la','ta','A'),('lb','tb','B'),('lbad','ta','B');
      INSERT INTO recurring_history VALUES ('ra','ta','A'),('rb','tb','B'),('rbad','ta','B');
    """)
    return db, current_user


def can(db, current_user, table, expr, rowid, owner):
    current_user[0] = owner
    # Predicate expressions use only auth.uid(), table names, and EXISTS.
    expr = expr.replace("auth.uid()", "auth_uid()")
    expr = expr.replace("public.", "")
    return db.execute(f"SELECT EXISTS(SELECT 1 FROM {table} WHERE id=? AND ({expr}))", (rowid,)).fetchone()[0] == 1


for source_name, source in (("SCHEMA.sql", SCHEMA), ("migration", MIGRATION)):
    rules = policies(source)
    db, current_user = fixture()
    for table, (using, check) in rules.items():
        good = {"task_tags":"ja", "subtasks":"sa", "time_logs":"la", "recurring_history":"ra"}[table]
        malformed = {"task_tags":"jbad", "subtasks":"sbad", "time_logs":"lbad", "recurring_history":"rbad"}[table]
        assert can(db, current_user, table, using, good, "A"), (source_name, table, "valid read/delete denied")
        assert can(db, current_user, table, check, good, "A"), (source_name, table, "valid insert/update denied")
        assert not can(db, current_user, table, using, good, "B"), (source_name, table, "cross-owner read/delete allowed")
        assert not can(db, current_user, table, check, good, "B"), (source_name, table, "cross-owner insert/update allowed")
        assert not can(db, current_user, table, using, malformed, "A"), (source_name, table, "mismatched child read/delete allowed")
        assert not can(db, current_user, table, check, malformed, "A"), (source_name, table, "mismatched child insert/update allowed")
        assert not can(db, current_user, table, using, malformed, "B")
        assert not can(db, current_user, table, check, malformed, "B")
        if table != "task_tags":
            # Prove the B-owned child attached to A's task would have passed
            # the former user_id-only policy, so the regression case is live.
            assert can(db, current_user, table, "auth.uid() = user_id", malformed, "B")
    print(f"{source_name}: all four policies passed valid CRUD and cross-owner/mismatch checks")

# Structural idempotence and parity checks: each policy is replaced by the
# migration, and the schema also drops it before create.
for table in TABLES:
    assert f'DROP POLICY IF EXISTS "{table}: user owns rows"' in SCHEMA
    assert f'DROP POLICY IF EXISTS "{table}: user owns rows"' in MIGRATION
print("policy replacement is rerunnable in both sources")

preflight = (ROOT / "migrations/2026-12-12-child-row-ownership-preflight.sql").read_text()
counts = db.execute(preflight.replace("public.", "")).fetchall()
assert len(counts) == 4 and all(count == 1 for _, count in counts)
print("preflight counted all four synthetic mismatches")
