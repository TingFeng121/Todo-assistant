/**
 * AI 待办聊天助手 - 主进程
 * WinClaw API 集成桌面应用
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron/main');
const fs = require('fs');
const https = require('https');
const axios = require('axios');
const express = require('express');
const cors = require('cors');

function stripLastSlash(url) {
  return (url || "").replace(/\/+$/, "");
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

async function checkRemoteStatus(config) {
  const baseUrl = config.baseUrl || process.env.API_BASE_URL || '';
  const token = config.token || process.env.API_TOKEN || process.env.LLM_API_KEY || '';
  const model = config.model || process.env.API_MODEL || 'gpt-3.5-turbo';
  
  if (!baseUrl || !token) {
    return { ok: false, message: "请先配置 API 地址和 Token" };
  }
  
  try {
    const testUrl = `${stripLastSlash(baseUrl)}/chat/completions`;
    const testPayload = {
      model: model,
      messages: [{ role: "user", content: "test" }],
      max_tokens: 1
    };
    await axios.post(testUrl, testPayload, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      timeout: 5000,
      ...buildTlsOptions({ ...config, baseUrl, token })
    });
    return { ok: true, message: "API连通正常" };
  } catch (error) {
    try {
      const probe = await axios.get(`${stripLastSlash(baseUrl)}/models`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 5000,
        ...buildTlsOptions({ ...config, baseUrl, token })
      });
      return { ok: true, message: "API连通正常", modelCount: probe.data?.data?.length || 0 };
    } catch (modelError) {
      return { ok: false, message: mapApiError(error) };
    }
  }
}

let mainWindow;
let isDev = process.argv.includes('--dev');
let server;

function loadStore() {
  return require('./storage/local-storage');
}

// 直接在主进程启动 Express 服务
function startServer() {
  const express = require('express');
  const cors = require('cors');
  const TodoManager = require('./core/todo-manager');
  const ChatManager = require('./core/chat-manager');

  const serverApp = express();
  serverApp.use(cors());
  serverApp.use(express.json({ limit: "1mb" }));

  const localStorage = require('./storage/local-storage');
  const todoManager = new TodoManager(localStorage);
  const chatManager = new ChatManager(localStorage);

  let initialized = false;
  let bootHealth = { ok: false, message: "初始化中..." };

  async function ensureInit() {
    if (!initialized) {
      await todoManager.init();
      await chatManager.init();
      const cfg = todoManager.storage.get('apiConfig') || {};
      const baseUrl = cfg.baseUrl || process.env.API_BASE_URL || '';
      const token = cfg.token || process.env.API_TOKEN || process.env.LLM_API_KEY || '';
      if (baseUrl && token) {
        const WinClawAPI = require('./api/winclaw-api');
        WinClawAPI.configure(baseUrl, token);
        bootHealth = await checkRemoteStatus({ ...cfg, baseUrl, token });
      } else {
        bootHealth = { ok: false, message: "请先配置 API 地址和 Token" };
      }
      initialized = true;
    }
  }

  serverApp.get("/api/status", async (req, res) => {
    await ensureInit();
    res.json({
      ok: bootHealth.ok,
      message: bootHealth.message,
      apiConfig: !!todoManager.storage.get('apiConfig')?.baseUrl,
      timestamp: new Date().toISOString()
    });
  });

  serverApp.get("/api/init", async (req, res) => {
    await ensureInit();
    res.json({
      success: true,
      initData: {
        todos: todoManager.todos,
        chatHistory: chatManager.messages
      }
    });
  });

  serverApp.get("/api/data", async (req, res) => {
    await ensureInit();
    res.json({
      success: true,
      data: {
        todos: todoManager.todos,
        chatHistory: chatManager.messages
      }
    });
  });

  serverApp.post("/api/todo/add", async (req, res) => {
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

  serverApp.post("/api/todo/update", async (req, res) => {
    try {
      const updated = await todoManager.updateTodo(req.body.id, req.body.updates || {});
      res.json({ success: true, data: updated });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  serverApp.post("/api/todo/delete", async (req, res) => {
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

  serverApp.post("/api/todo/toggle", async (req, res) => {
    try {
      const { id, completed } = req.body;
      const data = completed ? await todoManager.completeTodo(id) : await todoManager.uncompleteTodo(id);
      res.json({ success: true, data });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  serverApp.post("/api/todo/organize", async (req, res) => {
    const data = await todoManager.organizeTodos();
    res.json({ success: true, data });
  });

  serverApp.post("/api/chat/clear", async (req, res) => {
    await chatManager.clearHistory();
    const todos = todoManager.todos.filter((t) => !t.sourceMessageId);
    todoManager.todos = todos;
    await localStorage.set("todos", todos);
    localStorage.delete("draftInput");
    res.json({ success: true });
  });

  serverApp.get("/api/export/text", (req, res) => {
    const format = req.query.format || 'txt';
    res.json({ success: true, content: todoManager.exportToText(format) });
  });

  serverApp.post("/api/export/xlsx", async (req, res) => {
    try {
      const xlsx = require("xlsx");
      const rows = (todoManager.todos || []).map((todo) => ({
        标题: todo.content,
        开始时间: todo.startDate || "",
        截止时间: todo.dueDate,
        优先级: todo.priority,
        场景分类: todo.category,
        循环类型: formatRecurrenceLabel(todo.recurrence),
        完成状态: todo.completed ? '已完成' : '未完成'
      }));
      const ws = xlsx.utils.json_to_sheet(rows);
      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, ws, "待办列表");
      const buf = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
      res.json({ success: true, data: buf.toString('base64') });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  serverApp.post("/api/chat/send", async (req, res) => {
    await ensureInit();
    const { content } = req.body;
    if (!content || !content.trim()) {
      res.json({ success: false, error: "消息不能为空" });
      return;
    }
    const { processChat } = require('./core/chat-processor');
    const result = await processChat(content, { todoManager, chatManager, stream: false });
    res.json({
      success: true,
      mode: result.mode,
      data: {
        reply: result.reply,
        parsedTodos: result.parsedTodos,
        todos: todoManager.todos,
        chatHistory: chatManager.getMessages()
      }
    });
  });

  serverApp.post("/api/chat", async (req, res) => {
    try {
      const content = (req.body.message || "").trim();
      if (!content) {
        return res.status(400).json({ success: false, error: "消息不能为空" });
      }
      const { processChat } = require('./core/chat-processor');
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

  serverApp.post("/api/chat/stream", async (req, res) => {
    const content = (req.body.message || "").trim();
    if (!content) {
      return res.status(400).json({ success: false, error: "消息不能为空" });
    }
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Transfer-Encoding", "chunked");
    res.setHeader("Cache-Control", "no-cache");

    const writeEvent = (type, payload) => {
      res.write(`${JSON.stringify({ type, payload })}\n`);
    };

    try {
      writeEvent("started", { ok: true });
      const { processChat } = require('./core/chat-processor');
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
        todos: todoManager.todos,
        chatHistory: chatManager.getMessages()
      });
      res.end();
    } catch (error) {
      const message = mapApiError(error);
      writeEvent("error", { message });
      res.end();
    }
  });

  serverApp.post("/api/chat/delete", async (req, res) => {
    try {
      const { id } = req.body;
      const message = chatManager.messages.find((m) => m.id === id);
      if (message?.linkedTodoIds?.length) {
        for (const todoId of message.linkedTodoIds) {
          await todoManager.deleteTodo(todoId);
        }
      }
      await chatManager.deleteMessage(id);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  serverApp.post("/api/chat/recall", async (req, res) => {
    try {
      const { id } = req.body;
      const message = chatManager.messages.find((m) => m.id === id);
      if (message?.linkedTodoIds?.length) {
        for (const todoId of message.linkedTodoIds) {
          await todoManager.deleteTodo(todoId);
        }
      }
      await chatManager.deleteMessage(id);
      res.json({ success: true, todos: todoManager.todos });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  serverApp.get("/api/config", async (req, res) => {
    const cfg = localStorage.get('apiConfig') || {};
    res.json({ success: true, data: { ...cfg, token: cfg.token ? "******" : "" } });
  });

  serverApp.post("/api/config", async (req, res) => {
    try {
      const { baseUrl, token, model } = req.body;
      const envBaseUrl = process.env.API_BASE_URL || '';
      const envToken = process.env.API_TOKEN || process.env.LLM_API_KEY || '';
      const finalBaseUrl = baseUrl || envBaseUrl;
      const finalToken = token || envToken;
      if (!finalBaseUrl || !finalToken) {
        res.status(400).json({ success: false, error: "API 地址和 Token 不能为空" });
        return;
      }
      const existingConfig = localStorage.get('apiConfig') || {};
      const newConfig = {
        ...existingConfig,
        baseUrl: finalBaseUrl,
        token: finalToken,
        model: model || '',
        allowInsecureTls: existingConfig.allowInsecureTls || req.body.allowInsecureTls || true
      };
      await localStorage.set('apiConfig', newConfig);
      const WinClawAPI = require('./api/winclaw-api');
      WinClawAPI.configure(finalBaseUrl, finalToken);
      const status = await checkRemoteStatus(newConfig);
      if (status.ok) {
        res.json({ success: true, message: status.message });
      } else {
        res.json({ success: false, error: status.message || "连接失败" });
      }
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  serverApp.post("/api/config/test", async (req, res) => {
    try {
      const existingConfig = todoManager.storage.get('apiConfig') || {};
      const baseUrl = existingConfig.baseUrl || process.env.API_BASE_URL || '';
      const token = existingConfig.token || process.env.API_TOKEN || process.env.LLM_API_KEY || '';
      const cfg = {
        ...existingConfig,
        ...req.body,
        baseUrl: req.body.baseUrl || baseUrl,
        token: req.body.token || token,
        allowInsecureTls: existingConfig.allowInsecureTls || req.body.allowInsecureTls || true
      };
      if (!cfg.baseUrl || !cfg.token) {
        res.json({ success: false, error: "请先填写 API 地址和 Token" });
        return;
      }
      const status = await checkRemoteStatus(cfg);
      if (status.ok) {
        res.json({ success: true, message: status.message });
      } else {
        res.json({ success: false, error: status.message || "连接失败" });
      }
    } catch (error) {
      res.json({ success: false, error: error.message || String(error) });
    }
  });

  const PORT = 3001;
  server = serverApp.listen(PORT, '127.0.0.1', () => {
    console.log(`待办助手服务已启动: http://127.0.0.1:${PORT}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`端口 ${PORT} 已被占用，服务可能已在运行`);
    } else {
      console.error('服务启动失败:', err);
    }
  });
}

/**
 * 创建主窗口
 */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    icon: path.join(__dirname, '../public/icon.png'),
    titleBarStyle: 'default',
    show: false
  });

  // 加载应用
  const startUrl = `file://${path.join(__dirname, '../public/index.html')}`;
  
  mainWindow.loadURL(startUrl);

  // 窗口就绪后显示
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // 开发模式打开 DevTools
  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  // 窗口关闭
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/**
 * 创建应用菜单
 */
function createMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '导出待办',
          click: () => ipcMain.emit('export-todos')
        },
        {
          label: '备份数据',
          click: () => ipcMain.emit('backup-data')
        },
        { type: 'separator' },
        {
          label: '退出',
          accelerator: 'CmdOrCtrl+Q',
          click: () => app.quit()
        }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { type: 'separator' },
        {
          label: '清空聊天',
          click: () => ipcMain.emit('clear-chat')
        }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: 'AI 待办聊天助手',
              message: 'AI 待办聊天助手 V1.0',
              detail: '基于 WinClaw API 的智能待办管理工具'
            });
          }
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// 应用就绪
app.whenReady().then(() => {
  startServer();
  createWindow();
  createMenu();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// 所有窗口关闭
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    if (server) server.close();
    app.quit();
  }
});

app.on('before-quit', () => {
  if (server) server.close();
});

// IPC 处理器
ipcMain.handle('get-store', (event, key) => {
  return loadStore().get(key);
});

ipcMain.handle('set-store', (event, key, value) => {
  loadStore().set(key, value);
  return true;
});

ipcMain.handle('delete-store', (event, key) => {
  loadStore().delete(key);
  return true;
});

ipcMain.handle('export-data', async (event, format) => {
  const data = loadStore().getAll();
  const filters = [
    { name: 'JSON 文件', extensions: ['json'] },
    { name: '文本文件', extensions: ['txt'] }
  ];
  
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出数据',
    defaultPath: `todo-backup-${new Date().toISOString().split('T')[0]}.${format}`,
    filters
  });

  if (!result.canceled && result.filePath) {
    const fs = require('fs');
    const content = format === 'json' ? JSON.stringify(data, null, 2) : JSON.stringify(data, null, 2);
    fs.writeFileSync(result.filePath, content);
    return { success: true, path: result.filePath };
  }
  return { success: false };
});

ipcMain.handle('backup-data', async () => {
  const fs = require('fs');
  const path = require('path');
  
  const backupDir = path.join(app.getPath('documents'), 'TodoAssistantBackups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const backupFile = path.join(backupDir, `backup-${Date.now()}.json`);
  fs.writeFileSync(backupFile, JSON.stringify(loadStore().getAll(), null, 2));
  
  return { success: true, path: backupFile };
});

ipcMain.handle('save-text-file', async (event, payload) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: payload.title || '保存文件',
    defaultPath: payload.defaultPath || `todo-${Date.now()}.txt`,
    filters: payload.filters || [{ name: '文本文件', extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePath) return { success: false };
  fs.writeFileSync(result.filePath, payload.content || '', 'utf-8');
  return { success: true, path: result.filePath };
});

ipcMain.handle('save-binary-file', async (event, payload) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: payload.title || '保存文件',
    defaultPath: payload.defaultPath || `todo-${Date.now()}.xlsx`,
    filters: payload.filters || [{ name: 'Excel 文件', extensions: ['xlsx'] }]
  });
  if (result.canceled || !result.filePath) return { success: false };
  fs.writeFileSync(result.filePath, Buffer.from(payload.base64 || '', 'base64'));
  return { success: true, path: result.filePath };
});

// API 请求处理
ipcMain.handle('api-get', async (event, endpoint) => {
  try {
    const axios = require('axios');
    const response = await axios.get(`http://127.0.0.1:3001${endpoint}`, {
      timeout: 10000
    });
    return response.data;
  } catch (error) {
    console.error('API GET 请求失败:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('api-post', async (event, endpoint, data) => {
  try {
    const axios = require('axios');
    const response = await axios.post(`http://127.0.0.1:3001${endpoint}`, data, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000
    });
    return response.data;
  } catch (error) {
    console.error('API POST 请求失败:', error);
    return { success: false, error: error.message };
  }
});

app.on('before-quit', () => {
  // 清理工作
});
