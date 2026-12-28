// Puts website/public on the gh-pages branch, which GitHub Pages serves. Your working files and the current branch stay as they are.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const SITE = resolve('website/public'), tmp = mkdtempSync(join(tmpdir(), 'longhand-pages-'));
const git = (args, env) => execFileSync('git', args, { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] }).trim();
if (!existsSync(join(SITE, 'index.html')) || !existsSync(join(SITE, '.nojekyll'))) throw new Error('website/public is not built');
try {
  const dir = git(['rev-parse', '--absolute-git-dir']), site = { GIT_DIR: dir, GIT_WORK_TREE: SITE, GIT_INDEX_FILE: join(tmp, 'index') };
  execFileSync('git', ['add', '--all', '--force', '.'], { cwd: SITE, env: { ...process.env, ...site }, stdio: 'inherit' });
  const tree = git(['write-tree'], site), last = git(['ls-remote', 'origin', 'refs/heads/gh-pages']).split('\t')[0];
  if (last) git(['fetch', '--quiet', 'origin', 'gh-pages']);
  if (last && git(['rev-parse', last + '^{tree}']) === tree) console.log('The website is already up to date');
  else {
    const commit = git(['commit-tree', tree, ...(last ? ['-p', last] : []), '-m', 'Website from ' + git(['rev-parse', '--short', 'HEAD'])]);
    git(['push', '--quiet', 'origin', commit + ':refs/heads/gh-pages']); console.log('Published. GitHub takes a minute or so to show it.');
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
