/**
 * AI Todo Assistant - Frontend
 */

if (typeof marked !== 'undefined') {
  marked.use({
    breaks: true,
    gfm: true
  });
}

let API_BASE = '';
let state = {
  todos: [],
  chatHistory: [],
  draft: "",
  editingTodoId: null,
  searchKeyword: "",
  batchMode: false,
  selectedIds: new Set()
};

const els = {
  chatMessages: null,
  chatInput: null,
  btnSend: null
};

function $(id) {
  return document.getElementById(id);
}

function bind(selector, event, handler) {
  const el = $(selector);
  if (el) el.addEventListener(event, handler);
}

function init() {
  els.chatMessages = $("chat-messages");
  els.chatInput = $("chat-input");
  els.btnSend = $("btn-send");

  bind("btn-config", "click", () => $("modal-config").classList.add("show"));
  bind("btn-close-config", "click", () => $("modal-config").classList.remove("show"));
  bind("btn-export", "click", () => $("modal-export").classList.add("show"));
  bind("btn-close-export", "click", () => $("modal-export").classList.remove("show"));
  bind("btn-save-config", "click", saveConfig);
  bind("btn-test-connection", "click", testConnection);
  bind("chat-input", "keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  bind("btn-send", "click", sendMessage);
  bind("btn-clear-chat", "click", clearChat);
  bind("btn-organize", "click", organizeTodos);
  bind("btn-theme", "click", toggleTheme);
  bind("btn-batch-mode", "click", enterBatchMode);
  bind("btn-batch-complete", "click", batchComplete);
  bind("btn-batch-delete", "click", batchDelete);
  bind("btn-batch-cancel", "click", exitBatchMode);
  bind("btn-add-todo", "click", () => {
    $("create-todo-content").value = "";
    $("create-todo-start-date").value = "";
    $("create-todo-due-date").value = "";
    $("create-todo-priority").value = "medium";
    $("create-todo-recurrence").value = "none";
    $("modal-create-todo").classList.add("show");
  });
  bind("btn-save-create-todo", "click", saveCreateTodo);
  bind("btn-cancel-create-todo", "click", () => $("modal-create-todo").classList.remove("show"));
  bind("btn-close-create-todo", "click", () => $("modal-create-todo").classList.remove("show"));
  bind("btn-save-edit-todo", "click", saveEditTodo);
  bind("btn-cancel-edit-todo", "click", () => $("modal-edit-todo").classList.remove("show"));
  bind("btn-close-edit-todo", "click", () => $("modal-edit-todo").classList.remove("show"));
  bind("btn-export-txt", "click", () => doExport("txt"));
  bind("btn-export-json", "click", () => doExport("json"));
  bind("btn-confirm-cancel", "click", () => $("modal-confirm").classList.remove("show"));
  bind("btn-confirm-ok", "click", () => {
    if (state.confirmCallback) state.confirmCallback();
    $("modal-confirm").classList.remove("show");
  });

  document.querySelectorAll(".category-item").forEach((item) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".category-item").forEach((x) => x.classList.remove("active"));
      item.classList.add("active");
      renderTodos();
    });
  });

  document.querySelectorAll(".modal .btn-close").forEach((btn) => {
    btn.addEventListener("click", () => {
      btn.closest(".modal").classList.remove("show");
    });
  });

  document.querySelectorAll(".example-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      els.chatInput.value = btn.dataset.example || "";
      els.chatInput.focus();
    });
  });

  initMessageMenu();

  document.querySelectorAll(".quick-date-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const targetId = btn.dataset.target;
      const offset = parseInt(btn.dataset.offset, 10) || 0;
      const input = $(targetId);
      if (input) {
        const d = new Date();
        d.setDate(d.getDate() + offset);
        input.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      }
    });
  });

  const searchInput = $("todo-search-input");
  const searchClear = $("todo-search-clear");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      state.searchKeyword = searchInput.value.trim().toLowerCase();
      if (searchClear) searchClear.classList.toggle("visible", !!state.searchKeyword);
      renderTodos();
    });
  }
  if (searchClear) {
    searchClear.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      state.searchKeyword = "";
      searchClear.classList.remove("visible");
      renderTodos();
    });
  }

  renderAll();
}

function initMessageMenu() {
  const menu = $("message-menu");
  if (!menu) return;

  document.addEventListener("contextmenu", (e) => {
    const bubble = e.target.closest(".message-bubble");
    if (!bubble) {
      menu.classList.remove("show");
      return;
    }
    e.preventDefault();
    state.contextMenuMessageId = bubble.dataset.messageId;
    menu.style.left = e.clientX + "px";
    menu.style.top = e.clientY + "px";
    menu.classList.add("show");
  });

  document.addEventListener("click", () => {
    menu.classList.remove("show");
  });

  bind("message-menu-delete", "click", async () => {
    if (!state.contextMenuMessageId) return;
    showConfirm("确定删除该消息？", async () => {
      await post("/api/chat/delete", { id: state.contextMenuMessageId });
      await reloadData();
      renderAll();
    });
  });

  bind("message-menu-recall", "click", async () => {
    if (!state.contextMenuMessageId) return;
    showConfirm("确定撤回该消息？", async () => {
      try {
        await post("/api/chat/recall", { id: state.contextMenuMessageId });
        await reloadData();
        renderAll();
        showToast("消息已撤回", "success");
      } catch (e) {
        showToast("撤回失败", "error");
      }
    });
  });
}

function showConfirm(message, callback) {
  const el = $("confirm-message");
  if (el) el.textContent = message;
  state.confirmCallback = callback;
  $("modal-confirm").classList.add("show");
}

async function organizeTodos() {
  const ret = await post("/api/todo/organize");
  if (ret.success) {
    await reloadData();
    renderAll();
    showToast("整理完成", "success");
  } else {
    showToast("整理失败", "error");
  }
}

function toggleTheme() {
  const html = document.documentElement;
  const isDark = html.getAttribute("data-theme") === "dark";
  html.setAttribute("data-theme", isDark ? "light" : "dark");
  const icon = $("theme-icon");
  if (icon) icon.textContent = isDark ? "🌙" : "☀️";
  safeSetStore("theme", isDark ? "light" : "dark");
}

function initTheme() {
  safeGetStore("theme").then((saved) => {
    const theme = saved || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
    const icon = $("theme-icon");
    if (icon) icon.textContent = theme === "dark" ? "☀️" : "🌙";
  });
}

function enterBatchMode() {
  state.batchMode = true;
  state.selectedIds = new Set();
  const bar = $("todo-batch-bar");
  if (bar) bar.classList.add("show");
  updateBatchCount();
  renderTodos();
}

function exitBatchMode() {
  state.batchMode = false;
  state.selectedIds = new Set();
  const bar = $("todo-batch-bar");
  if (bar) bar.classList.remove("show");
  renderTodos();
}

function updateBatchCount() {
  const el = $("batch-count");
  if (el) el.textContent = `已选 ${state.selectedIds.size} 项`;
}

async function batchComplete() {
  if (state.selectedIds.size === 0) { showToast("请先选择待办", "error"); return; }
  showConfirm(`确定将 ${state.selectedIds.size} 项标记为完成？`, async () => {
    for (const id of state.selectedIds) {
      await post("/api/todo/toggle", { id, completed: true });
    }
    exitBatchMode();
    await reloadData();
    renderAll();
    showToast("批量完成成功", "success");
  });
}

async function batchDelete() {
  if (state.selectedIds.size === 0) { showToast("请先选择待办", "error"); return; }
  showConfirm(`确定删除 ${state.selectedIds.size} 项待办？`, async () => {
    for (const id of state.selectedIds) {
      await post("/api/todo/delete", { id });
    }
    exitBatchMode();
    await reloadData();
    renderAll();
    showToast("批量删除成功", "success");
  });
}

async function saveCreateTodo() {
  const content = $("create-todo-content").value.trim();
  const startDate = $("create-todo-start-date").value;
  const dueDate = $("create-todo-due-date").value;
  const priorityValue = $("create-todo-priority").value;
  const recurrenceValue = $("create-todo-recurrence").value;

  if (!content) {
    showToast("任务内容不能为空", "error");
    return;
  }

  const priorityMap = { high: "高", medium: "中", low: "低" };
  const recurrenceMap = { none: "none", daily: "daily", weekly: "weekly", monthly: "monthly" };

  const ret = await post("/api/todo/add", {
    content,
    startDate: startDate || null,
    dueDate: dueDate || null,
    priority: priorityMap[priorityValue] || "中",
    recurrence: { type: recurrenceMap[recurrenceValue] || "none" }
  });

  if (ret.success) {
    $("modal-create-todo").classList.remove("show");
    await reloadData();
    renderAll();
    showToast("任务已创建", "success");
  } else {
    showToast(`创建失败：${ret.error}`, "error");
  }
}

async function saveEditTodo() {
  const id = $("edit-todo-id").value;
  const content = $("edit-todo-content").value.trim();
  const startDate = $("edit-todo-start-date").value;
  const dueDate = $("edit-todo-due-date").value;
  const priorityValue = $("edit-todo-priority").value;
  const recurrenceValue = $("edit-todo-recurrence").value;

  if (!content) {
    showToast("任务内容不能为空", "error");
    return;
  }

  const priorityMap = { high: "高", medium: "中", low: "低" };

  const ret = await post("/api/todo/update", {
    id,
    updates: {
      content,
      startDate: startDate || null,
      dueDate: dueDate || null,
      priority: priorityMap[priorityValue] || "中",
      recurrence: { type: recurrenceValue || "none" }
    }
  });

  if (ret.success) {
    $("modal-edit-todo").classList.remove("show");
    await reloadData();
    renderAll();
    showToast("任务已更新", "success");
  } else {
    showToast(`更新失败：${ret.error}`, "error");
  }
}

async function bootstrap() {
  const draft = await safeGetStore("draftInput") || "";
  els.chatInput.value = draft;
  await reloadData();
  try {
    const cfgRes = await get("/api/config");
    if (cfgRes.success) {
      API_BASE = cfgRes.data.baseUrl || "";
      const apiUrlEl = $("api-url");
      const apiModelEl = $("api-model");
      if (apiUrlEl) apiUrlEl.value = cfgRes.data.baseUrl || "";
      if (apiModelEl) apiModelEl.value = cfgRes.data.model || "";
    }
  } catch (error) {
    console.error('获取配置时出错:', error);
  }
}

async function checkStatus() {
  try {
    const resp = await get("/api/status");
    updateStatusBar(resp);
  } catch (e) {
    updateStatusBar(null);
  }
}

function updateStatusBar(resp) {
  const apiIndicator = document.querySelector("#status-api .status-indicator");
  const apiText = document.querySelector("#status-api .status-text");
  const networkIndicator = document.querySelector("#status-network .status-indicator");
  const networkText = document.querySelector("#status-network .status-text");
  const storageIndicator = document.querySelector("#status-storage .status-indicator");
  const storageText = document.querySelector("#status-storage .status-text");
  const todosText = document.querySelector("#status-todos .status-text");

  if (apiIndicator) {
    const apiOk = resp && resp.ok;
    apiIndicator.className = "status-indicator " + (apiOk ? "online" : "offline");
    if (apiText) apiText.textContent = apiOk ? "API 已连接" : (resp?.message || "API 未配置");
  }

  if (networkIndicator) {
    const netOk = resp !== null;
    networkIndicator.className = "status-indicator " + (netOk ? "online" : "offline");
    if (networkText) networkText.textContent = netOk ? "网络正常" : "网络未知";
  }

  if (storageIndicator) {
    storageIndicator.className = "status-indicator online";
    if (storageText) storageText.textContent = "存储正常";
  }

  if (todosText) {
    todosText.textContent = `待办：${state.todos.length} 项`;
  }
}

function startStatusPolling() {
  setInterval(checkStatus, 30000);
}

async function reloadData() {
  const data = await get("/api/data");
  if (data.success) {
    state.todos = data.data.todos || [];
    state.chatHistory = data.data.chatHistory || [];
  }
}

async function sendMessage() {
  const message = els.chatInput.value.trim();
  if (!message) return;
  els.chatInput.value = "";
  await safeSetStore("draftInput", "");

  const tempUser = {
    id: `tmp-u-${Date.now()}`,
    role: "user",
    content: message,
    timestamp: new Date().toISOString(),
    deleted: false
  };

  const tempAssistant = {
    id: `tmp-a-${Date.now()}`,
    role: "assistant",
    content: "",
    timestamp: new Date().toISOString(),
    typing: true,
    debugInfo: null
  };

  state.chatHistory.push(tempUser);
  state.chatHistory.push(tempAssistant);
  renderMessages();

  try {
    const resp = await postStream("/api/chat/stream", { message }, (evt) => {
      if (evt.type === "delta") {
        tempAssistant.typing = false;
        tempAssistant.content += evt.payload?.text || "";
        renderMessages();
      }
    });
    if (!resp.success) {
      const errMsg = resp.error || resp.message || "发送失败";
      throw new Error(errMsg);
    }
    await reloadData();
  } catch (error) {
    console.error('发送消息失败:', error);
    showToast(error.message, "error");
    await reloadData();
  }
  renderAll();
}

function renderAll() {
  renderMessages();
  renderTodos();
  renderCounts();
  updateStatusBar(null);
  checkStatus();
}

function renderMessages() {
  const messages = state.chatHistory.filter((m) => !m.deleted);
  const welcomeEl = els.chatMessages.querySelector(".welcome-message");

  els.chatMessages.innerHTML = "";

  if (messages.length === 0) {
    if (welcomeEl) {
      els.chatMessages.appendChild(welcomeEl);
    } else {
      const welcome = document.createElement("div");
      welcome.className = "welcome-message";
      welcome.innerHTML = `
        <div class="welcome-icon">👋</div>
        <h2>欢迎使用 AI 待办聊天助手</h2>
        <p>直接输入待办事项，AI 会自动帮你分类和管理</p>
        <div class="example-inputs">
          <button class="example-btn" data-example="明天上午 9 点开会，下午 3 点交报表">明天上午 9 点开会，下午 3 点交报表</button>
          <button class="example-btn" data-example="本周完成项目报告，周五前提交">本周完成项目报告，周五前提交</button>
          <button class="example-btn" data-example="记得买牛奶和面包">记得买牛奶和面包</button>
        </div>
      `;
      els.chatMessages.appendChild(welcome);
      welcome.querySelectorAll(".example-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          els.chatInput.value = btn.dataset.example || "";
          els.chatInput.focus();
        });
      });
    }
    return;
  }

  for (const msg of messages) {
    const row = document.createElement("div");
    row.className = `message-row ${msg.role}`;
    if (msg.typing) row.classList.add("typing");

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    bubble.dataset.messageId = msg.id;

    const contentEl = document.createElement("div");
    contentEl.className = "message-content";
    let displayContent = msg.content || (msg.typing ? "思考中..." : "");
    if (msg.role === "assistant" && displayContent) {
      displayContent = stripCommandBlock(displayContent);
    }
    if (msg.role === "assistant" && displayContent && typeof marked !== 'undefined') {
      contentEl.innerHTML = marked.parse(displayContent);
      contentEl.querySelectorAll("pre code").forEach((block) => {
        if (typeof hljs !== 'undefined') hljs.highlightElement(block);
      });
    } else {
      contentEl.textContent = displayContent;
    }

    const metaEl = document.createElement("div");
    metaEl.className = "message-meta";
    if (msg.timestamp) {
      const d = new Date(msg.timestamp);
      metaEl.textContent = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
    }

    bubble.appendChild(contentEl);
    bubble.appendChild(metaEl);

    if (msg.debugInfo) {
      const debugWrap = document.createElement("div");
      debugWrap.className = "message-debug-wrap";
      const debugBtn = document.createElement("button");
      debugBtn.className = "btn-debug-toggle";
      debugBtn.textContent = "调试信息";
      debugBtn.addEventListener("click", () => {
        debugPanel.classList.toggle("show");
      });
      const debugPanel = document.createElement("div");
      debugPanel.className = "message-debug-panel";
      debugPanel.textContent = JSON.stringify(msg.debugInfo, null, 2);
      debugWrap.appendChild(debugBtn);
      debugWrap.appendChild(debugPanel);
      bubble.appendChild(debugWrap);
    }

    row.appendChild(bubble);
    els.chatMessages.appendChild(row);
  }
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

function renderTodos() {
  const list = $("todo-list");
  if (!list) return;

  const activeCategory = document.querySelector(".category-item.active");
  const category = activeCategory ? activeCategory.dataset.category : "all";
  const titleEl = $("list-title");
  const statsEl = $("todo-stats");

  const categoryNames = {
    all: "全部待办",
    today: "今日待办",
    tomorrow: "明日待办",
    week: "本周待办",
    overdue: "逾期待办",
    high: "高优先级"
  };
  if (titleEl) titleEl.textContent = categoryNames[category] || "全部待办";

  let todos = [...state.todos];

  if (category === "today") {
    const today = getLocalDateString();
    todos = todos.filter((t) => t.dueDate === today && !t.completed);
  } else if (category === "tomorrow") {
    const tomorrow = getTomorrowDateString();
    todos = todos.filter((t) => t.dueDate === tomorrow && !t.completed);
  } else if (category === "week") {
    const { start, end } = getWeekRange();
    todos = todos.filter((t) => {
      if (t.completed) return false;
      const d = new Date(t.dueDate);
      return d >= start && d <= end;
    });
  } else if (category === "overdue") {
    const today = new Date(getLocalDateString());
    today.setHours(0, 0, 0, 0);
    todos = todos.filter((t) => {
      if (t.completed) return false;
      const d = new Date(t.dueDate);
      d.setHours(0, 0, 0, 0);
      return d < today;
    });
  } else if (category === "high") {
    todos = todos.filter((t) => t.priority === "高" && !t.completed);
  } else {
    todos = todos.filter((t) => !t.completed);
  }

  if (state.searchKeyword) {
    todos = todos.filter((t) =>
      t.content.toLowerCase().includes(state.searchKeyword) ||
      (t.category || "").toLowerCase().includes(state.searchKeyword) ||
      (t.notes || "").toLowerCase().includes(state.searchKeyword)
    );
  }

  if (statsEl) statsEl.textContent = `${todos.length} 项`;

  const total = state.todos.length;
  const completed = state.todos.filter((t) => t.completed).length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const fillEl = $("todo-progress-fill");
  const textEl = $("todo-progress-text");
  if (fillEl) fillEl.style.width = pct + "%";
  if (textEl) textEl.textContent = `${completed}/${total} 已完成 ${pct}%`;

  list.innerHTML = "";
  for (const todo of todos) {
    const item = document.createElement("div");
    item.className = "todo-item";
    if (todo.priority === "高") item.classList.add("high");
    if (todo.priority === "低") item.classList.add("low");
    if (todo.completed) item.classList.add("done");

    const today = new Date(getLocalDateString());
    today.setHours(0, 0, 0, 0);
    const dueDate = new Date(todo.dueDate);
    dueDate.setHours(0, 0, 0, 0);
    if (!todo.completed && dueDate < today) item.classList.add("overdue");

    const priorityLabels = { "高": "🔴", "中": "🟡", "低": "🟢" };
    const recurrenceLabels = { daily: "每天", weekly: "每周", monthly: "每月" };
    const recLabel = todo.recurrence?.type && todo.recurrence.type !== "none"
      ? `<span class="todo-rec">🔄 ${recurrenceLabels[todo.recurrence.type] || todo.recurrence.type}</span>`
      : "";

    if (state.batchMode) item.classList.add("batch-mode");

    item.innerHTML = `
      <div class="batch-check todo-checkbox ${state.selectedIds.has(todo.id) ? "checked" : ""}" data-batch-id="${todo.id}">
        ${state.selectedIds.has(todo.id) ? "✓" : ""}
      </div>
      <div class="todo-checkbox ${todo.completed ? "checked" : ""}" data-id="${todo.id}">
        ${todo.completed ? "✓" : ""}
      </div>
      <div class="todo-content">
        <div class="todo-title">${escapeHtml(todo.content)}</div>
        <div class="todo-sub">
          <span>${priorityLabels[todo.priority] || "🟡"} ${todo.priority}</span>
          <span class="todo-dot">·</span>
          <span>${todo.startDate ? todo.startDate + " ~ " + (todo.dueDate || "无") : (todo.dueDate || "无截止日期")}</span>
          ${todo.category ? `<span class="todo-dot">·</span><span>${todo.category}</span>` : ""}
          ${recLabel}
        </div>
      </div>
      <button class="btn-mini" data-action="edit" data-id="${todo.id}" title="编辑">✎</button>
      <button class="btn-mini danger" data-action="delete" data-id="${todo.id}" title="删除">✕</button>
    `;
    list.appendChild(item);
  }

  list.querySelectorAll(".batch-check").forEach((cb) => {
    cb.addEventListener("click", (e) => {
      const id = e.currentTarget.dataset.batchId;
      if (state.selectedIds.has(id)) {
        state.selectedIds.delete(id);
      } else {
        state.selectedIds.add(id);
      }
      updateBatchCount();
      renderTodos();
    });
  });

  list.querySelectorAll(".todo-checkbox:not(.batch-check)").forEach((cb) => {
    cb.addEventListener("click", async (e) => {
      const id = e.currentTarget.dataset.id;
      const todo = state.todos.find((t) => t.id === id);
      if (!todo) return;
      const completed = !todo.completed;
      await post("/api/todo/toggle", { id, completed });
      await reloadData();
      renderAll();
    });
  });

  list.querySelectorAll(".btn-mini[data-action='edit']").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const id = e.currentTarget.dataset.id;
      const todo = state.todos.find((t) => t.id === id);
      if (!todo) return;
      state.editingTodoId = id;
      $("edit-todo-id").value = todo.id;
      $("edit-todo-content").value = todo.content || "";
      $("edit-todo-start-date").value = todo.startDate || "";
      $("edit-todo-due-date").value = todo.dueDate || "";
      const priorityReverseMap = { "高": "high", "中": "medium", "低": "low" };
      $("edit-todo-priority").value = priorityReverseMap[todo.priority] || "medium";
      $("edit-todo-recurrence").value = todo.recurrence?.type || "none";
      $("modal-edit-todo").classList.add("show");
    });
  });

  list.querySelectorAll(".btn-mini[data-action='delete']").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      const id = e.currentTarget.dataset.id;
      showConfirm("确定删除该任务？", async () => {
        await post("/api/todo/delete", { id });
        await reloadData();
        renderAll();
        showToast("任务已删除", "success");
      });
    });
  });
}

function renderCounts() {
  const today = getLocalDateString();
  const tomorrow = getTomorrowDateString();
  const { start: weekStart, end: weekEnd } = getWeekRange();
  const todayDate = new Date(today);
  todayDate.setHours(0, 0, 0, 0);

  const counts = {
    all: state.todos.filter((t) => !t.completed).length,
    today: state.todos.filter((t) => t.dueDate === today && !t.completed).length,
    tomorrow: state.todos.filter((t) => t.dueDate === tomorrow && !t.completed).length,
    week: state.todos.filter((t) => {
      if (t.completed) return false;
      const d = new Date(t.dueDate);
      return d >= weekStart && d <= weekEnd;
    }).length,
    overdue: state.todos.filter((t) => {
      if (t.completed) return false;
      const d = new Date(t.dueDate);
      d.setHours(0, 0, 0, 0);
      return d < todayDate;
    }).length,
    high: state.todos.filter((t) => t.priority === "高" && !t.completed).length
  };

  for (const [key, count] of Object.entries(counts)) {
    const el = $(`count-${key}`);
    if (el) el.textContent = count;
  }
}

function getLocalDateString() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getTomorrowDateString() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getWeekRange() {
  const today = new Date();
  const dayOfWeek = today.getDay();
  const start = new Date(today);
  start.setDate(today.getDate() - dayOfWeek);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

async function saveConfig() {
  const baseUrl = $("api-url")?.value.trim() || "";
  const model = $("api-model")?.value.trim() || "";

  if (!baseUrl) {
    showToast("请填写 API 地址", "error");
    return;
  }

  const ret = await post("/api/config", { baseUrl, model });
  if (ret.success) {
    API_BASE = baseUrl;
    showToast("配置保存成功", "success");
    $("modal-config").classList.remove("show");
    await checkStatus();
  } else {
    showToast(`保存失败：${ret.error}`, "error");
  }
}

async function testConnection() {
  const baseUrl = $("api-url")?.value.trim() || "";
  const model = $("api-model")?.value.trim() || "";
  if (!baseUrl) {
    showConnectionStatus("请先配置 API 地址", false);
    return;
  }
  const ret = await post("/api/config/test", { baseUrl, model });
  if (ret.success) {
    showConnectionStatus(ret.message || "连接成功", true);
  } else {
    showConnectionStatus(ret.error || "连接失败", false);
  }
}

async function clearChat() {
  showConfirm("确定清空聊天记录？", async () => {
    await post("/api/chat/clear");
    state.chatHistory = [];
    renderAll();
    showToast("聊天记录已清空", "success");
  });
}

function showConnectionStatus(message, ok) {
  const el = $("connection-status");
  if (!el) return;
  el.textContent = message;
  el.className = "connection-status " + (ok ? "ok" : "error");
}

async function doExport(format) {
  const filterEl = document.querySelector("input[name='export-format']:checked");
  const filter = filterEl ? filterEl.value : "all";
  let todosToExport = state.todos;
  if (filter === "pending") todosToExport = state.todos.filter((t) => !t.completed);
  else if (filter === "completed") todosToExport = state.todos.filter((t) => t.completed);

  try {
    let data;
    let mimeType;
    let ext;

    if (format === "json") {
      data = JSON.stringify(todosToExport, null, 2);
      mimeType = "application/json";
      ext = "json";
    } else {
      const headers = ["内容", "截止日期", "优先级", "分类", "完成"];
      const rows = todosToExport.map((t) => [
        t.content,
        t.dueDate || "",
        t.priority || "",
        t.category || "",
        t.completed ? "是" : "否"
      ]);
      data = [headers, ...rows].map((r) => r.join(",")).join("\n");
      mimeType = "text/csv";
      ext = "csv";
    }

    const blob = new Blob([data], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `todos-${filter}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    $("modal-export").classList.remove("show");
    showToast("导出成功", "success");
  } catch (e) {
    showToast("导出失败", "error");
  }
}

async function get(endpoint) {
  try {
    if (window.electronAPI?.apiGet && endpoint.startsWith('/api/')) {
      return await window.electronAPI.apiGet(endpoint);
    }
    if (endpoint.startsWith('/api/')) {
      const response = await fetch(`http://127.0.0.1:3001${endpoint}`);
      return response.json();
    }
    const response = await fetch(`${API_BASE}${endpoint}`);
    return response.json();
  } catch (error) {
    console.error('GET 请求失败:', error);
    return { success: false, error: error.message };
  }
}

async function post(endpoint, body = {}) {
  try {
    if (window.electronAPI?.apiPost && endpoint.startsWith('/api/')) {
      return await window.electronAPI.apiPost(endpoint, body);
    }
    if (endpoint.startsWith('/api/')) {
      const response = await fetch(`http://127.0.0.1:3001${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      return response.json();
    }
    const response = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    return response.json();
  } catch (error) {
    console.error('POST 请求失败:', error);
    return { success: false, error: error.message };
  }
}

async function postStream(endpoint, body, onEvent) {
  try {
    let response;
    if (endpoint.startsWith('/api/')) {
      response = await fetch(`http://127.0.0.1:3001${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    } else {
      response = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    }
    if (!response.ok || !response.body) {
      return { success: false, error: "流式连接失败" };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let donePayload = null;
    let fullContent = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        let evt;
        try {
          evt = JSON.parse(trimmedLine);
        } catch (e) {
          continue;
        }
        if (evt.type === "delta" && evt.payload?.text) {
          const text = evt.payload.text;
          fullContent += text;
          if (onEvent) onEvent({ type: "delta", payload: { text } });
        }
        if (evt.type === "done") {
          donePayload = { content: fullContent };
          if (onEvent) onEvent({ type: "done", payload: { content: fullContent } });
        }
        if (evt.type === "error") {
          throw new Error(evt.payload?.message || "请求失败");
        }
      }
    }
    return { success: true, data: donePayload || { content: fullContent } };
  } catch (error) {
    console.error('POST Stream 请求失败:', error);
    return { success: false, error: error.message };
  }
}

async function safeGetStore(key) {
  try {
    if (window.electronAPI?.getStore) {
      return await window.electronAPI.getStore(key);
    }
    return localStorage.getItem(key);
  } catch (error) {
    return localStorage.getItem(key);
  }
}

async function safeSetStore(key, value) {
  try {
    if (window.electronAPI?.setStore) {
      await window.electronAPI.setStore(key, value);
      return;
    }
    localStorage.setItem(key, String(value ?? ""));
  } catch (error) {
    localStorage.setItem(key, String(value ?? ""));
  }
}

function showToast(message, type = "ok") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 2400);
}

document.addEventListener("DOMContentLoaded", async () => {
  initTheme();
  init();
  initKeyboardShortcuts();
  await bootstrap();
  await checkStatus();
  renderAll();
  startStatusPolling();
});

function initKeyboardShortcuts() {
  document.addEventListener("keydown", (e) => {
    const isInput = e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT";
    if (e.key === "Escape") {
      document.querySelectorAll(".modal.show").forEach((m) => m.classList.remove("show"));
      return;
    }
    if (isInput) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        $("btn-add-todo")?.click();
      } else if (e.key === "e" || e.key === "E") {
        e.preventDefault();
        $("btn-export")?.click();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        const si = $("todo-search-input");
        if (si) si.focus();
      }
    }
  });
}

function stripCommandBlock(text) {
  if (!text) return text;
  let result = text;
  result = result.replace(/```json\s*\{[\s\S]*?"todos"[\s\S]*?\}\s*```/gi, '');
  result = result.replace(/\{[\s\S]*?"todos"[\s\S]*?\}/g, (match) => {
    try { JSON.parse(match); return ''; } catch (e) { return match; }
  });
  result = result.replace(/\n{3,}/g, '\n\n');
  return result.trim();
}
