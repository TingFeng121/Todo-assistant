const axios = require('axios');
const https = require('https');

function buildHttpsAgent(baseUrl, allowInsecureTls) {
  const isHttps = String(baseUrl || "").startsWith("https://");
  if (!isHttps) return null;
  if (!allowInsecureTls) return null;
  return new https.Agent({ rejectUnauthorized: false });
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

async function processChat(content, { todoManager, chatManager, stream = false, onDelta }) {
  const config = todoManager.storage.get('apiConfig') || {};
  const apiConfig = {
    baseUrl: config.baseUrl || process.env.API_BASE_URL || '',
    token: config.token || process.env.API_TOKEN || process.env.LLM_API_KEY || '',
    model: config.model || process.env.API_MODEL || 'gpt-3.5-turbo',
    allowInsecureTls: config.allowInsecureTls !== false
  };

  if (!apiConfig.baseUrl || !apiConfig.token) {
    throw new Error('请先配置 API');
  }

  const userMsg = await chatManager.addMessage('user', content);
  let assistantMsg = null;

  try {
    const messages = chatManager.getMessages()
      .filter(m => !m.deleted && m.role)
      .map(({ role, content }) => ({ role: typeof role === 'object' ? role.role : role, content }));

    const httpsAgent = buildHttpsAgent(apiConfig.baseUrl, apiConfig.allowInsecureTls);
    const requestOptions = {
      headers: {
        'Authorization': `Bearer ${apiConfig.token}`,
        'Content-Type': 'application/json'
      },
      timeout: config.timeoutMs || 30000,
      ...(httpsAgent ? { httpsAgent } : {})
    };

    let reply;
    if (stream && onDelta) {
      requestOptions.responseType = 'stream';
      const requestBody = {
        model: apiConfig.model,
        messages: messages,
        stream: true,
        temperature: 0.7,
        max_tokens: 1024,
        chat_template_kwargs: {
          enable_thinking: false
        }
      };
      const response = await axios.post(
        `${apiConfig.baseUrl}/chat/completions`,
        requestBody,
        requestOptions
      );

      let fullReply = '';
      let buffer = '';
      response.data.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (trimmed === 'data: [DONE]') continue;
          if (!trimmed.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(trimmed.slice(6));
            if (data.choices && data.choices[0]?.delta?.content) {
              const text = data.choices[0].delta.content;
              fullReply += text;
              onDelta(text);
            }
          } catch (e) {
            // ignore parse errors
          }
        }
      });

      await new Promise((resolve, reject) => {
        response.data.on('end', resolve);
        response.data.on('error', reject);
      });
      reply = fullReply;
    } else {
      const response = await axios.post(
        `${apiConfig.baseUrl}/chat/completions`,
        {
          model: apiConfig.model,
          messages: messages,
          temperature: 0.7,
          max_tokens: 1024,
          chat_template_kwargs: {
            enable_thinking: false
          }
        },
        requestOptions
      );
      reply = response.data?.choices?.[0]?.message?.content || '';
    }

    assistantMsg = await chatManager.addMessage('assistant', reply);

    const parsedTodos = await todoManager.parseAndSync(reply);

    let displayReply = reply;
    if (parsedTodos && parsedTodos.length > 0) {
      displayReply = stripCommandBlock(reply);
      if (displayReply !== reply) {
        assistantMsg.content = displayReply;
        await chatManager.updateMessage(assistantMsg.id, displayReply);
      }
    }

    return {
      mode: 'auto',
      reply: displayReply,
      parsedTodos
    };
  } catch (error) {
    try {
      chatManager.deleteMessage(userMsg.id);
    } catch (e) {
      // 消息可能已不存在，忽略
    }
    throw error;
  }
}

module.exports = { processChat };