/**
 * WinClaw API 对接模块
 * 处理所有与 WinClaw API 的通信
 */

const axios = require('axios');
const https = require('https');

class WinClawAPI {
  constructor() {
    this.baseUrl = '';
    this.token = '';
    this.timeout = 30000;
    this.httpsAgent = null;
  }

  /**
   * 配置 API 参数
   */
  configure(baseUrl, token, options = {}) {
    this.baseUrl = baseUrl;
    this.token = token;
    if (options.allowInsecureTls) {
      const isHttps = String(baseUrl || "").startsWith("https://");
      if (isHttps) {
        this.httpsAgent = new https.Agent({
          rejectUnauthorized: false
        });
      }
    }
  }

  /**
   * 检测 API 连通性
   */
  async checkConnection() {
    try {
      const response = await axios.get(`${this.baseUrl}/api/status`, {
        headers: {
          'Authorization': `Bearer ${this.token}`
        },
        timeout: 5000
      });
      return {
        success: true,
        message: 'API 连接正常',
        data: response.data
      };
    } catch (error) {
      if (error.code === 'ECONNREFUSED') {
        return {
          success: false,
          message: '无法连接到 API 服务器，请检查服务是否启动'
        };
      } else if (error.code === 'ETIMEDOUT') {
        return {
          success: false,
          message: '连接超时，请检查网络状态'
        };
      } else if (error.response?.status === 401) {
        return {
          success: false,
          message: 'Token 无效或已过期'
        };
      } else {
        return {
          success: false,
          message: `连接失败：${error.message}`
        };
      }
    }
  }

  /**
   * 发送聊天请求（流式）
   */
  async sendChatRequest(message, onStreamData, onError) {
    try {
      const response = await axios.post(
        `${this.baseUrl}/api/chat`,
        { message },
        {
          headers: {
            'Authorization': `Bearer ${this.token}`,
            'Content-Type': 'application/json'
          },
          timeout: this.timeout,
          responseType: 'stream',
          ...(this.httpsAgent ? { httpsAgent: this.httpsAgent } : {})
        }
      );

      let fullResponse = '';
      
      response.data.on('data', (chunk) => {
        const text = chunk.toString();
        fullResponse += text;
        if (onStreamData) {
          onStreamData(text);
        }
      });

      response.data.on('end', () => {
        // 流结束
      });

      response.data.on('error', (error) => {
        if (onError) {
          onError(error);
        }
      });

      return { success: true, data: fullResponse };
    } catch (error) {
      if (onError) {
        onError(error);
      }
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * 发送普通请求（非流式）
   */
  async sendRequest(endpoint, data = {}) {
    try {
      const response = await axios.post(
        `${this.baseUrl}/api/${endpoint}`,
        data,
        {
          headers: {
            'Authorization': `Bearer ${this.token}`,
            'Content-Type': 'application/json'
          },
          timeout: this.timeout,
          ...(this.httpsAgent ? { httpsAgent: this.httpsAgent } : {})
        }
      );
      return { success: true, data: response.data };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * 解析 AI 回复中的待办事项
   */
  parseTodosFromResponse(response) {
    try {
      // 尝试从回复中提取最后一个 JSON 对象
      const jsonMatches = response.match(/\{[\s\S]*\}/g);
      if (jsonMatches && jsonMatches.length) {
        for (let i = jsonMatches.length - 1; i >= 0; i--) {
          try {
            const parsed = JSON.parse(jsonMatches[i]);
            if (Array.isArray(parsed.todos)) {
              return parsed.todos.map(todo => this.normalizeTodo(todo));
            }
          } catch (e) {
            // 忽略解析失败，继续尝试上一个片段
          }
        }
      }

      // 尝试解析文本格式
      const lines = response.split('\n');
      const todos = [];
      
      for (const line of lines) {
        const todoMatch = line.match(/[-•*]\s*(.+?)\s*\((\d{4}-\d{2}-\d{2})?\s*(高|中|低)?\)/);
        if (todoMatch) {
          todos.push({
            content: todoMatch[1].trim(),
            dueDate: todoMatch[2] || this.getToday(),
            priority: todoMatch[3] || '中',
            completed: false
          });
        }
      }

      return todos;
    } catch (error) {
      console.error('解析待办失败:', error);
      return [];
    }
  }

  /**
   * 标准化待办数据
   */
  normalizeTodo(todo) {
    return {
      content: todo.content || todo.title || '',
      startDate: todo.startDate || null,
      dueDate: todo.dueDate || todo.date || this.getToday(),
      priority: todo.priority || '中',
      category: todo.category || '未分类',
      completed: todo.completed || false,
      notes: todo.notes || '',
      recurrence: todo.recurrence || { type: 'none' }
    };
  }

  /**
   * 获取今天日期
   */
  getToday() {
    const today = new Date();
    return today.toISOString().split('T')[0];
  }

  /**
   * 构建上下文消息（控制长度）
   */
  buildContextMessage(userMessage, recentHistory = [], maxTokens = 4000) {
    const contextParts = [];
    let currentLength = 0;

    // 添加用户当前消息
    contextParts.push(`用户：${userMessage}`);
    currentLength += userMessage.length + 3;

    // 从最近到最远添加历史消息
    for (let i = recentHistory.length - 1; i >= 0; i--) {
      const msg = recentHistory[i];
      const msgText = `${msg.role === 'user' ? '用户' : 'AI'}: ${msg.content}`;
      
      if (currentLength + msgText.length > maxTokens) {
        break;
      }
      
      contextParts.unshift(msgText);
      currentLength += msgText.length;
    }

    return contextParts.join('\n');
  }
}

// 导出单例
module.exports = new WinClawAPI();
