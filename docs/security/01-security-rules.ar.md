# القواعد الأمنية في «يومي»: ما يُقبل وما يُرفض وما يبقى سراً

> مرجع داخلي، 2026-12-13، على `main` عند `1d71efe`. كل صف ادعاء له رقم ودليل.
> الدليل `path:line` في المستودع، أو اسم اختبار بصيغة `path::name`، أو رقم PR، أو معرّف نتيجة فحص (F-id).
> ما لم يُتحقق منه يحمل الوسم [غير متحقق]، وتجده في «أسئلة مفتوحة» في `README.ar.md`.

## 1. التحقق من المدخلات

### 1.1 قواعد عامة

| # | القاعدة | الدليل |
|---|---|---|
| S-01 | كل المسارات تحت `/v1`، ولا صفحات توثيق مفتوحة (`/docs` و`/redoc` و`/openapi.json` مطفأة) | `api/yawmi/main.py:304-306` |
| S-02 | حجم الجسم يُقرر قبل قراءته: 8 KiB لطلب بلا توكن موقّع منا، و128 KiB لمن دخل، وحد أكبر لدفعة الأحداث من جهاز مستخدم فقط | `api/yawmi/limits.py:27`، `api/yawmi/limits.py:31`، `api/yawmi/limits.py:48`، `api/tests/test_body_limit.py::test_t1_an_anonymous_body_over_the_cap_is_refused_before_the_route_runs`، PR #95 (F1) |
| S-03 | توكن شكله صحيح ولم نوقّعه يأخذ حد المجهول | `api/tests/test_body_limit.py::test_t4b_a_well_formed_token_we_did_not_sign_gets_the_anonymous_cap` |
| S-04 | توكن الخدمة لا يأخذ حد دفعة الأحداث | `api/tests/test_body_limit.py::test_t6_a_service_token_does_not_get_the_events_cap` |
| S-05 | الأجسام الكبيرة تحجز من ميزانية واحدة للعملية، وما لا يسعها يأخذ 503 مع `Retry-After: 5`. تقرير SEC-1 قاس جسماً أقصى واحداً فوق حد الذاكرة المقصود، لكن بحد دفعة أكبر من حد `main` اليوم، فلا يُعرف إن بقي الخطر [غير متحقق] | `api/yawmi/limits.py:53-64`، PR #95 (F39) |
| S-06 | الوكيل العكسي حد احتياطي: 1741824 بايت لـ`/v1`، و8192 بايت لمساري الإقران | `deploy/compose/yawmi-api.hostinger-regexp.yml:76`، `deploy/compose/yawmi-api.hostinger-regexp.yml:89` |
| S-07 | نماذج الأجسام ترفض الحقول الزائدة، وخطأ التحقق يرد 422 بموضع الخطأ ونوعه دون المدخل. وخطأ قراءة الإعدادات لا يكتب القيمة في السجل | `api/yawmi/goals/models.py:312`، `api/yawmi/main.py:177-181`، `api/yawmi/settings.py:33-34` |

### 1.2 حدود الحقول والمسارات

| # | المسار أو الحقل | الحد | الدليل |
|---|---|---|---|
| S-08 | `POST /v1/events`: الدفعة | 100 حدث، والحمولة 16 KiB، والأرقام 40 خانة | `api/yawmi/events/models.py:214`، `api/yawmi/limits.py:36-42`، `api/yawmi/limits.py:150` |
| S-09 | `POST /v1/events`: حصة لكل مستخدم | 20000 حدث و16 MiB في 24 ساعة، ثم 429 مع `Retry-After: 3600` | `api/yawmi/limits.py:153-157`، PR #110 (F21) |
| S-10 | `GET /v1/events` | حتى 500 حدث و1 MiB للصفحة | `api/yawmi/limits.py:145-147`، PR #110 (F3) |
| S-11 | القوائم المقسّمة (المهام والتركيز والتنفس) | حتى 2000 صف للصفحة | `api/yawmi/limits.py:140`، PR #110 (F10 وF23 وF24) |
| S-12 | عدد الصفوف لكل مستخدم: العادات والمهام المفتوحة والمؤشرات وخطط التركيز والتصنيفات والأهداف والمراحل والمخرجات | 50 لكل نوع، وفوقه 409 | `api/yawmi/limits.py:126-133`، PR #110 (F10 وF15 وF16 وF17 وF26 وF30) |
| S-13 | اسم الجهاز | 1 إلى 100 حرف بعد القص | `api/yawmi/text.py:103` |
| S-14 | الملاحظة | حتى 500 حرف | `api/yawmi/text.py:73` |
| S-15 | سؤال الذكاء (`POST /v1/ask`) | حتى 500 حرف | `api/yawmi/routes/insights.py:132` |
| S-16 | ذاكرة الذكاء | 20 بنداً، كل بند حتى 300 حرف | `api/yawmi/ai/memory.py:28-29` |
| S-17 | عنوان اشتراك الإشعارات | حتى 2048 حرفاً، ومن قائمة خدمات مسموحة فقط | `api/yawmi/routes/push.py:49`، `api/yawmi/push/hosts.py:22-27` |
| S-18 | الأجهزة الحية لكل مستخدم | 20 | `api/yawmi/routes/account.py:60` |
| S-19 | كل المسارات الأخرى تحت `/v1` مصنّفة في اختبار العزل، وما يرسله كل مسار مثبّت فيه | `api/tests/test_tenant_isolation.py::test_every_route_is_classified_exactly_once` |

## 2. حدود المعدل وما يقوم مقام «قفل الحساب»

لا كلمات مرور في «يومي» (الفصل 2 في `02-login-rules.ar.md`)، فلا قفل حساب بعد محاولات فاشلة. ما يقوم مقامه:

| # | الضابط | الدليل |
|---|---|---|
| S-20 | حد الوكيل: 60 طلباً في الدقيقة (دفعة 20) لكل `/v1`، و10 في الدقيقة (دفعة 5) لمساري الإقران | `deploy/compose/yawmi-api.hostinger-regexp.yml:72-74`، `deploy/compose/yawmi-api.hostinger-regexp.yml:86-88` |
| S-21 | حد الخادم: 120 طلباً في الدقيقة لكل عنوان ولكل مستخدم متحقق منه، ثم 429 برسالة عربية و`Retry-After`. فحصا الصحة مستثنيان | `api/yawmi/limits.py:182-184`، `api/yawmi/rate_limit.py:33`، `api/tests/test_rate_limits.py::test_ip_limit_429_with_retry_after_and_arabic`، `api/tests/test_rate_limits.py::test_user_limit_shared_across_ips` |
| S-22 | أكواد الإقران: 20 خطأ لكل عنوان (أو لكل IPv6 /48) في 10 دقائق، والخطأ لا يُبطل أكواد أحد | `api/yawmi/limits.py:70-73`، PR #95 (F2) |
| S-23 | سقف عام لأخطاء الإقران من كل العناوين معاً: 200 | `api/yawmi/limits.py:82`، `api/tests/test_auth.py::test_wrong_codes_from_distinct_clients_reach_a_ceiling_that_expires_no_code`، `api/tests/test_auth.py::test_evicting_throttled_clients_cannot_get_past_the_ceiling`، PR #111 |
| S-24 | توكن Supabase الفاشل في `POST /v1/auth/session` يُعدّ لكل عنوان بالحارس نفسه | `api/yawmi/routes/account.py:87-96` |
| S-25 | الكود 8 أرقام عشوائية، صالح 10 دقائق، يُستهلك مرة واحدة | `api/yawmi/admin.py:115`، `api/yawmi/admin.py:132`، `api/yawmi/auth/pg_store.py:27` |
| S-26 | CAPTCHA (Turnstile) جاهز في الكود ومطفأ افتراضياً. حالته على الخادم [غير متحقق] | `deploy/auth/supabase-auth.toml:42`، `web/docker/40-yawmi-csp.sh:12-16` |
| S-27 | حدود الذكاء: 3 طلبات في اليوم و2 في الدقيقة لغير المالك، وسقف عام 300 في اليوم، ومفتاح إيقاف | `api/yawmi/limits.py:99-123`، `api/yawmi/settings.py:80-81`، PR #98 (F5)، PR #108 |
| S-28 | كل الحراس والعدادات السابقة في ذاكرة العملية: تبدأ من الصفر عند إعادة التشغيل، وتتضاعف لو زادت العمليات | `api/yawmi/limits.py:79-81` |
| S-28b | ثمن السقف العام: من يملك 10 عناوين يقدر أن يوقف الإقران للجميع ما دام يرسل 200 كود خاطئ كل 10 دقائق، دون فقد بيانات | `api/yawmi/limits.py:75-79` |

## 3. الأسرار: أين تُحفظ (أسماء فقط)

| # | السر | أين يُحفظ | الدليل |
|---|---|---|---|
| S-29 | لا ملف `.env` يُقرأ. الأسرار من بيئة الحاوية أو volume `yawmi_secrets` فقط، وقيمها `SecretStr` لا تظهر في `repr` | `api/yawmi/settings.py:1-6`، `api/yawmi/settings.py:34-39` |
| S-30 | `YAWMI_JWT_SECRET`: يُقرأ من الملف `yawmi_jwt_secret` في الـvolume عند كل تشغيل، وطوله 32 حرفاً على الأقل | `deploy/compose/yawmi-api.hostinger-regexp.yml:12-16`، `api/yawmi/settings.py:21`، `api/yawmi/settings.py:38-39` |
| S-31 | كلمة مرور دور القاعدة `yawmi_api`: تُولَّد على الخادم داخل الـvolume | `deploy/RUNBOOK.md:10` |
| S-32 | مفتاح VAPID الخاص: ملف `vapid_private.pem` في الـvolume | `deploy/compose/yawmi-api.hostinger-regexp.yml:28` |
| S-33 | مفاتيح مزوّدي الذكاء: `YAWMI_ANTHROPIC_API_KEY` و`YAWMI_GROQ_API_KEY` و`YAWMI_DEEPSEEK_API_KEY`، على الخادم فقط، ولا مفتاح في أي عميل | `api/yawmi/settings.py:65-67`، `CLAUDE.md:24` |
| S-34 | مفتاح خدمة Supabase لحذف الهوية: `YAWMI_SUPABASE_SERVICE_KEY` من بيئة الخادم فقط | `api/yawmi/settings.py:50-53` |
| S-35 | رابط الإنذار: ملف `alert_webhook`، لأن الرابط يحمل رمزاً | `api/yawmi/settings.py:85-91`، `deploy/RUNBOOK.md:805` |
| S-36 | سر CAPTCHA في لوحة Supabase فقط، ومفتاح موقعه متغير مستودع عام | `deploy/AUTH-EMAIL.md:15-17` |
| S-37 | مفتاح فك النسخ الاحتياطية الخاص عند المالك وحده، لا في volume ولا محادثة | `deploy/RUNBOOK.md:754` |
| S-38 | حاوية النسخ تتصل بدور `yawmi_backup` للقراءة فقط (الترحيل 0021، D-151)، ولم تعد تركّب كلمة مرور المدير. تطبيقه على الخادم ينتظر الملحق و في RUNBOOK | `api/db/migrations/0021_backup_role.sql`، `deploy/compose/yawmi-backup.yml` |
| S-39 | سرا Strix في GitHub: `STRIX_LLM` و`LLM_API_KEY` | `.github/workflows/strix.yml:6`، `docs/ci-strix.md:13-16` |
| S-40 | فحص في CI يمنع كتابة اسم المالك الأول في أي ملف متتبَّع | `.github/workflows/owner-name-guard.yml:3-5` |

## 4. الضوابط المطلوبة

### 4.1 النقل والترويسات

| # | الضابط | الدليل |
|---|---|---|
| S-41 | TLS على كل الموجّهات الثلاثة عبر Traefik وشهادة من مُصدر الشهادات | `deploy/compose/yawmi-api.hostinger-regexp.yml:80-82`، `deploy/compose/yawmi-api.hostinger-regexp.yml:133-135` |
| S-42 | HSTS سنة كاملة مع النطاقات الفرعية، وnosniff، وno-referrer على كل موجّه في الوكيل، لا في nginx | `deploy/compose/yawmi-api.hostinger-regexp.yml:68-71`، `deploy/compose/yawmi-api.hostinger-regexp.yml:137-140`، `api/tests/test_compose_files.py::test_every_router_sends_hsts_nosniff_and_no_referrer` |
| S-43 | `web/security-headers.conf` لا يحمل HSTS (يحمله الوكيل، S-42). أما الترويسة كما تصل فعلاً من الخادم [غير متحقق] | `web/security-headers.conf:3-5` |
| S-44 | CSP: `default-src 'self'`، ولا إطارات، و`base-uri` و`form-action` محصوران | `web/security-headers.conf:3`، `web/tests/nginx.test.ts` («keeps the policy tight») |
| S-45 | الترويسات في كل `location` لأن nginx لا يورّثها | `web/security-headers.conf:1-2`، `web/tests/nginx.test.ts` («sends the security headers on every location») |
| S-46 | ردود `/v1` بلا تخزين (`no-store`) في nginx وفي الواجهة | `web/nginx.conf:48-49`، `api/yawmi/main.py:154-156` |
| S-47 | الأصول المجزّأة تُخزَّن سنة، والصفحة والـservice worker يُعاد التحقق منهما | `web/nginx.conf:21-43` |
| S-48 | لا CORS في الواجهة: الويب من الأصل نفسه، فلا يُسمح بطلب من أصل آخر | البحث عن «cors» في `api/yawmi` لم يجد شيئاً |
| S-49 | `X-Forwarded-For` يُوثق من شبكة الوكيل وحدها، و`*` مرفوض | `deploy/compose/yawmi-api.hostinger-regexp.yml:21-22`، `api/tests/test_compose_files.py::test_the_api_trusts_forwarded_headers_from_the_proxy_network_only` |
| S-50 | لا يُعرف من المستودع إن كان الوكيل يحوّل HTTP إلى HTTPS: إعداد Traefik المشترك خارج المستودع [غير متحقق] | — |

### 4.2 الحاوية

| # | الضابط | الدليل |
|---|---|---|
| S-51 | نظام ملفات للقراءة فقط، و`cap_drop: ALL`، و`no-new-privileges`، وحد ذاكرة 384m | `deploy/compose/yawmi-api.hostinger-regexp.yml:48-56` |
| S-52 | ملفات compose بلا وسم `latest`، وبحد 8192 حرفاً | `CLAUDE.md:25`، `deploy/RUNBOOK.md:19` |

### 4.3 تحديث الاعتماديات

| # | الضابط | الدليل |
|---|---|---|
| S-53 | Dependabot أسبوعياً لـuv وnpm وأفعال GitHub وDocker (PR #156) | `.github/dependabot.yml` |
| S-54 | `pip-audit` و`npm audit` في كل PR وأسبوعياً (PR #156) | `.github/workflows/api-tests.yml`، `.github/workflows/web-tests.yml`، `.github/workflows/dependency-audit.yml` |
| S-55 | الإصدارات مثبّتة بملفات القفل (`uv sync --locked` و`package-lock.json`)، وأفعال GitHub مثبّتة ببصمة commit | `.github/workflows/owner-name-guard.yml:24-37`، `web/package-lock.json` |
| S-56 | لا وتيرة تحديث مكتوبة | لا وثيقة في المستودع |
