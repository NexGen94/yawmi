# دليل نشر «يومي» على الخادم

> **الحالة:** مكتوب ولم يُنفَّذ منه شيء. كل خطوة على الخادم **يحتاج موافقة المالك المستقلة** في المحادثة، لكل عملية على حدة، ولا تنتقل موافقة خطوة إلى التي تليها.
> **الملفات:** `deploy/compose/yawmi-db-1-schema.yml` و`deploy/compose/yawmi-db-2-role.yml` و`deploy/compose/yawmi-db-3-web.yml` (4ب) و`deploy/compose/yawmi-db-4-goals.yml` (4ج) و`deploy/compose/yawmi-api.api.yml`، وصورة الحاوية من `api/Dockerfile`.
> **المرجع:** `gate0/README.md` § ب في مستودع الخطة (الشبكات وأسلوب المحمّلات)، و`raqib/server/BACKUP-RUNBOOK.md` (النسخ الاحتياطي).

## 0. قواعد ثابتة

- **الأسرار:** لا مفتاح ولا توكن ولا كلمة مرور ولا عنوان IP ولا اسم الخادم في أي ملف ولا في المحادثة. القيم السرية يكتبها المالك بنفسه في خانات واجهة Hostinger أو في طرفية الخادم. وما يُلصق في المحادثة يُعامل كمسرَّب: يُلغى ويُنشأ غيره.
- **كلمة مرور الدور `yawmi_api`:** تُولَّد على الخادم داخل volume باسم `yawmi_secrets` (محمّل المخطط)، وتقرؤها حاوية الواجهة منه للقراءة فقط. لا تمر بمحادثة ولا بملف ولا بمتغير.
- **ظهور كلمة المرور في جمل SQL:** في جملة واحدة فقط هي `ALTER ROLE yawmi_api PASSWORD …` في محمّل 2، تُنفَّذ في معاملة تعطّل فيها `SET LOCAL` تسجيل الجمل (`log_statement = 'none'`) وتسجيل الجملة الفاشلة (`log_min_error_statement = 'panic'`) وتسجيل الجمل البطيئة (`log_min_duration_statement = -1`)، فلا يصل النص إلى سجل Postgres على الخادم المشترك. تغيير هذه الإعدادات يحتاج superuser، و`raqib_admin` هو مستخدم التهيئة `POSTGRES_USER` فهو كذلك؛ فإن ظهر `permission denied to set parameter` توقف المحمّل قبل لمس كلمة المرور، ولا يُخفَّف السطر ولا يُحذف. وبقية الطبقات: لا تمر بوسيط ولا متغير، ومتغير `psql` الحامل لها يُحذف فور الجملة، وأخطاء `psql` مختصرة (`VERBOSITY=terse`) فلا تُعيد نص الجملة.
- **n8n:** لا `create` ولا `update` لمشروعه، ولا إعادة تشغيل. ما يُنشأ هنا مشروعان جديدان مستقلان: `yawmi-loader` (مؤقت) و`yawmi-api`، إضافة إلى volume واحد `yawmi_secrets` يُنشأ يدوياً (الخطوة 3).
- **مشاريع الخطوات 12 إلى 18 (W16):** `yawmi-migrate` و`yawmi-move` مؤقتان يعملان مرة ويقفان بعد كل خطوة، و`yawmi-backup` دائم واحد. لا يلمس أي منها n8n، وكلها على شبكة `raqib_internal` وحدها، إلا `yawmi-backup` فله معها شبكة خروج خاصة به `yawmi_backup_egress` (الخطوة 12) لأن `raqib_internal` داخلية بلا طريق إلى الخارج، بلا منفذ منشور، `read_only` مع إسقاط كل القدرات، ولكلٍّ حد ذاكرة ومعالج. ولا يغيّر هذا وصف `yawmi-loader` و`yawmi-api` بأنهما المشروعان الجديدان المستقلان أعلاه.
- **الـvolume `yawmi_secrets`:** خارجي (`external: true`) في الملفات الثلاثة، ويُنشأ بأمر يدوي في الخطوة 3 قبل أي مشروع. السبب: ما يعرّفه compose بنفسه يمكن أن يُعاد إنشاؤه عند تغيير تعريفه أو يُحذف بـ`down -v`، فتضيع كلمة المرور وتنفصل عن الدور في القاعدة؛ أما الخارجي فلا يلمسه compose أبداً. وإن نُسي إنشاؤه فشل المحمّل 1 عند البدء برسالة «volume غير موجود» دون أن يُغيّر شيئاً.
- **مشروع المحمّلات `yawmi-loader`:** يبقى متوقفاً بعد كل خطوة ولا يُحذف بخيار «حذف الـvolumes». حذف الـvolume `yawmi_secrets` يدوياً يُضيع كلمة المرور (التفاصيل في ملحق ج، التعافي).
- **ترتيب لا يتبدل:** النسخة الاحتياطية (1) ← جدولا W9 (2) ← محمّل 1 (3) ← محمّل 2 (4). محمّل 2 **لا يُشغَّل قبل جدولَي W9**: ملف `0002` يمنح `yawmi_api` القراءة على `raqib.notion_milestones` و`raqib.notion_cards`، وهما من محمّل W9 الأول، فإن غابا توقف محمّل 2 قبل أي تغيير. المطلوب من W9 هنا جدولاه وحدهما (محمّل `W9-loader-1-tables`)؛ أما بقية العمل عليه (Credential Notion وworkflow المزامنة) فخطوة لاحقة منفصلة لا يعتمد عليها هذا الدليل. ومحمّل 1 لا يمسّ جداول W9، فيصح قبلها أو بعدها، لكن الترتيب أعلاه هو المعتمد.
- **إبطال الرموز:** رمز وصول الجهاز المقرون يعيش 15 دقيقة، لكن الخادم يقرأ صف جهازه وصف مستخدمه من القاعدة مع كل طلب يمسّ بيانات حساب (`api/yawmi/auth/tenant.py`)، فجهاز يُبطَل أو يُنقل إلى مستخدم آخر، أو مستخدم يُعطَّل أو يُحذف، يُرفض طلبه التالي بـ401 فوراً لا عند التحديث التالي. والمسار الوحيد الذي يكتفي بالتوقيع والصلاحية هو `GET /v1/push/vapid-public-key` (مفتاح عام لا بيانات فيه). ورمز الخدمة يُفحص صف جهازه مع كل طلب أيضاً، فـ`yawmi-admin revoke` يقطعه فوراً؛ ولا يُصدَر إلا عند الحاجة وبصلاحية ساعة واحدة (الخطوة 10). وتسريب `YAWMI_JWT_SECRET` نفسه لا يكفيه تدويره: التدوير يُبطل رموز الوصول ورموز الخدمة وحدها، أما رمز التجديد (كوكي `yawmi_rt` = `معرّف الجهاز.الرمز`، غير موقّع) فيبقى صالحاً، ومن يملك السر القديم ورمزاً سابقاً لجهاز يستخرج رمزه الحالي (`successor_refresh`، D-186). فالإجراء تدوير السر **وإبطال كل جهاز حي** ثم يُقرن كل جهاز من جديد (ملحق ج). أما إبطال جهاز مقرون فبالأداة `yawmi-admin revoke` (الخطوة 9أ)، بلا رمز خدمة.
- **جلسة جديدة تستبدل جهاز المتصفح (Issue #77):** المتصفح يُقرن عبر `POST /v1/auth/pair` لا `/v1/devices/pair`، لأن كوكي `yawmi_rt` محصور في المسار `/v1/auth` فلا يصل إلى الثاني، والمساران بالجسم والرد وحد Traefik نفسه، ويبقى `/v1/devices/pair` للعملاء غير المتصفحات كما كان. فإذا وصل `POST /v1/auth/pair` أو `POST /v1/auth/session` ومعه كوكي لجهاز حي غير جهاز خدمة، أبطل الخادم ذلك الجهاز وحذف اشتراكات إشعاراته في المعاملة نفسها التي تُنشئ الجهاز الجديد، أياً كان مستخدمه، وإن فشل الطلب لم يُمسّ؛ والكوكي الذي لا يُتحقق منه يُهمَل والرد نفسه.
- **حد ملف compose:** 8192 حرفاً، بنهايات LF، بلا وسم `latest`. يفحصها `python -I deploy/tools/check_compose.py deploy/compose`.
- **المحمّلات لا تطبع إلا أعداداً وبصمات:** أسطر `yawmi-verify` و`yawmi-loader` ونتيجة `sha256sum`، ولا تطبع قيمة سرية.

### متغيرات المشروع (في واجهة Hostinger، يكتبها المالك)

| المتغير | أين | ما هو |
|---|---|---|
| `YAWMI_DB_HOST` | المحمّلان وواجهة `yawmi-api` | اسم حاوية Postgres على الشبكة المشتركة (الخطوة 0) |
| `N8N_NETWORK` | `yawmi-api` | اسم شبكة n8n الموجودة (الخطوة 0) |
| `YAWMI_API_HOST` | `yawmi-api` | المضيف العام للواجهة، وله سجل DNS إلى الخادم |
| `YAWMI_TLS_DOMAIN` | `yawmi-api` | **مطلوب** في ملفات إصدار `0.4.0`: يكتبه المالك بقيمة `YAWMI_API_HOST` نفسها (`<api-host>`). السبب: قاعدة `HostRegexp` لا تسمّي نطاقاً، فلا يعرف Traefik لأي نطاق يطلب شهادة ACME إلا بـ`tls.domains` على الموجّهات الثلاثة (D-139، A1) |
| `TRAEFIK_CERT_RESOLVER` | `yawmi-api` | اسم مُصدِر الشهادات كما في علامات Traefik لمشروع n8n |
| `TRAEFIK_ENTRYPOINT` | `yawmi-api` | اختياري، الافتراضي `websecure` |
| `YAWMI_JWT_SECRET` | `yawmi-api` | **سر**: 32 خانة عشوائية فأكثر، يولّدها المالك ويكتبها بيده |
| `YAWMI_ANTHROPIC_API_KEY` | `yawmi-api` | **سر** اختياري: مفتاح Anthropic الخاص بالخدمة. من دونه (أو فارغاً) يتوقف الذكاء لكل حساب مزوّده Anthropic وحده، وتجيب مساراته له بـ503 `ai_not_configured` ولا تتوقف الحاوية. ومع `YAWMI_AI_PROVIDER=groq` و`YAWMI_AI_OWNER_PROVIDER=anthropic` يعني ذلك حساب المالك وحده |
| `YAWMI_AI_ENABLED`، `YAWMI_AI_GLOBAL_DAILY_REQUESTS` | `yawmi-api` | اختياريان: الأول مفتاح إيقاف الذكاء (`false` يوقفه لكل الحسابات ومنها المالك، بـ503 `ai_disabled`)، والثاني سقف طلبات المزوّد في اليوم UTC لكل غير المالك معاً (فارغ: الافتراضي 300؛ عند بلوغه 503 `ai_global_limit`). يُحسب السقف في ذاكرة الحاوية فيبدأ من جديد عند إعادة تشغيلها |
| `YAWMI_GROQ_API_KEY` | `yawmi-api` | **سر** اختياري: مفتاح Groq الخاص بالخدمة (D-134)، يكتبه المالك بيده في متغيرات مشروع `yawmi-api` في واجهة Hostinger ثم تحديث المشروع بموافقة؛ إعادة تشغيل الحاوية لا تعيد قراءة البيئة. في ملفي الـconnector يُضاف سطره تحت `environment` كما في تعليق رأسهما. من دونه يجيب الذكاء لكل حساب مزوّده Groq بـ503 `ai_not_configured` ولا تتوقف الحاوية |
| `YAWMI_AI_PROVIDER`، `YAWMI_AI_OWNER_PROVIDER` | `yawmi-api` | اختياريان، وقيمتهما `anthropic` أو `groq` أو `deepseek`، وأي قيمة أخرى تمنع الحاوية من الإقلاع. ونص الخصوصية يسمّي المزوّدين الثلاثة (C-41)، لكن `deepseek` لا يُستعمل في الإنتاج قبل قرار المالك بعد المراجعة القانونية لنقل البيانات خارج المنطقة (C-44)، لأن خوادمه في بلد آخر غير بلدي المزوّدَين الآخرين. الأول مزوّد كل الحسابات (فارغ: `anthropic`)، والثاني مزوّد حساب المالك وحده (فارغ: كالأول). المقصود في الإنتاج `groq` ثم `anthropic`. الموافقة على الذكاء لكل مزوّد على حدة، فتغيير مزوّد حساب يطلب موافقته من جديد. ليسا سراً |
| `YAWMI_GROQ_MODEL_DAILY`، `YAWMI_GROQ_MODEL_WEEKLY`، `YAWMI_DEEPSEEK_MODEL_DAILY`، `YAWMI_DEEPSEEK_MODEL_WEEKLY` | `yawmi-api` | نماذج المزوّدين لطلبات اليوم والأسبوع. لا يمرّ أيٌّ منها في ملفات compose لضيق حجمها، فيُستعمل افتراض الكود، والفارغ يعني الافتراضي. Groq: `openai/gpt-oss-120b` افتراضاً، ولا يُقبل غيره و`openai/gpt-oss-20b` (غيرهما يمنع الحاوية من الإقلاع). DeepSeek: `deepseek-chat` افتراضاً. ونموذجا Anthropic هما `YAWMI_MODEL_DAILY` و`YAWMI_MODEL_WEEKLY` كما كانا. ليست سراً |
| `YAWMI_DB_NAME`، `RAQIB_NETWORK` | اختياري | الافتراضيان `yawmi` و`raqib_internal` (كان الأول `raqib` قبل W16). **حتى تنتهي الخطوة 16 يُكتب `YAWMI_DB_NAME=raqib` صراحةً** في كل مشروع يلمس القاعدة، لأن قاعدة `yawmi` لا وجود لها قبل الانتقال. وافتراضي `api/docker/entrypoint.sh` باقٍ `raqib` عن قصد: الصورة تُشغَّل خارج compose على القاعدة القائمة |
| `YAWMI_RATE_IP_PER_MIN`، `YAWMI_RATE_USER_PER_MIN` | `yawmi-api` | اختياريان: سقف طلبات الدقيقة لكل عنوان عميل ولكل مستخدم موثَّق داخل التطبيق (الافتراضي 120 لكل منهما، وفارغ يعني الافتراضي). يكمّلان حد Traefik (60 في الدقيقة بدفعة 20) ولا يحلان محله. فوقهما يُجاب بـ429 ومعه `Retry-After`. يُعفى منهما `GET /v1/health/live` و`GET /v1/health/ready` وحدهما. والعدّاد في ذاكرة الحاوية فيبدأ من جديد عند إعادة تشغيلها |
| `YAWMI_ALERT_WEBHOOK_FILE`، `YAWMI_ALERT_ERRORS_PER_5MIN` | `yawmi-api` و`yawmi-backup` | اختياريان: الأول مسار ملف فيه رابط الإنذار (الرابط يحمل رمزاً فهو ملف لا متغير)، وفارغ يعني أن الإنذار سطر خطأ `alert=<نوع>` في السجل فقط. والثاني عدد الاستثناءات غير المعالجة في خمس دقائق الذي يُطلق `error_rate` (الافتراضي 20). كل نوع يُطلق مرة كل خمس دقائق على الأكثر (الخطوة 18) |
| `YAWMI_ERROR_DSN_FILE` | `yawmi-api` | اختياري: مسار ملف فيه DSN مشروع Sentry (C-48). فارغ يعني أن لا شيء يُرسل، وملف لا يُقرأ أو فارغ يرفض الإقلاع برسالة واضحة ولا يُتجاهل (الخطوة 18) |
| `YAWMI_BACKUP_AGE_RECIPIENT`، `YAWMI_BACKUP_AT`، `YAWMI_BACKUP_KEEP`، `YAWMI_BACKUP_REMOTE`، `YAWMI_BACKUP_REMOTE_KEEP_DAYS` | `yawmi-backup` | الأول **مطلوب** وهو مفتاح age **العام** (ليس سراً، ومفتاحه الخاص عند المالك وحده). والثاني ساعة التشغيل بتوقيت مكة (الافتراضي `03:30`)، والثالث عدد النسخ المحفوظة على الخادم (14 بحسب التاريخ والوقت في الاسم، و1 على الأقل: الصفر يُرفض)، والرابع وجهة `rclone` للنسخة خارج الخادم بصيغة `remote:path` (فارغ يُطلق `alert=offsite_missing` كل تشغيل)، والخامس أيام الاحتفاظ خارج الخادم (56، ويوم على الأقل: الصفر يُرفض) (الخطوتان 12 و13) |
| `YAWMI_BACKUP_FILE`، `YAWMI_BACKUP_SHA256`، `YAWMI_MIGRATE_ARGS` | `yawmi-migrate` | يكتبها المالك لكل تشغيل: اسم ملف النسخة تحت `/backups` وبصمته كما طبعتهما الخطوة 13، وخيارات الأمر (`--to NNNN` أو `--dry-run` أو `--baseline`). الأولان بلا افتراضي، والثالث فارغ افتراضياً فيطبّق الأمر كل ما هو معلّق (الخطوة 14) |
| `YAWMI_SOURCE_DB`، `YAWMI_TARGET_DB`، `YAWMI_MOVE_DUMP`، `YAWMI_MOVE_SHA256`، `YAWMI_MOVE_COMPARE_ONLY` | `yawmi-move` | ملفا الانتقال (الخطوة 15): قاعدة المصدر (`raqib`) والهدف (`yawmi`)، واسم ملف النسخة وبصمته كما طبعهما الملف الأول، و`1` للمقارنة وحدها بلا استرجاع |
| `YAWMI_PUSH_ENABLED`، `YAWMI_VAPID_SUBJECT`، `YAWMI_PUSH_HOSTS` | `yawmi-api` | اختيارية حتى الخطوة 11هـ: الافتراضي `false` وفارغ وفارغ (القائمة الافتراضية). الثاني بصيغة `mailto:` وليس سراً |
| `YAWMI_SUPABASE_ORIGIN` | `yawmi-web` | اختياري: أصل مشروع Supabase بالصيغة `https://<المضيف>` وحدها، بلا مسار ولا استعلام ولا `*`، ويطابق أصل `VITE_SUPABASE_URL` الذي بُنيت به الصورة. يُضاف وحده إلى `connect-src` في سياسة أمن المحتوى عند الإقلاع. غيابه يُبقي `connect-src 'self'` فيظهر في صفحة الدخول تنبيه الإعداد ويبقى الإقران يعمل. والقيمة المخالفة تمنع الحاوية من الإقلاع. ليس سراً (الخطوة 11) |
| `YAWMI_AUTH_CAPTCHA` | `yawmi-web` | فارغ (الافتراضي) أو `turnstile` حرفياً. فارغاً تبقى سياسة أمن المحتوى كما بُنيت، و`turnstile` يسمح لنصّ Turnstile وإطاره بأصل واحد. وأي قيمة أخرى لا تقلع الحاوية معها. يُضبط مع متغيري المستودع وبالترتيب الذي في `deploy/AUTH-EMAIL.md` (2.1). ليس سراً |
| `YAWMI_FORWARDED_ALLOW_IPS` | `yawmi-api` | **مطلوب**: نطاق شبكة Docker التي يأتي منها Traefik بصيغة CIDR (التفصيل في «عناوين العملاء» أدناه). ليس سراً، ولا يُكتب في المستودع |
| `YAWMI_SUPABASE_SERVICE_KEY` | `yawmi-api` | **سر**، يكتبه المالك بيده عند W19 وما بعدها في متغيرات مشروع `yawmi-api` في واجهة Hostinger ثم تحديث المشروع بموافقة؛ إعادة تشغيل الحاوية لا تعيد قراءة البيئة. والنتيجة المتوقعة: تعود الحاوية `healthy` وينجح فحص الخطوة 8، ولا يُكتب في ملف ولا اختبار ولا سجل. به يحذف الخادم هوية Supabase حين يحذف مستخدم حسابه. غيابه لا يوقف شيئاً: تُحذف البيانات ويبقى سجل الحذف **ينتظر المالك** حتى يوضع المفتاح ويُشغَّل `finish-deletions` (الملحق د). الافتراضي: غير مضبوط |
| `YAWMI_SIGNUP_OPEN` | `yawmi-api` | `true` أو `false`. الافتراضي **`false`**: التسجيل بحساب جديد مغلق، ومن له حساب يدخل دائماً. يبقى مغلقاً حتى W21 (الملحق د) |
| `YAWMI_SIGNUP_ALLOWLIST` | `yawmi-api` | قائمة معرّفات Supabase (`sub`) مفصولة بفواصل أو JSON، يُسمح لها بإنشاء حساب والتسجيل مغلق. معرّفات فقط (لا بريد)، والإدخال المعطوب يُهمل. الافتراضي: فارغة. ليس سراً |
| `YAWMI_SUPABASE_URL` | `yawmi-api` | **مطلوب للدخول بحساب**: عنوان مشروع Supabase بالصيغة `https://<المضيف>`، وهو قيمة متغير المستودع `YAWMI_SUPABASE_URL` نفسها التي بُنيت بها الواجهة. به يتحقق الخادم من رمز الدخول بمفاتيح المشروع العامة. غيابه لا يوقف الحاوية ولا فحص الخطوة 8، لكن يُرفض كل دخول بحساب بـ401 عند تبادل الجلسة، ويبقى الإقران يعمل. ليس سراً. يُضبط مع `YAWMI_SIGNUP_ALLOWLIST` في الخطوة 9ب |

### عناوين العملاء خلف الوكيل العكسي

حدود محاولات الدخول وكود ربط المالك تُحسب لكل عنوان عميل. خلف Traefik ترى الواجهة عنوان الوكيل وحده، فتصير الحدود دلواً واحداً يشترك فيه الجميع. لذلك يُشغَّل `uvicorn` بـ`--proxy-headers` و`--forwarded-allow-ips` مأخوذاً من `YAWMI_FORWARDED_ALLOW_IPS`، فيُصدَّق `X-Forwarded-For` من هذه الشبكة وحدها، ويؤخذ أقصى عنوان غير موثوق على اليمين.

- **الافتراض:** حاوية `yawmi-api` لا تنشر أي منفذ على المضيف، ولا يصلها إلا ما على شبكات Docker الخاصة بها، والطلبات العامة تأتيها من Traefik وحده. كل حاوية على الشبكة الموثوقة تُصدَّق في `X-Forwarded-For`، فلا يُضاف إلى المشروع منفذ منشور.
- **القيمة:** عنوان حاوية Traefik وحده إن كان ثابتاً، وإلا فأضيق نطاق يضمّها: نطاق الشبكة التي يصل منها Traefik إلى الواجهة لا غير، من `docker network inspect "$N8N_NETWORK" --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}'` (قراءة فقط). كل حاوية في هذا النطاق تقدر على كتابة `X-Forwarded-For`، ومنها n8n المشترك، فكلما ضاق كان أسلم. يُكتب في متغيرات المشروع، لا في هذا الملف ولا في المحادثة.
- **المرفوض:** القيمة `*` (أو قائمة فيها `*`): ترفض الحاوية البدء بها، لأن `uvicorn` يأخذ حينها أول عنوان من اليسار، وهو ما يكتبه العميل نفسه.
- **الأمان الافتراضي:** القيمة الافتراضية في الصورة عنوان الاسترجاع (loopback) وحده، فلا يُصدَّق أحد خارج الحاوية إن شُغّلت في مكان آخر. وملفات المشروع ترفض البدء بلا قيمة.
- **التحقق:** بعد التحديث، سطر الوصول في سجل الحاوية لا يكفي (لا يكتب العنوان)؛ يكفي أن تبقى الخطوة 8 ناجحة وأن يُرفض الدخول بـ429 لعنوان واحد يكرّر رمزاً غير صالح دون أن يتأثر غيره.

**سر الرموز في ملفَي Hostinger (`yawmi-api.hostinger-api.yml` و`yawmi-api.hostinger-regexp.yml`):** لا متغير مشروع باسم `YAWMI_JWT_SECRET` فيهما؛ تقرأ الحاوية السر عند كل إقلاع من الملف `/run/yawmi/yawmi_jwt_secret` في volume `yawmi_secrets`، فلا يقوم الملفان إن غاب. يُنشأ الملف مرة واحدة قبل نشر المشروع (بعد الخطوة 3 وسحب الصورة في الخطوة 6)، بموافقة مستقلة، ولا يطبع الأمر السر بل طوله وحده، فلا يمرّ في المحادثة ولا في سجل:

```sh
docker run --rm --network none --user 0 -v yawmi_secrets:/run/yawmi --entrypoint /bin/sh ghcr.io/nexgen94/yawmi-api:0.4.4 \
  -c 'set -e; f=/run/yawmi/yawmi_jwt_secret; if [ ! -s "$f" ]; then umask 077; head -c 48 /dev/urandom | base64 | tr -d "\n=" > "$f"; fi; chown 0:10001 "$f"; chmod 0640 "$f"; wc -c < "$f"'
```

- **المطبوع المتوقع:** عدد لا يقل عن 32 (الخدمة ترفض الإقلاع بما دونه). تكرار الأمر آمن: لا يستبدل ملفاً قائماً.
- **التراجع:** لا يُحذف الملف بعد نشر المشروع: بلا ملف لا تقوم الخدمة، وتغيير السر يُبطل رموز الوصول ورموز الخدمة الصادرة، ولا يمسّ رموز التجديد. ولتدويره عن قصد: حذف الملف وإعادة الأمر ثم تحديث المشروع؛ ولتسريب السر يُضاف إبطال كل جهاز حي (ملحق ج، تدوير `YAWMI_JWT_SECRET`).

عند كل أمر أدناه يُفترض أن المالك عرّف في طرفية الخادم المتغيرين `YAWMI_DB_HOST` و`YAWMI_API_HOST` (بالقيم نفسها، ودون لصقهما في المحادثة).

## 1. الترتيب

| # | الخطوة | الملف | موافقة مستقلة |
|---|---|---|---|
| 0 | فحوص قراءة فقط (شبكة `raqib_internal` وvolume `raqib_secrets` وصلاحية `raqib_admin`) وتجهيز المتغيرات وDNS | — | نعم (أوامر الطرفية) |
| 1 | نسخة احتياطية والتحقق من `backup_ok` | `raqib/server/backup.sh` | نعم |
| 2 | شرط مسبق: جدولا مرآة Notion (W9)، **قبل محمّل 2** | `raqib/server/W9-loader-1-tables.proposed.yml` | نعم |
| 3 | إنشاء الـvolume `yawmi_secrets` (3أ) ثم محمّل 1: المخطط وسر كلمة المرور (3ب) | `yawmi-db-1-schema.yml` | نعم، لكلٍّ منهما |
| 4 | محمّل 2: الدور وفحص `yawmi_api`، **بعد الخطوتين 2 و3**؛ ثم 4ب: محمّل 3 لترحيل `0003` (جولة الويب للحاسوب)، بعد محمّل 2؛ ثم 4ج: محمّل 4 لترحيل `0004` (الأهداف المحلية)، بعد محمّل 3؛ ثم 4د: محمّل 5 لترحيل `0005` (حساب لكل مستخدم) بنسخته وفحصه، بعد محمّل 4 وبإيقاف `yawmi-api` | `yawmi-db-2-role.yml`، ثم `yawmi-db-3-web.yml`، ثم `yawmi-db-4-goals.yml`، ثم `yawmi-db-5-backup.yml` و`yawmi-db-5-tenancy.yml` و`yawmi-db-5-verify.yml`؛ ثم 4هـ: محمّل 6 لترحيل `0006` (المرآة للمالك وحده)، بعد محمّل 5، في `yawmi-db-6-mirror.yml`؛ ثم 4و: تحويل المرآة ثم ترحيل `0010` (W3) بالأمر `migrate` وبترتيبه في الخطوة 14، **قبل** تشغيل الصورة الجديدة، ولا يسبقه إلا إيقاف مزامنة رقيب | نعم، لكلٍّ منها |
| 5 | وسم الإصدار وبناء الصورة ودفعها إلى GHCR (وصورة الويب 11أ تُبنى قبل الخطوة 7 أيضاً) | `.github/workflows/api-image.yml` | نعم (push) |
| 6 | تسجيل GHCR من طرفية الخادم بـPAT قراءة فقط، وسحب الصورتين `yawmi-api` و`yawmi-web` (11ب) | — | نعم |
| 7 | مشروع `yawmi-api` (بخدمتيه `yawmi-api` و`yawmi-web`، فالصورتان مسحوبتان قبله) | `yawmi-api.api.yml` | نعم |
| 8 | فحص `/v1/health/live`، ثم إثبات حد الإقران مرة واحدة (8أ) | — | نعم (أوامر قراءة، وطلبات إقران بكود خاطئ) |
| 9 | كود إقران، ثم فحص بـ`curl` يقرن جهازاً ويقرأ ويكتب ثم يُبطله (9أ) | — | نعم |
| 10 | رمز خدمة عند الحاجة فقط، صالح ساعة واحدة | — | نعم |
| 11 | الويب: وسم `web-vX.Y.Z` وصورة `yawmi-web` وخدمتها في المشروع نفسه (11أ و11ب **قبل** الخطوة 7) | `web/Dockerfile`، `web-image.yml`، `yawmi-api.api.yml` | نعم، لكل عملية |
| 12 | صورة النسخ الاحتياطي (`age` و`rclone`) ومشروع `yawmi-backup`، بـ`YAWMI_DB_NAME=raqib` حتى الخطوة 16 | `deploy/backup/Dockerfile`، `yawmi-backup.pre-0021.yml` (و`yawmi-backup.yml` بعد الملحق و) | نعم، لكل عملية |
| 13 | نسخة احتياطية يدوية وبصمتها (تُعطى للخطوة 14) | `deploy/backup/backup.sh` | نعم |
| 14 | `yawmi-admin migrate` بالحراس (a) إلى (e): على القاعدة القديمة `--to 0009` ثم تحويل المرآة ثم `--to 0020` | `yawmi-migrate.yml` | نعم، لكل تشغيل |
| 15 | الانتقال من `raqib` إلى قاعدة `yawmi`: نسخ، فأساس، فاسترجاع بأعداد مطابقة | `yawmi-db-move-1-dump.yml`، `yawmi-migrate.yml` (`--baseline`)، `yawmi-db-move-2-restore.yml` | نعم، لكل ملف |
| 16 | تحويل `YAWMI_DB_NAME` إلى `yawmi` في `yawmi-api` ثم `yawmi-backup` | `yawmi-api.api.yml`، `yawmi-backup.pre-0021.yml` | نعم، لكل مشروع |
| 17 | الاسترجاع بـ`age -d`، واختبار كل ثلاثة أشهر | — | نعم |
| 18 | الإنذارات (`YAWMI_ALERT_WEBHOOK_FILE`) والمراقب الخارجي | — | نعم |

## الخطوة 0 · فحوص قراءة فقط وتجهيز المتغيرات

**يحتاج موافقة المالك المستقلة** (أوامر قراءة فقط، لا تغيّر شيئاً).

```sh
docker network ls --format '{{.Name}}' | grep n8n
docker ps --format '{{.Names}}' | grep -i postgres
docker inspect <حاوية n8n> --format '{{json .Config.Labels}}' | tr ',' '\n' | grep -E 'entrypoints|certresolver'
docker network inspect raqib_internal --format '{{.Name}}'
docker volume inspect raqib_secrets --format '{{.Name}}'
docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d raqib -Atc "SELECT rolsuper FROM pg_roles WHERE rolname = 'raqib_admin'"
```

- **المطبوع المتوقع:** اسم شبكة n8n واحد (يُوضع في `N8N_NETWORK`)، واسم حاوية Postgres الخاصة برقيب (يُوضع في `YAWMI_DB_HOST`)، وسطران من علامات Traefik يظهر فيهما اسم نقطة الدخول واسم مُصدِر الشهادات (يوضعان في `TRAEFIK_ENTRYPOINT` و`TRAEFIK_CERT_RESOLVER`). ثم الأسطر الثلاثة الأخيرة (بعد تعريف `YAWMI_DB_HOST` في الطرفية): `raqib_internal` (الشبكة التي ينضم إليها المحمّلان والواجهة)، و`raqib_secrets` (منه يقرأ المحمّلان كلمة مرور `raqib_admin`)، و`t` (`raqib_admin` مدير، وإلا رُفضت أسطر `SET LOCAL` في محمّل 2). غياب أحدها يُفشل المحمّلين متأخرين، فلا يُتقدَّم إلى الخطوة 1 قبل الثلاثة. لا يُلصق الناتج في المحادثة.
- **DNS (المالك، في واجهة Hostinger):** سجل `A` للمضيف الفرعي المختار ويشير إلى الخادم. التحقق من الطرفية: `getent hosts "$YAWMI_API_HOST"` يطبع عنوان الخادم نفسه.
- **التراجع:** لا شيء يُتراجع عنه. حذف سجل DNS إن لم يُستعمل المضيف.

## الخطوة 1 · نسخة احتياطية

**يحتاج موافقة المالك المستقلة.** شرط الدخول: اجتاز اختبار الاسترجاع وفق `raqib/server/BACKUP-RUNBOOK.md` (F-Y01).

```sh
/opt/raqib-backup/backup.sh
```

- **المطبوع المتوقع:** ظهور ملف `raqib-YYYY-MM-DD.dump` مع `.counts` و`.sha256`، وسطر `backup_ok` في `raqib.events` بعبارة `bytes=…;tables=…;sha256=…` حيث `tables` لا يقل عن 31 (الاستعلام في `BACKUP-RUNBOOK.md` § 3.2).
- **التراجع:** النسخة الاحتياطية لا تغيّر شيئاً. وإن ظهر `backup_failed` فلا تُنفَّذ الخطوات التالية حتى يُعرف السبب.

## الخطوة 2 · شرط مسبق: جدولا مرآة Notion

**يحتاج موافقة المالك المستقلة.** السبب: ملف `0002_yawmi_role.sql` يمنح `yawmi_api` القراءة على `raqib.notion_milestones` و`raqib.notion_cards`، فإن لم يوجدا فشل محمّل 2 قبل أي تغيير (ويكتب أسماء المفقود). التنفيذ بمحمّل W9 الأول وفق `raqib/server/W9-NOTION-RUNBOOK.md`، ويُتخطى إن كان الجدولان موجودين.

- **المطبوع المتوقع** (من المحمّل نفسه): `raqib-verify notion_tables=2` و`raqib-verify app_insert_probe=ok` و`raqib-verify probe_rows_left=0`.
- **التراجع:** كما في `W9-NOTION-RUNBOOK.md`. لا يلمس هذا الجدول بيانات رقيب القائمة.

## الخطوة 3 · الـvolume ثم محمّل 1: المخطط وسر كلمة المرور

**3أ · إنشاء الـvolume — يحتاج موافقة المالك المستقلة.** أمر واحد في طرفية الخادم، قبل أي مشروع:

```sh
docker volume create yawmi_secrets
docker volume inspect yawmi_secrets --format '{{.Name}} {{.Driver}}'
```

- **المطبوع المتوقع:** `yawmi_secrets` (من الأمر الأول) ثم `yawmi_secrets local`. إن كان موجوداً من قبل فالأمر الأول يطبع اسمه دون تغيير ولا ضرر.
- **التراجع:** `docker volume rm yawmi_secrets` (لا يُجرى إن كان أي حاوية أو مشروع يستعمله، ويُضيع كلمة المرور).

**3ب · محمّل 1 — يحتاج موافقة المالك المستقلة.** مشروع جديد باسم `yawmi-loader` من الملف `deploy/compose/yawmi-db-1-schema.yml`، ومتغيره `YAWMI_DB_HOST`.

ما يفعله، بالترتيب: ينتظر القاعدة ← يفك حزمة `0001` ويرفض التشغيل إن لم تطابق بصمتها ← يولّد `yawmi_api_pw` في `yawmi_secrets` إن غاب (64 خانة سداسية، مالكها uid 10001، صلاحيتها 0400) ← يطبّق `0001` مع سطر `schema_migrations` في معاملة واحدة. وتكرار التشغيل آمن: ما طُبّق لا يُعاد وكلمة المرور لا تتبدل.

- **المطبوع المتوقع** (سجل الحاوية):

  ```text
  /tmp/0001.sql: OK
  <64 خانة سداسية>  /tmp/0001.sql
  yawmi-loader: generated yawmi_api_pw in yawmi_secrets
  NOTICE:  schema "yawmi" already exists, skipping
  NOTICE:  relation "schema_migrations" already exists, skipping
  yawmi-loader: applied 0001_yawmi_schema.sql
  yawmi-verify schema_tables=13
  yawmi-verify migrations=0001_yawmi_schema.sql
  yawmi-verify secret_bytes=64 mode=400 owner=10001
  yawmi-loader: schema step done
  ```

  سطرا NOTICE متوقعان: المحمّل ينشئ المخطط وجدول الدفتر قبل `0001`، ثم يعيد `0001` إنشاءهما بـ`IF NOT EXISTS` فيتخطاهما Postgres بتنبيه. وعند الإعادة يصير سطر `applied` هو `yawmi-loader: 0001_yawmi_schema.sql already applied, skipped` ويغيب سطر `generated`، ويبقى سطرا NOTICE (يصدران حينها عن سطري الإنشاء في المحمّل نفسه).
- **إن فشل:** المعاملة تُلغى كلها، فلا مخطط ناقص. `sha256 mismatch` أو `FAILED` يعني أن الملف تغيّر بعد توليده (يُعاد التوليد بـ`python -I deploy/tools/build_loaders.py`).
- **التراجع** (يحتاج موافقة مستقلة، ولا يُجرى بعد نشر الواجهة): في `psql` بحساب `raqib_admin`: `DROP SCHEMA yawmi CASCADE;` يحذف مخطط يومي كله (لا بيانات فيه قبل الخطوة 7). وسر كلمة المرور يُحذف بحذف الـvolume (3أ) بعد التأكد أن لا مشروع يستعمله. ثم يُحذف مشروع `yawmi-loader` المتوقف من واجهة Hostinger (دون خيار حذف الـvolumes).

## الخطوة 4 · محمّل 2: الدور وفحص `yawmi_api`

**يحتاج موافقة المالك المستقلة.** المشروع `yawmi-loader` نفسه، من الملف `deploy/compose/yawmi-db-2-role.yml`، ومتغيره `YAWMI_DB_HOST`.

**شرط الترتيب:** يُشغَّل بعد الخطوة 2 (جدولا W9) وبعد الخطوة 3 (محمّل 1)، لا قبلهما. ويتحقق المحمّل من الشرطين بنفسه قبل أي تغيير: يتوقف إن لم يجد `0001` مسجلاً في `schema_migrations` (ويطلب محمّل 1)، أو إن غاب أحد كائنات `raqib` السبعة التي يمنحها `0002` القراءة (ويطلب محمّل W9 الأول ويطبع أسماء المفقود).

ما يفعله، بالترتيب: يرفض التشغيل إن غاب السر (فالمحمّل 1 قبله) ← يتحقق من تطبيق `0001` ومن وجود جداول المرآة في `raqib` ← يطبّق `0002` دون كلمة مرور (فينشئ الدور ويكتفي بتنبيه NOTICE) ← يضبط كلمة مرور الدور على ما في الملف بجملة `ALTER ROLE` واحدة معزولة عن السجلات (§ 0)، وفي كل تشغيل، فيصحّح أي انفصال بينه وبين الملف ← يتصل بحساب `yawmi_api` نفسه عبر الشبكة ويجرّب المسموح والمرفوض.

- **المطبوع المتوقع:**

  ```text
  /tmp/0002.sql: OK
  <64 خانة سداسية>  /tmp/0002.sql
  NOTICE:  yawmi_api: no password supplied; the role cannot log in over the network yet
  yawmi-loader: applied 0002_yawmi_role.sql
  yawmi-loader: yawmi_api password synced
  yawmi-verify migrations=0001_yawmi_schema.sql,0002_yawmi_role.sql
  yawmi-verify api_role=f,f,f,5,t
  yawmi-verify api_login=yawmi_api,search_path=yawmi
  yawmi-verify api_reads_devices=<عدد الأجهزة>
  NOTICE:  yawmi-verify denied_probes=4/4
  yawmi-loader: role step done
  ```

  معنى `api_role` (وPostgres يطبع القيم المنطقية `f` و`t`): ليس مديراً ولا ينشئ قواعد ولا أدواراً، وحد اتصالاته 5، وله كلمة مرور. و`denied_probes=4/4`: رُفض `DELETE` على `yawmi.events`، والقراءة من `yawmi.schema_migrations`، وإنشاء جدول في `yawmi`، والقراءة من `raqib.facts`. وتنبيه NOTICE عن «no password supplied» متوقع في أول تشغيل فقط: يطبّق `0002` قبل أن تُضبط كلمة المرور في السطر التالي له، وعند الإعادة يغيب مع سطر `applied` (يحل محلهما `already applied, skipped`).
- **إن فشل:** المحمّل ليس معاملة واحدة، فيجب معرفة أين توقف:
  - **قبل سطر `yawmi-loader: yawmi_api password synced`** (فشل الحزمة أو شرط الترتيب أو `0002` أو كلمة المرور): لكل من `0002` مع سطر دفتره، ثم `ALTER ROLE`، معاملة مستقلة. فالجزء الذي فشل لا يترك أثراً، وما سبقه ثابت. إعادة التشغيل بعد إصلاح السبب آمنة: تتخطى `0002` إن سُجّل، وتُعيد ضبط كلمة المرور.
  - **بعد سطر `yawmi-loader: yawmi_api password synced`**: ما بعده تحقق للقراءة فقط (أسطر `yawmi-verify` واتصال `yawmi_api` وفحص المرفوض). **أي فشل هناك فشل تحقق فقط؛ التغييرات مثبتة (الدور وكلمة المرور وسطر `schema_migrations`)** ولا شيء تراجع. لا يُعاد التطبيق بحثاً عن إصلاح: يُقرأ سبب الفشل (كائن في `raqib` أُعيدت تسميته، أو صلاحية لا تطابق المتوقع، أو فشل اتصال `yawmi_api` عبر الشبكة)، ويُصلَح، ثم يُعاد تشغيل المحمّل نفسه فيتخطى `0002` ويكرر التحقق. أما `DENIED=NO` فيعني صلاحية زائدة على الدور (التفاصيل في «أسباب شائعة» أدناه) ويوقف النشر.
- **أسباب شائعة:**
  - `raqib objects missing: …` ← الخطوة 2 ناقصة.
  - `yawmi_api_pw is missing` ← الخطوة 3 لم تُنفَّذ.
  - `DENIED=NO` ← صلاحية زائدة للدور: يُوقف النشر ويُسجَّل في `FAILURES.md`.
- **التراجع** (موافقة مستقلة): `DROP OWNED BY yawmi_api; DROP ROLE yawmi_api;` ثم `DELETE FROM yawmi.schema_migrations WHERE filename = '0002_yawmi_role.sql';`.

**4ب · محمّل 3: ترحيل `0003` لجولة الويب للحاسوب — يحتاج موافقة المالك المستقلة.** المشروع `yawmi-loader` نفسه، من الملف `deploy/compose/yawmi-db-3-web.yml`، ومتغيره `YAWMI_DB_HOST`. نص فقط في هذه الجولة: لا يُشغَّل قبل أن تُدمج مهام الخادم كلها ويُجمَّد `0003` في مهمة الإغلاق.

**شرط الترتيب:** بعد محمّل 2 (الخطوة 4). يتحقق المحمّل بنفسه قبل أي تغيير: يتوقف إن لم يجد `0002` مسجلاً في `schema_migrations` (ويطلب محمّل 2)، أو إن غاب `raqib.notion_cards`. ولا يلمس كلمة مرور الدور ولا الـvolume `yawmi_secrets` (لا يركّبه).

ما يفعله: يطبّق `0003` وسطر دفتره في معاملة واحدة (عشرة جداول وأربعة أعمدة والـview `yawmi_ro.notion_card_fields` في مخطط `yawmi_ro` الخاص به، ومنح `yawmi_api`)، ثم يعيد تثبيت قسم المنح من الملف في **كل** تشغيل حتى لو كان `0003` مسجلاً ← يتحقق بصلاحية `yawmi_api` عبر `SET ROLE` أن القراءة من الـview تنجح وأن عمود `props` و`DELETE` على `goal_edits` والدفتر مرفوضة.

- **المطبوع المتوقع:**

  ```text
  /tmp/0003.sql: OK
  <64 خانة سداسية>  /tmp/0003.sql
  yawmi-loader: applied 0003_yawmi_web.sql
  yawmi-loader: grants re-asserted
  yawmi-verify migrations=0001_yawmi_schema.sql,0002_yawmi_role.sql,0003_yawmi_web.sql
  yawmi-verify schema_tables=23
  yawmi-verify api_reads_card_fields=<عدد>
  yawmi-verify api_reads_goal_edits=0
  NOTICE:  yawmi-verify denied_probes=3/3
  yawmi-loader: web step done
  ```

  وعند الإعادة يصير سطر `applied` هو `yawmi-loader: 0003_yawmi_web.sql already applied, skipped`.
- **إن فشل:** المعاملة تُلغى كلها فلا جدول ناقص، ثم يُقرأ السبب: `is not applied: run loader 2 first` ← الخطوة 4 ناقصة؛ `raqib.notion_cards is missing` ← الخطوة 2 ناقصة؛ `sha256 mismatch` ← الملف تغيّر بعد توليده (ملحق ب). و`DENIED=NO` يوقف النشر ويُسجَّل في `FAILURES.md`.
- **تنبيه:** إعادة تطبيق `0002` تصفّر منح `yawmi_api` على كل جداول `yawmi` بما فيها جداول `0003` (ومنها `DELETE` على `ai_memory` و`indicators`)، **بعد أي إعادة تطبيق للمحمّل 2 يُشغَّل المحمّل 3** (يعيد المنح دون حذف سطر الدفتر). والـview في `yawmi_ro` لا يمسّه `0002`، فلا يصير قابلاً للكتابة.
- **التراجع** (موافقة مستقلة، ولا يُجرى بعد نشر الواجهة): `DROP SCHEMA yawmi_ro CASCADE;` ثم حذف الجداول العشرة بأسمائها، و`ALTER TABLE` لإسقاط الأعمدة الأربعة، ثم `DELETE FROM yawmi.schema_migrations WHERE filename = '0003_yawmi_web.sql';`.

**4ج · محمّل 4: ترحيل `0004` للأهداف المحلية — يحتاج موافقة المالك المستقلة.** المشروع `yawmi-loader` نفسه، من الملف `deploy/compose/yawmi-db-4-goals.yml`، ومتغيره `YAWMI_DB_HOST`. على الخادم اليوم `0001` إلى `0003` مطبقة (من سجل المحمّل 3)، و`0004` لم يُطبَّق قط. والنسخة الاحتياطية الحديثة من 2026-11-21 موجودة قبل هذه الخطوة.

**شرط الترتيب:** بعد محمّل 3 (4ب). يتحقق المحمّل بنفسه قبل أي تغيير: يتوقف إن لم يجد `0003` مسجلاً في `schema_migrations` (ويطلب محمّل 3). ولا يلمس كلمة مرور الدور ولا الـvolume `yawmi_secrets` (لا يركّبه)، ولا شيئاً في `raqib` أو `yawmi_ro` أو `yawmi.goal_edits`.

ما يفعله: يطابق بصمة الحزمة قبل أي شيء ← يطبّق `0004` وسطر دفتره في معاملة واحدة (اثنا عشر جدولاً جديداً في `yawmi`، ومنح `yawmi_api`) ← يعيد تثبيت قسم المنح من الملف (من سطر `REVOKE ALL ON` إلى آخره) في **كل** تشغيل حتى لو كان `0004` مسجلاً ← يتحقق للقراءة فقط: أن لـ`yawmi_api` صلاحية `DELETE` على الجداول التسعة التي يحتاجها التراجع عن الاستيراد (`outcomes` و`cycles` و`cards` و`card_outcomes` و`milestones` و`milestone_cards` و`kpis` و`kpi_readings` و`goal_ref_map`) وليست له على السجلات الثلاثة (`goal_changes` و`import_runs` و`import_items`)، ويفشل التشغيل إن اختلف ذلك؛ ثم بصلاحية `yawmi_api` عبر `SET ROLE` أن القراءة تنجح وأن المرفوض مرفوض.

- **المطبوع المتوقع:**

  ```text
  /tmp/0004.sql: OK
  <64 خانة سداسية>  /tmp/0004.sql
  yawmi-loader: applied 0004_local_goals.sql
  yawmi-loader: grants re-asserted
  yawmi-verify migrations=0001_yawmi_schema.sql,0002_yawmi_role.sql,0003_yawmi_web.sql,0004_local_goals.sql
  yawmi-verify schema_tables=35
  NOTICE:  yawmi-verify delete_grants=9/9 logs=0/3
  yawmi-verify api_reads_outcomes=0
  yawmi-verify api_reads_import_runs=0
  NOTICE:  yawmi-verify denied_probes=5/5
  yawmi-loader: goals step done
  ```

  وعند الإعادة يصير سطر `applied` هو `yawmi-loader: 0004_local_goals.sql already applied, skipped`، وتبقى بقية الأسطر كما هي. و`denied_probes=5/5`: رُفض `DELETE` على السجلات الثلاثة، والقراءة من `yawmi.schema_migrations` والحذف منه. وأسطر NOTICE قد تظهر قبل أسطر `yawmi-verify` المجاورة أو بعدها، لأنها تُطبع على مجرى الأخطاء.
- **إن فشل:** معاملة `0004` تُلغى كلها فلا جدول ناقص، ثم يُقرأ السبب: `is not applied: run loader 3 first` ← 4ب ناقصة؛ `FAILED` بعد اسم `/tmp/0004.sql` ← الملف تغيّر بعد توليده (ملحق ب)؛ `grants section not found in 0004` ← الملف المولَّد لا يطابق `0004` (ملحق ب). وأي فشل **بعد** سطر `yawmi-loader: grants re-asserted` فشل تحقق فقط: `0004` وسطر دفتره والمنح مثبتة، وإعادة التشغيل بعد معرفة السبب تتخطى `0004` وتعيد المنح والتحقق. و`delete_grants=…` برسالة `expected 9/9 logs=0/3` أو `DENIED=NO` يعني صلاحيات لا تطابق `0004`: يُوقف النشر ويُسجَّل في `FAILURES.md`.
- **تنبيه:** إعادة تطبيق `0002` تصفّر منح `yawmi_api` على كل جداول `yawmi`، ومنها منح `0004` وصلاحيات `DELETE` التسع التي يحتاجها التراجع عن الاستيراد. لذلك **بعد أي إعادة تطبيق للمحمّل 2 يُشغَّل المحمّل 4** (بعد المحمّل 3)، فيعيد المنح دون حذف سطر الدفتر ويتحقق منها.
- **التراجع** (موافقة مستقلة): لا تراجع لازم، فالترحيل إضافي فقط: جداول جديدة لا يقرؤها شيء بعد، ولا يُغيَّر فيه جدول قائم، فالمرآة في `raqib` تبقى مصدر الأهداف كما كانت. وإن لزم محوه قبل أن تكتب فيه الواجهة: حذف الجداول الاثني عشر بأسمائها ثم `DELETE FROM yawmi.schema_migrations WHERE filename = '0004_local_goals.sql';`. والملاذ الأخير الاسترجاع من نسخة 2026-11-21.

**4د · محمّل 5: ترحيل `0005` لحساب لكل مستخدم — يحتاج موافقة المالك المستقلة، لكل عملية من عملياته.** المشروع `yawmi-loader` نفسه، من ثلاثة ملفات بهذا الترتيب: `deploy/compose/yawmi-db-5-backup.yml` ثم `deploy/compose/yawmi-db-5-tenancy.yml` ثم `deploy/compose/yawmi-db-5-verify.yml`، ومتغيرها `YAWMI_DB_HOST`. يجعل `0005` لكل صف في الجداول الاثنين والثلاثين صاحباً (`user_id`)، ويفعّل أمن الصفوف (row-level security)، وينشئ الجدولين `users` و`owner_claims` والأدوار `yawmi_user` و`yawmi_owner` و`yawmi_push_release`. وكل صف موجود اليوم يصير للمالك (المعرّف المحجوز `00000000-0000-7000-8000-000000000001`). وبعده لا يملك `yawmi_api` نفسه شيئاً على الجداول الاثنين والثلاثين: يصل إليها بالتحول إلى `yawmi_owner` أو `yawmi_user` في كل معاملة، فمسار تخطّى التحول لا يقرأ شيئاً ولا يكتب.

**شرط الترتيب:** بعد محمّل 4 (4ج)، ويتوقف كل ملف بنفسه إن لم يجد `0004` مسجلاً. **والصورة القديمة لا تعمل على المخطط الجديد** (مفاتيح `ON CONFLICT` القديمة لا تطابق، والإدراج بلا مستخدم يُرفض)، فالترتيب ثابت، ونحو دقيقة من التوقف متوقعة:

1. إنشاء الـvolume الخارجي للنسخة المسبقة، مرة واحدة: `docker volume create yawmi_backups`.
2. إيقاف `yawmi-api` (من واجهة Hostinger، أو `docker stop yawmi-api`). **شرط إلزامي يتحقق منه المحمّل بنفسه:** ما دام `0005` غير مسجل يرفض ملف النسخة وملف الترحيل العمل إن وجدا في `pg_stat_activity` أي جلسة للدور `yawmi_api`. فالـAPI يُبقي جلسة واحدة على الأقل مفتوحة ما دام يعمل (أدنى حجم لمجمّع اتصالاته)، والفحص يقرأ قاعدة البيانات التي يتصل بها المحمّل أصلاً فلا يسمّي أي مضيف. ويطبع عند الرفض `yawmi_api has … open sessions: stop yawmi-api first`.
3. النسخة: `yawmi-db-5-backup.yml`. يكتب `pg_dump -n yawmi -Fc` في `yawmi_backups`، ثم يقرأ فهرسها بـ`pg_restore --list` قبل أي تغيير فيطبع عدد كائناتها (`objects=`)، ويفشل إن لم يُقرأ منها شيء، ثم يطبع بصمتها sha256. **تُنسخ البصمة إلى سجل التشغيل.**
4. الترحيل: `yawmi-db-5-tenancy.yml`. يرفض إن لم يجد نسخة مسبقة في `yawmi_backups` (`no pre-flight dump: run yawmi-db-5-backup.yml first`).
5. الفحص: `yawmi-db-5-verify.yml`.
6. الصورة الجديدة (الخطوة 5 ثم ملحق أ)، ثم التحقق من الصحة (الخطوة 8).

ما يفعله ملف الترحيل: يطابق بصمة الحزمة ← يطبّق `0005` وسطر دفتره في معاملة واحدة ← يعيد تثبيت قسم المنح من الملف (من سطر `REVOKE ALL ON` إلى آخره) في **كل** تشغيل، وهذا وحده لا يحتاج إيقاف الـAPI بعد أن يُسجَّل `0005`. وملف الفحص للقراءة فقط ويفشل عند أي خلل: اثنان وثلاثون جدولاً في `yawmi` عليها أمن الصفوف وعمود `user_id` غير فارغ، ولا صف لمستخدم غير المالك؛ ولا دور للتطبيق يتجاوز أمن الصفوف؛ و`yawmi_api` عضو في `yawmi_owner` بخيار التحول (SET) دون وراثة (INHERIT)، ولا منح له على أي جدول مملوك؛ ثم بجلسة `yawmi_api` نفسه (`SET SESSION AUTHORIZATION`) يُرفض له جدول مملوك، وبصلاحية `yawmi_user` بلا مستخدم لا صف من `yawmi.habits` ولا قراءة من `raqib`، وبصلاحية المالك عدد العادات نفسه الذي يراه المشرف.

- **المطبوع المتوقع (النسخة):**

  ```text
  yawmi-loader: pre-flight dump /backups/yawmi-pre-0005-<التاريخ>.dump objects=<عدد الكائنات>
  <64 خانة سداسية>  /backups/yawmi-pre-0005-<التاريخ>.dump
  yawmi-loader: backup step done (now run yawmi-db-5-tenancy.yml)
  ```

  وبعد أن يُسجَّل `0005` يطبع `0005_accounts_tenancy.sql already applied: no pre-flight dump to take` ولا يكتب شيئاً.
- **المطبوع المتوقع (الترحيل):**

  ```text
  /tmp/0005.sql: OK
  <64 خانة سداسية>  /tmp/0005.sql
  yawmi-loader: applied 0005_accounts_tenancy.sql
  yawmi-loader: grants re-asserted
  yawmi-loader: tenancy step done (now run yawmi-db-5-verify.yml)
  ```

  وعند الإعادة يصير سطر `applied` هو `yawmi-loader: 0005_accounts_tenancy.sql already applied, skipped`. وقد تظهر NOTICE بأن العضوية ممنوحة من قبل، وهي متوقعة.
- **المطبوع المتوقع (الفحص):**

  ```text
  yawmi-verify migrations=…,0005_accounts_tenancy.sql
  NOTICE:  yawmi-verify rls_tables=32/32 other_rows=0
  NOTICE:  yawmi-verify roles=ok
  NOTICE:  yawmi-verify api_owned=denied
  yawmi-verify no_tenant_rows=0
  NOTICE:  yawmi-verify user_mirror=denied
  yawmi-verify owner_habits=<عدد العادات>
  yawmi-loader: tenancy verified
  ```

- **إن فشل:** معاملة `0005` تُلغى كلها فلا جدول نصف مرحَّل، ثم يُقرأ السبب: `is not applied: run loader 4 first` ← 4ج ناقصة؛ `stop yawmi-api first` ← الـAPI ما زال يعمل؛ `no pre-flight dump` ← النسخة لم تُؤخذ؛ `not restorable` ← النسخة لا تُقرأ، فتُعاد قبل أي ترحيل؛ `FAILED` بعد اسم `/tmp/0005.sql` ← الملف تغيّر بعد توليده (ملحق ب)؛ `lock timeout` ← جلسة ما زالت تمسك جدولاً، فيُعاد التشغيل بعد إيقافها. وإن فشل الفحص (`division by zero` بعد سطر `no_tenant_rows` أو `owner_habits`، أو `rls_tables=` بغير `32/32 other_rows=0`، أو `roles_bypass=YES` أو `api_membership=WRONG` أو `api_owned_grants=YES` أو `DENIED=NO`) فلا تُشغَّل الصورة الجديدة: يُوقف النشر ويُسجَّل في `FAILURES.md`، ثم التراجع أدناه. و`api_owned_grants=YES` وحده يعني غالباً أن محمّلاً سابقاً أعاد المنح (كما في التنبيه أدناه)، فيكفي تشغيل ملف الترحيل مرة أخرى.
- **تنبيه:** إعادة تطبيق `0002` تعطي `yawmi_api` كل جداول `yawmi`، وأقسام منح `0003` و`0004` في المحمّلين 3 و4 تعطيه جداولها، وكلها مملوكة بعد `0005`. لذلك **بعد أي إعادة تطبيق للمحمّل 2 يُشغَّل المحمّل 5** بعد المحمّلين 3 و4، وبعد أي تشغيل للمحمّل 3 أو 4 كذلك، فالترتيب: 2 ثم 3 ثم 4 ثم ملف الترحيل ثم الفحص. ولا بذرة للعادات في محمّل 2 (الحساب الجديد يبدأ فارغاً). وفحص محمّل 2 بحساب `yawmi_api` يقرأ `yawmi.devices` (`api_reads_devices`) لا العادات.
- **التراجع** (موافقة مستقلة، ولا يصحّ إلا ما دام المالك وحده صاحب الصفوف): (1) إيقاف الصورة الجديدة؛ (2) تطبيق `api/db/migrations/down/0005_down.sql` بصلاحية المشرف، مثلاً بحاوية `postgres:16-alpine` على الشبكة `raqib_internal` تقرأ كلمة مرور `raqib_admin` من `raqib_secrets` وتشغّل `psql -v ON_ERROR_STOP=1 -f 0005_down.sql`. يرفض الملف ولا يغيّر شيئاً إن وُجد صف لمستخدم غير المالك، أو أكثر من صف في `users`، أو عادة تسمّي مخرجاً من التطبيق (`G-…`)، وإلا أعاد المفاتيح والفهارس القديمة بأسمائها ومنح `yawmi_api` القديمة، وأسقط `user_id` والسياسات و`users` و`owner_claims` والأدوار الثلاثة، وحذف `0005` من الدفتر؛ (3) إعادة الصورة السابقة.
- **الملاذ الأخير: الاسترجاع من النسخة المسبقة** (موافقة مستقلة؛ يفقد كل ما كُتب بعد النسخة). الـAPI موقوف، وبحاوية `postgres:16-alpine` على الشبكة `raqib_internal` تركّب `raqib_secrets` للقراءة و`yawmi_backups`:
  1. مطابقة البصمة: `sha256sum /backups/yawmi-pre-0005-<التاريخ>.dump` يساوي البصمة المسجلة في سجل التشغيل.
  2. تفريغ ما خلّفه `0005` خارج النسخة، في معاملة واحدة بـ`psql -v ON_ERROR_STOP=1 -1`: `DROP SCHEMA yawmi CASCADE;` (المخطط كله، ومعه `users` و`owner_claims` والدالتان والسياسات)، ثم دور `0021` إن وُجد (أحدث الأدوار، ولا يوجد إلا بعد الملحق و): `DO $drop$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'yawmi_backup') THEN DROP OWNED BY yawmi_backup; END IF; END $drop$;` و`DROP ROLE IF EXISTS yawmi_backup;`، ثم دور `0015` إن وُجد (ولا يوجد على قاعدة لم يُطبَّق فيها `0015`): `DO $drop$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'yawmi_account_delete') THEN DROP OWNED BY yawmi_account_delete; END IF; END $drop$;` و`DROP ROLE IF EXISTS yawmi_account_delete;`، ثم `DROP OWNED BY yawmi_user, yawmi_owner, yawmi_push_release;` و`DROP ROLE yawmi_owner;` و`DROP ROLE yawmi_user;` و`DROP ROLE yawmi_push_release;` (الأدوار ليست في النسخة، وبقاؤها يمنع إعادة تطبيق `0005` لاحقاً). ويبقى `yawmi_api`: منح النسخة المسترجعة تسمّيه. وتُمرَّر هذه الأوامر كلها إلى `psql` من ملف بـ`-f`، أو من heredoc فاصله مقتبس (`psql -v ON_ERROR_STOP=1 -1 <<'SQL'`، ثم الأوامر، ثم سطر `SQL` وحده)، لا بـ`-c` ونصه بين علامتي تنصيص مزدوجتين: هناك تستبدل الصدفة كل علامتي دولار متتاليتين برقم عمليتها، فيفسد الأمر.
  3. الاسترجاع كاملاً أو لا شيء، بمخرجات مكتومة (صف يرفضه Postgres يُطبع بنصه): `pg_restore --single-transaction --exit-on-error -d "$PGDATABASE" /backups/yawmi-pre-0005-<التاريخ>.dump > /dev/null 2>&1 || echo "yawmi-restore: the restore failed (nothing restored; schema yawmi stays dropped)"`، فيعود المخطط كما كان قبل `0005` بمنحه، وبدفتر ينتهي بـ`0004`. وإن فشل فالمعاملة الواحدة لا تُبقي شيئاً من النسخة، لكن القاعدة ليست كما كانت: مخطط `yawmi` والأدوار محذوفة منذ البند 2، فلا تقلع أي صورة حتى ينجح الاسترجاع؛ ويُعاد البند 3 بعد معرفة السبب (البصمة، أو مساحة القرص، أو إصدار `pg_restore`)، لا من السجل.
  4. التحقق: `SELECT string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;` ينتهي بـ`0004_local_goals.sql`، و`SELECT count(*) FROM yawmi.habits;` يساوي ما كان قبل الترحيل.
  5. إعادة منح المحمّلات بالترتيب 2 ثم 3 ثم 4، ثم إعادة الصورة السابقة.

  وبعد أن يكتب مستخدم ثانٍ بياناته لا رجوع إلا بهذا الاسترجاع، وهو يفقد بيانات غير المالك؛ لذا لا يُفتح التسجيل إلا بعد أسبوع من تشغيل المالك وحده.

**4هـ · محمّل 6: ترحيل `0006`، المرآة للمالك وحده — يحتاج موافقة المالك المستقلة.** المشروع `yawmi-loader` نفسه، وملف واحد: `deploy/compose/yawmi-db-6-mirror.yml`، ومتغيره `YAWMI_DB_HOST`. مرآة Notion (`raqib` و`yawmi_ro.notion_card_fields`) بيانات المالك وحده. كان `0002` و`0003` يمنحان دخول الواجهة `yawmi_api` القراءة منها، و`0005` أبقى ذلك. ويسحب `0006` هذه القراءة من `yawmi_api` ومن `yawmi_user` (دور كل مستخدم غير المالك): لا `USAGE` على المخططين ولا جدول ولا عمود. أما `yawmi_owner` فيبقى له ما منحه `0005` وحده، وهو ما كان `0002` يمنحه (الجداول الخمسة كاملة، وكل أعمدة `raqib.notion_cards` ما عدا `props`، وكل أعمدة `raqib.kpi_readings` ما عدا `note`، والعرض `yawmi_ro.notion_card_fields`). فمسار يتخطى التحول إلى دور المستأجر لا يقرأ المرآة، ومستخدم غير المالك لا يصلها حتى لو بلغ الاستعلام قاعدة البيانات.

**شرط الترتيب:** بعد محمّل 5 (4د)، ويتوقف الملف بنفسه إن لم يجد `0005` مسجلاً (`is not applied: run loader 5 first`). لا يحتاج إيقاف `yawmi-api`: الصورة الحالية تصل المرآة بدور المالك أصلاً، ولا تقرؤها بدور الواجهة.

ما يفعله الملف: يتحقق من تسجيل `0005` ← يطبّق `0006` (كله سحب منح، فهو آمن التكرار) ويسجّل سطر دفتره ← يتحقق للقراءة فقط ويفشل عند أي خلل: الفهرس يقول إن `yawmi_api` و`yawmi_user` لا يملكان شيئاً على المخططين، وبدور `yawmi_api` نفسه (`SET SESSION AUTHORIZATION`) قراءة `raqib.goals` مرفوضة، وبدور `yawmi_user` قراءة `yawmi_ro.notion_card_fields` مرفوضة، وبدور `yawmi_owner` القراءتان تنجحان وقراءة `props` مرفوضة. يعمل الملف كله في **كل** تشغيل.

- **المطبوع المتوقع:**

  ```text
  /tmp/0006.sql: OK
  <64 خانة سداسية>  /tmp/0006.sql
  yawmi-loader: 0006_owner_only_mirror.sql applied (idempotent: it runs every time)
  yawmi-verify migrations=…,0006_owner_only_mirror.sql
  NOTICE:  yawmi-verify mirror_grants=none
  NOTICE:  yawmi-verify api_mirror=denied
  NOTICE:  yawmi-verify user_mirror=denied
  yawmi-verify owner_goals=<عدد المخرجات في المرآة>
  yawmi-verify owner_card_fields=<عدد البطاقات>
  NOTICE:  yawmi-verify owner_props=denied
  yawmi-loader: mirror step done
  ```

- **إن فشل:** `is not applied: run loader 5 first` ← 4د ناقصة؛ `FAILED` بعد اسم `/tmp/0006.sql` ← الملف تغيّر بعد توليده (ملحق ب)؛ `mirror_grants=YES` أو `DENIED=NO` ← ما زال لأحد الدورين منح على المرآة، فيُقرأ ما أُعيد منحه وتُعاد المحاولة (الملف يسحبه من جديد).
- **تنبيه:** إعادة تطبيق `0002`، وتشغيل المحمّل 3 (قسم منحه يعطي العرض `yawmi_ro.notion_card_fields`)، يعيدان لـ`yawmi_api` قراءة المرآة. لذلك **بعد أي منهما يُشغَّل المحمّل 6 أخيراً**: الترتيب 2 ثم 3 ثم 4 ثم ملف الترحيل 5 ثم 6. **ولا يُترك الأمر للذاكرة:** (1) ملف فحص المحمّل 5 (`yawmi-db-5-verify.yml`) يفشل بصوت عالٍ، بعد تسجيل `0006`، بسطر `yawmi-verify api_mirror_grants=YES` إن كان لـ`yawmi_api` أو `yawmi_user` أي امتياز على المرآة، فيُشغَّل المحمّل 6 ثم يُعاد الفحص؛ وقبل تسجيل `0006` يطبع `api_mirror_grants=skipped` ولا يفشل. (2) عند إقلاع الواجهة يسجّل `yawmi.db` سطر خطأ بالمعنى نفسه (`yawmi-db-6-mirror.yml`)، ويُقلع مع ذلك، **ولا يرفض الإقلاع عمداً**: الصورة قد تُقلع قبل تشغيل المحمّل 6، وفي تلك الفترة يملك `yawmi_api` منح `0002` و`0003` عن حق، والرفض يُخرج الإنتاج القائم من الخدمة لحالة متوقعة ولا يضيف حماية (الصورة تصل المرآة بدور المالك أصلاً). وفحص المحمّل 2 لا يقرأ المرآة بدور `yawmi_api` بعد الآن (حُذف سطراه `api_reads_raqib_kpis` و`api_reads_v_journal_daily`)، وفحص قراءة المالك للمرآة في المحمّل 6.
- **التراجع** (موافقة مستقلة، قبل أي تراجع عن `0005`): تطبيق `api/db/migrations/down/0006_down.sql` بصلاحية المشرف بالطريقة نفسها المذكورة في تراجع `0005`. يعيد لـ`yawmi_api` منح `0002` و`0003` على المرآة كما كانت ويحذف سطر `0006` من الدفتر. ثم الصورة السابقة إن لزم.

**4و · تحويل المرآة ثم ترحيل `0010` (W3)، وما قبله وبعده من الملفات — يحتاج موافقة المالك المستقلة لكل عملية.** يُنفَّذ بالأمر `yawmi-admin migrate` وبالترتيب المفصَّل في **الخطوة 14**، لا بأوامر من هذا القسم. الغاية: يصير ما في مرآة Notion بيانات عادية في حساب المالك، ثم تُسحب عن الخادم صلاحيات المرآة ودور `yawmi_owner`، وتبلغ القاعدة كل ملفات الصورة الجديدة.

**لماذا ليس ترتيب الأسماء:** دفتر الإنتاج يقف عند `0004` (المحمّلان 5 و6 لم يُشغَّلا فيه، كما ثبت في البروفة W19، ملحق هـ). وتحويل المرآة يحتاج `0007` إلى `0009` (المهام والملاحظات والمخرجات المخصصة وأوزان الأهداف الفرعية)، ويرفض `0010` الاستمرار قبل التحويل، ويقف المشغّل عند أول ملف يُرفض فلا يبلغ `0012` وما بعده، والصورة الجديدة نفسها تحتاج `0013` و`0019`. فالترتيب: `--to 0009` ← تحويل المرآة ← `--to 0020`، **ولا تُشغَّل الصورة الجديدة على القاعدة إلا بعد اكتمال الأخير**.

**الترتيب (لا يتبدل):**

1. **إيقاف مزامنة رقيب** في n8n (تعطيل workflow المزامنة من الواجهة، دون حذف ودون إعادة تشغيل لـn8n). المزامنة تكتب في المرآة حتى توقف، وصف كتبته بعد التحويل لا يقابله شيء محلي، فيرفض `0010` الاستمرار فوق مرآة نمت بعد التحويل.
2. **نسخ احتياطية:** نسخة `raqib` الكاملة (الخطوة 1، والتحقق من `backup_ok`) وهي طريق العودة الوحيد إن رُفض `0010` بسبب صف جديد في المرآة لأن التحويل لا يُكرَّر فوق نتيجته، ونسخة `yawmi` وبصمتها (الخطوة 13).
3. **إيقاف `yawmi-api`** ثم `migrate --to 0009` (الخطوة 14، البندان 2 و3): يطبّق ما بين آخر سطر في الدفتر و`0009`، وعلى الإنتاج `0005` إلى `0009`.
4. **تحويل المرآة:** تجريبياً ثم فعلياً، من حاوية مؤقتة بدور `yawmi_api` وبالصورة الجديدة (الخطوة 14، البند 4)، لا من `yawmi-api` نفسها: الحارس (a) يرفض أي جلسة لـ`yawmi_api`. ومعرّف المالك هو الذي يطبعه `yawmi-admin users`. يطبع `name=count` لكل جدول وخطوة. التجريبي لا يكتب شيئاً وأعداده هي أعداد الفعلي. التشغيل الثاني بعد النجاح يقول إن المرآة حُوّلت ولا يغيّر شيئاً. ويرفض (خروج 1، ولا يُكتب شيء) إن بقي مرجع لا يقابله هدف أو بطاقة أو محطة، ويسمّي الجدول والعمود.
5. **`migrate --to 0020`** (الخطوة 14، البند 5): يطبّق `0010` (`api/db/migrations/0010_post_conversion.sql`) ثم `0012` إلى `0020` بالترتيب، ويكتب الأمر سطر دفتر كل ملف. يرفض `0010` بنفسه، ولا يغيّر شيئاً، في ثلاث حالات: ما زال لمخرج رمز من المرآة (يسمّي المستخدم)، أو لم يُحوَّل ما في المرآة، أو في المرآة صفوف كُتبت بعد التحويل. وهو يمسح رمز المرآة من مخرج عادة لمستخدم غير المالك (لم يحلّه شيء قط) ويطبع عددها، فتبقى العادة. ويحوّل ما اختاره كل مستخدم من أعمدة جداول الأهداف (`notion_edited_at` إلى `updated_at`، وحذف `pending`) كي لا يسقط اختياره إلى الافتراضي. وملفّه يصح تكراره: إن نجح ولم يُكتب سطر دفتره فإعادته لا تغيّر شيئاً.
6. **التحقق:** إقلاع الواجهة (الخطوة 16) بلا سطر خطأ `legacy raqib schema` (فحص الإقلاع في `yawmi.db.selfcheck`)، وقراءة `yawmi-admin users` و`devices`.

**بعد `0010`:** لا يُشغَّل محمّل 6 بعد اليوم (يشترط الدور الذي حُذف). وأي إعادة تشغيل للمحمّل 2 أو 3 تُرجع لـ`yawmi_api` قراءة المرآة، فيُشغَّل بعدها ملف `api/db/ops/post_conversion_revoke.sql` بصلاحية المشرف: يسحبها ويصح تكراره.

**ما يبقى بعد التحويل، وسؤال للمالك:** `events.payload` و`ai_insights.source_ids` يحتفظان بمراجع المرآة القديمة (سجل أحداث وبذور ردود لا إعدادات حية). والجدولان `import_runs` و`import_items` وعمودا `external_id` و`goal_ref_map` يبقيها الكود حتى يجري التحويل على الخادم، ثم يُنشأ ترحيل لاحق يحذفها. ولا يُحدَّد مصير الأولين قبل جواب المالك.

- **التراجع:** `api/db/migrations/down/0010_down.sql` يعيد الدور والمنح والجدولين فارغين، وبقية التحويل لا يُلغى إلا باسترجاع النسخة الاحتياطية.

- **ترحيل `0013` (W5، عمود `kind` في `breath_sessions`):** التراجع عنه (`api/db/migrations/down/0013_down.sql`) يحذف صفوف التأمل (`kind = 'meditation'`) لكل المستخدمين قبل إسقاط العمود، فهو فقدان بيانات لجلسات التأمل ولا يُشغَّل إلا بموافقة المالك الصريحة، ويصح تشغيله مرتين. أحداث `meditation_ended` تبقى في `events`، فبعد إعادة تطبيق `0013` تُعاد الصفوف بإسقاط تلك الأحداث من جديد بـ`project_event` في `yawmi.events.project` والاستعلام نفسه الذي يُدخل `breath_sessions` (`ON CONFLICT (user_id, id) DO NOTHING`، فالتكرار آمن). وتُعاد لكل مستخدم على حدة داخل نطاقه (كما يفعل `tenant_db`)، لأن ذلك الإدخال لا يذكر `user_id` ويأخذه من `yawmi.tenant_id()`: فإسقاطها من مجمّع المالك بلا نطاق يترك `user_id` فارغاً أو يفشل. ولا أمر `yawmi-admin` لذلك بعد، فيتولاها القائد.

## الخطوة 5 · وسم الإصدار وبناء الصورة

**يحتاج موافقة المالك المستقلة** (دفع وسم إلى GitHub، وفق قاعدة «لا push دون موافقة»).

```sh
git tag api-v0.4.4
git push origin api-v0.4.4
```

الوسم يوضع على commit مدموج في `main`، ويرفض سير العمل غيره قبل البناء. يبني `.github/workflows/api-image.yml` الصورة ويدفعها إلى `ghcr.io/nexgen94/yawmi-api:0.4.4` (خاصة، لأن المستودع خاص). وفيها شيفرة الإشعارات أصلاً، فلا وسم ثانٍ لها (11هـ). وقبل الدفع يتحقق من أن المستخدم داخل الصورة uid 10001، وأن `yawmi.main` يُستورد، وأن `yawmi-admin --help` يعمل.

- **المطبوع المتوقع:** مهمة `image` خضراء في تبويب Actions، وظهور الحزمة `yawmi-api` بوسم `0.4.4` في صفحة حزم المستودع.
- **قيد قائم (Issue #5):** GitHub Actions معطّل على مستوى الحساب (`startup_failure`)، ولا Docker على جهاز التطوير. فإلى أن يُحل لا تُبنى الصورة، وتتوقف الخطوات 6–10. بديل يحتاج موافقة مستقلة: بناء الصورة على الخادم نفسه من نسخة من مجلد `api/`، ووسمها باسم الصورة نفسه.
- **التراجع:** حذف الحزمة من صفحة الحزم، وحذف الوسم: `git push origin :refs/tags/api-v0.4.4` (موافقة مستقلة).

## الخطوة 6 · تسجيل GHCR من طرفية الخادم

**يحتاج موافقة المالك المستقلة.**

1. **المالك في GitHub:** إنشاء Personal access token (classic) بصلاحية `read:packages` وحدها، ومدة قصيرة.
2. **المالك في طرفية الخادم:** `docker login ghcr.io -u NexGen94`. يطلب الأمر كلمة المرور، فيكتب المالك الرمز بنفسه ولا يظهر على الشاشة. **لا يُكتب الرمز في أمر ولا في ملف ولا في المحادثة.**
3. سحب الصورة يدوياً، فلا يحتاج مدير Docker إلى بيانات الدخول بعد ذلك: الخدمتان في الملف عليهما `pull_policy: never`، فلا يحاول compose السحب أبداً، ويفشل المشروع برسالة واضحة إن غابت صورة محلياً:

   ```sh
   docker pull ghcr.io/nexgen94/yawmi-api:0.4.4
   docker image inspect ghcr.io/nexgen94/yawmi-api:0.4.4 --format '{{.Config.User}}'
   docker pull ghcr.io/nexgen94/yawmi-web:0.4.0
   docker image inspect ghcr.io/nexgen94/yawmi-web:0.4.0 --format '{{.Config.User}}'
   ```

   الصورتان تُسحبان في نافذة الدخول والخروج نفسها، لأن ملف compose يحوي الخدمتين، والمشروع لا يقوم إن غابت إحداهما (الحزمتان خاصتان ولا دخول مخزَّناً بعد الخروج). وصورة الويب تُبنى أولاً بالخطوة 11أ.

4. **آخر خطوة فرعية، تسجيل الخروج فور السحب:** `docker logout ghcr.io`. الرمز يبقى بعد `docker login` في `config.json` للمستخدم على الخادم إلى أن يُخرَج، وبعد السحب لا حاجة إليه. ثم يلغيه المالك من إعدادات GitHub إن لم يكن سيُعاد الاستعمال قريباً.

- **المطبوع المتوقع:** `Login Succeeded` (مع تنبيه أن بيانات الدخول تُحفظ في `config.json` للمستخدم)، ثم `Status: Downloaded newer image for ghcr.io/nexgen94/yawmi-api:0.4.4`، ثم `10001:10001`، وأخيراً `Removing login credentials for ghcr.io`. وللويب: `Status: Downloaded newer image for ghcr.io/nexgen94/yawmi-web:0.4.0` ثم `101`.
- **التراجع:** إن تعذّر إكمال السحب فيُنفَّذ تسجيل الخروج مع ذلك (الخطوة 4 أعلاه) قبل أي شيء. وإلغاء الرمز من إعدادات GitHub، و`docker rmi ghcr.io/nexgen94/yawmi-api:0.4.4 ghcr.io/nexgen94/yawmi-web:0.4.0`.

## الخطوة 7 · مشروع `yawmi-api`

**يحتاج موافقة المالك المستقلة.** إنشاء مشروع باسم `yawmi-api` في واجهة Hostinger من الملف `deploy/compose/yawmi-api.api.yml`، وكتابة المتغيرات من الجدول في § 0 (الأسرار منها بيد المالك وحده). **شرط مسبق:** صورة `yawmi-web:0.4.0` مبنيّة (11أ) ومسحوبة (الخطوة 6 أو 11ب) قبل هذه الخطوة؛ فالملف يحوي خدمتي `yawmi-api` و`yawmi-web` معاً. ملف compose يرفض النشر إن غاب `YAWMI_DB_HOST` أو `N8N_NETWORK` أو `YAWMI_JWT_SECRET` أو `YAWMI_API_HOST` أو `TRAEFIK_CERT_RESOLVER`. والخدمة نفسها ترفض الإقلاع إن قلّ `YAWMI_JWT_SECRET` عن 32 حرفاً. **وافتراضها `YAWMI_DB_NAME` صار `yawmi`:** قبل الانتقال (الخطوتان 14 و15) يُكتب `YAWMI_DB_NAME=raqib` صراحةً في متغيرات المشروع، وإلا طلب المشروع قاعدة لا وجود لها.

عند بدء الحاوية يقرأ المدخل `/usr/local/bin/yawmi-entrypoint` كلمة المرور من `/run/yawmi/yawmi_api_pw` ويرمّزها (percent-encoding) ويركّب `YAWMI_DATABASE_URL` في بيئة العملية فقط، ثم يشغّل `uvicorn`.

- **المطبوع المتوقع:**

  ```sh
  docker ps --filter name=yawmi-api --format '{{.Names}} {{.Status}}'
  docker ps --filter name=yawmi-web --format '{{.Names}} {{.Status}}'
  docker port yawmi-api
  docker logs --tail 20 yawmi-api
  ```

  الأول: `yawmi-api Up … (healthy)` خلال دقيقة تقريباً. والثاني: `yawmi-web Up … (healthy)`. والثالث: لا ناتج (لا منفذ منشور). والرابع: أسطر بدء `uvicorn` (`Application startup complete`) بلا كلمة مرور ولا رابط اتصال، ثم سطر وصول لكل طلب بالصيغة `<وقت> INFO yawmi.access GET /v1/health/live -> 200 …` (فحص الصحة الداخلي كل 30 ثانية).
- **إن لم تصل الحاوية إلى `healthy`:** `docker logs yawmi-api`. `password file is missing or unreadable` ← الخطوة 3 أو حذف الـvolume. `password authentication failed` ← كلمة المرور في الملف لا تطابق الدور: يُعاد تشغيل محمّل 2 فيزامنها.
- **التراجع:** إيقاف المشروع `yawmi-api` وحذفه من واجهة Hostinger (دون خيار حذف الـvolumes). لا أثر له على القاعدة ولا على n8n. **والتراجع إلى إصدار سابق للواجهة البرمجية وحدها** يحتاج صورة `yawmi-web` الموجودة في الملف حاضرة على الخادم أيضاً، وإلا فشل المشروع كله.

## الخطوة 8 · فحص الصحة

**يحتاج موافقة المالك المستقلة** (طلبات قراءة فقط).

```sh
curl -sS -w '\n%{http_code} ssl=%{ssl_verify_result}\n' "https://$YAWMI_API_HOST/v1/health/live"
```

- **المطبوع المتوقع:** `{"ok":true}` ثم `200 ssl=0` (الشهادة سارية). تأخر الشهادة بضع دقائق بعد أول نشر طبيعي: يُعاد الأمر.
- **إن فشل:** `404` بصفحة nginx (من حاوية `yawmi-web`) ← الطلب لم يصل إلى موجّه `yawmi-api`: إما الحاوية ليست `healthy` فأسقط Traefik موجّهها ووقع الطلب على موجّه الويب (يُفحص بـ`docker ps --filter name=yawmi-api` و`docker logs yawmi-api`)، وإما قاعدته أو أولويته لا تطابق؛ `404` من Traefik نفسه (لا nginx) ← المضيف في `YAWMI_API_HOST` لا يطابق أي موجّه؛ `502` ← الشبكة `N8N_NETWORK` خاطئة؛ خطأ شهادة ← `TRAEFIK_CERT_RESOLVER` لا يطابق اسم المُصدِر.
- **التراجع:** لا شيء.

**8أ · إثبات حد الإقران (مرة واحدة).** حد Traefik على `/v1/devices/pair` (10 في الدقيقة، ودفعة 5) لم يُحمَّل قبل اليوم، وخطأ في علامة يعني غيابه دون أثر في أي سجل. عشرون طلباً سريعاً بكود خاطئ:

```sh
for i in $(seq 1 20); do
  curl -sS -o /dev/null -w '%{http_code}\n' -X POST "https://$YAWMI_API_HOST/v1/devices/pair" \
    -H 'Content-Type: application/json' -d '{"code":"00000000","name":"rl-check","kind":"web"}'
done | sort | uniq -c
```

- **المطبوع المتوقع:** سطران تقريباً: بضعة `400` (الدفعة الأولى تصل إلى الخدمة فترفض الكود) والباقي `429` (أوقفها Traefik). غياب `429` كلياً يعني أن الحد لا يعمل: يُوقف النشر وتُراجع علامات `yawmi-rl-pair`. والخدمة نفسها ترفض بـ`429` أي عميل (عنوان IPv4 أو نطاق IPv6 من /48) بعد أكثر من 20 إقراناً فاشلاً في عشر دقائق، ولا تُبطل أي كود، والطلبات هنا 20 فلا تبلغ ذلك. ويُنتظر دقيقة قبل الخطوة 9 ليعود الحد كاملاً.
- **التراجع:** لا شيء (لا كود صالح يُستهلك، ولا يُكتب في القاعدة شيء).

## الخطوة 9 · كود إقران

**يحتاج موافقة المالك المستقلة.** الأمر يمر بالمدخل ليركّب رابط الاتصال، لأن `docker exec` المجرد لا يرث متغيرات المدخل:

```sh
docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin pair-code --kind web --user 00000000-0000-7000-8000-000000000001
```

الأنواع: `iphone` و`watch` و`web`. و`--user` مطلوب في كل أمر يعمل باسم مستخدم (`pair-code` و`service-token` و`import` و`parity` و`goals-source` و`link-user`): لا أمر يفترض المالك. وهنا المعرّف المحجوز للمالك، وهو ما كان الأمر يفترضه من قبل. أما `users` و`devices` و`revoke --id` فلا تأخذه.

- **المطبوع المتوقع:** ثمانية أرقام في سطر واحد (المخرج القياسي)، وفي مخرج الأخطاء: «الكود صالح 10 دقائق ولاستخدام واحد». لا يُلصق الكود في المحادثة. ولا شاشة إقران في التطبيق بعد، فالكود الأول يستهلكه فحص 9أ أدناه.
- **التراجع:** لا شيء. الكود ينتهي بعد 10 دقائق أو بأول استعمال.

**9أ · فحص بـ`curl`: أول طلب حقيقي.** أول مرة تمر فيها جمل الخدمة بصلاحيات الدور `yawmi_api` الحقيقية. يُقرن جهاز اختبار بنوع `web`، وتُحفظ القيم في متغيرات الطرفية فلا يُطبع رمز:

```sh
CODE="$(docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin pair-code --kind web --user 00000000-0000-7000-8000-000000000001)"
PAIR="$(curl -sS -X POST "https://$YAWMI_API_HOST/v1/devices/pair" -H 'Content-Type: application/json' \
  -d "{\"code\":\"$CODE\",\"name\":\"curl-smoke\",\"kind\":\"web\"}")"
TOKEN="$(printf '%s' "$PAIR" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')"
DEVICE_ID="$(printf '%s' "$PAIR" | sed -n 's/.*"device_id":"\([^"]*\)".*/\1/p')"
unset CODE PAIR
printf '%s\n' "$DEVICE_ID"; printf '%s' "$TOKEN" | awk -F. '{print NF}'

curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" "https://$YAWMI_API_HOST/v1/today"
curl -sS -H "Authorization: Bearer $TOKEN" "https://$YAWMI_API_HOST/v1/today" | grep -o '"code":' | wc -l

EVENT="{\"events\":[{\"id\":\"$(cat /proc/sys/kernel/random/uuid)\",\"type\":\"app_opened\",\"payload\":{},\"occurred_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}]}"
curl -sS -X POST "https://$YAWMI_API_HOST/v1/events" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$EVENT"; echo
curl -sS -X POST "https://$YAWMI_API_HOST/v1/events" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$EVENT"; echo

curl -sS -H "Authorization: Bearer $TOKEN" "https://$YAWMI_API_HOST/v1/habits" | grep -o '"code":' | wc -l

docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin revoke --id "$DEVICE_ID"
docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin devices
unset TOKEN DEVICE_ID EVENT
```

- **المطبوع المتوقع، بالترتيب:** معرّف الجهاز (UUID) ثم `3` (رمز الوصول ثلاثة أجزاء)؛ ثم `200` لـ`/v1/today` ثم `10` (عشر عادات في `habits_due`)؛ ثم `{"accepted":1,"duplicates":0}` لأول إرسال للحدث و`{"accepted":0,"duplicates":1}` لتكراره (الحدث نفسه بمعرّفه نفسه، فلا يُخزَّن مرتين)؛ ثم `10` لـ`/v1/habits`؛ ثم في مخرج الأخطاء «أُبطل الجهاز وحُذفت اشتراكات إشعاراته»؛ ثم جدول الأجهزة وفيه `curl-smoke` بعمود `revoked_at` مملوء.
- **إن فشل:** `500` في أي طلب ← غالباً صلاحية ناقصة للدور أو عمود لا يطابق: `docker logs --tail 50 yawmi-api` يسمّي الخطأ، ويُسجَّل في `FAILURES.md` ويُوقف النشر. `401` ← الرمز لم يُقرأ من رد الإقران (الكود انتهى أو استُهلك: يُعاد من أول سطر بكود جديد).
- **ما يبقى:** حدث `app_opened` واحد وصف جهاز `curl-smoke` مُبطَل، ولا يُحذفان (الدور لا يحذف من `events`). ورمز الوصول المنسوخ يبقى صالحاً حتى 15 دقيقة بعد الإبطال لأنه عديم الحالة، ثم ينتهي، ولا رمز تحديث يُجدّده.
- **التراجع:** لا شيء غير الإبطال الذي يتم في الفحص نفسه.

**9ب · ربط بيانات المالك بحسابه الحقيقي (أمر مشغّل لمرة واحدة، لا زر في التطبيق).** المالك مستخدم عادي: لا مسار عام ينقل ملكية البيانات (حُذف `POST /v1/auth/claim-owner`). **قبل الترقية:** يُفتح التطبيق المقترن القديم والجهاز متصل، ويُترك المتصفح القديم يرسل كل ما فيه حتى يفرغ صندوق الإرسال؛ فمخزن المتصفح قبل الحسابات لا يُنقل إلى أي حساب بعد الترقية، وما لم يُرسَل قبلها لا يصل. ثم تُنشر الترقية. **والتسجيل مغلق افتراضياً (`YAWMI_SIGNUP_OPEN=false` في الخادم، و`VITE_SIGNUP_OPEN` غير مضبوط في بناء الويب)، فالواجهة تطلب رابط البريد بـ`shouldCreateUser: false`: لا يُنشئ Supabase هوية لعنوان لا هوية له ولا يرسل إليه رابطاً، والنموذج يجيب بالجواب المحايد نفسه «إن كان للعنوان حساب فقد أُرسل رابط الدخول» فلا يكشف وجود الحساب. فطلب المالك رابطاً قبل البند 1 لا يصل منه بريد، ولا يُكتب له صف `users`، ولا يجد `link-user` حساباً يربطه (`not_found`).** فتُنشأ هويته من اللوحة أولاً، وتُنفَّذ قبل دخوله الأول هذه الخطوات بترتيبها، وكل تحديث للمشروع فيها بموافقة مستقلة:

1. ينشئ المشغّل هوية المالك في لوحة Supabase: Authentication ← Users ← Add user ← Create new user، ببريد المالك ومع تفعيل «Auto Confirm User» فيُعدّ البريد مؤكَّداً، وبكلمة مرور عشوائية طويلة لا تُحفظ ولا تُستعمل (الدخول برابط البريد وحده). لا «Send invitation»: رابط الدعوة لم يبدأه متصفح المالك، ومسار `/login/callback` لا يقبل إلا رابطاً بدأه المتصفح نفسه.
2. يقرأ معرّف هذه الهوية (`sub`، عمود User UID في القائمة نفسها) ويضعه قيمةً لـ`YAWMI_SIGNUP_ALLOWLIST` (يُضبط كما في البند 3؛ معرّفات فقط، لا بريد؛ ويشترط أن يكون تمرير المتغير في ملف compose قد وُضع، الملحق د). وهو غير معرّف صف `users` (وأمر `users` لا يطبع `sub` عن قصد).
3. يُضبط المتغير في متغيرات مشروع `yawmi-api` في واجهة Hostinger، ومعه `YAWMI_SUPABASE_URL` إن لم يكن مضبوطاً (§ 0)، في التحديث نفسه، ثم تحديث المشروع بموافقة، فيقلع الخادم بالقائمة الجديدة. إعادة تشغيل الحاوية لا تعيد قراءة البيئة (تبقى القيم القديمة)، فلا تكفي. والنتيجة المتوقعة: تعود الحاوية `healthy` وينجح فحص الخطوة 8. وقبل التحديث يرفض الخادم الهوية الجديدة بـ403 `signup_closed` ولا يُكتب لها صف.
4. ثم يطلب المالك رابط البريد من `/login` في تبويب عادي من المتصفح (على الحاسوب، أو Safari نفسه على الآيفون)، لا من أيقونة الشاشة الرئيسية، ويفتح الرابط من بريده على الجهاز نفسه وفي المتصفح نفسه الذي طلبه منه (الرابط لا يكتمل إلا في المتصفح الذي طلبه)، فيُنشأ له حساب عادي فارغ. والدخول من الأيقونة بعد ذلك في 11و. **إن لم يصل بريد خلال دقائق:** يُنتظر دقيقة على الأقل قبل أي طلب جديد، ولا يُطلب أكثر من مرتين في الساعة (للمشروع سقف بريد في الساعة): Supabase يرسل للعنوان الواحد بريداً في الدقيقة على الأكثر، والطلب المكرر داخل هذه المدة يُظهر إشعار «أُرسل» نفسه ولا يُرسل شيئاً. وهل خرج بريد فعلاً يُقرأ في Supabase ← Auth Logs. ثم يُقارن العنوان في Authentication ← Users بالعنوان المكتوب حرفاً حرفاً، وتُراجَع حالة الهوية فيها: يجب أن تظهر Confirmed. وإن كان العنوان هناك خطأً فالمعرّف `sub` في `YAWMI_SIGNUP_ALLOWLIST` لهوية خاطئة، قد يملك عنوانها غير المالك: تُحذف الهوية الخاطئة من Authentication ← Users أولاً، ثم تُنشأ الهوية الصحيحة (البند 1)، ثم يُعاد البندان 2 و3 بمعرّفها الجديد مكان القديم، فلا يبقى معرّفها في `YAWMI_SIGNUP_ALLOWLIST`، ومعهما تحديث المشروع. **وإن ظهرت على الشاشة «التسجيل بحسابات جديدة غير مفتوح الآن. الحسابات القائمة تدخل كما هي.» (403 `signup_closed`):** يُتحقق من المعرّف في متغيرات المشروع ومن أن المشروع حُدِّث (البند 3). **وإن ظهرت «تعذّر التحقق من الدخول، أو انتهت صلاحيته. الدخول من جديد يحلّ ذلك.» بعد فتح الرابط (401 عند تبادل الجلسة، لا 403):** فالغالب أن `YAWMI_SUPABASE_URL` غير مضبوط في متغيرات مشروع `yawmi-api` أو لا يطابق عنوان المشروع الذي بُنيت به الواجهة، فيُضبط ويُحدَّث المشروع (البند 3). وفي كل ذلك لا يُكتب شيء، فيُعاد الطلب.
5. ثم المعاينة والتنفيذ أدناه بالمعرّف نفسه.
6. بعد النجاح يُزال المعرّف من `YAWMI_SIGNUP_ALLOWLIST` (يصح تركه): الحساب المربوط صار حساباً قائماً فيدخل دائماً. والإزالة في متغيرات مشروع `yawmi-api` في واجهة Hostinger ثم تحديث المشروع بموافقة؛ إعادة تشغيل الحاوية لا تعيد قراءة البيئة. والنتيجة المتوقعة: تعود الحاوية `healthy` وينجح فحص الخطوة 8.

نسخة احتياطية قبل التنفيذ، بحسب `YAWMI_DB_NAME` وقتها: قبل الخطوة 16 (القاعدة `raqib`) نسخة الخطوة 1 · نسخة احتياطية؛ وبعد الخطوة 16 (القاعدة `yawmi`) نسخة يدوية كالخطوة 13 · نسخة احتياطية وبصمتها (`yawmi-backup` على `yawmi`، مع ملف `.sha256`). ثم معاينة، ثم التنفيذ:

```sh
docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin link-user --user <معرّف Supabase> --dry-run
docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin link-user --user <معرّف Supabase>
```

- **ما يفعله، في معاملة واحدة:** يرفض ما لم يكن الحساب موجوداً ونشطاً وبلا أي صف في أي جدول مملوك (يسمّي الجداول، ولا يطبع صفاً) وصف المالك غير مربوط بعد؛ ثم يحذف صف الحساب الفارغ، ويُبطل أجهزته وينقلها إلى صف المالك، ويُنهي أكواد إقرانه ويُحوّلها، ويربط `sub` والبريد بصف المالك. يتصل بالدور نفسه الذي تتصل به بقية أوامر `yawmi-admin` (`YAWMI_DATABASE_URL`).
- **المطبوع المتوقع:** «تشغيل تجريبي: لم يُكتب شيء…» ثم سطر `email=… created_at=…` (بريد الحساب، فلا يُلصق ناتج المعاينة في محادثة) ثم `devices=… active_devices=… pairing_codes=…` للمعاينة؛ و«رُبط حساب المالك بالحساب…» ثم سطر العدّ نفسه للتنفيذ. التشغيل الثاني بعد النجاح يقول إن الحساب مربوط من قبل ويخرج بـ0 ولا يغيّر شيئاً. وأي رفض يخرج بـ1 بسببه. **وفي W20 يُشغَّل الأمر بملف `deploy/compose/yawmi-link-user.yml` على مشروع `yawmi-loader`، لا بـ`docker exec`**: لا يطبع إلا سطر العدّ وسطر الخروج، كما ثبت في البروفة (ملحق هـ، هـ2).
- **بعده:** يدخل المالك من جديد، فتُنشأ له جلسة على صف المالك، لأن الأمر يُبطل أجهزة الحساب الفارغ (أجهزة الحساب الفارغ أُبطلت وانتقلت إلى صف المالك).
- **التراجع:** لا أمر عكسي؛ ولذلك المعاينة أولاً. الرجوع باسترجاع النسخة المأخوذة قبل التنفيذ، بموافقة مستقلة، بحسب `YAWMI_DB_NAME` وقتها: قبل الخطوة 16 نسخة الخطوة 1 · نسخة احتياطية (القاعدة `raqib`)؛ وبعد الخطوة 16 النسخة اليدوية المأخوذة كالخطوة 13 · نسخة احتياطية وبصمتها (بملف `.sha256`)، وتُسترجع كما في الخطوة 17 · الاسترجاع من النسخة الاحتياطية.

## الخطوة 10 · رمز خدمة

**يحتاج موافقة المالك المستقلة.** **عند الحاجة فقط، لا ضمن التسلسل:** لا workflow يستدعي الخدمة اليوم، وإبطال جهاز يتم بالأداة `yawmi-admin revoke` (9أ) بلا رمز. الحاجة الوحيدة المعروفة فحص المفتاح العام في 11هـ. والرمز يُحفظ في متغير في طرفية الخادم، ولا يُطبع:

```sh
SERVICE_TOKEN="$(docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin service-token --name on-demand --ttl-hours 1 --user 00000000-0000-7000-8000-000000000001)"
printf '%s' "$SERVICE_TOKEN" | awk -F. '{print NF}'
```

- **المطبوع المتوقع:** في مخرج الأخطاء: «سُجّل جهاز الخدمة، والرمز صالح 1 ساعة، ولا يُعرض مرة ثانية»، ثم `3` (الرمز ثلاثة أجزاء تفصلها نقطتان). ولا رمز تحديث له. وبعد الاستعمال: `unset SERVICE_TOKEN`.
- **لا يُخزَّن** في n8n ولا في ملف ولا في المحادثة. وإن احتاج workflow لاحقاً رمزاً دائماً فذلك قرار مستقل.
- **التراجع:** `yawmi-admin revoke --id <معرّف جهاز الخدمة>` يقطعه فوراً: الخادم يقرأ صف جهاز الخدمة مع كل طلب، فالرمز المُبطَل أو الذي لا صف له يُرفض بـ401 قبل انتهائه. ولا يقرأ رمز الخدمة سجل الأحداث (`GET /v1/events` لأجهزة المستخدم وحدها). وتسريب `YAWMI_JWT_SECRET` نفسه إجراؤه في ملحق ج: تدوير السر وإبطال كل جهاز حي معاً. والصلاحية هنا ساعة واحدة (الافتراضي يوم، والأقصى سنة).

## الخطوة 11 · الويب (`yawmi-web`) على المضيف نفسه

**كل عملية فرعية يحتاج موافقة المالك المستقلة. لم يُنفَّذ منها شيء. 11أ و11ب تسبقان الخطوة 7، لأن ملف المشروع يحوي خدمة `yawmi-web`.** تُخدَم الحزمة الأمامية من حاوية nginx غير مميّزة (منفذ 8080، مستخدم 101) على مضيف الواجهة نفسه: Traefik يوجّه `/v1` إلى `yawmi-api` (الأولوية 100، و200 للإقران) وكل ما عداه إلى `yawmi-web` (الأولوية 1). فلا CORS ولا مضيف ثانٍ: الخدمة بلا volume، وتستعمل `YAWMI_API_HOST` و`N8N_NETWORK` و`TRAEFIK_*` الموجودة، ومتغيراها `YAWMI_SUPABASE_ORIGIN` و`YAWMI_AUTH_CAPTCHA`، وكلاهما اختياري (§ 0).

**الدخول بحساب (#66).** تُبنى الصورة بمتغيرات المستودع (لا الأسرار) `YAWMI_SUPABASE_URL` و`YAWMI_SUPABASE_PUBLISHABLE_KEY` و`YAWMI_AUTH_PROVIDERS` و`YAWMI_SIGNUP_OPEN` (غير مضبوط يعني مغلقاً حتى W21، الملحق د)، فيمررها `web-image.yml` إلى البناء بأسماء `VITE_*`. والمفتاح هو المفتاح القابل للنشر وحده، أما مفتاح `sb_secret_` فترفضه الواجهة. وعند الإقلاع يكتب `docker/40-yawmi-csp.sh` ترويسات الأمن في `/tmp`: السياسة المبنية كما هي، يضاف إليها أصل `YAWMI_SUPABASE_ORIGIN` وحده إلى `connect-src`. وفي Supabase يُضاف `https://<مضيف الواجهة>/login/callback` إلى قائمة عناوين إعادة التوجيه.

القواعد التي تفرضها `web/nginx.conf` (ويفحصها `web/tests/nginx.test.ts`):

- `/sw.js` و`/index.html` و`/manifest.webmanifest` وكل ملف خارج `/assets/`: `Cache-Control: no-cache`، فيصل الإصدار الجديد عند أول فتح.
- `/assets/` (ملفات ببصمة المحتوى): `public, max-age=31536000, immutable`، والملف الناقص يعيد 404 لا `index.html`.
- `/v1` لا يُخدَم هنا أبداً: إن وصل طلب إليه فالرد 404 (خطأ توجيه ظاهر، لا قشرة التطبيق).
- **HSTS** (`Strict-Transport-Security`) لا تُرسله حاوية الويب، لأن TLS ينتهي عند Traefik: يأتي من وسيطَي الترويسات في ملف المشروع (`yawmi-hdr` لموجّهَي `/v1` و`yawmi-web-hdr` لموجّه الويب: سنة كاملة مع النطاقات الفرعية، و`nosniff`، و`Referrer-Policy: no-referrer`). يسري عند تحديث المشروع (الخطوة 7)، وهو بموافقة مستقلة.
- ردود `yawmi-api` نفسها تحمل `Cache-Control: no-store` و`X-Content-Type-Options: nosniff` و`Referrer-Policy: no-referrer`، ولا تعرض `/docs` ولا `/redoc` ولا `/openapi.json` (العقد في `openapi/openapi.json`).
- على كل رد: `Content-Security-Policy` (`default-src 'self'` و`connect-src 'self'` و`base-uri 'self'` و`form-action 'self'` و`frame-ancestors 'none'`…) و`X-Content-Type-Options: nosniff` و`Referrer-Policy: no-referrer`.

**11أ · الوسم والبناء.** (موافقة، دفع وسم) `git tag web-v0.4.0 && git push origin web-v0.4.0`، والوسم على commit مدموج في `main` (يرفض سير العمل غيره قبل البناء). يبني `.github/workflows/web-image.yml` الصورة (ومرحلة البناء تفشل إن تجاوز جافاسكربت التحميل الأول 80 كيلوبايت gzip)، ثم يشغّلها ويفحص الترويسات وقواعد التخزين المؤقت وuid 101 قبل الدفع إلى `ghcr.io/nexgen94/yawmi-web:0.4.0`. القيد القائم: Actions معطّل (Issue #5) ولا Docker على جهاز التطوير، فإلى أن يُحل لا تُبنى الصورة. التراجع: حذف الحزمة والوسم (`git push origin :refs/tags/web-v0.4.0`).

**11ب · السحب.** (موافقة) يتم داخل الخطوة 6، في نافذة الدخول والخروج نفسها لصورة `yawmi-api`: `docker login ghcr.io` بـPAT قراءة فقط يكتبه المالك بنفسه، ثم `docker pull ghcr.io/nexgen94/yawmi-web:0.4.0`، ثم `docker logout ghcr.io` فوراً. التراجع: `docker logout ghcr.io` وإلغاء الرمز من GitHub، و`docker rmi ghcr.io/nexgen94/yawmi-web:0.4.0` (على ألا يكون مشروع قائم يستعملها).

**11ج · التحديث اللاحق.** (موافقة) أول نشر للويب يحدث مع المشروع في الخطوة 7. وإصدار الويب التالي: وسم `web-vX.Y.Z` جديد، ثم سحبه (11ب) ثم تغيير وسم `yawmi-web` في الملف وتحديث المشروع. التراجع: إعادة الوسم السابق وتحديث المشروع (والصورة السابقة ما زالت محلية). وللتراجع عن الخدمة نفسها: حذف خدمة `yawmi-web` من الملف وتحديث المشروع، فيعود المضيف إلى الواجهة البرمجية وحدها. وإن بقيت حاوية `yawmi-web` تعمل بعد التحديث (قد يترك مدير Hostinger الحاويات اليتيمة) فتُوقف وتُحذف: `docker rm -f yawmi-web`، **بموافقة مستقلة**. ولا أثر على القاعدة ولا على n8n.

**11د · فحص (قراءة فقط، موافقة):**

```sh
curl -sSI "https://$YAWMI_API_HOST/"            | grep -i -e '^HTTP' -e '^cache-control' -e '^content-security-policy'
curl -sSI "https://$YAWMI_API_HOST/sw.js"       | grep -i -e '^HTTP' -e '^cache-control'
curl -sS  "https://$YAWMI_API_HOST/v1/health/live"
```

- **المطبوع المتوقع:** `200` و`cache-control: no-cache` وسياسة CSP للأولين، و`{"ok":true}` للثالث (لو عاد 404 من nginx فتوجيه `/v1` خاطئ: قاعدة `yawmi-api` أو أولويتها).
- **إن فشل:** `404` على `/` ← قاعدة `yawmi-web` أو `YAWMI_API_HOST`؛ وعودة 404 من Traefik نفسه (لا من nginx) تعني غالباً أن الحاوية ليست `healthy` فسقط موجّهها، و`502` أن الشبكة خاطئة؛ ويُفحص الاثنان بـ`docker ps --filter name=yawmi-web` و`docker logs yawmi-web`.

**11هـ · الإشعارات (موافقة لكل عملية):** شيفرة الإشعارات في الصورة الأولى أصلاً، فلا وسم جديد: ملف `deploy/compose/yawmi-vapid-keygen.yml` يسمّي وسم صورة `yawmi-api` نفسه الذي في `yawmi-api.api.yml` (`0.4.0` لإصدار W20، المسحوبة في الخطوة 6)، ويُغيَّر الوسم في الملفين معاً عند كل إصدار. تشغيل مشروع لمرة واحدة من `deploy/compose/yawmi-vapid-keygen.yml` (الصورة نفسها، بلا شبكة، ويقرأ ويكتب volume الأسرار فقط؛ ومسار المفتاح من متغير `YAWMI_VAPID_PRIVATE_KEY_FILE` في الملف نفسه، لا من سطر الأوامر، ويُرفض أي مسار خارج `/run/yawmi`): يكتب `vapid_private.pem` (P-256، المالك root والمجموعة 10001، الوضع 0640) إن غاب ويبقيه إن وُجد، ويطبع المفتاح العام فقط، ولا يطبع الخاص ولا يسجّله؛ وتكراره آمن. ثم يضيف المالك بيده في متغيرات المشروع `YAWMI_VAPID_SUBJECT` (بالصيغة `mailto:` ببريد على نطاق حقيقي مملوك) و`YAWMI_PUSH_ENABLED=true` (الملف يمرّرهما ومسار المفتاح `/run/yawmi/vapid_private.pem`)؛ والخدمة ترفض الإقلاع إن فُعّلت الإشعارات والمفتاح أو العنوان غائب. أما عنوان لا يبدأ بـ`mailto:` بعد تنظيفه (تُحذف المسافات وعلامات الاتجاه الخفية وعلامات التنصيص، ويُصغَّر `MAILTO:`) فيُطفئ الإشعارات وحدها ويكتب في السجل سطر `push is off: …`، ولا يوقف الخدمة (FAILURES 2026-12-19). وتُكتب القيمة باليد لا بالنسخ من نص عربي. والتحقق: `GET /v1/push/vapid-public-key` بترويسة `Authorization: Bearer "$SERVICE_TOKEN"` ورمز خدمة صالح ساعة يُصدَر لهذا الغرض (الخطوة 10؛ أي رمز جهاز غير ملغى يصلح؛ ومن دونه 401)، يبقى في متغير في طرفية الخادم ولا يُلصق في المحادثة، فيعيد المفتاح نفسه الذي طُبع. خدمات الدفع المسموح بها قائمة في متغير المشروع الاختياري `YAWMI_PUSH_HOSTS` (يمرّره الملف؛ فارغاً يبقى الافتراضي: Apple وFCM وMozilla وWindows؛ وإن كُتب فقائمة أسماء نطاقات مفصولة بفواصل، كل اسم بحرفين أو أكثر من المقاطع وبلا نجمة)، ولا يتصل الخادم بغيرها ولا بعنوان غير عام؛ واسم مشوّه فيها يمنع الإقلاع والإشعارات مفعّلة، ويُهمَل وهي معطّلة. التراجع: حذف المتغيرين من المشروع وإعادة النشر (يبقى مفتاح VAPID الخاص في volume الأسرار ولا يُطبع)، وحذف مشروع `yawmi-vapid-keygen` المنتهي.

**11و · على الآيفون (المالك):** Safari ← المضيف ← مشاركة ← «إضافة إلى الشاشة الرئيسية». **من الأيقونة لا من Safari** (التخزين منفصل). ثم شاشة الإقران `/pair` في التطبيق: يُصدَر له كود جديد بالخطوة 9 بنوع `web` (الكود الأول استهلكه فحص 9أ)، ويُكتب في الشاشة فيُقرن الجهاز. وبعد الإقران، من «الإعدادات» ← «الإشعارات والتذكيرات» ← «تفعيل الإشعارات» (من الأيقونة؛ وفي متصفح سطح المكتب تكفي علامة التبويب). تُفحص على الجهاز قبل الاعتماد عليها: (1) يظهر الإشعار والتطبيق مغلق، ويُقرأ من اليمين إلى اليسار؛ (2) أي طريق عرضه: الصيغة التصريحية (يعرضه Safari دون العامل) أم العامل الاحتياطي؛ (3) النقر يفتح التطبيق على `/`؛ (4) شارة الأيقونة تعرض العدد الصحيح، مع العلم بقبول هذا عن قصد: لا شاشة تمسح الشارة بعد، فتبقى حتى الإشعار التالي؛ (5) حذف التطبيق من الشاشة الرئيسية يجعل الإرسال التالي 410 ويُحذف صف الاشتراك. وإن فشل النقر أو الشارة، فالبديل: `navigate` مطلق مبني من أصل عام مُعدّ، و`app_badge` نصاً، ثم إعادة الفحص. التراجع: حذف التطبيق من الشاشة الرئيسية، ثم معرفة معرّف الجهاز بـ`docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin devices` وإبطاله بـ`docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin revoke --id <المعرّف>` (بلا رمز خدمة)، فتُحذف اشتراكاته معه في المعاملة نفسها.

## الخطوة 12 · صورة النسخ الاحتياطي ومشروع `yawmi-backup`

**يحتاج موافقة المالك المستقلة** لكل عملية على حدة: بناء الصورة، ثم دفعها، ثم إنشاء الـvolume، ثم إنشاء الشبكة، ثم المشروع.

الغاية: نسخة احتياطية يومية مشفّرة لمخطط `yawmi` وحده (لا لمخطط `raqib` الذي هو لمنتج آخر)، يُجرَّب استرجاعها قبل التشفير، وتُنسخ خارج الخادم بـ`rclone`. الملفات: `deploy/backup/Dockerfile` و`deploy/backup/backup.sh` و`deploy/backup/scheduler.sh` و`deploy/compose/yawmi-backup.yml`. مدير Docker بلا cron، فالحاوية تنام حتى ساعة التشغيل ثم تعمل (`YAWMI_BACKUP_AT` بتوقيت مكة، ثابتة: ساعة تشغيل لا منطقة مستخدم).

1. **بناء الصورة ودفعها: إنشاء الوسم ينتظر المالك (D-138).** وسوم الصور خارج ما ينفّذه الفريق. تبني CI الصورة للفحص في كل تغيير دون دفعها (`api-tests.yml`)، وتدفعها `.github/workflows/backup-image.yml` حين يُدفع وسم `backup-vX.Y.Z` على commit في main، بالوسم المكتوب حرفياً في `yawmi-backup.yml` (حالياً `0.1.0`)، وترفض أي وسم آخر. فلا يُبنى شيء على جهاز المالك ولا يُكتب رمز في أي مكان: الدفع برمز الـworkflow نفسه. ويُدفع الوسم بموافقة المالك:

   ```sh
   git tag backup-v0.1.0 origin/main
   git push origin backup-v0.1.0
   ```

   ثم تُسحب على الخادم بتسجيل دخول جديد ثم خروج كما في الخطوة 6، لأن الملف يحمل `pull_policy: never`:

   ```sh
   docker pull ghcr.io/nexgen94/yawmi-backup:0.1.0
   ```

   فيها `age` و`rclone` و`curl` بإصدارات مثبّتة وقت البناء، ولا يُنزَّل شيء عند التشغيل. والملف يحمل `pull_policy: never` فلا يسحب compose شيئاً.
2. **مفتاح التشفير (المالك، على جهازه لا على الخادم):** `age-keygen -o age.key`. السطر الذي يبدأ بـ`age1` هو المفتاح العام، ويُكتب في `YAWMI_BACKUP_AGE_RECIPIENT` (ليس سراً). **المفتاح الخاص (الملف `age.key`) عند المالك وحده**: يُحفظ في مكانين خارج الخادم، ولا يمر بمحادثة ولا بمستودع ولا بأي volume. بفقده لا تُقرأ أي نسخة.
3. **الـvolumes والمالك:** الحاوية تعمل بالمستخدم `70:70` (مستخدم `postgres` في الصورة)، لأن ملف كلمة المرور `admin_pw` مالكه `70:70` بنمط `0400` كما أنشأه إعداد Postgres الأول، والجذر مع إسقاط كل القدرات لا يقرؤه. فكل volume تكتبه أو تقرؤه يجب أن يكون لـ`70:70`، وكل ملف تضعه يدوياً فيه كذلك بنمط `0400`. لا تُكتب النسخ اليومية في `yawmi_backups`: مالكه الجذر وتكتب فيه محمّلات الترحيل بالجذر دون قدرات (فلا يصح تغيير مالكه)، فيُنشأ لها `yawmi_backup_daily`، وفيه النسخ المشفّرة، ولوقت قصير ملف الانتقال غير المشفّر (الخطوة 15) يُحذف باسمه بعد الانتقال، وكذلك ملفا `yawmi-dump.yml` و`yawmi-restore-dump.yml` (بالمستخدم `70:70` دون قدرات إضافية، يكتب الأول الملف بنمط `0400` ويقرؤه الثاني للقراءة فقط). وملف `yawmi-dump.yml` غير مشفّر أيضاً، وحاوية `yawmi-backup` التي تصل إلى الإنترنت تحمّل هذا الـvolume للكتابة، فيُحذف باسمه الذي طبعه حال الفراغ منه، بالأمر نفسه الذي يحذف ملف الانتقال (`docker exec yawmi-backup rm /backups/yawmi-<db>-<UTC>.dump`) ضمن موافقة الخطوة التي استعملته. أولاً يُتحقق من مالك الملف على الخادم الحي (سؤال مفتوح 2): يجب أن يطبع `70 70`، وإن طبع غيره فيتوقف التنفيذ ويُرفع السؤال للمالك:

   ```sh
   docker run --rm -v raqib_secrets:/s:ro --entrypoint ls ghcr.io/nexgen94/yawmi-backup:0.1.0 -ldn /s/admin_pw
   ```

   ثم volume النسخ، وvolume الإعداد الذي يضبط المالك `rclone` فيه بنفسه (المفاتيح تُكتب في طرفية الخادم لا في المحادثة)، وكل ملف فيه يُسلَّم إلى `70:70` بنمط `0400` لأن `umask` الجذر لا يجعله قابلاً للقراءة لغيره:

   ```sh
   docker volume create yawmi_backup_daily
   docker run --rm --user 0 -v yawmi_backup_daily:/backups --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c 'chown 70:70 /backups && chmod 0700 /backups'
   docker volume create yawmi_backup_cfg
   docker run --rm -it --log-driver none --user 0 -v yawmi_backup_cfg:/cfg --entrypoint rclone ghcr.io/nexgen94/yawmi-backup:0.1.0 config --config /cfg/rclone.conf
   docker run --rm --user 0 -v yawmi_backup_cfg:/cfg --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c 'chown 70:70 /cfg/rclone.conf && chmod 0400 /cfg/rclone.conf'
   ```

   ثم شبكة الخروج: `raqib_internal` مُعلنة `internal: true` فلا طريق منها إلى الخارج، فلا يبلغ `rclone copy` الوجهة ولا يبلغ `curl` رابط الإنذار. فللحاوية شبكة ثانية خاصة بها، جسر عادي **بلا `--internal`**، وليست شبكة n8n (لا يُشارك n8n شبكته مع ما لا يخصه)؛ وتبقى `raqib_internal` لـPostgres وحده. ثم يُتحقق أنها ليست داخلية، فيُطبع `false`:

   ```sh
   docker network create yawmi_backup_egress
   docker network inspect yawmi_backup_egress --format '{{.Internal}}'
   ```

   **نوع الوجهة:** وجهة بمفتاح ثابت (S3 أو B2 أو R2 مثلاً)، لا وجهة OAuth تتجدد رموزها: ملف `rclone.conf` مركّب للقراءة فقط بنمط `0400`، فلا يقدر `rclone` على حفظ رمز متجدد فيه، فتفشل النسخ خارج الخادم بعد انتهاء الرمز. وذاكرة `rclone` المؤقتة في `/tmp` (`RCLONE_CACHE_DIR=/tmp/rclone` في ملف المشروع) لا في الـvolume. **ما يخرج من الخادم غير مشفّر:** ملف `.counts` (عدد صفوف كل جدول) يخرج من الخادم غير مشفّر مع `.dump.age` و`.sha256`؛ هو أعداد لا محتوى، لكنه يكشف حجم كل جدول لمن يقرأ الوجهة.

   اسم الـremote الذي ينشئه المالك هو ما يُكتب في `YAWMI_BACKUP_REMOTE` بالصيغة `<الاسم>:<المسار>`. وإلى أن يُضبط تنجح النسخة محلياً ويُطبع في كل تشغيل `alert=offsite_missing`. وملف رابط الإنذار `alert_webhook` يوضع في الـvolume نفسه في الخطوة 18. وإن بقي `/backups` لغير `70:70` رفض التشغيل بسطر `is not a folder this user can write` و`alert=backup_failed` قبل أي عمل.
4. **المشروع:** إنشاء `yawmi-backup` في واجهة Hostinger من `deploy/compose/yawmi-backup.pre-0021.yml` (يدخل بالمدير؛ و`deploy/compose/yawmi-backup.yml` يحل محله في الملحق و، فالدور `yawmi_backup` لا يوجد قبل `0021`)، بالمتغيرات `YAWMI_DB_HOST` و`YAWMI_BACKUP_AGE_RECIPIENT` وما يلزم من `YAWMI_BACKUP_AT` و`YAWMI_BACKUP_KEEP` و`YAWMI_BACKUP_REMOTE` و`YAWMI_BACKUP_REMOTE_KEEP_DAYS` و`RAQIB_NETWORK`، و**`YAWMI_DB_NAME=raqib` صراحةً حتى الخطوة 16**: افتراضيه `yawmi` ولا وجود لتلك القاعدة قبل الانتقال، فيفشل أول تشغيل.
5. **فحص الخروج، الشطر الأول (الإنذار):** الحاوية تصل إلى رابط الإنذار من شبكتها الثانية. إنذار تجريبي `{"kind":"test"}`: الرابط يُقرأ داخل الحاوية من الملف إلى `curl` من مدخله القياسي فلا يظهر في سطر أمر ولا سجل، ولا يُطبع إلا رمز HTTP (`200` أو ما في معناه من `2xx`؛ و`000` ← لا خروج):

   ```sh
   docker exec yawmi-backup sh -c 'printf "url = \"%s\"\n" "$(cat "$YAWMI_ALERT_WEBHOOK_FILE")" | curl -sS -m 10 -K - -H "Content-Type: application/json" -d "{\"kind\":\"test\"}" -o /dev/null -w "%{http_code}\n"'
   ```

   يُجرى متى وُضع ملف `alert_webhook` (أمره في الخطوة 18)، ويُعاد في آخر الخطوة 18. والشطر الثاني (الوجهة) في الخطوة 13 بعد أول نسخة، لأن وجهة صحيحة تكون فارغة قبلها. ولا تُعدّ الخطوة 13 منتهية وأحد الشطرين مضبوط ولم يجتز فحصه.

- **المطبوع المتوقع:** `docker ps --filter name=yawmi-backup --format '{{.Names}} {{.Status}}'` يطبع `yawmi-backup Up …`، وفي `docker logs yawmi-backup` سطر `yawmi-backup: scheduler started, daily at 03:30 Mecca time` (أو الساعة المضبوطة). `YAWMI_BACKUP_AT must look like 03:30` ← قيمة الساعة معطوبة.
- **ما تحمله الحاوية:** في هذه الخطوة كلمة مرور `raqib_admin` (مدير) طوال تشغيلها، تقرؤها يومياً من الـvolume كما تفعل المحمّلات. وقرر المالك دوراً أضيق (D-151، C-13): الدور `yawmi_backup` من الترحيل `0021`، يقرأ مخطط `yawmi` ولا يكتب فيه، ويُنقل إليه المشروع بالملحق و بعد الانتقال إلى قاعدة `yawmi`، فلا يبقى `raqib_secrets` مركّباً فيها. والحاوية تعمل بالمستخدم `70:70` (لا جذراً أبداً) مع إسقاط كل القدرات، وعلى `read_only`، وبحد 256 ميغابايت ونصف معالج.
- **سقف حجم النسخة:** الـdump غير المشفّر يُكتب في `/tmp`، وهو tmpfs بحد 128 ميغابايت تُحسب صفحاته من ذاكرة الحاوية (`mem_limit` 256 ميغابايت)، ويبقى الباقي لـ`pg_dump` و`age` و`rclone` (و`/var/lib/postgresql/data` tmpfs بحد 8 ميغابايت لا يُكتب فيه). والحد يُحسب على نسختين غير مشفّرتين معاً: النسخة اليومية عند `YAWMI_BACKUP_AT` تكتب واحدة، واختبار الاسترجاع (الخطوة 17) يفك أخرى في `/tmp` نفسه؛ فتُجرى الخطوة 17 بعيداً عن `YAWMI_BACKUP_AT` ويُنهى تنظيفها قبله، ومع ذلك يبقى الحد لنسختين احتياطاً لتشغيل يدوي أو متأخر. فإن قارب حجم `.dump.age` في `/backups` 50 ميغابايت (`docker exec yawmi-backup ls -l /backups`) يُرفع حد `/tmp` و`mem_limit` معاً في ملف المشروع بقرار مكتوب سببه، قبل أن يفشل تشغيل بنقص المساحة.
- **التراجع:** إيقاف المشروع `yawmi-backup` وحذفه (دون خيار حذف الـvolumes)، وما في `yawmi_backup_daily` يبقى. ثم `docker network rm yawmi_backup_egress` بعد حذف المشروع، و`docker rmi` للصورة إن لزم. و`yawmi_backup_cfg` (فيه مفتاح الوجهة) ومفتاح الوجهة عند المزوّد يبقيان صراحةً ما دام النسخ خارج الخادم مقصوداً؛ فإن قرر المالك إنهاءه: `docker volume rm yawmi_backup_cfg` بموافقة مستقلة، ثم يُلغي المفتاح عند المزوّد بنفسه. لا شيء في القاعدة تغيّر.

## الخطوة 13 · نسخة احتياطية وبصمتها

**يحتاج موافقة المالك المستقلة.** الغاية: ملف نسخة وبصمته، يطلبهما أمر `migrate` (الحارس (b) في الخطوة 14) وملفا الانتقال في الخطوة 15، فلا يبدأ ترحيل ولا انتقال بلا نسخة معروفة البصمة. **نسختان قبل الخطوة 14**، لأن نسخة `yawmi` تحمل مخطط `yawmi` وحده ولا تحمل المرآة (مخطط `raqib`): نسخة `raqib` الكاملة (الخطوة 1، وفحص `backup_ok`) هي طريق العودة بعد تحويل المرآة، ونسخة `yawmi` هذه هي التي تُؤخذ بصمتها. وتُؤخذ والواجهة لم تُوقَف بعد إن لزم، لكن التي تُعطى للخطوة 14 تُؤخذ بعد إيقافها لتطابق ما سيُرحَّل.

```sh
docker exec yawmi-backup /bin/sh /opt/yawmi-backup/backup.sh
docker exec yawmi-backup sh -c 'ls -1 /backups | grep -E "^yawmi-[0-9]{8}T[0-9]{6}\.(dump\.age|sha256|counts)$"'
```

ما يفعله `backup.sh`: يرفض العمل بلا مفتاح عام (لا يكتب نسخة غير مشفّرة أبداً) ← `pg_dump -Fc -n yawmi` إلى tmpfs ← استرجاع تجريبي في قاعدة مؤقتة `yawmi_restore_check` ومقارنة أعداد كل جدول بأعداد النسخة نفسها (تُعدّ من الـdump لا من القاعدة الحية، فما تكتبه الواجهة أثناء التشغيل ليس اختلافاً) ثم حذفها ← تشفير `age` ← كتابة `.sha256` و`.counts` ← إبقاء أحدث 14 بحسب التاريخ والوقت في الاسم لا وقت التعديل ← النسخ خارج الخادم إن ضُبطت الوجهة. وتشغيل واحد في كل مرة: تشغيل ثانٍ (اليدوي مثلاً والجدولة قائمة) يرفض بـ`another run is in progress` ولا يمس شيئاً. وعلى أي فشل يُطبع `alert=backup_failed`، وعلى عدم مطابقة الاسترجاع التجريبي `alert=restore_check_failed` ولا يبقى ملف من ذلك التشغيل.

- **المطبوع المتوقع:** `yawmi-backup: ok file=yawmi-<تاريخ ووقت بتوقيت مكة>.dump.age sha256=<64 خانة سداسية> tables=<عدد الجداول>`، ثم الملفات الثلاثة `yawmi-<التاريخ والوقت>.dump.age` و`yawmi-<التاريخ والوقت>.sha256` و`yawmi-<التاريخ والوقت>.counts`. وسطر `alert=offsite_missing` طبيعي إلى أن تُضبط `YAWMI_BACKUP_REMOTE`، ولا يُفشل التشغيل. يُكتب اسم الملف في `YAWMI_BACKUP_FILE` وبصمته في `YAWMI_BACKUP_SHA256` للخطوة 14. و`.counts` سطر لكل جدول: اسمه وعدد صفوفه. والاسم يحمل الوقت بالثواني أيضاً، فنسخة هذه الخطوة لا يستبدلها التشغيل المجدول في اليوم نفسه (وهي نقطة الرجوع التي بُصمت للحارس (ب))، والتشغيل لا يستبدل أبداً ملفاً بالاسم نفسه: يفشل بـ`alert=backup_failed`.
- **فحص الخروج، الشطر الثاني (الوجهة):** متى ضُبطت `YAWMI_BACKUP_REMOTE`، بعد هذه النسخة. المتغير يُقرأ داخل الحاوية لا في طرفية الخادم (لا وجود له هناك)، فيُكتب الأمر بـ`sh -c`:

  ```sh
  docker exec yawmi-backup sh -c 'rclone lsf "$YAWMI_BACKUP_REMOTE"'
  ```

  يسرد `yawmi-<التاريخ والوقت>.dump.age` الذي طبعه `ok file=` أعلاه ومعه `.sha256` و`.counts`. وغيابه، أو سطر `Failed` أو `couldn't connect`، ← لا خروج أو ضبط `rclone` معطوب.
- **متى تُعدّ منتهية:** بعد هذا المطبوع وبعد فحص الخروج بشطريه (الخطوة 12 البند 5، وهنا) لما ضُبط من رابط الإنذار والوجهة، فنسخة لا تخرج من الخادم ليست نسخة خارجه.
- **إن فشل:** `alert=restore_check_failed` أو `alert=backup_failed` ← يتوقف المسار كله ولا تُجرى الخطوة 14؛ ويُقرأ سطر `yawmi-backup:` السابق للإنذار (يسمّي السبب).
- **التراجع:** حذف الملفات الثلاثة بأسمائها (موافقة مستقلة): `docker exec yawmi-backup sh -c 'cd /backups && rm yawmi-<التاريخ والوقت>.dump.age yawmi-<التاريخ والوقت>.sha256 yawmi-<التاريخ والوقت>.counts'`، وإن نُسخت خارج الخادم فنسختها هناك أيضاً: `docker exec yawmi-backup sh -c 'rclone delete "$YAWMI_BACKUP_REMOTE" --include "yawmi-<التاريخ والوقت>.*"'`. لا شيء آخر تغيّر.

## الخطوة 14 · الترحيل بالأمر `yawmi-admin migrate`

**يحتاج موافقة المالك المستقلة** لكل تشغيل على حدة (كل قيمة لـ`YAWMI_MIGRATE_ARGS` عملية). الملف `deploy/compose/yawmi-migrate.yml`: مشروع مؤقت `yawmi-migrate`، يعمل مرة ويقف ولا يُحذف الـvolume معه، بصورة الواجهة، بدور `raqib_admin`، على شبكة `raqib_internal` وحدها، بلا منفذ منشور، `read_only` مع إسقاط كل القدرات، وبحد 256 ميغابايت ونصف معالج. متغيراته: `YAWMI_DB_HOST`، و`YAWMI_DB_NAME` (بلا افتراضي: `raqib` هنا)، و`YAWMI_BACKUP_FILE` و`YAWMI_BACKUP_SHA256` (من الخطوة 13)، و`YAWMI_MIGRATE_ARGS`.

**الصورة:** الملف يسمّي الوسم الحرفي الحالي `0.3.1`، ووسم إصدار W20 هو `0.4.0` (D-142، P6). و`0.3.1` لا يحمل الأمر `migrate` ولا مجلد `api/db/`. رفع الوسم في هذا الملف وفي ملفات `yawmi-api.*` الثلاثة معاً (ملحق أ) **ينتظر المالك**: يبني الصورة بوسم جديد (الخطوة 5) ويسحبها (الخطوة 6). ولا يُحدَّث مشروع `yawmi-api` بها، ولا تُشغَّل الصورة الجديدة على القاعدة، قبل اكتمال الخطوة. ويبقى `yawmi-api` موقوفاً من بدء هذه الخطوة إلى الخطوة 16.

**الحراس:** يفرضها الأمر نفسه، وكل رفض يطبع سبباً في سطر ويخرج بـ1 ولا يغيّر شيئاً:

- **(a) الخدمة متوقفة:** يرفض ما دام أي جلسة لـ`yawmi_api` مفتوحة في العنقود كله (لا في هذه القاعدة وحدها، كمحمّل 5): `yawmi_api has <n> open sessions: stop yawmi-api first`.
- **(b) بصمة النسخة:** يرفض ما لم يوجد `YAWMI_BACKUP_FILE` تحت `/backups` وتطابق بصمته `YAWMI_BACKUP_SHA256` (`--backup-sha256`): `the backup file's sha256 does not match --backup-sha256`. ولا يطبع منها إلا البصمة والحجم.
- **(c) `lock_timeout`:** كل ملف في معاملة تبدأ بضبط `lock_timeout` محلياً للمعاملة كـ`SET LOCAL` (5 ثوانٍ، ويضبطها `YAWMI_MIGRATE_LOCK_TIMEOUT`). عند انتهاء المهلة يفشل الملف ولا يُسجَّل سطره في الدفتر، وتُعاد المحاولة وقت هدوء.
- **(d) كلمات المرور:** أي جملة تحمل كلمة مرور (مسار `yawmi_migrate.*` وحده، واليوم `0002` وحده) تعمل في معاملة تبدأ بـ`SET LOCAL log_statement = 'none'` و`log_min_error_statement = 'panic'` و`log_min_duration_statement = -1` كمحمّل 2؛ فإن رُفضت هذه الإعدادات توقف الأمر قبل الجملة. وقيمتها تأتي من `--param-file name=path` لا من وسيط ولا متغير. ولا يُمرَّر `--param-file` في هذه الخطوات: `0002` مطبّق أصلاً.
- **(e) ترتيب المنح:** بعد الـDDL، على قاعدة بُنيت من الأساس (baseline) يُعاد تطبيق قسم المنح من الأساس ثم من كل ملف لاحق مطبّق بترتيب أسمائها (من أول سطر `REVOKE ALL ON` إلى آخر الملف). وعلى القاعدة **القديمة** (التي فيها مخطط `raqib`) لا يُعاد التطبيق ويُطبع `grants=verify-only`: إعادة قسم قديم هناك تمنح على `raqib.*` وتعيد لـ`yawmi_api` جداول مملوكة (تحذير 4د). وفي الحالتين يجري فحص قراءة فقط: لا دور تطبيق يتجاوز RLS، و`yawmi_api` بلا منح مباشرة على الجداول المملوكة، و`yawmi_user` بلا مستأجر لا يقرأ شيئاً؛ وفشل أحدها يُفشل التشغيل بصوت عالٍ، ونجاحها يطبع `verify=ok`.

**كلمة مرور المشغّل:** تقرؤها الحاوية من `/run/raqib/admin_pw` في volume `raqib_secrets` (قراءة فقط) بالمستخدم `70:70` مع إسقاط كل القدرات: مالك الملف `70:70` بنمطه `0400` (الخطوة 12 تتحقق منه)، فالجذر دون قدرات لا يقرؤه. ومالك ملفات النسخ التي كتبتها `yawmi-backup` هو `70:70` أيضاً، وتُركَّب هنا `yawmi_backup_daily` للقراءة فقط في `/backups`. فملف الخطوة 13 وحده يصلح لـ`YAWMI_BACKUP_FILE`؛ أما ملفات `yawmi_backups` (`yawmi-pre-0005-*`) فمالكها الجذر ولا يقرؤها هذا المشروع، وملف الانتقال `yawmi-move-*.dump` (الخطوة 15) في `yawmi_backup_daily` لكنه غير مشفّر فلا يُعطى لـ`YAWMI_BACKUP_FILE`. فإن طبع المدخل `yawmi-entrypoint: password file is missing or unreadable` لا يُخفَّف نمط الملف ولا يُحذف `cap_drop`، بل يتوقف التنفيذ ويُرفع السؤال للمالك.

**المسار على القاعدة القديمة (الإنتاج: مخطط `yawmi` داخل `raqib`، ودفتره ينتهي بـ`0004_local_goals.sql`: المحمّلان 5 و6 لم يُشغَّلا فيه، كما ثبت في البروفة W19، ملحق هـ).** الترتيب الذي يعمل، ولا يعمل ترتيب أسماء الملفات: ملف `0010` يرفض ما لم تُحوَّل المرآة، والمشغّل يقف عند أول ملف يُرفض فلا يبلغ `0012` وما بعده، وتحويل المرآة نفسه يحتاج `0007` إلى `0009`، والصورة الجديدة تحتاج `0013` و`0019`. لذلك:

1. **قبل البدء:** الخطوة 13 أُنجزت (نسخة `yawmi` وبصمتها، ونسخة `raqib` الكاملة)، ومزامنة رقيب موقوفة (4و)، و`yawmi-api` موقوف.
2. **تجريبي:** `YAWMI_DB_NAME=raqib` و`YAWMI_MIGRATE_ARGS=--dry-run --to 0009`. يطبع الخطة ولا يغيّر شيئاً.
3. **`--to 0009`:** `YAWMI_MIGRATE_ARGS=--to 0009` يطبّق ما بين آخر سطر في الدفتر و`0009`، وعلى الإنتاج `0005` إلى `0009`.
4. **تحويل المرآة بصورة الواجهة الجديدة، بدور `yawmi_api`، من حاوية مؤقتة** (لا `docker exec` على `yawmi-api`: الحارس (a) يرفض أي جلسة لـ`yawmi_api`، ولا تُشغَّل الصورة الجديدة بعد). الأمران `users` و`convert-mirror` لا تُصدِر رمزاً، لكن إعدادات الصورة تشترط قيمة لـ`YAWMI_JWT_SECRET` من 32 حرفاً فأكثر: فتُولَّد قيمة مؤقتة داخل الحاوية نفسها وتزول بخروجها، ولا يُقرأ ملف السر الحقيقي ولا يمر شيء منه في وسيط أو متغير على الخادم (والمشروع المنشأ من `yawmi-api.api.yml` يحفظه متغير مشروع لا ملفاً، فلا يتوفر الملف فيه). `yawmi-admin users` أولاً (يطبع معرّف المالك، وفي سطره بريد المالك فلا يُلصق ناتجه في محادثة)، ثم التجريبي، ثم الفعلي:

   ```sh
   IMG=ghcr.io/nexgen94/yawmi-api:<الوسم الجديد>
   RUN="docker run --rm --network raqib_internal --memory 256m --cpus 0.5 --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true -e YAWMI_DB_HOST=$YAWMI_DB_HOST -e YAWMI_DB_NAME=raqib -v yawmi_secrets:/run/yawmi:ro --entrypoint /bin/sh $IMG -c"
   $RUN 'YAWMI_JWT_SECRET="$(head -c 48 /dev/urandom | base64 | tr -d "\n=")" && export YAWMI_JWT_SECRET && exec /usr/local/bin/yawmi-entrypoint yawmi-admin users'
   $RUN 'YAWMI_JWT_SECRET="$(head -c 48 /dev/urandom | base64 | tr -d "\n=")" && export YAWMI_JWT_SECRET && exec /usr/local/bin/yawmi-entrypoint yawmi-admin convert-mirror --user <معرّف المالك> --dry-run'
   $RUN 'YAWMI_JWT_SECRET="$(head -c 48 /dev/urandom | base64 | tr -d "\n=")" && export YAWMI_JWT_SECRET && exec /usr/local/bin/yawmi-entrypoint yawmi-admin convert-mirror --user <معرّف المالك>'
   ```

   تفاصيل ناتج التحويل ورفضه في 4و. **وفي W20 يحلّ محل هذه الأوامر ملف `deploy/compose/yawmi-convert-mirror.yml` على مشروع `yawmi-loader`**، بالصيغة والمطبوع اللذين ثبتا في البروفة (ملحق هـ، هـ1). وجلسته تنتهي بخروج الحاوية، **قبل** التشغيل التالي (الحارس (a)).
5. **تجريبي ثم فعلي للبقية:** `YAWMI_MIGRATE_ARGS=--dry-run --to 0020` ثم `YAWMI_MIGRATE_ARGS=--to 0020`. الرقم `0020` هو `BASELINE_UPTO` (ثابت في `api/yawmi/db/migrate.py` ورأس `api/db/baseline.sql`): الانتقال في الخطوة 15 يرفض أي مجموعة ملفات غيرها. يطبّق بترتيب الأسماء `0010` (يرفض مسمّياً `convert-mirror` إن لم يُحوَّل ما في المرآة أو نما بعد التحويل) ثم `0012` و`0013` و`0015` و`0016` و`0017` و`0019` و`0020`. وملف جديد يُضاف بعد `0020` لا يدخل قبل أن يُجدَّد الأساس.
6. **لا تُشغَّل الصورة الجديدة** على القاعدة قبل أن يطبع التشغيل الأخير `verify=ok`. ويُقرأ الدفتر للتأكد: `docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d raqib -Atc "SELECT count(*) FROM yawmi.schema_migrations"` يطبع `17`.

- **المطبوع المتوقع** (يُطبع كله في نهاية التشغيل الناجح، لا سطراً سطراً)، `--to 0009`:

  ```text
  backup sha256=<64 خانة سداسية> size=<عدد البايتات>
  database=legacy target=0009
  plan: up 0005_accounts_tenancy.sql 0006_owner_only_mirror.sql 0007_tasks_notes_categories.sql 0008_custom_outcomes.sql 0009_goal_child_weights.sql
  applied 0005_accounts_tenancy.sql
  applied 0006_owner_only_mirror.sql
  applied 0007_tasks_notes_categories.sql
  applied 0008_custom_outcomes.sql
  applied 0009_goal_child_weights.sql
  grants=verify-only
  verify=ok
  ```

  و`--to 0020`: السطر الثاني `database=legacy target=0020`، وسطر `plan: up` يسرد الملفات الثمانية، ثم `applied <الملف>` لكلٍّ منها، ثم `grants=verify-only` و`verify=ok`. وبالتجريبي: `grants=verify-only (dry run: nothing changed)` بلا `applied`.
- **إن فشل:** الرسالة `لم يُنفَّذ الترحيل: <السبب>` وخروج 1. ما طُبِّق قبل الخطأ يبقى (كل ملف في معاملة)، فيُقرأ الدفتر قبل أي إعادة. `yawmi_api has …` ← الخدمة لم تتوقف؛ `does not match --backup-sha256` ← بصمة أو ملف خطأ؛ رفض `0010` بذكر `convert-mirror` ← يُرجع إلى البند 4؛ `lock_timeout` ← إعادة وقت هدوء؛ فشل `verify` ← لا تُشغَّل الصورة الجديدة ويُرفع الأمر للمالك.
- **التراجع:** `YAWMI_MIGRATE_ARGS=--to <الرقم السابق>` يشغّل ملف `down/NNNN_down.sql` لكل ملف أعلى منه بالعكس ويحذف سطره من الدفتر، ويرفض بسبب في سطر إن غاب ملف down أو كان الهدف دون أول ملف له down. وتنبيهان: `0013_down` يحذف صفوف التأمل (فقدان بيانات، بموافقة صريحة، 4و)، وتحويل المرآة لا يُلغى إلا باسترجاع نسخة `raqib` الكاملة من الخطوة 1.

## الخطوة 15 · الانتقال إلى قاعدة `yawmi` بأعداد مطابقة

**يحتاج موافقة المالك المستقلة** لكل ملف من الثلاثة على حدة. الغاية: تصير بيانات المنتج في قاعدة `yawmi` المستقلة داخل مثيل Postgres نفسه (فتبقى الأدوار على مستوى العنقود)، ويُثبت الانتقال بأعداد كل جدول. **المصدر `raqib` لا يُحذف ولا يُعدَّل في أي ملف منها.**

**الترتيب:** يُجرى الانتقال قبل أي تحديث لمشروع يحمل الافتراضي الجديد `YAWMI_DB_NAME=yawmi`. فمشروعا `yawmi-api` و`yawmi-backup` يبقيان بـ`YAWMI_DB_NAME=raqib` صراحةً إلى الخطوة 16، وأي تحديث للصورة على القاعدة القديمة (ملحق أ) يضبطه صراحةً أيضاً. وشرطه أن تكون الخطوة 14 اكتملت إلى `0020` و`yawmi-api` موقوفاً، وأن تُؤخذ نسخة جديدة (الخطوة 13) إن طال الفاصل، وأحدث ملف مشفّر منها هو ما يُعطى للبند 2 أدناه.

**المستخدم والـvolume (D-132):** الملفان `yawmi-db-move-1-dump.yml` و`yawmi-db-move-2-restore.yml` (وكذلك `yawmi-dump.yml` و`yawmi-restore-dump.yml` لملف النسخ اليدوي بنمط `0400` والاسم `yawmi-<db>-<UTC>.dump`) يعملان بالمستخدم `70:70` مع إسقاط كل القدرات و`no-new-privileges` و`read_only`، لأنهما يقرآن `/run/raqib/admin_pw` (مالكه `70:70` بنمط `0400`، الخطوة 12) والجذر دون `DAC_OVERRIDE` لا يقرؤه. ولا `cap_add` ولا نسخة مقروءة من السر ولا حاوية جذر وسيطة، ولا يُخفَّف نمط الملف. ولذلك يكتب الأول ملف الانتقال في `yawmi_backup_daily` (مالكه `70:70`، الخطوة 12) لا في `yawmi_backups` (مالكه الجذر)، ويقرؤه الثاني منه للقراءة فقط. وهو ملف **غير مشفّر** في volume النسخ اليومية مؤقتاً: نمط الإبقاء في `backup.sh` لا يطابق `yawmi-move-*.dump` ولا `yawmi-<db>-<UTC>.dump` فلا يحذفهما، و`rclone copy` لا ينسخ إلا ملفات التشغيل نفسه (`--include "$name.*"`) فلا يخرج من الخادم، ويُحذف ملف الانتقال باسمه في البند 4 أدناه حال المطابقة.

1. **`deploy/compose/yawmi-db-move-1-dump.yml`** (صورة `postgres:16-alpine`، مشروع `yawmi-move`؛ المتغيرات `YAWMI_DB_HOST` و`YAWMI_SOURCE_DB=raqib` و`YAWMI_TARGET_DB=yawmi`): يرفض والخدمة تعمل (الحارس (a))، ويرفض ما لم تكن ملفات الدفتر في المصدر هي ملفات الأساس بالضبط، وإن غاب مخطط `yawmi` من المصدر قال ذلك ولم ينقل شيئاً. ثم `pg_dump -n yawmi -Fc` إلى `yawmi_backup_daily`، ويُنشئ القاعدة `yawmi` إن غابت.
2. **`deploy/compose/yawmi-migrate.yml` بـ`--baseline` على `yawmi`:** `YAWMI_DB_NAME=yawmi` و`YAWMI_MIGRATE_ARGS=--baseline --to 0020` (`--to` لأن صورة تحمل ملفاً بعد `0020`، كـ`0021`، تطبّقه مع الأساس، فيرفض الملف الثالث القاعدة: مجموعتها غير مجموعة الأساس)، و`YAWMI_BACKUP_FILE` و`YAWMI_BACKUP_SHA256` هما اسم أحدث ملف مشفّر من الخطوة 13 (`yawmi-<التاريخ والوقت>.dump.age` في `yawmi_backup_daily`) وأول حقل في الملف المجاور `yawmi-<التاريخ والوقت>.sha256`، كما في الخطوة 17 للاسترجاع. **ليس ملف الانتقال من الملف الأول**، وإن كان في الـvolume الذي يقرؤه هذا المشروع: ذاك غير مشفّر ويُحذف بعد الانتقال، والحارس (b) يبصم نقطة الرجوع، وهي ملف الخطوة 13 المشفّر الذي اجتاز الاسترجاع التجريبي. يبني الأساس كله ويسجّل سطراً لكل ترحيل يغطيه ويحصر `CONNECT` في أدوار التطبيق على هذه القاعدة. ولا يقبل `--baseline` على قاعدة فيها مخطط `yawmi` أو `raqib`.
3. **`deploy/compose/yawmi-db-move-2-restore.yml`** (`YAWMI_MOVE_DUMP` و`YAWMI_MOVE_SHA256` من الملف الأول): يرفض والخدمة تعمل، ويتحقق من بصمة الملف ومن أن الهدف يحمل ملفات الأساس نفسها وأنه فارغ إلا صف المالك الذي كتبه الأساس، ثم استرجاع **بيانات فقط** بصلاحية `raqib_admin` مع تعطيل المحفِّزات في معاملة واحدة، **بلا `yawmi.schema_migrations`** (كتبها الأساس). ومخرجات الاسترجاع كلها مكتومة: صف يرفضه الهدف يجعل Postgres يطبع الصف نفسه (`Failing row contains …`)، فلا يُطبع منه إلا اسم الجدول في سطر `yawmi-move: the data restore failed in table <جدول> (no data row was restored; the baseline's owner row was removed, so file 3 can be re-run once the cause is fixed)` والخروج 1. والاسم وحده يُستخرج من رسالة الخطأ بنمط صارم إلى ملف في tmpfs يحذفه الفخ، ولا يُطبع شيء آخر منها. وصف المالك الذي كتبه الأساس حُذف قبل الاسترجاع بأمر مستقل، فالهدف ليس كما كان تماماً لكنه فارغ من البيانات. ثم يقارن أعداد كل جدول بين المصدر والهدف، **وأي اختلاف يُخرجه بـ1**، ولا يطبع إلا أعداداً وبصمات. `YAWMI_MOVE_COMPARE_ONLY=1` يقارن من جديد دون استرجاع (والملف ما زال موجوداً). **يُطبَّق بتحديث لمشروع `yawmi-move` القائم** (من الملف الأول): يُستبدل ملف compose بهذا ويُضاف إلى متغيراته `YAWMI_MOVE_DUMP` و`YAWMI_MOVE_SHA256`، لا مشروع جديد.
4. **حذف ملف الانتقال حال المطابقة:** بعد أن يطبع الثالث `counts equal`، يُحذف الملف غير المشفّر بالاسم الذي طبعه الأول، بحاوية `yawmi-backup` (مالكه `70:70` مثلها)، ضمن موافقة هذه الخطوة:

   ```sh
   docker exec yawmi-backup rm /backups/yawmi-move-<ts>.dump
   ```

   فهو نسخة **غير مشفّرة** ببيانات كل المستخدمين، وحساب يُحذف بعد الانتقال (`finish-deletions`، الملحق د) يبقى مقروءاً فيه ما بقي. وطريق العودة المصدر `raqib` الذي لم يُمسّ، لا هذا الملف. و`YAWMI_MOVE_COMPARE_ONLY` غير متاح بعد البند 4 (يطلب الملف). وتنتهي الخطوة بعدّ ما بقي من ملفات الانتقال، فيطبع `0`:

   ```sh
   docker exec yawmi-backup sh -c 'ls -1 /backups | grep -c "^yawmi-move-"'
   ```

- **المطبوع المتوقع:** الملف الأول:

  ```text
  yawmi-move: dump yawmi-move-<طابع زمني UTC>.dump objects=<عدد> size=<بايتات>
  yawmi-move: sha256=<64 خانة سداسية>
  yawmi-move: database yawmi created
  yawmi-move: step 1 done (next: yawmi-migrate.yml with --baseline on yawmi, then yawmi-db-move-2-restore.yml)
  ```

  والثاني: `database=new target=0020` و`plan: baseline up to 0020` و`applied baseline 0020` و`grants=reapplied` و`verify=ok`. والثالث:

  ```text
  yawmi-move: counts equal for <عدد الجداول> tables fingerprint=<64 خانة سداسية>
  yawmi-move: step 2 done (point YAWMI_DB_NAME at yawmi; the source raqib is untouched)
  ```

- **إن فشل:** `count mismatch: <جدول> source=<n> target=<m>` ← الخروج 1، ولا يُحوَّل المشروع؛ ويُسمّى الجدول في السطر فيُحقَّق فيه. وإعادة المحاولة تحتاج هدفاً فارغاً (`… is not empty`): فيُحذف الهدف بموافقة مستقلة، وذلك قبل الخطوة 16 وحدها (بعدها فيه ما كتبه المستخدمون): `docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d raqib -c 'DROP DATABASE yawmi'`، ويُحذف ملف الانتقال السابق باسمه قبل إعادة الملف الأول (`docker exec yawmi-backup rm /backups/yawmi-move-<ts>.dump`) فلا يبقى منه ملف غير مشفّر، ثم تُعاد الثلاثة. و`the data restore failed in table <جدول>` ← صف في ذلك الجدول رفضه الهدف؛ الاسترجاع معاملة واحدة فلم يُسترجع صف بيانات، وحُذف صف المالك الذي كتبه الأساس، ولا يُطبع الصف، فيُحقَّق في الجدول المسمّى على المصدر لا من السجل. و`in table unknown` ← لم يكن الفشل صفاً مرفوضاً بل اتصالاً أو صلاحية أو فهرس الملف: فيُتحقق من الهدف ومن متغيرات الملف الثالث، ثم يُعاد الملف الثالث وحده. ثم يُعاد الملف الثالث وحده إن كان السبب في الهدف أو في إعداده (الهدف فارغ من البيانات فيقبله الملف الثالث)، والمحاولة الكاملة (حذف الهدف وملف الانتقال وإعادة الثلاثة) إن تغيّر المصدر منذ الملف الأول. و`the migration set … is not the baseline's` ← الخطوة 14 ناقصة.
- **التراجع:** المصدر لم يُمسّ، فالتراجع أن يبقى `YAWMI_DB_NAME=raqib`. ويُحذف الهدف `yawmi` بموافقة مستقلة إن لم يُستعمل بعد، وذلك قبل الخطوة 16 وحدها: `docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d raqib -c 'DROP DATABASE yawmi'`، وإن بقي ملف الانتقال (لم يبلغ البند 4) يُحذف باسمه: `docker exec yawmi-backup rm /backups/yawmi-move-<ts>.dump`. وتشغيل أُوقف أو قُتل لنقص الذاكرة لا يبلغ فخ الحذف ولا يطبع اسماً، فتُسرد الملفات أولاً ويُحذف كل `yawmi-move-*.dump` باسمه، ثم يُعدّ ما بقي فيطبع `0`:

  ```sh
  docker exec yawmi-backup sh -c 'ls -1 /backups | grep "^yawmi-move-"'
  docker exec yawmi-backup sh -c 'ls -1 /backups | grep -c "^yawmi-move-"'
  ```

## الخطوة 16 · تحويل `YAWMI_DB_NAME` إلى `yawmi`

**يحتاج موافقة المالك المستقلة** لكل مشروع على حدة. شرطه: الخطوة 15 طبعت `counts equal`، وصورة الواجهة الجديدة (وسم رُفع في ملفات `yawmi-api.*` الثلاثة، ملحق أ) مسحوبة على الخادم.

1. **مشروع `yawmi-api`:** ضبط `YAWMI_DB_NAME=yawmi` (صراحةً، وإزالة الصريح `raqib`) ثم تحديث المشروع، فتقلع الصورة الجديدة على قاعدة `yawmi`. والتراجع أدناه يعيد الصورة الجديدة نفسها إلى `raqib`، وهي تعمل عليها كما عملت منذ أن طبعت الخطوة 14 `verify=ok`؛ أما صورة أقدم من الخطوة 14 فلا تُعاد على أي قاعدة.
2. **فحص الجاهزية:** من طرفية الخادم `curl -s -o /dev/null -w '%{http_code}\n' "https://$YAWMI_API_HOST/v1/health/ready"` يطبع `200`، وجسمه `{"ok":true}` بلا أي بيان. و`/v1/health/live` كما في الخطوة 8.
3. **مشروع `yawmi-backup`:** ضبط `YAWMI_DB_NAME=yawmi` وتحديث المشروع. ثم نسخة يدوية كالخطوة 13، وتُقارن `.counts` الجديدة بأعداد الانتقال من الخطوة 15 (يختلف ما كُتب بعد الانتقال وحده).
4. **بعد نجاح أول نسخة مشفّرة من `yawmi` واختبار استرجاعها (الخطوة 17 أ):** (ملف الانتقال حُذف في الخطوة 15، البند 4.) يقرر المالك تاريخاً تنتهي به نافذة التراجع ويسجّله، وعنده تُحذف نسخة المخطط القديم داخل `raqib` بـ`DROP SCHEMA yawmi CASCADE` بموافقة مستقلة منفصلة؛ وإلى ذلك التاريخ يبقى فيها كل حساب يُحذف لاحقاً مقروءاً، فلا يُترك الموعد مفتوحاً.

- **المطبوع المتوقع:** `yawmi-api Up … (healthy)`، وفي سجل الواجهة لا سطر خطأ `legacy raqib schema` (فحص الإقلاع: القاعدة الجديدة بلا مرآة)، و`/v1/health/ready` بـ`200`، ونسخة اليوم التالي أو اليدوية تطبع `yawmi-backup: ok file=…` على `yawmi`.
- **التراجع:** إعادة `YAWMI_DB_NAME=raqib` صراحةً وتحديث المشروع بالصورة الجديدة نفسها (المصدر لم يُمسّ). **تحذير:** ما كتبه المستخدمون في `yawmi` بعد التحويل لا يوجد في `raqib`، فيُقرَّر التراجع قبل أن يكتب أحد، أو يُنقل ما كُتب بقرار مستقل. ولا يُحذف `raqib` ولا مخطط `yawmi` فيه قبل البند 4.

## الخطوة 17 · الاسترجاع من النسخة الاحتياطية، واختبارها كل ثلاثة أشهر

**يحتاج موافقة المالك المستقلة.** المفتاح الخاص للتشفير **عند المالك وحده**: لا يُحفظ في volume ولا يمر بمحادثة. يُلصقه في طرفية الخادم داخل ملف في ذاكرة الحاوية (`/tmp` فيها tmpfs) ثم يُحذف في الخطوة نفسها. **اختبار الاسترجاع كل ثلاثة أشهر، يجريه المالك وحده**، وهو ما يثبت أن النسخ تُقرأ فعلاً؛ ونسخة لم يُجرَّب استرجاعها لا تُعتمد.

**أ · الاختبار (قاعدة مؤقتة `yawmi_restore`، لا يمس الإنتاج):** النسخة المفكوكة والمفتاح في `/tmp` (tmpfs بحد 128 ميغابايت من `mem_limit` 256؛ سقف حجم النسخة في الخطوة 12)، ومخرجات `pg_restore` مكتومة لأن صفاً مرفوضاً يُطبع بنصه. ويُجرى بعيداً عن `YAWMI_BACKUP_AT`، ويُنهى بأمر التنظيف قبل الساعة التالية، لأن النسخة المجدولة تكتب نسخة غير مشفّرة ثانية في `/tmp` نفسه.

```sh
docker exec yawmi-backup sh -c 'ls -1 /backups | grep -E "^yawmi-[0-9]{8}T[0-9]{6}\.dump\.age$" | sort | tail -3'
docker exec yawmi-backup sh -c 'cd /backups && sha256sum -c yawmi-<التاريخ والوقت>.sha256'
docker exec -i yawmi-backup sh -c 'umask 077; cat > /tmp/age.key'
docker exec yawmi-backup sh -c 'age -d -i /tmp/age.key -o /tmp/restore.dump /backups/yawmi-<التاريخ والوقت>.dump.age && pg_restore --list /tmp/restore.dump | head -3'
docker exec yawmi-backup sh -c 'export PGPASSWORD="$(cat "${YAWMI_ADMIN_PW_FILE:-/run/raqib/admin_pw}")"; createdb yawmi_restore && psql -d yawmi_restore -c "REVOKE CONNECT ON DATABASE yawmi_restore FROM PUBLIC" && (pg_restore --no-owner --exit-on-error -d yawmi_restore /tmp/restore.dump > /dev/null 2>&1 || { echo "yawmi-restore: the restore failed (no row is printed)"; exit 1; }) && for t in $(cut -d" " -f1 /backups/yawmi-<التاريخ والوقت>.counts); do echo "$t $(psql -d yawmi_restore -Atc "SELECT count(*) FROM yawmi.$t")"; done | diff - /backups/yawmi-<التاريخ والوقت>.counts && echo counts equal'
docker exec yawmi-backup sh -c 'rm -f /tmp/age.key /tmp/restore.dump; export PGPASSWORD="$(cat "${YAWMI_ADMIN_PW_FILE:-/run/raqib/admin_pw}")"; dropdb yawmi_restore'
```

الأمر الثالث يقرأ المفتاح من لوحة مفاتيح المالك (لصق ثم Ctrl-D). والأمران الخامس والأخير يدخلان بدور الحاوية نفسه وملف كلمة مروره (`PGUSER` و`YAWMI_ADMIN_PW_FILE` في ملفها): بعد الملحق و هو `yawmi_backup`، وله `CREATEDB` فينشئ القاعدة المؤقتة ويملكها ويحذفها. والمطبوع المتوقع: `yawmi-<التاريخ والوقت>.dump.age: OK`، ثم ثلاثة أسطر من قائمة الاسترجاع، ثم `counts equal`، وأي سطر آخر من `diff` اختلاف يُوقف الاعتماد على تلك النسخة. وبعد الاختبار يُحذف المفتاح والنسخة المفكوكة في الأمر الأخير نفسه (الحاوية تحتفظ بهما في الذاكرة فقط، ويزولان بإعادة تشغيلها). ويُغلق الاتصال بالقاعدة المؤقتة على الجميع قبل الاسترجاع (`REVOKE CONNECT … FROM PUBLIC`): دوال `SECURITY DEFINER` في النسخة تصير ملكاً لمن يسترجع بخيار `--no-owner` (المدير، أو `yawmi_backup` بعد الملحق و)، فلا يصلها أي دخول آخر في العنقود ما دامت القاعدة موجودة.

**ب · استرجاع فعلي (كارثة أو تلف):**

1. إيقاف `yawmi-api`، واختيار أحدث نسخة سليمة البصمة، وفك تشفيرها كما في (أ) بلا حذف المفتاح بعد. ثم كلمة مرور المدير إلى ذاكرة الحاوية وحدها، كالمفتاح: القاعدة الجديدة ملك المدير، واسترجاع البيانات بتعطيل المحفِّزات يحتاجه، والحاوية بعد الملحق و لا تحمل `raqib_secrets` (الحاوية المؤقتة تعمل بـ`70:70` مالك الملف، ولا سجل لها):

   ```sh
   docker run --rm --log-driver none -v raqib_secrets:/s:ro --entrypoint cat ghcr.io/nexgen94/yawmi-backup:0.1.0 /s/admin_pw | docker exec -i yawmi-backup sh -c 'umask 077; cat > /tmp/admin_pw'
   ```
2. **قاعدة جديدة:** ينشئها المالك بموافقة مستقلة، باسم لم يُستعمل أو `yawmi` بعد حذف السابقة بموافقة مستقلة:

   ```sh
   docker exec yawmi-backup sh -c 'export PGUSER=raqib_admin PGPASSWORD="$(cat /tmp/admin_pw)"; createdb <القاعدة الجديدة>'
   ```

   ثم يُبنى فيها الأساس بملف `yawmi-migrate.yml` و`YAWMI_MIGRATE_ARGS=--baseline --to 0020` و`YAWMI_DB_NAME=<القاعدة الجديدة>` (الخطوة 15، البند 2)، فتحصر `CONNECT` وتضبط المنح. ولا ملف انتقال في الاسترجاع، فحارس البصمة (b) يأخذ ملف النسخة المشفّرة نفسه: `YAWMI_BACKUP_FILE=yawmi-<التاريخ والوقت>.dump.age`، و`YAWMI_BACKUP_SHA256` هو أول حقل في الملف المجاور `yawmi-<التاريخ والوقت>.sha256`. ولا يصلح (ب) إلا لنسخة يبلغ دفترها `BASELINE_UPTO`: نقطة أقدم (نسخة الخطوة 13 قبل الترحيلات مثلاً، ودفترها عند `0006`) تُسترجع من نسخة `raqib` الكاملة من الخطوة 1 لا من هنا. ثم يُرفع المخطط إلى آخر ترحيل في دفتر النسخة قبل البيانات، فالأساس يبني حتى `BASELINE_UPTO` (اليوم `0020`، وبعده `0021` دور النسخ) ونسخة أُخذت بعد ترحيل لاحق تحمل أعمدته. آخر ملف في الدفتر يُقرأ من النسخة المفكوكة (أسماء ملفات فقط):

   ```sh
   docker exec yawmi-backup sh -c 'pg_restore --data-only -n yawmi -t schema_migrations -f - /tmp/restore.dump | grep -o "^[0-9]\{4\}_[a-z0-9_]*\.sql" | sort | tail -1'
   ```

   ثم `yawmi-migrate.yml` بالملف نفسه وبصمته و`YAWMI_MIGRATE_ARGS=--to <آخر ملف في دفتر النسخة>` (رقمه الأول)، ولا يُسترجع شيء قبل أن يطبع `verify=ok`.
3. استرجاع بيانات فقط بلا `schema_migrations` وبعد حذف صف المالك الذي كتبه الأساس، كما يفعل الملف الثاني في الخطوة 15:

   ```sh
   docker exec yawmi-backup sh -c 'export PGUSER=raqib_admin PGPASSWORD="$(cat /tmp/admin_pw)"; psql -d <القاعدة الجديدة> -c "DELETE FROM yawmi.users" && pg_restore --list /tmp/restore.dump | grep -v " TABLE DATA yawmi schema_migrations " > /tmp/toc.txt && (pg_restore -L /tmp/toc.txt --data-only --disable-triggers --exit-on-error --single-transaction --no-owner -d <القاعدة الجديدة> /tmp/restore.dump > /dev/null 2>&1 || { echo "yawmi-restore: the data restore failed (no data row was restored; the owner row written by the baseline was removed; no row is printed)"; exit 1; })'
   ```

4. مقارنة الأعداد بـ`.counts` كما في (أ)، ثم حذف المفتاح والملف المفكوك وقائمة الاسترجاع **داخل الحاوية** (أمر بلا `docker exec` في طرفية الخادم لا يحذف شيئاً منها) قبل تحديث أي مشروع: `docker exec yawmi-backup sh -c 'rm -f /tmp/age.key /tmp/restore.dump /tmp/toc.txt /tmp/admin_pw'`، ثم `YAWMI_DB_NAME=<القاعدة الجديدة>` وتحديث `yawmi-api` و`yawmi-backup` (الخطوة 16).
5. **الحسابات المحذوفة بعد تاريخ النسخة:** الاسترجاع يُعيد كل حساب كان موجوداً وقت النسخة، ومنه حساب حُذف بعدها بالمسار `finish-deletions` (الملحق د). **لا سجل حذف يُعاد تشغيله:** حذف الحساب (W15) يترك علامة `deleting` وأمر `finish-deletions`، ولا دفتراً دائماً بمن حُذف ومتى. فلا إعادة تلقائية، وهذا **سؤال مفتوح للمالك**، ولا يُبنى سجل قبل جوابه. وإلى جوابه: يُوقَف فتح التسجيل (`YAWMI_SIGNUP_OPEN`) بعد أي استرجاع فعلي، ويُحصى ما طُلب حذفه منذ تاريخ النسخة من رسائل الدعم يدوياً.

- **الأهداف وقياسها:** نقطة الاسترجاع (RPO) حتى يوم واحد لأن النسخة يومية، ومدة الاسترجاع (RTO) غير مقاسة بعد ولا هدف مقرَّر لها: يسجّل المالك في كل اختبار الزمن من أول أمر إلى `counts equal` ليُبنى الهدف على قياس. وحماية الكتابة (object lock) على الوجهة خارج الخادم خيار عند مزوّدها، وبدونها يقدر من يملك حساب الوجهة على حذف النسخ؛ فتُنظر عند اختيار المزوّد.
- **المطبوع المتوقع:** ما في (أ) و(ب)، وأعداد متطابقة مع `.counts`.
- **إن فشل (ب):** في أي بند منه (`createdb` أو الأساس أو `--to` أو `the data restore failed` أو أعداد مختلفة) ← لا يُحدَّث أي مشروع، ويُحذف المفتاح والملف المفكوك وقائمة الاسترجاع في الحال: `docker exec yawmi-backup sh -c 'rm -f /tmp/age.key /tmp/restore.dump /tmp/toc.txt /tmp/admin_pw'`، ثم يُحقَّق في السبب قبل فك التشفير من جديد.
- **التراجع:** في (أ) حذف القاعدة المؤقتة والمفتاح والملف المفكوك (الأمر الأخير). وفي (ب) تبقى القاعدة السابقة كما هي (لا تُحذف)، فالعودة أن يرجع `YAWMI_DB_NAME` إلى اسمها، ويُحذف المفتاح والملف المفكوك وقائمة الاسترجاع إن بقيت: `docker exec yawmi-backup sh -c 'rm -f /tmp/age.key /tmp/restore.dump /tmp/toc.txt /tmp/admin_pw'`.
- **سؤال مفتوح 4 (أُجيب، D-151):** حاوية النسخ تحمل كلمة مرور `raqib_admin` إلى أن يُطبَّق الملحق و، فتدخل بعده بالدور `yawmi_backup` (الترحيل `0021`) ولا يُركَّب فيها `raqib_secrets`. والاسترجاع الفعلي (ب) وحده يُدخل كلمة مرور المدير إلى ذاكرتها مؤقتاً كما في البند 1.

## الخطوة 18 · الإنذارات والمراقبة

**يحتاج موافقة المالك المستقلة.** لا يُجمع هنا محتوى شخصي: الإنذار نوع ووقت فقط، والسجلات بلا نص طلب ولا بريد ولا رمز.

- **الأنواع:** `backup_failed` و`offsite_missing` و`restore_check_failed` (من `yawmi-backup`)، و`ready_failed` (حين يفشل `/v1/health/ready`)، و`error_rate` (حين تبلغ الاستثناءات غير المعالجة `YAWMI_ALERT_ERRORS_PER_5MIN`، افتراضياً 20، في خمس دقائق). كل نوع يُطلق مرة كل خمس دقائق على الأكثر في العملية الواحدة.
- **القناة:** بلا ضبط، الإنذار سطر خطأ `alert=<النوع>` في سجل الحاوية فقط، ولا يُرسل شيء إلى أي جهة. ولإرساله يُنشئ المالك ملفاً فيه رابط الاستقبال (الرابط يحمل رمزاً، فهو ملف لا متغير) بطرفية الخادم، بلا لصقه في محادثة:

  ```sh
  docker run --rm -i --log-driver none --user 0 -v yawmi_backup_cfg:/cfg --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c 'umask 077; cat > /cfg/alert_webhook; chown 70:70 /cfg/alert_webhook; chmod 0400 /cfg/alert_webhook'
  ```

  لـ`yawmi-backup` (يقرؤه من `YAWMI_ALERT_WEBHOOK_FILE=/run/yawmi-backup/alert_webhook`، وهي مضبوطة في ملفه). الحاوية تعمل بالمستخدم `70:70` فالملف يُسلَّم إليه؛ وملف تُرك للجذر بنمط `0600` لا تقرؤه، فتطبع `the alert webhook file could not be read` ولا يصل الإنذار. ثم الإنذار التجريبي كما في الخطوة 12 (البند 5)، فيُطبع رمز HTTP من `2xx` ويصل `{"kind":"test"}` إلى المستقبِل:

  ```sh
  docker exec yawmi-backup sh -c 'printf "url = \"%s\"\n" "$(cat "$YAWMI_ALERT_WEBHOOK_FILE")" | curl -sS -m 10 -K - -H "Content-Type: application/json" -d "{\"kind\":\"test\"}" -o /dev/null -w "%{http_code}\n"'
  ```

  ولواجهة `yawmi-api` يوضع الملف في volume `yawmi_secrets` بنمط ملف سر الرموز (مالكه الجذر ومجموعته 10001 ونمطه 0640):

  ```sh
  docker run --rm -i --log-driver none --user 0 -v yawmi_secrets:/cfg --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c 'umask 077; cat > /cfg/alert_webhook; chown 0:10001 /cfg/alert_webhook; chmod 0640 /cfg/alert_webhook'
  ```

  ثم يُضبط متغير المشروع `YAWMI_ALERT_WEBHOOK_FILE=/run/yawmi/alert_webhook`. الواجهة تعمل بالمستخدم 10001، فإن لم تقرأ الملف سجّلت `alert webhook not used: the file is unreadable or does not hold an https URL` وبقي الإنذار سطراً في السجل فقط، دون إيقاف شيء. المرسَل `{"kind","time"}` وحدهما، ولا يُطبع الرابط في سجل.
- **تتبع الأخطاء (C-48، D-151: Sentry بخطته المجانية):** بلا ضبط لا يُرسل شيء، ويبقى السجل الهيكلي وحده: سطر JSON لكل استثناء غير معالج فيه صنف الاستثناء وقالب المسار والحالة ومعرّف الطلب والوقت، بلا جسم ولا استعلام ولا رؤوس ولا معرّف مستخدم. والتشغيل بموافقة المالك المستقلة، وبعد أن يذكر نص الخصوصية Sentry جهةً تستقبل الأخطاء:
  1. ينشئ المالك بنفسه مشروع Sentry (منصة Python) في حسابه، ويأخذ الـDSN من إعدادات المشروع. لا يُلصق في محادثة ولا في ملف بالمستودع.
  2. يكتبه المالك في ملف السر بطرفية الخادم، بنمط ملف رابط الإنذار (مالكه الجذر ومجموعته 10001 ونمطه 0640):

     ```sh
     docker run --rm -i --log-driver none --user 0 -v yawmi_secrets:/cfg --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c 'umask 077; cat > /cfg/error_dsn; chown 0:10001 /cfg/error_dsn; chmod 0640 /cfg/error_dsn'
     ```

  3. يُضبط متغير المشروع `YAWMI_ERROR_DSN_FILE=/run/yawmi/error_dsn` ويُحدَّث المشروع. ملف لا تقرؤه الواجهة أو فارغ **يرفض الإقلاع** بسطر `YAWMI_ERROR_DSN_FILE is set but the file cannot be read` أو `... is empty`، فلا يبدو التتبع مفعّلاً وهو لا يرسل.
  4. حدث تجريبي واحد بلا بيانات، فيظهر في المشروع بعنوان `yawmi error tracking test`:

     ```sh
     docker exec yawmi-api python -c 'import pathlib, sentry_sdk; sentry_sdk.init(dsn=pathlib.Path("/run/yawmi/error_dsn").read_text().strip(), default_integrations=False, server_name="yawmi-api"); sentry_sdk.capture_message("yawmi error tracking test"); sentry_sdk.flush(10)'
     ```

  5. **الواجهة (اختياري):** مشروع Sentry ثانٍ (منصة Browser JavaScript)، وDSN الواجهة عام بطبيعته (يرسله المتصفح)، فيُكتب متغيراً للمستودع `YAWMI_ERROR_DSN`، ويُمرَّر في بناء صورة الواجهة (`.github/workflows/web-image.yml`) إلى `VITE_ERROR_DSN`، ثم تُبنى صورة جديدة. وما دام سير العمل لا يمرّره تبقى الصورة بلا تتبع ولو ضُبط المتغير. بلا هذا المتغير لا تحمل الصورة شيئاً من Sentry. ومعه يُضاف مصدر الاستقبال وحده إلى `connect-src`، ولا تُحمَّل الحزمة إلا عند أول خطأ في الصفحة، فلا تمس ميزانية التحميل الأول.
  - **ما يُرسل:** صنف الاستثناء ومكدّسه وحدهما (`yawmi/error_tracking.py`): لا جسم ولا رؤوس ولا كعكات ولا استعلام ولا مستخدم ولا متغيرات محلية ولا نص رسالة الاستثناء، وكل بريد باقٍ يُستبدل. والخيار `send_default_pii` حُذف من sentry-sdk 3، فيقوم مقامه `data_collection` بأضيق قيمه ومعه مُنقٍّ `before_send`.
  - **التراجع:** حذف الملف بحاوية مؤقتة: `docker run --rm --user 0 -v yawmi_secrets:/cfg --entrypoint rm ghcr.io/nexgen94/yawmi-backup:0.1.0 /cfg/error_dsn`، ثم تفريغ `YAWMI_ERROR_DSN_FILE` من متغيرات المشروع وتحديثه.
- **حدود الطلبات:** `YAWMI_RATE_IP_PER_MIN` و`YAWMI_RATE_USER_PER_MIN` (افتراضيهما 120)، تكمّلان حد Traefik ولا تحلان محله، فوقهما 429 برسالة عربية و`Retry-After`.
- **مراقب خارجي (المالك يختار الخدمة):** يُوجَّه إلى `https://<المضيف>/v1/health/live` (حياة الواجهة: لا يُخرجها عطل قاعدة مؤقت من توجيه Traefik). و`/v1/health/ready` يخبر عن القاعدة (503 حين لا تجيب). ولا يحمل أي منهما بيانات.
- **مراقب ثانٍ على الجاهزية (الخدمة نفسها والموافقة نفسها):** يُوجَّه إلى `https://<المضيف>/v1/health/ready`. فنبضات الصحة في compose والصورة تسأل `/v1/health/live` وحدها، فلا يطلب `/v1/health/ready` شيء داخل الخادم، و`ready_failed` لا يُطلق إلا حين يطلبه أحد: بلا هذا المراقب لا يصل هذا الإنذار أبداً.

- **المطبوع المتوقع:** `docker logs yawmi-api` عند فشل الجاهزية يظهر فيه سطر `alert=ready_failed` وحده بلا بيانات. و`docker logs yawmi-backup` عند غياب الوجهة `alert=offsite_missing`.
- **التراجع:** حذف ملف `alert_webhook` (يرجع الإنذار سطراً في السجل)، والـvolume مركّب للقراءة فقط في الحاويتين فيُحذف بحاوية مؤقتة: `docker run --rm --user 0 -v yawmi_backup_cfg:/cfg --entrypoint rm ghcr.io/nexgen94/yawmi-backup:0.1.0 /cfg/alert_webhook` لـ`yawmi-backup`، و`docker run --rm --user 0 -v yawmi_secrets:/cfg --entrypoint rm ghcr.io/nexgen94/yawmi-backup:0.1.0 /cfg/alert_webhook` للواجهة، ثم تفريغ `YAWMI_ALERT_WEBHOOK_FILE` من متغيرات مشروع الواجهة وتحديثه. ولا نسخة من الرابط خارج الخادم.

## ملحق أ · تحديث الصورة

وسم جديد `api-vX.Y.Z` (الخطوة 5)، ثم تغيير الوسم في سطر `image:` من `yawmi-api.api.yml` ومن `yawmi-vapid-keygen.yml` معاً (وسم واحد في الملفين)، و`docker pull` للوسم الجديد بتسجيل دخول جديد ثم خروج (الخطوة 6: 2 و3 و4)، ثم تحديث مشروع `yawmi-api` في واجهة Hostinger، ومعهما الوسم الحرفي في `yawmi-migrate.yml` (الوسم نفسه فيه وفي ملفات `yawmi-api.*` الثلاثة، ويفحصه اختبار). **على القاعدة القديمة قبل الانتقال يُضبط `YAWMI_DB_NAME=raqib` صراحةً في المشروع قبل أي تحديث**، لأن الافتراضي الجديد `yawmi`. **يحتاج موافقة مستقلة.** التراجع: إعادة الوسم السابق وتحديث المشروع.

**أول صورة فيها Groq (AI-1، D-134):** في التحديث نفسه الذي ينشر هذه الصورة، لا بعده، تُضبط في متغيرات مشروع `yawmi-api` القيمتان `YAWMI_AI_PROVIDER=groq` و`YAWMI_AI_OWNER_PROVIDER=anthropic`، ومعهما `YAWMI_GROQ_API_KEY` يكتبه المالك بيده. فنص الخصوصية في الصورة نفسها يسمّي Groq لكل الحسابات وAnthropic لحساب المالك، ولا يصدق إلا بهما. والتحقق بعده: `GET /v1/ai/consent` يُرجع `groq` لحساب غير المالك و`anthropic` لحساب المالك.

## ملحق ب · إعادة توليد المحمّلين

بعد أي تعديل في `api/db/migrations/*.sql` (لا بذرة للعادات: الحساب الجديد يبدأ فارغاً):

```sh
python -I deploy/tools/build_loaders.py          # يكتب ملفات المحمّلات السبعة (5 ونسخته وفحصه)
python -I deploy/tools/build_loaders.py --check  # يفشل إن اختلفت البصمات
python -I deploy/tools/check_compose.py deploy/compose
```

يحذف المولّد أسطر التعليقات والفراغات وحدها (وإلا لم يتسع الملفان لثمانية آلاف حرف) ويضغط ويرمّز base64. ويرفض ملفاً فيه `/* */` أو سطر تعليق داخل نص مقتبس. ولا يُخزَّن في الملفين أي سر.

## ملحق ج · التعافي وتدوير كلمة المرور

- **ضياع الـvolume `yawmi_secrets`:** الـvolume خارجي فلا يُعاد إنشاؤه من compose. يُنشأ من جديد بأمر 3أ، ثم يُشغَّل محمّل 1 فيولّد كلمة مرور جديدة، ثم محمّل 2 فيضبطها على الدور، ثم تُعاد تشغيل `yawmi-api`. (**موافقة مستقلة لكل عملية.**)
- **تدوير كلمة المرور عن قصد:** حذف الملف `yawmi_api_pw` من الـvolume (أو إعادة إنشاء الـvolume) ثم التعافي بالخطوتين السابقتين: محمّل 1 ثم محمّل 2.
- **تدوير `YAWMI_JWT_SECRET`:** يُبطل رموز الوصول (15 دقيقة) ورموز الخدمة الصادرة وحدها. رموز التجديد لا يوقّعها السر (الكوكي `معرّف الجهاز.الرمز`، والخادم يحفظ هاشه) فتبقى صالحة بعده، ومن يملك السر القديم ورمزاً سابقاً لجهاز يستخرج رمزه الحالي (`successor_refresh`، D-186). **فإن تسرّب السر** فالإجراء ثلاث خطوات معاً، **بموافقة مستقلة لكل عملية:** (1) تدوير السر كما في § 0 (حذف الملف وإعادة الأمر ثم تحديث المشروع)؛ (2) `yawmi-admin devices` ثم `yawmi-admin revoke --id <المعرّف>` لكل جهاز لم يُبطَل بعد، وأجهزة الخدمة معها؛ (3) يُقرن كل جهاز من جديد. التدوير وحده لا يقطع جلسة قائمة.

## ملحق د · حذف الحساب والتصدير وإغلاق التسجيل (W15)

لا يُنفَّذ منها شيء على الخادم إلا بموافقة المالك لكل عملية. الترحيل `0015` (`api/db/migrations/0015_account_deletion.sql`) يُطبَّق بصلاحية المشرف مع سطر دفتره، ويضيف الحالة `deleting` لـ`users` ودالة `yawmi.delete_my_account()` ودوراً بلا دخول هو `yawmi_account_delete`. التراجع `down/0015_down.sql` يرفض ما دام سجل حذف غير مكتمل (أكمله بالأمر أدناه أولاً)، ويصح تشغيله مرتين. ويُطبَّق معه الترحيل `0020` (`0020_account_deletion_grants.sql`، منح الدور نفسه صلاحية حذف جدول `ai_usage` وما أُضيف بعد 0015): بدونه يفشل كل حذف حساب في خطوة البيانات وتبقى بيانات صاحبه مع سجل الحذف. تراجعه `down/0020_down.sql`، ويرفض مثل تراجع 0015 ما دام سجل حذف غير مكتمل (أكمل الحذف أولاً)؛ وعلى قاعدة طُبِّق فيها 0015 بعد 0019 كان الدور قد نال منح `ai_usage` من 0015 نفسه، فيُتراجَع عن 0015 بدل 0020، وإلا يفشل كل حذف حساب في خطوة البيانات ويبقى صاحبه مغلقاً بسجل حذفه وبياناته محفوظة. **قاعدة لكل ترحيل بعد هذا:** كل جدول مملوك جديد (يحمل `user_id` وتُحذف صفوفه مع الحساب) يمنح الدور `yawmi_account_delete` في الترحيل نفسه `GRANT DELETE ON yawmi.<الجدول>` و`GRANT SELECT (user_id) ON yawmi.<الجدول>`؛ فحلقات المنح في 0015 و0020 تُجرى مرة واحدة وقت تطبيقها ولا تشمل ما يأتي بعدها، ولا يلتقط اختبارا المنح والفهرس إلا بعد وقوع الخطأ. **الدخول الأول للمالك والتسجيل مغلق:** خطوات الإذن في الخطوة 9ب تسبق ربط حسابه (`YAWMI_SIGNUP_ALLOWLIST`). وتصدير البيانات (`GET /v1/export`) يعمل لحساب واحد في الوقت، فالطلب الثاني أثناء الأول يُرفض بـ429. ولا يُعاد أي محمّل بسببه: المحمّلات تغطي 0001 إلى 0006 فقط.

**المتغيرات (أسماء فقط):** `YAWMI_SUPABASE_SERVICE_KEY` (سر، غير مضبوط افتراضياً)، `YAWMI_SIGNUP_OPEN` (الافتراضي `false`)، `YAWMI_SIGNUP_ALLOWLIST` (الافتراضي فارغ). تمرّرها ملفات compose الثلاثة الآن (W18) إلى حاوية `yawmi-api`، مع `YAWMI_SUPABASE_URL`، ما عدا `YAWMI_SUPABASE_SERVICE_KEY` فيمرّره الملف اليدوي وحده، ويُضاف يدوياً إلى الملفين الآخرين كمفتاح الذكاء؛ و`YAWMI_AUTH_CAPTCHA` تمرّره الملفات الثلاثة إلى حاوية `yawmi-web`.

**كيف يجري حذف الحساب:** الطلب `POST /v1/account/delete` بجسم `{"confirm": true}` يكتب أولاً سجل حذف (حالة `deleting`، والبريد يُمحى، و`sub` يبقى) فلا يدخل صاحبه ولا يُسجَّل من جديد بالهوية نفسها (409). ثم تُحذف بيانات المستخدم كلها في معاملة واحدة، ثم تُحذف هويته في Supabase، ثم صف الحساب. ما عجز عن آخر خطوة (Supabase متعطل، أو المفتاح غير موضوع بعد) يبقى سجلاً ينتظر.

**متى يُشغَّل `finish-deletions`:** بعد وضع `YAWMI_SUPABASE_SERVICE_KEY` أول مرة، وبعد أي عطل في Supabase أو في القاعدة وقع أثناء حذف، وبعد كل نشر قد قطع طلباً في منتصفه. ويوضع المفتاح قبل `finish-deletions` في متغيرات مشروع `yawmi-api` في واجهة Hostinger ثم تحديث المشروع بموافقة؛ إعادة تشغيل الحاوية لا تعيد قراءة البيئة. والنتيجة المتوقعة: تعود الحاوية `healthy` وينجح فحص الخطوة 8؛ فبلا تحديث لا يرى الأمر المفتاح. ثم من طرفية الخادم، دون أن يمر المفتاح بمحادثة أو ملف:

```sh
docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin finish-deletions --dry-run
docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin finish-deletions
```

يطبع أعداداً فقط (`tombstones=` و`rows=` و`done=` و`pending_identity=` و`pending_data=`) بلا بريد ولا `sub`. التجريبي يتراجع عن خطوة البيانات ولا يستدعي أي خدمة خارجية. التشغيل الثاني بعد الاكتمال لا يغيّر شيئاً. يخرج بـ1 ما دام شيء معلقاً. حساب المالك لا يُحذف بهذا المسار ولا من التطبيق.

**البيانات المحذوفة في النسخ الاحتياطية:** ما حُذف من القاعدة يبقى في النسخ الاحتياطية حتى تنتهي مدتها: نسخ محلية يومية تُحفظ 14 يوماً، ونسخ خارج الخادم حتى 8 أسابيع، ومدة الاحتفاظ عند Hostinger نفسها غير معروفة. هذه أرقام النسخ الاحتياطي الحالي لرقيب، ويُعاد التأكد منها ليومي عند W19. وتقوم سياسة الخصوصية (مسودة) على هذه الأرقام.

**التصدير:** `GET /v1/export` ملف JSON بإصدار 1 لكل جداول المستخدم عدا ما في `EXPORT_EXCLUDED` (مفاتيح الإشعارات) وبلا أي رمز أو بصمة. لا إعداد له على الخادم.

**قلب التسجيل عند W21 (لا يُنفَّذ قبل بوابة القانون):** (1) تُراجَع مسودتا `docs/legal/privacy.ar.md` و`terms.ar.md` مراجعة قانونية وتُملأ المواضع المعلّمة بـ`[` ويُرفع وسم «مسودة». (2) يُضبط `YAWMI_SIGNUP_OPEN=true` في متغيرات مشروع `yawmi-api` في واجهة Hostinger ثم تحديث المشروع بموافقة صريحة، فتقلع حاوية `yawmi-api` بالقيمة الجديدة؛ إعادة تشغيل الحاوية لا تعيد قراءة البيئة، فلا تكفي. والنتيجة المتوقعة: تعود الحاوية `healthy` وينجح فحص الخطوة 8. ثم يُضبط متغير المستودع `YAWMI_SIGNUP_OPEN=true` (يمرّره `web-image.yml` إلى البناء باسم `VITE_SIGNUP_OPEN`، فتطلب الواجهة رابط البريد بـ`shouldCreateUser: true`) ويُبنى إصدار ويب جديد بوسم `web-vX.Y.Z` ويُنشر بخطوات 11أ إلى 11ج، بموافقة المالك لكل عملية. فالقيمة يقرؤها الخادم عند الإقلاع والواجهة عند البناء، ولا تقرؤها حاوية `yawmi-web` وهي تعمل. والترتيب الخادم ثم الويب: واجهة تُنشئ هويات جديدة وخادم ما زال مغلقاً تجعل كل تسجيل جديد رفضاً بـ403 `signup_closed`، أما الخادم المفتوح مع الواجهة القديمة فلا يضرّ إلا أن العنوان الجديد لا يصله رابط حتى يُنشر الويب. **التراجع:** الخادم أولاً: `YAWMI_SIGNUP_OPEN=false` في متغيرات مشروع `yawmi-api` في واجهة Hostinger ثم تحديث المشروع بموافقة، والنتيجة المتوقعة: تعود الحاوية `healthy` وينجح فحص الخطوة 8؛ ثم الويب: يُحذف متغير المستودع `YAWMI_SIGNUP_OPEN` أو يُضبط `false`، ويُعاد وسم `web-v` السابق كما في 11ج، بموافقة لكل عملية. والحسابات التي أُنشئت في أثناء الفتح تبقى وتدخل كما هي. **وإن ظهر 403 `signup_closed` لعنوان جديد بعد نشر الويب:** فمشروع `yawmi-api` لم يُحدَّث (أو حُدِّث بقيمة غير `true`)، فيُراجع المتغير ويُحدَّث المشروع بموافقة، ولا يُكتب في أثناء ذلك صف. (3) يُبدَّل `web/public/robots.txt` من `Disallow: /` إلى سماح بالصفحات العامة (`/login` و`/privacy` و`/terms`) مع بقاء الباقي ممنوعاً، ويُضاف وسم `canonical` بالمضيف النهائي. **والوسوم ما زالت تأتي من الجافاسكربت وحدها** (`web/src/shell/head.ts` يكتب `canonical` ووسوم `og:*` ويقلب `robots` بعد تحميل المسار)، أما HTML الساكن في `web/index.html` فيبقى `noindex` بلا `og:*`: الزواحف ومعاينات الروابط التي لا تشغّل الجافاسكربت لا ترى تلك الوسوم. فيُعالَج عند القلب قبل الاعتماد على الفهرسة أو المعاينة: إما تقديم `/login` و`/privacy` و`/terms` مسبقة التوليد أو بوسوم من جهة الخادم (`robots` و`canonical` و`og:title` و`og:description` وما يتبعها)، وإما تعديل `web/index.html` نفسه بوسوم ساكنة للصفحات العامة. ولا تُضاف وسوم `og:*` ساكنة إلى `index.html` قبل ذلك لأنها تظهر على كل المسارات الخاصة وتتكرر مع وسوم `head.ts`. ولا يُغيَّر شيء في إعدادات Supabase نفسها. حتى ذلك يبقى `robots.txt` على `Disallow: /` والتسجيل مغلقاً، ولا يدخل إلا من له حساب أو من في `YAWMI_SIGNUP_ALLOWLIST`.

**قبل قلب التسجيل، حساب محذوف يمكن أن يعود فارغاً:** بعد اكتمال الحذف يُحذف صف الحساب وتُحذف هويته في Supabase، لكن رمز وصول Supabase الذي صدر قبل الحذف يبقى صالحاً حتى ينتهي. فإن كان التسجيل مفتوحاً (`YAWMI_SIGNUP_OPEN=true`) أنشأ ذلك الرمز حساباً جديداً فارغاً بمعرّف الهوية نفسه خلال تلك المدة. لا بيانات لأحد فيه، ولا يمسّ حساباً آخر، لكن الحساب المحذوف «يعود» فارغاً. هذا قبول معلوم لـW21؛ وعلاجه الاختياري رفض معرّف حذفت هويته (مقارنة `iat` الرمز بسجل حذف) أو الإبقاء على علامة حذف بلا بيانات بمدة عمر الرمز، ولم يُنفَّذ.

## ملحق هـ · ما ثبت في البروفة W19 (نسخة مستعادة من الإنتاج)

جرت البروفة W19 على نسخة من الإنتاج استُعيدت في عنقود Postgres منفصل (مشاريع `yawmi-rehearsal-*` على شبكة داخلية، ولم تلمس الإنتاج إلا قراءةً عند جلب النسخة)، ولم يُكتب في الإنتاج شيء. هنا الصيغ التي ثبتت عليها، وهي ما يتحقق منه W20 (شرطه P1) ويأخذه كما هو. وكل تشغيل منها على الإنتاج **يحتاج موافقة المالك المستقلة** لكل عملية، ولكل تراجع موافقته المستقلة، ولا تنتقل موافقة إلى ما بعدها.

**كيف تُقرأ الأسطر أدناه:**

- النسخة التمرينية لكل ملف (`deploy/rehearsal/copy-<الملف>.yml`) مولَّدة من ملف الإنتاج، ولا تختلف عنه إلا في اسم المشروع والشبكة والمضيف والـvolumes ووسم الصورة (وسم المرشّح)، وفي حارس `cluster_name` الذي يمنعها من غير عنقود البروفة، وفي غلاف يطبع سطر `exit=<n> class=<كلمة>` (البند التالي). فأسطر الأمر نفسه واحدة فيهما.
- سطر `exit=<n> class=<كلمة>` تطبعه ملفات P11 الستة نفسها في الإنتاج: `yawmi-convert-mirror.yml` و`yawmi-link-user.yml` و`yawmi-counts.yml` و`yawmi-dump.yml` و`yawmi-drop-db.yml` و`yawmi-restore-dump.yml`. **أما `yawmi-migrate.yml` والمحمّلات 2 و3 و4 و`yawmi-db-5-backup.yml` وملفا الانتقال فلا يطبعونه في الإنتاج**: أضافه غلاف النسخ التمرينية وحدها، ويُعلَّم أدناه «(النسخة وحدها)» ولا يُنتظر في W20. والكلمة تُستخرج من ملف stderr وحده، فرفض يُطبع على stdout يخرج بـ`class=none` (كرفض ملف النسخة قبل `0005` والخدمة تعمل): الحكم بالسطر نفسه لا بالكلمة.
- الأعداد المذكورة أعداد النسخة يوم البروفة، لا أهداف. ما يُطابَق في W20 هو العلاقة (التجريبي يساوي الفعلي، والعدّ بعد يساوي العدّ قبل إلا ما يفسّره سطر)، والصيغة (أسماء المفاتيح وترتيب الأسطر). وأي سطر بصيغة أخرى أو سطر زائد يوقف التنفيذ للمقارنة قبل الخطوة التالية.
- لا تُكتب هنا قيمة متغير ولا بصمة ملف من البروفة ولا معرّف حاوية: البصمة `<64 خانة سداسية>`. و`YAWMI_DB_HOST` يبقى في متغيرات المشروع في الواجهة، لا في نداء موصل ولا في المحادثة (وهو ثابت في ملفات النسخ).
- **الوسم:** ملفا `yawmi-convert-mirror.yml` و`yawmi-link-user.yml` يسمّيان اليوم `0.3.1`، فيُرفع وسمهما إلى `0.4.0` مع ملفات `yawmi-api.*` الثلاثة (ملحق أ، W20 P6) قبل تشغيلهما؛ والنسخة شغّلت وسم المرشّح.

**هـ1 · تحويل المرآة (W20 P1 (a)).** الملف `deploy/compose/yawmi-convert-mirror.yml` على مشروع `yawmi-loader`، بعد `--to 0009` (الخطوة 14، البند 3) و`yawmi-api` موقوف. المتغيرات: `YAWMI_DB_HOST`، و`YAWMI_DB_NAME=raqib`، و`YAWMI_CONVERT_MODE` بقيمة `dry` ثم `real`. معرّف المالك المحجوز ثابت في الملف، والسر يُقرأ من ملفه في `yawmi_secrets` للقراءة فقط (§ 0، ملفا Hostinger) ولا يُطبع. ثبت على النسخة بثلاثة تشغيلات (S9 تجريبي، S10 فعلي، S10b فعلي ثانٍ). التجريبي:

```text
تشغيل تجريبي: لم يُكتب شيء، وهذا ما كان سيحدث
outcomes.converted=<n>
kpi_readings.created=<n>
goal_ref_map.written=<n>
remapped.habits.outcome=<n>
kept.habits.ac_ref=<n>
exit=0 class=none
```

- **الفعلي:** السطر الأول `حُوّلت المرآة إلى أهداف محلية`، ثم الأسطر نفسها **بالأعداد نفسها رقماً برقم**، ثم `exit=0 class=none`. وعلى النسخة كانت الأعداد 12 و3 و12 و10 و9 في الاثنين. فرق بين التجريبي والفعلي، أو سطر تنبيه، يوقف التنفيذ.
- **الفعلي مرة ثانية:** `حُوّلت المرآة من قبل؛ لم يتغيّر شيء` ثم `exit=0 class=none`، والعدّ بعده يساوي العدّ قبله (هـ5 (c)).
- **الرفض** (من نص الملف، ولم يقع في البروفة): `refusal=<dangling|not_owner|not_found> <جدول.عمود …>` ثم `exit=1 class=<الكلمة نفسها>`، ولا يُكتب شيء (معاملة واحدة).

**هـ2 · ربط المالك بحسابه (W20 P1 (b)).** الملف `deploy/compose/yawmi-link-user.yml` على مشروع `yawmi-loader`، ويصحّ والخدمة تعمل (كما في 9ب). المتغيرات: `YAWMI_DB_HOST`، و`YAWMI_DB_NAME` (`yawmi` بعد الخطوة 16)، و`YAWMI_LINK_SUB` (معرّف Supabase، **يكتبه المالك في الواجهة**، فلا يمر بنداء موصل ولا بالمحادثة)، و`YAWMI_LINK_MODE` بقيمة `dry` ثم `real`. لا يطبع إلا سطر العدّ وسطر الخروج: سطر البريد في التجريبي والعناوين تبقى في ملف داخل tmpfs، والمعرّف لا يُطبع. ثبت على النسخة بحساب اصطناعي (L1 ينشئ الحساب، L2 تجريبي، L3 فعلي، L4 فعلي ثانٍ):

```text
devices=<n> active_devices=<n> pairing_codes=<n>
exit=0 class=none
```

- التجريبي والفعلي يطبعان السطرين نفسيهما بالأعداد نفسها (على النسخة `devices=1 active_devices=1 pairing_codes=0`)، بلا سطر `email=` وبلا `@`.
- **الفعلي مرة ثانية:** لا سطر عدّ، و`exit=0 class=none` وحده (رسالة «مربوط من قبل» لا تطابق مرشّح الملف).
- العدّ بعد الربط، مقابل العدّ المأخوذ قبل إنشاء الحساب: الفرق جهاز ذلك الحساب في `yawmi.devices` وبصمة `yawmi.users` وحدهما، وعدد `users` باقٍ (حُذف صف الحساب الفارغ، وصار معرّفه وبريده على صف المالك).

**هـ3 · بيئة مشاريع Docker Manager (W20 P1 (c)).** على مشروع رمي `yawmi-rehearsal-envtest` بقيم غير سرية (V1 إلى V7). ما ثبت **للقيم الممرّرة عبر الموصل** (حقل `environment` في النداء):

1. `vps_docker_create` على مشروع قائم **بلا** `environment` **يمسح** القيم المخزّنة.
2. `environment` الممرَّر **يستبدل** المخزّن كله، ولا يدمج معه.
3. `vps_docker_update` بلا مدخلات **يعيد إنشاء الحاوية بالقيم المخزّنة**، فيعيد تشغيل العمل نفسه. ووقع هذا في سلسلة R (أعاد عدّاً للقراءة فقط). **فلا يُستعمل `update` على مشروع مؤقت أخير عمله كتابة** (حذف قاعدة، استرجاع، تحويل فعلي، ترحيل، ربط): يعيده بالقيم المخزّنة.
4. `vps_docker_start` أعاد تشغيل الحاوية كما أُنشئت.
5. `vps_docker_get` **يعرض القيم** الممرّرة عبر الموصل كاملة. **فلا يُستدعى على مشروع إنتاج فيه أسرار** (`yawmi-api` وغيره)، وW20 S0.1 يأخذ فرعه «بلا get».

**ما لم يُرَ: القيم المكتوبة في الواجهة.** بعد أن حفظ المالك قيمة في واجهة Docker Manager (V3) أعاد `get` بيئة فارغة، وطبع السجل القيمة غائبة. فلم يثبت أن الحفظ تم، **ولم يُحسم** هل يمسح `create` بلا `environment` قيم الواجهة، **ولا هل يعيد الحفظ في الواجهة نشر المشروع**. وقناة «يلصق المالك ملف compose مع قيمه في الواجهة وينشر» لم تُرَ توصل قيمة، فهي غير متمرَّنة. **الأثر الثابت:** كل `create` لمشروع يحمل قيماً يحمل بيئته كاملة، وإلا محاها. واختيار صف قنوات القيم في W20 قرار المالك، لا هذا الملحق.

**هـ4 · لا يقع W20 في يوم فيه نسخة (فرع B).** `raqib-backup-restore` يسمّي ملفه بالتاريخ وحده بتوقيت مكة، ولا مهمة ليلية تكتبه (لم تُثبَّت قط)، فلا ملف بتاريخ يوم إلا من تشغيل لهذا المشروع في ذلك اليوم. في البروفة جرى الفرع A: `backup: rows=<n> drift=no`، ثم `backup_ok file=raqib-<التاريخ>.dump bytes=<n> tables=<n> sha256=<16 خانة سداسية>`، ثم `restore: counts match .counts`، ثم `RESTORE_OK file=raqib-<التاريخ>.dump tables=<n> views=4`. **والفرع B لم يُرَ:** في يوم فيه ملف بالتاريخ نفسه يطبع `backup: raqib-<التاريخ>.dump already exists, kept as is` ويُبقي القديم، ولا سطر `rows=… drift=`، وذاك الملف قد يسبق إيقاف المزامنة والخدمة. فالقاعدة: **لا يقع W20 في يوم بتوقيت مكة شُغّل فيه هذا المشروع**، ومنه يوم S1 في البروفة (تاريخه في تقرير W19). وإن ظهر سطر الفرع B في W20: توقف، ويُقترح إعادة تشغيل الخدمة القديمة (موافقة مستقلة)، وينتقل W20 إلى يوم آخر، ولا يُحذف ملف لفرض نسخة جديدة. (وفي البروفة كان قبوله خياراً للمالك؛ أما في W20 فهو توقف.)

**هـ5 · ملفات P11 (c) إلى (f) كما شُغّلت على النسخة.** كلها على مشروع `yawmi-loader` (والنسخ على `yawmi-rehearsal-step`)، بصورة `postgres:16-alpine` وبدور `raqib_admin`، ولكل منها `YAWMI_DB_HOST` من الواجهة.

- **(c) العدّ: `deploy/compose/yawmi-counts.yml`** (قراءة فقط، في معاملة `READ ONLY` واحدة)، والمتغير `YAWMI_DB_NAME` (`raqib` أو `yawmi`). شُغّلت نسخته ثلاث مرات (على `raqib` عند `0004`، وعلى `raqib` بعد التحويل، وعلى `yawmi` بعد الانتقال)، وطابقت عدّ البروفة المستقل كل مرة. أسطره بترتيبها:
  - `yawmi.<جدول>|<n>` لكل جدول؛
  - `mirror|raqib.<جدول>|<n>|synced=<آخر مزامنة أو none>` حيث يوجد مخطط `raqib`، وإلا `mirror=n/a`؛
  - `<جدول>|owner=<n>|other=<n>` لكل جدول فيه `user_id`، وقبل `0005`: `q2=skipped no user_id`؛
  - بعد التحويل وعلى قاعدة فيها مخطط `raqib`: `outcomes_unmapped|0` و`cards_unmapped|0` و`milestones_unmapped|0` و`outcomes_left_with_O_code|0`، وإلا `q4=n/a`؛
  - `users=<n>` و`m5=<n>` (أو `n/a` قبل `0005`)، و`meditation=<n>` (أو `n/a` قبل `0013`)، و`sessions <قاعدة>=<n>` أو `sessions none`، و`size|<قاعدة>|<بايتات>`، و`ledger=<الملفات>`؛
  - ثم `exit=0 class=none`.

  وعلى `raqib` عند `0004` (أول تشغيل في W20): `ledger` ينتهي بـ`0004_local_goals.sql`، و`q2=skipped no user_id`، و`q4=n/a`، و`users=n/a`، و`m5=n/a`، و`meditation=n/a`.
- **(d) النسخة: `deploy/compose/yawmi-dump.yml`**، والمتغير `YAWMI_DB_NAME=yawmi`: `dump file=yawmi-yawmi-<طابع UTC>.dump bytes=<n> sha256=<64 خانة سداسية>` ثم `exit=0 class=none`. يُسجَّل الاسم والبصمة، وهما مدخلا (f). والملف غير مشفّر في `yawmi_backup_daily`.
- **(e) حذف القاعدة: `deploy/compose/yawmi-drop-db.yml`**، والمتغير `YAWMI_DROP_DB=yawmi` (حرفياً، وإلا `drop-db: refused: YAWMI_DROP_DB must be exactly yawmi`): `drop-db yawmi=dropped` ثم `exit=0 class=none`، أو `drop-db yawmi=absent` إن لم تكن موجودة. ويرفض ما دامت لـ`yawmi_api` جلسة.
- **(f) الاسترجاع: `deploy/compose/yawmi-restore-dump.yml`**، والمتغيرات `YAWMI_DB_NAME=yawmi` (حرفياً)، و`YAWMI_RESTORE_FILE` (الاسم الذي طبعه (d))، و`YAWMI_RESTORE_SHA256` (بصمته): `restore-dump: pg_restore=0`، ثم `ledger=<الملفات>` (على النسخة 17 ملفاً، من `0001` إلى `0020`)، ثم `yawmi.<جدول>|<n>` لكل جدول، ثم `exit=0 class=none`. وعدّ (c) بعده يساوي عدّه قبل (d) في كل جدول، بلا فرق. والرفض: `restore-dump: refused: …` (اسم القاعدة، أو اسم الملف، أو `sha256 mismatch`)، أو `… yawmi_api has <n> open sessions: stop yawmi-api first`.

**هـ6 · `migrate --to 0004` من حال `0009` (تراجع W20 S3.1).** ثبت على `raqib` (S7c تجريبي، ثم S7d فعلي)، بملف `yawmi-migrate.yml`، و`YAWMI_DB_NAME=raqib`، وملف الخطوة 13 وبصمته، و`YAWMI_MIGRATE_ARGS=--to 0004`. المطبوع حرفياً، والبصمة والحجم مُبدَلان:

```text
backup sha256=<64 خانة سداسية> size=<عدد البايتات>
database=legacy target=0004
plan: down 0009_goal_child_weights.sql 0008_custom_outcomes.sql 0007_tasks_notes_categories.sql 0006_owner_only_mirror.sql 0005_accounts_tenancy.sql
reverted 0009_goal_child_weights.sql
reverted 0008_custom_outcomes.sql
reverted 0007_tasks_notes_categories.sql
reverted 0006_owner_only_mirror.sql
reverted 0005_accounts_tenancy.sql
grants=verify-only
verify=ok
```

ثم `exit=0 class=none` (النسخة وحدها). لا سطر أحمر، وفحص الحارس (e) بعد `0005_down` أخضر. والتجريبي (`--dry-run --to 0004`) يطبع الأسطر الثلاثة الأولى ثم `grants=verify-only (dry run: nothing changed)`. والعدّ بعده يساوي العدّ قبل `--to 0009` في كل جدول، والدفتر ينتهي بـ`0004_local_goals.sql`. ثم صعدت النسخة إلى `0009` من جديد بمطبوع الخطوة 14 نفسه (`applied` من `0005` إلى `0009`)، والعدّ بعدها كما بعد الصعود الأول.

**هـ7 · سلسلة R: العودة إلى `0.3.1` من حال ما بعد التحويل والانتقال، وقاعدة `yawmi` موجودة.** ثبتت كاملة على النسخة بهذا الترتيب، وكل سطر منها خطوة بموافقتها. نقطة الرجوع قبل `0005` هي ملف `yawmi-db-5-backup.yml` (W20 S2.3)، ومطبوعه على النسخة: `yawmi-loader: pre-flight dump /backups/yawmi-pre-0005-<طابع UTC>.dump objects=<n>`، ثم `<64 خانة سداسية>  /backups/yawmi-pre-0005-<طابع UTC>.dump`، ثم `yawmi-loader: backup step done (now run yawmi-db-5-tenancy.yml)`. وهو لا يُعطى لـ`migrate` (D-136).

| البروفة | خطوة W20 | الملف والمتغيرات | المطبوع المسجَّل |
|---|---|---|---|
| R1 | 1 | `vps_docker_stop` لمشروع الواجهة | الحاويتان `Exited (0)`، فلا جلسة لـ`yawmi_api` |
| DKR2 | قاعدة القرص | قراءة مقاييس الخادم | المساحة الحرة فوق الحد (5 GB) |
| R2 | 2 | (d)، `YAWMI_DB_NAME=yawmi` | `dump file=yawmi-yawmi-<طابع UTC>.dump bytes=<n> sha256=<64 خانة سداسية>`، `exit=0 class=none` |
| RF ثم RFc | إثبات لا خطوة | (f) بملف R2 وبصمته، ثم (c) على `yawmi` | `restore-dump: pg_restore=0` والدفتر 17 ملفاً و`exit=0 class=none`؛ ثم لا فرق عن العدّ قبل R2 في أي جدول |
| R3a | 3 (العدّ قبل) | (c) على `raqib` | `meditation=0`، والدفتر 17 ملفاً |
| R3b ثم R3c | 3 | `yawmi-migrate.yml`، `YAWMI_DB_NAME=raqib`، ملف الخطوة 13 وبصمته، `--dry-run --to 0005` ثم `--to 0005` | `database=legacy target=0005`، وسطر `plan: down` بالملفات الاثني عشر من `0020_account_deletion_grants.sql` نزولاً إلى `0006_owner_only_mirror.sql` (فيها `0013`)؛ والفعلي `reverted` لكلٍّ منها ثم `grants=verify-only` و`verify=ok`، و`exit=0 class=none` (النسخة وحدها) |
| R3d | 3 (العدّ بعد) | (c) على `raqib` | الدفتر من `0001` إلى `0005` (خمسة ملفات) |
| R5a ثم R5a-c | إثبات لا خطوة | الملاذ الأخير و`yawmi` ما زالت موجودة | `sha256=ok`، و`roles_before=4 account_delete=yes`، و`drop=exit=3 class=sql_refused`؛ ثم لا فرق في أي جدول. فـ`DROP ROLE` يفشل ما دامت `yawmi` موجودة |
| R4 | 4 | (e)، `YAWMI_DROP_DB=yawmi` | `drop-db yawmi=dropped`، `exit=0 class=none` |
| R5b | 5 | الملاذ الأخير (4د البنود 1 إلى 4) بملف نقطة الرجوع وبصمته | `sha256=ok`، و`drop=exit=0`، و`pg_restore=exit=0`، و`ledger_last=0004_local_goals.sql`، و`habits=<عدد ما قبل الترحيل>`، و`roles_left=0 account_delete=no` |
| R6a ثم R6b ثم R6c | 6 | المحمّلات 2 ثم 3 ثم 4 | محمّل 2: `0002` مطبّق فيُتخطّى، ومزامنة كلمة مرور `yawmi_api`، و`api_role=f,f,f,5,t`، و`api_login=yawmi_api`. محمّل 3: `0003` يُتخطّى، والمنح تُعاد، و`schema_tables=35`. محمّل 4: `0004` يُتخطّى، والمنح تُعاد، و`schema_tables=35`، و`api_reads_outcomes=<n>`، و`api_reads_import_runs=<n>`. وكلها `exit=0 class=other` (النسخة وحدها) |
| — | 7 | لم يُتمرَّن (متغيرات مشروع `yawmi-api` في الواجهة) | — |
| R8a ثم R8b | 8 | صورتا `0.3.1` و`web-0.3.2` بـ`YAWMI_DB_NAME=raqib`، ثم مسبار الصحة | الحاويتان `healthy` و`GET /v1/health/live -> 200`؛ ثم `e2e live=ok` |
| R9 | 8 (العدّ) | عدّ على `raqib` مقابل العدّ قبل البروفة | لا فرق في أي جدول، والدفتر من `0001` إلى `0004` |
| R10 | تنظيف البروفة | `vps_docker_stop` لمشروع الواجهة | الحاويتان `Exited (0)` |
| — | 9 | لم يُتمرَّن (مزامنة رقيب في n8n) | — |

**ما ينتظره W20 من هذه الأسطر بالضبط:**

- **الترتيب 3 ثم 4 ثم 5 لا يتبدل:** R5a أثبت أن الملاذ الأخير يفشل (`drop=exit=3 class=sql_refused`) ما دامت قاعدة `yawmi` موجودة، ولا يغيّر شيئاً، وR4 ثم R5b أثبتا أنه ينجح بعد حذفها.
- **الخطوة 3 بلا تحذير `role_kept`:** طبع R3c `class=none`، أي أن ملف stderr للنسخة كان فارغاً، فلم يصل سطر `0015 down: … not dropped`، مع أن الدور بقي فعلاً (`roles_before=4 account_delete=yes` في R5a). وسبب غياب التحذير لم يُعرف (المرجّح أن الأمر لا يُخرج تحذيرات Postgres، وهذا استنتاج). فلا يُنتظر ذلك السطر، ويُحكم بأسطر الخطوة 5: `roles_left=0 account_delete=no`.
- **المحمّلات 2 إلى 4:** `class=other` كلمة غلاف النسخة، والمرجّح (استنتاج) أنها أسطر `NOTICE` لفحوصها التي تذهب إلى stderr. وفي الإنتاج لا سطر `class` أصلاً: يُحكم بأسطر المحمّل نفسه كما في 4 و4ب و4ج، وخروجه بـ0 (أي مجسّ غير مرفوض يوقف المحمّل).
- **الخطوة 5 في W20 يدوية:** ملف الملاذ الأخير في البروفة (`deploy/rehearsal/yawmi-rehearsal-lastresort.yml`) تمريني وحده، وأسطره `lastresort …` لا تُطبع في الإنتاج. وفي W20 تُنفَّذ بنود 4د «الملاذ الأخير» 1 إلى 4 كما هي، ويُحكم بالتحقق في بندها 4 (الدفتر ينتهي بـ`0004_local_goals.sql`، وعدد العادات يساوي ما قبل الترحيل)، وبأن لا يبقى دور `yawmi_account_delete`.
- **قاعدة `0013_down`:** الخطوة 3 تشمل `0013`، فقبلها عدّ `meditation=<n>` على `raqib`، ونص الموافقة يسمّي الفقد. وعلى النسخة كان `0`.

## ملحق و · دور النسخ `yawmi_backup` بدل المدير (C-13، D-151)

**يحتاج موافقة المالك المستقلة لكل عملية على حدة.** الغاية: ألا تحمل حاوية النسخ كلمة مرور المدير. الترحيل `api/db/migrations/0021_backup_role.sql` ينشئ الدور `yawmi_backup`: يدخل، ويقرأ كل جداول `yawmi` وتسلسلاته متجاوزاً سياسات الصفوف (`BYPASSRLS`، لأن `pg_dump` يرفض جدولاً تخفي سياسته صفوفاً عنه)، ولا يكتب فيه شيئاً، ولا يقرأ مخططاً غيره، وحد اتصالاته 3. وله `CREATEDB` وحده زيادةً على ما يحتاجه `pg_dump`: فحص الاسترجاع ينشئ القاعدة المؤقتة `yawmi_restore_check` ويملكها ويحذفها، ولا يمنحه ذلك شيئاً على أي قاعدة قائمة. وهذا أثر باقٍ مقبول، يُذكر عند المراجعة. يثبت الاختباران `api/tests/test_migrations.py::test_0021_backup_role_is_refused_every_write_and_reads_with_row_security_off` و`api/tests/test_backup_job.py::test_backup_run_writes_an_encrypted_file_its_fingerprint_and_counts` أنه يُرفض كل كتابة وأن `backup.sh` كله يعمل به. ولا تتغير صورة النسخ (`0.1.0`): يتغير ملف compose وحده.

**الشرط المسبق:** انتهت الخطوتان 15 و16 (المشاريع على `YAWMI_DB_NAME=yawmi`). ملف الانتقال الأول يرفض قاعدة مصدر دفترها غير ملفات الأساس (`is not the baseline's`)، فتطبيق `0021` على `raqib` قبل الانتقال يوقفه. وصورة الواجهة التي يُشغَّل بها `yawmi-migrate.yml` تحمل `0021` (أول إصدار بعد هذا التغيير، ورفع وسمه ينتظر المالك كما في الملحق أ).

**الترتيب لا يتبدل** (ملف `yawmi-backup.yml` الجديد لا يصل إلى الخادم قبل البند 4: من دونه لا يدخل الدور فتفشل كل نسخة بـ`alert=backup_failed`):

1. **نسخة بالإعداد الحالي وبصمتها** كما في الخطوة 13 (الحاوية ما زالت تدخل بالمدير). منها `YAWMI_BACKUP_FILE` و`YAWMI_BACKUP_SHA256` للبند 3.
2. **كلمة مرور الدور:** تُولَّد على الخادم في `yawmi_backup_cfg` بملف مالكه `70:70` بنمط `0400`، ولا تُطبع ولا تمر بمحادثة ولا بمتغير:

   ```sh
   docker run --rm --log-driver none --user 0 -v yawmi_backup_cfg:/cfg --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c 'umask 077; [ ! -e /cfg/backup_pw ] || { echo "backup_pw exists: kept"; exit 0; }; head -c 48 /dev/urandom | base64 | tr -d "\n/+=" | head -c 40 > /cfg/backup_pw; chown 70:70 /cfg/backup_pw; chmod 0400 /cfg/backup_pw; wc -c < /cfg/backup_pw'
   ```

   المطبوع المتوقع: `40` (عدد الحروف وحده)، أو `backup_pw exists: kept` في تشغيل ثانٍ. والأمر بـ`--user 0` لا بـ`70:70`: ملفات `yawmi_backup_cfg` لـ`70:70` أما جذره فللجذر، فالمستخدم 70 لا ينشئ فيه ملفاً (`can't create /cfg/backup_pw: Permission denied`، D-166). ومن حاوية جذر أُسقطت قدراتها يلزم `--cap-add CHOWN`، ويُعدّ الملف قبل `chown` (الجذر بلا `DAC_READ_SEARCH` لا يقرأ ملفاً `0400` لغيره).

   **من واجهة Docker Manager:** لا تشغّل `docker run` ولا `docker exec`، فتُنفَّذ أوامر البندين 2 و3 بمشروع مساعد لمرة واحدة، خدماته متتالية بـ`depends_on: condition: service_completed_successfully`، وخدمة ضبط كلمة المرور فيه بـ`logging: driver: none`. كذلك نُفّذ في الإنتاج (`yawmi-backup-role` ثم `yawmi-pg-hba`، D-166 وD-167). ولا يُحذف المشروعان: الأول يركّب `yawmi_backup_cfg` وفيه النسخة الوحيدة من كلمة المرور، والثاني يركّب `raqib_pgdata`، وحذف الـvolumes معه يمحو قاعدة رقيب كلها.
3. **الترحيل ثم كلمة المرور:** `yawmi-migrate.yml` كما في الخطوة 14 بـ`YAWMI_DB_NAME=yawmi` وملف البند 1 وبصمته، بلا وسائط. المطبوع المتوقع: `applied 0021_backup_role.sql` ثم `verify=ok` (والدور بلا كلمة مرور بعدُ فلا يدخل). وقبل كلمة المرور: `docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d yawmi -Atc "SHOW shared_preload_libraries"` لا يحوي `pg_stat_statements`، فهذه الوحدة إن حُمِّلت تحفظ نص الجملة ومعه كلمة المرور لكل قواعد الخادم، ولا يوقفها تعطيل السجل. وإن حواها فلا يُكمل البند إلا إن طبع `SHOW pg_stat_statements.track_utility` القيمة `off`، وإلا يتوقف ويُسأل المالك. ثم تُضبط كلمة المرور على الدور بحاوية مؤقتة تقرأ الملفين للقراءة فقط، في معاملة تعطّل تسجيل الجمل (لا تمر كلمة المرور بوسيط أوامر ولا متغير ولا سجل):

   ```sh
   docker run --rm -i --log-driver none --network raqib_internal -e PGHOST="$YAWMI_DB_HOST" -e PGUSER=raqib_admin -e PGDATABASE=yawmi -v raqib_secrets:/run/raqib:ro -v yawmi_backup_cfg:/run/yawmi-backup:ro --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -c '[ "$(wc -c < /run/yawmi-backup/backup_pw)" -eq 40 ] || { echo "backup_pw is not 40 characters: run item 2"; exit 1; }; export PGPASSWORD="$(cat /run/raqib/admin_pw)"; psql -v ON_ERROR_STOP=1 -v VERBOSITY=terse --no-psqlrc -q && echo rotated' <<'SQL'
   BEGIN;
   SET LOCAL log_statement = 'none';
   SET LOCAL log_min_error_statement = 'panic';
   SET LOCAL log_min_duration_statement = -1;
   \set pw `cat /run/yawmi-backup/backup_pw`
   ALTER ROLE yawmi_backup PASSWORD :'pw';
   COMMIT;
   SQL
   ```

   المطبوع المتوقع: `rotated`. ثم يُقرأ الدور (أعلام فقط):

   ```sh
   docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d yawmi -Atc "SELECT rolcanlogin, rolbypassrls, rolcreatedb, rolsuper, rolconnlimit, rolpassword IS NOT NULL FROM pg_authid WHERE rolname = 'yawmi_backup'"
   ```

   المطبوع المتوقع: `t|t|t|f|3|t`. ثم القواعد التي يصلها الدور (`LOGIN` و`BYPASSRLS` على العنقود كله، وما يُمنح لـ`PUBLIC` في قاعدة يصله):

   ```sh
   docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d yawmi -Atc "SELECT string_agg(datname, ' ' ORDER BY datname) FROM pg_database WHERE datallowconn AND has_database_privilege('yawmi_backup', datname, 'CONNECT')"
   ```

   المطبوع المتوقع `yawmi` وحدها. وأي اسم آخر (`raqib` أو `postgres` أو `template1` بمنحة `PUBLIC` الافتراضية، وهو ما طبعه الإنتاج في D-166: `postgres raqib template1 yawmi`) معناه أن الدور يدخلها ويقرأ فيها ما مُنح لـ`PUBLIC` متجاوزاً سياسات الصفوف. فيُقصر بأسطر في `pg_hba.conf` (إعداد خادم، بموافقة المالك المستقلة، D-167) قبل البند 4، ولا يُسحب `CONNECT` من `PUBLIC` بدلاً منها (يمس أدوار رقيب). ودفتر الترحيلات `SELECT count(*) FROM yawmi.schema_migrations` يطبع `18` بعد `0021` مباشرة، ويزيد واحداً بكل ترحيل بعده (`23` عند `0026`).

   **أسطر `pg_hba.conf`:** ثلاثة، قبل السطر العام `host all all all scram-sha-256` (آخر سطر في ملف صورة `postgres`؛ أسطر `trust` قبله للاتصال من داخل الحاوية وحدها). الثاني لازم: `backup.sh` يسترجع النسخة في قاعدته المؤقتة `yawmi_restore_check` ويدخلها، فسطر الرفض وحده يُفشل كل نسخة بـ`restore_check_failed`. والدور ينشئ تلك القاعدة ويحذفها بنفسه، فلا يفتح السطر قاعدة قائمة:

   ```
   host  yawmi                yawmi_backup  all  scram-sha-256
   host  yawmi_restore_check  yawmi_backup  all  scram-sha-256
   host  all                  yawmi_backup  all  reject
   ```

   تُكتب بحاوية مؤقتة بالمستخدم `70:70` (مالك مجلد البيانات وملفه بنمط `0600`) بلا شبكة، بعد نسخة من الملف بجانبه، ولا تتغير إن وُجدت:

   ```sh
   docker run --rm -i --user 70:70 --network none --cap-drop ALL -v raqib_pgdata:/pgdata --entrypoint sh ghcr.io/nexgen94/yawmi-backup:0.1.0 -s <<'SH'
   set -e
   f=/pgdata/pg_hba.conf; b=/pgdata/pg_hba.conf.bak-before-yawmi-backup
   if grep -q yawmi_backup "$f"; then echo "hba=already"; exit 0; fi
   [ -e "$b" ] || cp -p "$f" "$b"
   awk '!d && $1=="host" && $2=="all" && $3=="all" && $4=="all" && $5=="scram-sha-256" {print "host yawmi yawmi_backup all scram-sha-256"; print "host yawmi_restore_check yawmi_backup all scram-sha-256"; print "host all yawmi_backup all reject"; d=1} {print} END{if(!d) exit 7}' "$b" > /tmp/hba.new
   cat /tmp/hba.new > "$f"
   echo "hba=edited lines=$(wc -l < "$b")->$(wc -l < "$f")"
   SH
   docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d yawmi -Atc "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL"
   docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d yawmi -Atc "SELECT pg_reload_conf()"
   ```

   المطبوع المتوقع: `hba=edited lines=N->N+3`، ثم `0` (الملف المكتوب بلا خطأ؛ يُقرأ قبل إعادة التحميل، فغير `0` يوقف البند وتُعاد النسخة)، ثم `t`. ولا إعادة تشغيل لـPostgres. والخروج بـ`7` معناه أن السطر العام غير موجود بهذه الصيغة: لا يُكتب شيء، ويُسأل المالك. وهذا الاستعلام يقرأ المنح وحدها فيبقى مطبوعه كما هو بعد الأسطر، فيُثبَت القصر بدخول الدور (من حاوية مؤقتة بكلمة مروره كأمر البند 3) إلى `yawmi` (يطبع `yawmi_backup`)، وإلى `yawmi_restore_check` (المتوقع `database "yawmi_restore_check" does not exist`، أي أن السطر سمح)، وإلى `raqib` و`postgres` و`template1` (المتوقع `pg_hba.conf rejects connection`).
4. **تحديث مشروع `yawmi-backup`** بملف `deploy/compose/yawmi-backup.yml` من `main`: `PGUSER: yawmi_backup` و`YAWMI_ADMIN_PW_FILE: /run/yawmi-backup/backup_pw`، ولا `raqib_secrets` فيه. ثم تشغيل يدوي واحد:

   ```sh
   docker exec yawmi-backup /bin/sh /opt/yawmi-backup/backup.sh
   docker exec yawmi-backup sh -c 'ls /run/raqib 2>&1 | head -1'
   ```

   المطبوع المتوقع: سطر `yawmi-backup: ok file=… sha256=… tables=…`، ثم `ls: /run/raqib: No such file or directory` (لا سر للمدير في الحاوية). و`the operator password file is unreadable` ← ملف `backup_pw` ليس لـ`70:70` أو غائب (البند 2). و`password authentication failed` ← أمر كلمة المرور في البند 3 لم يُشغَّل بعد آخر توليد للملف. و`restore_check_failed` مع `pg_hba.conf rejects connection` لقاعدة `yawmi_restore_check` ← سطرها الثاني غائب من `pg_hba.conf` (البند 3). و`restore_check_failed` في كل تشغيل بلا ذلك ← قاعدة `yawmi_restore_check` بقيت من تشغيل قُتل أيام الدخول بالمدير فهي ملكه: تُحذف بالمدير (`DROP DATABASE yawmi_restore_check`). و`pg_dump failed` مع `permission denied` ← جدول بلا منحة: يُعاد `yawmi-migrate.yml` بلا وسائط فتُعاد المنح كلها.
- **تدوير كلمة المرور:** حذف `backup_pw` بحاوية مؤقتة (`docker run --rm --user 0 -v yawmi_backup_cfg:/cfg --entrypoint rm ghcr.io/nexgen94/yawmi-backup:0.1.0 /cfg/backup_pw`)، ثم البند 2، ثم أمر ضبط كلمة المرور في البند 3 (المطبوع `rotated`)، ثم التشغيل اليدوي في البند 4.
- **التراجع:** ملف `deploy/compose/yawmi-backup.pre-0021.yml` (`PGUSER: raqib_admin` و`raqib_secrets` مركّب) وتحديث المشروع، ثم إن لزم `api/db/migrations/down/0021_down.sql` بصلاحية المدير (يسحب صلاحيات الدور في القاعدة ويحذفه، ويبقيه بتحذير إن بقيت له قاعدة مؤقتة `yawmi_restore_check` من تشغيل قُتل: تُحذف أولاً)، وحذف `backup_pw` بالأمر أعلاه. وأسطر `pg_hba.conf` تُرفع بإعادة النسخة التي بجانبه فوقه (بالحاوية المؤقتة نفسها: `cat "$b" > "$f"`) ثم `SELECT pg_reload_conf()`؛ وفي الإنتاج اسم النسخة `pg_hba.conf.bak-20261214` (D-167).

## ملحق ز · إصدار API `0.4.4` وweb-0.5.0 (v3)

**يحتاج موافقة المالك المستقلة لكل عملية** (وسم، سحب، تحديث مشروع)، والخطوات خطوات الملحق أ. **لا ترحيل في هذا الإصدار:** آخر ترحيل `0026_refresh_prev_hash.sql` نزل مع `0.4.3`، فلا يُشغَّل `yawmi-migrate.yml` ولا يتغير دفتر الترحيلات (`23`).

**الترتيب: API قبل الويب.** وسم `api-v0.4.4` وبناؤه (الخطوة 5)، ثم وسم `web-v0.5.0` وبناؤه (11أ). والسبب: صفحة v3 تحفظ تخطيط الرئيسية ببطاقاتها الجديدة (`review` و`closed` و`plan` و`goals`)، وAPI `0.4.3` يرفض تخطيطاً فيه بطاقة لا يعرفها. وملفا `yawmi-api.hostinger-*.yml` يحملان الوسمين في مشروع واحد، فتحديث واحد بهما ينشر الاثنين معاً. فالتحديث مرتان: الأولى بسطر `image:` لـAPI وحده (`0.4.4` مع `web-0.4.7`؛ والملفان بعد الدمج يحملان `web-0.5.0`، فيُعاد سطر الويب يدوياً إلى `web-0.4.7` في واجهة Hostinger لهذا التحديث وحده)، ثم فحص الصحة (الخطوة 8)، ثم الثانية بـ`web-0.5.0`. والويب `web-0.4.7` يعمل مع `0.4.4`: كل ما تغيّر فيها إضافة أو دمج.

**ما في API `0.4.4`:**
- **دمج تخطيط الرئيسية (#202، V3-04):** `home_layout` يُدمج مع المحفوظ بدل أن يستبدله: صفحة من قبل v3 تعرف تسع بطاقات فتحفظ تغييرها، وتبقى بطاقات v3 المحفوظة في مكانها وبظهورها (`merged_home_layout`). وAPI يقبل بطاقات v3 الأربع، و`late` يبقى مقبولاً من صفحة أقدم.
- **التقويم (#206، V3-06):** `GET /v1/calendar` يُرجع `rest_days` (أيام الراحة الأسبوعية السارية في المدى، كل تغيير من يومه)، و`rest` على عنصر العادة في يوم راحة. حقلان مضافان بقيمة افتراضية.
- **رمز التجديد والأجهزة (#216، D-186، D-187):** `POST /v1/auth/refresh` يقبل رمز التجديد السابق داخل مهلة 60 ثانية، ويُرجع في كل تكرار داخلها الرمز التالي نفسه (مشتقاً بـHMAC من `YAWMI_JWT_SECRET`)، فإعادة تحميل الصفحة أثناء التجديد لا تُخرج الشخص. وبعد المهلة يبقى التكرار إعادة استعمال تُبطل الجهاز كما كان. وكل قبول داخل المهلة سطر `INFO` في `yawmi.auth` بمعرّف الجهاز ووقت التدوير، بلا رمز ولا هاش ولا عنوان.
- **تسرّب `YAWMI_JWT_SECRET` بعد هذا الإصدار:** تدوير السر وحده لم يعد يكفي: من يملك السر القديم ورمزاً سابقاً لجهاز يستخرج رمزه الحالي، فالإجراء تدوير السر وإبطال كل جهاز حي معاً (ملحق ج).
- تحديثات اعتماديات الخادم (#166، #191، #209).

**ما في web-0.5.0 (v3، #199–#218):** التصميم الجديد كله: الأساس والرموز والأيقونات (#199)، والحالات والمكوّنات المشتركة (#200)، والإطار وإزالة كل اختصارات لوحة المفاتيح (#201)، والرئيسية ولوحة تخصيصها (#202)، ولوحة اليوم والصباح والمساء والسجل (#203)، والمهام والأهداف والرسالة (#204)، ولوحة «مساعد يومي» الجانبية و`/ask` (#205)، والأسبوع والتقويم (#206)، والعادات و«إنجازاتي» (#207)، والجلسات والمراجعة والإعدادات (#208). ومعها إصلاحات: ربط العادة بالهدف وجلسات التركيز لشخص واحد (#211، #213، SEC-7)، والتغيير المحلي المعلّق يغلب قيمة أقدم من الخادم (#212)، وتخفيف التحميل الأول (#214)، وإصلاحات إمكانية الوصول من مصفوفة المسارات (#215)، وإغلاق ملاحظة يوم الراحة بـEscape (#217)، والمراجعة الأخيرة (#218).

**التحقق:** بعد التحديث الأول فحص الصحة (الخطوة 8). وبعد الثاني: فتح الويب، والدخول، وإعادة تحميل الصفحة فور فتحها، فتبقى الجلسة قائمة.

**التراجع:** بعكس الترتيب: الويب أولاً إلى `web-0.4.7`، ثم API إلى `0.4.3` إن لزم، كلٌّ بتحديث المشروع. ولا ترحيل يُرجَع. وبعد رجوع API إلى `0.4.3` يُقرأ تخطيط رئيسية محفوظ فيه بطاقات v3 `null` (`synced_from_stored` يترك القيمة التي لا تصح)، فلا يأتي من الخادم تخطيط: الجهاز الذي عنده نسخة محلية يبقى عليها، والجهاز الجديد يرى الترتيب الافتراضي. وأول حفظ على `0.4.3` يستبدل التخطيط كله، فيضيع موضع بطاقات v3 عند الترقية من جديد. وحدث تخطيط v3 عالق في الطابور يأخذ 422 فيُنقل إلى `quarantine` في الـoutbox، لا يضيع ولا يوقف الطابور. والرجوع بالويب وحده يكفي ما لم يكن الخلل في API.
