const fs = require('fs');
const path = require('path');

let Store;
let storeInstance;

try {
  Store = require('electron-store');
} catch (e) {
  Store = null;
}

class LocalStorage {
  constructor() {
    if (Store) {
      this.store = new Store({
        name: 'todo-assistant-server-data',
        defaults: {
          dataVersion: 1,
          apiConfig: {
            baseUrl: '',
            token: ''
          },
          todos: [],
          chatHistory: [],
          settings: {
            theme: 'light',
            autoBackup: true,
            lastBackup: null
          }
        }
      });
    } else {
      this._jsonPath = path.join(
        process.env.APPDATA ||
        (process.platform === 'darwin' ? process.env.HOME + '/Library/Preferences' : process.env.HOME + '/.config'),
        'todo-assistant-server-data'
      );
      if (!fs.existsSync(this._jsonPath)) {
        fs.mkdirSync(this._jsonPath, { recursive: true });
      }
      this._dataFile = path.join(this._jsonPath, 'data.json');
      this._data = this._loadJsonFile();
    }
    this.migrate();
  }

  _loadJsonFile() {
    try {
      if (fs.existsSync(this._dataFile)) {
        return JSON.parse(fs.readFileSync(this._dataFile, 'utf-8'));
      }
    } catch (e) {
      console.error('读取数据文件失败:', e.message);
    }
    return {
      dataVersion: 1,
      apiConfig: { baseUrl: '', token: '' },
      todos: [],
      chatHistory: [],
      settings: { theme: 'light', autoBackup: true, lastBackup: null }
    };
  }

  _saveJsonFile() {
    if (!this._dataFile) return;
    try {
      fs.writeFileSync(this._dataFile, JSON.stringify(this._data, null, 2), 'utf-8');
    } catch (e) {
      console.error('写入数据文件失败:', e.message);
    }
  }

  migrate() {
    const version = this.get('dataVersion') || 1;
    if (version < 2) {
      const todos = this.get('todos') || [];
      this.set(
        'todos',
        todos.map((todo) => ({
          ...todo,
          timeCategory: todo.timeCategory || ''
        }))
      );
      this.set('dataVersion', 2);
    }
    if (version < 3) {
      const todos = this.get('todos') || [];
      this.set(
        'todos',
        todos.map((todo) => ({
          ...todo,
          startDate: todo.startDate || null
        }))
      );
      this.set('dataVersion', 3);
    }
  }

  get(key) {
    if (this.store) {
      return this.store.get(key);
    }
    return this._data[key];
  }

  set(key, value) {
    if (this.store) {
      this.store.set(key, value);
      return;
    }
    this._data[key] = value;
    this._saveJsonFile();
  }

  delete(key) {
    if (this.store) {
      this.store.delete(key);
      return;
    }
    delete this._data[key];
    this._saveJsonFile();
  }

  getAll() {
    if (this.store) {
      return this.store.store;
    }
    return { ...this._data };
  }

  clear() {
    if (this.store) {
      this.store.clear();
      return;
    }
    this._data = {
      dataVersion: 2,
      apiConfig: { baseUrl: '', token: '' },
      todos: [],
      chatHistory: [],
      settings: { theme: 'light', autoBackup: true, lastBackup: null }
    };
    this._saveJsonFile();
  }

  async backup() {
    const data = this.getAll();
    const backupDir = path.join(
      process.env.USERPROFILE || process.env.HOME || '.',
      'TodoAssistantBackups'
    );

    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const backupFile = path.join(backupDir, `backup-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(data, null, 2));

    this.set('settings.lastBackup', new Date().toISOString());

    return backupFile;
  }

  async autoBackup() {
    const settings = this.get('settings');
    if (settings.autoBackup) {
      return this.backup();
    }
    return null;
  }

  exportData(format = 'json') {
    const data = this.getAll();
    return JSON.stringify(data, null, 2);
  }
}

module.exports = new LocalStorage();
