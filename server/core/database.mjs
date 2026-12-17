// 本地数据库：账号、配置、工作流、生成结果、下载历史与 LoRA 元数据。
//
// 使用 Node 内置的 node:sqlite。所有连接与查询都是同步的，单进程服务直接
// 在一个连接上执行；写入透过事务保证原子性。图片、视频、模型权重与 LoRA
// 文件仍保存在文件系统，数据库只保存索引与元数据。结构在 database/schema.mjs，
// 迁移在 database/migrations.mjs。

import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DB_PATH } from "./paths.mjs";
import { migrate } from "./database/migrations.mjs";

let connection = null;
let transactionDepth = 0;

function open() {
  if (connection !== null) {
    return connection;
  }
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const database = new DatabaseSync(DB_PATH);
  migrate(database);
  connection = database;
  return connection;
}

export function db() {
  return open();
}

export function closeDatabase() {
  if (connection !== null) {
    connection.close();
    connection = null;
  }
}

export function transaction(operation) {
  const database = open();
  if (transactionDepth > 0) {
    return operation(database);
  }
  transactionDepth += 1;
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation(database);
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  } finally {
    transactionDepth -= 1;
  }
}
