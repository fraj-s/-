# دليل رفع بوابة واتساب على سيرفر سحابي 24/7

بعد الرفع السحابي ستحصل على رابط **`HTTPS` ثابت** يعمل من **أي جوال وأي شبكة (واي فاي / 4G / 5G)** حتى لو كان الكمبيوتر مغلقاً تماماً.

---

## الخيار الأسهل (Railway — خلال دقيقتين)
1. ارفع محتويات مجلد **`whatsapp_gateway/`** إلى مستودع GitHub خاص (`Private Repository`).
   > **مهم جداً:** لا ترفع مجلد `auth_info/` أو ملف `.env` (موجودان في `.dockerignore`).
2. ادخل إلى `https://railway.app` ← **New Project** ← **Deploy from GitHub repo** ← اختر المستودع.
3. سيقرأ Railway تلقائياً ملف `Dockerfile` و`railway.json` ويبدأ البناء.
4. من إعدادات الخدمة ← **Variables** أضف:
   - `API_KEY` = `كلمة-سر-قوية-خاصة-بك`
   - `AUTH_DIR` = `/data/auth_info`
5. من إعدادات الخدمة ← **Volumes** ← **Add Volume**:
   - Mount Path: `/data`
   - *(هذا يحفظ جلسة QR للأبد حتى لو أعيد تشغيل السيرفر).*
6. من **Networking** ← **Generate Domain** لتحصل على رابط ثابت مثل:
   `https://zahra-wa-production.up.railway.app`
7. افتح هذا الرابط في المتصفح ← امسح رمز **QR Code** من واتساب جوالك (**مرة واحدة فقط**).
8. في التطبيق ← **إعدادات الإشعارات** ← **بوابة واتساب خارجية**:
   - **رابط البوابة:** `https://zahra-wa-production.up.railway.app/send-message`
   - **مفتاح البوابة (`API Key`):** نفس قيمة `API_KEY`
   - **معرّف المجموعة (`Group ID`):** *(اختياري)* انسخه من صفحة البوابة.

---

## الخيار البديل (Render)
نفس الخطوة 1 (GitHub repo)، ثم من `https://render.com` ← **New +** ← **Blueprint** ← اختر المستودع؛ سيقرأ ملف **`render.yaml`** تلقائياً بكل الإعدادات والقرص الدائم (`/data`).

---

## الخيار البديل (أي VPS بنظام Ubuntu مع Docker)
```bash
docker build -t zahra-wa-gateway .
docker run -d --restart unless-stopped \
  -p 3000:3000 \
  -e API_KEY="zahra-secret-2026" \
  -e AUTH_DIR="/data/auth_info" \
  -v wa_auth_data:/data \
  --name zahra-wa-gateway \
  zahra-wa-gateway
```
