# مراجع Mobbin: شاشات هيكلة المعلومات (المرحلة 2)

> **الغرض:** مراجع من منتجات حقيقية لقرارات التنقل وبنية الصفحات في «يومي»، تُبنى عليها `02-ia.md`.
> **الأداة:** `mcp__mobbin__search_screens`، بالإعدادين `output_destination: code` و`task_intent: "Redesign an Arabic personal habit and goal tracker web app as an interactive mockup"`.
> **التاريخ:** 2026-11-15. ستة عشر بحثاً، ثمانية لكل منصة (`web` و`ios`)، وكل صورة فُحصت بالعين. لم يُبنَ أي استنتاج على اسم التطبيق وحده.
> **الروابط:** كل مرجع رابط إلى `mobbin_url`. أما روابط الصور (`image_url`) فتنتهي صلاحيتها بعد 30 يوماً، لذلك لم تُحفظ.

## نقطة الانطلاق: ما تُظهره الواجهة الحالية

هذه ملاحظات من فحص ثلاث لقطات حالية بالعين، وهي `desktop/home.png` و`mobile/menu-open.png` و`mobile/home-offline.png`:

- **سطح المكتب:** شريط جانبي داكن على اليمين فيه أربع مجموعات وتسعة بنود، وأسفله مؤشر «متصل». وفي أعلى اليسار زر «اسأل» ومعه `Ctrl+K`، أي أن الاختصار يفتح «اسأل» وليس لوحة أوامر.
- **الجوال:** لا شريط تبويب سفلياً، والتنقل كله من درج يُفتح بزر القائمة. الصفحة الرئيسية عمود واحد طوله نحو 5400 بكسل، تتتابع فيه عادات اليوم كلها ثم المجالات ثم «وصول سريع» ثم ملخص اليوم.
- **عدم الاتصال:** يظهر وسم صغير هو «بلا اتصال» في الشريط العلوي، ومعه شارة «نسخة محفوظة» فوق المحتوى.

---

## 1. التنقل الجانبي في تطبيقات الإنتاجية

**الاستعلام:** `productivity app sidebar navigation` على `web` و`ios`.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Todoist: لوحة إعدادات فوق الشريط الجانبي](https://mobbin.com/screens/20bc3dc4-77c1-4e23-b1af-df8c411c3c62?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | شريط جانبي فاتح تتصدره «Add task»، ثم Search وInbox وToday وUpcoming، ثم المشاريع | الإجراء الأكثر تكراراً، أي التسجيل السريع، يأتي أول بند في الشريط. وتليه «اليوم»، فالمجموعات بعدها. |
| [Superlist (iOS): قائمة قصيرة وزر إضافة في الوسط](https://mobbin.com/screens/60af2088-5b85-4b7b-93e1-94f787deea89?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | أربعة بنود ثابتة (Inbox وToday وTasks وLists)، ثم «المفضّلة» القابلة للطي، وفي الأسفل شريط فيه البيت و«+» والتنبيهات | ثبات أربعة بنود فقط، وما سواها يُطوى. التسعة الحالية في أربع مجموعات أكثر من حاجة الاستعمال اليومي. |
| [Superlist (web): الإعدادات داخل الهيكل نفسه](https://mobbin.com/screens/0bf9dff1-b030-484b-9a49-ddd1548e8796?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | الشريط الجانبي نفسه (Inbox وToday وTasks)، والإعدادات صفحة داخل الهيكل، وصورة المستخدم أسفل الشريط | الإعدادات والحساب يُنقلان إلى أسفل الشريط عبر أيقونة، ولا يحتاجان مجموعة اسمها «أخرى». |
| [Fresha: شريط أيقونات وشريط فرعي](https://mobbin.com/screens/495a18eb-ab0f-4259-a87f-94eda508f77f?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | عمود أيقونات ضيق داكن، وبجانبه شريط ثانٍ لأقسام الصفحة الحالية | نمط يناسب صفحات فيها أقسام داخلية، مثل الأهداف بعروضها الستة والمراجعة بتبويباتها. شريط رئيسي ضيق، والأقسام في شريط ثانٍ للصفحة وحدها. |

**المرفوض:** Shopify وKajabi وCircle، لأنها لوحات إدارة متاجر بعشرات البنود ولا تشبه أداة شخصية. وGitLab لأن شجرته عميقة ولا تفيد مستخدماً واحداً.

---

## 2. لوحة اليوم الرئيسية في متتبع العادات

**الاستعلام:** `habit tracker dashboard home screen` على `web` و`ios`.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Numo: «اليوم» عنواناً للشاشة](https://mobbin.com/screens/56b83c22-8c1d-434f-af72-541afb702b46?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | العنوان «Today» وتحته رقاقات تصفية (Routines وHealth وSelf Care)، ثم قائمة مربعات اختيار قصيرة، وزر «+» عائم، وشريط تبويب من أربعة | الرئيسية على الجوال تُختصر إلى عادات اليوم مع تصفية بلحظة اليوم (بعد الاستيقاظ، خلال اليوم، قبل النوم)، ولا تُعرض العادات كلها في عمود طويل. |
| [Me+: شريط الأسبوع فوق القائمة](https://mobbin.com/screens/be193477-7417-4785-aa1b-3912902f4c8f?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | شريط أيام الأسبوع في الأعلى واليوم الحالي مميز، ثم بطاقات العادات وعليها العدّاد (0/5 و1/1)، وزر «+» عائم | شريط الأسبوع يعطي سياق اليوم في سطر واحد، ويغني عن سطري «الدورة 1 · اليوم 15 من 57» والتاريخ المزدوج. |
| [Perplexity Health: نظرة عامة بعمودين](https://mobbin.com/screens/61c93e74-ffee-4198-9ee1-868d71daa926?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | ترحيب، ثم تبويبا Overview وHistory، ثم بطاقتا مؤشر، ثم «Insights»، ويقابلها عمود جانبي ضيق للمصادر | على سطح المكتب: عمود رئيسي للعمل (العادات المستحقة)، وعمود جانبي ضيق للمعلومات الثابتة (الرسالة والرؤية والمجالات). وهذا قريب من التخطيط الحالي، غير أن الثابت يُطوى. |
| [Duolingo (web): مهام اليوم في عمود جانبي](https://mobbin.com/screens/4299fd60-9a6a-4163-8d07-c7cc7b0f1840?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | شريط جانبي بالأيقونات والتسميات، ومحتوى في الوسط، و«Daily Quests» بأشرطة تقدّم في عمود أيمن | ملخص اليوم بأشرطة تقدّم قصيرة يناسب العمود الجانبي، ولا يحتاج بطاقة كاملة في أسفل الصفحة. |

**المرفوض:** MagicPath وCanva وGoogle AI Studio، لأنها تصاميم مولّدة داخل أدوات تصميم وليست منتجات مستعملة. وQUITTR لأن موضوعه لا يناسب مرجعاً لهذا المشروع. وFinch وLife Reset لأن التلعيب فيهما (الحيوان الأليف والمستويات) خارج روح «يومي».

---

## 3. شريط التبويب السفلي على الجوال

**الاستعلام:** `mobile tab bar navigation in a habit app` على `web`، و`tab bar navigation in a habit tracker app` على `ios`. حُذفت كلمة «mobile» في بحث iOS لأن المنصة تُحدَّد بمعامل مستقل.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Atoms: ثلاثة تبويبات فقط](https://mobbin.com/screens/39e2b864-3373-41be-a01c-79659031d366?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | Home وProgress وMindset، وزر «Habits» في أعلى اليسار | أقل عدد ممكن من التبويبات. يكفي «يومي» شريط فيه اليوم والتقدّم والجلسات، ثم «المزيد». |
| [Bloom: تبويبات بأسماء أفعال اليوم](https://mobbin.com/screens/041a5cb3-49de-4c5e-b568-6e2a0fedff26?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | today وexplore وstats وentries، أيقونة مع تسمية، والتبويب الحالي ملوّن | يحتاج كل تبويب تسمية مكتوبة بجانب الأيقونة، وخاصة بالعربية، فالأيقونة وحدها لا تكفي. |
| [timespent: شريط عائم بأيقونات والتبويب الحالي وحده مسمّى](https://mobbin.com/screens/c49184d7-4dc7-4f49-b7df-cce7563bc829?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | كبسولة عائمة فيها أربع أيقونات، والحالي يتّسع ويظهر اسمه «Arcs» | بديل يوفّر المساحة، لكنه يضعف وضوح التسميات. يُسجَّل هنا خياراً لا توصية. |
| [Headspace (web): شريط سفلي على الويب الضيق](https://mobbin.com/screens/25c7d96e-5360-4458-8861-056648962287?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | موقع ويب فيه شريط سفلي بتبويبين (Meditate وFocus) | تطبيق الويب التقدّمي يستطيع استعمال شريط تبويب سفلي على الجوال بدل الدرج، فالقيد ليس من المنصة. |

**الدرس الرئيسي:** الدرج الحالي يضيف نقرة إلى كل انتقال على الجوال، وقد ظهر في `menu-open.png` وهو يغطي نصف الشاشة. شريط التبويب يوفّر هذه النقرة في المهام اليومية.

**المرفوض:** Wix وTrello وToggl، لأنها ليست شاشات تبويب جوال. وAhead، لأن صورته في حالة تحميل وهيكلها غير واضح.

---

## 4. لوحة الأوامر والإضافة السريعة

**الاستعلام:** `command palette quick add` على `web`، و`quick add task sheet in a productivity app` على `ios`. أُعيدت صياغة بحث iOS لأن لوحة الأوامر لا وجود لها على الجوال، ومقابلها هناك ورقة الإضافة.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Devin: إجراءات ثم تنقّل ثم إعدادات](https://mobbin.com/screens/274435b9-f420-4a7c-ab68-82514c1419f9?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | حقل «Type a command or search» ثم ثلاث مجموعات: Actions وNavigation وSettings، وتلميح لوحة المفاتيح في الأسفل | `Ctrl+K` يصير لوحة أوامر بثلاث مجموعات: «سجّل عادة» و«ابدأ تركيزاً»، ثم «اذهب إلى…»، ثم «اسأل». و«اسأل» بند فيها، لا صاحب الاختصار كله. |
| [Mistral AI: «Go to» لكل صفحة](https://mobbin.com/screens/8450c1c7-7c10-40a3-9af3-c9c234ac4b53?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | قائمة تبدأ بالإنشاء (New Agent وNew Batch)، ثم «Go to Home» و«Go to Playground» وغيرها | كل صفحة من الصفحات التسع لها بند «اذهب إلى» في اللوحة، فيصل مستخدم لوحة المفاتيح إلى أي مكان بنقرتين. |
| [Superhuman: اختصار مرئي لكل أمر](https://mobbin.com/screens/85dc5994-9360-428d-9092-7425e070ed7f?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | بجانب كل أمر حرف اختصاره (E وH وS) | تعرض اللوحة اختصار كل أمر، فيتعلّمه المستخدم مع التكرار. |
| [Attio (iOS): ورقة إنشاء فوق القائمة](https://mobbin.com/screens/84b6c597-af35-4f6c-b7cb-acce0b9c9511?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | ورقة سفلية بعنوان «Create Task»، فيها حقل اسم وتاريخ ورقاقات، ولوحة المفاتيح مفتوحة، والقائمة ظاهرة خلفها | مقابل اللوحة على الجوال ورقة سفلية من زر «+» تُبقي السياق ظاهراً، بدل الانتقال إلى صفحة `/habits/new`. |

**المرفوض:** Magnific وv0 وGumloop، لأنها نمط مكرر لا يضيف جديداً. وClickUp وTiimo وStructured على iOS، لأن نماذجها طويلة لإنشاء مهمة، لا لتسجيل سريع.

---

## 5. تفاصيل الهدف مع مخطط التقدّم

**الاستعلام:** `goal detail screen with progress chart` على `web` و`ios`.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Asana: ثلاث بطاقات أرقام فوق المخطط](https://mobbin.com/screens/871d4347-8706-440e-924c-88829821c132?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | مسار تنقّل «My workspace goals ›»، ثم العنوان وحالة «On track»، ثم ثلاث بطاقات (Goal completion وCurrent value وLatest status)، ثم مخطط بخط «Today» وزر «Update progress» | ترتيب صفحة `/goals/:id`: مسار تنقّل، ثم العنوان والحالة، ثم ثلاثة أرقام (الإنجاز، والقيمة، وآخر تحديث)، ثم المخطط وعليه خط اليوم. |
| [ClickUp: الأهداف الفرعية تحت الحلقة](https://mobbin.com/screens/a9e061e2-07f3-4a80-a367-d4502cb0ea51?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | حلقة 63% بجانب العنوان، ثم «Targets» بأشرطة تقدّم لكل هدف فرعي، ثم «Timeline» | المخرجات والعادات المرتبطة بالهدف تُعرض قائمة أشرطة تحت الرقم الكبير، ويليها سجل زمني للتحديثات. |
| [adidas Running: تفاصيل الهدف على الجوال](https://mobbin.com/screens/f76aee25-f8e8-49e1-94ff-47a7b42f31a1?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | حلقة «Today 0 of 1»، ثم شبكة 2×3 فيها تاريخ البدء والتكرار والسلسلة الحالية وأفضل سلسلة والمعدل | تفاصيل العادة أو الهدف على الجوال: رقم اليوم في الأعلى، ثم شبكة حقائق صغيرة بدل فقرات نصية. |
| [Lifesum: المخطط بطاقة داخل تبويب «التقدّم»](https://mobbin.com/screens/b8edfe1c-6909-44aa-b34b-19d97b0a3509?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | بطاقة الهدف بشريط تقدّم وزر «Update your weight»، ثم بطاقة «Goal progress» بخط زمني | زر التحديث داخل بطاقة الهدف نفسها، والمخطط بطاقة مستقلة تحتها. |

**المرفوض:** Quicken وCopilot وRocket Money وNeo Financial، لأنها أهداف ادخار مالي، والمشروع لا يقدّم نصيحة مالية. وCustomer.io وEmployment Hero، لأنها تحليلات فرق.

---

## 6. الإعدادات في تطبيقات الإنتاجية

**الاستعلام:** `settings screen in a productivity app` على `web` و`ios`.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Todoist (web): الإعدادات نافذة لها تنقّلها](https://mobbin.com/screens/20bc3dc4-77c1-4e23-b1af-df8c411c3c62?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | نافذة فوق التطبيق فيها شريط أقسام (Account وGeneral وTheme وQuick Add وProductivity…)، والقسم المفتوح يعرض الأهداف اليومية والأسبوعية وأيام الراحة و«Vacation mode» | الإعدادات تُقسَّم إلى أقسام لكل منها رابط مباشر، ولا تكون صفحة طويلة واحدة. وأيام الراحة ووضع الإجازة يحميان السلسلة، وهما فكرة تُعرض على عبدالله. |
| [Todoist (iOS): القسم نفسه على الجوال](https://mobbin.com/screens/605504fc-14e5-4e76-8a68-e4578ef0c952?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | مجموعات مستديرة الزوايا: مفتاح Karma، والأهداف، ومفتاح الاحتفال، وشريط أيام الراحة | الهيكل نفسه على المنصتين، أقسام على الويب وقائمة مجمّعة على الجوال، وتحت كل مفتاح سطر شرح. |
| [Linear: مجموعات بعناوين ثم صفوف مفاتيح](https://mobbin.com/screens/8720abc2-c855-44ee-911d-bc15fc1707eb?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | «Back to app» في الأعلى، وشريط أقسام، وصفوف كل منها عنوان وشرح ومفتاح على الطرف | زر «العودة إلى يومي» صريح في أعلى الإعدادات، وكل صف فيه عنوان وشرح وأداة تحكّم واحدة. |
| [Forest: المزامنة ووقتها في رأس الإعدادات](https://mobbin.com/screens/f6f316ae-1e7f-4360-83f1-4dc89697ee39?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | تحت الملف الشخصي مباشرة صف «Sync» ومعه «2 minutes ago» | حالة المزامنة ووقت آخر مزامنة صف ثابت في رأس الإعدادات، وتظهر فيه تفاصيل المؤشر الصغير في الشريط. |

**المرفوض:** Attio وClickUp، لأنها إعدادات فرق وصلاحيات. وLife Reset، لتلعيبه. وJoi، لأن صف «Wake up» و«Wind down» يقترب من جدولة أوقات اليوم، والمطلوب هنا الهيكل فقط.

---

## 7. الحالة الفارغة في متتبع العادات

**الاستعلام:** `empty state in a habit tracker` على `web` و`ios`.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [timespent: رمز وجملة وزر واحد](https://mobbin.com/screens/c79fd54d-610f-4a37-87c8-5dcd3a5e390c?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | نبتة صغيرة، و«No Arcs yet!»، وسطر يشرح الغرض، وزر «Add Arc»، وشريط التبويب ظاهر | الحالة الفارغة جملة تقول ما سيظهر هنا، وزر واحد يُنشئه، والتنقل يبقى ظاهراً. |
| [WRITER: فارغ داخل تبويب له زر في رأسه](https://mobbin.com/screens/aebc8881-0e09-47c9-818b-f39f1dd7a905?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | العنوان «Routines» وزر «New routine» في الرأس، وفي الوسط «No routines yet» وزر «Create your first routine» | يبقى زر الإنشاء في رأس الصفحة حتى في الحالة الفارغة، فلا يتغيّر مكانه حين تمتلئ القائمة. |
| [Bevel: فارغ مع إجراء «لم يحدث اليوم»](https://mobbin.com/screens/ebbdfcdf-dc49-4936-9eb8-aa1d84855992?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | «No logs yet»، وتحته زر «I did not take … today»، وزرّا إضافة سريعة | الفراغ ليس دائماً نقصاً. يحتاج «يومي» تمييزاً بين «لم يُسجَّل شيء» و«تخطيت عمداً»، والزر الحالي «تخطي» قريب من هذا. |
| [Duolingo (web): فراغ يوم الغد مع شريط الأسبوع](https://mobbin.com/screens/0b6352b1-dfe8-4cf4-9001-a282ae01b66f?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | «Come back tomorrow for streak day 3!» مع شريط أسبوع يوماه الأولان منجزان | بعد إنجاز كل عادات اليوم تُعرض حالة «انتهى اليوم» مع شريط الأسبوع، ولا تبقى قائمة فارغة. |

**المرفوض:** Literal، لأن رسمه التوضيحي يأخذ المساحة دون فائدة. وTana وVanta وRocket Money، لأنها نصوص فراغ عامة. وMimo، لأنه نموذج مولّد. وFitbit وWithings وFuture Pro، لأنها قراءات صحية، والمطلوب هنا الهيكل فقط.

---

## 8. مؤشر عدم الاتصال والمزامنة

**الاستعلام:** `offline sync status indicator` على `web`، و`offline banner or sync status indicator` على `ios`.
**ملاحظة:** نتائج الويب ضعيفة، فأغلبها نوافذ مزامنة بيانات تحجب الصفحة (Monarch وRelevance AI وBraintrust)، وهذا نمط مرفوض لـ«يومي» الذي يعمل دون اتصال.

| المرجع | المنصة | ما يظهر في الصورة | الدرس لـ«يومي» |
|---|---|---|---|
| [Contractbook: حالة عملية في الشريط العلوي](https://mobbin.com/screens/f4654d56-94ee-455f-93a7-afd17b24b2ce?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | web | «Importing… (33%)» في الشريط العلوي بجانب البحث، ومعه شريط معلومات أزرق داخل الصفحة | المؤشر الدائم صغير في مكان ثابت من الهيكل، ويُضاف شريط داخل الصفحة فقط حين تتأثر الصفحة نفسها. وهذا يؤكد النمط الحالي ويضيف إليه عدّاد العناصر المنتظرة. |
| [Alta: شريط «غير متصل، يُعاد الاتصال»](https://mobbin.com/screens/2b00c4b9-d2a6-4a6a-9d95-2aba49348be1?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | شريط داخل المحتوى يذكر «Network offline. Reconnecting…» ويشرح الأثر في سطر ثانٍ | الشريط يذكر الأثر على العمل، مثل «التسجيلات تُحفظ على الجهاز وتُرسل عند عودة الاتصال»، ولا يكتفي بكلمة «بلا اتصال». |
| [Notion (iOS): الصفحات المتاحة دون اتصال](https://mobbin.com/screens/e9e94681-2120-4697-aadd-814c1f9464c1?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | قائمة «Offline pages» وحالة كل صفحة («Downloading…» أو جاهزة) | تُخصَّص في الإعدادات مساحة تعرض ما هو محفوظ على الجهاز وما ينتظر الإرسال، وتظهر فيها تفاصيل المؤشر الصغير. |
| [Qantas: صفحة لا تعمل دون اتصال، والتنقل باقٍ](https://mobbin.com/screens/18f77caf-19d5-4199-98b4-a36f34096d23?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp) | ios | «You're not connected» مع «Try again» في وسط الصفحة، وشريط التبويب ظاهر، وتنبيه سفلي | للصفحات التي تحتاج الخادم فعلاً، مثل «اسأل»، حالة كاملة فيها «حاول مجدداً» مع بقاء التنقل. والصفحات الأخرى لا تُحجب. |

**المرفوض:** Monarch وRelevance AI وBraintrust، لأنها نوافذ تحجب العمل. وCoda، لأن «Sync now» فيه مزامنة جدول خارجي وليست حالة اتصال. وCleo AI، لأنها شاشة ربط حسابات. وVSCO، لأن تنبيه التسويق فيه يغطي المحتوى.

---

## خلاصة لـ`02-ia.md`

1. **الجوال:** شريط تبويب سفلي من ثلاثة أو أربعة، كل تبويب بأيقونة وتسمية (اليوم، والتقدّم، والجلسات، والمزيد)، بدل الدرج. المراجع: Atoms وBloom وHeadspace web.
2. **الرئيسية على الجوال:** تُختصر إلى عادات اللحظة الحالية، مع رقاقات تصفية بلحظات اليوم وشريط الأسبوع. والمجالات والرسالة والرؤية تنتقل إلى صفحة «التقدّم». المراجع: Numo وMe+.
3. **سطح المكتب:** يبقى الشريط الجانبي، لكن بأربعة بنود ثابتة، والإعدادات أيقونة في أسفله. وصفحات الأقسام الداخلية (الأهداف والمراجعة) يمكن أن تأخذ شريطاً ثانياً. المراجع: Superlist وTodoist وFresha.
4. **`Ctrl+K`:** يصير لوحة أوامر بثلاث مجموعات (إجراءات، وتنقّل، واسأل)، ومقابلها على الجوال ورقة سفلية من زر «+». المراجع: Devin وMistral وAttio iOS.
5. **صفحة الهدف:** مسار تنقّل، ثم ثلاثة أرقام، ثم المخطط وعليه خط اليوم، ثم المخرجات بأشرطة. المراجع: Asana وClickUp.
6. **الإعدادات:** أقسام لكل منها رابط مباشر، وصف مزامنة ثابت في الرأس، وزر عودة صريح. المراجع: Todoist وLinear وForest.
7. **الحالات:** الفراغ جملة وزر واحد، و«انتهى اليوم» حالة مستقلة، ومؤشر عدم الاتصال يذكر الأثر على العمل. المراجع: timespent وDuolingo وAlta.

---

## ai_usage_notice

أعاد Mobbin النص التالي في كل الاستدعاءات الستة عشر، وهو منقول بنصه دون تعديل:

---

**Your Mobbin AI usage is high this month**

Usage is unlimited during beta. If your usage stays at this level, you may need to purchase more credits once limits take effect. [View usage and plan options](https://mobbin.com/settings/billing-and-usage?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
