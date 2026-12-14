// Additive migration. Never expose a referenced message outside its own chat.
const schemas = new WeakMap();
const ensureReplySchema = async (db) => {
  if (!schemas.has(db)) {
    const pending = (async () => {
      for (const table of ['messages','group_chat_messages']) {
        try { await db.query('ALTER TABLE ' + table + ' ADD COLUMN reply_to_id BIGINT UNSIGNED NULL'); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
      }
    })();
    schemas.set(db, pending);
    pending.catch(() => schemas.delete(db));
  }
  return schemas.get(db);
};
const validateChatReply = async (db, scope, chatId, userId, value) => {
  await ensureReplySchema(db);
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  if (scope !== 'personal' && scope !== 'group') return false;
  const personal = scope === 'personal';
  const table = personal ? 'messages' : 'group_chat_messages';
  const chatCol = personal ? 'chat_id' : 'group_chat_id';
  const clears = personal ? 'chat_clears' : 'group_chat_clears';
  const sql = 'SELECT m.id FROM ' + table + ' m LEFT JOIN ' + clears +
    ' cc ON cc.' + chatCol + ' = m.' + chatCol + ' AND cc.user_id = ?' +
    ' WHERE m.id = ? AND m.' + chatCol + ' = ? AND COALESCE(m.is_deleted,0) = 0' +
    ' AND (cc.cleared_at IS NULL OR m.created_at > cc.cleared_at) LIMIT 1';
  const [rows] = await db.query(sql, [userId,id,chatId]);
  return rows.length ? id : false;
};
module.exports = { ensureReplySchema, validateChatReply };
