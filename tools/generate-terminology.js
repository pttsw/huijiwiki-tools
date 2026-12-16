const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const remote = 'https://github.com/tjliqy/5etools-cn.git';
const root = path.resolve(__dirname, '../terms');
const docs = path.join(root, 'docs');
const workbookName = 'Data_Terms.tabx.xlsx';
const fieldHeaders = ['name', 'type', 'title_zh', 'title_en'];
const columns = [
  ['datatype', '数据类型'],
  ['en', '英文'], ['cn', '中文'], ['category', '分类代码'], ['category_label', '分类'],
  ['source', '来源代码'], ['source_label', '来源'], ['note', '备注'],
  ['to_be_discussed', '待讨论标记', 'number'], ['to_be_discussed_label', '讨论状态'],
  ['modified_at', '修改时间'], ['modified_by', '修改者编号', 'number'],
  ['modified_by_nickname', '修改者昵称'], ['modified_reson', '修改原因']
];
const fields = columns.map(([name, zh, type = 'string']) => ({
  name, type, title: { en: name, zh }
}));

function sync() {
  fs.mkdirSync(root, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  if (!fs.existsSync(path.join(root, '.git'))) {
    if (fs.existsSync(docs)) throw Error('terms/docs 已存在，不能覆盖');
    git('init', '-b', 'main');
    git('remote', 'add', 'origin', remote);
    git('config', 'remote.origin.promisor', 'true');
    git('config', 'remote.origin.partialclonefilter', 'blob:none');
  }
  if (git('remote', 'get-url', 'origin') !== remote || git('branch', '--show-current') !== 'main') {
    throw Error('terms 仓库地址或分支不匹配');
  }
  if (git('status', '--porcelain', '--', 'docs')) throw Error('docs 有本地修改，请先检查');
  git('sparse-checkout', 'set', '--no-cone', '/docs/');
  const initial = !git('branch', '--list', 'main');
  git('fetch', '--filter=blob:none', ...(initial ? ['--depth=1'] : []), 'origin', 'main');
  git('merge', '--ff-only', 'FETCH_HEAD');
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'FETCH_HEAD')) throw Error('本地分支与上游不一致');
}

function latest(names) {
  const file = names.filter(n => /^terms-\d{8}-\d{6}\.json$/.test(n)).sort().pop();
  if (!file) throw Error('没有找到 terms-YYYYMMDD-HHMMSS.json');
  return file;
}

function convert({ count, items }) {
  if (!Array.isArray(items) || !items.length || count !== items.length) throw Error('count 与有效词条数不符');
  const data = items.map((item, i) => fields.map(({ name, type }) => {
    if (name === 'datatype') return 'term';
    const value = item[name];
    if (value === null && !['en', 'cn'].includes(name)) return null;
    if (typeof value !== type || (['en', 'cn'].includes(name) && !value.trim())) {
      throw Error('第 ' + (i + 1) + ' 条字段异常 ' + name);
    }
    return type === 'string' ? require('node:util').stripVTControlCharacters(value).replace(/[\r\n\t]+/g, ' ') : value;
  }));
  return { schema: { fields }, data };
}

async function save(file, table) {
  const Excel = require('exceljs');
  const temp = file + '.' + process.pid + '.tmp';
  const book = new Excel.stream.xlsx.WorkbookWriter({ filename: temp, useStyles: true });
  const sheet = book.addWorksheet('data', {
    views: [{ state: 'frozen', ySplit: 1, xSplit: 3 }]
  });
  const widths = [16, 54, 32, 20, 22, 16, 48, 56, 23, 30, 25, 18, 27, 70];
  sheet.columns = fields.map(({ name }, i) => ({ header: name, width: widths[i] }));
  sheet.autoFilter = 'A1:N' + (table.data.length + 1);
  styleHeader(sheet);
  function styleHeader(ws) {
    const header = ws.getRow(1);
    header.height = 25;
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF145665' } };
    header.alignment = { vertical: 'middle' };
    header.commit();
  }
  for (const values of table.data) {
    const row = sheet.addRow(values);
    row.alignment = { vertical: 'middle', wrapText: true };
    row.commit();
  }
  sheet.commit();
  const meta = book.addWorksheet('fields', { views: [{ state: 'frozen', ySplit: 1 }] });
  meta.columns = fieldHeaders.map((header, i) => ({ header, width: [32, 15, 22, 32][i] }));
  styleHeader(meta);
  for (const { name, type, title } of table.schema.fields) {
    meta.addRow([name, type, title.zh, title.en]).commit();
  }
  meta.commit();
  await book.commit();
  fs.renameSync(temp, file);
  console.log(file, table.data.length, '行', fs.statSync(file).size, 'bytes');
}

async function main(args) {
  const files = args.filter(a => a !== '--offline');
  if (files.length > 1 || files.some(f => !f.endsWith('.json'))) {
    throw Error('npm run terms -- [--offline | 文件.json]');
  }
  if (!files.length && !args.includes('--offline')) sync();
  const file = files[0] || path.join(docs, latest(fs.readdirSync(docs)));
  const source = files.length ? path.basename(file) :
    'https://github.com/tjliqy/5etools-cn/blob/main/docs/' + path.basename(file);
  const table = convert(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  fs.mkdirSync(root, { recursive: true });
  console.log(source);
  await save(path.join(root, workbookName), table);
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { latest, convert, save, workbookName, fieldHeaders, fields };
