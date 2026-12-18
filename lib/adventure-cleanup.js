'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { derivePageTitleFromRelativePath } = require('./page-title-utils');

// 仅列入核实过的旧译名。新标题从当前输出读取，不用全文搜索判定删除范围。
const migrations = [
  { id: 'IMR', old: '重建炼狱机器', chapters: {
    '187': '第一章：独角兽与鬼婆', '18a': '第二章：扩展的邀请',
    '190': '第三章：恐怖的建造', '19b': '第五章：最终对决'
  } },
  { id: 'XMtS', old: 'X标记了位置', chapters: {} }
];

function plan(root) {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8').trim();
  const list = JSON.parse(read('../output/namelist/adventurelist.json')).data;
  const groups = [];
  for (const { id, old, chapters } of migrations) {
    const book = list.find(row => row.id === id);
    const name = book?.name_zh;
    if (!name || name === old || /[\\/:|\r\n]/.test(name)) throw Error('新译名无效 ' + id);
    const home = clean(read('出版物首页/' + name + '.wiki'));
    if (!home.startsWith('{{出版物首页|' + id + '\n') || !home.includes('|中文名=' + name + '\n')) {
      throw Error('首页与名称表不符 ' + id);
    }
    const rows = [{ title: name, oldTitles: [old], text: home, aliases: [id, book.name_en], home: true }];
    const folder = path.join(root, '模组', name);
    for (const file of fs.readdirSync(folder).sort()) {
      if (!file.endsWith('.wiki')) continue;
      const text = fs.readFileSync(path.join(folder, file), 'utf8').trim();
      const match = /^\{\{内容\|([a-f0-9]+)\|([^|]+)\|zh\}\}$/i.exec(text);
      if (!match || match[2] !== id) throw Error('无法核对正文 ' + file);
      const code = match[1];
      const suffix = derivePageTitleFromRelativePath(file);
      const title = name + '/' + suffix;
      const alias = id + '/' + code;
      if (read('模组/' + alias + '.wiki') !== '#重定向[[' + title + ']]') throw Error('本地重定向不符 ' + alias);
      rows.push({ code, title, suffix, text, aliases: [alias], oldTitles: [old + '/' + suffix] });
    }
    for (const [code, before] of Object.entries(chapters)) {
      const after = rows.find(row => row.code === code)?.suffix;
      if (!after || before === after) throw Error('章节未改名 ' + code);
      for (const row of rows.slice(1)) {
        if (row.suffix === after || row.suffix.startsWith(after + '/')) {
          const legacy = before + row.suffix.slice(after.length);
          row.oldTitles.push(old + '/' + legacy, name + '/' + legacy);
        }
      }
    }
    if (rows.length < 2) throw Error('缺少正文 ' + id);
    groups.push({ id, rows });
  }
  const key = title => title.replace(/[ _]+/g, ' ').trim().toLowerCase();
  const occupied = new Set(groups.flatMap(g => g.rows.flatMap(row => [row.title, ...row.aliases])).map(key));
  for (const group of groups) for (const row of group.rows) for (const title of row.oldTitles) {
    if (/[\r\n|#\t]/.test(title) || occupied.has(key(title))) throw Error('标题冲突 ' + title);
    occupied.add(key(title));
  }
  return groups;
}

function clean(text) {
  return text?.replace(/\r\n/g, '\n').trim();
}

async function inspect(groups, preview) {
  const targets = [], blocked = [];
  for (const { id, rows } of groups) {
    const found = [];
    let reason;
    for (const row of rows) {
      if (clean(await preview(row.title)) !== clean(row.text)) {
        reason = '新页未发布或内容不一致 ' + row.title;
        break;
      }
      for (const alias of row.aliases) {
        if (clean(await preview(alias)) !== '#重定向[[' + row.title + ']]') {
          reason = '重定向尚未更新 ' + alias;
          break;
        }
      }
      if (reason) break;
      for (const title of row.oldTitles) {
        const current = await preview(title);
        if (current === null) continue;
        const expected = row.home ? clean(row.text).replace('|中文名=' + row.title + '\n', '|中文名=' + title + '\n') : row.text;
        if (clean(current) !== expected) {
          reason = '旧页内容有差异，需人工核对 ' + title;
          break;
        }
        found.push(title);
      }
      if (reason) break;
    }
    if (reason) blocked.push(id + ' ' + reason);
    else targets.push(...found);
  }
  // 子页先删，最后才是首页。
  return { targets: targets.sort((a,b) => b.split('/').length - a.split('/').length), blocked };
}

module.exports = { plan, inspect };
