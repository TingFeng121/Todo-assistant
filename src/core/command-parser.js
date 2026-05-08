/**
 * 自然语言指令解析模块
 * 支持查询、修改、删除三类常见指令。
 */
class CommandParser {
  parse(text) {
    const raw = (text || "").trim();
    const content = raw.replace(/\s+/g, " ");
    if (!content) {
      return { matched: false };
    }

    const queryType = this.parseQuery(content);
    if (queryType) {
      return { matched: true, type: "query", ...queryType };
    }

    const modifyType = this.parseModify(content);
    if (modifyType) {
      return { matched: true, type: "modify", ...modifyType };
    }

    const deleteType = this.parseDelete(content);
    if (deleteType) {
      return { matched: true, type: "delete", ...deleteType };
    }

    return { matched: false };
  }

  parseQuery(content) {
    if (/今天还有哪些待办|今天待办|今日待办/.test(content)) {
      return { action: "list_today" };
    }
    if (/本周所有日程|本周日程|这周待办/.test(content)) {
      return { action: "list_week" };
    }
    if (/紧急事项汇总|高优先级汇总|紧急待办/.test(content)) {
      return { action: "list_urgent" };
    }
    return null;
  }

  parseModify(content) {
    const delayMatch = content.match(/把(.+?)待办延后(\d+)天/);
    if (delayMatch) {
      return {
        action: "delay_todo",
        keyword: delayMatch[1].trim(),
        days: Number(delayMatch[2])
      };
    }

    const priorityMatch = content.match(/修改(.+?)待办优先级为(高|中|低)/);
    if (priorityMatch) {
      return {
        action: "update_priority",
        keyword: priorityMatch[1].trim(),
        priority: priorityMatch[2]
      };
    }

    return null;
  }

  parseDelete(content) {
    if (/删除所有已完成待办|清空已完成待办/.test(content)) {
      return { action: "delete_completed" };
    }

    const oneMatch = content.match(/删除(.+?)待办/);
    if (oneMatch) {
      return {
        action: "delete_one",
        keyword: oneMatch[1].trim()
      };
    }

    return null;
  }
}

module.exports = CommandParser;
