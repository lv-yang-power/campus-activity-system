# 高校学生活动全流程管理系统

五人按功能串行交付的 Web 项目。当前仓库是**第一增量**：可启动的项目、MySQL 初始化脚本、管理员登录与退出、服务端会话和权限校验。活动创建、报名、签到、统计将在后续增量加入；当前管理页只显示真实的登录状态，不展示虚构的活动数据。

## 环境

- Node.js 20 或更高版本
- MySQL 8.0 或更高版本
- 浏览器：Chrome、Edge 等

项目使用 Express 和 `mysql2`。数据库是数据唯一来源；`.env` 和 `node_modules` 不提交到 Git。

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

- 成员二：新增活动创建、编辑、发布、撤回、宣传页和报名二维码。活动时间必须满足 `registration_deadline < starts_at < ends_at`，并在每个活动管理接口核验归属。
- 成员三：公开报名必须在事务中检查活动状态、截止时间、名额和重复报名。`registrations` 表的有效手机号与学号唯一索引允许已取消的报名释放占用；报名凭证只保存哈希。
- 成员四：签到前检查有效报名、签到时段、手机号与凭证，并保证 `checkins` 唯一约束；签到表使用联合外键防止活动与报名不匹配。
- 成员五：统计按有效报名计算。导出名单时再次验证管理员权限与活动归属。

每位成员在自己的功能分支开发，提交代码、数据库迁移和可复现的验收步骤。功能跑通后创建 Pull Request；下一位从更新后的 `main` 开新分支。Git 传递的是代码和 SQL，不传递个人电脑上的 MySQL 数据。
