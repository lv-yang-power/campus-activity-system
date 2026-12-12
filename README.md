# 高校学生活动全流程管理系统

五人按功能串行交付的 Web 项目。当前仓库已接入**第五增量：附件上传下载与统计导出**，保留前四个增量的登录、权限、MySQL 基础、活动管理、发布与宣传页、公开报名及扫码签到。

管理员可以上传活动资料，在名单页面查看有效报名与签到统计，并导出 CSV 名单。公开宣传页提供受活动状态约束的附件下载；活动删除后旧链接失效。统计排除已取消报名，导出接口独立检查登录、角色和活动归属。

## 环境

- Node.js 20 或更高版本
- MySQL 8.0 或更高版本
- 浏览器：Chrome、Edge 等

项目使用 Express、mysql2 和本地二维码生成库 qrcode。数据库是数据唯一来源；.env 和 node_modules 不提交到 Git。二维码不依赖外部图片服务。

## 从空数据库启动

在 PowerShell 中进入仓库目录后执行：

    npm install
    Copy-Item .env.example .env

如果使用 CMD，复制配置文件的命令是 `copy .env.example .env`。已有 .env 时保留原配置，按需要更新其中的管理员初始化账号。

编辑 .env，填写本机 MySQL 的 DB_USER 和 DB_PASSWORD。该用户需要创建数据库及建表权限。然后执行：

    npm run db:migrate
    npm run db:seed-admin
    npm start

浏览器打开 <http://localhost:3000>。本地课程演示的默认登录账号为 **admin**，密码为 **123456**；db:seed-admin 使用 bcrypt 哈希保存密码。可通过 .env 中的 ADMIN_USERNAME、ADMIN_PASSWORD 自定义初始化账号。重复执行种子脚本不会修改已有账号或重置密码，更新 Git 代码也不会自动更改现有数据库中的账号。

NODE_ENV=production 时，自定义 ADMIN_PASSWORD 必须至少 12 位；未设置密码则生成随机密码并在初始化终端显示。

数据库迁移以文件名记录在 schema_migrations 表中，已执行的迁移不会再次运行。新功能请新增编号 SQL 文件，不要修改已经在其他成员电脑上执行过的迁移。

## 数据库如何交接

Git 同步代码、数据库建表/升级 SQL 和初始化脚本，不同步运行中的 MySQL 数据库。更换电脑或其他成员拉取代码后，需要自行安装并启动 MySQL，复制 .env.example 为 .env，填写各自的 MySQL 账号密码，再运行 `npm run db:migrate` 和 `npm run db:seed-admin`。新库即可使用 admin / 123456 登录，已有库不会因重新初始化丢失数据。

MySQL 账号 DB_USER / DB_PASSWORD 用于连接数据库，和网页登录账号 ADMIN_USERNAME / ADMIN_PASSWORD 是两套凭据；各台电脑的数据库密码可以不同。本机 .env、MySQL 数据目录、真实报名记录与上传附件不提交到 Git。

当前电脑上的账号、活动和报名记录已保存在本机 MySQL，关闭客户端、服务或网站均不会删除。若要把现有数据一并交给其他人，应单独导出所用数据库的 SQL 备份，在对方 MySQL 中导入，并同时复制 storage/attachments/ 附件目录；仅拉取代码会创建空的业务表，不会带上这台电脑的业务数据。

## 第一增量验收

1. npm run db:migrate 完成，npm start 输出本地地址；GET /api/health 返回 ready。
2. 使用种子脚本输出的账号和密码登录，进入管理页；刷新页面仍保持登录。
3. 错误密码返回 401；未登录访问 /api/admin/overview 返回 401。
4. 普通管理员访问 /api/admin/maintenance 返回 403。
5. 退出后，再访问 /api/admin/overview 返回 401。
6. npm test 运行自动化接口测试。

## 接口约定

所有接口统一返回 { "code": "...", "message": "...", "data": ... }。失败时 data 为 null，并设置对应 HTTP 状态码。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | /api/health | 检查服务及数据库连接 |
| POST | /api/auth/login | 接收 username、password，设置 HttpOnly 会话 Cookie |
| GET | /api/auth/me | 返回当前账号的 id、username、role |
| POST | /api/auth/logout | 删除服务端会话并清除 Cookie |
| GET | /api/admin/overview | 验证管理员或维护人员登录状态 |
| GET | /api/admin/maintenance | 验证维护人员角色权限 |

后续管理接口先使用 requireAuth(pool)，再使用 requireRole('admin', 'maintainer')。访问某项活动时再使用 requireActivityOwner(pool)；普通管理员只能访问自己创建或通过 activity_managers 授权的活动，维护人员可以处理全部活动。不要仅靠页面隐藏按钮控制权限。

## 数据与后续交接

001_initial_schema.sql 已创建账号、会话、活动类型、活动、报名、签到、附件和操作日志表。后续成员在此基础上增加迁移和业务接口。活动的持久状态为 draft、published、withdrawn、cancelled；“报名截止”“进行中”“已结束”应由当前时间与活动时间计算，避免定时任务延迟使状态错误。

- 成员二（已完成）：活动创建、编辑、发布、撤回、宣传页和报名二维码。活动时间满足 registration_deadline < starts_at < ends_at，每个活动管理接口核验归属；新增 002_activity_management.sql，使用 deleted_at 软删除并保留已有报名。
- 成员三（已完成）：公开报名在事务中检查活动状态、截止时间、名额和重复报名；凭证只保存 SHA-256 摘要，取消报名释放名额并让原凭证失去签到资格；新增 003_registration.sql，只补报名名单与手机号反查索引。
- 成员四（已完成）：签到前检查活动发布状态、签到时段、手机号与有效报名凭证；新增 004_checkin.sql 保存签到时段和二维码模式；重复提交返回首次签到时间，动态二维码令牌由服务端签名并校验有效期。
- 成员五（已接入）：本地附件上传与受控下载、有效报名与签到统计、CSV 名单导出。导出名单时再次验证管理员权限与活动归属；复用已有附件表，无新增迁移。

每位成员在自己的功能分支开发，提交代码、数据库迁移和可复现的验收步骤。功能跑通后创建 Pull Request；下一位从更新后的 main 开新分支。Git 传递的是代码和 SQL，不传递个人电脑上的 MySQL 数据。

## 第二增量升级与验收

已有第一增量的成员在更新代码后运行：

    npm ci
    npm run db:migrate
    npm start

迁移只新增 deleted_at 和相关索引，不重建表，不修改 001。不需要重新生成管理员账号。所有活动时间按**北京时间（Asia/Shanghai，UTC+08:00）**解释、存储和展示，不依赖 Node 进程所在时区。

1. 登录后新建活动，填写标题、类型、介绍、地点、人数上限以及报名截止、开始、结束时间。先保存草稿，公开接口此时返回 404。
2. 发布后点击“宣传 / 二维码”，复制宣传页、报名入口，或保存二维码。手机扫码进入 /activities/:id，不需要登录。
3. 添加已有报名数据后编辑标题、介绍、时间等信息，确认原报名仍在，有效报名人数正确。人数上限不能小于有效报名数；已取消报名不占用人数。
4. 撤回后打开原宣传页，看到“活动已撤回”且报名入口关闭；修改后可重新发布。到报名截止时入口关闭，取消后不能恢复发布。
5. 通过类型、状态、阶段和开始时间范围筛选，核对列表、发布时间和有效报名人数。
6. 删除未开始活动，列表移除、公开接口返回 404；数据库保留活动与原报名。已经开始的活动禁止编辑、删除和撤回。
7. 使用另一名无授权管理员访问该活动的详情、修改、删除、发布、撤回、取消和二维码接口，均返回 404。创建人、被授权管理员和维护人员可访问。
8. 在手机宽度下检查介绍换行、直播链接、时间和报名状态；页面每 15 秒更新，并在报名截止及重新切回页面时刷新。网络或状态读取失败时关闭入口，不继续显示旧活动内容。

### 手机扫码地址

电脑和手机需要能够访问同一个服务地址。本地联调可在 .env 中填写电脑的局域网地址（按实际地址修改）：

    PUBLIC_BASE_URL=http://192.168.1.100:3000

留空时使用浏览器打开管理端的地址。localhost / 127.0.0.1 仅指向扫码设备自身，不能用作跨设备宣传地址；管理端会提示本机链接不可供手机访问。配置地址后重启服务，再获取二维码。生产环境填写真实的 HTTPS 域名。

### 扫码分享宣传页

已发布的活动打开 **管理 → 扫码分享宣传页**，也可以从活动列表的“更多操作”进入。弹窗展示活动名称和宣传页二维码，支持复制链接、保存二维码 PNG 与预览宣传页；手机扫码可直接查看活动详情，并在报名开放时填写报名表，无需登录。

分享码使用当前站点的手机访问地址；公网模式启动时自动使用本次 HTTPS 隧道地址。临时域名重启后请重新生成分享码。草稿需先发布，生成失败时可在弹窗重试；宣传页继续遵守活动撤回、取消及报名截止规则。

### 公网穿透：手机使用流量扫码

完成数据库初始化后，先关闭原来的 `npm start`，再执行：

    npm run start:public

Windows 也可以双击项目根目录的 **启动手机扫码.cmd**。首次从 Cloudflare 官方 GitHub 发布下载 `cloudflared`，核对官方 SHA-256 后缓存到 `.bin/`；这个目录已忽略，不提交程序文件。如果已有安装，可在 `.env` 设置 `CLOUDFLARED_PATH` 为程序完整路径。

命令自动启动项目和 Cloudflare Quick Tunnel，电脑继续打开 <http://localhost:3000> 管理活动。终端会显示本次 `https://…trycloudflare.com` 地址，并通过进程环境自动传给二维码生成接口，无需改 `.env` 或手动复制 IP。重新打开或刷新活动的签到码/报名码，手机即可通过 Wi-Fi 或流量扫码访问。

公网入口仅转发公开活动、报名、签到和受控附件下载；登录、管理后台、参与者名单与管理接口保留在本地。签到仍检查活动状态、签到时段、有效报名凭证和动态令牌，网穿不放宽签到规则。

保持命令窗口运行，按 **Ctrl+C** 同时关闭隧道和项目。每次启动临时域名都会变化，旧二维码随旧隧道关闭而失效，必须刷新二维码。此方式不要求 Cloudflare 账号或域名，适合课程演示和联调；长期固定地址应使用正式部署或命名隧道。参见 [Cloudflare Quick Tunnels 文档](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)。如果当前网络无法连接 Cloudflare，会明确报告失败，不会生成一个假公网地址；可换网络后重试。

### 自动化验证

    npm test
    # 按 .env 连接 MySQL，临时建立并清理独立测试库（需建库权限）。
    npm run test:mysql

npm test 检查登录回归、权限基础、输入校验、北京时间解析及截止/开始/结束边界。真实 MySQL 测试默认跳过，由 test:mysql 显式运行；它只创建、删除自己生成的 campus_activity_test_<进程号>_<时间戳> 库，不使用业务库，覆盖归属权限、CRUD、筛选、生命周期、报名保留、人数限制、审计及实际二维码解码。

## 第二增量接口

继续沿用 { code, message, data }。下表管理接口均需登录和管理员/维护人员角色；包含活动编号的接口另校验活动归属。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | /api/admin/activity-types | 活动类型字典 |
| GET | /api/admin/activities | 当前用户可管理的活动；返回 { items, total } |
| POST | /api/admin/activities | 新建草稿，返回 201 |
| GET | /api/admin/activities/:activityId | 活动详情与有效报名人数 |
| PUT | /api/admin/activities/:activityId | 完整编辑表单字段，保留原报名及发布状态 |
| DELETE | /api/admin/activities/:activityId | 软删除未开始活动并关闭公开入口 |
| POST | /api/admin/activities/:activityId/publish | 发布草稿或重新发布已撤回活动 |
| POST | /api/admin/activities/:activityId/withdraw | 撤回尚未开始的已发布活动 |
| POST | /api/admin/activities/:activityId/cancel | 取消未结束且未取消的活动；取消不可恢复 |
| GET | /api/admin/activities/:activityId/promotion | 返回 publicity_url、registration_url、PNG qr_data_url |
| GET | /api/public/activities/:activityId | 免登录公开详情、报名入口状态和附件元数据 |
| GET | /api/public/activities/:activityId/registration-status | 免登录返回 { activity_id, open, reason, remaining, phase } |

创建/编辑请求字段为 type_id、title、description、location、capacity、registration_deadline、starts_at、ends_at、可选的 live_url。type_id 和 capacity 使用 JSON 整数，时间支持 YYYY-MM-DDTHH:mm[:ss]（默认 UTC+08:00）或带明确时区的 ISO 时间。直播仅接受无账号密码的 HTTP(S) URL；介绍作为纯文本展示，避免 HTML 注入。

列表查询参数：type_id、status（draft/published/withdrawn/cancelled）、phase、from、to，其中 from/to 是活动**开始时间**的包含边界区间。phase 值为 draft、withdrawn、cancelled、registration_open、registration_closed、ongoing、ended。动态阶段实时计算，不写入持久状态。registration.open 还会检查剩余名额，phase=registration_open 不代表未满额。

从未发布的活动和已删除活动不公开。曾发布但撤回/取消的活动保留公开说明，入口关闭，让原链接持有人知道状态变化。发布和重新发布要求截止时间仍在未来，重新发布会更新 published_at。所有写入和对应 audit_logs 在同一事务内完成。

## 第三增量升级与验收

已有前两增量的成员在更新代码后运行：

    npm ci
    npm run db:migrate
    npm start

003_registration.sql 只给 registrations 补两个索引（activity_id + registered_at、phone），不重建表、不改列，已有报名数据原样保留。不依赖新增环境变量。

1. 发布会后的活动，用手机扫码打开宣传页，**不登录**直接填姓名、手机号、学号（选填）、学院提交，看到“报名成功”和一次性的报名凭证；页面顶部名额同步减一。
2. 同一手机号再提交一次，被拦截并给出“去查询我的报名”的引导；同一活动内填入已被使用的学号同样被拦截，学号留空则可以多人同时报名。
3. 把活动名额改到只剩 1 个，用两台设备同时提交，只有一人成功，另一人得到“报名名额已满”；名单里的有效报名数与名额一致。
4. 报名截止时间过后、活动被撤回或取消后，宣传页的提交按钮消失并提示原因，但查询/取消入口仍可用；已删除的活动整页 404。
5. 输入凭证查询，看到脱敏手机号、学号、学院、报名时间与报名编号；凭凭证取消报名，名额立刻回到可报数，再查状态变为“已取消”，重复取消返回 409。
6. 取消后同一手机号可以重新报名并获得**新的**凭证；旧凭证仍能查到那条已取消的记录，但其状态不是 active，因此不能用于签到。
7. 管理端每张活动卡片上的“报名名单 · 已报/名额”打开名单弹窗，顶部显示有效报名、已签到、未签到、已取消、剩余名额；按状态筛选、按姓名/手机号/学号/学院搜索均可命中。
8. 用无授权的管理员账号请求 /api/admin/activities/:id/registrations 返回 404；未登录返回 401；维护人员可查看全部活动。

### 第三增量接口

继续沿用 { code, message, data }。公开接口无需登录，只按来源地址做宽松限流（每人 10 分钟 120 次报名、300 次查询），不依赖 Cookie。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| POST | /api/public/activities/:activityId/registrations | 提交报名，成功返回 201、registration、一次性 credential 和 remaining |
| POST | /api/public/activities/:activityId/registrations/query | 用 { credential } 查询自己的报名，返回脱敏信息、can_cancel 和活动剩余名额 |
| POST | /api/public/activities/:activityId/registrations/cancel | 用 { credential } 取消自己的报名，返回 cancelled_at 和 remaining |
| GET | /api/admin/activities/:activityId/registrations | 报名名单；参数 status=all\|active\|cancelled、keyword |

报名请求字段为 participant_name、phone、student_no（可空）、college。姓名与学院会去掉控制字符、压缩连续空白；手机号接受中间带空格或连字符的 11 位大陆号码；学号去掉空白并转大写，4 到 30 位字母数字。

错误码：INVALID_INPUT、INVALID_PHONE、INVALID_STUDENT_NO（400）；REGISTRATION_CLOSED（未发布/已撤回/已取消/已截止）、REGISTRATION_FULL、DUPLICATE_REGISTRATION、REGISTRATION_NOT_ACTIVE、ACTIVITY_CANCELLED、ACTIVITY_ENDED（409）；REGISTRATION_NOT_FOUND、ACTIVITY_NOT_FOUND（404）；TOO_MANY_REQUESTS（429）。

名单返回：

    {
      "activity": { "id": 1, "title": "…", "capacity": 30, "status": "published" },
      "items": [{ "id": 5, "participant_name": "…", "phone": "13800000001", "student_no": null,
                  "college": "…", "status": "active", "registered_at": "…", "cancelled_at": null, "checked_in_at": null }],
      "total": 1,
      "summary": { "active": 1, "cancelled": 0, "checked_in": 0, "checked_out": 1, "capacity": 30, "remaining": 29 }
    }

checked_in / checked_out 直接统计 checkins，第四增量接入后无需改动名单接口。

## 第四增量升级与验收

已有前三增量的成员在更新代码后运行：

    npm ci
    npm run db:migrate
    npm start

004_checkin.sql 给活动增加签到开始时间、签到结束时间和 static/dynamic 二维码模式，并为已有活动默认使用活动起止时间。生产环境建议在 .env 设置随机长字符串 CHECKIN_TOKEN_SECRET；本地留空时每次启动随机生成签名密钥，动态二维码在当前进程内有效。

1. 登录管理端，选择已发布活动，点击“签到二维码”，设置签到开始和结束时间。结束时间不能晚于活动结束时间。
2. 选择“静态签到码”并保存，手机扫码打开 /activities/:id/checkin，输入报名手机号和 16 位报名凭证，看到签到成功时间。
3. 同一手机号和凭证再次提交，返回首次签到时间与“已完成签到”，数据库只保留一条 checkins 记录。
4. 错误手机号、错误凭证、已取消报名、未发布或已撤回活动、签到时段外均拒绝签到，不写签到记录。
5. 选择“30 秒动态签到码”并保存，二维码每 30 秒更新；服务端接受当前及上一有效期，过期或篡改令牌返回“二维码无效或已过期”。
6. 管理端重新打开报名名单，“已签到/未签到”统计应立即反映真实签到结果。
7. 未登录访问签到管理接口返回 401；无活动归属的普通管理员返回 404；维护人员可管理全部活动。
8. npm test 覆盖签到时段与动态令牌单元测试；npm run test:mysql 覆盖真实 MySQL 签到、重复提交、取消报名、动态码和权限验收。

### 第四增量接口

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | /api/admin/activities/:activityId/checkin | 返回签到设置、签到链接和当前二维码 |
| PUT | /api/admin/activities/:activityId/checkin | 保存签到时段和 static/dynamic 模式 |
| GET | /api/public/activities/:activityId/checkin-status | 免登录读取签到开放状态与时段 |
| POST | /api/public/activities/:activityId/checkins | 使用 { phone, credential, token? } 完成签到 |

## 成员三、五联调约定

### 签到管理页与人工出勤（新增）

先运行 `npm run db:migrate` 应用 `005_attendance.sql`，再启动项目。该迁移为已有签到补充默认 `present` 状态，保留已有时间；新增 `late`、`absent` 与 `scan/manual` 来源，缺勤没有到场时间。

- 管理端“现场签到”中的“签到码与名单签到”打开 `/admin/activities/:id/checkin`。默认展示签到二维码，可切换“名单签到”，按姓名、手机号、学号、学院和出勤状态搜索，逐人点击签到、迟到、缺勤或撤销。只有活动管理员和维护员可读取名单、修改有效报名者的状态，草稿、撤回和取消活动不允许标记。
- 管理员可补记已发布活动的出勤；迟到计入 `checked_in`，缺勤计入 `absent`，`pending` 表示未标记，`checked_out` 为尚未到场（含缺勤）。已有名单、统计与 CSV 导出显示真实状态；已取消报名不参与出勤统计。
- 改为签到或迟到时保留已有首次到场时间；缺勤清空到场时间，撤销恢复未标记。有效时段内凭合法报名扫码到场会把缺勤改为签到；再次扫码不会覆盖管理员标记的迟到或首次时间。人工操作写入审计日志。
- 新接口：`PUT /api/admin/activities/:activityId/registrations/:registrationId/attendance`，请求体为 `{ "status": "present|late|absent|pending" }`。名单和导出接口可增加 `attendance=pending|present|late|absent` 筛选，全活动汇总不受筛选影响。
- 静态二维码链接带 `?scan=1`，动态二维码带有效令牌，参与者扫码进入个人表单，不展示名单。已登录管理员打开旧的无参数 `/activities/:id/checkin` 会进入签到管理页。

手机不能把 `localhost` 当成电脑地址。`PUBLIC_BASE_URL` 留空且从本机地址生成二维码时，系统会优先选择物理 Wi-Fi 网卡的局域网 IPv4，排除常见虚拟网卡；同一 Wi-Fi 下扫码，也可以让电脑连接手机热点。多网卡、校园网设备隔离或跨网络访问时，请显式配置手机可访问的 `PUBLIC_BASE_URL`；外网/5G 单独访问需要公网部署或已配置的转发地址。不要把临时局域网 IP 写进提交的 `.env.example`。

自动验证：`npm test` 覆盖前端重复操作、失败反馈、筛选竞态、登录失效及地址选择；`npm run test:mysql` 在隔离库验证人工出勤、取消报名、越权、扫码幂等、统计和导出。

### 报名接入（成员三，已实现）

- 公开宣传页路径固定为 /activities/:id，报名链接固定为 /activities/:id#registration，二维码编码宣传页地址。后续接入表单不需要重新分发二维码。
- public/activity.html 的 #registration-form 为表单挂载点，public/registration.js 提供 window.CampusRegistration.mount({ element, activity, refresh })。挂载点在页面加载后**常驻**（不再随报名关闭而隐藏），由模块根据状态事件决定显示报名表还是“报名已截止/名额已满”提示，并始终保留查询与取消入口。
- 页面状态变化会触发 campus:registration-status 自定义事件，event.detail 包含 activity_id/open/reason/remaining/phase；报名模块同步禁用正在显示的表单。页面不使用本地缓存判断最终报名资格，localStorage 只用于回填本机上次的凭证。
- 服务端报名事务先执行 SELECT ... FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE，再用 registrationGate() 判断状态、截止与名额，最后查重复并插入。活动编辑、撤回、取消、删除、报名、取消报名都锁定同一活动行，因此“两人抢最后一个名额”只可能有一人成功。
- 重复报名由 (activity_id, active_phone) 与 (activity_id, active_student_no) 两个唯一索引兜底，生成列在 status='cancelled' 时置空，所以取消即释放唯一键，同一手机号可以重新报名。
- 报名凭证 16 位、分四组，只存 SHA-256 摘要；数据库里没有任何可还原的明文。src/registrations.js 导出 credentialKey(value)、credentialHash(compact) 供成员四复用。

### 签到接入（成员四，已实现）

src/checkins.js 复用 src/registrations.js 的规范化与有效报名查询，因此取消后的凭证天然不能签到：

    const { findActiveRegistrationByCredential } = require('./registrations');
    const registration = await findActiveRegistrationByCredential(db, activityId, input);
    if (!registration) return '凭证无效或该报名已取消';   // 已取消的记录不会被返回

该函数内部完成凭证规范化（大写、去掉空格与连字符）、SHA-256 摘要和 status='active' 过滤。若需要区分“凭证不存在”和“报名已取消”给出不同提示，可自行先按 credential_hash 查一次，再判断 status，但**绝不能对 status !== 'active' 的记录写入签到**。

checkins 已有 UNIQUE KEY uk_checkins_registration 与 (registration_id, activity_id) 联合外键，重复提交只能留下一条记录；活动与报名不匹配会被外键直接拒绝。

静态二维码不携带令牌；动态二维码将 activity_id 和 30 秒时间窗使用服务端密钥签名。签到事务先锁定活动行，再校验手机号和有效凭证，最后写入签到与审计日志。动态令牌不会暴露签名密钥。

### 附件展示（成员五）

公开详情的 attachments 固定返回：

    [{ "id": 1, "filename": "活动资料.pdf", "size_bytes": 2048, "mime_type": "application/pdf", "download_url": "/api/public/activities/1/attachments/1/download" }]

附件展示使用同站受控下载路径，不返回 storage_path。下载会重新校验附件所属活动及公开状态：草稿、从未发布或已软删除的活动不可公开下载；曾发布后撤回、取消的活动沿用宣传页规则，仍可下载说明资料。活动删除后新的 GET/HEAD 请求及旧链接均不能获得文件，不能撤销已经下载的副本或保证中止删除前已经开始的传输。

## 第五增量升级与验收

### 升级与存储

    npm install
    npm run db:migrate
    npm test
    npm run test:mysql
    npm start

复用已有 attachments 表，不新增空迁移、不更改历史迁移。npm run test:mysql 需要 .env 中有效的 MySQL 凭据及创建/删除测试数据库权限；使用独立临时库，不在业务库里造测试数据。缺少数据库配置时，普通 npm test 仍可运行单元测试，但不能替代 MySQL 集成验收。

- 每次上传一个 file 字段，最大 **10 MiB**，支持 **PDF、PNG、JPEG**，扩展名、声明 MIME 和文件签名必须匹配。此检查不是病毒扫描；Office、压缩包、HTML 等文件不在首版支持范围。
- 默认存储在项目根目录的 storage/attachments/，使用随机存储名；可用 ATTACHMENT_ROOT 指定专用目录，相对路径以项目根目录为准。禁止设为 public 或其子目录，且不提供静态文件访问。
- 上传先检查登录、角色、活动归属与未删除状态；完成时再次锁定活动行检查，记录附件与操作日志。正常失败清理文件。文件系统和数据库无法跨介质原子提交，进程崩溃可能遗留未引用文件，备份与运维时需留意。
- 数据库和附件目录应一起备份；不要提交真实资料至 Git。上传资料会随活动公开，请勿上传包含报名凭证或其他敏感信息的文件。首版不提供附件删除；活动软删除保留文件及记录，但后续下载受状态校验阻断。
- 下载使用 Content-Disposition: attachment、Cache-Control: no-store 和 nosniff。错误响应不暴露磁盘路径。

### 接口

文件下载与 CSV 导出成功时返回二进制/文本文件，不套 JSON 外层；失败沿用统一 JSON 错误结构。其他接口沿用 JSON 约定。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | /api/admin/activities/:activityId/attachments | 管理附件列表，data.items 与 data.total |
| POST | /api/admin/activities/:activityId/attachments | multipart/form-data 单文件 file；成功 201，data 为附件元数据 |
| GET | /api/admin/activities/:activityId/attachments/:attachmentId/download | 管理员下载，校验角色、归属及未删除状态 |
| GET | /api/public/activities/:activityId/attachments/:attachmentId/download | 公开下载，校验活动公开性和附件归属 |
| GET | /api/admin/activities/:activityId/registrations | 名单和活动全量汇总，保留原接口 |
| GET | /api/admin/activities/:activityId/registrations/export | CSV 名单，支持 status、keyword |

### 统计与 CSV 规则

- 有效报名仅计 status='active'；已签到仅计有效报名的签到记录。签到后取消的报名不会继续计入有效签到。
- 未签到为有效报名减已签到，剩余名额为容量减有效报名且不小于零；签到率为已签到 / 有效报名，零报名显示 0%。原接口 checked_out 字段含义是“未签到”，不是签退。
- 汇总针对整个活动，不因状态或关键词筛选而变化。
- 原名单接口不传 status 时仍返回全部；**CSV 导出不传 status 时默认仅有效报名**。显式支持 all、active、cancelled，非法状态返回 400；关键词沿用姓名、手机号、学号、学院搜索。
- 页面“导出全部有效报名”不带关键词；“导出当前筛选名单”使用最近一次成功加载的筛选条件（全部状态显式传 all），避免尚未提交的搜索内容影响导出。
- CSV 为 UTF-8 BOM、CRLF 行尾，中文表头，包含报名编号、姓名、手机号、学号、学院、报名状态、报名时间、取消时间、签到状态、签到时间。不导出凭证摘要等内部字段。
- CSV 正确转义逗号、引号、换行；危险公式开头前置单引号，手机号和学号也采用单引号文本化，防止公式执行并辅助保留前导零。不同表格软件可能显示该保护单引号；不要为去掉它改成 ="..." 公式。重要数据建议通过“从文本/CSV 导入”并指定手机号、学号为文本列。
- 每次导出均重新校验会话、角色、活动归属和活动未删除状态，设置 no-store。名单含个人信息，请仅向有权限的人员分发。

### 手动验收步骤

1. 登录后创建活动，进入“附件”管理，上传带中文名的 PDF/PNG/JPEG，核对列表和下载字节；同名文件再次上传不覆盖原文件。
2. 上传不支持格式、伪 MIME/签名文件或超过 10 MiB 文件，应明确报错；未登录、无活动归属管理员无法上传和下载管理资料。
3. 发布活动，打开宣传页，通过附件链接下载；替换活动 ID 或附件 ID 为不匹配组合，应返回 404。
4. 撤回/取消已发布活动，宣传页和公开资料仍可访问；草稿不可公开下载。删除未开始活动后，之前的公开和管理下载链接均应失败。
5. 创建有效、取消和已签到报名，核对有效人数、签到、未签到、剩余名额和签到率；切换筛选或搜索时全活动统计不改变。
6. 分别导出全部有效报名和当前筛选名单，用表格软件导入验证中文、手机号/学号和特殊字符。无数据时应获得只有表头的 CSV。
7. 退出登录或移除活动管理权限后，直接访问旧导出 URL 必须被拒绝，不能只靠界面隐藏按钮控制权限。

自动化覆盖见 test/attachments.test.js、test/attachments.mysql.test.js、test/csv.test.js 和 test/registrations.mysql.test.js。Windows 无符号链接权限时，相关文件符号链接单测会说明并跳过；其余路径边界测试继续运行。
