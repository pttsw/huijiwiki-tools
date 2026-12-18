### 清理模组旧译名

在本目录打开终端，启动已登录 dnd 的 HuijiWiki Updater。用 `npm run clean:adventures` 只读预
演，用 `npm run clean:adventures -- --apply` 核对清单并按提示输入确认文字。端口自动检测失败时可
设置环境变量 `HUIJI_UPDATER_PORT`。

先发布新译名首页、正文、英文名和 ID 重定向，并同步 Data:adventurelist.json。清理命令只通过更新器
读取和删除页面，不负责上传。它从配置的 output_page 和相邻 output 目录读取当前标题，核验 IMR「重
建炼狱机器」、XMtS「X标记了位置」及 IMR 四个旧章名组合。已不存在的标题跳过，不按正文关键词或前缀
通删。

新页、重定向未就绪或旧页与生成模板不一致时跳过整本。确认后重新核验，用临时目录内的 titles.txt 提
交 batch_delete，随后逐页复查。遇到超时先检查更新器任务，避免重复提交。未收录的历史别名或独立手写
子页不在清单内。