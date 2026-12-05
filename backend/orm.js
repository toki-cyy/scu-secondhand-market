'use strict';

/**
 * 轻量 ORM（零依赖，基于 Node 内置 node:sqlite）
 * ------------------------------------------------------------
 * 目标不是替代 Sequelize，而是把「对象 <-> 数据表」这层关系显式做出来：
 *   1. 模型声明：字段名映射（camelCase <-> snake_case）、主键、时间戳
 *   2. 行对象：查出来的每一行都是模型实例，可以直接改属性再 save()
 *   3. 查询构造器：where / orderBy / limit，最终自动拼成参数化 SQL
 *   4. 事务：transaction(fn)，异常自动回滚
 *   5. SQL 日志：ORM_DEBUG=1 时打印「ORM 调用 -> 真实 SQL」，方便课堂演示
 *
 * 之所以不用 npm 上的 ORM：项目要能离线「一键启动」，不能要求老师先 npm install。
 */

const { DatabaseSync } = require('node:sqlite');

const COMPARATORS = {
  eq: '=',
  ne: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  like: 'LIKE'
};

function toSnake(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase();
}

function toCamel(name) {
  return String(name).replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
}

function quote(identifier) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) {
    throw new Error(`非法的标识符：${identifier}`);
  }
  return `"${identifier}"`;
}

class OrmDatabase {
  constructor(file, options = {}) {
    this.path = file;
    this.raw = new DatabaseSync(file);
    this.models = Object.create(null);
    this.depth = 0;
    this.logger = options.logger
      || (process.env.ORM_DEBUG === '1'
        ? (entry) => console.log(`[orm] ${entry.sql}  -- ${JSON.stringify(entry.params)}`)
        : null);
  }

  exec(sql) {
    return this.raw.exec(sql);
  }

  prepare(sql) {
    return this.raw.prepare(sql);
  }

  close() {
    return this.raw.close();
  }

  /** 声明一个模型，返回模型类（静态方法 + 实例方法） */
  define(name, definition) {
    const model = createModel(this, name, definition);
    this.models[name] = model;
    return model;
  }

  /** 事务：嵌套时自动降级为 SAVEPOINT */
  transaction(fn) {
    const savepoint = this.depth > 0 ? `sp_${this.depth}` : null;
    this.exec(savepoint ? `SAVEPOINT ${savepoint}` : 'BEGIN');
    this.depth += 1;
    try {
      const result = fn(this);
      this.depth -= 1;
      this.exec(savepoint ? `RELEASE ${savepoint}` : 'COMMIT');
      return result;
    } catch (error) {
      this.depth -= 1;
      this.exec(savepoint ? `ROLLBACK TO ${savepoint}` : 'ROLLBACK');
      if (savepoint) this.exec(`RELEASE ${savepoint}`);
      throw error;
    }
  }

  log(sql, params) {
    if (this.logger) this.logger({ sql, params });
  }
}

function createModel(orm, name, definition = {}) {
  const table = definition.table || `${toSnake(name)}s`;
  const primaryKey = definition.primaryKey || 'id';
  const jsonFields = new Set(definition.json || []);
  const booleanFields = new Set(definition.booleans || []);
  const timestamps = definition.timestamps || null;
  const columns = definition.columns || {};
  const byColumn = new Map();

  // 允许 columns 写成数组（键名与列名一致）
  const mapping = Array.isArray(columns)
    ? columns.reduce((acc, key) => ({ ...acc, [toCamel(key)]: key }), {})
    : columns;

  for (const [key, column] of Object.entries(mapping)) {
    byColumn.set(column, key);
  }

  function columnOf(key) {
    const column = mapping[key];
    if (!column) {
      throw new Error(`模型 ${name} 没有字段 ${key}`);
    }
    return column;
  }

  function toDb(value, key) {
    if (value === undefined) return null;
    if (value === null) return null;
    if (booleanFields.has(key) || typeof value === 'boolean') return value ? 1 : 0;
    if (value instanceof Date) return value.toISOString();
    if (jsonFields.has(key)) return JSON.stringify(value);
    return value;
  }

  function fromRow(row) {
    if (!row) return null;
    const data = {};
    for (const [key, column] of Object.entries(mapping)) {
      let value = row[column];
      if (value === undefined) value = null;
      if (jsonFields.has(key) && typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          value = null;
        }
      }
      if (booleanFields.has(key) && value !== null) value = Boolean(value);
      data[key] = value;
    }
    return new Model(data);
  }

  function buildWhere(conditions, outer = []) {
    const clauses = [];
    const params = [];
    for (const condition of conditions) {
      if (!condition) continue;
      if (typeof condition === 'string') {
        // 仅用于内部固定片段，不接受用户输入
        clauses.push(condition);
        continue;
      }
      for (const [key, value] of Object.entries(condition)) {
        const column = quote(columnOf(key));
        if (value === null) {
          clauses.push(`${column} IS NULL`);
          continue;
        }
        if (Array.isArray(value)) {
          if (!value.length) {
            clauses.push('1 = 0');
            continue;
          }
          clauses.push(`${column} IN (${value.map(() => '?').join(', ')})`);
          value.forEach((item) => params.push(toDb(item, key)));
          continue;
        }
        if (typeof value === 'object' && !(value instanceof Date)) {
          for (const [operator, operand] of Object.entries(value)) {
            const comparator = COMPARATORS[operator];
            if (!comparator) throw new Error(`不支持的查询运算符：${operator}`);
            if (operand === null) {
              clauses.push(`${column} IS ${operator === 'ne' ? 'NOT ' : ''}NULL`);
              continue;
            }
            clauses.push(`${column} ${comparator} ?`);
            params.push(toDb(operand, key));
          }
          continue;
        }
        clauses.push(`${column} = ?`);
        params.push(toDb(value, key));
      }
    }
    if (outer.length) clauses.push(...outer);
    return {
      sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '',
      params
    };
  }

  class Query {
    constructor(state = {}) {
      this.state = {
        conditions: state.conditions || [],
        orders: state.orders || [],
        limit: state.limit,
        offset: state.offset
      };
    }

    where(condition) {
      return new Query({ ...this.state, conditions: [...this.state.conditions, condition] });
    }

    orderBy(clause) {
      const text = String(clause).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*(\s+(ASC|DESC))?$/i.test(text)) {
        throw new Error(`非法的排序表达式：${clause}`);
      }
      const [rawColumn, direction = 'ASC'] = text.split(/\s+/);
      const key = byColumn.get(rawColumn) || rawColumn;
      const column = mapping[key] || rawColumn;
      return new Query({
        ...this.state,
        orders: [...this.state.orders, `${quote(column)} ${direction.toUpperCase()}`]
      });
    }

    limit(value) {
      return new Query({ ...this.state, limit: Number(value) });
    }

    offset(value) {
      return new Query({ ...this.state, offset: Number(value) });
    }

    toSQL(select = '*') {
      const where = buildWhere(this.state.conditions);
      let sql = `SELECT ${select} FROM ${quote(table)}${where.sql}`;
      if (this.state.orders.length) sql += ` ORDER BY ${this.state.orders.join(', ')}`;
      if (this.state.limit !== undefined) {
        sql += ' LIMIT ?';
        if (this.state.offset !== undefined) sql += ' OFFSET ?';
      } else if (this.state.offset !== undefined) {
        sql += ' LIMIT -1 OFFSET ?';
      }
      const params = [...where.params];
      if (this.state.limit !== undefined) params.push(this.state.limit);
      if (this.state.offset !== undefined) params.push(this.state.offset);
      return { sql, params };
    }

    all() {
      const { sql, params } = this.toSQL();
      orm.log(sql, params);
      return orm.raw.prepare(sql).all(...params).map(fromRow);
    }

    first() {
      const { sql, params } = this.limit(1).toSQL();
      orm.log(sql, params);
      return fromRow(orm.raw.prepare(sql).get(...params));
    }

    count() {
      const where = buildWhere(this.state.conditions);
      const sql = `SELECT COUNT(*) AS count FROM ${quote(table)}${where.sql}`;
      orm.log(sql, where.params);
      return Number(orm.raw.prepare(sql).get(...where.params).count);
    }

    exists() {
      return this.count() > 0;
    }

    update(patch) {
      const where = buildWhere(this.state.conditions);
      const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
      if (!entries.length) return 0;
      const sets = entries.map(([key]) => `${quote(columnOf(key))} = ?`);
      const params = entries.map(([key, value]) => toDb(value, key));
      const sql = `UPDATE ${quote(table)} SET ${sets.join(', ')}${where.sql}`;
      orm.log(sql, [...params, ...where.params]);
      return Number(orm.raw.prepare(sql).run(...params, ...where.params).changes);
    }

    delete() {
      const where = buildWhere(this.state.conditions);
      const sql = `DELETE FROM ${quote(table)}${where.sql}`;
      orm.log(sql, where.params);
      return Number(orm.raw.prepare(sql).run(...where.params).changes);
    }
  }

  class Model {
    constructor(data = {}) {
      Object.assign(this, data);
    }

    toJSON() {
      return { ...this };
    }

    /** 把实例当前属性写回数据库 */
    save() {
      const id = this[primaryKey];
      if (id === undefined || id === null) throw new Error(`${name} 实例缺少主键 ${primaryKey}`);
      const patch = {};
      for (const key of Object.keys(mapping)) {
        if (key === primaryKey) continue;
        if (this[key] !== undefined) patch[key] = this[key];
      }
      if (timestamps?.updatedAt && mapping[timestamps.updatedAt]) {
        patch[timestamps.updatedAt] = new Date().toISOString();
      }
      Model.update(id, patch);
      return this;
    }

    remove() {
      return Model.delete(this[primaryKey]);
    }
  }

  Object.defineProperty(Model, 'name', { value: name });
  Model.table = table;
  Model.primaryKey = primaryKey;
  Model.columns = mapping;
  Model.columnOf = columnOf;

  Model.query = () => new Query();
  Model.where = (condition) => new Query().where(condition);
  Model.orderBy = (clause) => new Query().orderBy(clause);
  Model.limit = (value) => new Query().limit(value);

  Model.all = (condition) => (condition ? new Query().where(condition) : new Query()).all();
  Model.count = (condition) => (condition ? new Query().where(condition) : new Query()).count();

  Model.find = (value) => new Query().where({ [primaryKey]: value }).first();
  Model.findBy = (condition) => new Query().where(condition).first();

  Model.create = (data = {}) => {
    const row = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (!mapping[key]) continue;
      row[mapping[key]] = toDb(value, key);
    }
    if (timestamps?.createdAt && mapping[timestamps.createdAt] && row[mapping[timestamps.createdAt]] === undefined) {
      row[mapping[timestamps.createdAt]] = new Date().toISOString();
    }
    if (timestamps?.updatedAt && mapping[timestamps.updatedAt] && row[mapping[timestamps.updatedAt]] === undefined) {
      row[mapping[timestamps.updatedAt]] = new Date().toISOString();
    }
    const keys = Object.keys(row);
    const sql = keys.length
      ? `INSERT INTO ${quote(table)} (${keys.map(quote).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`
      : `INSERT INTO ${quote(table)} DEFAULT VALUES`;
    const params = keys.map((key) => row[key]);
    orm.log(sql, params);
    const result = orm.raw.prepare(sql).run(...params);
    const pkColumn = mapping[primaryKey];
    const pkValue = data[primaryKey] ?? result.lastInsertRowid;
    return Model.find(pkValue) || new Model({ ...data });
  };

  Model.update = (value, patch) => {
    const entries = Object.entries(patch).filter(([, item]) => item !== undefined);
    if (!entries.length) return 0;
    const sets = entries.map(([key]) => `${quote(columnOf(key))} = ?`);
    const params = entries.map(([key, item]) => toDb(item, key));
    const sql = `UPDATE ${quote(table)} SET ${sets.join(', ')} WHERE ${quote(mapping[primaryKey])} = ?`;
    orm.log(sql, [...params, value]);
    return Number(orm.raw.prepare(sql).run(...params, value).changes);
  };

  Model.delete = (value) => {
    const sql = `DELETE FROM ${quote(table)} WHERE ${quote(mapping[primaryKey])} = ?`;
    orm.log(sql, [value]);
    return Number(orm.raw.prepare(sql).run(value).changes);
  };

  /** 按业务唯一键 upsert：存在则更新，不存在则插入 */
  Model.upsert = (data, keys) => {
    const condition = {};
    keys.forEach((key) => {
      condition[key] = data[key];
    });
    const existing = Model.findBy(condition);
    if (existing) {
      Model.update(existing[primaryKey], data);
      return Model.find(existing[primaryKey]);
    }
    return Model.create(data);
  };

  return Model;
}

module.exports = { OrmDatabase, toSnake, toCamel };
