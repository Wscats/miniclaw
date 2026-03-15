#!/usr/bin/env node
/**
 * ╔═══════════════════════════════════════════════╗
 * ║  🐾 Mini OpenClaw — 极简 ReAct Agent 引擎     ║
 * ║  零依赖 · 单文件 · 纯 JavaScript · 教学导向    ║
 * ╚═══════════════════════════════════════════════╝
 *
 * 核心思路：
 *   用户输入 → LLM 思考 → 是否需要调用工具？
 *     → 是：执行工具，把结果喂回 LLM，继续循环
 *     → 否：输出最终回答，结束本轮
 *
 * 这就是 ReAct（Reasoning + Acting）的全部。
 *
 * LLM 调用方式：
 *   通过 CodeBuddy CLI 的 `-p --output-format json` 非交互式模式。
 *   不需要 HTTP API，不需要任何第三方库。
 *
 * 使用：
 *   CODEBUDDY_API_KEY=ck_xxx node mini-openclaw.mjs
 */

import { spawn, execSync } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";

// ============================================================================
// 第一部分：工具定义 —— Agent 能使用的能力
// ============================================================================

/**
 * 工具注册表
 * 每个工具 = { name, description, parameters, execute }
 * - name/description/parameters 会告诉 LLM 有哪些工具可用
 * - execute 是真正干活的函数
 */
const TOOLS = [
  {
    name: "read_file",
    description: "读取文件内容",
    parameters: { path: "string: 文件路径" },
    execute: ({ path }) => {
      try { return readFileSync(resolve(path), "utf-8"); }
      catch (e) { return `错误: ${e.message}`; }
    },
  },
  {
    name: "write_file",
    description: "写入文件内容",
    parameters: { path: "string: 文件路径", content: "string: 文件内容" },
    execute: ({ path, content }) => {
      try { writeFileSync(resolve(path), content, "utf-8"); return "写入成功"; }
      catch (e) { return `错误: ${e.message}`; }
    },
  },
  {
    name: "list_dir",
    description: "列出目录下的文件和子目录",
    parameters: { path: "string: 目录路径，默认为当前目录" },
    execute: ({ path = "." }) => {
      try {
        return readdirSync(resolve(path))
          .map((f) => {
            const s = statSync(join(resolve(path), f));
            return `${s.isDirectory() ? "📁" : "📄"} ${f}`;
          })
          .join("\n") || "(空目录)";
      } catch (e) { return `错误: ${e.message}`; }
    },
  },
  {
    name: "run_command",
    description: "执行 shell 命令并返回输出",
    parameters: { command: "string: 要执行的命令" },
    execute: ({ command }) => {
      try { return execSync(command, { encoding: "utf-8", timeout: 30000 }).trim(); }
      catch (e) { return `退出码 ${e.status}: ${(e.stdout || "") + (e.stderr || "")}`; }
    },
  },
];

// ============================================================================
// 第二部分：LLM 调用 —— 通过 CodeBuddy CLI 与大模型对话
// ============================================================================

/**
 * 调用 CodeBuddy CLI 获取 LLM 回复
 *
 * 原理：
 *   codebuddy -p --output-format json --max-turns 1 --tools "" --model <model> "<prompt>"
 *     -p               = 非交互模式（print 后退出）
 *     --output-format  = JSON 格式输出
 *     --max-turns 1    = 只做一轮对话
 *     --tools ""       = 禁用 CLI 自带的工具（我们用自己的工具系统）
 *     输出是一个 JSON 数组，从中提取 assistant 的 output_text
 *
 * @param {string} prompt - 完整的对话 prompt
 * @param {string} model  - 模型名
 * @param {string} apiKey - CodeBuddy API Key
 * @returns {Promise<string>} LLM 的文本回复
 */
function callLLM(prompt, model, apiKey) {
  return new Promise((resolve, reject) => {
    const proc = spawn("codebuddy", [
      "-p",                        // 非交互式
      "--output-format", "json",   // JSON 输出
      "--max-turns", "1",          // 单轮
      "--tools", "",               // 禁用内置工具
      "--model", model,
      prompt,                      // prompt 作为位置参数
    ], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, CODEBUDDY_API_KEY: apiKey },
    });

    let stdout = "", stderr = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.stderr.on("data", (d) => (stderr += d));
    proc.stdin.end(); // 不需要 stdin 输入

    proc.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) {
        return reject(new Error(`CLI 退出 ${code}: ${stderr}`));
      }
      try {
        // 解析 JSON 数组，找到 assistant 消息
        const items = JSON.parse(stdout);
        const assistant = items.find((i) => i.role === "assistant");
        if (!assistant) return resolve(stdout.trim());

        // 从 content blocks 中提取文本
        const blocks = Array.isArray(assistant.content) ? assistant.content : [];
        const text = blocks
          .filter((b) => b.type === "output_text" || b.type === "text")
          .map((b) => b.text)
          .join("");
        resolve(text || stdout.trim());
      } catch {
        resolve(stdout.trim()); // 非 JSON，直接返回原文
      }
    });

    proc.on("error", reject);

    // 90 秒超时保护
    setTimeout(() => { try { proc.kill(); } catch {} reject(new Error("超时")); }, 90000);
  });
}

// ============================================================================
// 第三部分：ReAct 核心循环 —— 思考 + 行动 + 观察
// ============================================================================

/**
 * 构建系统提示词
 * 告诉 LLM：你是一个 Agent，有哪些工具可用，如何调用工具
 *
 * 关键设计：
 *   用一种简单的文本格式让 LLM 发出工具调用指令：
 *   <tool_call>{"name":"工具名","args":{参数}}</tool_call>
 *   如果不需要工具，直接回复文本即可。
 */
function buildSystemPrompt() {
  const toolList = TOOLS.map(
    (t) => `  - ${t.name}: ${t.description}\n    参数: ${JSON.stringify(t.parameters)}`
  ).join("\n");

  return `你是一个智能助手，拥有以下工具：
${toolList}

## 调用规则（严格遵守）
- 需要工具时，回复中**仅**包含：<tool_call>{"name":"工具名","args":{参数}}</tool_call>
- 每次最多调用一个工具
- 如果对话历史中已有 [工具结果] 且与当前问题相关，**禁止再调用同一工具**，直接根据结果回答
- 不需要工具时，直接用自然语言回答`;
}

/**
 * 从 LLM 回复中提取工具调用
 * @param {string} text - LLM 的回复文本
 * @returns {{ name: string, args: object } | null}
 */
function extractToolCall(text) {
  const m = text.match(/<tool_call>([\s\S]*?)<\/tool_call>/);
  if (!m) return null;
  try { return JSON.parse(m[1].trim()); }
  catch { return null; }
}

/**
 * 执行工具
 * @param {{ name: string, args: object }} call - 工具调用
 * @returns {string} 工具执行结果
 */
function executeTool(call) {
  const tool = TOOLS.find((t) => t.name === call.name);
  if (!tool) return `未知工具: ${call.name}`;
  try { return String(tool.execute(call.args || {})); }
  catch (e) { return `工具执行错误: ${e.message}`; }
}

/**
 * ReAct 主循环
 *
 * 流程图：
 *   用户输入
 *     ↓
 *   [拼接 prompt = 系统提示 + 对话历史 + 用户输入]
 *     ↓
 *   调用 LLM → 得到回复
 *     ↓
 *   检测是否包含 <tool_call>
 *     ├── 是 → 执行工具 → 将结果追加到对话 → 回到"调用 LLM"
 *     └── 否 → 输出最终回答，循环结束
 *
 * @param {string} userInput  - 用户本轮输入
 * @param {Array}  history    - 对话历史（跨轮次保持）
 * @param {string} model      - 模型名
 * @param {string} apiKey     - API Key
 * @param {number} maxIter    - 最大迭代次数（防止死循环）
 * @returns {Promise<string>} 最终回复
 */
async function react(userInput, history, model, apiKey, maxIter = 15) {
  // 追加用户消息到历史
  history.push(`User: ${userInput}`);
  let lastCallKey = ""; // 用于检测重复工具调用

  for (let i = 1; i <= maxIter; i++) {
    process.stdout.write(`\x1b[90m  ⚙ 迭代 ${i}/${maxIter}\x1b[0m\r`);

    // 拼接完整 prompt：系统提示 + 全部对话历史
    const prompt = buildSystemPrompt() + "\n\n" + history.join("\n\n");

    // 调用 LLM
    const reply = await callLLM(prompt, model, apiKey);

    // 检查是否有工具调用
    const call = extractToolCall(reply);

    if (!call) {
      // 没有工具调用 → 最终回答
      history.push(`Assistant: ${reply}`);
      return reply;
    }

    // ---- 重复调用检测 ----
    // 如果连续两次调用完全相同的工具+参数，说明模型陷入循环，强制终止
    const callKey = JSON.stringify(call);
    if (callKey === lastCallKey) {
      // 把已有的工具结果作为上下文，强制让模型总结回答
      history.push("System: 工具已执行过，请直接根据上面的工具结果回答用户。");
      const finalPrompt = buildSystemPrompt() + "\n\n" + history.join("\n\n");
      const finalReply = await callLLM(finalPrompt, model, apiKey);
      const cleanReply = finalReply.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, "").trim();
      history.push(`Assistant: ${cleanReply}`);
      return cleanReply || "（已获取工具结果，但模型未生成总结回答）";
    }
    lastCallKey = callKey;

    // 有工具调用 → 执行工具
    console.log(`\x1b[36m  🔧 调用工具: ${call.name}(${JSON.stringify(call.args)})\x1b[0m`);
    const result = executeTool(call);
    console.log(`\x1b[90m  📋 结果: ${result.slice(0, 200)}${result.length > 200 ? "..." : ""}\x1b[0m`);

    // 把 LLM 的工具调用和执行结果追加到历史，继续循环
    // 格式清晰：[工具调用] 和 [工具结果] 让模型明确知道工具已执行过
    history.push(`Assistant: [调用了 ${call.name}]`);
    history.push(`[工具结果]: ${result}`);
  }

  return "⚠️ 达到最大迭代次数，请简化问题后重试。";
}

// ============================================================================
// 第四部分：交互式 REPL —— 命令行界面
// ============================================================================

function main() {
  // ---- 读取配置 ----
  const apiKey = process.env.CODEBUDDY_API_KEY;
  const model = process.env.MODEL || "deepseek-v3-2-volc";

  if (!apiKey) {
    console.error("❌ 请设置环境变量 CODEBUDDY_API_KEY（以 ck_ 开头）");
    console.error("   用法: CODEBUDDY_API_KEY=ck_xxx node mini-openclaw.mjs");
    process.exit(1);
  }

  // ---- 打印 banner ----
  console.log(`
╔═══════════════════════════════════════════════╗
║  🐾 Mini OpenClaw v0.1                        ║
║  极简 ReAct Agent · 零依赖 · 单文件            ║
╚═══════════════════════════════════════════════╝
  🤖 模型: ${model}
  🔧 工具: ${TOOLS.map((t) => t.name).join(", ")}
  💡 输入问题开始对话 · 输入 exit 退出
`);

  // ---- 创建 readline 交互 ----
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "\x1b[32mYou>\x1b[0m " });
  const history = []; // 对话历史（跨轮次保持上下文）
  let busy = false;   // 防止并发 + 防止管道模式提前退出

  rl.prompt();

  rl.on("line", async (line) => {
    const input = line.trim();
    if (!input) { rl.prompt(); return; }
    if (input === "exit" || input === "quit") { console.log("👋 再见！"); process.exit(0); }

    // 清空历史命令
    if (input === "/clear") { history.length = 0; console.log("🗑️  对话已清空\n"); rl.prompt(); return; }

    busy = true;
    try {
      const reply = await react(input, history, model, apiKey);
      console.log(`\n\x1b[32m🤖 Assistant:\x1b[0m\n${reply}\n`);
    } catch (e) {
      console.error(`\n❌ ${e.message}\n`);
    }
    busy = false;
    rl.prompt();
  });

  rl.on("close", () => {
    if (!busy) { console.log("\n👋 再见！"); process.exit(0); }
    // busy 时等 react 循环结束后再退出
    const wait = setInterval(() => {
      if (!busy) { clearInterval(wait); console.log("\n👋 再见！"); process.exit(0); }
    }, 200);
  });
}

main();
