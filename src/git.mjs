import { spawnSync } from 'node:child_process';

export const RUN_DIR = '.tappify-run';
export const PROTECTED = ['.github/workflows', '.github/actions', '.tappify'];

export function git(repo, args) {
  const done = spawnSync('git', args, { cwd: repo, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  if (done.status !== 0) throw new Error(`git ${args[0]} failed: ${done.stderr?.toString() ?? ''}`);
  return done.stdout;
}

/** Every path that differs from the checked-out commit, git-ignored files left out. */
export function changedPaths(repo) {
  const fields = git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).toString('utf8').split('\0');
  const paths = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field.length < 4) continue;
    paths.push(field.slice(3));
    if (field[0] === 'R' || field[0] === 'C') {
      index += 1;
      if (field[0] === 'R') paths.push(fields[index]);
    }
  }
  return paths.filter((path) => path !== RUN_DIR && !path.startsWith(`${RUN_DIR}/`));
}

/** Puts the paths an agent may not touch back as they were in the commit. */
export function restoreProtected(repo) {
  for (const path of PROTECTED) {
    const tracked = git(repo, ['ls-tree', '-r', '--name-only', 'HEAD', '--', path]).length > 0;
    if (tracked) git(repo, ['checkout', 'HEAD', '--', path]);
    git(repo, ['clean', '-fdxq', '--', path]);
  }
}
