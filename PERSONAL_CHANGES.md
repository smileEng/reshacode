# Personal Fork — opencode

> Reference doc for managing this personal fork of [anomalyco/opencode](https://github.com/anomalyco/opencode).  
> Commit this file to `personal/main`. Do not touch upstream's `README.md`.

---

## Branch Structure

```
upstream/dev               ← never touch. mirrors anomalyco/opencode:dev
origin/dev                 ← your fork's mirror of upstream. keep in sync, no custom commits
origin/personal/main       ← YOUR stable baseline. all finished features land here
origin/personal/feat-*     ← individual feature branches, branch off personal/main
```

### Why this structure

- `dev` stays pristine so rebasing against upstream is always clean
- `personal/main` is what you build and run locally
- Feature branches keep work-in-progress isolated; you can abandon or rework them without touching your stable baseline
- Every new customization follows the same pattern, no exceptions

---

## Remotes

```bash
# Verify on any machine
git remote -v

# Expected output:
# origin    git@github.com:YOUR_USERNAME/opencode.git (fetch)
# origin    git@github.com:YOUR_USERNAME/opencode.git (push)
# upstream  https://github.com/anomalyco/opencode.git (fetch)
# upstream  https://github.com/anomalyco/opencode.git (push)
```

If `upstream` is missing:
```bash
git remote add upstream https://github.com/anomalyco/opencode.git
```

---

## Day-to-Day Workflows

### Starting a new feature

Always branch from `personal/main`, not `dev`:

```bash
git checkout personal/main
git checkout -b personal/feat-your-feature-name
```

Work, commit, push:

```bash
git add .
git commit -m "feat: describe what this does and why"
git push origin personal/feat-your-feature-name
```

When ready to integrate:

```bash
git checkout personal/main
git merge personal/feat-your-feature-name
git push origin personal/main
```

---

### Syncing with upstream

Do this regularly — opencode ships fast. Weekly is a good cadence.

```bash
# Step 1: fetch all upstream changes (safe, read-only)
git fetch upstream

# Step 2: quick sanity check — what did they ship?
git log upstream/dev --oneline -15

# Step 3: update your local dev mirror
git checkout dev
git merge upstream/dev        # fast-forward only; if not, something is wrong
git push origin dev

# Step 4: rebase personal/main on top of fresh dev
git checkout personal/main
git rebase dev

# Step 5: force-push personal/main (rebase rewrites history)
git push origin personal/main --force-with-lease

# Step 6: rebase any active feature branches too
git checkout personal/feat-something
git rebase personal/main
git push origin personal/feat-something --force-with-lease
```

> **Why `--force-with-lease` and not `--force`?**  
> `--force-with-lease` will refuse if someone else (or another machine) pushed to the branch since you last fetched. Safer default when force-pushing.

---

## Handling Merge Conflicts

Conflicts happen during `git rebase`. Git will pause and tell you which files conflict.

### The rebase conflict loop

```bash
# During a rebase, if conflict occurs:
# 1. Git pauses and shows you which files are conflicted
git status     # shows "both modified: path/to/file.ts"

# 2. Open the conflicted file — look for conflict markers:
#    <<<<<<< HEAD            (your version)
#    your code
#    =======
#    upstream's code
#    >>>>>>> abc1234 (upstream commit message)

# 3. Manually resolve — blend your change with theirs
#    Delete ALL three marker lines when done

# 4. Stage the resolved file
git add packages/opencode/src/tool/plan.ts

# 5. Continue the rebase
git rebase --continue

# If you want to bail out entirely and undo the rebase:
git rebase --abort
```

### Conflict patterns specific to this fork

Since most customizations touch `plan.ts`, conflicts almost always fall into one of two shapes:

**Pattern A — upstream added new fields or logic around your insertion point**

Your branch check sits between the `Question.ask` call and `getLastModel`. If upstream adds something in that same block, you'll see a conflict there. Resolution: keep both — your branch check first, then their new addition.

**Pattern B — upstream refactored the file structure significantly**

Check what changed before rebasing:

```bash
git diff dev..upstream/dev -- packages/opencode/src/tool/plan.ts
```

If the function signature or surrounding logic changed substantially, understand their new structure first, then manually re-apply your insertion in the right place.

### Pre-rebase habit

Before every sync with upstream, do a quick read of what changed in the files you've touched:

```bash
git fetch upstream
git diff dev..upstream/dev -- packages/opencode/src/tool/plan.ts
```

If the diff is small and doesn't touch your insertion zone, the rebase will be conflict-free.

---

## Viewing Your Changes at Any Time

```bash
# All commits you've added on top of upstream
git log upstream/dev..personal/main --oneline

# Full diff — everything you've changed vs upstream
git diff upstream/dev...personal/main

# Just the list of files you've touched
git diff upstream/dev...personal/main --name-only
```

---

## Building the Fork

opencode uses Bun as its runtime and package manager.

```bash
# From repo root
bun install
cd packages/opencode
bun run build --single
```

The built binary lands in `packages/opencode/dist/`. Check the exact filename:

```bash
ls packages/opencode/dist/
# e.g. opencode-macos-arm64
```

---

## Running Without Affecting Your Installed opencode

### Option A — Run by explicit path (safest during development)

```bash
/path/to/your/fork/packages/opencode/dist/opencode-macos-arm64
```

### Option B — Shell alias for convenience

Add to your `~/.zshrc`:

```bash
alias opencode-dev="/path/to/your/fork/packages/opencode/dist/opencode-macos-arm64"
```

Then `opencode` = stable installed version, `opencode-dev` = your fork.

### Option C — Replace your installed binary (when confident)

```bash
# Find where your current opencode lives
which opencode

# Replace it
cp packages/opencode/dist/opencode-macos-arm64 $(which opencode)
```

Or if installed via Homebrew:

```bash
brew unlink opencode
ln -sf /path/to/fork/dist/opencode-macos-arm64 /usr/local/bin/opencode
```

---

## Custom Changes Index

Track every deliberate customization here. Update this section whenever you add, modify, or remove something.

---

### `feat: branch check before plan_exit handoff`

**Branch:** `personal/feat-ai-branch-check`  
**Merged into:** `personal/main`  
**File:** `packages/opencode/src/tool/plan.ts`  
**Function:** `PlanExitTool.execute()`  
**Insertion point:** Between `Question.ask` (user confirms build) and `getLastModel()`

**What it does:**  
Before switching to the build agent, checks whether the current git working branch ends with `/ai`. If not, prompts the user via `Question.ask` to create and switch to `{currentBranch}/ai`. If the user confirms, runs `git checkout -b {branch}/ai`.

**Why:**  
Ensures all AI-generated code changes land on a dedicated `/ai` sub-branch, keeping AI work isolated and easy to review or discard without polluting the parent branch.

**Watch out for during rebase:**  
If upstream modifies the block between `Question.ask` and `getLastModel` in `PlanExitTool.execute()`, this will conflict. Resolution: keep the branch check immediately after the user answers "Yes", before any model or session logic runs.

---

<!-- Add new entries above this line using the same format -->

---

## Commit Message Convention

Use conventional commits so git log is readable as a changelog:

```
feat: short description of what and why
fix: what was broken and how it's fixed
chore: dependency bump, config tweak (no behavior change)
refactor: restructured without behavior change
```

---

## Quick Reference Card

| Task | Command |
|------|---------|
| New feature | `git checkout personal/main && git checkout -b personal/feat-name` |
| Finish feature | `git checkout personal/main && git merge personal/feat-name` |
| Sync upstream | `git fetch upstream && git checkout dev && git merge upstream/dev && git checkout personal/main && git rebase dev` |
| See my changes | `git diff upstream/dev...personal/main --name-only` |
| Check conflict file | `git diff dev..upstream/dev -- path/to/file.ts` |
| Bail out of rebase | `git rebase --abort` |
| Build | `cd packages/opencode && bun run build` |
| Run fork | `./packages/opencode/dist/opencode-macos-arm64` |
