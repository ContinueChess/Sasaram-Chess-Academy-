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

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM;

const allowedOrigins = (
  process.env.ALLOWED_ORIGINS ||
  'https://continuechess.github.io'
).split(',').map(x => x.trim()).filter(Boolean);

const deadline = new Date('2027-01-09T23:00:00+05:30');
const ENTRY_AMOUNT = 50000;
const MAX_ENTRIES = 50;

if (!DATABASE_URL || !RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
  console.error(
    'Missing required environment variables: DATABASE_URL, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET'
  );
  process.exit(1);
}

if (!RESEND_API_KEY || !EMAIL_FROM) {
  console.warn(
    'Email service is not configured. Confirmation emails will not be sent.'
  );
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

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (!origin || allowedOrigins.includes(origin)) {
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Razorpay-Signature'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  } else {
    return res.status(403).json({ error: 'Origin not allowed' });
  }

  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function hmac(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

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

// Send confirmation email using Resend
async function sendConfirmationEmail(entry) {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.warn('Email skipped: Resend is not configured.');
    return false;
  }

  const safeName = String(entry.name)
    .replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[ch]);

  const registrationId = String(entry.id);

  const emailBody = `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222">
      <h2>Registration Confirmed!</h2>

      <p>Dear ${safeName},</p>

      <p>
        Congratulations! Your registration for the
        <strong>1st SCA Open Chess Tournament 2027</strong>
        has been successfully confirmed.
      </p>

      <h3>Registration Details</h3>

      <p><strong>Player Name:</strong> ${safeName}</p>
      <p><strong>Registration ID:</strong> ${registrationId}</p>
      <p><strong>Tournament Date:</strong> 10 January 2027</p>
      <p><strong>Entry Fee:</strong> ₹500</p>
      <p><strong>Payment Status:</strong> Successful</p>

      <p>
        Thank you for registering with Sasaram Chess Academy.
        We look forward to welcoming you to the tournament!
      </p>

      <p>
        Regards,<br>
        <strong>Organising Team</strong><br>
        Sasaram Chess Academy
      </p>
    </div>
  `;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [entry.email],
      subject: 'Registration Confirmed - 1st SCA Open Chess Tournament 2027',
      html: emailBody
    })
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      'Resend email failed: ' +
      (result.message || result.error || response.status)
    );
  }

  console.log('Confirmation email accepted by Resend:', result.id);
  return true;
}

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
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS entries_status_created_idx
    ON entries(status, created_at)
  `);

  // Track whether confirmation email was successfully sent
  await db.query(`
    ALTER TABLE entries
    ADD COLUMN IF NOT EXISTS email_sent_at timestamptz
  `);
}

async function confirmPayment(orderId, paymentId) {
  const client = await db.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(782001)');

    const entry = (
      await client.query(
        'SELECT * FROM entries WHERE order_id=$1 FOR UPDATE',
        [orderId]
      )
    ).rows[0];

    if (!entry) throw new Error('Registration order not found');

    if (entry.status === 'confirmed') {
      await client.query('COMMIT');
      return true;
    }

    const count = Number(
      (
        await client.query(
          "SELECT count(*) FROM entries WHERE status='confirmed'"
        )
      ).rows[0].count
    );

    const hasSeat = count < MAX_ENTRIES;

    await client.query(
      'UPDATE entries SET payment_id=$1,status=$2 WHERE id=$3',
      [paymentId, hasSeat ? 'confirmed' : 'review', entry.id]
    );

    await client.query('COMMIT');
    return hasSeat;

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function sendEmailForOrder(orderId) {
  if (!RESEND_API_KEY || !EMAIL_FROM) return;

  const entry = (
    await db.query(
      `SELECT * FROM entries
       WHERE order_id=$1 AND status='confirmed'`,
      [orderId]
    )
  ).rows[0];

  if (!entry || entry.email_sent_at) return;

  try {
    const sent = await sendConfirmationEmail(entry);

    if (sent) {
      await db.query(
        `UPDATE entries
         SET email_sent_at=now()
         WHERE id=$1 AND email_sent_at IS NULL`,
        [entry.id]
      );
    }
  } catch (err) {
    console.error('Confirmation email error:', err.message);
  }
}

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

  const confirmed = await confirmPayment(orderId, paymentId);

  if (confirmed) {
    await sendEmailForOrder(orderId);
  }

  return confirmed;
}

// Razorpay webhook: raw body required for signature verification
app.post(
  '/webhook',
  express.raw({ type: 'application/json', limit: '100kb' }),
  async (req, res) => {
    try {
      if (!RAZORPAY_WEBHOOK_SECRET) {
        return res.status(503).send('Webhook secret not configured');
      }

      const signature = req.get('x-razorpay-signature') || '';

      if (
        !safeEqual(
          hmac(req.body, RAZORPAY_WEBHOOK_SECRET),
          signature
        )
      ) {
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

app.use(express.json({ limit: '16kb' }));

app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true, database: 'connected' });
  } catch (err) {
    res.status(503).json({
      ok: false,
      database: 'unavailable'
    });
  }
});

app.get('/players', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT name,city,school,fide_id,fide_rating
       FROM entries
       WHERE status='confirmed'
       ORDER BY created_at ASC,id ASC`
    );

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

app.post('/order', async (req, res) => {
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

    let { fide_id, fide_rating } = req.body || {};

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
        v =>
          typeof v !== 'string' ||
          !v.trim() ||
          v.trim().length > 120
      ) ||
      typeof mobile !== 'string' ||
      !/^\d{10}$/.test(mobile) ||
      typeof email !== 'string' ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof dob !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dob) ||
      Number.isNaN(Date.parse(dob)) ||
      new Date(dob) > new Date()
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

    const registrationId = crypto.randomUUID();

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

    const order = await razorpayRequest('orders', {
      amount: ENTRY_AMOUNT,
      currency: 'INR',
      receipt: registrationId
    });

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

    res.status(500).json({
      error: 'Unable to start payment. Please try again later.'
    });
  }
});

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
    console.error('Payment verification pending:', err.message);

    return res.status(202).json({
      confirmed: false,
      message:
        'Payment verification is pending. Please contact the organiser with your payment ID.'
    });
  }
});

app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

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
