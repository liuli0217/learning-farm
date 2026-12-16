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

## 部署到 Cloudflare

仓库根目录就是应用目录。

### Workers 静态资源（新控制台推荐）

1. Cloudflare Dashboard → `Compute` → `Workers & Pages` → `Create application` → `Import a repository`。
2. 选择本仓库，项目名填 `learning-farm`。
3. 构建命令：`npm ci && npm run build`
4. 部署命令：`npx wrangler deploy`
5. 可选环境变量：`NODE_VERSION=20`（仓库已有 `.nvmrc`）。
6. 点部署。`wrangler.jsonc` 已将 `dist/` 配置为静态资源目录。

### Pages（如果控制台仍提供该入口）

- Root directory：留空
- Build command：`npm ci && npm run build`
- Build output directory：`dist`
- Environment variable：`NODE_VERSION=20`

也可以先构建，再直接上传 `dist/`。
