const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { IMAGE_EXTENSIONS } = require('../lib/image-uploader');

const repos = {
  '5etools-img': 'https://github.com/5etools-mirror-3/5etools-img.git',
  'homebrew-img': 'https://github.com/TheGiddyLimit/homebrew-img.git'
};

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.longpaths=true', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 128 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  }).trimEnd();
}

function cloneImages(root, name, url) {
  const dir = path.join(root, name);
  const staging = dir + '.partial';
  if (!fs.existsSync(staging)) {
    git(root, 'clone', '--depth=1', '--single-branch', '--filter=blob:none', '--no-checkout', url, staging);
  }
  if (!fs.existsSync(path.join(staging, '.git')) || git(staging, 'remote', 'get-url', 'origin') !== url) {
    throw new Error('无法继续未完成的克隆：' + staging);
  }
  // 按对象分批下载，重试时只请求本地还没有的对象。
  const objects = git(staging, 'rev-list', '--objects', '--missing=print', 'HEAD');
  const missing = objects.split('\n').filter(line => line.startsWith('?')).map(line => line.slice(1));
  const batchSize = 500;
  for (let i = 0; i < missing.length; i += batchSize) {
    const batch = missing.slice(i, i + batchSize);
    console.log(name, '下载对象', i + 1, '-', i + batch.length, '/', missing.length);
    execFileSync('git', ['-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance',
      '--recurse-submodules=no', '--filter=blob:none', 'origin', '--stdin'], {
      cwd: staging, input: batch.join('\n') + '\n', stdio: ['pipe', 'ignore', 'inherit'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    });
  }
  git(staging, 'checkout', 'HEAD');
  fs.renameSync(staging, dir);
}

function syncImages(root, sources, names) {
  fs.mkdirSync(root, { recursive: true });
  const output = path.join(root, 'img-replace.json');
  const commits = fs.existsSync(output)
    ? JSON.parse(fs.readFileSync(output, 'utf8')).commits || {} : {};
  const files = [];
  for (const name of names) {
    const dir = path.join(root, name);
    const url = sources[name];
    console.log('同步', name);
    const exists = fs.existsSync(path.join(dir, '.git'));
    if (!exists) {
      cloneImages(root, name, url);
    } else {
      if (git(dir, 'remote', 'get-url', 'origin').replace(/\.git$/, '') !== url.replace(/\.git$/, '')) {
        throw new Error(name + ' 的 origin 与预期不符');
      }
      if (git(dir, 'status', '--porcelain', '--untracked-files=no')) {
        throw new Error(name + ' 有本地修改，请先处理');
      }
      git(dir, 'fetch', '--no-tags', 'origin');
      git(dir, 'merge', '--ff-only', 'FETCH_HEAD');
      if (git(dir, 'rev-parse', 'HEAD') !== git(dir, 'rev-parse', 'FETCH_HEAD')) {
        throw new Error(name + ' 存在本地提交，请先处理');
      }
    }
    const head = git(dir, 'rev-parse', 'HEAD');
    const base = exists && commits[name];
    if (base && !/^[a-f0-9]{40}$/.test(base)) throw new Error('无效的基准提交');
    const paths = base
      ? git(dir, 'diff', '--no-renames', '--diff-filter=AMT', '--name-only', '-z', base, head, '--')
      : git(dir, 'ls-tree', '-rz', '--name-only', head);
    const before = files.length;
    for (const file of paths.split('\0')) {
      if (name === 'homebrew-img' && !file.startsWith('img/')) continue;
      if (IMAGE_EXTENSIONS.includes(path.extname(file).toLowerCase())) files.push(name + '/' + file);
    }
    commits[name] = head;
    console.log(name, head.slice(0, 8), '新增或修改图片', files.length - before);
  }
  // 两个仓库都成功后再一起保存基准，失败重试时仍可找回先前已拉取的变化。
  const temp = output + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ repo: names.join(','), folders: [], files, commits }, null, 2) + '\n');
  fs.renameSync(temp, output);
  console.log('已生成', output);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !Object.hasOwn(repos, args[0]))) {
    console.error('用法：npm run get:img -- [5etools-img|homebrew-img]');
    process.exitCode = 1;
  } else {
    try {
      syncImages(path.resolve(__dirname, '../images'), repos, args.length ? args : Object.keys(repos));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}

module.exports = { syncImages };
