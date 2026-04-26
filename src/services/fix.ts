import { spawnSync, SpawnSyncReturns } from 'node:child_process';
import { GIT_CHECKPOINT_MESSAGE } from '../constants';
import { Fixer, FixSummary } from '../fixer';
import { VaultIndex } from '../vaultIndex';
import { Finding, FindingKind, VaultIO } from '../types';

// ---------------------------------------------------------------------------
// Git checkpoint
// ---------------------------------------------------------------------------

export interface GitBackupResult {
  status: 'committed' | 'clean' | 'unavailable';
  message: string;
}

/**
 * Creates a "checkpoint" commit before running a destructive fix. Falls back
 * gracefully when the vault isn't a git repo or git is missing. Only used on
 * desktop; mobile callers should never instantiate this.
 */
export class GitBackupService {
  constructor(private readonly cwd: string) {}

  checkpoint(message: string = GIT_CHECKPOINT_MESSAGE): GitBackupResult {
    const root = this.run(['rev-parse', '--show-toplevel']);
    if (root.status !== 0) {
      return { status: 'unavailable', message: 'Not a git repository.' };
    }
    const gitRoot = root.stdout.trim();

    const status = this.run(['status', '--porcelain'], gitRoot);
    if (status.status !== 0) {
      return { status: 'unavailable', message: status.stderr.trim() || 'git status failed.' };
    }
    if (!status.stdout.trim()) {
      return { status: 'clean', message: 'Working tree clean, nothing to commit.' };
    }

    const add = this.run(['add', '-A'], gitRoot);
    if (add.status !== 0) {
      return { status: 'unavailable', message: add.stderr.trim() || 'git add failed.' };
    }
    const commit = this.run(['commit', '-m', message], gitRoot);
    if (commit.status !== 0) {
      return {
        status: 'unavailable',
        message: commit.stderr.trim() || commit.stdout.trim() || 'git commit failed.',
      };
    }
    return { status: 'committed', message: commit.stdout.trim() };
  }

  private run(args: string[], cwd: string = this.cwd): SpawnSyncReturns<string> {
    return spawnSync('git', args, { cwd, encoding: 'utf8' });
  }
}

// ---------------------------------------------------------------------------
// Fix orchestration
// ---------------------------------------------------------------------------

export interface FixOutcome {
  backup: GitBackupResult | null;
  summary: FixSummary;
}

/**
 * Coordinates a fix run: optional pre-fix git checkpoint, then delegate to
 * Fixer. Keeps the plugin from juggling these two concerns inline.
 */
export class FixService {
  constructor(
    private readonly io: VaultIO,
    private readonly backup: GitBackupService | null = null,
  ) {}

  async applyFixes(
    findings: readonly Finding[],
    kinds: ReadonlySet<FindingKind>,
  ): Promise<FixOutcome> {
    const backup = this.backup?.checkpoint() ?? null;
    const summary = await new Fixer(this.io).applyFixes(findings, kinds);
    return { backup, summary };
  }

  async repointBrokenAnchors(
    findings: readonly Finding[],
    index: VaultIndex,
  ): Promise<FixOutcome> {
    const backup = this.backup?.checkpoint() ?? null;
    const summary = await new Fixer(this.io).repointBrokenAnchors(findings, index);
    return { backup, summary };
  }
}
