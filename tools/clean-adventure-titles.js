'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline/promises');
const { setTimeout: wait } = require('node:timers/promises');
const { plan, inspect } = require('../lib/adventure-cleanup');

function updater() {
  const port = process.env.HUIJI_UPDATER_PORT || execFileSync('powershell.exe', [
    '-NoProfile', '-Command',
    "Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -OwningProcess (Get-Process HuijiUpdater -ErrorAction Stop).Id | Select-Object -ExpandProperty LocalPort"
  ], { encoding: 'utf8', windowsHide: true }).trim();
  if (!/^\d{1,5}$/.test(port)) throw Error('请指定 HUIJI_UPDATER_PORT');
  const base = 'http://127.0.0.1:' + port + '/api';
  async function request(route, body, title) {
    const response = await fetch(base + route, {
      redirect: 'error', signal: AbortSignal.timeout(60000),
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    });
    const data = await response.json();
    if (!response.ok) {
      if (title && response.status === 400 && data.detail === '页面不存在：' + title) return null;
      throw Error(JSON.stringify(data));
    }
    return data;
  }
  async function preview(title) {
    const data = await request('/sites/dnd/ai/preview?format=wikitext&refresh=1&title=' + encodeURIComponent(title), null, title);
    if (data === null) return null;
    if (data.title !== title || typeof data.content !== 'string' || Number(data.status) !== 200) {
      throw Error('预览异常 ' + title);
    }
    return data.content;
  }
  return { request, preview };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(a => !['--dry-run', '--apply'].includes(a))) throw Error('仅支持 --dry-run 或 --apply');
  const root = require('../config/upload.config.page.json').pageUpload.rootPath;
  const groups = plan(root);
  const { request, preview } = updater();
  for (const group of groups) console.log(group.id, '新页', group.rows.length, '待核对旧标题', group.rows.flatMap(r => r.oldTitles).length);
  const { targets, blocked } = await inspect(groups, preview);
  for (const message of blocked) console.warn('跳过', message);
  console.log('通过核验的旧页', targets.length);
  if (!targets.length) return;
  console.log(targets.join('\n'));
  if (!args.includes('--apply')) return;
  if (!process.stdin.isTTY) throw Error('必须在交互终端确认');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const phrase = '删除 dnd ' + targets.length;
  try {
    if (await rl.question('确认删除以上旧页请输入「' + phrase + '」 ') !== phrase) return;
  } finally { rl.close(); }
  const checked = await inspect(groups, preview);
  if (JSON.stringify(checked.targets) !== JSON.stringify(targets)) throw Error('清单有变化，已停止');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dnd-old-titles-'));
  const list = path.join(dir, 'titles.txt');
  fs.writeFileSync(list, targets.join('\n') + '\n', { flag: 'wx' });
  console.log('本次清单', list);
  const job = await request('/jobs', { kind: 'batch_delete', site: 'dnd', options: { del_path: list, del_mode: 0 } });
  const id = job.id || job.job_id;
  if (!id) throw Error('请在更新器核查任务，勿重复提交 ' + JSON.stringify(job));
  console.log('更新器任务', id);
  for (let i = 0; i < 900; i++) {
    await wait(2000);
    const state = await request('/jobs/' + encodeURIComponent(id));
    if (['queued','pending','running','starting'].includes(state.status)) continue;
    console.log(JSON.stringify(state));
    const remaining = [];
    for (const title of targets) if (await preview(title) !== null) remaining.push(title);
    if (remaining.length) throw Error('仍存在的页面\n' + remaining.join('\n'));
    console.log('已复查，清单中所有旧页均不存在');
    return;
  }
  throw Error('等待超时，请在更新器核查任务 ' + id);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
