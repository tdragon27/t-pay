const { randomBytes, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const codePrefix = 'tpay-checkin:v1:';
const random = () => randomBytes(24).toString('hex');
const digest = (secret) => createHash('sha256').update(secret).digest('hex');

function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, merchant TEXT NOT NULL,
      due_at INTEGER NOT NULL, created_block TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seats (
      invoice_id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups(id),
      seat_number INTEGER NOT NULL, amount TEXT NOT NULL, payer TEXT, payment_hash TEXT,
      code TEXT UNIQUE, checked_at INTEGER, UNIQUE(group_id, seat_number)
    );
    CREATE TABLE IF NOT EXISTS challenges (
      nonce TEXT PRIMARY KEY, address TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, address TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS seats_by_group ON seats(group_id);
    CREATE INDEX IF NOT EXISTS groups_by_merchant ON groups(merchant);
    CREATE INDEX IF NOT EXISTS seats_by_payer ON seats(payer);
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY REFERENCES groups(id), sponsor TEXT NOT NULL, merchant TEXT NOT NULL,
      cap TEXT NOT NULL, ends INTEGER NOT NULL, seats INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES campaigns(id), amount TEXT NOT NULL,
      created INTEGER NOT NULL, invoice_id TEXT, benefit TEXT, tx TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS orders_by_group ON orders(group_id);
    CREATE TABLE IF NOT EXISTS scans (
      invoice_id TEXT PRIMARY KEY REFERENCES seats(invoice_id), nonce TEXT NOT NULL,
      expires INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS refunds (
      invoice_id TEXT PRIMARY KEY REFERENCES seats(invoice_id), until_ms INTEGER NOT NULL,
      tx TEXT UNIQUE, confirmed INTEGER NOT NULL DEFAULT 0
    );
  `);
  function getGroup(id) {
    return db.prepare('SELECT * FROM groups WHERE id = ?').get(id);
  }
  function getSeats(id) {
    return db
      .prepare(
        `SELECT s.*, c.nonce, c.expires, c.approved, r.confirmed, r.tx, r.until_ms
    FROM seats s LEFT JOIN scans c USING(invoice_id) LEFT JOIN refunds r USING(invoice_id)
    WHERE group_id = ? ORDER BY seat_number`,
      )
      .all(id);
  }
  function getSeat(id, invoiceId) {
    return db.prepare('SELECT * FROM seats WHERE group_id = ? AND invoice_id = ?').get(id, invoiceId);
  }
  function publish(group) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = getGroup(group.id);
      if (!existing) {
        db.prepare('INSERT INTO groups VALUES (?, ?, ?, ?, ?)').run(
          group.id,
          group.name,
          group.merchant,
          group.dueAt,
          group.block,
        );
        const addSeat = db.prepare(
          'INSERT INTO seats (invoice_id, group_id, seat_number, amount) VALUES (?, ?, ?, ?)',
        );
        for (const seat of group.seats) addSeat.run(seat.invoiceId, group.id, seat.number, seat.amount);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function recordPayment(id, invoiceId, proof) {
    db.prepare(
      'UPDATE seats SET payer = ?, payment_hash = ?, code = ? WHERE group_id = ? AND invoice_id = ? AND payer IS NULL',
    ).run(proof.payer, proof.hash, random(), id, invoiceId);
    return getSeat(id, invoiceId);
  }
  // A photographed pass only starts a scan. Only the original desk may finish it
  // and only after the authenticated payer consents to this specific challenge.
  function checkIn(id, code, organizer, deskKey, now = Date.now()) {
    const group = getGroup(id);
    if (group?.merchant.toLowerCase() !== organizer.toLowerCase()) return { status: 'forbidden' };
    const secret = /^tpay-checkin:v1:([0-9a-f]{48})$/.exec(code.trim())?.[1];
    const seat =
      secret &&
      db.prepare('SELECT * FROM seats WHERE group_id=? AND code=? AND payer IS NOT NULL').get(id, secret);
    if (!seat) return { status: 'invalid' };
    if (seat.checked_at)
      return { status: 'already_checked_in', seat: seat.seat_number, time: seat.checked_at };
    if (now >= group.due_at + 86400000) return { status: 'closed' };
    if (db.prepare('SELECT 1 FROM refunds WHERE invoice_id=?').get(seat.invoice_id))
      return { status: 'refund' };
    const key = random();
    const nonce = digest(key);
    const scan = deskKey
      ? db.prepare('SELECT * FROM scans WHERE invoice_id=? AND expires>?').get(seat.invoice_id, now)
      : db
          .prepare(
            `INSERT INTO scans(invoice_id,nonce,expires) VALUES (?,?,?)
      ON CONFLICT(invoice_id) DO UPDATE SET nonce=excluded.nonce, expires=excluded.expires, approved=0
      WHERE scans.expires <= ? RETURNING *`,
          )
          .get(seat.invoice_id, nonce, now + 60000, now) ||
        db.prepare('SELECT * FROM scans WHERE invoice_id=?').get(seat.invoice_id);
    if (!scan) return { status: 'busy' };
    if (deskKey && digest(deskKey) === scan.nonce && scan.approved) {
      const updated = db
        .prepare(
          `UPDATE seats SET checked_at=? WHERE invoice_id=? AND checked_at IS NULL
        AND EXISTS (SELECT 1 FROM scans WHERE invoice_id=? AND nonce=? AND approved=1 AND expires>?)
        AND NOT EXISTS (SELECT 1 FROM refunds WHERE invoice_id=?) RETURNING seat_number`,
        )
        .get(now, seat.invoice_id, seat.invoice_id, scan.nonce, now, seat.invoice_id);
      if (updated) return { status: 'checked_in', seat: seat.seat_number, time: now };
      return { status: 'invalid' };
    }
    if (deskKey && digest(deskKey) === scan.nonce)
      return { status: 'waiting', seat: seat.seat_number, expires: scan.expires };
    if (nonce !== scan.nonce || deskKey) return { status: 'busy' };
    return { status: 'waiting', seat: seat.seat_number, key, expires: scan.expires };
  }
  function consent(id, invoice, payer, nonce, approve, now) {
    const seat = getSeat(id, invoice);
    if (!seat || seat.payer !== payer || seat.checked_at) return false;
    const sql = approve ? 'UPDATE scans SET approved=1' : 'DELETE FROM scans';
    return (
      db
        .prepare(sql + ' WHERE invoice_id=? AND nonce=? AND expires>? AND approved=0')
        .run(invoice, nonce, now).changes === 1
    );
  }
  function reserveRefund(id, invoice, wallet, until) {
    const seat = getSeat(id, invoice);
    if (!seat?.payer || seat.checked_at || wallet !== getGroup(id).merchant.toLowerCase()) return;
    const row =
      db
        .prepare(
          `INSERT INTO refunds(invoice_id, until_ms)
      SELECT invoice_id, ? FROM seats WHERE invoice_id=? AND checked_at IS NULL
      ON CONFLICT(invoice_id) DO NOTHING RETURNING *`,
        )
        .get(until, invoice) || db.prepare('SELECT * FROM refunds WHERE invoice_id=?').get(invoice);
    if (row) db.prepare('DELETE FROM scans WHERE invoice_id=?').run(invoice);
    return row;
  }
  function syncRefund(invoice, confirmed, blockMs, hash) {
    if (confirmed)
      db.prepare('UPDATE refunds SET confirmed=1, tx=COALESCE(tx, ?) WHERE invoice_id=?').run(
        hash ?? null,
        invoice,
      );
    else
      db.prepare('DELETE FROM refunds WHERE invoice_id=? AND confirmed=0 AND until_ms<=?').run(
        invoice,
        blockMs,
      );
  }
  function listTickets(wallet) {
    return db
      .prepare(
        `SELECT g.id,g.name,g.due_at AS dueAt,s.invoice_id AS invoiceId,
      s.seat_number AS number,s.amount,s.checked_at AS checkedAt,coalesce(r.confirmed,0) AS refunded
      FROM seats s JOIN groups g ON s.group_id=g.id LEFT JOIN refunds r USING(invoice_id)
      WHERE s.payer=? ORDER BY refunded, checkedAt IS NOT NULL, g.rowid DESC, number`,
      )
      .all(wallet)
      .map((row) => ({ ...row, refunded: !!row.refunded }));
  }
  function challenge(address, now) {
    db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(now);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    const nonce = random();
    db.prepare('INSERT INTO challenges VALUES (?, ?, ?)').run(nonce, address, now + 5 * 60_000);
    return nonce;
  }
  function getChallenge(nonce, now) {
    return db.prepare('SELECT address FROM challenges WHERE nonce = ? AND expires_at >= ?').get(nonce, now)
      ?.address;
  }
  function takeChallenge(nonce, address, now) {
    return db
      .prepare('DELETE FROM challenges WHERE nonce = ? AND address = ? AND expires_at >= ? RETURNING nonce')
      .get(nonce, address, now);
  }
  function addSession(address, now) {
    const token = random();
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), address, now + 2 * 60 * 60_000);
    return token;
  }
  function getSession(token, now) {
    return db
      .prepare('SELECT address FROM sessions WHERE token_hash = ? AND expires_at >= ?')
      .get(digest(token), now)?.address;
  }
  function listOwn(address) {
    return db
      .prepare(
        `SELECT g.id, g.name, g.due_at AS dueAt, count(*) AS total, count(s.payer) AS paid,
      count(s.checked_at) AS checked, cast(sum(case when s.payer is not null then s.amount else 0 end) as text) AS received,
      cast(sum(case when r.confirmed=1 then s.amount else 0 end) as text) AS refunded
      FROM groups g JOIN seats s ON g.id=s.group_id LEFT JOIN refunds r USING(invoice_id)
      WHERE lower(g.merchant)=? GROUP BY g.id ORDER BY g.rowid DESC`,
      )
      .all(address.toLowerCase());
  }
  function campaign(id) {
    return db.prepare('SELECT * FROM campaigns WHERE id=?').get(id);
  }
  function plan(id, sponsor, merchant, cap, ends, seats) {
    return db
      .prepare('INSERT OR IGNORE INTO campaigns VALUES (?,?,?,?,?,?)')
      .run(id, sponsor, merchant, cap, ends, seats).changes;
  }
  function newOrder(id, group, amount) {
    db.prepare('INSERT INTO orders(id,group_id,amount,created) VALUES (?,?,?,?)').run(
      id,
      group,
      amount,
      Date.now(),
    );
    return order(group, id);
  }
  function order(group, id) {
    return db.prepare('SELECT * FROM orders WHERE group_id=? AND id=?').get(group, id);
  }
  function orderList(group, who) {
    const c = campaign(group);
    if (!c || ![c.sponsor, c.merchant, getGroup(group).merchant.toLowerCase()].includes(who)) return [];
    return db.prepare('SELECT * FROM orders WHERE group_id=? ORDER BY created DESC LIMIT 50').all(group);
  }
  function settleOrder(id, ticket, benefit, tx) {
    db.prepare('UPDATE orders SET invoice_id=?,benefit=?,tx=COALESCE(tx,?) WHERE id=?').run(
      ticket,
      benefit,
      tx || null,
      id,
    );
  }
  return {
    campaign,
    plan,
    newOrder,
    order,
    orderList,
    settleOrder,
    close: () => db.close(),
    getGroup,
    getSeats,
    getSeat,
    publish,
    recordPayment,
    checkIn,
    challenge,
    getChallenge,
    takeChallenge,
    addSession,
    getSession,
    listOwn,
    listTickets,
    consent,
    reserveRefund,
    syncRefund,
  };
}

function publicGroup(group, seats, address) {
  return {
    id: group.id,
    name: group.name,
    merchant: group.merchant,
    dueAt: group.due_at,
    admissionsEnd: group.due_at + 86400000,
    seats: seats.map((seat) => {
      const mine = Boolean(seat.payer && seat.payer === address?.toLowerCase());
      const staff = group.merchant.toLowerCase() === address?.toLowerCase();
      const active = !seat.until_ms && !seat.checked_at && Date.now() < group.due_at + 86400000;
      return {
        invoiceId: seat.invoice_id,
        number: seat.seat_number,
        amount: seat.amount,
        paid: Boolean(seat.payer),
        checkedIn: seat.checked_at !== null,
        refunded: !!seat.confirmed,
        refundPending: !!seat.until_ms && !seat.confirmed,
        ...((mine || staff) && {
          payer: seat.payer || undefined,
          checkedAt: seat.checked_at || undefined,
          paymentHash: seat.payment_hash || undefined,
          refundHash: seat.tx || undefined,
        }),
        ...(mine &&
          active &&
          seat.expires > Date.now() && {
            scan: { id: seat.nonce, expires: seat.expires, approved: !!seat.approved },
          }),
        ...(mine ? { mine: true, code: active ? codePrefix + seat.code : undefined } : {}),
      };
    }),
  };
}
module.exports = { openStore, publicGroup };
