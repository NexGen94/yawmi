# خريطة التهديدات في «يومي»

> مرجع داخلي، 2026-12-13، على `main` عند `1d71efe`. كل صف ادعاء له رقم ودليل.
> حرف STRIDE: S انتحال، T عبث، R إنكار، I كشف معلومات، D تعطيل الخدمة، E رفع صلاحية.
> الخطر الباقي: عالٍ أو متوسط أو منخفض، بتقدير هذه الوثيقة بعد الضوابط الحالية.
> ما لم يُتحقق منه يحمل الوسم [غير متحقق]، وتجده في «أسئلة مفتوحة» في `README.ar.md`.

## 1. نقاط الدخول وحدود الثقة

```mermaid
flowchart LR
  subgraph net["الإنترنت (غير موثوق)"]
    browser["المتصفح (PWA)"]
    device["أجهزة iPhone وWatch"]
    anon["أي عميل مجهول"]
  end
  subgraph ops["المشغّل والمالك"]
    admin["yawmi-admin: أكواد الإقران وتوكن الخدمة"]
    svc["عميل بتوكن الخدمة"]
  end
  subgraph edge["حد الوكيل: Traefik + TLS"]
    traefik["Traefik: TLS وHSTS وحد معدل وحد جسم"]
  end
  subgraph host["الخادم المشترك"]
    web["nginx: الويب الثابت + CSP"]
    api["الواجهة /v1 (FastAPI)"]
    db[("Postgres: مخطط yawmi + RLS")]
    backup["حاوية النسخ (age)"]
    secrets[("volume yawmi_secrets")]
  end
  subgraph third["أطراف ثالثة"]
    supa["Supabase (الدخول)"]
    ai["مزوّدو الذكاء"]
    push["خدمات الإشعارات"]
    offsite["تخزين النسخ خارج الخادم"]
  end
  subgraph ci["سلسلة البناء"]
    gh["GitHub Actions + GHCR"]
  end
  browser --> traefik
  device --> traefik
  anon --> traefik
  traefik --> web
  traefik --> api
  traefik -- "POST /v1/devices/pair و/v1/auth/pair" --> api
  svc --> traefik
  admin --> db
  browser -. "رابط بالبريد / PKCE" .-> supa
  api -. "JWKS" .-> supa
  api --> db
  secrets --> api
  api --> ai
  api --> push
  db --> backup
  backup --> offsite
  gh -. "صور موسومة" .-> host
```

## 2. التهديدات بحسب نقطة الدخول

| # | نقطة الدخول | التهديد (STRIDE) | الضابط الحالي والدليل | الخطر الباقي | ما عالجه |
|---|---|---|---|---|---|
| T-01 | الويب (nginx) | I/T: حقن نص أو تأطير الصفحة | CSP `default-src 'self'` و`frame-ancestors 'none'` في كل `location` (`web/security-headers.conf:3`، `web/tests/nginx.test.ts`) | منخفض | — |
| T-02 | الويب | I: خلط بيانات شخصين على متصفح واحد | نطاق لكل شخص في التخزين المحلي، ورد متأخر لا يُكتب لغيره (PR #97، PR #115) | منخفض | F28 وF29 وF32 وF33 وF34 وF37 |
| T-03 | الويب والواجهة | I: تنزيل النقل إلى HTTP | HSTS سنة على كل موجّه (`deploy/compose/yawmi-api.hostinger-regexp.yml:68-69`). تحويل HTTP إلى HTTPS في الوكيل المشترك [غير متحقق] | متوسط حتى يُفحص الرد الفعلي | — |
| T-04 | الواجهة `/v1` | D: جسم ضخم يُسقط الحاوية | حد الجسم قبل القراءة، وميزانية للأجسام الكبيرة، وحد الوكيل (`api/yawmi/limits.py:27-64`، PR #95). قياس SEC-1 للجسم الأقصى كان بحد أكبر من حد اليوم [غير متحقق] | متوسط | F1 وF39 وF42 |
| T-05 | الواجهة `/v1` | D: مستخدم واحد يحتكر العملية الوحيدة | سقوف الصفوف، وصفحات محدودة، وحصة أحداث، وتجميع خارج حلقة الأحداث (`api/yawmi/limits.py:126-175`، PR #110، PR #112) | متوسط: العملية واحدة والحدود في الذاكرة | F3 وF4 وF6 إلى F27 وF30 وF31 وF35 وF38 |
| T-06 | الواجهة `/v1` | D: إغراق بالطلبات | Traefik 60 في الدقيقة، والخادم 120 لكل عنوان ولكل مستخدم (`api/yawmi/limits.py:182-184`) | منخفض | — |
| T-07 | الواجهة `/v1` | E/I: قراءة بيانات مستخدم آخر أو الكتابة فيها | RLS على كل جدول مملوك، وجولة عزل على كل مسار (`api/db/migrations/0005_accounts_tenancy.sql:367-369`، `api/tests/test_tenant_isolation.py::test_a_read_shows_nothing_of_another_user`) | منخفض | PR #73، PR #78 |
| T-08 | الواجهة `/v1` | I: كشف تفاصيل في الأخطاء والسجلات | لا صفحات توثيق، والخطأ لا يعيد المدخل، والسجل بلا أجسام (`api/yawmi/main.py:203-207`، `api/yawmi/main.py:304-306`) | منخفض | — |
| T-09 | الإقران | S: تخمين كود الإقران | 8 أرقام، 10 دقائق، 20 خطأ لكل عنوان، وسقف عام 200 (`api/yawmi/admin.py:115`، `api/yawmi/limits.py:70-82`) | منخفض | F2، PR #111 |
| T-10 | الإقران | D: إيقاف الإقران للجميع بالسقف العام | لا شيء غير حد الوكيل: من يملك 10 عناوين يوقفه ما دام يرسل (`api/yawmi/limits.py:75-79`) | متوسط | ثمن مقبول في SEC-8 |
| T-11 | الجلسة والتجديد | S: سرقة رمز التجديد | كوكي HttpOnly وStrict محصور، والتدوير في كل تجديد (`api/yawmi/auth/session.py:5`، `api/yawmi/auth/pg_store.py:56-60`). لا كشف لإعادة الاستعمال | متوسط | — |
| T-12 | الجلسة | S: رمز صالح بعد إبطال الجهاز | فحص الجهاز في كل طلب (`api/yawmi/auth/tenant.py:29-36`) | منخفض | — |
| T-13 | الدخول (Supabase) | S: توكن مزوّر أو تبديل خوارزمية | JWKS بـES256/RS256، وجمهور ومُصدر مفحوصان، والمجهول مرفوض (`api/yawmi/auth/supabase.py:26`، `api/yawmi/auth/supabase.py:236-247`) | منخفض | — |
| T-14 | الدخول | D/S: إغراق رسائل الدخول أو حسابات آلية | سقف بريد 30 في الساعة، والتسجيل مغلق، وCAPTCHA جاهز ومطفأ (`deploy/auth/supabase-auth.toml:37`، `deploy/auth/supabase-auth.toml:42`، `api/yawmi/settings.py:58`) | متوسط عند فتح التسجيل | — |
| T-15 | الدخول | S: حساب محذوف يعود فارغاً برمز Supabase قديم | قبول معلوم (`deploy/RUNBOOK.md:879`) | منخفض | — |
| T-16 | توكن الخدمة | E: توكن مسروق بصلاحية واسعة | يُصدره المالك وحده، ويُفحص صفه في كل طلب، ولا يبلغ مسارات المستخدم (403)، ولا يُبطل إلا أجهزة المالك (`deploy/RUNBOOK.md:17`، `api/tests/test_revoke_owner_scope.py::test_the_owner_cannot_revoke_another_users_device_on_postgres`) | منخفض | PR #114 |
| T-17 | توكن الخدمة | I: يقبله مساران بلا حصر النوع | `GET /v1/me` و`GET /v1/push/vapid-public-key` (`api/yawmi/routes/account.py:187-190`). السلوك غير مختبَر [غير متحقق] | منخفض | — |
| T-18 | الإشعارات (خروج) | T/I: عنوان اشتراك يوجّه الخادم إلى مضيف داخلي | قائمة خدمات مسموحة، وhttps فقط، وحد 2048 (`api/yawmi/push/hosts.py:22-27`، `api/yawmi/routes/push.py:49`) | منخفض | — |
| T-19 | الإشعارات | T: حذف اشتراك مستخدم آخر | الترحيل 0016 والاختبار (`api/tests/test_push.py::test_the_subscribe_route_refuses_the_endpoint_of_another_user`) | منخفض | F36، PR #96 |
| T-20 | مزوّدو الذكاء (خروج) | I: إرسال بيانات بلا موافقة أو خارج حمولة المستخدم | موافقة لكل مزوّد، و`source_id` من مصادر الطلب فقط، والعينات الصحية الخام لا تذهب إلا إلى Anthropic (`api/yawmi/ai/service.py:4-10`) | متوسط: النقل خارج المنطقة بلا أساس قانوني مكتوب | — |
| T-21 | مزوّدو الذكاء | D: استنزاف الكلفة | حصة لكل مستخدم، وسقف عام، ومفتاح إيقاف (`api/yawmi/limits.py:99-123`، `api/yawmi/settings.py:80-81`) | منخفض. العدّاد العام يبدأ من الصفر عند إعادة التشغيل | F5، PR #98، PR #108 |
| T-22 | الأسرار | I: تسرّب سر من ملف أو سجل | الأسرار في volume للقراءة فقط وبيئة الحاوية، وفحص اسم المالك في CI (`deploy/compose/yawmi-api.hostinger-regexp.yml:47`، `api/yawmi/settings.py:1-6`) | منخفض. لا فحص أسرار آلي (مثل gitleaks) في CI | — |
| T-23 | النسخ الاحتياطية | I: قراءة نسخة مسروقة | تشفير `age`، والمفتاح الخاص عند المالك (`deploy/backup/backup.sh:83-85`، `deploy/RUNBOOK.md:754`) | منخفض | — |
| T-24 | النسخ الاحتياطية | E: حاوية النسخ تحمل كلمة مرور المدير | سؤال مفتوح بلا قرار (`deploy/RUNBOOK.md:798`) | متوسط | — |
| T-25 | النسخ الاحتياطية | D: نسخ لا تُسترجع | فحص استرجاع قبل التشفير، وخطوة اختبار كل 3 أشهر، وبروفة W19 (`deploy/backup/backup.sh:12-17`، `deploy/RUNBOOK.md:752`). تنفيذ الاختبار الدوري [غير متحقق]، وRTO غير مقاس (`deploy/RUNBOOK.md:794`) | متوسط | — |
| T-26 | CI والصور | T: اعتمادية خبيثة أو قديمة | ملفات قفل، وأفعال مثبّتة ببصمة (`.github/workflows/owner-name-guard.yml:24-28`). لا Dependabot ولا فحص اعتماديات | متوسط | — |
| T-27 | التشغيل | R: لا أثر لمن فعل ماذا | سطر وصول لكل طلب بمعرّف طلب، وإنذارات نوع ووقت (`api/yawmi/main.py:163-170`، `deploy/RUNBOOK.md:804`). لا سجل تدقيق لأفعال المشغّل: `api/yawmi/admin.py` لا يكتب أي سطر سجل. ولا أداة تتبّع أخطاء (`deploy/RUNBOOK.md:824`) | متوسط | — |

## 3. اختُبر قبل الإطلاق

| # | ما جرى | النتيجة والدليل |
|---|---|---|
| T-28 | فحص Claude Security الكامل (38 نتيجة، F1 إلى F38) | جرى مرة واحدة في 2026-12-02 على `a6e75e9` (PR #88)، أي قبل إصلاحات SEC. التقرير خارج المستودع. لم يُعثر على فحص ثانٍ في مجلد المرجع، ولا يُستبعد فحص في مكان آخر [غير متحقق] |
| T-29 | إصلاح نتائج الفحص | كل النتائج الـ38 لها مهمة: SEC-1 (F1 وF2)، SEC-2 (12 نتيجة)، SEC-3 (16 نتيجة)، SEC-4 (F36)، SEC-5 (6 نتائج)، SEC-6 (F5). PRs: #95، #110، #112، #96، #97، #98 |
| T-30 | نتائج خارج F1 إلى F38 | تقارير SEC تذكر F39 وF42 وF46، ولا مصدر لها في تقرير الفحص [غير متحقق]. و`F-079` في تعليق compose ترقيم آخر |
| T-31 | Strix في CI | يفحص الشيفرة فقط. في كل التشغيلات المسجّلة (99 تشغيلاً حتى 2026-12-12) تُخطّيت خطوة الفحص: «Strix skipped: secrets not configured»، فلم يفحص Strix شيئاً قط (سجل GitHub Actions لسير العمل `strix`) (`.github/workflows/strix.yml:69-78`، `docs/ci-strix.md:18`) |
| T-32 | اختبارات الخادم والويب في CI | `api-tests.yml` و`web-tests.yml` و`e2e.yml` و`swift-tests.yml` تعمل على PR يمس مساراتها فقط، وعلى `main` بعد الدمج (`.github/workflows/api-tests.yml:3-15`، `.github/workflows/e2e.yml:3-14`) |
| T-33 | جولة العزل بين المستخدمين | كل مسار مصنّف، وقراءة غيرك وكتابته مفحوصتان على الذاكرة وPostgres (`api/tests/test_tenant_isolation.py::test_every_route_is_classified_exactly_once`) |
| T-34 | بروفة النشر W19 على نسخة مستعادة من الإنتاج | مسجّلة في `deploy/RUNBOOK.md:881` |
| T-35 | ما لم يجرِ | لا اختبار اختراق على نسخة منشورة، ولا فحص للترويسات كما يرسلها الخادم، ولا فحص اعتماديات، ولا فحص أسرار آلي، ولا فحص Strix فعلي |
