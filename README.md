# Learning Farm · 小小学科农场

A 阶段单机学科农场：把知识点种下，按间隔重复浇水复习，答对后成长并收获，用积分装扮农场。

纯前端静态应用，没有后端或数据库；进度保存在浏览器 `localStorage` 中。

## 技术栈

- React 18 + TypeScript
- Phaser 3
- Vite 5

## 本地运行

```bash
npm ci
npm run dev
```

构建后直接启动本地游戏窗口：

```bash
npm run build
npm run play
```

## 检查与测试

```bash
npm run typecheck
npm run check
npm run self-test
```

`self-test` 需要本机安装 Chrome/Chromium。

## 部署到 Cloudflare Pages

仓库根目录就是应用目录，因此构建配置为：

- Root directory: 留空（仓库根目录）
- Build command: `npm ci && npm run build`
- Build output directory: `dist`
- Environment variable: `NODE_VERSION=20`

也可以先构建，再直接上传 `dist/`。

## 目录

- `src/` — React UI、Phaser 场景、调度器与经济系统
- `MECHANICS.md` — 机制与数值表
- `run.mjs` — 本地游玩、截图和自测试入口
