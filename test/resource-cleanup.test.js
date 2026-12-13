'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { scan, runDeletion, verifyPage } = require('../lib/resource-cleanup');
const { loadPagesFromDirectory } = require('../lib/page-source-loader');

const doc = { ishomebrew: true, id: 'A|HB', uid: 'spell_A|HB', dataType: 'spell' };
const row = { ...doc, title: 'Data:spell/HB/A.json' };
const admin = { id: 7, groups: ['bot', 'sysop'], rights: ['delete'] };
function page(data = doc) {
  return { title: row.title, ns: 486, pageid: 1, lastrevid: 10,
    revisions: [{ revid: 10, slots: { main: { '*': JSON.stringify(data) } } }] };
}

test('只选择顶层纯自制，标题与真实上传一致，重名不删', t => {
  const docs = {
    'A_1_B.json': doc, 'partner.json': { ispartnered: true }, 'mixed.json': { ...doc, ispartnered: true },
    'normal.json': { entries: [doc] }, 'flag.json': { ishomebrew: 'true' },
    'A B.json': doc, 'A_B.json': {}, 'bad.json': 'bad', 'other.txt': doc
  };
  t.mock.method(fs, 'readdirSync', () => Object.keys(docs).map(name => ({ name, isFile: () => true, isDirectory: () => false })));
  t.mock.method(fs, 'readFileSync', file => {
    const name = require('node:path').basename(file);
    return name === 'bad.json' ? '{"ishomebrew":true,' : JSON.stringify(docs[name]);
  });
  const plan = scan({ wiki: { prefix: 'test' }, pageUpload: { rootPath: __dirname, defaultExtensions: ['.json'] } });
  const upload = loadPagesFromDirectory(__dirname, { extensions: ['.json'] });
  assert.deepEqual(plan.entries.map(e => e.title), [upload[0].title]);
  assert.equal(plan.entries[0].title, 'Data:A/B.json');
  assert.equal(plan.skipped.length, 3);
});

test('线上合作方、普通页、资源变更、重定向和旧版本一律跳过', () => {
  for (const candidate of [page({ ...doc, ispartnered: true }), page({}), page({ ...doc, id: 'B' }),
    { ...page(), title: 'Data:other.json' }, { ...page(), redirect: '' }, { ...page(), lastrevid: 11 },
    { ...page(), ns: 0 }, { missing: '' }]) assert.ok(verifyPage(row, candidate));
  assert.equal(verifyPage(row, page()), null);
});

test('管理员、bot、delete 缺少任一项都不能删除', async () => {
  for (const info of [null, { ...admin, groups: ['bot'] }, { ...admin, groups: ['sysop'] }, { ...admin, rights: [] }]) {
    const wiki = { request: async () => ({ query: { userinfo: info, pages: [page()] } }) };
    await assert.rejects(runDeletion(wiki, { entries: [row] }, () => {}, 0), /管理员/);
  }
});

test('仅对匹配项调用模拟删除，权限中途丢失后停止', async () => {
  let calls = 0;
  const removed = [];
  const wiki = {
    request: async () => {
      calls++;
      return { query: { userinfo: calls === 3 ? { ...admin, rights: [] } : admin,
        pages: { 1: calls === 1 ? page({ ispartnered: true }) : page() } } };
    },
    deletePage: async title => { removed.push(title); return { delete: { title } }; }
  };
  await assert.rejects(runDeletion(wiki, { entries: [row, row, row, row] }, () => {}, 0), /管理员/);
  assert.deepEqual(removed, [row.title]);
  assert.equal(calls, 3);
});

test('接口未确认删除即停止，不继续后续页面', async () => {
  let requests = 0;
  const wiki = { request: async () => { requests++; return { query: { userinfo: admin, pages: [page()] } }; },
    deletePage: async () => ({ error: { code: 'permissiondenied' } }) };
  await assert.rejects(runDeletion(wiki, { entries: [row, row] }, () => {}, 0), /permissiondenied/);
  assert.equal(requests, 1);
});

test('限定一级目录，不能回退到全量清理', t => {
  const dir = name => ({ name, isDirectory: () => true });
  const file = name => ({ name, isDirectory: () => false, isFile: () => true });
  t.mock.method(fs, 'readdirSync', p => p === __dirname ? [dir('spell'), dir('item')] : [file('A.json')]);
  t.mock.method(fs, 'readFileSync', () => JSON.stringify(doc));
  const cfg = { wiki: { prefix: 'test' }, pageUpload: { rootPath: __dirname, defaultExtensions: ['.json'] } };
  assert.throws(() => scan(cfg, undefined, 'missing'), /一级目录/);
  assert.deepEqual(scan(cfg, undefined, 'spell').entries.map(e => e.title), ['Data:spell/A.json']);
});
