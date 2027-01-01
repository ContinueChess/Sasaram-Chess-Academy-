
'use strict';

const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

const DATABASE_URL = process.env.DATABASE_URL;
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_FROM = process.env.EMAIL_FROM || '';

const allowedOrigins = (
  process.env.ALLOWED_ORIGINS || 'https://continuechess.github.io'
).split(',').map(x => x.trim()).filter(Boolean);

const deadline = new Date('2027-01-09T23:00:00+05:30');
const ENTRY_AMOUNT = 50000; // ₹500 in paise
const MAX_ENTRIES = 50;

if (!DATABASE_URL || !RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
  console.error(
    'Missing required environment variables: DATABASE_URL, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET'
  );
  process.exit(1);
}

const db = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.PGSSL === 'disable'
    ? false
    : { rejectUnauthorized: false },
  max: 5,
  connectionTimeoutMillis: 10000
});

app.disable('x-powered-by');

// CORS
app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (!origin || allowedOrigins.includes(origin)) {
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    }

    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Razorpay-Signature'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  } else {
    return res.status(403).json({ error: 'Origin not allowed' });
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  next();
});

// Helpers
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }

  const aa = Buffer.from(a);
  const bb = Buffer.from(b);

  return aa.length === bb.length &&
    crypto.timingSafeEqual(aa, bb);
}

function hmac(value, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(value)
    .digest('hex');
}

function validDateOfBirth(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (Number.isNaN(date.getTime())) return false;

  // Reject impossible dates such as 2027-02-31.
  if (date.toISOString().slice(0, 10) !== value) return false;

  const today = new Date().toISOString().slice(0, 10);
  return value <= today;
}

// Razorpay API request
async function razorpayRequest(path, body) {
  const response = await fetch(
    'https://api.razorpay.com/v1/' + path,
    {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization:
          'Basic ' +
          Buffer.from(
            RAZORPAY_KEY_ID + ':' + RAZORPAY_KEY_SECRET
          ).toString('base64'),
        'Content-Type': 'application/json'
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      'Razorpay request failed: ' +
      (result.error?.description || response.status)
    );
  }

  return result;
}

// Database initialization
async function initDb() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS entries (
      id text PRIMARY KEY,
      name text NOT NULL,
      dob date NOT NULL,
      mobile text NOT NULL,
      email text NOT NULL,
      city text NOT NULL,
      school text NOT NULL,
      fide_id text,
      fide_rating integer,
      order_id text UNIQUE,
      payment_id text UNIQUE,
      status text NOT NULL DEFAULT 'pending',
      email_sent_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await db.query(
    'ALTER TABLE entries ADD COLUMN IF NOT EXISTS email_sent_at timestamptz'
  );

  await db.query(`
    CREATE INDEX IF NOT EXISTS entries_status_created_idx
    ON entries(status, created_at)
  `);
}

// Confirm payment safely and only once
async function confirmPayment(orderId, paymentId) {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Serialize seat allocation and payment confirmation.
    await client.query('SELECT pg_advisory_xact_lock(782001)');

    const entryResult = await client.query(
      'SELECT * FROM entries WHERE order_id=$1 FOR UPDATE',
      [orderId]
    );

    const entry = entryResult.rows[0];

    if (!entry) {
      throw new Error('Registration order not found');
    }

    // A confirmed registration cannot be linked to another payment.
    if (entry.status === 'confirmed') {
      if (entry.payment_id !== paymentId) {
        throw new Error('Payment ID mismatch for confirmed registration');
      }

      await client.query('COMMIT');
      return entry;
    }

    // A payment ID cannot be reused for another registration.
    const duplicate = await client.query(
      'SELECT id FROM entries WHERE payment_id=$1 AND id<>$2',
      [paymentId, entry.id]
    );

    if (duplicate.rowCount > 0) {
      throw new Error('This payment is already linked to another registration');
    }

    const countResult = await client.query(
      "SELECT count(*) FROM entries WHERE status='confirmed'"
    );

    const confirmedCount = Number(countResult.rows[0].count);
    const hasSeat = confirmedCount < MAX_ENTRIES;

    const newStatus = hasSeat ? 'confirmed' : 'review';

    const updatedResult = await client.query(
      `UPDATE entries
       SET payment_id=$1, status=$2
       WHERE id=$3
       RETURNING *`,
      [paymentId, newStatus, entry.id]
    );

    await client.query('COMMIT');

    return updatedResult.rows[0];

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Confirmation email
async function sendRegistrationEmail(entry) {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.warn(
      'Confirmation email not sent: configure RESEND_API_KEY and EMAIL_FROM.'
    );
    return false;
  }

  const claim = await db.query(
    `UPDATE entries
     SET email_sent_at=now()
     WHERE id=$1
       AND status='confirmed'
       AND email_sent_at IS NULL
     RETURNING id`,
    [entry.id]
  );

  if (!claim.rowCount) return false;

  const subject =
    'Registration Confirmed – 1st SCA Open Chess Tournament 2027';

  const textBody =
`Dear ${entry.name},

Your registration for the 1st SCA Open Chess Tournament 2027 has been successfully confirmed.

Registration ID: ${entry.id}
Player Name: ${entry.name}
Tournament Date: 10 January 2027
Venue: Khel Bhawan, Fazalganj, Sasaram
Entry Fee: INR 500
Payment Status: Successful

Thank you for registering with Sasaram Chess Academy.

Regards,
Organising Team
Sasaram Chess Academy`;

  try {
    const response = await fetch(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: EMAIL_FROM,
          to: [entry.email],
          subject,
          text: textBody
        })
      }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        result.message || result.error ||
        `Resend HTTP ${response.status}`
      );
    }

    console.log(
      'Registration confirmation email sent:',
      entry.id
    );

    return true;

  } catch (err) {
    await db.query(
      'UPDATE entries SET email_sent_at=NULL WHERE id=$1',
      [entry.id]
    ).catch(() => {});

    console.error(
      'Confirmation email failed:',
      entry.id,
      err.message
    );

    return false;
  }
}

// Verify payment directly with Razorpay
async function validateCapturedPayment(orderId, paymentId) {
  const payment = await razorpayRequest(
    'payments/' + encodeURIComponent(paymentId)
  );

  if (
    payment.order_id !== orderId ||
    payment.amount !== ENTRY_AMOUNT ||
    payment.currency !== 'INR' ||
    payment.status !== 'captured'
  ) {
    throw new Error('Payment is not captured for this order');
  }

  const entry = await confirmPayment(orderId, paymentId);

  if (entry.status === 'confirmed') {
    await sendRegistrationEmail(entry);
  }

  return entry.status === 'confirmed';
}

// Razorpay webhook - raw body must be used for signature verification.
app.post(
  '/webhook',
  express.raw({ type: 'application/json', limit: '100kb' }),
  async (req, res) => {
    try {
      if (!RAZORPAY_WEBHOOK_SECRET) {
        return res.status(503).send('Webhook secret not configured');
      }

      if (!Buffer.isBuffer(req.body)) {
        return res.status(400).send('Invalid webhook body');
      }

      const signature =
        req.get('x-razorpay-signature') || '';

      const expected = hmac(
        req.body,
        RAZORPAY_WEBHOOK_SECRET
      );

      if (!safeEqual(expected, signature)) {
        return res.sendStatus(401);
      }

      const event = JSON.parse(req.body.toString('utf8'));

      if (event.event === 'payment.captured') {
        const payment = event.payload?.payment?.entity;

        if (payment?.order_id && payment?.id) {
          await validateCapturedPayment(
            payment.order_id,
            payment.id
          );
        }
      }

      return res.sendStatus(200);

    } catch (err) {
      console.error('Webhook processing failed:', err.message);
      return res.sendStatus(500);
    }
  }
);

// JSON parser must come after webhook raw-body route.
app.use(express.json({ limit: '16kb' }));

// Health check
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');

    res.json({
      ok: true,
      database: 'connected'
    });

  } catch (err) {
    res.status(503).json({
      ok: false,
      database: 'unavailable'
    });
  }
});

// Confirmed player list - DOB included
app.get('/players', async (req, res) => {
  try {
    const result = await db.query(`
      SELECT
        name,
        dob,
        city,
        school,
        fide_id,
        fide_rating
      FROM entries
      WHERE status='confirmed'
      ORDER BY created_at ASC, id ASC
    `);

    res.setHeader('Cache-Control', 'no-store');

    res.json({
      players: result.rows,
      limit: MAX_ENTRIES
    });

  } catch (err) {
    console.error('Player list error:', err.message);

    res.status(500).json({
      error: 'Unable to load players'
    });
  }
});

// Create registration and Razorpay order
app.post('/order', async (req, res) => {
  let registrationId = null;

  try {
    if (Date.now() > deadline.getTime()) {
      return res.status(400).json({
        error: 'Registration is closed.'
      });
    }

    const {
      name,
      dob,
      mobile,
      email,
      city,
      school
    } = req.body || {};

    let {
      fide_id,
      fide_rating
    } = req.body || {};

    fide_id =
      fide_id == null || fide_id === ''
        ? null
        : String(fide_id).trim();

    fide_rating =
      fide_rating == null || fide_rating === ''
        ? null
        : Number(fide_rating);

    const requiredText = [name, city, school];

    if (
      requiredText.some(
        value =>
          typeof value !== 'string' ||
          !value.trim() ||
          value.trim().length > 120
      ) ||
      typeof mobile !== 'string' ||
      !/^\d{10}$/.test(mobile) ||
      typeof email !== 'string' ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !validDateOfBirth(dob)
    ) {
      return res.status(400).json({
        error: 'Please check all required registration details.'
      });
    }

    if (
      fide_id !== null &&
      !/^\d{1,12}$/.test(fide_id)
    ) {
      return res.status(400).json({
        error: 'Please check the FIDE ID.'
      });
    }

    if (
      fide_rating !== null &&
      (
        !Number.isInteger(fide_rating) ||
        fide_rating < 1 ||
        fide_rating > 4000
      )
    ) {
      return res.status(400).json({
        error: 'Please check the FIDE rating.'
      });
    }

    const confirmed = Number(
      (
        await db.query(
          "SELECT count(*) FROM entries WHERE status='confirmed'"
        )
      ).rows[0].count
    );

    if (confirmed >= MAX_ENTRIES) {
      return res.status(409).json({
        error: 'All 50 confirmed seats are filled.'
      });
    }

    registrationId = crypto.randomUUID();

    await db.query(
      `INSERT INTO entries
       (id,name,dob,mobile,email,city,school,fide_id,fide_rating)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        registrationId,
        name.trim(),
        dob,
        mobile,
        email.trim(),
        city.trim(),
        school.trim(),
        fide_id,
        fide_rating
      ]
    );

    const order = await razorpayRequest(
      'orders',
      {
        amount: ENTRY_AMOUNT,
        currency: 'INR',
        receipt: registrationId
      }
    );

    await db.query(
      'UPDATE entries SET order_id=$1 WHERE id=$2',
      [order.id, registrationId]
    );

    res.json({
      order_id: order.id,
      key: RAZORPAY_KEY_ID,
      amount: ENTRY_AMOUNT,
      registration_id: registrationId
    });

  } catch (err) {
    console.error('Order creation failed:', err.message);

    // Remove an unused pending registration if order creation failed.
    if (registrationId) {
      await db.query(
        `DELETE FROM entries
         WHERE id=$1 AND order_id IS NULL AND status='pending'`,
        [registrationId]
      ).catch(() => {});
    }

    res.status(500).json({
      error: 'Unable to start payment. Please try again later.'
    });
  }
});

// Verify Razorpay checkout payment
app.post('/verify', async (req, res) => {
  try {
    const {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature
    } = req.body || {};

    if (
      typeof orderId !== 'string' ||
      typeof paymentId !== 'string' ||
      typeof signature !== 'string' ||
      !/^order_[A-Za-z0-9]+$/.test(orderId) ||
      !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
      !safeEqual(
        hmac(
          orderId + '|' + paymentId,
          RAZORPAY_KEY_SECRET
        ),
        signature
      )
    ) {
      return res.status(400).json({
        confirmed: false,
        error: 'Invalid payment signature.'
      });
    }

    const confirmed = await validateCapturedPayment(
      orderId,
      paymentId
    );

    return res.json({
      confirmed,
      message: confirmed
        ? 'Registration confirmed successfully.'
        : 'Payment received, but all seats are filled. Please contact the organiser for assistance.'
    });

  } catch (err) {
    console.error(
      'Payment verification pending:',
      err.message
    );

    return res.status(202).json({
      confirmed: false,
      message:
        'Payment verification is pending. Please contact the organiser with your payment ID.'
    });
  }
});

// 404
app.use((req, res) => {
  res.status(404).json({
    error: 'Endpoint not found'
  });
});

// Start server
initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(
        'SCA tournament API listening on port ' + PORT
      );
    });
  })
  .catch(err => {
    console.error(
      'Database initialization failed:',
      err.message
    );
    process.exit(1);
  });
