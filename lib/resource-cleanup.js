'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { visitDirectoryPages } = require('./page-source-loader');
const { normalizePageTitle } = require('./page-title-utils');

function key(title) {
  return title.normalize('NFC').replace(/[ _]+/g, ' ').trim().toLowerCase();
}

function isHomebrew(doc) {
  return doc?.ishomebrew === true && (doc.ispartnered === undefined || doc.ispartnered === false);
}

function scan(config, progress = () => {}, folder = null) {
  const settings = config.pageUpload;
  if (!settings?.rootPath || !settings.defaultExtensions?.includes('.json')) {
    throw new Error('仅允许使用 get:json 的 JSON 输出目录');
  }
  const root = fs.realpathSync(settings.rootPath);
  if (folder && !fs.readdirSync(root, { withFileTypes: true }).some(d => d.isDirectory() && d.name === folder)) {
    throw new Error('限定目录必须是输出根目录中已有的一级目录：' + folder);
  }
  const seen = new Set(), collisions = new Set(), candidates = [], skipped = [];
  const counts = { files: 0, partnered: 0, homebrew: 0, invalid: 0, ambiguous: 0 };
  visitDirectoryPages(root, {
    extensions: ['.json'], skipFolders: config.skipFolders || [],
    enableParentPage: settings.enableParentPage ?? true,
    excludeParentPagePaths: settings.excludeParentPagePaths || []
  }, page => {
    counts.files++;
    if (counts.files % 10000 === 0) progress(counts.files);
    const title = normalizePageTitle(page.title);
    const k = key(title);
    if (seen.has(k)) collisions.add(k);
    else seen.add(k);
    if (folder && !page.relativePath.startsWith(folder + "/")) return;
    // 先排除不含标记的大型汇总文件，避免把嵌套对象误当成独立资源。
    const content = page.content;
    if (!/ispartnered|ishomebrew/i.test(content)) return;
    let doc;
    try { doc = JSON.parse(content.replace(/^\uFEFF/, '')); }
    catch {
      counts.invalid++;
      skipped.push({ title, file: page.relativePath, reason: 'JSON 无效' });
      return;
    }
    if (doc?.ispartnered && doc?.ishomebrew) {
      counts.ambiguous++;
      skipped.push({ title, file: page.relativePath, reason: '双重标记' });
      return;
    }
    if (doc?.ispartnered === true) counts.partnered++;
    if (!isHomebrew(doc)) return;
    counts.homebrew++;
    if (!/^Data:[^|#\r\n]+\.json$/i.test(title) || /[<>{}\[\]\x00-\x1f]/.test(title)) {
      skipped.push({ title, file: page.relativePath, reason: '非安全 Data 标题' });
      return;
    }
    candidates.push({ title, file: page.relativePath, uid: doc.uid, id: doc.id, dataType: doc.dataType,
      digest: createHash('sha256').update(JSON.stringify(doc)).digest('hex') });
  });
  const entries = candidates.filter(row => {
    if (!collisions.has(key(row.title))) return true;
    skipped.push({ ...row, reason: '标题与其他文件重合' });
    return false;
  }).sort((a, b) => a.title.localeCompare(b.title, 'en'));
  const site = config.wiki.prefix;
  const hash = createHash('sha256').update(JSON.stringify([site, root, entries])).digest('hex').slice(0, 12);
  return { site, root, counts, entries, skipped, hash };
}

function writePreview(plan) {
  const dir = path.resolve(__dirname, '../logs');
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, 'delete-homebrew-' + plan.hash);
  const field = value => String(value ?? '').replace(/[\r\n\t]/g, ' ');
  const lines = [...plan.entries, ...plan.skipped].map(row =>
    [row.reason || '预选', row.title, row.file].map(field).join('\t'));
  fs.writeFileSync(base + '.tsv', '\uFEFF结果\t页面名\t本地路径\n' + lines.join('\n') + '\n');
  return base;
}

function checkPermissions(info) {
  const groups = info?.groups || [], rights = info?.rights || [];
  if (!info?.id || 'anon' in info || !Array.isArray(groups) || !Array.isArray(rights) ||
      !groups.some(g => ['sysop', 'sysop-global', 'staff'].includes(g)) ||
      !(groups.includes('bot') || groups.includes('bot-global') || rights.includes('bot')) ||
      !rights.includes('delete')) {
    throw new Error('当前账号必须同时具备机器人身份、管理员身份和 delete 权限，操作停止。');
  }
}

function verifyPage(row, page) {
  if (!page || 'invalid' in page) return '无效页面';
  if ('missing' in page) return '页面不存在';
  if (!page.pageid || !page.ns || 'redirect' in page || !/^Data:/i.test(page.title) ||
      key(page.title) !== key(row.title)) return '标题不符或重定向';
  const rev = page.revisions?.[0];
  if (!rev?.revid || rev.revid !== page.lastrevid) return '版本无法核对';
  const slot = rev.slots?.main || rev;
  let doc;
  try { doc = JSON.parse((slot.content ?? slot['*']).replace(/^\uFEFF/, '')); }
  catch { return '线上正文不可读'; }
  if (!isHomebrew(doc)) return '线上并非纯玩家自制';
  if (row.uid !== doc.uid || row.id !== doc.id || row.dataType !== doc.dataType) return '资源标识不符';
  if (!row.uid && !row.id && createHash('sha256').update(JSON.stringify(doc)).digest('hex') !== row.digest) {
    return '无资源标识且正文不一致';
  }
  return null;
}

async function runDeletion(wiki, plan, log, interval = 500) {
  const totals = { deleted: 0, skipped: 0 };
  let actor;
  for (const row of plan.entries) {
    const done = totals.deleted + totals.skipped;
    if (done && done % 100 === 0) console.log('已处理 ' + done + '/' + plan.entries.length, totals);
    if (done) await new Promise(resolve => setTimeout(resolve, interval));
    try {
      const response = await wiki.request({
        action: 'query', meta: 'userinfo', uiprop: 'groups|rights',
        prop: 'info|revisions', titles: row.title, rvprop: 'ids|content', rvslots: 'main', rvlimit: 1
      });
      if (response?.error || !response?.query) throw new Error('查询失败：' + (response?.error?.code || '未知响应'));
      const query = response.query;
      checkPermissions(query.userinfo);
      if (actor && actor !== query.userinfo.id) throw new Error('登录账号已变化');
      actor = query.userinfo.id;
      const pages = Object.values(query.pages || {});
      if (pages.length !== 1) throw new Error('返回页面数量异常');
      const page = pages[0];
      const reason = verifyPage(row, page);
      if (reason) {
        log([reason, row.title].join('\t'));
        totals.skipped++;
        continue;
      }
      // 先落盘标题、页面 ID 和版本，连接中断也能定位最后一次请求。
      log(['准备删除', page.title, page.pageid, page.lastrevid].join('\t'));
      const result = await wiki.deletePage(page.title, '清理误上传的纯玩家自制 JSON（ishomebrew=true），保留合作方资源');
      if (result?.error || result?.delete?.title !== page.title) {
        throw new Error('删除未确认：' + (result?.error?.code || '返回标题异常'));
      }
      log(['删除成功', page.title, result.delete.logid ?? ''].join('\t'));
      totals.deleted++;
    } catch (error) {
      log(['中止', row.title, error.message].join('\t'));
      throw new Error(row.title + '：' + error.message);
    }
  }
  return totals;
}

module.exports = { scan, writePreview, checkPermissions, verifyPage, runDeletion };
