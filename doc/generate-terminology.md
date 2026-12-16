# 术语表生成

在 huijiwiki-tools 根目录使用 Node.js 和 Git 运行。生成命令只写入本地。Git 忽略整个 `terms/` 目录，首次使用请运行 `npm run terms` 下载数据并生成工作簿。

- `npm run terms` 同步 [5etools-cn](https://github.com/tjliqy/5etools-cn/tree/main/docs) 的 main 分支，仅检出 terms/docs，按文件名时间选择最新的 terms-YYYYMMDD-HHMMSS.json，覆盖生成 terms/Data_Terms.tabx.xlsx。
- `npm run terms -- --offline` 直接使用已下载的快照。
- `npm run terms -- "./terms-20261015-105551.json"` 使用指定的同格式快照，跳过同步。
- 所有生成方式只输出一个完整的 terms/Data_Terms.tabx.xlsx。

首次使用请运行 npm install 安装依赖。工作簿按灰机样表包含 data 和 fields 两张表。fields 表按 data 列顺序记录 name、type、title_zh、title_en，上传时读取中英文标题并校验键名和类型。data 表的第一列是 datatype，所有行固定为字符串 term，其后是 13 个原始英文字段，包括 modified_reson。冻结首行和前三列，支持筛选。modified_by 和 to_be_discussed 为数字，时间保留原文，空值显示为空白。保留重复和多译，去除终端控制序列，连续制表符和换行替换为一个空格。

## 术语查询与数据上传

本地仍是一个 Data_Terms.tabx.xlsx，包含 data 和 fields。上传时清理文本两端空白，拒绝超过 400 字符的单元格，不截断原文。上传器将全部 14 列按原行序分配到 Data:Terms.tabx、Data:Terms-2.tabx、Data:Terms-3.tabx、Data:Terms-4.tabx。优先均分行数，若某页超过 2,097,152 字节，改按 UTF-8 字节数分配。四页仍放不下时停止，不丢弃词条或字段。

- `npm run terms:preview` 显示四页的行数和实际提交字节数。
- `npm run terms:dry-run` 检查每页内容，通过更新器逐页预演。
- `npm run terms:upload` 执行正式上传。所有变更页均需先预演通过，复查后逐页上传并回读。四页不能同时生效，若中断，请使用同一工作簿重试，已一致的页面会跳过。

查询页使用 D:/wiki/wikitext/dnd/术语查询.wiki 的 Gsearch，匹配四个页面的行 ID。旧页面需要单独更新。不要将隐藏条件中的十六进制转义改回冒号，Lua 会截断条件。另需模板 译名查询表格、译名查询条目。

使用 Node.js 22+ 与已登录 dnd 的 HuijiWiki Updater。HUIJI_UPDATER 指定可执行文件，HUIJI_WORKSPACE 指定工作区（默认 D:/wiki/js/dnd）。CLI 从 workspace/pages/ 读取暂存文件。发布前核实修改者信息和许可，默认省略 license，与灰机新建表结构一致。仅在明确授权时设置 TERMS_LICENSE，工具会拒绝灰机不支持的代码。只有完整匹配灰机默认示例的表格可豁免表头检查。
