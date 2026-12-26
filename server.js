'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const pino = require('pino');
const QRCode = require('qrcode');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');

// تحميل متغيرات .env البسيط إن وُجد بدون مكتبات إضافية
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

const PORT = parseInt(process.env.PORT || '3000', 10);
const API_KEY = (process.env.API_KEY || '').trim();
const AUTH_DIR = process.env.AUTH_DIR
  ? path.resolve(process.env.AUTH_DIR)
  : path.join(__dirname, 'auth_info');

if (!fs.existsSync(AUTH_DIR)) {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
}

// منع توقف السيرفر بسبب أي خطأ غير معالج من مكتبة واتساب بالخلفية
process.on('unhandledRejection', (reason) => {
  console.warn('⚠️ Unhandled rejection:', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.warn('⚠️ Uncaught exception:', err?.message || err);
});

let sock = null;
let connectionState = 'starting'; // starting | qr | connecting | open | closed
let latestQrDataUrl = null;
let connectedPhone = null;
let reconnectTimer = null;

function formatJid(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  // معرّف مجموعة واتساب (ينتهي بـ @g.us) أو JID جاهز
  if (value.includes('@g.us') || value.includes('@s.whatsapp.net')) {
    return value;
  }
  let cleaned = value.replace(/[\s\-\(\)\+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('00')) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.startsWith('0')) {
    cleaned = '967' + cleaned.slice(1);
  } else if (/^7\d{8}$/.test(cleaned)) {
    cleaned = '967' + cleaned;
  }
  if (!/^\d{7,15}$/.test(cleaned)) return '';
  return `${cleaned}@s.whatsapp.net`;
}

function checkApiKey(req, res, next) {
  if (!API_KEY) return next();
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const headerKey = (req.headers.apikey || req.headers['x-api-key'] || '').toString().trim();
  const queryKey = (req.query.api_key || req.query.apikey || '').toString().trim();
  if (bearer === API_KEY || headerKey === API_KEY || queryKey === API_KEY) {
    return next();
  }
  return res.status(401).json({ ok: false, error: 'مفتاح API غير صحيح (Unauthorized)' });
}

async function startWhatsApp() {
  try {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    connectionState = 'connecting';
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch (_) {
      version = undefined;
    }

    sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      browser: ['Zahra Accounting System', 'Chrome', '1.0.0'],
      markOnlineOnConnect: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        connectionState = 'qr';
        connectedPhone = null;
        try {
          latestQrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
        } catch (err) {
          console.error('QR generation error:', err);
        }
        console.log('📱 امسح رمز QR من المتصفح أو الطرفية لربط واتساب');
      }

      if (connection === 'open') {
        connectionState = 'open';
        latestQrDataUrl = null;
        connectedPhone = (sock.user?.id || '').split(':')[0] || null;
        console.log(`✅ تم الاتصال بواتساب بنجاح! الرقم: ${connectedPhone || 'غير معروف'}`);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        connectionState = 'closed';
        connectedPhone = null;
        console.log(`⚠️ تم قطع الاتصال (كود: ${statusCode || 'unknown'})`);

        if (isLoggedOut) {
          console.log('🔒 تم تسجيل الخروج من الجوال — جاري مسح الجلسة وإظهار QR جديد...');
          try {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          } catch (_) {}
        }

        reconnectTimer = setTimeout(startWhatsApp, isLoggedOut ? 1500 : 4000);
      }
    });
  } catch (err) {
    console.error('خطأ في تشغيل واتساب:', err);
    reconnectTimer = setTimeout(startWhatsApp, 5000);
  }
}

const app = express();
app.use(express.json({ limit: '20mb' }));

// لوحة تحكم ويب عربية لمتابعة الحالة ومسح QR وجلب معرّفات المجموعات
app.get('/', async (_req, res) => {
  const statusMap = {
    open: { text: 'متصل وجاهز للإرسال ✅', color: '#0f766e', bg: '#ccfbf1' },
    qr: { text: 'بانتظار مسح رمز QR من واتساب الجوال 📱', color: '#b45309', bg: '#fef3c7' },
    connecting: { text: 'جاري الاتصال بواتساب... ⏳', color: '#1d4ed8', bg: '#dbeafe' },
    closed: { text: 'الاتصال منقطع — جاري إعادة المحاولة...', color: '#b91c1c', bg: '#fee2e2' },
    starting: { text: 'جاري تشغيل الخدمة...', color: '#475569', bg: '#f1f5f9' },
  };
  const s = statusMap[connectionState] || statusMap.starting;

  let groupsHtml = '';
  if (connectionState === 'open' && sock) {
    try {
      const groups = await sock.groupFetchAllParticipating();
      const list = Object.values(groups || {});
      if (list.length > 0) {
        groupsHtml = `
          <div class="card">
            <h3>المجموعات المتاحة (Group ID)</h3>
            <p class="muted">انسخ معرّف المجموعة وضعه في إعدادات الإشعارات داخل التطبيق ليصل الإشعار للمجموعة تلقائياً:</p>
            <table>
              <thead><tr><th>اسم المجموعة</th><th>Group ID</th><th>نسخ</th></tr></thead>
              <tbody>
                ${list.map((g) => `
                  <tr>
                    <td>${String(g.subject || '').replace(/</g, '&lt;')}</td>
                    <td dir="ltr" class="mono">${g.id}</td>
                    <td><button onclick="navigator.clipboard.writeText('${g.id}');this.innerText='تم ✓';">نسخ</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>`;
      } else {
        groupsHtml = `<div class="card"><p class="muted">لا توجد مجموعات حالياً في هذا الرقم.</p></div>`;
      }
    } catch (_) {
      groupsHtml = `<div class="card"><p class="muted">تعذر جلب المجموعات حالياً، حدّث الصفحة بعد لحظات.</p></div>`;
    }
  }

  res.send(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  ${connectionState !== 'open' ? '<meta http-equiv="refresh" content="5" />' : ''}
  <title>بوابة واتساب - نظام الزهرة</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, sans-serif; background: #f8fafc; margin: 0; padding: 24px; color: #0f172a; }
    .wrap { max-width: 760px; margin: 0 auto; }
    .card { background: #fff; border-radius: 16px; padding: 20px; margin-bottom: 16px; box-shadow: 0 2px 10px rgba(0,0,0,0.06); }
    .badge { display: inline-block; padding: 8px 14px; border-radius: 999px; font-weight: 700; background: ${s.bg}; color: ${s.color}; }
    .qr { display: block; margin: 16px auto; border: 2px solid #e2e8f0; border-radius: 12px; padding: 8px; background: #fff; }
    .muted { color: #64748b; font-size: 13px; }
    .mono { font-family: Consolas, monospace; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 10px 8px; text-align: right; }
    button { background: #0f766e; color: #fff; border: 0; padding: 6px 12px; border-radius: 8px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h2 style="margin-top:0">بوابة واتساب الخاصة — نظام الزهرة</h2>
      <div class="badge">${s.text}</div>
      ${connectedPhone ? `<p>الرقم المتصل: <strong dir="ltr">+${connectedPhone}</strong></p>` : ''}
      ${latestQrDataUrl ? `<p class="muted">افتح واتساب في جوالك ← الأجهزة المرتبطة ← ربط جهاز ← امسح الرمز التالي:</p><img class="qr" src="${latestQrDataUrl}" alt="QR Code" />` : ''}
      <p class="muted">رابط الإرسال الذي تضعه في التطبيق: <span class="mono" dir="ltr">http://&lt;IP-OR-DOMAIN&gt;:${PORT}/send-message</span></p>
      <p class="muted">حماية API Key: ${API_KEY ? 'مفعّلة 🔒' : 'غير مفعّلة (يُفضّل ضبط API_KEY في ملف .env)'}</p>
    </div>
    ${groupsHtml}
  </div>
</body>
</html>`);
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, state: connectionState, uptime: process.uptime() });
});

app.get('/status', checkApiKey, (_req, res) => {
  res.json({
    ok: true,
    state: connectionState,
    phone: connectedPhone,
  });
});

app.get('/groups', checkApiKey, async (_req, res) => {
  if (connectionState !== 'open' || !sock) {
    return res.status(503).json({ ok: false, error: 'واتساب غير متصل حالياً.' });
  }
  try {
    const groups = await sock.groupFetchAllParticipating();
    const list = Object.values(groups || {}).map((g) => ({
      id: g.id,
      subject: g.subject,
      participantsCount: Array.isArray(g.participants) ? g.participants.length : 0,
    }));
    res.json({ ok: true, groups: list });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

// نقطة الإرسال المتوافقة تماماً مع تطبيق Flutter
app.post('/send-message', checkApiKey, async (req, res) => {
  if (connectionState !== 'open' || !sock) {
    return res.status(503).json({
      ok: false,
      error: 'بوابة واتساب غير متصلة حالياً. افتح لوحة البوابة وامسح رمز QR.',
    });
  }

  try {
    const rawTarget = req.body.to || req.body.phone || req.body.number || '';
    const message = String(req.body.message || req.body.text || '').trim();
    const imageBase64 = String(req.body.image_base64 || '').trim();
    const imageMime = String(req.body.image_mime || 'image/png').trim();
    let jid = formatJid(rawTarget);

    if (!jid) {
      return res.status(400).json({ ok: false, error: 'رقم الهاتف أو معرّف المجموعة غير صالح.' });
    }

    // حل المعرّف الرسمي (JID) للأرقام الفردية لتفادي خطأ bad-request (بما في ذلك الرسالة للنفس أو الصيغ الحديثة)
    if (jid.endsWith('@s.whatsapp.net')) {
      const targetDigits = jid.split('@')[0];
      const ownDigits = (sock.user?.id || '').split(':')[0].split('@')[0];
      if (ownDigits && targetDigits === ownDigits) {
        jid = jidNormalizedUser(sock.user.id);
      } else {
        try {
          const check = await sock.onWhatsApp(targetDigits);
          if (Array.isArray(check) && check.length > 0 && check[0]?.exists && check[0]?.jid) {
            jid = check[0].jid;
          }
        } catch (checkErr) {
          console.warn('onWhatsApp check warning:', checkErr?.message || checkErr);
        }
      }
    }

    let sent;
    if (imageBase64) {
      const cleanedB64 = imageBase64.includes(',') ? imageBase64.split(',').pop() : imageBase64;
      const imageBuffer = Buffer.from(cleanedB64, 'base64');
      sent = await sock.sendMessage(jid, {
        image: imageBuffer,
        mimetype: imageMime,
        caption: message || undefined,
      });
    } else if (message) {
      sent = await sock.sendMessage(jid, { text: message });
    } else {
      return res.status(400).json({ ok: false, error: 'الرسالة أو الصورة فارغة.' });
    }

    return res.json({
      ok: true,
      to: jid,
      message_id: sent?.key?.id || null,
      sent_with_image: Boolean(imageBase64),
    });
  } catch (err) {
    console.error('Send error:', err);
    return res.status(500).json({
      ok: false,
      error: String(err?.message || err),
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 بوابة واتساب تعمل الآن على: http://localhost:${PORT}`);
  startWhatsApp();
});
