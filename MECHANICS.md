# 小小学科农场 · A 阶段 — 机制与数值表

Every number that shapes play, with where it came from. `请求` = the person's design doc
(sections 一–五). A row marked **estimated** is a design decision this build had to make
because the doc leaves it open.

This file and `mechanics.json` are the same list, row for row: same names, same values,
same order. `npm run check` fails if they drift apart (and also checks that every number
not marked estimated appears literally in `src/`, which is what Craft Anything's mechanics
check reads).

## 1. 调度器（间隔重复）

| Name | Value | Source |
|---|---|---|
| ease 初始值 | 2.5 | 请求 §三 «ease … 初始 2.5» |
| ease 下限 | 1.3 | 请求 §三 |
| ease 上限 | 3.5 | 请求 §三 |
| 记住(good) ease 变化 | +0.1 | 请求 §三 表格 |
| 模糊(hard) ease 变化 | −0.15 | 请求 §三 表格 |
| 忘记(forgot) ease 变化 | −0.2 | 请求 §三 表格 |
| good 首次间隔 | 1 天 | 请求 §三 «首次间隔 1 天» |
| good 第二次间隔 | 3 天 | 请求 §三 «第二次 3 天» |
| hard 间隔倍数 | 1.3 | 请求 §三 «hard：interval × 1.3» |
| forgot 间隔 | 1 天 | 请求 §三 «forgot：重置为 1» |
| 间隔上限 | 365 天 | **estimated** |
| 判定犹豫的答题时间 | 12000 ms | **estimated**（请求只说「用了较长时间」，未给秒数） |
| 看了提示判 hard | 是 | 请求 §三 «看了提示» |

`good` 之后：`interval = round(interval × ease)`；`hard` 之后：`interval = round(interval × hard 间隔倍数)`，
最少 1。`forgot` 只让间隔回到 1，`reps` 不变（作物只暂停，不退步）。`due` 用 `YYYY-MM-DD`
比较（请求 §三 «按日期而非时间戳判断»），`due <= 今天` 即到期。

## 2. 作物阶段

| Name | Value | Source |
|---|---|---|
| 作物阶段数 | 4 | 请求 §三 映射表（§一 文字只写三阶段，取 §三） |
| 成熟阶段 | 3 | 请求 §三 «reps ≥ 3 → 成熟» |
| 作物死亡 | 否 | 请求 §一 «作物永远不会死» |
| 地块数 | 6 块 | **estimated**（3 × 2） |
| Lv.1 可用地块数 | 3 块 | 请求 §4.3 «2 级解锁第二排土地» 反推 |

阶段由 `reps` 定：0 = 种子，1 = 幼苗，2 = 花苞，3 = 花苞→成熟（`成熟阶段`）。答错时
`hasBug = true` 挡住浇水，订正小测答对后小虫消失，`reps`/阶段都不变。

## 3. 收获与农场经济

| Name | Value | Source |
|---|---|---|
| 初始积分 | 60 | **estimated**（请求 §二 第 2 天用「初始赠送的积分」买了栅栏 ⇒ 初始 ≥ 栅栏价） |
| 初始种子 | 3 颗 | **estimated**（请求 «消耗 1 颗种子» 未给初始数量） |
| 种下消耗种子 | 1 颗 | 请求 §一 步骤 1 |
| 收获积分 | +50 | 请求 §二 第 7 天 «获得 50 农场积分» |
| 收获种子 | +1 颗 | **estimated**（保证收获后能继续种） |
| 收获小测题数 | 3 题 | 请求 §一 步骤 4 |
| 种子用完的兜底 | 1 颗 | **estimated**（无作物且无种子时补 1 颗，防止孩子卡死） |

收获小测 3 题都要对；错的题变成「最后一关的虫子」，订正后确认即通过。

## 3b. 农场等级

`farm_score = 收获数 × 收获计分权重 + 掌握度 × 掌握度计分权重`，掌握度每个作物 = `min(reps, 5) × ease / 2.5`。分数落到等级表上就是 1–12 级（Progression.ts）。

| Name | Value | Source |
|---|---|---|
| 等级表 | [0, 5, 15, 30, 50, 80, 120, 170, 230, 300, 380, 470] | **estimated**（请求 §4.1 «农场等级 1–12»，阈值文档未给，按收获 1 分 / 掌握度 2 分取整递增） |
| 农场等级上限 | 12 | **estimated**（请求 §4.1 «1–12 级»） |
| 收获计分权重 | 1 | 请求 §4.1 «farm_score = total_harvested × 1.0 + mastery_score × 2.0» |
| 掌握度计分权重 | 2 | 请求 §4.1 «mastery_score × 2.0» |
| 掌握度复习次数上限 | 5 次 | **estimated**（请求 §4.1 未给上限；封顶避免老作物一直抬等级） |
| 掌握度 ease 除数 | 2.5 | **estimated**（请求 §4.1 未给除数；取 ease 初始值，使满掌握 = 5 分） |
| 温室保鲜延后天数 | 3 天 | **estimated**（请求 §4.3 只说要延后到期日，未给天数） |

## 4. 小商店

| Name | Value | Source |
|---|---|---|
| 种子价格 | 25 积分 | **estimated**（请求未提能否买种子；定价低于一次收获的 50 积分，缺种子时不至于卡死） |
| 栅栏价格 | 40 积分 | **estimated**（请求 §二 第 2 天用初始积分买得到 ⇒ 价格 ≤ 初始积分） |
| 栅栏上限 | 3 个 | **estimated** |
| 花坛价格 | 60 积分 | **estimated** |
| 花坛上限 | 3 个 | **estimated** |
| 小路灯价格 | 80 积分 | **estimated**（请求 §二 第 7 天用 50 积分 + 余额买了路灯） |
| 小路灯上限 | 2 个 | **estimated** |
| 动物窝价格 | 120 积分 | **estimated** |
| 动物窝上限 | 1 个 | **estimated** |

## 4b. 综合农场准备度

§5.3 的门槛在 Progression.readiness() 里实时计算，面板逐条显示「还差什么」。

| Name | Value | Source |
|---|---|---|
| 综合农场解锁等级 | 4 级 | 请求 §5.3 «两门科目各达 Lv.4» |
| 综合农场解锁收获数 | 6 个 | 请求 §5.3 «各收获 6 个知识点» |
| 综合农场解锁保持率 | 0.6 | **estimated**（请求 §5.3 «保持率 ≥ 60%»，按 0–1 存小数） |
| 准备度检查通过率 | 0.8 | 请求 §5.3 «5 题混合检测 ≥ 80%» |
| 准备度检查题数 | 5 题 | 请求 §5.3 «5 题混合检测» |
| 偏科路径主科等级 | 7 级 | 请求 §5.3 备选路径 «一门 Lv.7» |
| 偏科路径副科等级 | 3 级 | 请求 §5.3 备选路径 «另一门 Lv.3» |
| 偏科路径主科收获数 | 6 个 | **estimated**（请求 §5.3 备选路径只给等级，收获数与主路径一致） |
| 偏科路径副科收获数 | 4 个 | **estimated**（请求 §5.3 备选路径只给等级，按比例取 4） |
| 保持率窗口 | 20 次 | **estimated**（请求 §5.3 只说「保持率」；取最近 20 次到期复习） |
| 复习日志每科保留条数 | 20 条 | **estimated**（按科目分别保留最近 20 条，避免数学复习挤掉英语记录） |
| 跨学科项目题数 | 5 题 | 请求 §5.6 «2 个跨学科入门项目» 的具体实现 |
| 跨学科项目通过题数 | 4 题 | 请求 §5.3 «5 题混合检测 ≥ 80%» 的项目映射 |
| 跨学科项目奖励积分 | 40 积分 | **estimated** |
| 每日默认时长 | 30 分钟 | **estimated**（家长可改，A 阶段只提示不封禁） |
| 每日时长提醒线 | 0.8 | **estimated**（达到 80% 时提醒） |
| 家庭码有效期 | 15 分钟 | **estimated** |
| 学生会话有效期 | 7 天 | **estimated** |

## 5. 画面

| Name | Value | Source |
|---|---|---|
| 画布宽度 | 800 px | 请求 §四.6 |
| 画布高度 | 600 px | 请求 §四.6 |

`Phaser.Scale.FIT`，居中；渲染器用 Canvas 2D，没有 GPU 也能截图。所有精灵都用 `Graphics`
画出来，不加载任何图片文件，所以断网、从 `file://` 打开都一样。

**三个科目三套颜色**（`data/subjects.ts` 是唯一来源，`BootScene` 按科目烘焙贴图，
`FarmScene` 按科目重画地面）：天空和草地取色相差很大——数学是冷靛蓝，英语是暖琥珀，
科学是海绿；地块的土色、作物花与茎、HUD 等级徽章的外圈和圆点，也都跟着科目走。所以
换农场时不用读文字，看颜色就知道在哪个科目里。科目选择器每张卡右上角有一个该农场的地色
小色块。

## 6. 农夫与操作

| Name | Value | Source |
|---|---|---|
| 农夫走路速度 | 190 px/s | **estimated** |
| 活动范围左 | 80 px | **estimated** |
| 活动范围右 | 720 px | **estimated** |
| 活动范围上 | 168 px | **estimated** |
| 活动范围下 | 505 px | **estimated** |
| 浇水/收获的交互距离 | 130 px | **estimated**（更远则先走过去） |
| 键位 | 方向键 / WASD 移动，空格 或 E 交互 | **estimated** |
| 触摸 | 点地块：走过去并互动 | **estimated**（请求 §一 «点一下地块»） |
| 答题输入 | 底部文本框，支持中文/英文 IME 与数字键盘 | **estimated**（请求 §四.4 题型 `input`；键盘而非选择题） |

## 7. 时间

| Name | Value | Source |
|---|---|---|
| 每按一次过夜推进的天数 | 1 天 | **estimated**（否则一次坐着的检查看不到 7 天的闭环；真实玩家仍然是每天回来） |

时间模型 = 真实日期 + 存档里的 `dayOffset`；「睡觉 ▸ 明天」按钮把 `dayOffset` 加一。

## 8. 内容量

| Name | Value | Source |
|---|---|---|
| 知识点数量 | 14 个 | 请求 §四.4 «10–20 个知识点» |
| 每个知识点的变式 | 4 个 | 请求 §四.4 «每个知识点 3–5 个变式» |

## 9. 存档

| Name | Value | Source |
|---|---|---|
| 存档 key | `subject-farm.save.v2` | 请求 §四.2 |
| 存档 version | 2 | 请求 §四.2 |

种下 / 复习 / 订正 / 收获 / 购买 / 过夜后立刻保存；解析用 try/catch，坏了回到默认存档；
`localStorage` 不可用时退回内存并提示「本次进度不会保存」。

线上模式以 D1 为主存档，前端按完整存档保留 profile 级本机缓存；每个玩法动作带 `actionId`
和期望 revision，Worker 用动作回执去重并做乐观锁。网络不可用时只读缓存，不排队写入。

## 10. 自检（--self-test）测什么

| Step | 断言 |
|---|---|
| move | 按住方向键，农夫位移 > 40 px |
| intro | 在开场卡上发一个真实的 pointerdown/up 到「开始种地 ▸」按钮 → 种子袋打开（弹窗里的按钮点得到） |
| plant | 从种子袋点选知识点 → 地块有作物、种子 −1、due = 明天 |
| act | 过夜后浇水并答对 → reps 1、interval 1、幼苗 |
| bug | 答错 → 小虫出现、reps 不变；同场订正 → 小虫消失 |
| grow | 连续到期浇水 → reps 3、ease 2.6、下次间隔 8 天、成熟 |
| harvest | 3 题小测通过 → 积分 +50、种子 +1、收藏 +1、地空出 |
| shop | 买栅栏 → 积分 −40、装饰 +1 |
| persist | 从 localStorage 重新读出的农场数据与当前一致 |
| hud | 画布上的积分/种子/待浇水/天数文字与状态一致 |
| tap | 在画布上发一个真实的 pointerdown/up 到「小商店」按钮 → 商店打开（鼠标与触摸都走这条路） |
| card | 指针点种子袋里的一行知识点 → 知识卡打开；再点卡上的「换一个知识点」→ 回到列表 |
| seed | 商店第一行「一颗种子」上的 pointerdown/up → 种子 +1、积分 −25；只留 24 积分时同一操作被拒绝 |
| cultivate | 开垦英语农场（farms 1→2）；同一科目再开一次仍是 2 个农场且积分不变；数学知识点在英语农场被拒；同一知识点种第二次被拒；回到数学农场 |
| level | 等级表每一档按分数落到对应等级（0→Lv.1 … 470→Lv.12），超出上表仍是 Lv.12；掌握度 min(reps,5) × ease / 2.5，45 次复习与 5 次结果相同 |
| ready | 未达标的存档：unlocked false、path null、「还差什么」逐条列出等级/收获/保持率/家长确认 |
| unlock | 两门各 Lv.4、各收获 6 个、20 次复习 80% 保持率 → path main；1/5 被拒、未过检查时家长确认被拒；4/5 通过后家长确认 → 综合农场开启 |
| palette | 依次进三个农场，在真实画布上取色：地面、地块土色、徽章圆点三组颜色各自三色互不相同（数学 / 英语 / 科学一眼可分）；把地面写死成数学的色板时这一步失败 |

账号、家庭码和 D1 路由由 `npm test` 中的 Worker 集成测试覆盖；本机若不能监听 loopback，
`npm run test:self` 会因环境限制无法启动 Chrome 驱动。

> 弹窗里的按钮必须放在场景顶层，不能塞进同一个 Container：Phaser 的
> `sortGameObjects` 用 `pointer.camera.renderList.indexOf(gameObject)` 排序，而 Container
> 只把自己放进渲染列表、不会放子对象，子按钮会排到全屏背景板下面而收不到点击。
