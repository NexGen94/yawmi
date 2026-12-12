# قواعد الدخول في «يومي»: من يدخل، وكيف، وكم تدوم الجلسة

> مرجع داخلي، 2026-12-13، على `main` عند `1d71efe`. كل صف ادعاء له رقم ودليل.
> الدليل `path:line` في المستودع، أو اسم اختبار بصيغة `path::name`، أو رقم PR.
> ما لم يُتحقق منه يحمل الوسم [غير متحقق]، وتجده في «أسئلة مفتوحة» في `README.ar.md`.

## 1. من يدخل: الأدوار

| # | الدور | ما هو | الدليل |
|---|---|---|---|
| L-01 | مجهول | من لم يدخل: يبلغ فحصي الصحة ومسارات الدخول والإقران والتجديد فقط | `api/tests/test_tenant_isolation.py:86`، `api/yawmi/rate_limit.py:33` |
| L-02 | مستخدم | حساب عادي، وجهازه من نوع `iphone` أو `watch` أو `web`. يرى بياناته وحده | `api/yawmi/auth/tenant.py:25-39` |
| L-03 | المالك | حساب واحد فقط عليه `is_owner`، وفهرس فريد يمنع مالكاً ثانياً | `api/db/migrations/0005_accounts_tenancy.sql:65-75` |
| L-04 | توكن الخدمة | توكن من نوع `service` يُصدره المالك بأداة `yawmi-admin`، لا يُجدَّد، صلاحيته 24 ساعة افتراضاً وحتى 8760 ساعة | `api/yawmi/admin.py:125-126`، `deploy/RUNBOOK.md:17` |
| L-05 | المشغّل | من يدير الخادم بأداة `yawmi-admin` والمحمّلات. المحمّلات تعمل بصفة مالك الجداول فترى كل الصفوف | `api/db/migrations/0005_accounts_tenancy.sql:23` |
| L-06 | أدوار القاعدة | `yawmi_api` و`yawmi_user` وغيرهما بلا `BYPASSRLS` ولا تملك الجداول، فتربطها سياسات RLS | `api/db/migrations/0005_accounts_tenancy.sql:21-22`، `api/tests/test_tenancy_db.py::test_the_owner_row_is_reserved_and_alone_and_the_roles_bypass_nothing` |

## 2. كيف يدخل

| # | الطريقة | الدليل |
|---|---|---|
| L-07 | الويب لا يعرض دخولاً بكلمة مرور: البريد والمزوّد فقط. لكن الواجهة تقبل أي توكن Supabase صالح، وملف الإعداد المرجعي لا يطفئ دخول كلمة المرور صراحة، فحاله في لوحة Supabase [غير متحقق] | `web/src/auth/client.ts:203-229`، `deploy/auth/supabase-auth.toml:46-49` |
| L-08 | رابط دخول بالبريد (OTP) عبر Supabase، صالح ساعة واحدة | `web/src/auth/client.ts:203-210`، `deploy/auth/supabase-auth.toml:49`، `deploy/AUTH-EMAIL.md:32` |
| L-09 | مزوّد خارجي (Google أو Microsoft أو Apple) بتدفق PKCE. كلها مطفأة في ملف الإعداد المرجعي، وما فُعّل على الخادم [غير متحقق] | `web/src/auth/client.ts:90`، `web/src/auth/client.ts:221-229`، `deploy/auth/supabase-auth.toml:78-79`، `deploy/AUTH-PROVIDERS.md:1` |
| L-10 | الخادم يتحقق من توكن Supabase بمفاتيح JWKS: ES256 أو RS256 فقط، والجمهور والمُصدر مفحوصان، ولا تحويلات عند جلب المفاتيح | `api/yawmi/auth/supabase.py:26`، `api/yawmi/auth/supabase.py:201`، `api/yawmi/auth/supabase.py:236-243` |
| L-11 | الدخول المجهول في Supabase مرفوض | `api/yawmi/auth/supabase.py:247` |
| L-12 | التسجيل مغلق افتراضاً: هوية جديدة تُرفض بـ403 ما لم يُفتح التسجيل أو تكن في قائمة السماح | `api/yawmi/settings.py:55-59`، `api/tests/test_signup.py::test_signup_closed_refuses_new_sub_403_and_writes_nothing` |
| L-13 | بعد التحقق يتبادل المتصفح توكن Supabase بجلسة «يومي» (`POST /v1/auth/session`)، ثم يُحذف توكن Supabase من التخزين | `web/src/auth/client.ts:6-12`، PR #75 |
| L-14 | الأجهزة غير المتصفحات تُقرن بكود من 8 أرقام يُصدره المشغّل (`POST /v1/devices/pair`)، والكود مربوط بنوع الجهاز | `api/yawmi/admin.py:132`، `api/yawmi/auth/pg_store.py:27` |
| L-15 | لا يُصنع توكن خدمة عبر الإقران: النوع `service` يُرفض بـ403 | `api/yawmi/routes/devices.py:107`، `api/yawmi/routes/devices.py:151` |

## 3. كم تدوم الجلسة، ولماذا

| # | العنصر | المدة أو السلوك | الدليل |
|---|---|---|---|
| L-16 | رمز الوصول (JWT) | 900 ثانية (15 دقيقة)، HS256 مثبّت فلا يُقبل `alg: none` | `api/yawmi/settings.py:40`، `api/yawmi/auth/tokens.py:16`، `api/yawmi/auth/tokens.py:60` |
| L-17 | رمز التجديد | 90 يوماً، عشوائي 32 بايتاً، ولا يُحفظ إلا بصمته | `api/yawmi/settings.py:41`، `api/yawmi/auth/tokens.py:97-109` |
| L-18 | تدوير رمز التجديد | كل تجديد يستبدله بعملية ذرية واحدة | `api/yawmi/auth/pg_store.py:56-60`، `api/tests/test_auth.py::test_refresh_with_body_rotates_token` |
| L-19 | إعادة استعمال رمز قديم | ترد 401، ولا يُبطل الجهاز ولا تُكتشف السرقة (لا كشف لعائلة الرموز). بقية خطر | `api/yawmi/auth/pg_store.py:56-60` |
| L-20 | كوكي المتصفح | `yawmi_rt`، HttpOnly وSecure وSameSite=Strict، ومحصور في `/v1/auth` | `api/yawmi/auth/session.py:5`، `api/yawmi/auth/session.py:31`، `api/yawmi/settings.py:96` |
| L-21 | فحص الجهاز في كل طلب | الجهاز يجب أن يكون موجوداً غير مُبطل، ويخص المستخدم نفسه، والمستخدم نشطاً. فالإبطال يقطع فوراً | `api/yawmi/auth/tenant.py:1-8`، `api/yawmi/auth/tenant.py:29-36` |
| L-22 | تعارض في الوثائق: RUNBOOK يقول إن رمز الوصول لا يقرأ القاعدة ويُقطع عند التحديث التالي، والكود يقرأ الجهاز في كل طلب. الكود هو المرجع، والسطر يحتاج تحديثاً | `deploy/RUNBOOK.md:17`، `api/yawmi/auth/tenant.py:3-5` |
| L-23 | جلسة جديدة في المتصفح تُبطل جهاز المتصفح السابق وتحذف اشتراكات إشعاراته | `deploy/RUNBOOK.md:18` |
| L-24 | تدوير `YAWMI_JWT_SECRET` يُسقط كل الرموز فتُقرن الأجهزة من جديد | `deploy/RUNBOOK.md:17` |
| L-25 | لماذا 15 دقيقة و90 يوماً؟ لا قرار مكتوب في المستودع يشرح المدتين أو يقارنهما بحساسية البيانات | — (فجوة) |
| L-26 | رمز Supabase الصادر قبل حذف الحساب يبقى صالحاً حتى ينتهي | `deploy/RUNBOOK.md:879` |

## 4. من يرى ماذا

ق = قراءة، ك = كتابة، — = لا شيء. «بياناته» = صفوف عليها `user_id` المستخدم نفسه.

| مجال البيانات | مجهول | مستخدم | المالك | توكن الخدمة | المشغّل |
|---|---|---|---|---|---|
| العادات والأهداف والمهام والتركيز | — | ق ك بياناته | ق ك بياناته | — (403) | ق ك الكل عبر المحمّلات |
| اليوميات والمزاج | — | ق ك بياناته | ق ك بياناته | — (403) | ق ك الكل عبر المحمّلات |
| بيانات الصحة | — | ق بياناته، وك من `iphone` و`watch` فقط | مثل المستخدم | — | ق ك الكل |
| الذكاء (السؤال والإغلاق والذاكرة) | — | بموافقة قائمة، وحصة يومية | بموافقة، وبلا حصة يومية | الملخص الأسبوعي للمالك فقط | — |
| الأجهزة | — | يُقرن ويخرج | يُبطل أجهزته بتوكن الخدمة | `POST /v1/devices/{id}/revoke` لأجهزة المالك فقط | يُصدر الأكواد ويُبطل |
| حذف الحساب والتصدير | — | ك (حذف حسابه) وق (تصدير) | التصدير، والحذف مرفوض بـ409 | — (403) | يُكمل الحذف المتعثر |
| النسخ الاحتياطية | — | — | المفتاح الخاص عنده | — | تُكتب يومياً، ولا تُفك بلا المفتاح |

| # | الادعاء خلف الجدول | الدليل |
|---|---|---|
| L-27 | قراءة مستخدم لا تُظهر شيئاً من غيره، وكتابته الموجّهة إلى غيره تُرفض أو لا تمس إلا بياناته، في كل مسار | `api/tests/test_tenant_isolation.py::test_a_read_shows_nothing_of_another_user`، `api/tests/test_tenant_isolation.py::test_a_write_aimed_at_another_user_is_refused_or_stays_the_writers`، PR #78 |
| L-28 | في القاعدة: بلا مستأجر لا يُقرأ شيء ولا يُكتب، والمستأجر لا يرى إلا صفوفه | `api/tests/test_tenancy_db.py::test_without_a_tenant_reads_return_nothing_and_an_insert_is_refused`، `api/tests/test_tenancy_db.py::test_a_tenant_sees_and_writes_only_its_own_rows`، PR #73 |
| L-29 | المسارات المقصورة على المالك تفحص `is_owner` الآن، لا ما يقوله التوكن | `api/yawmi/auth/tenant.py:45-52` |
| L-30 | المالك لا يُبطل جهاز مستخدم آخر بتوكن الخدمة (404) | `api/tests/test_revoke_owner_scope.py::test_the_owner_cannot_revoke_another_users_device_on_postgres`، PR #114 |
| L-31 | حساب المالك لا يُحذف من التطبيق | `api/tests/test_account_delete_api.py::test_owner_account_delete_refused_409` |
| L-32 | مستخدم لا يأخذ اشتراك إشعارات غيره | `api/tests/test_push.py::test_the_subscribe_route_refuses_the_endpoint_of_another_user`، PR #96 (F36) |
| L-33 | صف «بيانات الصحة»: الكتابة من `iphone` و`watch` فقط، والويب يأخذ 403 | `api/yawmi/routes/health.py:40`، `api/yawmi/routes/health.py:176` |
| L-34 | `GET /v1/me` و`GET /v1/push/vapid-public-key` لا يحصران نوع الجهاز، فيقبلان توكن الخدمة على الأرجح. السلوك غير مختبَر [غير متحقق] | `api/yawmi/routes/account.py:187-190`، `api/yawmi/routes/push.py:174-178` |
| L-35 | رد متأخر في المتصفح لا يُكتب في بيانات شخص آخر على الجهاز نفسه | PR #97 (F28 وF29 وF34 وF37)، PR #115 |
