# AI 待办聊天助手

基于 WinClaw API 的智能待办管理工具，支持自然语言输入、自动分类、指令操作。

## 功能特性

- 💬 **聊天式交互** - 自然语言输入待办，AI 自动解析分类
- 📅 **智能时间识别** - 支持"今天"、"明天"、"下周五"等时间词
- 🎯 **自动优先级** - 高/中/低三级优先级标记
- 📊 **分类管理** - 工作/生活/紧急/备忘自动分类
- ⚡ **指令操作** - 支持查询、修改、删除等自然语言指令
- 💾 **本地存储** - 数据持久化，关闭不丢失
- 📤 **数据导出** - 支持 TXT/Excel 格式导出
- 🔐 **API 配置** - 可自定义 WinClaw API 地址和 Token

## 快速开始

### 1. 安装依赖
```bash
npm install
```

### 2. 启动应用
```bash
npm start
```

### 3. 开发模式
```bash
npm run dev
```

## 配置 API

首次启动后，点击顶部"配置"按钮，填写：
- **API 地址** - WinClaw API 服务地址
- **Token 密钥** - API 认证 Token

## 支持的指令

### 查询类
- "今天还有哪些待办"
- "本周所有日程"
- "紧急事项汇总"

### 修改类
- "把 XX 待办延后一天"
- "修改 XX 待办优先级为高"

### 删除类
- "删除 XX 待办"
- "删除所有已完成待办"

## 技术栈

- **前端**: Electron + 原生 JS
- **后端**: Express
- **存储**: electron-store
- **API**: WinClaw API (Qwen3.5)

## 项目结构

```
待办助手服务/
├── src/
│   ├── main.js          # Electron 主进程
│   ├── preload.js       # 预加载脚本
│   ├── api/
│   │   └── winclaw-api.js  # API 对接
│   ├── core/
│   │   ├── todo-manager.js   # 待办管理
│   │   ├── chat-manager.js   # 聊天管理
│   │   └── command-parser.js # 指令解析
│   └── storage/
│       └── local-storage.js  # 本地存储
├── public/
│   ├── index.html       # 主页面
│   ├── app.js          # 前端逻辑
│   └── styles.css       # 样式
├── server.js           # Express 服务
└── package.json
```

## 许可证

MIT
