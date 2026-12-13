# 灰机Wiki的小工具

[批量图片上传工具说明](./doc/batch-upload-images.md)
[批量页面上传工具说明](./doc/batch-upload-pages.md)

## 同步图片仓库

安装 Git 后，在项目根目录运行以下任一命令。

```bash
npm run get:img                    # 同步两个仓库
npm run get:img -- 5etools-img      # 只同步 5etools-img
npm run get:img -- homebrew-img     # 只同步 homebrew-img
```

首次下载会在 `images/` 下的 `.partial` 临时目录分批保存数据，中断后重新运行同一条命令即可继续。下载完成后目录为 `images/5etools-img` 和 `images/homebrew-img`，以后只获取新提交并快进更新。仓库有本地修改或分支分叉时会停止。

每次成功后覆盖 `images/img-replace.json`。首次列出全部支持的图片，之后只列本次所选仓库新增、修改或改名后的图片。自制资源只取 `homebrew-img/img/` 下的图片。删除的图片不会触发维基删除。清单中的 `commits` 保存各仓库的同步位置，删除清单将导致下次重新列出全部图片。

需要上传时，请在下次同步覆盖清单前运行以下命令。同步本身不会上传。

```bash
npm run upload:update -- -s ./images --dry-run
npm run upload:update -- -s ./images
```

### 致谢

[灰机wiki Node Api库](https://www.npmjs.com/package/huijiwiki-api)


## 删除误上传的纯玩家自制 JSON 页

在工具根目录执行。默认只扫描 get:json 配置对应的本地 JSON，未登录也可以预演。

```powershell
npm run get:json:delete-homebrew
npm run get:json:delete-homebrew -- --file variantrule
```

清单位于 logs/delete-homebrew-<摘要>.tsv。第二条仅选取 variantrule 一级目录。按原上传规则计算 Data: 标题，仅选顶层 ishomebrew 为布尔值 true 且 ispartnered 缺省或为 false 的资源。嵌套引用、合作方、标题碰撞和普通 Wiki 正文不在删除范围内。清单里的候选数量不代表线上实际存在的数量。

需要实际执行时，在同一预演命令后追加 --execute（全量命令须使用 npm 参数分隔符，即 npm run get:json:delete-homebrew -- --execute）。先核对站点、数量和清单，再在交互终端输入提示的完整确认词。--dry-run 不能与 --execute 混用。清理与上传不应同时运行。

每页复核机器人、管理员身份和 delete 权限，按最新版本内容复核自制标记和资源标识。缺页、合作方和不一致的页面跳过。异常即停止，逐条记录到 logs 下独立的 .log 文件，不修改上传进度、映射正文和本地 JSON。删除不会自动回滚。中断后先查看日志，重新预演并确认后可以再次运行，已不存在的页面会跳过。后续若重新上传原始输出，仍会上传自制资源。
