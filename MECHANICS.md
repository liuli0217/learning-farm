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

## 5. 画面

| Name | Value | Source |
|---|---|---|
| 画布宽度 | 800 px | 请求 §四.6 |
| 画布高度 | 600 px | 请求 §四.6 |

`Phaser.Scale.FIT`，居中；渲染器用 Canvas 2D，没有 GPU 也能截图。所有精灵都用 `Graphics`
画出来，不加载任何图片文件，所以断网、从 `file://` 打开都一样。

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
| 答题输入 | 屏幕数字键盘 0–9 / . ⌫ | **estimated**（请求 §四.4 题型 `input`；键盘而非选择题） |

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
| 存档 key | `subject-farm.save.v1` | 请求 §四.2 |
| 存档 version | 1 | 请求 §四.2 |

种下 / 复习 / 订正 / 收获 / 购买 / 过夜后立刻保存；解析用 try/catch，坏了回到默认存档；
`localStorage` 不可用时退回内存并提示「本次进度不会保存」。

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

> 弹窗里的按钮必须放在场景顶层，不能塞进同一个 Container：Phaser 的
> `sortGameObjects` 用 `pointer.camera.renderList.indexOf(gameObject)` 排序，而 Container
> 只把自己放进渲染列表、不会放子对象，子按钮会排到全屏背景板下面而收不到点击。
