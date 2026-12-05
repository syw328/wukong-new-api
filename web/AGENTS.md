# 前端开发约定

> **白猪私有分支：** 与 `newapi/AGENTS.md` 开头的“白猪私有分支”一段或仓库根 `AGENTS.md` 冲突时以它们为准。
> 本仓门户没有接入端到端测试框架和覆盖率门槛，不为此新增测试框架依赖；`bun run format` 会改写整个目录，只格式化本轮改动的文件。

技术栈和脚本以 `package.json` 为准；包管理、脚本和依赖增删一律用 Bun（`bun install`、`bun add`、`bun run typecheck`、`bun run lint`）。
改过 TS/TSX 就跑 typecheck，并修掉所涉及文件的 lint error。

## 国际化

- 面向用户的文案都走 i18n。React 组件里用 `const { t } = useTranslation()`（子组件也自己取，语言切换才会重渲染）；
  工具函数、常量等非 React 环境才用 `import { t } from 'i18next'`，它不随语言切换更新。
- 各 feature `constants.ts` 里的成功/错误消息（如 `SUCCESS_MESSAGES`、`ERROR_MESSAGES`）存的是 i18n 键，展示时一律包 `t()`：
  `toast.success(t(SUCCESS_MESSAGES.API_KEY_CREATED))`。状态/选项的展示文案存成键（`labelKey` 或与英文一致的 `label`），组件里 `t(...)` 渲染，同一 feature 只用一种。
- 新增这类常量时在 `src/i18n/static-keys.ts` 登记键，或让文案以 `t('...')` 字面量出现，提取脚本才扫得到。

## 组件：先检索，再复用，最后才新增

- 改 UI 前先跑 `bunx shadcn@latest info --json`（取框架、别名、base 和已装组件，作为导入与 API 的依据；官方用法见 https://ui.shadcn.com/docs），用 `rg` 按用途和行为检索 `src/components/`、相关 `src/features/`，通用交互再查 `src/hooks/`；
  读候选组件的实现、props 和实际调用处再定方案。查外部 registry 不能替代项目内检索。
- 顺序：项目业务封装 → 扩展它的 props / 组合 / 兼容扩展 → `src/components/ui/` 基础组件组合 → 新增。只用了 `Button`、`AlertDialog`
  不算复用；已有 `CopyButton`、`ConfirmDialog` 这类封装覆盖的交互，不在 feature 里重新拼一套。文案、图标、尺寸、颜色或所在页面不同不是重写的理由。
- 确需新增替代实现时，在变更说明里写清候选组件缺什么能力。扩展公共组件要保持已有调用行为，不为单个页面塞业务逻辑。
- 业务代码里已有基础组件覆盖的按钮、输入框、选择器、弹层，不手写同等控件，也不绕过封装直接调底层库。

常用入口（不是完整清单）：

| 场景 | 先查 |
| --- | --- |
| 通用弹窗布局 | `@/components/dialog` |
| 删除、危险操作及普通确认 | `@/components/confirm-dialog` |
| 复制与剪贴板 | `@/components/copy-button`、`@/hooks/use-copy-to-clipboard` |
| 空、加载、错误状态 | `@/components/empty-state`、`@/components/loading-state`、`@/components/error-state` |
| 表格、分页、工具栏 | `@/components/data-table`，先读该目录 `README.md` 和公开导出 |
| 基础控件 | `@/components/ui/`，以 `components.json` 和本地实现为准 |

## 写法偏好

- 组件 props 和对象非必要不解构，直接 `props.xxx`；不写两层及以上的嵌套三元。
- 服务端错误统一 `handleServerError(error, fallbackMessage?)`（`src/lib/handle-server-error.ts`），保留服务端具体原因，不把完整 Axios 错误对象（可能带凭据）打到控制台。
  请求拦截器不弹 Toast：由共享 `createAppQueryClient`（`src/lib/query-client.ts`）在 Query/Mutation 最终失败时提示，自动重试中和主动取消不报，
  `meta.errorToast: false` 关闭；自定义 `onError` 的 Mutation 自己负责提示。`success: false` 用 `requireServerSuccess` 或 `createServerError` 抛出，
  不把失败结果当保存成功。`AuthOperationError` 的安全消息不解开展示。
- 测试用现有 Vitest + React Testing Library，放在被测模块自己的 `__tests__/` 目录，按职责命名（`layout.test.ts`），从用户视角断言行为。
