const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { syncImages } = require('../tools/get-images');
const { transformPath, extractCategories } = require('../lib/image-uploader');

test('同步两个仓库、增量、单库与失败重试', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'img-sync-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'images');
  const sources = {};
  const names = ['5etools-img', 'homebrew-img'];
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args], { cwd });
  function commit(dir) {
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'update');
  }
  const [a, b] = names.map(name => {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir);
    git(dir, 'init', '-q');
    git(dir, 'config', 'uploadpack.allowFilter', 'true');
    git(dir, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    sources[name] = pathToFileURL(dir).href;
    fs.writeFileSync(path.join(dir, 'README.md'), 'test');
    return dir;
  });
  fs.writeFileSync(path.join(a, 'a.png'), '1');
  fs.writeFileSync(path.join(a, 'old.png'), '2');
  fs.mkdirSync(path.join(b, 'img/races/MM'), { recursive: true });
  const photo = 'img/races/MM/龙 1.JPG';
  fs.writeFileSync(path.join(b, photo), '3');
  commit(a);
  commit(b);
  function run(selected = names) {
    syncImages(root, sources, selected);
    return JSON.parse(fs.readFileSync(path.join(root, 'img-replace.json'))).files;
  }
  const home = names[1] + '/' + photo;
  fs.mkdirSync(root);
  git(root, 'clone', '--filter=blob:none', '--depth=1', '--no-checkout', sources[names[1]], names[1] + '.partial');
  assert.deepEqual(run(), ['5etools-img/a.png', '5etools-img/old.png', home]);
  assert.equal(transformPath(home), 'races-MM-龙 1.JPG');
  assert.equal(extractCategories(home, {}).bookId, 'MM');
  fs.renameSync(path.join(a, 'a.png'), path.join(a, 'new.png'));
  fs.unlinkSync(path.join(a, 'old.png'));
  commit(a);
  fs.writeFileSync(path.join(b, photo), '4');
  commit(b);
  assert.deepEqual(run([names[1]]), [home]);
  const dirty = path.join(root, home);
  fs.writeFileSync(dirty, 'local edit');
  assert.throws(() => run(), /本地修改/);
  fs.writeFileSync(dirty, '4');
  assert.deepEqual(run(), ['5etools-img/new.png']);
  assert.deepEqual(run(), []);
});
