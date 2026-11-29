# 高校学生活动全流程管理系统

五人按功能串行交付的 Web 项目。当前仓库已完成**第二增量：活动管理、发布与宣传页**，保留第一增量的登录、权限和 MySQL 基础。管理员可以创建、编辑、删除未开始活动，发布、撤回、重新发布和取消活动，生成公开宣传页及报名二维码。管理列表支持类型、状态、阶段和时间范围筛选，并显示真实的发布时间和有效报名人数。

第三增量的报名表、报名提交及凭证，第四增量的签到，第五增量的附件上传下载与统计导出仍由对应成员接入。宣传页已经预留报名挂载点及附件展示契约；当前不会模拟报名成功或提供无效的附件下载链接。

## 环境

- Node.js 20 或更高版本
- MySQL 8.0 或更高版本
- 浏览器：Chrome、Edge 等

项目使用 Express、`mysql2` 和本地二维码生成库 `qrcode`。数据库是数据唯一来源；`.env` 和 `node_modules` 不提交到 Git。二维码不依赖外部图片服务。

## 从空数据库启动

在 PowerShell 中进入仓库目录后执行：

```powershell
npm install
Copy-Item .env.example .env
```

编辑 `.env`，填写本机 MySQL 的 `DB_USER` 和 `DB_PASSWORD`。该用户需要创建数据库及建表权限。然后执行：

```powershell
npm run db:migrate
npm run db:seed-admin
npm start
```

浏览器打开 <http://localhost:3000>。`db:seed-admin` 默认创建 `demo_admin`，并在终端显示一次随机测试密码；请保存该密码。若要使用自己设定的密码，先在 `.env` 写入至少 12 位的 `ADMIN_PASSWORD`。重复执行种子脚本不会重置已有账号密码。

数据库迁移以文件名记录在 `schema_migrations` 表中，已执行的迁移不会再次运行。新功能请新增编号 SQL 文件，不要修改已经在其他成员电脑上执行过的迁移。

## 第一增量验收

1. `npm run db:migrate` 完成，`npm start` 输出本地地址；`GET /api/health` 返回 `ready`。
2. 使用种子脚本输出的账号和密码登录，进入管理页；刷新页面仍保持登录。
3. 错误密码返回 401；未登录访问 `/api/admin/overview` 返回 401。
4. 普通管理员访问 `/api/admin/maintenance` 返回 403。
5. 退出后，再访问 `/api/admin/overview` 返回 401。
6. `npm test` 运行自动化接口测试。

## 接口约定

所有接口统一返回 `{ "code": "...", "message": "...", "data": ... }`。失败时 `data` 为 `null`，并设置对应 HTTP 状态码。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/api/health` | 检查服务及数据库连接 |
| `POST` | `/api/auth/login` | 接收 `username`、`password`，设置 HttpOnly 会话 Cookie |
| `GET` | `/api/auth/me` | 返回当前账号的 `id`、`username`、`role` |
| `POST` | `/api/auth/logout` | 删除服务端会话并清除 Cookie |
| `GET` | `/api/admin/overview` | 验证管理员或维护人员登录状态 |
| `GET` | `/api/admin/maintenance` | 验证维护人员角色权限 |

后续管理接口先使用 `requireAuth(pool)`，再使用 `requireRole('admin', 'maintainer')`。访问某项活动时再使用 `requireActivityOwner(pool)`；普通管理员只能访问自己创建或通过 `activity_managers` 授权的活动，维护人员可以处理全部活动。不要仅靠页面隐藏按钮控制权限。

## 数据与后续交接

`001_initial_schema.sql` 已创建账号、会话、活动类型、活动、报名、签到、附件和操作日志表。后续成员在此基础上增加迁移和业务接口。活动的持久状态为 `draft`、`published`、`withdrawn`、`cancelled`；“报名截止”“进行中”“已结束”应由当前时间与活动时间计算，避免定时任务延迟使状态错误。

- 成员二（已完成）：活动创建、编辑、发布、撤回、宣传页和报名二维码。活动时间满足 `registration_deadline < starts_at < ends_at`，每个活动管理接口核验归属；新增 `002_activity_management.sql`，使用 `deleted_at` 软删除并保留已有报名。
- 成员三：公开报名必须在事务中检查活动状态、截止时间、名额和重复报名。`registrations` 表的有效手机号与学号唯一索引允许已取消的报名释放占用；报名凭证只保存哈希。
- 成员四：签到前检查有效报名、签到时段、手机号与凭证，并保证 `checkins` 唯一约束；签到表使用联合外键防止活动与报名不匹配。
- 成员五：统计按有效报名计算。导出名单时再次验证管理员权限与活动归属。

每位成员在自己的功能分支开发，提交代码、数据库迁移和可复现的验收步骤。功能跑通后创建 Pull Request；下一位从更新后的 `main` 开新分支。Git 传递的是代码和 SQL，不传递个人电脑上的 MySQL 数据。

## 第二增量升级与验收

已有第一增量的成员在更新代码后运行：

```powershell
npm ci
npm run db:migrate
npm start
```

迁移只新增 `deleted_at` 和相关索引，不重建表，不修改 `001`。不需要重新生成管理员账号。所有活动时间按**北京时间（Asia/Shanghai，UTC+08:00）**解释、存储和展示，不依赖 Node 进程所在时区。

1. 登录后新建活动，填写标题、类型、介绍、地点、人数上限以及报名截止、开始、结束时间。先保存草稿，公开接口此时返回 404。
2. 发布后点击“宣传 / 二维码”，复制宣传页、报名入口，或保存二维码。手机扫码进入 `/activities/:id`，不需要登录。
3. 添加已有报名数据后编辑标题、介绍、时间等信息，确认原报名仍在，有效报名人数正确。人数上限不能小于有效报名数；已取消报名不占用人数。
4. 撤回后打开原宣传页，看到“活动已撤回”且报名入口关闭；修改后可重新发布。到报名截止时入口关闭，取消后不能恢复发布。
5. 通过类型、状态、阶段和开始时间范围筛选，核对列表、发布时间和有效报名人数。
6. 删除未开始活动，列表移除、公开接口返回 404；数据库保留活动与原报名。已经开始的活动禁止编辑、删除和撤回。
7. 使用另一名无授权管理员访问该活动的详情、修改、删除、发布、撤回、取消和二维码接口，均返回 404。创建人、被授权管理员和维护人员可访问。
8. 在手机宽度下检查介绍换行、直播链接、时间和报名状态；页面每 15 秒更新，并在报名截止及重新切回页面时刷新。网络或状态读取失败时关闭入口，不继续显示旧活动内容。

### 手机扫码地址

电脑和手机需要能够访问同一个服务地址。本地联调可在 `.env` 中填写电脑的局域网地址（按实际地址修改）：

```dotenv
PUBLIC_BASE_URL=http://192.168.1.100:3000
```

留空时使用浏览器打开管理端的地址。`localhost` / `127.0.0.1` 仅指向扫码设备自身，不能用作跨设备宣传地址；管理端会提示本机链接不可供手机访问。配置地址后重启服务，再获取二维码。生产环境填写真实的 HTTPS 域名。

### 自动化验证

```powershell
npm test
# 按 .env 连接 MySQL，临时建立并清理独立测试库（需建库权限）。
npm run test:mysql
```

`npm test` 检查登录回归、权限基础、输入校验、北京时间解析及截止/开始/结束边界。真实 MySQL 测试默认跳过，由 `test:mysql` 显式运行；它只创建、删除自己生成的 `campus_activity_test_<进程号>_<时间戳>` 库，不使用业务库，覆盖归属权限、CRUD、筛选、生命周期、报名保留、人数限制、审计及实际二维码解码。

## 第二增量接口

继续沿用 `{ code, message, data }`。下表管理接口均需登录和管理员/维护人员角色；包含活动编号的接口另校验活动归属。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/api/admin/activity-types` | 活动类型字典 |
| `GET` | `/api/admin/activities` | 当前用户可管理的活动；返回 `{ items, total }` |
| `POST` | `/api/admin/activities` | 新建草稿，返回 201 |
| `GET` | `/api/admin/activities/:activityId` | 活动详情与有效报名人数 |
| `PUT` | `/api/admin/activities/:activityId` | 完整编辑表单字段，保留原报名及发布状态 |
| `DELETE` | `/api/admin/activities/:activityId` | 软删除未开始活动并关闭公开入口 |
| `POST` | `/api/admin/activities/:activityId/publish` | 发布草稿或重新发布已撤回活动 |
| `POST` | `/api/admin/activities/:activityId/withdraw` | 撤回尚未开始的已发布活动 |
| `POST` | `/api/admin/activities/:activityId/cancel` | 取消未结束且未取消的活动；取消不可恢复 |
| `GET` | `/api/admin/activities/:activityId/promotion` | 返回 `publicity_url`、`registration_url`、PNG `qr_data_url` |
| `GET` | `/api/public/activities/:activityId` | 免登录公开详情、报名入口状态和附件元数据 |
| `GET` | `/api/public/activities/:activityId/registration-status` | 免登录返回 `{ activity_id, open, reason, remaining, phase }` |

创建/编辑请求字段为 `type_id`、`title`、`description`、`location`、`capacity`、`registration_deadline`、`starts_at`、`ends_at`、可选的 `live_url`。`type_id` 和 `capacity` 使用 JSON 整数，时间支持 `YYYY-MM-DDTHH:mm[:ss]`（默认 UTC+08:00）或带明确时区的 ISO 时间。直播仅接受无账号密码的 HTTP(S) URL；介绍作为纯文本展示，避免 HTML 注入。

列表查询参数：`type_id`、`status`（`draft/published/withdrawn/cancelled`）、`phase`、`from`、`to`，其中 `from/to` 是活动**开始时间**的包含边界区间。`phase` 值为 `draft`、`withdrawn`、`cancelled`、`registration_open`、`registration_closed`、`ongoing`、`ended`。动态阶段实时计算，不写入持久状态。`registration.open` 还会检查剩余名额，`phase=registration_open` 不代表未满额。

从未发布的活动和已删除活动不公开。曾发布但撤回/取消的活动保留公开说明，入口关闭，让原链接持有人知道状态变化。发布和重新发布要求截止时间仍在未来，重新发布会更新 `published_at`。所有写入和对应 `audit_logs` 在同一事务内完成。

## 成员三、五联调约定

### 报名接入（成员三）

- 公开宣传页路径固定为 `/activities/:id`，报名链接固定为 `/activities/:id#registration`，二维码编码宣传页地址。后续接入表单不需要重新分发二维码。
- `public/activity.html` 的 `#registration-form` 为表单挂载点。在 `activity.js` 前引入自己的脚本，提供 `window.CampusRegistration.mount({ element, activity, refresh })`。挂载点只在服务器返回 `registration.open=true` 时显示；提交成功后调用 `refresh()` 更新名额。
- 页面状态变化会触发 `campus:registration-status` 自定义事件，`event.detail` 包含 `activity_id/open/reason/remaining/phase`；报名模块应同步禁用正在显示的表单。页面不使用本地缓存判断最终报名资格。
- 服务端报名事务必须先执行 `SELECT ... FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE`，再检查 `status='published'`、北京时间截止、容量、有效报名重复和名额。活动编辑、撤回、取消、删除也锁定同一活动行，从而串行化状态与人数变动。
- `src/activities.js` 导出 `registrationGate(activity, now)` 和 `findPublicActivity(db, id)` 供复用；`registration_count` 必须是事务中查询到的有效报名数。页面状态接口只能辅助展示，不能替代报名事务校验。

### 附件展示（成员五）

公开详情的 `attachments` 固定返回：

```json
[{ "id": 1, "filename": "活动资料.pdf", "size_bytes": 2048, "mime_type": "application/pdf", "download_url": null }]
```

当前读取已有附件元数据但不实现上传或下载，`download_url` 为 `null`，页面只显示文件名和大小。成员五在完成有状态校验的下载接口后填入同站路径（推荐 `/api/public/activities/:id/attachments/:attachmentId/download`），页面即可显示下载链接。公开数据禁止返回 `storage_path`；下载接口必须校验附件所属活动及公开状态，活动删除后不得继续通过旧链接下载。
