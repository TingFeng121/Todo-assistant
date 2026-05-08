const express = require("express");
const cors = require("cors");
const axios = require("axios");
const https = require("https");
const fs = require("fs");
const path = require("path");
const TodoManager = require("./src/core/todo-manager");
const ChatManager = require("./src/core/chat-manager");
const LocalStorage = require("./src/storage/local-storage");
const WinClawAPI = require("./src/api/winclaw-api");
const CommandParser = require("./src/core/command-parser");

const DEFAULT_CONFIG = {
  baseUrl: "",  // 用户自定义 API 地址
  token: "",    // 用户自定义 Token
  api: "openai-completions",
  model: "",    // 用户自定义模型
  timeoutMs: 30000,
  allowInsecureTls: true
};

const parser = new CommandParser();
let initialized = false;
let bootHealth = { ok: false, message: "未检测" };

function buildApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.join(__dirname, "public")));
  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });

  const todoManager = new TodoManager(LocalStorage);
  const chatManager = new ChatManager(LocalStorage);

  app.get("/health", (req, res) => {
    res.json({ status: "ok", initialized, bootHealth, timestamp: new Date().toISOString() });
  });

  app.get("/api/config", async (req, res) => {
    const cfg = loadConfig();
    res.json({ success: true, data: { ...cfg, token: cfg.token ? "******" : "" } });
  });

  app.post("/api/config", async (req, res) => {
    const nextCfg = { ...loadConfig(), ...req.body };
    saveConfig(nextCfg);
    WinClawAPI.configure(nextCfg.baseUrl, nextCfg.token);
    const status = await checkRemoteStatus(nextCfg);
    bootHealth = status;
    res.json({ success: true, data: { ...status, config: { ...nextCfg, token: nextCfg.token ? "******" : "" } } });
  });

  app.post("/api/config/test", async (req, res) => {
    const testCfg = { ...loadConfig(), ...req.body };
    try {
      const status = await checkRemoteStatus(testCfg);
      res.json({ success: status.ok, message: status.message, data: status });
    } catch (error) {
      res.json({ success: false, error: mapApiError(error) });
    }
  });

  app.get("/api/status", async (req, res) => {
    const cfg = loadConfig();
    const status = await checkRemoteStatus(cfg);
    res.json({ success: status.ok, message: status.message, data: status });
  });

  app.get("/api/data", (req, res) => {
    res.json({
      success: true,
      data: {
        todos: todoManager.todos,
        chatHistory: chatManager.messages
      }
    });
  });

  app.post("/api/todo/add", async (req, res) => {
    try {
      const { content, startDate, dueDate, priority, recurrence } = req.body;
      if (!content) {
        res.status(400).json({ success: false, error: "任务内容不能为空" });
        return;
      }
      const newTodo = {
        content,
        startDate: startDate || null,
        dueDate: dueDate || null,
        priority: priority || "中",
        recurrence: recurrence || { type: "none" }
      };
      const added = await todoManager.addTodos([newTodo]);
      res.json({ success: true, data: added[0] });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post("/api/todo/update", async (req, res) => {
    try {
      const updated = await todoManager.updateTodo(req.body.id, req.body.updates || {});
      res.json({ success: true, data: updated });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post("/api/todo/delete", async (req, res) => {
    try {
      const id = req.body.id;
      const todo = todoManager.todos.find((t) => t.id === id);
      if (todo?.sourceMessageId) {
        await chatManager.deleteMessage(todo.sourceMessageId);
      }
      await todoManager.deleteTodo(id);
      res.json({ success: true });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post("/api/todo/toggle", async (req, res) => {
    try {
      const { id, completed } = req.body;
      const data = completed ? await todoManager.completeTodo(id) : await todoManager.uncompleteTodo(id);
      res.json({ success: true, data });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post("/api/todo/organize", async (req, res) => {
    const data = await todoManager.organizeTodos();
    res.json({ success: true, data });
  });

  app.get("/api/todo/stats", (req, res) => {
    const stats = todoManager.getStats();
    res.json({ success: true, data: stats });
  });

  app.post("/api/chat/clear", async (req, res) => {
    await chatManager.clearHistory();
    await LocalStorage.set("draftInput", "");
    const todos = todoManager.todos.filter((t) => !t.sourceMessageId);
    todoManager.todos = todos;
    await LocalStorage.set("todos", todos);
    res.json({ success: true });
  });

  app.post("/api/chat/delete", async (req, res) => {
    try {
      const { id } = req.body;
      const message = chatManager.messages.find((m) => m.id === id);
      if (message?.linkedTodoIds?.length) {
        for (const todoId of message.linkedTodoIds) {
          const exists = todoManager.todos.some((t) => t.id === todoId);
          if (exists) await todoManager.deleteTodo(todoId);
        }
      }
      await chatManager.deleteMessage(id);
      res.json({ success: true });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post("/api/chat/recall", async (req, res) => {
    try {
      const { id } = req.body;
      const message = chatManager.messages.find((m) => m.id === id);
      if (message?.linkedTodoIds?.length) {
        for (const todoId of message.linkedTodoIds) {
          const exists = todoManager.todos.some((t) => t.id === todoId);
          if (exists) await todoManager.deleteTodo(todoId);
        }
      }
      await chatManager.recallMessage(id);
      res.json({ success: true });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post("/api/export/txt", async (req, res) => {
    const format = req.body.format || "all";
    res.json({ success: true, content: todoManager.exportToText(format) });
  });

  app.post("/api/export/xlsx", async (req, res) => {
    try {
      const xlsx = require("xlsx");
      const rows = (todoManager.todos || []).map((todo) => ({
        标题: todo.content,
        开始时间: todo.startDate || "",
        截止时间: todo.dueDate,
        优先级: todo.priority,
        场景分类: todo.category,
        循环类型: formatRecurrenceLabel(todo.recurrence),
        时效分类: todo.timeCategory || "",
        状态: todo.completed ? "已完成" : "待完成",
        备注: todo.notes || ""
      }));
      const ws = xlsx.utils.json_to_sheet(rows);
      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, ws, "todos");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
      res.json({ success: true, data: buffer.toString("base64") });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post("/api/backup", async (req, res) => {
    const backupPath = await LocalStorage.backup();
    res.json({ success: true, path: backupPath });
  });

  app.post("/api/chat", async (req, res) => {
    try {
      const content = (req.body.message || "").trim();
      if (!content) {
        return res.status(400).json({ success: false, error: "消息不能为空" });
      }
      const result = await processChat(content, { todoManager, chatManager, stream: false });
      res.json({
        success: true,
        mode: result.mode,
        data: {
          reply: result.reply,
          parsedTodos: result.parsedTodos,
          userMessage: result.userMessage,
          assistantMessage: result.assistantMessage,
          todos: todoManager.todos,
          chatHistory: chatManager.getMessages()
        }
      });
    } catch (error) {
      const message = mapApiError(error);
      res.status(500).json({ success: false, error: message });
    }
  });

  app.post("/api/chat/stream", async (req, res) => {
    const content = (req.body.message || "").trim();
    if (!content) {
      return res.status(400).json({ success: false, error: "消息不能为空" });
    }
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Transfer-Encoding", "chunked");
    res.setHeader("Cache-Control", "no-cache");
    try {
      const writeEvent = (type, payload) => {
        res.write(`${JSON.stringify({ type, payload })}\n`);
      };
      writeEvent("started", { ok: true });
      const result = await processChat(content, {
        todoManager,
        chatManager,
        stream: true,
        onDelta: (delta) => writeEvent("delta", { text: delta })
      });
      writeEvent("done", {
        mode: result.mode,
        reply: result.reply,
        parsedTodos: result.parsedTodos,
        userMessage: result.userMessage,
        assistantMessage: result.assistantMessage,
        todos: todoManager.todos,
        chatHistory: chatManager.getMessages()
      });
      res.end();
    } catch (error) {
      res.write(`${JSON.stringify({ type: "error", payload: { message: mapApiError(error) } })}\n`);
      res.end();
    }
  });

  async function initData() {
    if (initialized) return;
    await todoManager.init();
    await chatManager.init();
    const cfg = loadConfig();
    if (cfg.baseUrl && cfg.token) {
      WinClawAPI.configure(cfg.baseUrl, cfg.token);
      bootHealth = await checkRemoteStatus(cfg);
    } else {
      bootHealth = { ok: false, message: "请先配置 API 地址和 Token" };
    }
    initialized = true;
  }

  return { app, initData };
}

async function processChat(content, { todoManager, chatManager, stream, onDelta }) {
  const userMessage = await chatManager.addMessage("user", content);
  const cmd = parser.parse(content);
  
  const operations = [];
  
  if (cmd.matched) {
    const result = await executeCommand(cmd, todoManager);
    operations.push({
      type: "command_executed",
      action: cmd.action,
      result: result.substring(0, 100)
    });
    const debugInfo = buildDebugInfo({
      mode: "command",
      command: cmd,
      parsedTodos: [],
      content,
      operations
    });
    const assistantMessage = await chatManager.addMessage("assistant", result, { debugInfo });
    return {
      mode: "command",
      reply: result,
      parsedTodos: [],
      userMessage,
      assistantMessage
    };
  }

  const cfg = loadConfig();
  const recent = chatManager.getContextMessages(3500);
  
  operations.push({
    type: "api_request",
    endpoint: `${cfg.baseUrl}/chat/completions`,
    model: cfg.model,
    contextMessagesCount: recent.length
  });
  
  const aiResult = stream
    ? await requestWinClawStream(cfg, content, recent, onDelta)
    : await requestWinClaw(cfg, content, recent);

  operations.push({
    type: "api_response",
    textLength: aiResult.text.length,
    rawResponse: aiResult.text.substring(0, 500)
  });

  const reduced = reduceRecurringCandidates(aiResult.todos);
  
  operations.push({
    type: "todos_parsed",
    count: reduced.todos?.length || 0,
    afterDeduplication: reduced.todos?.length || 0,
    detail: reduced.detail
  });

  const debugInfo = buildDebugInfo({
    mode: "ai",
    command: null,
    parsedTodos: reduced.todos,
    content,
    operationDetail: reduced.detail,
    operations
  });
  const assistantMessage = await chatManager.addMessage("assistant", aiResult.text, { debugInfo });
  let added = [];
  if (Array.isArray(reduced.todos) && reduced.todos.length > 0) {
    added = await todoManager.addTodos(
      reduced.todos.map((todo) => ({
        ...todo,
        sourceMessageId: userMessage.id
      }))
    );
    await chatManager.bindTodos(userMessage.id, added.map((t) => t.id));
    
    operations.push({
      type: "todos_saved",
      count: added.length,
      todos: added.map(t => ({ id: t.id, content: t.content, dueDate: t.dueDate }))
    });
  }

  return {
    mode: "ai",
    reply: aiResult.text,
    parsedTodos: added,
    userMessage,
    assistantMessage
  };
}

function loadConfig() {
  const stored = LocalStorage.get("apiConfig") || {};
  // 只有当 stored 中有值时才使用，否则使用默认值
  const merged = {
    baseUrl: stored.baseUrl || DEFAULT_CONFIG.baseUrl,
    token: stored.token || DEFAULT_CONFIG.token,
    api: stored.api || DEFAULT_CONFIG.api,
    model: stored.model || DEFAULT_CONFIG.model,
    timeoutMs: stored.timeoutMs || DEFAULT_CONFIG.timeoutMs,
    allowInsecureTls: stored.allowInsecureTls !== undefined ? stored.allowInsecureTls : DEFAULT_CONFIG.allowInsecureTls
  };
  if (process.env.WINCLAW_API_URL) merged.baseUrl = process.env.WINCLAW_API_URL;
  if (process.env.WINCLAW_API_TOKEN) merged.token = process.env.WINCLAW_API_TOKEN;
  return merged;
}

function saveConfig(config) {
  LocalStorage.set("apiConfig", config);
}

async function checkRemoteStatus(config) {
  try {
    // 先尝试使用聊天端点进行验证，这是最关键的功能
    const testUrl = `${stripLastSlash(config.baseUrl)}/chat/completions`;
    const testPayload = {
      model: config.model || "gpt-3.5-turbo",
      messages: [{ role: "user", content: "test" }],
      max_tokens: 1
    };
    
    await axios.post(testUrl, testPayload, {
      headers: { 
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json"
      },
      timeout: 5000,
      ...buildTlsOptions(config)
    });
    return { ok: true, message: "API连通正常" };
  } catch (error) {
    // 如果聊天端点失败，尝试使用/models端点
    try {
      const probe = await axios.get(`${stripLastSlash(config.baseUrl)}/models`, {
        headers: { Authorization: `Bearer ${config.token}` },
        timeout: 5000,
        ...buildTlsOptions(config)
      });
      return { ok: true, message: "API连通正常", modelCount: probe.data?.data?.length || 0 };
    } catch (modelError) {
      // 如果两个端点都失败，返回错误信息
      return { ok: false, message: mapApiError(error) };
    }
  }
}

function stripLastSlash(url) {
  return (url || "").replace(/\/+$/, "");
}

function trimText(text, maxChars = 8000) {
  if (!text || text.length <= maxChars) return text;
  return text.slice(text.length - maxChars);
}

async function requestWinClaw(config, userMessage, contextMessages) {
  const url = `${stripLastSlash(config.baseUrl)}/chat/completions`;
  const nowDate = getLocalDateString();
  const nowWeekday = getWeekdayCn(new Date());
  const systemPrompt =
    `你是待办助手。当前日期是 ${nowDate}（${nowWeekday}）。` +
    "请严格基于当前日期理解“今天/明天/本周五/下周一”等时间词，禁止使用历史年份或与当前日期明显冲突的日期。" +
    "若用户表达重复计划（如每周五、每天、每月10号），请输出 recurrence 字段。" +
    "请先正常回复用户，再在最后给出JSON块：{\"todos\":[{\"content\":\"\",\"dueDate\":\"YYYY-MM-DD\",\"priority\":\"高/中/低\",\"category\":\"工作事务/生活琐事/重要紧急/普通备忘\",\"notes\":\"\",\"recurrence\":{\"type\":\"none|daily|weekly|monthly\",\"weekday\":5,\"dayOfMonth\":10}}]}。若无待办返回空数组。";

  const history = (contextMessages || []).map((msg) => ({
    role: msg.role === "assistant" ? "assistant" : "user",
    content: trimText(msg.content, 1000)
  }));

  const payload = {
    model: config.model,
    stream: false,
    temperature: 0.3,
    messages: [
      { role: "system", content: systemPrompt },
      ...history.slice(-10),
      { role: "user", content: trimText(userMessage, 1200) }
    ]
  };

  const response = await axios.post(url, payload, {
    timeout: config.timeoutMs || 30000,
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json"
    },
    ...buildTlsOptions(config)
  });

  const text = response.data?.choices?.[0]?.message?.content || "";
  const todos = sanitizeTodos(WinClawAPI.parseTodosFromResponse(text), userMessage, nowDate);
  return { text, todos };
}

async function requestWinClawStream(config, userMessage, contextMessages, onDelta) {
  const url = `${stripLastSlash(config.baseUrl)}/chat/completions`;
  const nowDate = getLocalDateString();
  const nowWeekday = getWeekdayCn(new Date());
  const systemPrompt =
    `你是待办助手。当前日期是 ${nowDate}（${nowWeekday}）。` +
    "请严格基于当前日期理解“今天/明天/本周五/下周一”等时间词，禁止使用历史年份或与当前日期明显冲突的日期。" +
    "若用户表达重复计划（如每周五、每天、每月10号），请输出 recurrence 字段。" +
    "请先正常回复用户，再在最后给出JSON块：{\"todos\":[{\"content\":\"\",\"dueDate\":\"YYYY-MM-DD\",\"priority\":\"高/中/低\",\"category\":\"工作事务/生活琐事/重要紧急/普通备忘\",\"notes\":\"\",\"recurrence\":{\"type\":\"none|daily|weekly|monthly\",\"weekday\":5,\"dayOfMonth\":10}}]}。若无待办返回空数组。";

  const history = (contextMessages || []).map((msg) => ({
    role: msg.role === "assistant" ? "assistant" : "user",
    content: trimText(msg.content, 1000)
  }));

  const payload = {
    model: config.model,
    stream: true,
    temperature: 0.3,
    messages: [
      { role: "system", content: systemPrompt },
      ...history.slice(-10),
      { role: "user", content: trimText(userMessage, 1200) }
    ]
  };

  const response = await axios.post(url, payload, {
    timeout: config.timeoutMs || 30000,
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json"
    },
    responseType: "stream",
    ...buildTlsOptions(config)
  });

  let fullText = "";
  await new Promise((resolve, reject) => {
    let buffer = "";
    response.data.on("data", (chunk) => {
      buffer += chunk.toString("utf-8");
      const parts = buffer.split("\n");
      buffer = parts.pop() || "";
      for (const line of parts) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed?.choices?.[0]?.delta?.content || "";
          if (delta) {
            fullText += delta;
            if (onDelta) onDelta(delta);
          }
        } catch (e) {
          // ignore invalid stream fragments
        }
      }
    });
    response.data.on("end", resolve);
    response.data.on("error", reject);
  });

  const todos = sanitizeTodos(WinClawAPI.parseTodosFromResponse(fullText), userMessage, nowDate);
  return { text: fullText, todos };
}

function buildDebugInfo({ mode, command, parsedTodos, content, operationDetail, operations }) {
  return {
    mode,
    now: new Date().toISOString(),
    inputPreview: trimText(content, 120),
    operation: command ? `执行指令: ${command.action}` : "调用AI并解析待办",
    operationDetail: operationDetail || null,
    parsedTodoCount: Array.isArray(parsedTodos) ? parsedTodos.length : 0,
    command,
    operations: operations || []
  };
}

function reduceRecurringCandidates(todos) {
  if (!Array.isArray(todos) || todos.length <= 1) {
    return { todos: todos || [], detail: "无需合并循环任务" };
  }
  const recurrenceTodos = todos.filter((t) => t?.recurrence?.type && t.recurrence.type !== "none");
  if (!recurrenceTodos.length) {
    return { todos, detail: "未识别到循环规则，按原样创建" };
  }

  const grouped = new Map();
  for (const todo of todos) {
    const recurrence = todo?.recurrence?.type || "none";
    const key = recurrence === "none"
      ? `none-${todo.content}-${todo.dueDate}`
      : `${normalizeTodoContent(todo.content)}|${recurrence}|${todo.recurrence?.weekday ?? ""}|${todo.recurrence?.dayOfMonth ?? ""}`;
    if (!grouped.has(key)) {
      grouped.set(key, todo);
      continue;
    }
    const existed = grouped.get(key);
    const existedDate = parseDateSafe(existed.dueDate);
    const currentDate = parseDateSafe(todo.dueDate);
    if (existedDate && currentDate && currentDate < existedDate) {
      grouped.set(key, todo);
    }
  }
  const merged = [...grouped.values()];
  const detail = `原始解析 ${todos.length} 条，循环合并后 ${merged.length} 条`;
  return { todos: merged, detail };
}

function normalizeTodoContent(content) {
  return String(content || "").replace(/\s+/g, "").replace(/[，。,.!！]/g, "");
}

function sanitizeTodos(todos, userMessage, nowDateStr) {
  if (!Array.isArray(todos)) return [];
  const today = new Date(nowDateStr);
  today.setHours(0, 0, 0, 0);
  return todos.map((todo) => {
    const normalized = { ...todo };
    const parsed = parseDateSafe(normalized.dueDate);
    if (!parsed) {
      normalized.dueDate = inferDateFromText(userMessage, nowDateStr);
      return normalized;
    }
    const tooOld = parsed.getTime() < today.getTime() - 365 * 24 * 60 * 60 * 1000;
    if (tooOld) {
      normalized.dueDate = inferDateFromText(userMessage, nowDateStr);
    } else {
      normalized.dueDate = formatDate(parsed);
    }
    normalized.recurrence = inferRecurrenceFromText(userMessage, normalized);
    return normalized;
  });
}

function inferRecurrenceFromText(text, todo) {
  const raw = `${String(text || "")} ${String(todo?.content || "")}`;
  const weekly = raw.match(/每周([一二三四五六日天])/);
  if (weekly) {
    const map = { "日": 0, "天": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6 };
    return { type: "weekly", weekday: map[weekly[1]] ?? 1 };
  }
  if (/每天/.test(raw)) {
    return { type: "daily" };
  }
  const monthly = raw.match(/每月(\d{1,2})[号日]?/);
  if (monthly) {
    const day = Math.max(1, Math.min(31, Number(monthly[1])));
    return { type: "monthly", dayOfMonth: day };
  }
  if (todo?.recurrence?.type) {
    return todo.recurrence;
  }
  return { type: "none" };
}

function inferDateFromText(text, nowDateStr) {
  const now = new Date(nowDateStr);
  now.setHours(0, 0, 0, 0);
  const raw = String(text || "");
  if (/今天|今日/.test(raw)) return formatDate(now);
  if (/明天/.test(raw)) return formatDate(addDays(now, 1));
  if (/后天/.test(raw)) return formatDate(addDays(now, 2));
  const weekdayMap = { "日": 0, "天": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6 };
  const match = raw.match(/(本周|这周|下周)?周([一二三四五六日天])/);
  if (match) {
    const target = weekdayMap[match[2]];
    if (typeof target === "number") {
      const current = now.getDay();
      let offset = target - current;
      if (match[1] === "下周") offset += 7;
      if ((match[1] === "本周" || match[1] === "这周") && offset < 0) offset += 7;
      if (!match[1] && offset < 0) offset += 7;
      return formatDate(addDays(now, offset));
    }
  }
  return formatDate(now);
}

function parseDateSafe(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return null;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(dateObj, days) {
  const next = new Date(dateObj);
  next.setDate(next.getDate() + days);
  return next;
}

function formatDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getLocalDateString() {
  return formatDate(new Date());
}

function getWeekdayCn(dateObj) {
  const map = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return map[dateObj.getDay()];
}

async function executeCommand(command, todoManager) {
  const todos = todoManager.todos;
  if (command.action === "list_today") {
    const list = todoManager.getTodayTodos().filter((t) => !t.completed);
    return list.length ? `今天待办共 ${list.length} 项：\n- ${list.map((x) => x.content).join("\n- ")}` : "今天暂无待办。";
  }
  if (command.action === "list_week") {
    const list = todoManager.getWeekTodos().filter((t) => !t.completed);
    return list.length ? `本周待办共 ${list.length} 项：\n- ${list.map((x) => x.content).join("\n- ")}` : "本周暂无待办。";
  }
  if (command.action === "list_urgent") {
    const list = todoManager.getHighPriorityTodos();
    return list.length ? `紧急事项共 ${list.length} 项：\n- ${list.map((x) => x.content).join("\n- ")}` : "当前没有高优先级事项。";
  }
  if (command.action === "delete_completed") {
    await todoManager.deleteCompletedTodos();
    return "已删除所有已完成待办。";
  }
  if (command.action === "delete_one") {
    const hit = todos.find((x) => x.content.includes(command.keyword));
    if (!hit) return `未找到包含“${command.keyword}”的待办。`;
    await todoManager.deleteTodo(hit.id);
    return `已删除待办：${hit.content}`;
  }
  if (command.action === "update_priority") {
    const hit = todos.find((x) => x.content.includes(command.keyword));
    if (!hit) return `未找到包含“${command.keyword}”的待办。`;
    await todoManager.updateTodo(hit.id, { priority: command.priority });
    return `已将“${hit.content}”优先级修改为 ${command.priority}。`;
  }
  if (command.action === "delay_todo") {
    const hit = todos.find((x) => x.content.includes(command.keyword));
    if (!hit) return `未找到包含“${command.keyword}”的待办。`;
    const due = new Date(hit.dueDate);
    due.setDate(due.getDate() + command.days);
    const date = due.toISOString().slice(0, 10);
    await todoManager.updateTodo(hit.id, { dueDate: date });
    return `已将“${hit.content}”延后 ${command.days} 天，新的截止日期为 ${date}。`;
  }
  return "指令已识别，但暂未实现。";
}

function mapApiError(error) {
  if (error.response?.status === 401) return "Token无效或已过期，请检查API配置。";
  if (error.response?.status === 404) return "API地址错误，未找到对应接口。";
  if (error.code === "ECONNABORTED") return "API请求超时，请稍后重试。";
  if (String(error.message || "").includes("does not match certificate")) {
    return "证书域名与IP不匹配，已建议启用不安全TLS；请确认 allowInsecureTls 已开启。";
  }
  if (error.code === "ENOTFOUND" || error.code === "ECONNREFUSED") return "无法连接API服务，请检查网络或地址。";
  return `请求失败：${error.message}`;
}

function buildTlsOptions(config) {
  const isHttps = String(config.baseUrl || "").startsWith("https://");
  if (!isHttps) return {};
  if (!config.allowInsecureTls) return {};
  return {
    httpsAgent: new https.Agent({
      rejectUnauthorized: false
    })
  };
}

function formatRecurrenceLabel(recurrence) {
  if (!recurrence || recurrence.type === "none") return "无";
  if (recurrence.type === "daily") return "每天";
  if (recurrence.type === "weekly") {
    const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return `每周${names[Number(recurrence.weekday)] || "周一"}`;
  }
  if (recurrence.type === "monthly") return `每月${recurrence.dayOfMonth || 1}日`;
  return "自定义";
}

let serverRef = null;
async function startServer(port = process.env.PORT || 3001) {
  if (serverRef) return serverRef;
  const { app, initData } = buildApp();
  await initData();
  serverRef = await new Promise((resolve) => {
    const srv = app.listen(port, "127.0.0.1", () => {
      console.log(`待办助手服务已启动: http://127.0.0.1:${port}`);
      resolve(srv);
    });
  });
  return serverRef;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
