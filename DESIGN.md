---
name: "校园活动管理系统"
description: "青绿液态玻璃外框与清晰实色活动工作台"
colors:
  brand: "#10736d"
  brand-dark: "#0e655e"
  brand-light: "#e4f2ec"
  rail: "#208277"
  metric-primary: "#f0f7f3"
  metric-secondary: "#f0f7f3"
  next-up: "#fbf2d8"
  next-up-hover: "#f6e8be"
  ink: "#253c3a"
  muted: "#5b7068"
  page: "#e8f3ef"
  white: "#fff"
  line: "#dce8e1"
  workspace-line: "#e4eeea"
  table-header: "#f5f9f6"
  input-line: "#ccd5ce"
  field-hover: "#f4f8f4"
  field-line-hover: "#81a28d"
  focus: "#4b8d70"
  chart-open: "#239e8c"
  chart-draft: "#e4bc44"
  chart-closed: "#98d6ca"
  chart-ongoing: "#58b6a6"
  chart-ended: "#b7d2ca"
  chart-cancelled: "#a8b8b1"
  status-open: "#32765b"
  status-open-bg: "#e4f4ea"
  error: "#923c32"
  error-bg: "#fff0ed"
  success: "#215c3c"
  success-bg: "#eaf5ed"
typography:
  display:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "clamp(40px, 4vw, 58px)"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "27px"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "-0.025em"
  public-headline:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "clamp(30px, 3.5vw, 46px)"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  title:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.6
  button:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.4
  metadata:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
  calendar-caption:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.6
  section-title:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.6
  list-title:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.6
  metric:
    fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif"
    fontSize: "27px"
    fontWeight: 700
    lineHeight: 1.2
rounded:
  tag: "5px"
  date-ticket: "8px"
  control: "9px"
  metric: "13px"
  panel: "14px"
  card: "18px"
  dialog: "20px"
  create-action: "22px"
  shell: "26px"
spacing:
  compact: "8px"
  small: "12px"
  grid: "14px"
  medium: "16px"
  field: "18px"
  panel: "20px"
  section: "24px"
  content: "28px"
  dialog: "32px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.white}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "10px 18px"
  button-primary-hover:
    backgroundColor: "{colors.brand-dark}"
    textColor: "{colors.white}"
  button-secondary:
    backgroundColor: "{colors.white}"
    textColor: "#35463c"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "10px 18px"
  button-text:
    textColor: "{colors.muted}"
    padding: "10px 12px"
  field:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 13px"
  navigation:
    textColor: "{colors.white}"
    padding: "12px 15px"
    height: "48px"
  navigation-active:
    backgroundColor: "{colors.white}"
    textColor: "#14756c"
  badge-open:
    backgroundColor: "{colors.status-open-bg}"
    textColor: "{colors.status-open}"
    rounded: "{rounded.tag}"
    padding: "4px 6px"
  metric-primary:
    backgroundColor: "{colors.metric-primary}"
    rounded: "{rounded.metric}"
    padding: "16px 19px"
  activity-distribution:
    padding: "8px 4px 0"
  panel:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.panel}"
  next-up:
    backgroundColor: "{colors.next-up}"
    textColor: "#245c50"
    rounded: "{rounded.panel}"
    padding: "19px 22px"
  next-up-hover:
    backgroundColor: "{colors.next-up-hover}"
---

# Design System: 校园活动管理系统

## Overview

**Creative North Star: "青绿活动工作台"**

以连续的青绿外壳承托白色工作区，把校园活动的筹备、报名与现场管理放进清晰、紧凑的操作环境。品牌通过外壳、A 标识和导航连接关系表达；主要内容依靠真实活动信息、文字层级和轻分隔线组织。金黄色承担有限的注意力提示，浅薄荷色承接辅助信息。

这是中文管理产品与手机参与页面共用的视觉系统。保留圆角方形内的斜体 A，沿用原生 HTML、CSS、JavaScript 与真实接口。用户提供的两张后台参考图决定空间、配色、密度与导航关系；其中的品牌、人物、插画及业务数据不进入本产品。此次实现由代码和 SVG 图标构成，没有新增生成式位图资产。

**Key Characteristics:**
- 青绿外壳、白色工作区、浅薄荷辅助面。
- 紧凑的中文无衬线层级与等宽数位。
- 白色选中导航与内容面板连续相接。
- 真实状态、明确数量与完整操作反馈。

本规范从 `public/refresh.css`、`public/index.html` 及其状态逻辑提取；前言 token 是规范值，组件、响应式与扩展行为见下文及 `.impeccable/design.json`。首页的具体编排与参考图出处保留在 `.impeccable/surfaces/public-index-html.md`。

## Colors

主色是偏暖的青绿，白色工作区和带绿意的中性色维持可读性；金黄与状态颜色提供局部辨识。

### Primary
- **工作青绿**（`brand`）：主按钮、链接、输入光标、主要焦点与选中标签文字；悬停使用 `brand-dark`，轻量反馈使用 `brand-light`。
- **外壳青绿**（`rail`）：管理侧栏、包围工作区的连续外框，以及登录介绍区域。它与主操作色分别承担空间和动作角色。

### Secondary
- **淡黄色**（`next-up`）：全局最近活动入口，悬停进入较深的 `next-up-hover`。待发布分布柱使用较深的 `chart-draft`，小箭头采用黄色提示。
- **薄荷面**（`metric-primary`、`metric-secondary`）：三项摘要统一使用同一浅绿底，指标图标采用同色。
- **状态青绿**（`status-open`、`status-open-bg`）：报名开放徽标的文字与底色。其他状态保持各自已有的文字、点标与浅色底，不能只靠颜色区分。
- **反馈色**（`error` / `error-bg`、`success` / `success-bg`）：真实失败与成功消息。错误仍须给出问题和可恢复动作。
- **分布色**（`chart-open`、`chart-draft`、`chart-closed`、`chart-ongoing`、`chart-ended`、`chart-cancelled`）：辅助辨认六类活动，数量与可访问标签承担信息本身。

### Neutral
- **墨青**（`ink`）：主要正文与标题。
- **灰绿**（`muted`）：说明、时间、表单帮助与次级信息。
- **浅薄荷背景**（`page`）：页面外部与公开页面基底。
- **白色**（`white`）：管理内容面、弹窗、输入与主要数据容器。
- **绿灰轮廓**（`line`、`workspace-line`）：公开页与管理区的细分隔线；管理外壳内部覆盖为更浅的 `workspace-line`。
- **浅绿表头**（`table-header`）：活动列表的表头底色。
- **输入轮廓**（`input-line`）：可编辑控件默认边界；鼠标悬停使用 `field-line-hover` 与 `field-hover`，聚焦使用 `focus` 及主色边界。

**The Content Color Rule.** 颜色只表示空间、操作或真实状态；统计与状态同时保留文字和数量，不能以装饰数据填满界面。

## Typography

**Display Font / Body Font:** Microsoft YaHei UI，依次回退到 Microsoft YaHei、PingFang SC、系统无衬线字体。标题、表格与正文共用此栈。`Campus Display` 的本地字体声明仍在样式文件中，但当前 `--display` 指向无衬线栈，不能据旧规范恢复衬线标题。

**Character:** 以字号和字重建立操作层级，中文标签保持自然字距。品牌 A 单独使用 Georgia 的粗体斜体，不扩展成正文装饰。

### Hierarchy
- **Display**（`display`）：登录介绍文案；自适应字号，手机隐藏该介绍区。
- **Headline**（`headline`）：桌面“活动管理”；手机降为 23px，480px 以下为 22px。
- **Public Headline**（`public-headline`）：公开活动标题；800px 以下为 30px，480px 以下为 28px。
- **Title**（`title`）：通用弹窗标题；工作空间标题为 27px，随后按手机断点收紧。
- **Body**（`body`）：基础正文。长活动介绍使用 16px、1.9 行高并保留换行；工作空间介绍为 16px，概览详情为 15px。
- **Label**（`label`）：表单标签；管理筛选统一 14px、至少 44px 高；摘要标题桌面 14px、手机 13px。
- **Metadata**（`metadata`）：活动类型、地点、次级日期、状态和列表计数为 13px；主要时间桌面 14px、手机 13px。
- **Caption**（`caption`）：手机图表分类为 12px；日期牌的月和星期采用独立 11px 尺度，并以 50×70px 日期牌承托。
- **Section / List Title**：桌面分布标题 17px、列表标题 18px；手机分别为 16px 和 17px，与 22–27px 页面主标题区分。
- **Metric**（`metric`）：首页计数；手机为 25px。日期、统计、时间和数据表保持 `tabular-nums`。

**The Numeral Rule.** 活动计数和时间使用无衬线等宽数位；只有需要逐字保存的报名凭证使用 Consolas 等宽字体。

### 宣传页扫码分享

已发布活动在工作空间顶部提供带二维码图标的“扫码分享宣传页”，列表更多菜单使用相同名称。分享弹窗展示活动名、宣传页二维码、宣传链接与可展开的报名直达入口，并提供复制、下载PNG与预览。二维码指向公开宣传页，复用当前公网/局域网地址。加载与失败单独呈现，可重试；关闭、切换活动或退出登录会清空旧链接并忽略过期响应。沿用原生dialog及现有字号、圆角、配色与进入动画。

## Layout

桌面管理外壳使用侧栏与内容两列，宽度和高度均为视口减 24px，四周外边距 12px、内框 7px，不限制最大宽度。外框固定在一屏范围内，页面本身不滚动。展开侧栏 196px，收起为 72px；白色内容面随窗口铺开，主要内边距为纵向 22–30px、横向 28px。顶部位置、日期和真实账号保持紧凑，顶部栏不随内容滚动；下方白色 `admin-content` 独立滚动并保留细滚动条，页面主动作靠标题右侧。侧栏保持静止，仅在极矮窗口为导航提供可访问的溢出回退。

首页摘要保持三列，间隔 14px、最小高度 100px（手机维持 92px）。分布与最近活动为约 1.9:1 的两列，间隔 18px；列表位于独立轻轮廓容器中。列表、弹窗和公开页按照任务自身信息密度组织，不把首页的摘要编排推广成每页固定模板。

- **1180px 以下、801px 以上：** 外壳侧栏为 174px，四周留白保持 12px，内容内边距为 20px，顶部日期隐藏；活动列表隐藏发布时间列。
- **1000px 以下：** 活动表格转为带分隔线的双列信息行，标题跨行、状态靠右、操作单独成行；管理按钮触控目标增至 44px。801–1000px 的分布和最近活动改为纵向。
- **800px 以下：** 外壳改为上方品牌与四项横向导航，四周留白 8px、内框 5px；外壳仍限定在动态视口内，上方品牌和导航不动，白色内容区独立滚动。收起操作折叠导航并释放内容高度。摘要仍保持三列，分布、最近活动和列表纵向排列，搜索独占一行，筛选控件至少 44px 高。公开活动页从信息栏加 365px 报名栏改为单列，并按真实报名状态显示底部报名栏。
- **480px 以下：** 表单与签到设置降为一列；工作空间统计为两列；弹窗两侧留白 12px。公开页日期牌和内边距同步缩小。

间距使用前言记录的实际尺度，紧密排列同组字段，以 18–32px 分隔主要任务区域。名单表格保留最小 750px 宽度，在圆角外框内横向滚动；工作空间标签可横向滚动。新建活动弹窗固定标题与底部动作，仅中间字段区域滚动。 列表更多操作与高级筛选根据白色滚动区域的可用空间向上或向下展开，受限时面板内部滚动；滚动触发按钮离开视区后关闭对应面板。滚动和窗口尺寸变化会更新菜单位置并收起玻璃鼠标光圈。

## Elevation & Depth

管理端将液态玻璃集中于左侧栏和整页外框：`--rail-liquid` 使用青绿透明渐变、两侧弧形透光与轻微斜向反光，外框有完整高光边缘和 22px 背景模糊。侧栏装饰层随展开宽度变化，手机覆盖横向导航外壳，不接管点击或键盘焦点。右侧主内容面恢复纯白，选中导航同为纯白以保持连续连接。

右侧三项指标统一使用薄荷 `#f0f7f3` 实色；最近活动为淡黄 `#fbf2d8`，分布和列表为白色完整细边框，不使用玻璃高光、透明渐变或面板阴影。表头为实色 `#f5f9f6`。登录、公开报名/签到和浮层继续共用上一轮磨砂材质；对话框为 22px 模糊，遮罩为 5px。没有持续移动的渐变或模糊动画。

### Shadow Vocabulary
- **玻璃边缘**（`inset 0 1px 0 #ffffffe6, inset 0 -1px 0 #ffffff66`）：控件和面板共享的高光。
- **面板轻影**（`0 8px 22px #215f4e0a`）：仅保留于公开报名/签到等磨砂卡片，首页右侧指标、数据面和最近活动不用此阴影。
- **外壳环境影**（`0 16px 44px #27564a12`）：管理外框，配顶部内高光和连续白色细边。
- **筛选浮层影**（`0 12px 36px #1a4a3026`）：更多筛选展开层。
- **行菜单影**（`0 8px 28px #214b3026`）：活动行的附加操作。
- **模态影**（`0 24px 80px #153d3538`）：原生 dialog；背后遮罩为 `#193d3538`，模糊 5px。

导航选中块的两处白色阴影仅用于切出与工作区相连的内凹角，它是几何连接关系，不是卡片抬升效果。

**The Overlay Depth Rule.** 常规信息面保持轻薄；浮层增加不透明度和环境阴影。正文、输入框与表格始终清晰，不让后方内容穿透文字；不支持背景模糊或用户偏好减少透明度时使用实色回退。

## Shapes

圆角按层级缩放：徽标小圆角、控件圆角、面板圆角、对话框圆角与外壳圆角分别使用前言对应 token。外壳 26px、内容面 20px，手机降为 20px 与 16px。首页摘要为 13px，手机为 10px；一般列表与洞察面板为 14px。新增动作按钮采用紧凑的 22px 圆角，普通按钮继续使用 9px 控件圆角。

保留 A 方形标识：一般 38px 方形、11px 圆角；青绿侧栏内为 33px 白底方形、10px 圆角与青绿 A，手机为 31px。桌面选中导航左侧为 14px 圆角、右侧连续接入白色工作区；手机采用独立的 11px 圆角选中块。

日期签是可重复识别的辅助形状：列表使用 44×62px 的小日历，公开页使用较大的竖向日期牌。它们须与完整时间文字并存，不能用装饰日期替代开始与结束日期。

## Components

### Buttons

动作明确、紧凑，主次由填色区分。主按钮使用青绿斜向渐变 `--action-gradient`、轻内高光，悬停深青绿并上移 1px，按下下移 1px；次按钮使用玻璃白底和完整细边框。通用按钮最小高 44px，首页新建按钮桌面为 40px、手机为 42px；筛选区桌面控件为 40px，手机为 44px。文字按钮承担重置、刷新等轻动作。

按钮、链接与 summary 的键盘焦点为 3px 主色外框、偏移 3px；侧栏未选中项采用黄色 2px 内框以适应青绿底；白色选中导航改用深青绿内框。禁用按钮不位移、透明度为 0.5、指针表明不可操作；最近活动空状态保留完整可读度。

### Inputs / Fields

接近不透明的玻璃白底、`#b9cec3` 完整细边框与 9px 圆角，默认内边距 10px 13px，字体 16px。管理筛选区采用 13px 的紧凑字号。可编辑控件悬停时轻改边界和底色；只读、禁用与已聚焦字段不再叠加悬停暗示。聚焦使用 2px 灰绿外框、偏移 1px、主色边界，无额外阴影。输入框不位移，光标使用主色。

错误使用真实的 `aria-invalid` 与文字提示；加载、保存、失败、成功及空数据继续使用原有状态。隐藏内容遵循 `hidden`，不以视觉透明代替语义隐藏。

### Navigation

桌面青绿纵向栏包含四个真实快捷筛选，默认白色文字和统一线性 SVG，选中后使用白色连接块与青绿文字。指示块按导航顺序移动约 220ms，侧栏展开收起约 250ms。桌面收起保留可访问名称，鼠标悬停或键盘聚焦显示文字提示；手机变为横向文字导航并可整组收起。

工作空间保留概览、报名名单、现场签到、活动附件、数据统计五项真实面板。标签以文字、选中语义和底部细线表达当前面板，支持键盘切换。

### Chips / Status

活动徽标采用小圆角、浅色底、文字和同色小圆点，报名开放使用 `badge-open`。草稿、撤回、截止、进行中、结束、取消保留各自业务名称与已有颜色；列表中的发布状态与活动阶段按实际逻辑显示，不能合并为一种含混的“正常”。类型标签使用轻文字样式。

### Cards / Containers

首页右侧使用实色卡片：三项指标统一浅绿，最近活动为淡黄色，活动分布和列表为白色数据面；不加透明渐变、玻璃高光或浮雕阴影。列表与分布面保留 14px 圆角和完整细边，表头为实色浅绿。工作空间内统计、附件上传区、二维码外框与公开报名面保留上一轮材质，报名面板与签到卡片为 18px 圆角。

### Activity Distribution

六个互斥分类依次为开放、待发布、截止、进行中、结束、取消。取消优先归取消；草稿及撤回归待发布；随后按已结束、进行中、报名开放、其余截止归类。每场活动只进入一类，分布总和等于当前可见活动数。柱高按当前最大值归一到 58px，每柱保留明确数量和完整可访问名称；零值仍能读出数量。

分布和三项摘要使用接口筛选结果及本地名称/地点搜索后的可见集合。最近活动入口独立使用全部可管理活动，不随左侧分类或搜索变化。不能填入示意趋势、伪增长或固定演示数量。

### Upcoming Activity / Activity List

最近活动面板使用淡黄色底、黄色箭头和完整标题提示，选择全部可管理活动中已发布且尚未开始的最早活动。四个分类均使用相同来源，点击通过全局活动目录打开真实工作空间。无候选时显示“暂无待开始活动”，禁用入口并隐藏箭头；加载失败显示错误提示，不保留失效的可点击入口。

活动列表以日期签、活动名、类型/地点、状态、起止日期、报名量和真实动作组成。日期按北京时间格式化，跨日时保留完整开始与结束日期。操作菜单允许超出行区域，并按可用空间向上或向下展开。

### Dialogs / Motion / Public Flows

签到管理扩展页 `/admin/activities/:id/checkin` 继承中文无衬线、青绿动作和白色完整细边卡片，顶部两个键盘可切换标签分别为“签到码”和“名单签到”。桌面二维码与设置为两列，960px 以下纵向排列；名单在窄屏转换为带标签的信息行，签到、迟到、缺勤与撤销均保持至少 44px 触控高度。状态同时使用文字、浅底与选中语义，操作失败保留原数据和错误反馈，15 秒轮询不覆盖较新的筛选结果。登录失效立即隐藏二维码和名单。参与者扫描入口保持独立表单，不展示私有名单。

原生 dialog 保留焦点管理、模态语义与 Esc 关闭。弹窗进入为 170ms；新建编辑弹窗关闭为 110ms，快速重开可打断关闭。列表快捷筛选按导航方向移动 20px、持续 210ms，桌面纵向、手机横向。主缓动为 `cubic-bezier(.22, 1, .36, 1)`；减少动态效果设置取消 CSS 动画、过渡与对应脚本动画。

鼠标反馈以玻璃外框的局部透光为重点：148px 柔边圆形高光以鼠标为圆心，只在侧栏与外框上显示，160ms 淡入淡出。高光为独立、禁止点击的装饰层，单次动画帧只更新一个小图层的位置；进入内容区、滚动、窗口失焦、收起侧栏或退出登录时清理。触屏、减少动态效果及减少透明度偏好不启用跟随光圈。

右侧沿用实色卡片与相同缓动：指标的视觉面和文字上移 3px，搜索/分类控件与活动行内容上移 2px，分布柱上移 4px、标签上移 1px；往返过渡为 180ms。外层感应区域保持静止，避免鼠标在边缘反复触发；输入聚焦和筛选展开时不移动控件，行菜单展开时不移动其触发器。悬停保留淡色反馈，图表不增加点击语义，不改变真实数量和柱高比例。减少动态效果模式保留颜色与焦点反馈，去除位移和光圈。

公开活动页保留真实报名状态、名额、校验、重复拦截、凭证查询与取消；签到页保留凭证校验、签到时间窗、动态码与重复签到返回已有时间。权限、状态与可操作性由既有业务规则决定；视觉更新不能模拟成功或扩大权限。二维码来自实际链接，公开附件来自真实接口。

## Do's and Don'ts

### Do:
- **Do** 保留青绿外壳、白色工作区与 A 圆角方形标识的身份关系。
- **Do** 使用当前筛选和搜索后的真实数据同步摘要和六类分布；最近活动单独使用全部可管理活动。
- **Do** 保留中文业务名称、完整北京时间、可读数量和键盘焦点。
- **Do** 根据任务密度使用轻轮廓、浅色面和适度留白，并让弹窗及名单独立滚动。
- **Do** 保留加载、错误、空数据、禁用、权限差异与减少动态效果行为。

### Don't:
- **Don't** 恢复已替换的灰色侧栏、等大四指标布局或浮雕卡片规则。
- **Don't** 引入参考图中的酒店、航班、人物、品牌、插画或虚构业务数据。
- **Don't** 用颜色或柱高独自承载状态，不要隐藏零值数量或完整起止日期。
- **Don't** 为视觉效果模拟业务成功、改写权限与活动状态，或裁切名单及操作菜单。
- **Don't** 将当前页面编排强制复制到其他任务页面，或把本地字体声明误当成已应用的衬线标题。
