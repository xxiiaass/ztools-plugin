# 看板服务

独立 Node 服务，给 PC 插件和手机 PWA 存数据。手机静态页挂在 `/m/`，无需 token；`/api` 必须带 `Authorization: Bearer <token>`。

## 本地运行与测试

```bash
npm install
KANBAN_TOKEN=local-test PORT=3002 node server.js
npm test
```

默认数据库是 `kanban-server/data/board.db`。测试使用临时数据库，TLS 测试通过本机 `openssl` 生成临时证书，不依赖线上密钥。

## 可选 HTTPS

同时配置 `TLS_KEY_FILE` 和 `TLS_CERT_FILE` 时入口启用 HTTPS，最低 TLS1.2；均不配置时保持 HTTP。只配一个会拒绝启动。

```bash
TLS_KEY_FILE=/path/to/privkey.pem \
TLS_CERT_FILE=/path/to/fullchain.pem \
KANBAN_TOKEN=local-test PORT=3010 node server.js
```

必须使用对应域名的可信证书，TLS_CERT_FILE 应包含完整证书链。证书绑定域名而不是端口，同域名的测试与生产可使用同一证书的独立副本，但续期时必须同步两份并分别重启对应看板进程。

## kevinxia.online 部署约定

- 生产：PM2 `kanban`，端口3010，代码 `/root/projects/kanban`，数据库 `/root/projects/kanban/data/board.db`，手机静态目录 `/root/projects/kanban-mobile`。
- 测试：PM2 `kanban-test`，端口7010，独立代码、数据库、token；`KANBAN_WEEKLY=0`。
- 生产证书目录 `/root/projects/kanban/tls/live`，生产运行参数 `/root/projects/kanban/runtime.env`（权限600）。不把密钥、token、数据库上传Git。
- 生产手机入口 `https://kevinxia.online:3010/m/`，连接地址 `https://kevinxia.online:3010`（不带 `/m/`），正式token保持不变。旧HTTP3010不再可用，PC插件连接地址也要更新。
- `/root/ecosystem.config.js` 是PM2配置事实来源；共享 `/root/pm2-launcher.mjs` 兼容入口的直接运行守卫。业务目录并非Git仓库，不要在那里运行git pull。
- 必须使用 Node v20.19.4；服务器保留 better-sqlite3 10.1.0、Express4.21.2、nodemailer6.10.1，避免无版本npm install升级到服务器无法编译的原生依赖。开发机仍按package.json安装。
- 发布先备份一致性数据库、代码、运行参数，部署Git提交对应源码及静态文件，不覆盖数据和依赖，再只重启被授权的单个应用。

```bash
export PATH=/root/.nvm/versions/node/v20.19.4/bin:/usr/local/node/bin:$PATH
node /usr/local/node/bin/pm2 restart /root/ecosystem.config.js --only kanban --update-env
node /usr/local/node/bin/pm2 save
```

除明确授权外，不修改或重启其他服务；80/443的`www`及3000记账服务保持原状。不要使用systemd重启已经迁移至PM2的业务。

## 每周备份

生产每周一09:00（亚洲/上海）把一个`board.db`发到邮箱，配置在数据库`meta.smtp`。第一次没有SMTP时只读 `/root/projects/bookkeeping/data/zhangben.db` 的`settings.smtp`并复制，路径可由`BOOKKEEPING_DB`覆盖。测试设`KANBAN_WEEKLY=0`关闭周邮件。发布不得从测试复制SMTP或数据库覆盖生产。

## 证书续期

当前采用DNS-01手动验证，不具备无人值守续期。签发/续期状态在测试专属`/root/projects/kanban-test/tls`，续签完成后校验域名、证书链与私钥匹配，再独立更新测试和生产证书副本。不得占用或修改正式80/443来验证证书。
