---
slug: import-other-data
category: getting-started
title_ar: استيراد المجموعات والبيانات الأساسية وخطط الدفع
title_en: Import groups, master data and payment plans
excerpt_ar: انقل المدرسين والمواد والصفوف والقاعات وخطط الدفع والمجموعات واشتراكاتها من ملفات إكسل، بالترتيب الصحيح، خطوة بخطوة.
excerpt_en: Move your teachers, subjects, grades, rooms, payment plans, groups and enrollments over from Excel files, in the right order, step by step.
---

## العربية

يستورد معالج الاستيراد الذي تستورد به الطلاب (انظر [استيراد الطلاب من ملف إكسل](/help/getting-started/import-students)) سبع قوائم أخرى بالخطوات نفسها: «المدرسون» و«المواد» و«الصفوف الدراسية» و«القاعات» و«خطط الدفع» و«المجموعات» و«الاشتراكات».

> **الصلاحيات:** في الأدوار الافتراضية يستورد المالك و«مدير المركز» كل هذه القوائم، ويستورد «السكرتير» الطلاب و«الاشتراكات» فقط.

### 1. ابدأ بالترتيب الصحيح

تشير المجموعة إلى مادتها ومدرسها وصفها الدراسي وقاعتها وخطة الدفع، وتشير «الاشتراكات» إلى الطلاب والمجموعات. لذلك استورد بهذا الترتيب:
1. «المدرسون» و«المواد» و«القاعات»، وراجع «الصفوف الدراسية» (يبدأ كل مركز بأربعة عشر صفًا جاهزًا).
2. «خطط الدفع» (يبدأ كل مركز بأربع خطط: «اشتراك شهري» و«بالحصة» و«الدورة كاملة» و«تقسيط على 3 دفعات»).
3. «المجموعات».
4. الطلاب، ثم «الاشتراكات».

افتح القائمة، ثم اضغط قائمة «إجراءات» (⋮) بجوار «جديد»، واختر «استيراد من إكسل».

![قائمة «المجموعات»، وقائمة «إجراءات» مفتوحة وفيها «استيراد من إكسل» و«تصدير»](media:help.import-other-data.step1.desk.ar "browser: الخطوة 1: «إجراءات» ← «استيراد من إكسل»")

### 2. نزّل النموذج وارفع الملف

اضغط «تنزيل نموذج إكسل»: فيه أعمدة القائمة بأسمائها في البرنامج، والمطلوب منها عليه علامة *، وصف مثال احذفه قبل الرفع، وقوائم اختيار جاهزة، وورقة «تعليمات» تشرح كل عمود. املأ النموذج أو ملفك الخاص، ثم اسحب الملف إلى المعالج واضغط «رفع الملف». يقبل المعالج ملف إكسل (.xlsx) أو CSV حتى 5 ميجابايت و10,000 صف.

![«المدرسون: استيراد من ملف إكسل»: خطوات المعالج الأربع، ومكان رفع الملف، و«تنزيل نموذج إكسل»](media:help.import-other-data.step2.desk.ar "browser: الخطوة 2: ارفع الملف")

ما يتضمنه كل نموذج:

| القائمة | الأعمدة المطلوبة | أعمدة أخرى | المطابقة بـ |
|---|---|---|---|
| «المدرسون» | اسم المدرس | الكود، اللقب، الاسم بالإنجليزية، رقم المحمول، واتساب، نوع النسبة وقيمتها، ملاحظات | الكود، أو رقم المحمول |
| «المواد» | اسم المادة | الكود، الاسم بالإنجليزية | الكود، أو اسم المادة |
| «الصفوف الدراسية» | الاسم، المرحلة | الاسم المختصر، الاسم بالإنجليزية، رقم الصف | الاسم |
| «القاعات» | اسم القاعة | السعة، ملاحظات | اسم القاعة |
| «خطط الدفع» | اسم الخطة، النوع، القيمة | الاسم بالإنجليزية، عدد الأقساط، الفترة بين الدفعات (بالأشهر)، رسوم التسجيل، يوم الاستحقاق | اسم الخطة |
| «المجموعات» | اسم المجموعة، المادة، المدرس، الصف الدراسي، تاريخ البداية، خطة الدفع | القاعة، السعة، الفئة، تاريخ النهاية، الحالة، ملاحظات | الكود، أو اسم المجموعة |
| «الاشتراكات» | الطالب، المجموعة، من | الحالة، إلى، ملاحظات | الطالب والمجموعة |

- يُنشأ كود المدرس تلقائيًا إذا تركته فارغًا، مثل T001، وكود المجموعة دائمًا، مثل G0001.
- في «المرحلة» تُقبل أسماء مثل «ابتدائي» و«إعدادي» و«ثانوي». وفي «النوع» لخطة الدفع: «شهري» أو «بالحصة» أو «الدورة كاملة» أو «أقساط».
- لا تُستورد مواعيد المجموعة الأسبوعية. بعد الاستيراد افتح كل مجموعة، وأضف مواعيدها في «مواعيد المجموعة»، واضغط «حفظ»، فتُنشأ حصصها.

### 3. اربط الأعمدة

يربط المعالج كل عمود بالحقل الذي يناسبه، ويوضح ذلك بـ«مؤكد» أو «تخمين». راجع كل «تخمين»، واختر «تجاهل هذا العمود» لما لا تريد استيراده. وفي الأعمدة التي تشير إلى قائمة أخرى، مثل «المادة» و«المدرس» في ملف المجموعات، اختر «المطابقة بـ»: «تلقائي»، أو حقلًا بعينه، مثل «الكود» أو «رقم المحمول» للمدرس.

ثم اختر «خيارات الاستيراد»: «مطابقة السجلات الموجودة»، و«عند وجود السجل مسبقًا»، و«صيغة التاريخ في الملف»، و«عند وجود صفوف بها أخطاء»، واضغط «مراجعة البيانات».

![ربط أعمدة ملف المجموعات: كل عمود والحقل المربوط به، و«المطابقة بـ» بجوار المادة والمدرس والصف الدراسي والقاعة](media:help.import-other-data.step3.desk.ar "browser: الخطوة 3: «المطابقة بـ» لكل عمود يشير إلى قائمة أخرى")

إذا لم يجد المعالج قيمة في القائمة التي تشير إليها، مثل مادة لم تُضف بعد، فإنه يذكر ذلك في الأخطاء: «لا توجد القيمة … — تأكد من الكتابة، أو أضف هذه القيمة أولًا». وإذا طابقت القيمة أكثر من سجل، فاستخدم الكود بدل الاسم.

### 4. راجع واستورد

تعرض «المراجعة» عدد «صفوف سليمة» و«صفوف بها أخطاء» و«للإضافة» و«للتحديث»، وجدول «الأخطاء» بالصف والعمود والقيمة والمشكلة. نزّل الأخطاء بـ«تنزيل الأخطاء (إكسل)» وصحّحها إن وُجدت، ثم اضغط «استيراد». لا يُحفظ شيء قبل هذه الخطوة.

![مراجعة ملف المجموعات: 3 صفوف سليمة للإضافة ولا أخطاء، وزر «استيراد (3)»](media:help.import-other-data.step4.desk.ar "browser: الخطوة 4: «استيراد»")

### 5. النتيجة

تظهر «تمت الإضافة» و«تم التحديث» و«تم التخطي» و«تعذّر الاستيراد». ومنها «استيراد ملف آخر» أو «العودة إلى القائمة».

![انتهاء استيراد المدرسين: «تم الاستيراد ✓»، وتمت إضافة 4 مدرسين، وزرا «استيراد ملف آخر» و«العودة إلى القائمة»](media:help.import-other-data.step5.desk.ar "browser: الخطوة 5: نتيجة الاستيراد")

### نقل بياناتك من نظام آخر أو تعديلها في إكسل

لتعديل بيانات كثيرة مرة واحدة، صدّر القائمة بـ«متوافق مع الاستيراد (أكواد وقيم خام)» (انظر [القوائم: البحث والتصفية والتجميع والمفضلة والتصدير](/help/admin/lists-filters-export))، وعدّل الملف، ثم استورده واختر في «مطابقة السجلات الموجودة» المطابقة بالكود أو بالاسم، وفي «عند وجود السجل مسبقًا» «تحديث بياناته». وفي التحديث تبقى الخانة الفارغة في الملف على قيمتها المحفوظة.

تعرّف على [الاستيراد والتصدير](/features/import-export) في صفحة المزايا.

## English

The import wizard you import students with (see [Import students from Excel](/help/getting-started/import-students)) imports seven more lists in the same steps: “Teachers”, “Subjects”, “Grades”, “Rooms”, “Payment plans”, “Groups” and “Enrollments”.

> **Permissions:** with the default roles, the owner and the center manager import all of these lists, and the secretary imports students and enrollments only.

### 1. Start in the right order

A group points to its subject, teacher, grade, room and payment plan, and an enrollment points to a student and a group. So import in this order:
1. “Teachers”, “Subjects” and “Rooms”, and check the “Grades” (every center starts with fourteen ready grades).
2. “Payment plans” (every center starts with four: monthly, per session, full course and 3 installments).
3. “Groups”.
4. Students, then “Enrollments”.

Open the list, press the “Actions” menu (⋮) next to “New”, and choose “Import from Excel”.

![The Groups list, with the Actions menu open on Import from Excel and Export](media:help.import-other-data.step1.desk.en "browser: Step 1: “Actions” → “Import from Excel”")

### 2. Download the template and upload the file

Press “Download Excel template”: it has the list’s columns named as in the app, a * on the required ones, an example row to delete before uploading, ready-made choices, and an instructions sheet that explains every column. Fill in the template or your own file, then drop it on the wizard and press “Upload file”. The wizard takes an Excel (.xlsx) or CSV file of up to 5 MB and 10,000 rows.

![Import teachers from Excel: the wizard’s four steps, the upload area and Download Excel template](media:help.import-other-data.step2.desk.en "browser: Step 2: upload the file")

What each template holds:

| List | Required columns | Other columns | Match by |
|---|---|---|---|
| Teachers | Name | Code, title, English name, mobile, WhatsApp, share type and value, notes | Code, or mobile |
| Subjects | Name | Code, English name | Code, or name |
| Grades | Name, stage | Short name, English name, level | Name |
| Rooms | Name | Capacity, notes | Name |
| Payment plans | Name, type, amount | English name, installments, every (months), registration fee, due day | Name |
| Groups | Name, subject, teacher, grade, start date, payment plan | Room, capacity, category, end date, status, notes | Code, or name |
| Enrollments | Student, group, from | Status, to, notes | Student and group |

- A teacher’s code is created for you when you leave it empty, such as T001, and a group’s always is, such as G0001.
- “Stage” also accepts names such as primary, preparatory and secondary. A payment plan’s “Type” is monthly, per session, full course or installments.
- A group’s weekly schedule is not imported. After the import, open each group, add its slots under “Weekly schedule” and press “Save”: its sessions are then created.

### 3. Map the columns

The wizard maps each column to the field that fits it and says so with “Matched” or “Guess”. Check every “Guess”, and choose “Ignore this column” for anything you don’t want to import. For columns that point to another list, such as “Subject” and “Teacher” in the groups file, choose “Match by”: “Automatic”, or a given field, such as “Code” or “Mobile” for a teacher.

Then set the “Import options”: “Existing records”, “When a record exists”, “Date format in the file” and “If some rows are invalid”, and press “Review data”.

![Mapping the groups file’s columns: each column and its field, with Match by next to the subject, teacher, grade and room](media:help.import-other-data.step3.desk.en "browser: Step 3: “Match by” for each column that points to another list")

When the wizard can’t find a value in the list it points to, such as a subject not added yet, it says so among the errors and asks you to check the spelling or add that value first. When a value matches more than one record, use the code instead of the name.

### 4. Review and import

“Review” shows the valid rows, the rows with errors, those to create and those to update, and an “Errors” table with the row, column, value and problem. Download them with “Download errors (Excel)” and fix them if there are any, then press “Import”. Nothing is saved before this step.

![Reviewing the groups file: 3 valid rows to create and no errors, and the Import (3) button](media:help.import-other-data.step4.desk.en "browser: Step 4: “Import”")

### 5. The result

“Created”, “Updated”, “Skipped” and “Failed” show. From here, “Import another file” or “Back to the list”.

![The teachers import finished: Import finished, 4 teachers created, and the Import another file and Back to the list buttons](media:help.import-other-data.step5.desk.en "browser: Step 5: the import’s result")

### Moving your data from another system, or editing it in Excel

To change many records at once, export the list as “Import-compatible (codes and raw values)” (see [Lists: search, filters, group by, favorites, export](/help/admin/lists-filters-export)), edit the file, then import it, choosing under “Existing records” to match by the code or the name, and under “When a record exists” “Update it”. On an update, an empty cell in the file keeps the stored value.

Learn more about [import and export](/features/import-export) on the features page.
