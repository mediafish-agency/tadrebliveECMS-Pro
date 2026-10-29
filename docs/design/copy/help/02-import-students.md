---
slug: import-students
category: getting-started
title_ar: استيراد الطلاب من ملف إكسل
title_en: Import students from Excel
seo_title_ar: خطوات استيراد الطلاب من ملف إكسل
seo_title_en: Steps to import students from Excel
excerpt_ar: انقل طلابك من ملف إكسل أو CSV في أربع خطوات، وراجع كل صف قبل الحفظ.
excerpt_en: Move your students over from an Excel or CSV file in four steps, reviewing every row before it is saved.
---

## العربية

يمكنك استيراد الطلاب، وغيرهم من البيانات التي تدعم الاستيراد، من ملف إكسل (.xlsx) أو CSV حتى 5 ميجابايت و10,000 صف.
افتح «الطلاب» ثم «استيراد من إكسل». تمر العملية بأربع خطوات: «رفع الملف»، و«ربط الأعمدة»، و«المراجعة»، و«الانتهاء».

### قبل أن تبدأ: نموذج إكسل جاهز

اضغط «تنزيل نموذج إكسل». يتضمن النموذج الأعمدة بالعربية ومثالًا وقوائم اختيار جاهزة (مثل الصف الدراسي والمحافظة)،
فيقل احتمال الأخطاء. ويمكنك أيضًا رفع ملفك كما هو وربط أعمدته يدويًا.

### 1. رفع الملف

- اسحب الملف إلى الصفحة أو اضغط لاختياره.
- إن كان في الملف أكثر من ورقة، فاختر «ورقة العمل» الصحيحة.
- إن لم تكن أسماء الأعمدة في الصف الأول، فحدد «صف العناوين».

![الخطوة الأولى من معالج الاستيراد: مساحة لسحب ملف إكسل أو اختياره، وزر «تنزيل نموذج إكسل» تحتها](media:help.import-students.step1.desk.ar "browser: الخطوة 1: اسحب الملف أو اضغط لاختياره")

### 2. ربط الأعمدة

يربط النظام الأعمدة المعروفة تلقائيًا («تم الربط تلقائيًا»)، ويقترح ربطًا لغيرها («تخمين — يُرجى مراجعته»).
- غيّر أي ربط من القائمة، أو اختر «تجاهل هذا العمود».
- تظهر الحقول المطلوبة التي لم تُربط بعد في أعلى الصفحة.
- لملف تستورده كل فترة، اضغط «حفظ كقالب» لاستخدام الربط نفسه لاحقًا.

بجوار كل عمود حالته: «مؤكد» للربط التلقائي، و«تخمين» للربط المقترح، و«مطلوب» للحقل الذي لا يكتمل الاستيراد دونه. وحين تكتمل الحقول المطلوبة تظهر «تم ربط جميع الحقول المطلوبة».

![ربط أعمدة الملف بحقول الطالب: اسم الطالب والصف الدراسي ورقم محمول ولي الأمر والمدرسة، وحالة كل عمود](media:help.import-students.step2.desk.ar "browser: الخطوة 2: عمود في الملف ← حقل في النظام")

### 3. المراجعة

في صفحة ربط الأعمدة، وقبل أن تضغط «مراجعة البيانات»، اختر من «خيارات الاستيراد»:
- **مطابقة السجلات الموجودة:** «إضافة فقط»، أو المطابقة بكود الطالب مثلًا، ثم «تحديث بياناته» أو «تركه كما هو» أو «اعتباره خطأ».
- **صيغة التاريخ في الملف:** يوم/شهر/سنة، أو سنة-شهر-يوم، أو شهر/يوم/سنة.
- **عند وجود صفوف بها أخطاء:** «إلغاء الاستيراد بالكامل» أو «استيراد الصفوف السليمة فقط».

ترى عدد الصفوف السليمة والصفوف التي بها أخطاء، وما سيُضاف وما سيُحدَّث. اضغط «تنزيل الأخطاء (إكسل)» لتصحيحها في الملف. وحين تطمئن إلى الأعداد، اضغط «استيراد».

![المراجعة قبل الاستيراد: الصفوف السليمة والصفوف التي بها أخطاء، وما سيُضاف وما سيُحدَّث، وزر «استيراد»](media:help.import-students.step3.desk.ar "browser: الخطوة 3: راجع الأعداد قبل أن تضغط «استيراد»")

### 4. الانتهاء

لا يُحفظ أي شيء قبل هذه الخطوة. بعد الاستيراد تظهر النتيجة: «تمت الإضافة»، و«تم التحديث»، و«تم التخطي»، و«تعذّر الاستيراد»، ومعها «استيراد ملف آخر» و«العودة إلى القائمة».

![نتيجة الاستيراد: عدد الطلاب الذين أُضيفوا وحُدِّثوا وتُخطّوا، وزرا «استيراد ملف آخر» و«العودة إلى القائمة»](media:help.import-students.step4.desk.ar "browser: الخطوة 4: تم الاستيراد")

### نصائح

- أرقام المحمول تُقبل بأي صيغة مصرية شائعة، ويحوّلها النظام إلى صيغة واحدة.
- يقرأ النظام الأرقام العربية (٠١٢…) والأرقام الإنجليزية.
- للتصدير: افتح أي قائمة، وطبّق التصفية التي تريدها، ثم اختر «تصدير».

تعرّف على [الاستيراد والتصدير](/features/import-export) في صفحة المزايا.

## English

You can import students, and other data that supports importing, from an Excel (.xlsx) or CSV file of up to 5 MB and
10,000 rows. Open “Students”, then “Import from Excel”. There are four steps: “Upload”, “Map columns”, “Review” and “Done”.

### Before you start: a ready Excel template

Press “Download Excel template”. It has Arabic column names, an example row and ready drop-down lists (such as grade
and governorate), so mistakes are less likely. You can also upload your own file as it is and match its columns.

### 1. Upload

- Drag the file onto the page or press to choose it.
- If the file has several sheets, pick the right “Sheet”.
- If the column names are not in the first row, set the “Header row”.

![The first step of the import wizard: an area to drop or choose an Excel file, with the Download Excel template button under it](media:help.import-students.step1.desk.en "browser: Step 1: drop the file or press to choose it")

### 2. Map columns

Known columns are mapped automatically (“Mapped automatically”), and others get a suggestion (“Best guess — please check”).
- Change any match from the list, or choose “Ignore this column”.
- Required fields that are not matched yet are listed at the top.
- For a file you import regularly, press “Save as template” to reuse the same matching.

Each column shows its status: “Matched” for an automatic match, “Guess” for a suggested one and “Required” for a field the import needs. Once every required field is matched, “All required fields are mapped” shows.

![Mapping the file’s columns to the student fields: student name, grade, guardian mobile and school, each with its status](media:help.import-students.step2.desk.en "browser: Step 2: a column in the file → a field in the app")

### 3. Review

On the column-mapping page, before you press “Review data”, choose your “Import options”:
- **Match existing records:** “Create only (all rows are new)”, or match on the student code, for example, then “Update it”, “Leave it” or “Treat as error”.
- **Date format in the file:** day/month/year, year-month-day or month/day/year.
- **When rows have errors:** “Import nothing” or “Import valid rows only”.

You see how many rows are valid and how many have errors, and what will be added or updated. Press “Download errors (Excel)” to fix them in your file. When the numbers look right, press “Import”.

![The review before importing: valid rows, rows with errors, rows to add and to update, and the Import button](media:help.import-students.step3.desk.en "browser: Step 3: check the numbers before you press “Import”")

### 4. Done

Nothing is saved before this step. After the import you see the result: added, updated, skipped and failed, with “Import another file” and “Back to the list”.

![The import result: how many students were added, updated and skipped, with the Import another file and Back to the list buttons](media:help.import-students.step4.desk.en "browser: Step 4: the import is done")

### Tips

- Mobile numbers are accepted in any common Egyptian format and stored in one format.
- Arabic-Indic digits (٠١٢…) and Western digits both work.
- To export: open any list, apply the filters you want, then choose “Export”.

Learn more about [import and export](/features/import-export) on the features page.
