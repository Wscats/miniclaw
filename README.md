# 🐾 Mini OpenClaw

**极简 ReAct Agent 引擎 — 零依赖 · 单文件 · 纯 JavaScript · 教学导向**

用 **一个文件、230 行代码、零 npm 依赖** 实现一个完整的 AI Agent，能自主思考并调用工具完成任务。

## 什么是 ReAct？

```
用户提问 → LLM 思考 → 需要工具吗？
                         ├── 是 → 执行工具 → 把结果喂回 LLM → 继续思考…
                         └── 否 → 输出最终回答 ✅
```

这就是 **ReAct（Reasoning + Acting）** 的全部。Mini OpenClaw 用最少的代码实现了这个循环。

## 架构

```
 mini-openclaw.mjs（单文件，4 个部分）
┌──────────────────────────────────────┐
│  第一部分：工具定义                    │  ← 4 个内置工具
│  第二部分：LLM 调用                   │  ← CodeBuddy CLI 驱动
│  第三部分：ReAct 循环                 │  ← 思考→行动→观察
│  第四部分：交互式 REPL                │  ← 命令行界面
└──────────────────────────────────────┘
```

| 模块 | 作用 |
|------|------|
| **工具定义** | `read_file` · `write_file` · `list_dir` · `run_command` |
| **LLM 调用** | 通过 `codebuddy -p --output-format json` 非交互式调用大模型 |
| **ReAct 循环** | 检测 `<tool_call>` 标签 → 执行工具 → 结果追加到对话 → 继续 |
| **REPL** | readline 交互界面，支持多轮对话、`/clear` 清空历史 |

## 前置条件

- **Node.js** ≥ 18
- **CodeBuddy CLI** — 安装：`npm i -g @tencent-ai/codebuddy-code`
- **API Key** — 以 `ck_` 开头的 CodeBuddy CLI Key

## 快速开始

```bash
# 1. 克隆项目
git clone https://github.com/wscats/enoclaw.git
cd enoclaw

# 2. 设置 API Key（替换为你自己的 key）
export CODEBUDDY_API_KEY=ck_你的key

# 3. 运行
node mini-openclaw.mjs
```

启动后你会看到：

```
╔═══════════════════════════════════════════════╗
║  🐾 Mini OpenClaw v0.1                        ║
║  极简 ReAct Agent · 零依赖 · 单文件            ║
╚═══════════════════════════════════════════════╝
  🤖 模型: deepseek-v3-2-volc
  🔧 工具: read_file, write_file, list_dir, run_command
  💡 输入问题开始对话 · 输入 exit 退出

You>
```

也可以指定其他模型：

```bash
MODEL=hunyuan-2.0-thinking node mini-openclaw.mjs
```

## 使用示例

### 场景一：普通对话（无工具调用）

直接提问，Agent 不需要任何工具就能回答：

```
You> 你好，介绍一下你自己

  ⚙ 迭代 1/15

🤖 Assistant:
我是一个智能助手，拥有读写文件、列出目录、执行命令等工具，
可以帮助你完成编程、调试、项目维护等开发相关工作。
```

**流程**：用户输入 → LLM 判断不需要工具 → 直接回答（1 次迭代）

---

### 场景二：读取文件并分析（工具调用：read_file）

让 Agent 读取一个文件并解释内容：

```
You> 读取 .gitattributes 文件内容并解释它的作用

  ⚙ 迭代 1/15
  🔧 调用工具: read_file({"path":".gitattributes"})
  📋 结果: # Auto detect text files and perform LF normalization
            * text=auto

  ⚙ 迭代 2/15

🤖 Assistant:
.gitattributes 文件用于配置 Git 对文件的处理方式：
- `* text=auto`：对所有文件启用文本自动检测和行尾 LF 标准化
- 确保在不同操作系统上协作时，行尾字符保持一致
```

**流程**：用户输入 → LLM 决定调用 `read_file` → 执行工具 → 拿到结果 → LLM 据此回答（2 次迭代）

---

### 场景三：执行命令获取系统信息（工具调用：run_command）

让 Agent 执行 shell 命令查看系统环境：

```
You> 用命令查看当前的 node 版本和操作系统信息

  ⚙ 迭代 1/15
  🔧 调用工具: run_command({"command":"node --version && uname -a"})
  📋 结果: v22.22.0
            Darwin Enos-MacBook-Pro.local 24.6.0 ... arm64

  ⚙ 迭代 2/15

🤖 Assistant:
当前环境信息：
- Node.js 版本：v22.22.0
- 操作系统：macOS Darwin (Apple Silicon arm64)
```

**流程**：用户输入 → LLM 决定调用 `run_command` → 执行命令 → 拿到输出 → LLM 总结回答（2 次迭代）

## 交互命令

| 命令 | 作用 |
|------|------|
| `exit` / `quit` | 退出程序 |
| `/clear` | 清空对话历史，重新开始 |

## 环境变量

| 变量 | 必填 | 说明 |
|------|------|------|
| `CODEBUDDY_API_KEY` | ✅ | CodeBuddy CLI Key（`ck_` 开头） |
| `MODEL` | ❌ | 模型名，默认 `deepseek-v3-2-volc` |

可用模型：`deepseek-v3-2-volc` · `hunyuan-2.0-thinking` · `glm-5.0` · `glm-4.7` · `minimax-m2.5` · `kimi-k2.5`

## 工作原理

```
┌─────────┐    prompt     ┌──────────────┐    spawn     ┌───────────────┐
│  用户    │ ────────────→ │  ReAct 循环   │ ──────────→ │ CodeBuddy CLI │
│  输入    │              │  (react函数)   │ ←────────── │  (LLM 回复)   │
└─────────┘              └──────┬───────┘    JSON       └───────────────┘
                                │
                    检测 <tool_call> 标签
                                │
                    ┌───────────┴───────────┐
                    │ 有                     │ 无
                    ▼                       ▼
              ┌──────────┐           ┌──────────┐
              │ 执行工具  │           │ 输出回答  │
              │ 追加结果  │           │ 循环结束  │
              │ 继续循环  │           └──────────┘
              └──────────┘
```

**关键设计决策：**

1. **文本标签式工具调用**：通过 `<tool_call>JSON</tool_call>` 标签而非 OpenAI function calling 格式，更简单、模型兼容性更好
2. **CLI 而非 HTTP**：直接 spawn CodeBuddy CLI 进程，省去 HTTP 客户端实现
3. **纯文本对话历史**：用 `User:` / `Assistant:` / `[工具结果]:` 前缀拼接，简单直观
4. **重复调用检测**：防止模型陷入重复调用同一工具的死循环


# 流程解析

1. 用户输入问题
```
读取test
```

2. 拼接完整 prompt：预设的系统提示（即读取本地的工具集配置，并要求AI使用工具的时候带上 <tool_call> 标签） + 定制的规范（如每次最多调用一个工具） + 对话历史[0](首次为用户输入问题：读取test）
```
"你是一个智能助手，拥有以下工具：  - read_file: 读取文件内容    参数: {\"path\":\"string: 文件路径\"}  - write_file: 写入文件内容    参数: {\"path\":\"string: 文件路径\",\"content\":\"string: 文件内容\"}  - list_dir: 列出目录下的文件和子目录    参数: {\"path\":\"string: 目录路径，默认为当前目录\"}  - run_command: 执行 shell 命令并返回输出    参数: {\"command\":\"string: 要执行的命令\"}## 调用规则（严格遵守）- 需要工具时，回复中**仅**包含：<tool_call>{\"name\":\"工具名\",\"args\":{参数}}</tool_call>- 每次最多调用一个工具- 如果对话历史中已有 [工具结果] 且与当前问题相关，**禁止再调用同一工具**，直接根据结果回答- 不需要工具时，直接用自然语言回答User: 读取test"
```

3. AI的回复，会带上回复 + <tool_call>{/**你提供的工具**/}</tool_call>
```
'我来帮您读取测试相关的内容。首先，我需要了解当前目录结构和查找测试文件。让我创建一个任务来规划这项工作。<tool_call>{"name": "TaskCreate", "args": {"title": "读取测试文件和相关内容", "description": "探索项目结构，查找测试文件，读取相关内容"}}</tool_call>'
```

4. 用正则解析 <tool_call> 标签，得到 JSON 格式包含工具名和参数
```
{"name": "TaskCreate", "args": {"title": "读取测试文件和相关内容", "description": "探索项目结构，查找测试文件，读取相关内容"}}
```

5. 调用工具，得到结果, 结果会追加到对话历史中
```
对话历史[0]: 读取test
工具结果[1]: 读取test
对话历史[2]:
工具结果[3]: 
```

6. 重复第 2-6 步，直到对话结束
7. 直到没有工具调用 → 最终回答

## License

MIT
