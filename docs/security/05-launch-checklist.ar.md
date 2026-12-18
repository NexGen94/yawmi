# قائمة فحص الإطلاق الأمنية لـ«يومي»

> مرجع داخلي، 2026-12-13، على `main` عند `1d71efe`، وحُدّثت الصفوف حتى `1e83ad7` (PR #156 إلى #171).
> كل صف حماية من الوثائق 01 إلى 04، والعمود «المصدر» يشير إلى رقم الادعاء هناك.
> الحالة: ✅ متحقق (ملف أو اختبار على `main` يثبته)، 🟡 جزئي (مضبوط في المستودع، والخادم أو اللوحة لم يُفحصا، أو بقي خطر معلوم)، ❌ ناقص. و«✅ قبول» خطر معلوم قبله المالك بقرار مكتوب في مستودع التخطيط، ويبقى الخطر قائماً كما هو موصوف.
> الإثبات: `path::name` لاختبار، أو رقم PR، أو أمر، أو خطوة في `deploy/RUNBOOK.md`.

## 1. المدخلات وحدود المعدل

| # | البند | المصدر | الإثبات | الحالة |
|---|---|---|---|---|
| C-01 | حد حجم الجسم قبل قراءته | S-02، S-03، S-04 | `api/tests/test_body_limit.py::test_t1_an_anonymous_body_over_the_cap_is_refused_before_the_route_runs`، PR #95 | ✅ |
| C-02 | ميزانية الأجسام الكبيرة | S-05، T-04 | PR #95. أُعيد القياس بحدود `main` عند `55a75e5` (`MAX_BATCH=100`، `BODY_LIMIT_EVENTS=BODY_INFLIGHT_BUDGET=1,741,824`) بطريقة SEC-1 (`api/tools/e2e_server.py` على Postgres محلي، Windows 11، Python 3.13): جسم `{}` كثيف بحجم 1,741,822 بايت ← 422، وذروة الذاكرة 131.0 ميغابايت من 84.7 في السكون (الحد 300، و`mem_limit` 384). وجسمان أقصيان معاً ← الثاني 503 مع `Retry-After: 5`، والذروة بعدهما 131.6 | ✅ |
| C-03 | حد الوكيل للجسم والمعدل | S-06، S-20 | `deploy/compose/yawmi-api.hostinger-regexp.yml:72-89`. القيم على الخادم لم تُفحص | 🟡 |
| C-04 | حدود الحقول والقوائم والسقوف لكل مستخدم | S-08 إلى S-18 | PR #110، `api/yawmi/limits.py:126-157` | ✅ |
| C-05 | حد المعدل في الخادم لكل عنوان ولكل مستخدم | S-21 | `api/tests/test_rate_limits.py::test_ip_limit_429_with_retry_after_and_arabic` | ✅ |
| C-06 | حارس أكواد الإقران لكل عنوان وسقفه العام | S-24، S-25، L-14، S-22، S-23، T-09 | `api/tests/test_auth.py::test_wrong_codes_from_distinct_clients_reach_a_ceiling_that_expires_no_code`، PR #111 | ✅ |
| C-07 | إيقاف الإقران للجميع بالسقف العام | S-28، S-28b، T-10 | ثمن مقبول في SEC-8 (PR #111)، بلا ضابط إضافي. قبِله المالك صراحةً (D-151) | ✅ قبول |
| C-08 | CAPTCHA في الدخول | S-26، T-14 | `deploy/AUTH-EMAIL.md:35`. مطفأ افتراضياً، وحالته في Supabase لم تُفحص | 🟡 |
| C-09 | كل مسار مصنّف في اختبار العزل | L-01 إلى L-06، S-19، L-27 | `api/tests/test_tenant_isolation.py::test_every_route_is_classified_exactly_once` | ✅ |

## 2. الأسرار والحاوية

| # | البند | المصدر | الإثبات | الحالة |
|---|---|---|---|---|
| C-10 | لا `.env`، والأسرار من الـvolume أو البيئة، و`SecretStr` | S-36، S-39، S-29 إلى S-35 | `api/yawmi/settings.py:1-6`، `api/yawmi/settings.py:34-39` | ✅ |
| C-11 | لا اسم للمالك في الملفات | S-40 | سير العمل `owner-name-guard` | ✅ |
| C-12 | المفتاح الخاص للنسخ عند المالك وحده | S-37 | `deploy/RUNBOOK.md` الخطوة 17 | 🟡 |
| C-13 | حاوية النسخ تحمل كلمة مرور المدير | S-38، T-24 | الترحيل `0021_backup_role.sql` (D-151): `api/tests/test_migrations.py::test_0021_backup_role_is_refused_every_write_and_reads_with_row_security_off` و`api/tests/test_backup_job.py::test_backup_run_writes_an_encrypted_file_its_fingerprint_and_counts`، و`deploy/compose/yawmi-backup.yml` بلا `raqib_secrets` (`api/tests/test_compose_files.py::test_backup_compose_is_limited_hardened_and_reads_no_password_from_the_environment`). أثر باقٍ: للدور `CREATEDB` لفحص الاسترجاع | 🟡 التطبيق على الخادم ينتظر المالك: `deploy/RUNBOOK.md` الملحق و |
| C-14 | الحاوية للقراءة فقط وبلا صلاحيات | S-51 | `deploy/compose/yawmi-api.hostinger-regexp.yml:48-56` | ✅ |
| C-15 | فحص أسرار آلي في CI | T-22 | سير العمل `secret-scan` (`.github/workflows/secret-scan.yml`): gitleaks على التاريخ كله في كل PR وكل دفع إلى `main`، و`.gitleaks.toml` يستثني بصمات المتجهات وحدها بدليلها، PR #156 | ✅ |

## 3. النقل والترويسات

| # | البند | المصدر | الإثبات | الحالة |
|---|---|---|---|---|
| C-16 | TLS على كل الموجّهات | S-41 | `deploy/compose/yawmi-api.hostinger-regexp.yml:80-82` | 🟡 الشهادة الفعلية لم تُفحص |
| C-17 | HSTS وnosniff وno-referrer | S-42، S-43، T-03 | `api/tests/test_compose_files.py::test_every_router_sends_hsts_nosniff_and_no_referrer` | 🟡 مضبوط في الوكيل، والرد الفعلي لم يُفحص بـ`curl -sI` |
| C-18 | CSP وعدم التأطير في كل `location` | S-44، S-45، T-01 | `web/tests/nginx.test.ts` | ✅ |
| C-19 | `no-store` لردود `/v1` | S-47، S-46 | `web/nginx.conf:48-49`، `api/yawmi/main.py:154-156` | ✅ |
| C-20 | لا CORS | S-48 | بحث في `api/yawmi` | ✅ |
| C-21 | تحويل HTTP إلى HTTPS | S-50 | إعداد الوكيل المشترك خارج المستودع | 🟡 يُفحص بطلب HTTP واحد على الخادم بموافقة المالك |

## 4. الدخول والجلسات

| # | البند | المصدر | الإثبات | الحالة |
|---|---|---|---|---|
| C-22 | لا كلمات مرور في الويب، وPKCE للمزوّدين | L-13، L-07 إلى L-09 | `web/src/auth/client.ts:90`، PR #75. إطفاء دخول كلمة المرور في Supabase لم يُفحص | 🟡 |
| C-23 | تحقق توكن Supabase (خوارزمية وجمهور ومُصدر) | L-10، L-11، T-13 | `api/yawmi/auth/supabase.py:236-247` | ✅ |
| C-24 | التسجيل مغلق افتراضاً | L-12 | `api/tests/test_signup.py::test_signup_closed_refuses_new_sub_403_and_writes_nothing` | ✅ |
| C-25 | رمز وصول 15 دقيقة، HS256 مثبّت | L-16 | `api/yawmi/auth/tokens.py:19` (`ALGORITHM`) و`:80` (الفك) | ✅ |
| C-26 | تدوير رمز التجديد وكوكي HttpOnly Strict | L-17، L-18، L-20 | `api/tests/test_auth.py::test_refresh_with_body_rotates_token` | ✅ |
| C-27 | كشف إعادة استعمال رمز التجديد | L-19، T-11 | `api/tests/test_refresh_reuse.py::test_a_rotated_token_presented_again_revokes_the_device` و`::test_through_the_route_a_reused_token_revokes_the_native_device` (الذاكرة وPostgres). بعد مهلة 60 ثانية من آخر تدوير يُبطل الجهاز وتُحذف اشتراكات إشعاراته. وداخل المهلة يُقبل الرمز السابق كلما جاء ويُرد بالخلف نفسه الذي أصدره التدوير، بلا أي تغيير (D-186، `::test_inside_the_grace_the_predecessor_once_gets_its_successor_back` و`::test_replays_inside_the_grace_are_idempotent_and_reuse_past_it`). الهاش السابق محفوظ (`devices.prev_refresh_hash`، 0026)، فلا يُبطل الجهاز إلا الرمز الذي استبدله آخر تدوير، ومعرّف جهاز مع رمز خاطئ رد 401 لا يغيّر شيئاً (`::test_a_random_token_with_a_known_device_id_revokes_nothing`). ثمن D-186: خلال 60 ثانية من التدوير يُستبدل الرمز السابق بالحالي، وكل قبول سطر تدقيق في `yawmi.auth` | ✅ |
| C-28 | قرار مكتوب بمدة الجلسة (15 دقيقة و90 يوماً) | L-25 | قرار المالك D-150 في مستودع التخطيط: 15 دقيقة للوصول و90 يوماً للتجديد وسببهما، والقيمتان في `api/yawmi/settings.py:40-41` | ✅ |
| C-29 | الإبطال يقطع فوراً | L-21، T-12 | `api/yawmi/auth/tenant.py:29-36` | ✅ |
| C-30 | سطر RUNBOOK عن عدم قراءة القاعدة | L-22 | `deploy/RUNBOOK.md:17` صُحِّح: الخادم يقرأ صف الجهاز والمستخدم في كل طلب. `api/tests/test_account.py::test_a_revoked_devices_access_token_is_401_at_once` و`::test_a_token_whose_device_moved_to_another_user_is_401` و`::test_a_disabled_user_is_401_on_every_route`، و`api/tests/test_auth.py::test_a_revoked_or_unknown_service_token_is_401_at_once` | ✅ |
| C-31 | توكن الخدمة محصور بالمالك | L-15، L-29، L-04، L-30، T-16 | `api/tests/test_revoke_owner_scope.py::test_the_owner_cannot_revoke_another_users_device_on_postgres`، PR #114 | ✅ |
| C-32 | مساران يقبلان توكن الخدمة بلا حصر نوع | L-34، T-17 | `api/tests/test_service_token_routes.py::test_me_with_a_service_token_answers_the_user_it_was_issued_for` و`::test_vapid_public_key_with_a_live_service_token_is_the_public_key` و`::test_me_with_a_revoked_or_unknown_service_token_is_401`. السلوك مقصود: توكن الخدمة يعمل باسم مستخدمه وحده، والمفتاح العام عام | ✅ |

## 5. البيانات

| # | البند | المصدر | الإثبات | الحالة |
|---|---|---|---|---|
| C-33 | عزل RLS بين المستخدمين | D-23، L-28، T-07 | `api/tests/test_tenancy_db.py::test_a_tenant_sees_and_writes_only_its_own_rows`، PR #73 | ✅ |
| C-34 | حذف الحساب من التطبيق | D-01 إلى D-10، D-28، D-38، L-31، D-26، D-27 | `api/tests/test_account_delete_api.py::test_owner_account_delete_refused_409`، `deploy/RUNBOOK.md:862` | ✅ |
| C-35 | التصدير | D-25 | `api/yawmi/export.py:30-35` | ✅ |
| C-36 | النسخ مشفّرة ولا نسخة بلا تشفير | D-12، T-23 | `deploy/backup/backup.sh:83-85`، وتشغيلها اليومي على الخادم لم يُفحص | 🟡 |
| C-37 | اختبار الاسترجاع كل 3 أشهر وقياس RTO | D-24، T-25 | `deploy/RUNBOOK.md` الخطوة 17، و`deploy/RUNBOOK.md:794` | 🟡 لا سجل لاختبار دوري، وRTO غير مقاس |
| C-38 | السجلات بلا أجسام ولا نصوص ذكاء | D-11 | `api/yawmi/main.py:203-207`، `api/yawmi/ai/service.py:20-21` | ✅ |
| C-39 | علم `YAWMI_LOG_BODIES` لا يقرؤه كود | D-11 | حُذف من `api/yawmi/settings.py`: `api/tests/test_settings.py::test_a_leftover_log_bodies_variable_neither_breaks_the_start_nor_appears` | ✅ |
| C-40 | موافقة لكل مزوّد ذكاء، و`source_id` من حمولة المستخدم | D-20، D-21، T-20 | `api/yawmi/ai/service.py:9-10` | ✅ |
| C-41 | سياسة الخصوصية تطابق المزوّدين في الكود | D-16 إلى D-19 | القسم 4 من `docs/legal/privacy.ar.md` (ونسخة الويب مطابقة) يسمّي Groq وAnthropic وDeepSeek ومتى يُستعمل كل منها، والموافقة لكل مزوّد: `api/tests/test_privacy_providers.py::test_section_4_names_every_provider_the_code_can_call` ، و`web/tests/pages/legal.test.tsx` (النسختان متطابقتان). استعمال DeepSeek في الإنتاج قرار المالك (C-44) | ✅ |
| C-42 | العينات الصحية الخام لا تذهب إلا إلى Anthropic | D-07 | `api/yawmi/ai/service.py:249-255` | ✅ |
| C-43 | حصة الذكاء ومفتاح إيقافه | S-27، T-21 | `api/tests/test_ai_quota.py::test_a_non_owner_gets_three_asks_then_a_429`، `api/tests/test_ai_kill_switch.py::test_k1_a_disabled_service_refuses_every_route_for_everyone` | ✅ |
| C-44 | مراجعة قانونية سعودية (نظام حماية البيانات الشخصية) | D-30، D-39، D-31 إلى D-37 | لا ذكر في المستودع، والسياسة مسودة | ❌ عرض أسئلة الفصل 3 من `03-data-rules.ar.md` على مراجع قانوني قبل فتح التسجيل |

## 6. الاعتماديات والمراقبة والفحص

| # | البند | المصدر | الإثبات | الحالة |
|---|---|---|---|---|
| C-45 | تحديث الاعتماديات (Dependabot أو Renovate) ووتيرة مكتوبة | S-53، S-56، T-26 | `.github/dependabot.yml`: أسبوعياً كل أحد لـuv (`api/uv.lock`) وnpm وأفعال GitHub وDocker، والتحديثات الصغرى مجمّعة، PR #156 | ✅ |
| C-46 | فحص ثغرات الاعتماديات | S-54 | الخطوة «Dependency audit (pip-audit)» في `.github/workflows/api-tests.yml`، والخطوة «Dependency audit (npm audit)» في `.github/workflows/web-tests.yml`، والفحصان أسبوعياً في `.github/workflows/dependency-audit.yml`، PR #156 | ✅ |
| C-47 | ملفات قفل وأفعال مثبّتة ببصمة | S-55 | `.github/workflows/owner-name-guard.yml:24-28` | ✅ |
| C-48 | أداة تتبّع أخطاء | D-15، T-27 | PR #157 (D-151: Sentry). `api/tests/test_error_tracking.py::test_off_without_a_dsn_file_and_the_sdk_is_not_even_imported`، `api/tests/test_error_tracking.py::test_scrub_removes_the_sensitive_fields`، `api/tests/test_error_tracking.py::test_an_unhandled_exception_is_sent_without_personal_content`، `web/tests/error-tracking.test.ts` (البناء بلا DSN بلا Sentry، والمنقّي)، `web/tests/budget.test.ts`، `deploy/RUNBOOK.md` الخطوة 18 | 🟡 مطفأ حتى ينشئ المالك مشروع Sentry ويكتب الـDSN في ملف السر (الخطوة 18) |
| C-49 | إنذارات ومراقب خارجي | D-14، T-27 | `deploy/RUNBOOK.md` الخطوة 18 | 🟡 ضبط الرابط والمراقب على الخادم لم يُفحص |
| C-50 | سجل تدقيق لأفعال المشغّل | T-27 | `api/tests/test_migrations.py::test_0022_yawmi_api_may_insert_an_audit_record_and_never_change_or_remove_one` (الترحيل 0022: جدول `yawmi.admin_audit` يُضاف إليه سجل لكل أمر، ودور الـAPI يُرفض منه UPDATE وDELETE وTRUNCATE والقراءة) و`::test_0022_on_a_baseline_built_to_0020_admin_reports_stored_false_until_it_runs` (البناء بـ`--baseline --to 0020` لا ينكسر) و`api/tests/test_admin_audit.py` (كل أوامر `yawmi-admin` تكتب السجل في الجدول وسطراً على stderr فيه الأمر والوقت والنتيجة و`stored`، بلا وسائط ولا أسرار ولا بيانات شخصية) و`api/tests/test_admin_audit_wrappers.py` (أغلفة النشر تطبع السطر وتنزعه قبل المصنّف). لا يُكتب سجل لأمر رفضه محلّل الوسائط قبل تشغيله. يثبت الجدول أن السجل لا يُعدَّل ولا يُحذف، لا أن كل سجل صادق: الـAPI يدخل بالدور نفسه، ودور كتابة مستقل لـ`yawmi-admin` تحسين لاحق | ✅ |
| C-51 | Strix يفحص فعلاً | T-31 | التشغيلات الـ99 كلها تخطّت الفحص (السران غير مضبوطين) | ❌ يضبط المالك `STRIX_LLM` و`LLM_API_KEY` ثم تشغيل يدوي |
| C-52 | فحص Claude Security بعد إصلاحات SEC | T-28، T-29 | الفحص الوحيد على `a6e75e9`، قبل الإصلاحات | ❌ إعادة الفحص على `main` الحالي |
| C-53 | اختبار اختراق على نسخة منشورة | T-35 | لم يجرِ | ❌ فحص بيئة الاختبار بموافقة المالك قبل فتح التسجيل |
| C-55 | لا صفحات توثيق، والأخطاء والسجلات بلا مدخلات | S-01، S-07، T-08 | `api/yawmi/main.py:304-306`، `api/yawmi/main.py:177-181` | ✅ |
| C-56 | العمل الثقيل لمستخدم واحد خارج حلقة الأحداث | T-05 | PR #112 (SEC-3). `api/tests/test_assembly_thread.py::test_the_goal_assembly_runs_on_an_assembly_thread` (تجميع الأهداف على خيط `yawmi-assembly`، بهوية الخيط)، و`api/tests/test_bounded_walks.py::test_f4_the_assembly_pool_is_bounded_and_a_cancelled_queued_job_never_runs` (خيطان على الأكثر) و`::test_o1_overview_runs_off_the_loop`. العملية واحدة والحدود في الذاكرة، كما في T-05 | ✅ |
| C-57 | نطاق لكل شخص في المتصفح، ورد متأخر لا يُكتب لغيره | T-02، L-35، D-13 | `web/tests/data/scope-end.test.ts:99`، PR #97، PR #115 | ✅ |
| C-58 | عناوين الإشعارات من قائمة مسموحة، ولا يأخذ أحد اشتراك غيره | S-17، T-18، T-19، L-32 | `api/tests/test_push.py::test_the_subscribe_route_refuses_the_endpoint_of_another_user`، PR #96 | ✅ |
| C-59 | `X-Forwarded-For` من شبكة الوكيل وحدها | S-49 | `api/tests/test_compose_files.py::test_the_api_trusts_forwarded_headers_from_the_proxy_network_only` | ✅ |
| C-60 | جلسة متصفح جديدة تُبطل جهاز المتصفح السابق | L-23 | `api/tests/test_session_replaces_device.py::test_signing_in_again_replaces_the_browsers_device_and_keeps_the_count` و`::test_pairing_with_another_users_live_cookie_revokes_that_device` و`::test_a_service_devices_cookie_is_never_revoked_here` (الذاكرة وPostgres) | ✅ |
| C-61 | حساب محذوف قد يعود فارغاً برمز Supabase قديم | L-26، D-29، T-15 | `deploy/RUNBOOK.md:879`. قبِله المالك صراحةً (D-151) | ✅ قبول، يُعاد النظر قبل فتح التسجيل |
| C-62 | ملفات compose بلا `latest`، وكل ملف بحد 8192 حرفاً | S-52 | `CLAUDE.md:25`، `deploy/RUNBOOK.md:19` | ✅ |
| C-63 | القاعدة في CLAUDE.md عن `ON CONFLICT (id)` تخالف الكود `(user_id, id)` | D-22 | `CLAUDE.md` صار `ON CONFLICT (user_id, id) DO NOTHING` كما في `api/yawmi/events/store.py:239` (موافقة المالك D-151) | ✅ |
| C-64 | الكتابة الصحية من أجهزة iPhone وWatch فقط | L-33 | `api/yawmi/routes/health.py:176` | ✅ |
| C-65 | إجراء مكتوب لتدوير `YAWMI_JWT_SECRET` عند تسرّبه | L-24 | `deploy/RUNBOOK.md:17` (الملحق ج) | 🟡 الإجراء مكتوب، وتجربته لم تُسجَّل |
| C-66 | خريطة تهديدات وقائمة إطلاق بإثبات | T-01 إلى T-35 | هذه الوثائق | ✅ |
