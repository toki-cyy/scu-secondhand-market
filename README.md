# 四川大学校园二手集市

> **在线演示（点开就能用）**：https://toki-cyy.github.io/scu-market-demo/
> 这是纯前端演示版，接口逻辑跑在浏览器里、数据存 localStorage，不需要服务器；第一次打开会自动灌入 24 件演示商品。
>
> 演示账号：学生 `2026131400001` / `ScuStudent2026!`　管理员 `2026000000001` / `ScuAdmin2026!`
> 登录页有「一键填入学生账号」按钮，不用手敲 13 位学号。
>
> 本仓库是带真实后端的完整版：Node.js 原生 http + SQLite 持久化，可本地 `一键启动.bat` 运行，也可用 Docker 部署。

项目包含原有静态页面和新增的 Node.js 后端。用户、闲置商品、求购信息、标签、会话与消息统一持久化到 SQLite 数据库，关闭浏览器后不会丢失。

## 功能一览

| 模块 | 能做什么 |
| --- | --- |
| 首页 | 搜索 + 分类筛选、商品卡片等高网格、整卡可点进详情、图片角标直达私信、AI 语义推荐 |
| 商品详情 | 大图、成色/价格/可交易至、卖家卡片、同卖家其他闲置、一键私信（区分未登录 / 他人 / 自己） |
| 发布闲置 | 图片上传、原生表单与 JSON 双通道、**边写描述边做 AI 语义匹配**（标签 + 在售最接近 Top3） |
| 求购大厅 | 发布求购、AI 匹配、点「我有这件」直接私信求购者 |
| 私信 | 按人建会话（幂等）、会话归属隔离、定向开场白、未读与空态引导 |
| 管理后台 | 待审核商品通过/驳回、用户与标签管理、SQLite 数据查看 |

买卖是双向闭环：卖家可以发闲置，也可以去求购大厅认领需求；买家可以发求购，也可以去首页找货并直接联系卖家。

## 运行环境

- Node.js 22.5 或更高版本
- 无需安装第三方 npm 包，数据库使用 Node 内置 `node:sqlite`

## 启动

```powershell
cd <项目所在目录>\ershou3
.\一键启动.bat
```

浏览器打开 <http://localhost:3000>。

项目内含 `runtime\node.exe`，无需另外安装 Node.js。必须通过启动文件运行后端，不能直接双击 `index.html`，否则浏览器无法调用 `/api` 接口。

也可以直接运行 `node server.js`。`一键启动.bat` 会自动使用项目内的 Node.js 运行环境，并打开浏览器。

首次运行会自动创建：

- `data/ershou.sqlite`：业务数据库
- `data/ershou.sqlite-wal`：SQLite 运行日志

如需修改端口、管理员账号或相似度 API，先将 `.env.example` 复制为 `.env`，再修改配置。

默认开发管理员账号：

- 学号：`2026000000001`
- 密码：`ScuAdmin2026!`

默认演示学生账号：

- 学号：`2026131400001`
- 密码：`ScuStudent2026!`

另有 10 个演示学生账号，学号为 `2026131400002`～`2026131400011`，统一密码为 `ScuDemo2026!`。管理员可在“用户数据”页面查看全部账号。

管理员登录后可打开 `data-viewer.html`，在浏览器只读查看用户、商品、求购、标签和消息数量；也可以双击 `查看后台数据.bat`，在命令行查看同类统计。

两个账号位于同一个用户表，通过 `role` 字段区分。登录接口自动返回角色，管理员接口在服务端再次校验，不依赖前端页面自行声明身份。生产环境可设置 `DEMO_STUDENT_ENABLED=false` 关闭演示学生账号。

## 找回密码

找回密码页面为 `forgot-password.html`，需要填写学号、注册邮箱或手机号、图形验证码，再输入一次性验证码和新密码。验证码 10 分钟过期，最多尝试 5 次；密码重置成功后该账号的其他登录会话会失效。

当前默认使用 `PASSWORD_RESET_MODE=console` 本地演示模式，验证码会显示在找回密码页并打印到后端窗口。正式部署时应配置 `PASSWORD_RESET_MODE=webhook`、`RESET_DELIVERY_WEBHOOK_URL` 和 `RESET_DELIVERY_API_KEY`，由 HTTPS 消息网关实际发送邮件或短信，并关闭 `ALLOW_DEV_RESET_CODE`。

演示账号联系方式：

- 管理员：`2026000000001@stu.scu.edu.cn` / `13800000000`
- 演示学生：`2026131400001@stu.scu.edu.cn` / `13800000001`

## 导入其他平台用户

可将授权导出的用户 JSON 导入后端：

```powershell
node scripts/import-users.js .\users.json
```

JSON 格式为 `{ "users": [{ "studentId": "2026...", "name": "姓名", "email": "...", "phone": "...", "campus": "江安" }] }`。也可配置 `THIRD_PARTY_USER_API_URL` 从授权 HTTPS 接口拉取。导入账号默认是学生，管理员权限不会由导入接口创建。

登录页不显示身份切换；登录接口根据账号 `role` 自动返回学生或管理员身份，并跳转到对应界面。普通学生账号访问管理接口会被服务端拒绝。

生产环境必须在 `.env` 中修改默认管理员密码，并将服务部署在 HTTPS 反向代理之后。

## AI 相似度 API

后端读取以下环境变量：

```dotenv
SIMILARITY_API_URL=https://api.openai.com/v1/embeddings
SIMILARITY_API_KEY=your_api_key
SIMILARITY_MODEL=text-embedding-3-small
```

接口兼容 OpenAI Embeddings 协议。后端会拒绝非 HTTPS 地址，API 密钥只保存在服务端，不会发送到浏览器。Embedding 结果按文本哈希缓存在 SQLite 中，避免重复调用。

未配置 API 密钥或远程接口暂时不可用时，系统会降级为本地中文语义相似度算法，并在页面标注“本地语义匹配”。最终匹配分为：

- 文本语义相似度：78%
- 分类一致性：12%
- 价格 / 预算契合度：10%

## 主要 API

| 方法 | 地址 | 说明 |
| --- | --- | --- |
| `GET` | `/api/bootstrap` | 初始化页面数据与当前登录用户 |
| `POST` | `/api/auth/register` | 13 位学号注册 |
| `POST` | `/api/auth/login` | 登录并设置 HttpOnly 会话 Cookie |
| `POST` | `/api/goods` | 发布闲置，写入待审核队列 |
| `POST` | `/api/wants` | 发布求购并执行语义匹配 |
| `GET` | `/api/recommendations` | 获取 AI 语义推荐 |
| `PATCH` | `/api/goods/:id/approve` | 管理员通过审核 |
| `PATCH` | `/api/goods/:id/reject` | 管理员驳回 |
| `GET` | `/api/admin/users` | 管理员查看统一用户列表 |

## 测试

```powershell
node --test tests/*.test.js
```

## 数据备份

停止服务后复制 `data/ershou.sqlite` 即可完成完整备份。恢复时将备份文件放回 `data/ershou.sqlite`。

## Codex 系统代理

如 Windows 已启用 HTTP/HTTPS 系统代理，可使用 `tools/proxy/enable-codex-system-proxy.ps1` 将系统代理写入 Codex 可继承的用户环境变量；恢复方法见 `tools/proxy/README.md`。脚本不会修改模型、登录信息或 `config.toml`。
