const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const Excel = require('exceljs');
const { convert, workbookName, fieldHeaders, fields: expectedFields } = require('./generate-terminology');
const root = path.resolve(__dirname, '../terms');
const updater = process.env.HUIJI_UPDATER || 'D:/huijibot/HuijiUpdater/HuijiUpdater.exe';
const workspace = process.env.HUIJI_WORKSPACE || 'D:/wiki/js/dnd';
const dir = path.join(workspace,'pages');
const MAX_BYTES = 2048 * 1024;
const title = 'Data:Terms.tabx';

function checkedText(payload, target) {
  const text = JSON.stringify(payload);
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_BYTES) throw Error(target+' 为 '+bytes+' 字节，超过灰机单页上限 '+MAX_BYTES+' 字节');
  return text;
}
const filename = 'Data_2_Terms.tabx.wiki';
function targetFor(index) {
  const suffix = index ? '-' + (index + 1) : '';
  return { title: 'Data:Terms' + suffix + '.tabx', filename: 'Data_2_Terms' + suffix + '.tabx.wiki' };
}

async function readExcel(file) {
  const book = await new Excel.Workbook().xlsx.readFile(file);
  const sheet = book.getWorksheet('data');
  const meta = book.getWorksheet('fields');
  if (book.worksheets.length !== 2 || !sheet || !meta || sheet.rowCount < 2) {
    throw Error('需要 data 和 fields 两张工作表，且 data 不能为空');
  }
  const keys = sheet.getRow(1).values.slice(1);
  if (sheet.columnCount !== expectedFields.length || !isDeepStrictEqual(keys,expectedFields.map(f=>f.name))) {
    throw Error('data 表头与术语字段不一致');
  }
  if (meta.rowCount !== keys.length + 1 || meta.columnCount !== 4 ||
      !isDeepStrictEqual(meta.getRow(1).values.slice(1),fieldHeaders)) {
    throw Error('fields 表头或行数不正确');
  }
  const fields = expectedFields.map((expected,i)=>{
    const [name,type,zh,en] = meta.getRow(i+2).values.slice(1);
    if (name !== keys[i] || type !== expected.type ||
        ![zh,en].every(v=>typeof v === 'string' && v.trim())) {
      throw Error('fields 第 '+(i+2)+' 行字段名、类型或标题错误');
    }
    return {name,type,title:{zh,en}};
  });
  const items = [];
  for (let i = 2; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const item = Object.fromEntries(keys.map((key, j) => [key, row.getCell(j+1).value]));
    if (item.datatype !== 'term') throw Error('data 第 '+i+' 行 datatype 必须为 term');
    if (![0,1].includes(item.to_be_discussed)) throw Error('讨论状态错误，行 ' + i);
    items.push(item);
  }
  const { data } = convert({ count: items.length, items });
  return {schema:{fields},data};
}

function run(args) {
  // 3.2.9 在写完 UTF-8 缓存后可能因 GBK 输出错误停在对话框。只给只读预览设置超时。
  const reading = args[0] === 'ai' && args[1] === 'preview';
  const r = spawnSync(updater,args,{
    windowsHide:true, maxBuffer:32000000, timeout:reading ? 15000 : 0,
    env:{...process.env,PYTHONIOENCODING:'utf-8'}
  });
  if (r.error && !(reading && r.error.code === 'ETIMEDOUT')) throw r.error;
  const decode = b => b.toString().includes('�') ? new TextDecoder('gbk').decode(b) : b.toString();
  return { status:r.status ?? 1, out:decode(r.stdout), err:r.error?.message || decode(r.stderr) };
}

// GlobalSearcher 将这些字段拼进模板参数。避免把原文中的 {{color}} 等当成模板。
const licenses = new Set([
  'CC0-1.0','CC-BY-1.0','CC-BY-2.0','CC-BY-2.5','CC-BY-3.0','CC-BY-4.0','CC-BY-4.0+',
  'CC-BY-SA-1.0','CC-BY-SA-2.0','CC-BY-SA-2.5','CC-BY-SA-3.0','CC-BY-SA-4.0','CC-BY-SA-4.0+',
  'ODbL-1.0','dl-de-zero-2.0','dl-de-by-1.0','dl-de-by-2.0','GeoNutzV'
]);

function tabx(table, license = process.env.TERMS_LICENSE?.trim()) {
  if (license && !licenses.has(license)) throw Error('灰机不支持 TERMS_LICENSE='+license+'，请核实许可或取消该环境变量');
  const display = new Set(['en','cn','category','category_label','source','source_label','note','to_be_discussed_label']);
  const fields = table.schema.fields;
  const data = table.data.map(row => row.map((v,i) => {
    if (typeof v !== 'string') return v;
    const clean = v.replace(/[\r\n\t]+/g,' ').trim();
    const value = !display.has(fields[i].name) ? clean : clean.replace(/[{}<>\[\]|]/g, c => '&#' + c.charCodeAt(0) + ';');
    if ([...value].length > 400) throw Error(fields[i].name+' 超过灰机单元格 400 字符限制');
    return value;
  }));
  return {
    ...(license ? {license} : {}),
    description: { zh:'5etools-cn 英中术语表', en:'5etools-cn glossary' },
    sources: 'https://github.com/tjliqy/5etools-cn/tree/main/docs (Data_Terms.tabx.xlsx)',
    schema: { fields }, data
  };
}

function preview({title}) {
  const cache = path.join(workspace,'ai','cache');
  const list = () => fs.existsSync(cache) ? fs.readdirSync(cache) : [];
  const before = new Map(list().map(f=>[f,fs.statSync(path.join(cache,f)).mtimeMs]));
  const r = run(['ai','preview','--site','dnd','--title',title,'--format','wikitext','--refresh']);
  for (const f of list()) {
    if (!/^[a-f0-9]{64}\.json$/.test(f)) continue;
    const file = path.join(cache,f);
    if (before.has(f) && fs.statSync(file).mtimeMs <= before.get(f)) continue;
    const entry = JSON.parse(fs.readFileSync(file,'utf8'));
    if (entry.title !== title) continue;
    if (!before.has(f)) fs.unlinkSync(file);
    if (entry.status === 200 && entry.format === 'wikitext') return JSON.parse(entry.content);
  }
  if (r.status === 4 && r.err.includes('页面不存在') && r.err.includes(title)) return null;
  if (r.status) throw Error(r.err);
  return JSON.parse(r.out);
}

function push(dry, count, target) {
  const relative = 'pages/' + target.filename;
  const args = ['push','--site','dnd','--json','--path',relative,
    '--message','从 Data_Terms.tabx.xlsx 更新 '+target.title+' 英中术语表，共 '+count+' 条'];
  if (dry) args.push('--dry-run');
  const r = run(args);
  const start = r.out.search(/^\{\s*"site"/m);
  if (r.status || start < 0) throw Error(r.err + r.out.slice(Math.max(0,start)));
  const report = JSON.parse(r.out.slice(start));
  validateReport(report,dry,target.title);
}

function validateReport(report,dry,expected = title) {
  const pending = dry ? report.skipped : report.pushed;
  const other = dry ? report.pushed : report.skipped;
  const entry = pending[0];
  if (report.site !== 'dnd' || report.errors.length || report.conflicts.length ||
      other.length || pending.length !== 1 || entry.title !== expected ||
      (dry && (entry.action !== 'edit' || !entry.reason.startsWith('dry-run')))) {
    throw Error('更新器没有确认唯一目标 '+expected+'，已停止。'+JSON.stringify(report));
  }
}

// 灰机新建 tabx 的完整默认样例。任一内容已改动时仍需校验表头。
const initialExample = {
  description: { en: 'table description' },
  sources: 'Copied from [http://example.com Example Data Source]',
  schema: { fields: [
    {name:'header1',type:'number',title:{en:'header 1'}},
    {name:'header2',type:'string',title:{en:'header 2'}}
  ] },
  data: [[42,'peace']]
};

function splitTable(payload) {
  const count = payload.data.length;
  if (count < 4) throw Error('术语数据不足四行，停止更新');
  // 保持顺序，优先均分行数。若存在超限页，再按实际 UTF-8 字节数分配。
  let groups = Array.from({length:4}, (_,i) =>
    payload.data.slice(Math.floor(count*i/4), Math.floor(count*(i+1)/4)));
  const bytes = rows => Buffer.byteLength(JSON.stringify({...payload,data:rows}));
  if (groups.some(rows => bytes(rows) > MAX_BYTES)) {
    const capacity = MAX_BYTES - bytes([]) + 1;
    groups = [[]];
    let used = 0;
    for (const row of payload.data) {
      const size = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (size > capacity) throw Error('单行超出页面容量');
      if (used + size > capacity) {
        groups.push([]);
        used = 0;
      }
      groups.at(-1).push(row);
      used += size;
    }
    if (groups.length > 4) throw Error('完整数据超过四个 tabx 页的容量，停止更新');
    while (groups.length < 4) {
      const i = groups.findIndex(rows => rows.length > 1);
      groups.splice(i+1,0,groups[i].splice(Math.floor(groups[i].length/2)));
    }
  }
  return groups.map((data,i) => {
    const target = targetFor(i);
    const part = {...payload,data};
    const text = checkedText(part,target.title);
    return {target, payload:part, text};
  });
}

function executeBatch(parts, publish, ops = {dir,preview,push}) {
  const pending = [];
  const created = !fs.existsSync(ops.dir);
  if (created) fs.mkdirSync(ops.dir);
  try {
    for (const {target,payload,text} of parts) {
      const old = ops.preview(target);
      if (isDeepStrictEqual(old,payload)) {
        console.log(target.title,'已是最新');
        continue;
      }
      const prior = old?.schema?.fields;
      const current = payload.schema.fields;
      const legacy = current[0].name === 'datatype' && isDeepStrictEqual(prior, current.slice(1));
      if (old && !isDeepStrictEqual(old,initialExample) && (!Array.isArray(old.data) ||
          (!legacy && !isDeepStrictEqual(prior?.map(f=>f.name),current.map(f=>f.name))))) {
        throw Error(target.title+' 远端表头不同，停止覆盖');
      }
      const file = path.join(ops.dir,target.filename);
      fs.writeFileSync(file,text,{flag:'wx'});
      pending.push({file,text,target,payload,old});
      ops.push(true,payload.data.length,target);
      console.log('预演已核对',target.title);
    }
    if (!publish) return;
    for (const {file,text,target,old} of pending) {
      if (fs.readFileSync(file,'utf8') !== text || !isDeepStrictEqual(ops.preview(target),old)) {
        throw Error(target.title+' 预演后本地或远端已变化，停止上传');
      }
    }
    for (const {file,text,target,payload} of pending) {
      if (fs.readFileSync(file,'utf8') !== text) throw Error(target.title+' 文件已变化');
      ops.push(false,payload.data.length,target);
      if (!isDeepStrictEqual(ops.preview(target),payload)) throw Error('上传后回读不一致，请检查 '+target.title);
      console.log('已核对',target.title,payload.data.length,'行');
    }
  } finally {
    for (const {file,text} of pending) {
      if (fs.existsSync(file) && fs.readFileSync(file,'utf8') === text) fs.unlinkSync(file);
    }
    if (created && !fs.readdirSync(ops.dir).length) fs.rmdirSync(ops.dir);
  }
}

function execute(payload, publish, ops) {
  executeBatch([{target:targetFor(0),payload,text:checkedText(payload,title)}],publish,ops);
}

async function main(args) {
  if (args.length !== 1 || !['--dry-run','--publish','--preview'].includes(args[0])) throw Error('指定 --dry-run、--preview 或 --publish');
  const table = tabx(await readExcel(path.join(root,workbookName)));
  const parts = splitTable(table);
  console.log(workbookName,table.data.length,'行',table.schema.fields.length,'列');
  for (const {target,payload,text} of parts) console.log(target.title,payload.data.length,'行',Buffer.byteLength(text),'bytes');
  if (args[0] !== '--preview') executeBatch(parts,args[0]==='--publish');
}
if (require.main === module) main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports = {readExcel,tabx,execute,filename,validateReport,splitTable,executeBatch};
