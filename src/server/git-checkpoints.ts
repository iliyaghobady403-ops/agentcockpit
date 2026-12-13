import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, unlinkSync, existsSync, rmdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import type { Checkpoint, CheckpointFile } from "../core/types.js";

/**
 * Non-destructive Git time-travel.
 *
 * A checkpoint is a real commit object stored under refs/agentcockpit/checkpoints/<id>, built with a
 * throw-away GIT_INDEX_FILE (git add -A → write-tree → commit-tree → update-ref). It captures tracked AND
 * untracked (non-ignored) files while never touching your index, stash, HEAD or branches.
 */
export const REF_PREFIX = "refs/agentcockpit/checkpoints/";
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export class GitError extends Error {}

function run(cwd: string, args: string[], env: Record<string, string> = {}, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", args, {
      cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C", ...env },
    }, (err, stdout, stderr) => {
      if (err) reject(new GitError((stderr || err.message).toString().trim()));
      else resolve(stdout.toString());
    });
    if (input !== undefined) { child.stdin?.end(input); }
  });
}

const IDENT = {
  GIT_AUTHOR_NAME: "AgentCockpit", GIT_AUTHOR_EMAIL: "checkpoints@agentcockpit.local",
  GIT_COMMITTER_NAME: "AgentCockpit", GIT_COMMITTER_EMAIL: "checkpoints@agentcockpit.local",
};

export interface CreateOptions { label?: string; agent?: string; safety?: boolean }

export class GitCheckpoints {
  constructor(public readonly repo: string) {}

  async isRepo(): Promise<boolean> {
    try { return (await run(this.repo, ["rev-parse", "--is-inside-work-tree"])).trim() === "true"; } catch { return false; }
  }
  async root(): Promise<string> { return (await run(this.repo, ["rev-parse", "--show-toplevel"])).trim(); }
  async branch(): Promise<string | undefined> {
    try { return (await run(this.repo, ["symbolic-ref", "--short", "-q", "HEAD"])).trim() || undefined; } catch { return undefined; }
  }
  async head(): Promise<string | undefined> {
    try { return (await run(this.repo, ["rev-parse", "-q", "--verify", "HEAD^{commit}"])).trim() || undefined; } catch { return undefined; }
  }

  /** Snapshot the working tree into a tree object using a temporary index. Returns the tree sha. */
  async snapshotTree(): Promise<string> {
    const root = await this.root();
    const dir = mkdtempSync(join(tmpdir(), "agentcockpit-idx-"));
    const index = join(dir, "index");
    const env = { GIT_INDEX_FILE: index };
    try {
      const head = await this.head();
      if (head) await run(root, ["read-tree", head], env); // seed for speed (stat info), then refresh
      await run(root, ["add", "-A", "--", "."], env);
      return (await run(root, ["write-tree"], env)).trim();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async create(opts: CreateOptions = {}): Promise<Checkpoint> {
    if (!(await this.isRepo())) throw new GitError("Not a git repository: " + this.repo);
    const root = await this.root();
    const tree = await this.snapshotTree();
    const head = await this.head();
    const branch = await this.branch();
    const latest = (await this.listRefs())[0];
    const now = Date.now();
    const id = "cp-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 6);
    const meta = { id, label: opts.label?.trim() || "Checkpoint", agent: opts.agent || "manual", createdAt: now, head, branch, safety: !!opts.safety };
    const message = "agentcockpit: " + meta.label + "\n\n" + JSON.stringify(meta) + "\n";
    const parents = latest ? ["-p", latest.commit] : [];
    const commit = (await run(root, ["commit-tree", tree, ...parents, "-F", "-"], IDENT, message)).trim();
    await run(root, ["update-ref", REF_PREFIX + id, commit]);
    return (await this.get(id))!;
  }

  private async listRefs(): Promise<{ id: string; commit: string; date: number }[]> {
    const out = await run(this.repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(objectname)%09%(committerdate:unix)", REF_PREFIX]);
    return out.split("\n").filter(Boolean).map((l) => {
      const [ref, commit, date] = l.split("\t");
      return { id: ref.slice(REF_PREFIX.length), commit, date: Number(date) * 1000 };
    });
  }

  async get(id: string): Promise<Checkpoint | undefined> {
    if (!/^[\w.-]+$/.test(id)) throw new GitError("Invalid checkpoint id");
    let commit: string;
    try { commit = (await run(this.repo, ["rev-parse", "-q", "--verify", REF_PREFIX + id + "^{commit}"])).trim(); } catch { return undefined; }
    const raw = await run(this.repo, ["cat-file", "commit", commit]);
    const tree = /^tree ([0-9a-f]+)/m.exec(raw)![1];
    const parent = /^parent ([0-9a-f]+)/m.exec(raw)?.[1];
    const body = raw.slice(raw.indexOf("\n\n") + 2);
    let meta: any = {};
    const jsonLine = body.split("\n").find((l) => l.startsWith("{"));
    if (jsonLine) { try { meta = JSON.parse(jsonLine); } catch { /* ignore */ } }
    const base = parent ? (await run(this.repo, ["rev-parse", parent + "^{tree}"])).trim() : meta.head ? (await run(this.repo, ["rev-parse", meta.head + "^{tree}"]).catch(() => EMPTY_TREE)).trim() : EMPTY_TREE;
    const files = await this.diffFiles(base, tree);
    return {
      id, ref: REF_PREFIX + id, commit, tree, parent,
      label: meta.label ?? body.split("\n")[0].replace(/^agentcockpit: /, ""),
      agent: meta.agent ?? "manual", createdAt: meta.createdAt ?? 0, head: meta.head, branch: meta.branch,
      files, additions: files.reduce((a, f) => a + f.additions, 0), deletions: files.reduce((a, f) => a + f.deletions, 0), safety: !!meta.safety,
    };
  }

  async list(limit = 200): Promise<Checkpoint[]> {
    if (!(await this.isRepo())) return [];
    const refs = (await this.listRefs()).slice(0, limit);
    const out: Checkpoint[] = [];
    for (const r of refs) { const c = await this.get(r.id); if (c) out.push(c); }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  private async diffFiles(a: string, b: string): Promise<CheckpointFile[]> {
    const [numstat, names] = await Promise.all([
      run(this.repo, ["diff-tree", "-r", "--no-renames", "--numstat", a, b]),
      run(this.repo, ["diff-tree", "-r", "--no-renames", "--name-status", a, b]),
    ]);
    const status = new Map<string, string>();
    for (const l of names.split("\n").filter(Boolean)) { const [st, ...p] = l.split("\t"); status.set(p.join("\t"), st); }
    return numstat.split("\n").filter(Boolean).map((l) => {
      const [add, del, ...p] = l.split("\t");
      const path = p.join("\t");
      return { path, status: status.get(path) ?? "M", additions: add === "-" ? 0 : Number(add), deletions: del === "-" ? 0 : Number(del) };
    });
  }

  /** Unified diff. against="parent" (what this checkpoint changed) or "working" (checkpoint → current working tree). */
  async diff(id: string, against: "parent" | "working" = "parent", maxBytes = 400_000): Promise<{ diff: string; files: CheckpointFile[]; truncated: boolean }> {
    const cp = await this.get(id);
    if (!cp) throw new GitError("Unknown checkpoint " + id);
    let a: string, b: string;
    if (against === "working") { a = cp.tree; b = await this.snapshotTree(); }
    else { a = cp.parent ? (await run(this.repo, ["rev-parse", cp.parent + "^{tree}"])).trim() : cp.head ? (await run(this.repo, ["rev-parse", cp.head + "^{tree}"])).trim() : EMPTY_TREE; b = cp.tree; }
    const [diff, files] = await Promise.all([run(this.repo, ["diff", "--no-color", "--no-renames", "-U3", a, b]), this.diffFiles(a, b)]);
    const truncated = diff.length > maxBytes;
    return { diff: truncated ? diff.slice(0, maxBytes) + "\n… diff truncated …\n" : diff, files, truncated };
  }

  /**
   * Restore the working tree to exactly match checkpoint <id>. A "pre-rollback-safety" checkpoint is taken
   * first, so the rollback itself can always be undone. Ignored files are never touched; HEAD/branches/index
   * are left alone (your changes simply show up as working-tree modifications).
   */
  async rollback(id: string): Promise<{ restored: Checkpoint; safety: Checkpoint; changed: number; removed: string[] }> {
    const target = await this.get(id);
    if (!target) throw new GitError("Unknown checkpoint " + id);
    const root = await this.root();
    const safety = await this.create({ label: "pre-rollback-safety (before restoring " + id + ")", agent: "agentcockpit", safety: true });
    const dir = mkdtempSync(join(tmpdir(), "agentcockpit-rb-"));
    const env = { GIT_INDEX_FILE: join(dir, "index") };
    try {
      await run(root, ["read-tree", target.tree], env);
      await run(root, ["checkout-index", "-a", "-f"], env);
      const now = new Set((await run(root, ["ls-tree", "-r", "-z", "--name-only", safety.tree])).split("\0").filter(Boolean));
      const want = new Set((await run(root, ["ls-tree", "-r", "-z", "--name-only", target.tree])).split("\0").filter(Boolean));
      const removed: string[] = [];
      for (const p of now) {
        if (!want.has(p)) {
          const abs = join(root, p);
          try { unlinkSync(abs); removed.push(p); pruneEmptyDirs(dirname(abs), root); } catch { /* already gone */ }
        }
      }
      const changed = (await this.diffFiles(safety.tree, target.tree)).length;
      return { restored: target, safety, changed, removed };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async remove(id: string): Promise<void> {
    if (!/^[\w.-]+$/.test(id)) throw new GitError("Invalid checkpoint id");
    await run(this.repo, ["update-ref", "-d", REF_PREFIX + id]);
  }
}

function pruneEmptyDirs(dir: string, root: string) {
  let cur = dir;
  while (cur.startsWith(root) && cur !== root && existsSync(cur)) {
    try { if (readdirSync(cur).length) return; rmdirSync(cur); } catch { return; }
    cur = dirname(cur);
  }
}
