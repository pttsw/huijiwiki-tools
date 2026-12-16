const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execute, tabx, readExcel, filename } = require('../tools/upload-terms');
const { save, convert } = require('../tools/generate-terminology');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dndterms-'));
  t.after(()=>fs.rmdirSync(dir));
  const calls = [];
  return {dir, calls, preview(){return this.remote || null;},
    push(dry){
      calls.push(dry);
      if (!dry) this.remote=JSON.parse(fs.readFileSync(path.join(dir,filename),'utf8'));
    }};
}
const input={en:'Bear',cn:'熊',category:'',category_label:'',source:'',source_label:'',note:'',to_be_discussed:0,to_be_discussed_label:'已确定',modified_at:'',modified_by:1,modified_by_nickname:null,modified_reson:''};
const table=convert({count:2,items:[input,{...input,cn:'白熊'}]});
test('Excel readback preserves translations and numeric flags',async t=>{
  const {dir}=fixture(t);
  const file=path.join(dir,'Data_Terms.tabx.xlsx');
  try{
    await save(file,table);
    const read=await readExcel(file);
    assert.deepEqual(read.schema,table.schema);
    const book=await new (require('exceljs').Workbook)().xlsx.readFile(file);
    assert.deepEqual(book.worksheets.map(s=>s.name),['data','fields']);
    const meta=book.getWorksheet('fields');
    assert.deepEqual(meta.getRow(1).values.slice(1),['name','type','title_zh','title_en']);
    meta.getCell('C3').value='英文原名';
    await book.xlsx.writeFile(file);
    assert.equal((await readExcel(file)).schema.fields[1].title.zh,'英文原名');
    book.getWorksheet('data').getCell('A2').value='wrong';
    await book.xlsx.writeFile(file);
    await assert.rejects(readExcel(file),/datatype 必须为 term/);
    book.getWorksheet('data').getCell('A2').value='term';
    meta.getCell('B2').value='number';
    await book.xlsx.writeFile(file);
    await assert.rejects(readExcel(file),/fields 第 2 行/);
    assert.deepEqual(read.data.map(row=>[row[1],row[2],row[8]]),[['Bear','熊',0],['Bear','白熊',0]]);
  }finally{fs.unlinkSync(file);}
});
test('one tabx with typed fields, duplicate translations and safe template values',()=>{
  const payload=tabx(table);
  assert.equal(payload.schema.fields.length,14);
  assert.equal(payload.schema.fields[8].type,'number');
  assert.deepEqual(payload.data.map(row=>row[2]),['熊','白熊']);
  const special=tabx(convert({count:1,items:[{...input,cn:'龙裔 {{color}}'}]}));
  assert.equal(special.data[0][2],'龙裔 &#123;&#123;color&#125;&#125;');
});
test('dry run stages one page and never publishes',t=>{
  const ops=fixture(t);
  execute(tabx(table),false,ops);
  assert.deepEqual(ops.calls,[true]);
  assert.equal(ops.remote,undefined);
  assert.deepEqual(fs.readdirSync(ops.dir),[]);
});
test('publish after dry run then verify and skip unchanged table',t=>{
  const ops=fixture(t), data=tabx(table);
  execute(data,true,ops);
  assert.deepEqual(ops.remote,data);
  execute(data,true,ops);
  assert.deepEqual(ops.calls,[true,false]);
});
test('reject remote change or empty preview before publishing',t=>{
  const ops=fixture(t);
  ops.push=dry=>{assert(dry);ops.remote={changed:true};};
  assert.throws(()=>execute(tabx(table),true,ops),/远端已变化/);
  ops.remote=null;
  ops.push=dry=>{assert(dry);throw Error('没有确认唯一目标');};
  assert.throws(()=>execute(tabx(table),true,ops),/没有确认唯一目标/);
});
test('never replace an existing local copy',t=>{
  const ops=fixture(t),file=path.join(ops.dir,filename);
  fs.writeFileSync(file,'existing');
  assert.throws(()=>execute(tabx(table),true,ops),/EEXIST/);
  assert.equal(fs.readFileSync(file,'utf8'),'existing');
  fs.unlinkSync(file);
});
test('Updater 3.2.9 returns the dry-run plan in skipped, never accept empty or unrelated results',()=>{
  const {validateReport}=require('../tools/upload-terms');
  const target={title:'Data:Terms.tabx',reason:'dry-run 待上传',action:'edit'};
  const report={site:'dnd',pushed:[],skipped:[target],errors:[],conflicts:[]};
  validateReport(report,true);
  assert.throws(()=>validateReport({...report,skipped:[]},true));
  assert.throws(()=>validateReport({...report,skipped:[{...target,title:'Data:Terms.json'}]},true));
  assert.throws(()=>validateReport({...report,skipped:[target,target]},true));
  assert.throws(()=>validateReport(report,false));
});
test('only the exact new tabx sample bypasses header mismatch',t=>{
  const ops=fixture(t);
  ops.remote={description:{en:'table description'},sources:'Copied from [http://example.com Example Data Source]',schema:{fields:[{name:'header1',type:'number',title:{en:'header 1'}},{name:'header2',type:'string',title:{en:'header 2'}}]},data:[[42,'peace']]};
  execute(tabx(table),false,ops);
  ops.remote.data[0][1]='edited';
  assert.throws(()=>execute(tabx(table),true,ops),/远端表头不同/);
  assert.deepEqual(ops.calls,[true]);
});
test('reject oversized UTF-8 content before contacting the updater',t=>{
  const ops=fixture(t);
  ops.preview=()=>assert.fail('unexpected preview');
  const payload=tabx(table);
  payload.data[0][0]='译'.repeat(700000);
  assert.throws(()=>execute(payload,false,ops),/超过灰机单页上限/);
  assert.deepEqual(ops.calls,[]);
});
test('four tabx pages retain row order and columns within the byte limit',()=>{
  const {splitTable}=require('../tools/upload-terms');
  const data=tabx(table);
  data.data=Array.from({length:8},(_,i)=>[i<2?'译'.repeat(360000):String(i),...data.data[0].slice(1)]);
  const parts=splitTable(data);
  assert.deepEqual(parts.map(p=>p.target.title),['Data:Terms.tabx','Data:Terms-2.tabx','Data:Terms-3.tabx','Data:Terms-4.tabx']);
  assert.deepEqual(parts.flatMap(p=>p.payload.data),data.data);
  for(const part of parts){
    assert.equal(part.payload.schema.fields.length,14);
    assert.ok(Buffer.byteLength(part.text)<=2097152);
  }
});
test('all four dry runs must pass before first write, then verify and resume',t=>{
  const {splitTable,executeBatch}=require('../tools/upload-terms');
  const data=tabx(table);
  data.data=data.data.concat(data.data);
  const parts=splitTable(data),ops=fixture(t),remote=new Map();
  ops.preview=target=>remote.get(target.title)||null;
  ops.push=(dry,n,target)=>{
    assert.equal(n,1);
    ops.calls.push(dry);
    if(dry && target.title==='Data:Terms-4.tabx' && ops.calls.length===4) throw Error('fourth failed');
    if(!dry)remote.set(target.title,JSON.parse(fs.readFileSync(path.join(ops.dir,target.filename))));
  };
  assert.throws(()=>executeBatch(parts,true,ops),/fourth failed/);
  assert.equal(remote.size,0);
  assert.deepEqual(fs.readdirSync(ops.dir),[]);
  executeBatch(parts,true,ops);
  assert.deepEqual(ops.calls.slice(4),[true,true,true,true,false,false,false,false]);
  assert.equal(remote.size,4);
  executeBatch(parts,true,ops);
  assert.equal(ops.calls.length,12);
});
test('omit unspecified license and reject unsupported license before upload',()=>{
  assert.equal(Object.hasOwn(tabx(table,''),'license'),false);
  assert.equal(tabx(table,'CC-BY-SA-4.0').license,'CC-BY-SA-4.0');
  assert.throws(()=>tabx(table,'CC-BY-NC-SA-4.0'),/灰机不支持/);
});
test('sanitize all tabx strings without mutating Excel data or truncating long fields',()=>{
  const data=convert({count:1,items:[{...input,en:'fragmentation grenade ',cn:' 手榴弹',modified_reson:' test '}]});
  const r=tabx(data).data[0];
  assert.deepEqual([r[1],r[2],r[13]],['fragmentation grenade','手榴弹','test']);
  assert.equal(data.data[0][1],'fragmentation grenade ');
  data.data[0][13]='字'.repeat(401);
  assert.throws(()=>tabx(data),/400/);
});
test('allow legacy schema only when it exactly matches the original 13 fields',t=>{
  const ops=fixture(t),payload=tabx(table);
  ops.remote={...payload,schema:{fields:payload.schema.fields.slice(1)},data:payload.data.map(r=>r.slice(1))};
  execute(payload,false,ops);
  assert.deepEqual(ops.calls,[true]);
  ops.remote.schema.fields=ops.remote.schema.fields.slice(1);
  assert.throws(()=>execute(payload,false,ops),/远端表头不同/);
});
