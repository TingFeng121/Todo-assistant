/**
 * 聊天历史管理模块
 * 处理聊天消息的存储、管理、撤回
 */

class ChatManager {
  constructor(storage) {
    this.storage = storage;
    this.messages = [];
    this.MAX_TOKENS = 4000;
  }

  /**
   * 初始化聊天历史
   */
  async init() {
    const storedMessages = await this.storage.get('chatHistory');
    this.messages = storedMessages || [];
    return this.messages;
  }

  /**
   * 添加消息
   */
  async addMessage(role, content, extra = {}) {
    const message = {
      id: Date.now().toString(),
      role, // 'user' or 'assistant'
      content,
      timestamp: new Date().toISOString(),
      deleted: false,
      linkedTodoIds: [],
      debugInfo: extra.debugInfo || null
    };

    this.messages.push(message);
    await this.storage.set('chatHistory', this.messages);
    return message;
  }

  /**
   * 更新消息（用于流式输出）
   */
  async updateMessage(id, content) {
    const index = this.messages.findIndex(m => m.id === id);
    if (index === -1) {
      throw new Error('消息不存在');
    }

    this.messages[index].content = content;
    await this.storage.set('chatHistory', this.messages);
    return this.messages[index];
  }

  /**
   * 绑定消息关联待办
   */
  async bindTodos(id, todoIds = []) {
    const index = this.messages.findIndex(m => m.id === id);
    if (index === -1) {
      throw new Error('消息不存在');
    }
    this.messages[index].linkedTodoIds = [...new Set(todoIds)];
    await this.storage.set('chatHistory', this.messages);
    return this.messages[index];
  }

  /**
   * 删除消息
   */
  async deleteMessage(id) {
    const index = this.messages.findIndex(m => m.id === id);
    if (index === -1) {
      throw new Error('消息不存在');
    }

    // 软删除（保留记录）
    this.messages[index].deleted = true;
    await this.storage.set('chatHistory', this.messages);
    return true;
  }

  /**
   * 撤回消息（发送后 10 分钟内）
   */
  async recallMessage(id) {
    const message = this.messages.find(m => m.id === id);
    if (!message) {
      throw new Error('消息不存在');
    }

    const messageTime = new Date(message.timestamp);
    const now = new Date();
    const diffMinutes = (now - messageTime) / 1000 / 60;

    if (diffMinutes > 10) {
      throw new Error('超过撤回时限（10 分钟）');
    }

    // 硬删除
    const index = this.messages.findIndex(m => m.id === id);
    this.messages.splice(index, 1);
    await this.storage.set('chatHistory', this.messages);
    return true;
  }

  /**
   * 清空聊天历史
   */
  async clearHistory() {
    this.messages = [];
    await this.storage.set('chatHistory', []);
    return true;
  }

  /**
   * 获取消息列表（未删除的）
   */
  getMessages() {
    return this.messages.filter(m => !m.deleted);
  }

  /**
   * 获取最近 N 条消息
   */
  getRecentMessages(count = 10) {
    return this.messages
      .filter(m => !m.deleted)
      .slice(-count);
  }

  /**
   * 获取上下文消息（控制长度）
   */
  getContextMessages(maxTokens = this.MAX_TOKENS) {
    const messages = this.getRecentMessages(20);
    let context = [];
    let currentLength = 0;

    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      const msgText = `${msg.role === 'user' ? '用户' : 'AI'}: ${msg.content}`;
      
      if (currentLength + msgText.length > maxTokens && context.length > 0) {
        break;
      }
      
      context.unshift(msg);
      currentLength += msgText.length;
    }

    return context;
  }

  /**
   * 格式化时间戳
   */
  formatTimestamp(isoString) {
    const date = new Date(isoString);
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  /**
   * 导出聊天历史
   */
  exportToText() {
    let content = '=== AI 待办聊天助手 - 聊天历史 ===\n\n';
    content += `导出时间：${new Date().toLocaleString('zh-CN')}\n\n`;

    const messages = this.getMessages();
    for (const msg of messages) {
      const role = msg.role === 'user' ? '用户' : 'AI';
      const time = this.formatTimestamp(msg.timestamp);
      content += `[${time}] ${role}:\n${msg.content}\n\n`;
    }

    return content;
  }

  /**
   * 统计聊天数据
   */
  getStats() {
    const messages = this.getMessages();
    const userMessages = messages.filter(m => m.role === 'user').length;
    const assistantMessages = messages.filter(m => m.role === 'assistant').length;

    return {
      total: messages.length,
      user: userMessages,
      assistant: assistantMessages
    };
  }
}

module.exports = ChatManager;
