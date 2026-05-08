/**
 * 待办事项管理核心模块
 * 处理待办的增删改查、分类、状态管理
 */

class TodoManager {
  constructor(storage) {
    this.storage = storage;
    this.todos = [];
  }

  /**
   * 初始化待办列表
   */
  async init() {
    const storedTodos = await this.storage.get('todos');
    this.todos = storedTodos || [];
    return this.todos;
  }

  /**
   * 添加待办
   */
  async addTodo(todo) {
    const recurrence = this.normalizeRecurrence(todo.recurrence);
    const newTodo = {
      id: Date.now().toString(),
      content: todo.content,
      startDate: todo.startDate || null,
      dueDate: todo.dueDate || this.getToday(),
      priority: todo.priority || '中',
      category: todo.category || this.categorize(todo.content),
      timeCategory: todo.timeCategory || this.getTimeCategory(todo.dueDate || this.getToday()),
      completed: false,
      createdAt: new Date().toISOString(),
      notes: todo.notes || '',
      sourceMessageId: todo.sourceMessageId || null,
      recurrence
    };

    this.todos.push(newTodo);
    await this.storage.set('todos', this.todos);
    return newTodo;
  }

  /**
   * 批量添加待办
   */
  async addTodos(todos) {
    const newTodos = todos.map(todo => ({
      id: Date.now().toString() + Math.random().toString(36).substr(2, 9),
      content: todo.content,
      startDate: todo.startDate || null,
      dueDate: todo.dueDate || this.getToday(),
      priority: todo.priority || '中',
      category: todo.category || this.categorize(todo.content),
      timeCategory: todo.timeCategory || this.getTimeCategory(todo.dueDate || this.getToday()),
      completed: !!todo.completed,
      createdAt: new Date().toISOString(),
      notes: todo.notes || '',
      sourceMessageId: todo.sourceMessageId || null,
      recurrence: this.normalizeRecurrence(todo.recurrence)
    }));

    this.todos = [...this.todos, ...newTodos];
    await this.storage.set('todos', this.todos);
    return newTodos;
  }

  /**
   * 从文本内容解析待办事项并同步
   * @param {string} text - 包含待办事项的文本
   * @returns {Promise<Array>} 解析出的待办事项数组
   */
  async parseAndSync(text) {
    if (!text) return [];
    const todos = [];

    // 格式1: - [ ] task 或 * [ ] task
    const checkboxRegex = /[-*]\s*\[\s*([ x]?)\s*\]\s*(.+?)(?:\n|$)/gi;
    let match;
    while ((match = checkboxRegex.exec(text)) !== null) {
      const completed = match[1].toLowerCase() === 'x';
      const content = match[2].trim();
      if (content) {
        todos.push({ content, completed });
      }
    }

    // 格式2: JSON 格式 {"todos": [{"content": "...", ...}]}
    if (todos.length === 0) {
      const jsonMatch = text.match(/\{[\s\S]*?"todos"[\s\S]*?\}/);
      if (jsonMatch) {
        try {
          const json = JSON.parse(jsonMatch[0]);
          if (Array.isArray(json.todos)) {
            for (const todo of json.todos) {
              if (todo.content) {
                todos.push({
                  content: todo.content,
                  dueDate: todo.dueDate || this.getToday(),
                  priority: todo.priority || '中',
                  notes: todo.notes || ''
                });
              }
            }
          }
        } catch (e) {
          // JSON 解析失败，尝试其他格式
        }
      }
    }

    // 格式3: 数字列表 1. 任务 或 1. **任务** 或 1. *任务*
    if (todos.length === 0) {
      const lines = text.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        // 匹配数字开头的列表: 1. 任务 或 1. **任务**
        const numMatch = trimmed.match(/^(\d+)[.、:：]\s*(?:\*\*)?([^*]+?)(?:\*\*)?$/);
        if (numMatch) {
          const content = numMatch[2].trim().replace(/\*+/g, '').replace(/[#*]/g, '');
          if (content && content.length > 1) {
            todos.push({ content, completed: false });
          }
          continue;
        }
        // 匹配 - 任务 或 * 任务（排除已匹配的checkbox）
        const dashMatch = trimmed.match(/^[-*]\s+(?!\[[ x]?\])(\S.{0,100})/);
        if (dashMatch) {
          let content = dashMatch[1].trim().replace(/\*+/g, '').replace(/[#*]/g, '');
          // 跳过解释性行（如"类型："、"时间："等）
          if (content && !/^[类型时间状态优先级周期备注]+[：:]/.test(content) && content.length > 1) {
            todos.push({ content, completed: false });
          }
        }
      }
    }

    if (todos.length > 0) {
      await this.addTodos(todos);
    }
    return todos;
  }

  /**
   * 更新待办
   */
  async updateTodo(id, updates) {
    const index = this.todos.findIndex(t => t.id === id);
    if (index === -1) {
      throw new Error('待办不存在');
    }

    this.todos[index] = { ...this.todos[index], ...updates };
    if (updates.content && !updates.category) {
      this.todos[index].category = this.categorize(updates.content);
    }
    if (updates.dueDate) {
      this.todos[index].timeCategory = this.getTimeCategory(updates.dueDate);
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'recurrence')) {
      this.todos[index].recurrence = this.normalizeRecurrence(updates.recurrence);
    }
    await this.storage.set('todos', this.todos);
    return this.todos[index];
  }

  /**
   * 删除待办
   */
  async deleteTodo(id) {
    const index = this.todos.findIndex(t => t.id === id);
    if (index === -1) {
      throw new Error('待办不存在');
    }

    this.todos.splice(index, 1);
    await this.storage.set('todos', this.todos);
    return true;
  }

  /**
   * 标记待办完成
   */
  async completeTodo(id) {
    const todo = this.todos.find(t => t.id === id);
    if (!todo) {
      throw new Error('待办不存在');
    }
    if (todo.recurrence && todo.recurrence.type && todo.recurrence.type !== 'none') {
      const nextDate = this.getNextDueDate(todo.dueDate, todo.recurrence);
      return this.updateTodo(id, {
        dueDate: nextDate,
        timeCategory: this.getTimeCategory(nextDate),
        lastCycleCompletedAt: new Date().toISOString()
      });
    }
    return this.updateTodo(id, {
      completed: true,
      completedAt: new Date().toISOString()
    });
  }

  /**
   * 标记待办未完成
   */
  async uncompleteTodo(id) {
    return this.updateTodo(id, {
      completed: false,
      completedAt: null
    });
  }

  /**
   * 根据日期筛选
   */
  getTodosByDate(date) {
    return this.todos.filter(todo => todo.dueDate === date);
  }

  /**
   * 获取今日待办
   */
  getTodayTodos() {
    const today = this.getToday();
    return this.todos.filter(todo => todo.dueDate === today);
  }

  /**
   * 获取明日待办
   */
  getTomorrowTodos() {
    const tomorrow = this.getTomorrow();
    return this.todos.filter(todo => todo.dueDate === tomorrow);
  }

  /**
   * 获取本周待办
   */
  getWeekTodos() {
    const weekStart = this.getWeekStart();
    const weekEnd = this.getWeekEnd();
    return this.todos.filter(todo => {
      const dueDate = new Date(todo.dueDate);
      return dueDate >= weekStart && dueDate <= weekEnd;
    });
  }

  /**
   * 获取长期事项（本周之后）
   */
  getLongTermTodos() {
    const weekEnd = this.getWeekEnd();
    return this.todos.filter(todo => new Date(todo.dueDate) > weekEnd);
  }

  /**
   * 按优先级筛选
   */
  getTodosByPriority(priority) {
    return this.todos.filter(todo => todo.priority === priority);
  }

  /**
   * 获取高优先级待办
   */
  getHighPriorityTodos() {
    return this.todos.filter(todo => todo.priority === '高' && !todo.completed);
  }

  /**
   * 获取未完成待办
   */
  getIncompleteTodos() {
    return this.todos.filter(todo => !todo.completed);
  }

  /**
   * 获取已完成待办
   */
  getCompletedTodos() {
    return this.todos.filter(todo => todo.completed);
  }

  /**
   * 获取逾期待办
   */
  getOverdueTodos() {
    const today = new Date(this.getToday());
    today.setHours(0, 0, 0, 0);
    
    return this.todos.filter(todo => {
      if (todo.completed) return false;
      const dueDate = new Date(todo.dueDate);
      dueDate.setHours(0, 0, 0, 0);
      return dueDate < today;
    });
  }

  /**
   * 按分类分组
   */
  groupByCategory() {
    const grouped = {};
    for (const todo of this.todos) {
      if (!grouped[todo.category]) {
        grouped[todo.category] = [];
      }
      grouped[todo.category].push(todo);
    }
    return grouped;
  }

  /**
   * 自动分类
   */
  categorize(content) {
    const workKeywords = ['工作', '会议', '报告', '项目', '客户', '同事', '老板', '邮件', '文档'];
    const lifeKeywords = ['买菜', '做饭', '健身', '娱乐', '购物', '快递', '家务', '朋友', '家人'];
    const urgentKeywords = ['紧急', '马上', '立刻', '现在', '马上', ' ASAP', '重要'];

    const lowerContent = content.toLowerCase();

    if (urgentKeywords.some(k => lowerContent.includes(k.toLowerCase()))) {
      return '重要紧急';
    }
    if (workKeywords.some(k => lowerContent.includes(k.toLowerCase()))) {
      return '工作事务';
    }
    if (lifeKeywords.some(k => lowerContent.includes(k.toLowerCase()))) {
      return '生活琐事';
    }
    return '普通备忘';
  }

  /**
   * 计算时效分类
   */
  getTimeCategory(dueDate) {
    const target = new Date(dueDate);
    target.setHours(0, 0, 0, 0);
    const today = new Date(this.getToday());
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(this.getTomorrow());
    tomorrow.setHours(0, 0, 0, 0);
    const weekEnd = this.getWeekEnd();

    if (target.getTime() === today.getTime()) return '今日待办';
    if (target.getTime() === tomorrow.getTime()) return '明日待办';
    if (target <= weekEnd) return '本周日程';
    return '长期事项';
  }

  /**
   * 一键整理待办
   */
  async organizeTodos() {
    // 重新分类所有待办
    for (const todo of this.todos) {
      todo.category = this.categorize(todo.content);
    }

    // 按优先级和日期排序
    this.todos.sort((a, b) => {
      // 未完成的在前
      if (a.completed !== b.completed) {
        return a.completed ? 1 : -1;
      }

      // 高优先级在前
      const priorityOrder = { '高': 0, '中': 1, '低': 2 };
      if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
        return priorityOrder[a.priority] - priorityOrder[b.priority];
      }

      // 日期早的在前
      return new Date(a.dueDate) - new Date(b.dueDate);
    });

    await this.storage.set('todos', this.todos);
    return this.todos;
  }

  /**
   * 删除所有已完成待办
   */
  async deleteCompletedTodos() {
    this.todos = this.todos.filter(todo => !todo.completed);
    await this.storage.set('todos', this.todos);
    return true;
  }

  /**
   * 获取待办统计
   */
  getStats() {
    const total = this.todos.length;
    const completed = this.todos.filter(t => t.completed).length;
    const pending = total - completed;
    const overdue = this.getOverdueTodos().length;
    const highPriority = this.getHighPriorityTodos().length;

    return {
      total,
      completed,
      pending,
      overdue,
      highPriority,
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0
    };
  }

  /**
   * 获取今天日期（本地时间）
   */
  getToday() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * 获取明天日期
   */
  getTomorrow() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const year = tomorrow.getFullYear();
    const month = String(tomorrow.getMonth() + 1).padStart(2, '0');
    const day = String(tomorrow.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * 获取本周开始日期
   */
  getWeekStart() {
    const today = new Date();
    const dayOfWeek = today.getDay();
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - dayOfWeek);
    weekStart.setHours(0, 0, 0, 0);
    return weekStart;
  }

  /**
   * 获取本周结束日期
   */
  getWeekEnd() {
    const weekStart = this.getWeekStart();
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);
    return weekEnd;
  }

  /**
   * 导出待办为文本
   */
  exportToText(format = 'all') {
    let content = '=== AI 待办聊天助手 - 待办清单 ===\n\n';
    content += `导出时间：${new Date().toLocaleString('zh-CN')}\n\n`;

    if (format === 'all' || format === 'pending') {
      content += '## 待完成事项\n\n';
      const pending = this.getIncompleteTodos();
      if (pending.length === 0) {
        content += '暂无待完成事项\n\n';
      } else {
        for (const todo of pending) {
          const rec = todo.recurrence?.type && todo.recurrence.type !== 'none' ? ` [循环:${this.formatRecurrence(todo.recurrence)}]` : '';
          const dateRange = todo.startDate ? `${todo.startDate} ~ ${todo.dueDate}` : todo.dueDate;
          content += `- [ ] ${todo.content} (${dateRange}) [${todo.priority}]${rec}\n`;
        }
        content += '\n';
      }
    }

    if (format === 'all' || format === 'completed') {
      content += '## 已完成事项\n\n';
      const completed = this.getCompletedTodos();
      if (completed.length === 0) {
        content += '暂无已完成事项\n\n';
      } else {
        for (const todo of completed) {
          const dateRange = todo.startDate ? `${todo.startDate} ~ ${todo.dueDate}` : todo.dueDate;
          content += `- [x] ${todo.content} (${dateRange}) [${todo.priority}]\n`;
        }
        content += '\n';
      }
    }

    return content;
  }

  /**
   * 导出待办为 JSON
   */
  exportToJSON() {
    return JSON.stringify(this.todos, null, 2);
  }

  normalizeRecurrence(recurrence) {
    if (!recurrence || !recurrence.type || recurrence.type === 'none') {
      return { type: 'none' };
    }
    const next = { ...recurrence };
    if (next.type === 'weekly') {
      const day = Number(next.weekday);
      next.weekday = Number.isInteger(day) && day >= 0 && day <= 6 ? day : 1;
    }
    if (next.type === 'monthly') {
      const day = Number(next.dayOfMonth);
      next.dayOfMonth = Number.isInteger(day) && day >= 1 && day <= 31 ? day : 1;
    }
    return next;
  }

  getNextDueDate(currentDueDate, recurrence) {
    const base = new Date(currentDueDate || this.getToday());
    base.setHours(0, 0, 0, 0);
    if (recurrence.type === 'daily') {
      base.setDate(base.getDate() + 1);
      return base.toISOString().split('T')[0];
    }
    if (recurrence.type === 'weekly') {
      const weekday = Number(recurrence.weekday ?? base.getDay());
      let offset = weekday - base.getDay();
      if (offset <= 0) offset += 7;
      base.setDate(base.getDate() + offset);
      return base.toISOString().split('T')[0];
    }
    if (recurrence.type === 'monthly') {
      const target = Number(recurrence.dayOfMonth || base.getDate());
      const next = new Date(base.getFullYear(), base.getMonth() + 1, 1);
      const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
      next.setDate(Math.min(target, maxDay));
      return next.toISOString().split('T')[0];
    }
    return base.toISOString().split('T')[0];
  }

  formatRecurrence(recurrence) {
    if (!recurrence || recurrence.type === 'none') return '无';
    if (recurrence.type === 'daily') return '每天';
    if (recurrence.type === 'weekly') {
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      return `每周${names[Number(recurrence.weekday)] || '周一'}`;
    }
    if (recurrence.type === 'monthly') {
      return `每月${recurrence.dayOfMonth || 1}日`;
    }
    return '自定义';
  }
}

module.exports = TodoManager;
