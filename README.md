# 轻食记

个人用的饮食与训练记录网页App（PWA）。纯静态文件，部署在 Vercel（Framework: Other，无构建命令）。

- 饮食：扫条形码（Open Food Facts）、拍营养成分表（Claude API，密钥只存在手机本地）、手动输入
- 训练：按周导入计划（`plans/*.json`，`"type":"qsj-plan"`），记录每组重量次数，显示进步
- 数据保存在浏览器 localStorage，可在设置里导出备份
