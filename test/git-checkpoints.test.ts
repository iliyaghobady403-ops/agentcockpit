import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { GitCheckpoints, REF_PREFIX } from "../src/server/git-checkpoints.ts";
import { git, initRepo, write } from "./helpers.ts";

test("checkpoint captures tracked + untracked files without touching index, stash or HEAD", async () => {
  const repo = initRepo();
  const g = new GitCheckpoints(repo);
  const headBefore = git(repo, "rev-parse", "HEAD").trim();
  write(repo, "src/app.ts", "export const answer = 43;\n");      // tracked modification
  write(repo, "src/new-module.ts", "export const fresh = true;\n"); // untracked file
  write(repo, ".env", "SECRET=1\n");                               // ignored — must NOT be captured
  git(repo, "add", "src/app.ts");                                  // user has something staged
  const stagedBefore = git(repo, "diff", "--cached", "--name-only");

  const cp = await g.create({ label: "before agent", agent: "test" });
  assert.match(cp.id, /^cp-/);
  assert.equal(cp.label, "before agent");
  assert.equal(cp.agent, "test");
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), headBefore, "HEAD unchanged");
  assert.equal(git(repo, "diff", "--cached", "--name-only"), stagedBefore, "real index unchanged");
  assert.equal(git(repo, "stash", "list").trim(), "", "stash untouched");
  assert.match(git(repo, "for-each-ref", REF_PREFIX), new RegExp(cp.id));
  const files = git(repo, "ls-tree", "-r", "--name-only", cp.tree).split("\n");
  assert.ok(files.includes("src/new-module.ts"), "untracked file captured");
  assert.ok(files.includes("src/app.ts"));
  assert.ok(!files.includes(".env"), "ignored file excluded");
  const changed = cp.files.map((f) => f.path).sort();
  assert.deepEqual(changed, ["src/app.ts", "src/new-module.ts"]);
  assert.equal(cp.additions, 2);
  assert.equal(cp.deletions, 1);
});

test("list, diff against parent and working tree", async () => {
  const repo = initRepo();
  const g = new GitCheckpoints(repo);
  const a = await g.create({ label: "A" });
  write(repo, "src/app.ts", "export const answer = 7;\nexport const extra = 1;\n");
  const b = await g.create({ label: "B" });
  const list = await g.list();
  assert.deepEqual(list.map((c) => c.label), ["B", "A"]);
  assert.equal(b.parent, a.commit, "checkpoints form a chain");
  const d = await g.diff(b.id, "parent");
  assert.match(d.diff, /-export const answer = 42;/);
  assert.match(d.diff, /\+export const answer = 7;/);
  assert.match(d.diff, /\+export const extra = 1;/);
  write(repo, "src/app.ts", "corrupted by agent\n");
  const w = await g.diff(b.id, "working");
  assert.match(w.diff, /\+corrupted by agent/);
  assert.equal(w.files[0].path, "src/app.ts");
});

test("rollback restores exact tree, removes new files and saves a safety checkpoint first", async () => {
  const repo = initRepo();
  const g = new GitCheckpoints(repo);
  write(repo, "notes/todo.md", "- ship it\n");
  const good = await g.create({ label: "known good" });
  // agent goes wild
  write(repo, "src/app.ts", "BROKEN\n");
  unlinkSync(join(repo, "notes/todo.md"));
  write(repo, "src/garbage/tmp.ts", "junk\n");
  write(repo, ".env", "KEEP=me\n");
  const r = await g.rollback(good.id);
  assert.equal(readFileSync(join(repo, "src/app.ts"), "utf8"), "export const answer = 42;\n");
  assert.equal(readFileSync(join(repo, "notes/todo.md"), "utf8"), "- ship it\n");
  assert.ok(!existsSync(join(repo, "src/garbage/tmp.ts")), "file created after checkpoint removed");
  assert.ok(!existsSync(join(repo, "src/garbage")), "empty dir pruned");
  assert.equal(readFileSync(join(repo, ".env"), "utf8"), "KEEP=me\n", "ignored files untouched");
  assert.ok(r.removed.includes("src/garbage/tmp.ts"));
  assert.ok(r.safety.safety, "safety flag");
  assert.match(r.safety.label, /pre-rollback-safety/);
  // the safety checkpoint holds the broken state, so the rollback is undoable
  assert.equal(git(repo, "show", r.safety.commit + ":src/app.ts"), "BROKEN\n");
  const undo = await g.rollback(r.safety.id);
  assert.equal(readFileSync(join(repo, "src/app.ts"), "utf8"), "BROKEN\n");
  assert.ok(existsSync(join(repo, "src/garbage/tmp.ts")));
  assert.ok(undo.safety.id !== r.safety.id);
  assert.equal((await g.list()).length, 3); // known good + 2 safety snapshots
});

test("works in a repo with no commits and rejects bad ids", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const repo = mkdtempSync(join(tmpdir(), "ac-empty-"));
  git(repo, "init", "-q");
  write(repo, "a.txt", "hello\n");
  const g = new GitCheckpoints(repo);
  const cp = await g.create({ label: "first" });
  assert.equal(cp.files.length, 1);
  write(repo, "a.txt", "changed\n");
  await g.rollback(cp.id);
  assert.equal(readFileSync(join(repo, "a.txt"), "utf8"), "hello\n");
  await assert.rejects(() => g.get("../../etc"), /Invalid checkpoint id/);
  await assert.rejects(() => g.rollback("cp-does-not-exist"), /Unknown checkpoint/);
  const notRepo = mkdtempSync(join(tmpdir(), "ac-norepo-"));
  await assert.rejects(() => new GitCheckpoints(notRepo).create(), /Not a git repository/);
  assert.deepEqual(await new GitCheckpoints(notRepo).list(), []);
});
