# دليل التشغيل والنشر والصيانة — منصة تليجراف مصر × موثق الإماراتية

هذا الدليل مخصص لتشغيل المنصة محليًا وعلى خادم **Windows Server** بشكل مستقل تمامًا عن أي أنظمة قائمة مثل `Telegraph Connect`، دون تعديل قواعد بيانات أو منافذ أو إعدادات IIS أو جدار الحماية تلقائيًا.

---

## 1. المنافذ ومسار البيانات

| الإعداد | القيمة الافتراضية (تطوير محلي) | القيمة المقترحة لـ Windows Server |
|---|---|---|
| المنفذ (`PORT`) | `3000` | `3217` (قابل للتغيير عبر متغير البيئة) |
| عنوان الربط (`HOST`) | `0.0.0.0` (في حاوية المعاينة) | `127.0.0.1` (ربط محلي فقط خلف بوابة HTTPS) |
| مسار البيانات (`DATA_DIR`) | `./data` | `D:\TelegraphMuwthaqData` (مستقل تمامًا) |
| ملف التخزين الذري | `./data/platform-store.json` | `<DATA_DIR>\platform-store.json` |
| مجلد النسخ الاحتياطي | `./data/backups` | `D:\TelegraphMuwthaqBackups` |
| جذر مجلدات الإنتاج (اختياري) | يُضبط من إعدادات وليد | مثل `D:\TelegraphMuwthaqMedia` |

> **تنبيه أمان**: لا تشارك قواعد بيانات أو مجلدات أو منافذ `Telegraph Connect` أو أي خدمة قائمة على السيرفر.

---

## 2. التشغيل المحلي السريع (تطوير واختبار)

1. انسخ ملف البيئة النموذجي دون وضع أي أسرار داخل المستودع:
   ```bash
   cp .env.example .env
   ```
2. ثبّت التبعيات:
   ```bash
   npm install
   ```
3. شغّل جميع الاختبارات الآلية:
   ```bash
   npx tsx --test tests/domain.test.ts tests/api.test.ts firestore.rules.test.ts
   ```
4. ابنِ واجهة الإنتاج وتحقق من الكود:
   ```bash
   npm run build
   npm run lint
   ```
5. شغّل التطبيق محليًا:
   ```bash
   npm run dev
   ```
6. افتح المتصفح على `http://localhost:3000` وأكمل **تهيئة المدير العام الأول (وليد محمد محمد سمره)** لمرة واحدة فقط.

---

## 3. تهيئة الحسابات والدعوات الآمنة (بلا كلمات سر مشتركة)

- يبدأ التطبيق بقاعدة تشغيل **نظيفة تمامًا (صفر بيانات تجريبية)** مع سجل الأشخاص المسمّين بحالة `invited` دون أي كلمة سر مشتركة.
- بعد إنشاء حساب **وليد محمد محمد سمره** محليًا:
  1. ادخل إلى **الحسابات والإعدادات**.
  2. اضغط **توليد دعوة جديدة (Issue Invite)** لكل عضو (محمد فودة، عبد الرحمن شلبي، محمد مسلم، شريف محمد، أحمد محمود، عبدالله، وبقية فريق موثق).
  3. أرسل رمز الدعوة المؤقت (صالح 72 ساعة لمرة واحدة) للشخص المعني ليُفعّل حسابه من شاشة **تفعيل دعوة** ويختار كلمة مروره الخاصة.
  4. يُنصح بتفعيل **المصادقة الثنائية (MFA / TOTP)** لحساب وليد ومفوضي المالية من أعلى صفحة الإعدادات.

---

## 4. التشغيل على Windows Server باستخدام PowerShell

يوفر الملف `scripts/manage-platform.ps1` جميع أوضاع الإدارة المطلوبة دون حذف أي بيانات أو تعديل IIS أو جدار الحماية تلقائيًا:

```powershell
# 1. فحص البيئة وتعارض المنفذ (مثل 3217)
.\scripts\manage-platform.ps1 -Mode check -Port 3217

# 2. تثبيت التبعيات وبناء الواجهة
.\scripts\manage-platform.ps1 -Mode install

# 3. إنشاء نسخة احتياطية قبل أي تحديث
.\scripts\manage-platform.ps1 -Mode backup -DataDir "D:\TelegraphMuwthaqData" -BackupDir "D:\TelegraphMuwthaqBackups"

# 4. تشغيل الخدمة محليًا على 127.0.0.1:3217
.\scripts\manage-platform.ps1 -Mode start -Port 3217 -DataDir "D:\TelegraphMuwthaqData"

# 5. التحقق من صحة التشغيل (/api/health)
.\scripts\manage-platform.ps1 -Mode verify -Port 3217

# 6. إيقاف الخدمة بأمان
.\scripts\manage-platform.ps1 -Mode stop

# 7. استعادة نسخة احتياطية مع فحص بصمة SHA-256
.\scripts\manage-platform.ps1 -Mode restore -DataDir "D:\TelegraphMuwthaqData" -TargetBackup "D:\TelegraphMuwthaqBackups\backup-..."

# 8. التراجع عند فشل التحديث (إيقاف + استعادة أحدث نسخة)
.\scripts\manage-platform.ps1 -Mode rollback -DataDir "D:\TelegraphMuwthaqData" -BackupDir "D:\TelegraphMuwthaqBackups"
```

---

## 5. مقترح بوابة HTTPS للوصول الآمن لفريق موثق من الإمارات

لتمكين فريق موثق في الإمارات من الوصول بأمان مع عزل كامل للشبكة الداخلية:

1. **الخيار المفضل (Cloudflare Tunnel أو Zero Trust Reverse Proxy)**:
   - يُربط التطبيق محليًا فقط على `127.0.0.1:3217` دون فتح أي منفذ وارد في جدار الحماية أو كشف IP الخادم.
   - تمر الطلبات عبر HTTPS مشفر (TLS 1.3) إلى نطاق فرعي مخصص مثل `muwthaq.telegraphegypt.com`.
2. **الخيار البديل (IIS Application Request Routing / Nginx Reverse Proxy)**:
   - إعداد يدوي بواسطة مسؤول السيرفر لموقع HTTPS مستقل بشهادة SSL (مثل Let's Encrypt / Win-ACME) يمرر `/api/*` و`/socket.io/*` و`/` إلى `http://127.0.0.1:3217` مع تفعيل WebSockets.
3. **قواعد عزل إلزامية**:
   - **لا تعرض** مشاركات `SMB` أو قاعدة بيانات `PostgreSQL` أو مسارات نظام الملفات للإنترنت مطلقًا.
   - **لا تفعّل** إرسال البريد `SMTP` إلا بعد ضبط متغير `SMTP_PASS` على الخادم وتفعيل الحساب من لوحة وليد.

---

## 6. تهيئة قاعدة PostgreSQL المستقلة (اختياري للنشر على Windows Server)

تم تضمين ملف التهجير الكامل في `migrations/001_initial_schema.sql`:
```sql
CREATE USER tg_mw_app WITH PASSWORD '<STRONG_PASSWORD>';
CREATE DATABASE tg_mw_platform OWNER tg_mw_app;
```
ثم تنفيذ التهجير:
```bash
psql -U tg_mw_app -d tg_mw_platform -f migrations/001_initial_schema.sql
```
