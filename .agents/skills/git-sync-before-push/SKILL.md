---
name: git-sync-before-push
description: Standing rule for every repository session - pull the latest origin main before starting work, and immediately before every push fetch origin, check for new commits, and rebase onto the latest main. If the rebase conflicts, resolve it locally and re-run the build/tests before pushing, so branches stay fast-forwardable and other developers never hit stale or conflicting PRs. Load at session start, whenever the user says "pull", "sync", "rebase", "push", "PR", or "merge", and before committing or opening/updating a pull request.
---

# Sync before work, rebase before every push

Keep every branch built on the newest `origin/main` and keep `main` fast-forwardable. Other developers should never have to resolve conflicts caused by a stale branch.

This rule applies to every repo unless the user says otherwise. If the default branch is `master` instead of `main`, use `master` in every command below.

## 1. Before starting work (always)

1. Check the worktree: `git status --short` and `git branch --show-current`.
2. Never pull over uncommitted work. If the tree is dirty, either commit it to a feature branch or use `git pull --rebase --autostash origin main`. Autostash is a fallback, not a habit - inspect the stash afterward.
3. Fetch and rebase the current branch:
   ```powershell
   git fetch origin --prune
   git pull --rebase origin main
   ```
   If already on a feature branch:
   ```powershell
   git rebase origin/main
   ```
4. If the rebase conflicts, resolve it now (section 3), before writing new code. Do not start a feature on top of stale main.
5. On a brand-new branch, always create it from the freshly pulled `main`:
   ```powershell
   git switch main
   git pull --rebase origin main
   git switch -c feat/<name>
   ```

## 2. Immediately before every push

Do this in the same turn as the push, even if the branch was synced earlier.

1. `git fetch origin --prune`
2. Check whether main moved:
   ```powershell
   git log --oneline HEAD..origin/main
   ```
   - Empty output: branch is current, push.
   - Any commits listed: rebase first:
     ```powershell
     git rebase origin/main
     ```
3. For a PR branch, also check:
   ```powershell
   gh pr view <number> --json mergeable,mergeStateStatus
   ```
   `CONFLICTING` / `DIRTY` means rebase now, not after review.
4. Re-run whatever proves the change still works after a rebase (build, unit tests, feature checks). A clean auto-merge can still be semantically broken; never skip verification because git reported no conflict.
5. Push:
   ```powershell
   git push origin <branch>
   ```
6. If the push is rejected with "fetch first" / "non-fast-forward", do not force. Fetch, rebase onto `origin/main`, retest, push again.

## 3. Fixing a rebase conflict

1. `git status` lists the conflicted files. Open each one and read both sides. Keep the newer main behavior plus the branch's intent; never blindly take "ours" or "theirs".
2. Look for moves/renames common in this account: files relocated from the repo root into `src/pages`, `src/css`, `src/js`, migrations renumbered, shared components replacing copies. Port the feature to the new location instead of resurrecting the old file.
3. Stage the resolution: `git add <files>`.
4. Continue: `git rebase --continue`.
5. If the conflict is large, touches another developer's in-flight work, or you cannot tell which side is correct: `git rebase --abort`, keep the branch pushed as a backup, and report exactly what conflicts. Do not guess.
6. After the rebase finishes, run the build/tests again before pushing.

## 4. Updating a pull request

- Rebase the PR branch onto `origin/main` before requesting review, after review comments, and whenever `mergeable` is not `MERGEABLE`.
- Push the rebased branch with `git push --force-with-lease origin <branch>` only when the branch belongs to this session or the user owns it, and only after the rebase was verified. Never plain `--force`.
- For a fork PR where maintainers can edit (`maintainerCanModify`), push the fix to the PR head branch so the original PR updates instead of opening a duplicate.
- If a PR is too conflicted to salvage, create a fresh branch from current `main`, port the work, open the replacement PR, and close the stale one with a link to the replacement.

## 5. Keep main fast-forwardable

- Keep feature branches short-lived; sync at least once per work session and before every push.
- Never commit directly to `main` for feature work when a branch/PR is expected.
- Never rewrite published `main` history and never force-push `main`.
- Do not rebase branches owned by other people unless the user asks.
- After merging, `git pull --rebase origin main` locally so the next change starts current.

## 6. Report

State the sync result in the final message: the branch, whether it was rebased onto the latest `main`, any conflicts resolved, the verification that was rerun, and the push/PR URL. If a conflict was deferred, say so explicitly.
